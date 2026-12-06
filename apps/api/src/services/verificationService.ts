import dns from 'node:dns/promises';
import {
  EDGE_PROBE_HEADER,
  EDGE_PROBE_RESPONSE_HEADER,
  GATEWAY_SECRET_HEADER,
  type SoftwareRecord,
} from '@netbounce/shared';
import type { ControlStore } from '../db/types.js';
import { resolveOriginSecretForApp } from './originSecretResolver.js';

export interface DnsLookup {
  resolveTxt(hostname: string): Promise<string[][]>;
  resolveCname(hostname: string): Promise<string[]>;
}

export interface DomainVerificationResult {
  verified: boolean;
  method: 'TXT' | 'CNAME' | 'VERCEL_EDGE' | 'NONE';
  details: string;
}

export interface OriginVerificationResult {
  originReachable: boolean;
  antiBypassEnforced: boolean;
  authorizedStatusCode: number | null;
  directBypassStatusCode: number | null;
  details: string;
}

export class VerificationService {
  constructor(
    private readonly originSecrets: Record<string, string>,
    private readonly dnsLookup: DnsLookup = dns,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly store?: ControlStore,
    private readonly encryptionKeyHex?: string,
    private readonly allowLoopbackDomainInDev = false
  ) {}

  async verifyDomainOwnership(software: SoftwareRecord): Promise<DomainVerificationResult> {
    if (software.gateway_reference.dnsMode === 'DIRECT_VERCEL_MIDDLEWARE') {
      if (software.hosting_provider !== 'VERCEL') {
        return {
          verified: false,
          method: 'NONE',
          details: 'Direct Vercel Edge Middleware mode requires Vercel hosting provider',
        };
      }
      return {
        verified: true,
        method: 'VERCEL_EDGE',
        details: `Verified direct Vercel application hostname (${software.normalized_hostname})`,
      };
    }

    if (
      this.allowLoopbackDomainInDev &&
      (software.normalized_hostname === 'localhost' ||
        software.normalized_hostname.endsWith('.localhost'))
    ) {
      return {
        verified: true,
        method: 'TXT',
        details: `Verified local development loopback hostname (${software.normalized_hostname})`,
      };
    }

    const gw = software.gateway_reference;
    const expectedTxtHost =
      gw.txtVerificationName ?? `_netbounce-verify.${software.normalized_hostname}`;

    try {
      const txtRecords = await this.dnsLookup.resolveTxt(expectedTxtHost);
      const flattened = txtRecords.map((chunks) => chunks.join(''));
      if (gw.txtVerificationValue && flattened.includes(gw.txtVerificationValue)) {
        return {
          verified: true,
          method: 'TXT',
          details: `Verified TXT ownership record on ${expectedTxtHost}`,
        };
      }
      if (!gw.txtVerificationValue && flattened.some((r) => r.startsWith('netbounce-verify='))) {
        return {
          verified: true,
          method: 'TXT',
          details: `Verified NetBounce TXT token on ${expectedTxtHost}`,
        };
      }
    } catch {
      // Fall through to CNAME verification if TXT is absent
    }

    if (gw.cnameTarget) {
      try {
        const cnames = await this.dnsLookup.resolveCname(software.normalized_hostname);
        if (cnames.some((c) => c.toLowerCase() === gw.cnameTarget?.toLowerCase())) {
          return {
            verified: true,
            method: 'CNAME',
            details: `Verified CNAME ${software.normalized_hostname} -> ${gw.cnameTarget}`,
          };
        }
      } catch {
        // Ignore DNS miss; handled below
      }
    }

    return {
      verified: false,
      method: 'NONE',
      details: `Could not verify TXT (${expectedTxtHost}) or expected CNAME target for ${software.normalized_hostname}`,
    };
  }

  async verifyOriginAndAntiBypass(
    software: SoftwareRecord
  ): Promise<OriginVerificationResult> {
    const secretRef = software.origin_reference.secretKeyRef ?? software.id;
    const originSecret = this.store
      ? await resolveOriginSecretForApp({
          software,
          store: this.store,
          encryptionKeyHex: this.encryptionKeyHex,
          staticSecrets: this.originSecrets,
        })
      : (this.originSecrets[secretRef] ?? null);

    if (!originSecret) {
      return {
        originReachable: false,
        antiBypassEnforced: false,
        authorizedStatusCode: null,
        directBypassStatusCode: null,
        details: `Origin secret missing for secretKeyRef "${secretRef}" (rotate or configure secret first)`,
      };
    }

    const healthPath = software.origin_reference.healthCheckPath ?? '/';
    const targetUrl = new URL(healthPath, software.origin_reference.targetUrl).toString();

    if (software.gateway_reference.dnsMode === 'DIRECT_VERCEL_MIDDLEWARE') {
      let authorizedStatusCode: number | null = null;
      let edgeGateStatus: string | null = null;
      try {
        const probeRes = await this.fetchImpl(targetUrl, {
          method: 'GET',
          headers: {
            [GATEWAY_SECRET_HEADER]: originSecret,
            [EDGE_PROBE_HEADER]: '1',
            'x-forwarded-host': software.normalized_hostname,
          },
          redirect: 'manual',
          signal: AbortSignal.timeout(8000),
        });
        authorizedStatusCode = probeRes.status;
        edgeGateStatus = probeRes.headers.get(EDGE_PROBE_RESPONSE_HEADER);
      } catch (err) {
        return {
          originReachable: false,
          antiBypassEnforced: false,
          authorizedStatusCode: null,
          directBypassStatusCode: null,
          details: `Direct Vercel middleware probe failed: ${err instanceof Error ? err.message : 'Unknown error'}`,
        };
      }

      const originReachable = authorizedStatusCode >= 200 && authorizedStatusCode < 400;
      const antiBypassEnforced = originReachable && edgeGateStatus === 'ready';
      return {
        originReachable,
        antiBypassEnforced,
        authorizedStatusCode,
        directBypassStatusCode: null,
        details: antiBypassEnforced
          ? 'Direct Vercel edge middleware verified (x-edge-gate-status: ready)'
          : !originReachable
            ? `Vercel middleware probe returned HTTP ${authorizedStatusCode}`
            : 'Vercel edge middleware is NOT armed (missing x-edge-gate-status: ready). Push middleware.ts and set NETBOUNCE_GATEWAY_ENFORCE=true + NETBOUNCE_GATEWAY_SECRET in Vercel.',
      };
    }

    let authorizedStatusCode: number | null = null;
    try {
      const authRes = await this.fetchImpl(targetUrl, {
        method: 'GET',
        headers: {
          [GATEWAY_SECRET_HEADER]: originSecret,
          'x-forwarded-host': software.normalized_hostname,
        },
        redirect: 'manual',
        signal: AbortSignal.timeout(8000),
      });
      authorizedStatusCode = authRes.status;
    } catch (err) {
      return {
        originReachable: false,
        antiBypassEnforced: false,
        authorizedStatusCode: null,
        directBypassStatusCode: null,
        details: `Authorized origin connection failed: ${err instanceof Error ? err.message : 'Unknown error'}`,
      };
    }

    const originReachable = authorizedStatusCode >= 200 && authorizedStatusCode < 400;

    // Negative anti-bypass probe: direct request WITHOUT gateway secret MUST be rejected (401/403 or network block)
    let directBypassStatusCode: number | null = null;
    let antiBypassEnforced = false;
    try {
      const bypassRes = await this.fetchImpl(targetUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(5000),
      });
      directBypassStatusCode = bypassRes.status;
      antiBypassEnforced = bypassRes.status === 401 || bypassRes.status === 403;
    } catch {
      // Network/TLS rejection (e.g. Security Group / mTLS block) also prevents direct bypass
      antiBypassEnforced = true;
    }

    const details =
      originReachable && antiBypassEnforced
        ? 'Origin reachable via gateway secret and direct unauthenticated bypass is blocked'
        : !originReachable
          ? `Authorized probe returned HTTP ${authorizedStatusCode}`
          : `Direct origin bypass was NOT blocked (returned HTTP ${directBypassStatusCode} instead of 401/403)`;

    return {
      originReachable,
      antiBypassEnforced,
      authorizedStatusCode,
      directBypassStatusCode,
      details,
    };
  }
}
