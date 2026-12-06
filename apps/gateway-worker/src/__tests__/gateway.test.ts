import { describe, expect, it, vi } from 'vitest';
import {
  buildCanonicalSigningString,
  buildEmergencyCanonicalMessage,
  CONTROL_NONCE_HEADER,
  CONTROL_SIGNATURE_HEADER,
  CONTROL_TIMESTAMP_HEADER,
  encryptOriginSecretAesGcm,
  GATEWAY_SECRET_HEADER,
  signHmacSha256,
  type EmergencyAuditEntry,
  type EmergencyAuditPage,
  type GatewayAppState,
} from '@netbounce/shared';
import {
  AppStateController,
  type AppStateBackend,
  type AuditQueryOptions,
} from '../durable-objects/AppStateDO.js';
import { handleEmergencyRecovery } from '../handlers/emergencyRecovery.js';
import { handleInternalAdmin } from '../handlers/internalAdmin.js';
import { handlePublicProxy } from '../handlers/publicProxy.js';
import type { WorkerEnv } from '../types.js';

class InMemoryDOBackend implements AppStateBackend {
  state: GatewayAppState | null = null;
  nonces = new Set<string>();
  audits: EmergencyAuditEntry[] = [];

  async getState() {
    return this.state;
  }
  async saveState(state: GatewayAppState) {
    this.state = state;
  }
  async hasUsedNonce(nonce: string) {
    return this.nonces.has(nonce);
  }
  async recordNonce(nonce: string) {
    this.nonces.add(nonce);
  }
  async appendEmergencyAudit(entry: EmergencyAuditEntry) {
    this.audits.push(entry);
  }
  async listEmergencyAudits(options: AuditQueryOptions = {}): Promise<EmergencyAuditPage> {
    const limit = Math.min(Math.max(options.limit ?? 100, 1), 200);
    let filtered = [...this.audits].sort((a, b) =>
      `${a.executedAt}|${a.id}`.localeCompare(`${b.executedAt}|${b.id}`)
    );
    if (options.onlyUnreplayed) {
      filtered = filtered.filter((e) => !e.replayedToDb);
    }
    if (options.cursor) {
      filtered = filtered.filter((e) => `${e.executedAt}|${e.id}` > options.cursor!);
    }
    const hasMore = filtered.length > limit;
    const entries = hasMore ? filtered.slice(0, limit) : filtered;
    const last = entries[entries.length - 1];
    return {
      entries,
      hasMore,
      nextCursor: hasMore && last ? `${last.executedAt}|${last.id}` : null,
    };
  }
  async markEmergencyAuditsReplayed(ids: string[]): Promise<number> {
    let count = 0;
    for (const id of ids) {
      const found = this.audits.find((e) => e.id === id);
      if (found) {
        found.replayedToDb = true;
        count += 1;
      }
    }
    return count;
  }
}

function createFakeDONamespace() {
  const instances = new Map<string, AppStateController>();
  const ns = {
    idFromName(name: string) {
      return name as unknown as DurableObjectId;
    },
    get(id: DurableObjectId) {
      const key = String(id);
      let ctrl = instances.get(key);
      if (!ctrl) {
        ctrl = new AppStateController(new InMemoryDOBackend());
        instances.set(key, ctrl);
      }
      return {
        fetch(input: RequestInfo | URL, init?: RequestInit) {
          const req = input instanceof Request ? input : new Request(String(input), init);
          return ctrl!.handleRequest(req);
        },
      } as DurableObjectStub;
    },
  } as unknown as DurableObjectNamespace;

  return { ns, instances };
}

async function createSignedAdminReq(params: {
  method: 'GET' | 'PUT';
  url: string;
  body?: unknown;
  bearer: string;
  hmacSecret: string;
}): Promise<Request> {
  const parsed = new URL(params.url);
  const bodyStr = params.body !== undefined ? JSON.stringify(params.body) : '';
  const ts = String(Date.now());
  const nonce = crypto.randomUUID();
  const canonical = buildCanonicalSigningString({
    method: params.method,
    path: parsed.pathname,
    timestamp: ts,
    nonce,
    body: bodyStr,
  });
  const sig = await signHmacSha256(params.hmacSecret, canonical);
  return new Request(params.url, {
    method: params.method,
    headers: {
      authorization: `Bearer ${params.bearer}`,
      'content-type': 'application/json',
      [CONTROL_TIMESTAMP_HEADER]: ts,
      [CONTROL_NONCE_HEADER]: nonce,
      [CONTROL_SIGNATURE_HEADER]: sig,
    },
    body: params.method === 'PUT' ? bodyStr : undefined,
  });
}

describe('Cloudflare Gateway Worker & Durable Object', () => {
  it('enforces ON/OFF independently per hostname, preserves paths/queries, strips CF-* headers, and injects origin secret', async () => {
    const { ns } = createFakeDONamespace();
    const env: WorkerEnv = {
      APP_STATE_DO: ns,
      ADMIN_HOSTNAMES: 'gateway-admin.netbounce.com',
      GATEWAY_ADMIN_BEARER_TOKEN: 'bearer-token-0123456789abcdef',
      GATEWAY_CONTROL_HMAC_SECRET: 'hmac-secret-0123456789abcdef0123',
      APP_ORIGIN_SECRETS_JSON: JSON.stringify({
        'crm-secret': 'vercel-secret-xyz',
        'hr-secret': 'aws-secret-abc',
      }),
    };

    // Provision CRM ON and HR ON
    const putCrmOn = await createSignedAdminReq({
      method: 'PUT',
      url: 'https://gateway-admin.netbounce.com/internal/v1/apps/crm.netbounce.com/state',
      bearer: env.GATEWAY_ADMIN_BEARER_TOKEN,
      hmacSecret: env.GATEWAY_CONTROL_HMAC_SECRET,
      body: {
        softwareId: '11111111-1111-4111-8111-111111111111',
        hostname: 'crm.netbounce.com',
        accessStatus: 'ON',
        originTarget: 'https://nb-crm.vercel.app',
        originProvider: 'VERCEL',
        originSecretRef: 'crm-secret',
        stateVersion: 2,
        operationId: '22222222-2222-4222-8222-222222222222',
        updatedBy: 'man.patel@netbounce.com',
      },
    });
    expect((await handleInternalAdmin(putCrmOn, env)).status).toBe(200);

    const putHrOn = await createSignedAdminReq({
      method: 'PUT',
      url: 'https://gateway-admin.netbounce.com/internal/v1/apps/hr.netbounce.com/state',
      bearer: env.GATEWAY_ADMIN_BEARER_TOKEN,
      hmacSecret: env.GATEWAY_CONTROL_HMAC_SECRET,
      body: {
        softwareId: '33333333-3333-4333-8333-333333333333',
        hostname: 'hr.netbounce.com',
        accessStatus: 'ON',
        originTarget: 'https://hr-alb.internal-netbounce.com',
        originProvider: 'AWS',
        originSecretRef: 'hr-secret',
        stateVersion: 2,
        operationId: '44444444-4444-4444-8444-444444444444',
        updatedBy: 'man.patel@netbounce.com',
      },
    });
    expect((await handleInternalAdmin(putHrOn, env)).status).toBe(200);

    // Switch CRM OFF
    const putCrmOff = await createSignedAdminReq({
      method: 'PUT',
      url: 'https://gateway-admin.netbounce.com/internal/v1/apps/crm.netbounce.com/state',
      bearer: env.GATEWAY_ADMIN_BEARER_TOKEN,
      hmacSecret: env.GATEWAY_CONTROL_HMAC_SECRET,
      body: {
        softwareId: '11111111-1111-4111-8111-111111111111',
        hostname: 'crm.netbounce.com',
        accessStatus: 'OFF',
        originTarget: 'https://nb-crm.vercel.app',
        originProvider: 'VERCEL',
        originSecretRef: 'crm-secret',
        stateVersion: 3,
        operationId: '55555555-5555-4555-8555-555555555555',
        updatedBy: 'man.patel@netbounce.com',
      },
    });
    expect((await handleInternalAdmin(putCrmOff, env)).status).toBe(200);

    const originFetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const req = input instanceof Request ? input : new Request(String(input), init);
      return new Response(`ok:${req.url}`, { status: 200 });
    });

    // Request to CRM (OFF) must NOT hit origin and returns 503
    const crmRes = await handlePublicProxy(
      new Request('https://crm.netbounce.com/deals?id=42', {
        headers: { accept: 'text/html' },
      }),
      env,
      originFetchSpy
    );
    expect(crmRes.status).toBe(503);
    expect(originFetchSpy).not.toHaveBeenCalled();

    // Request to HR (ON) reaches AWS origin with path, query, secret header, and sanitized CF-* headers
    const hrRes = await handlePublicProxy(
      new Request('https://hr.netbounce.com/employees?dept=eng', {
        headers: {
          'cf-connecting-ip': '1.2.3.4',
          'cf-ray': 'abc-ray',
        },
      }),
      env,
      originFetchSpy
    );
    expect(hrRes.status).toBe(200);
    expect(originFetchSpy).toHaveBeenCalledTimes(1);
    const [forwardedUrl, forwardedInit] = originFetchSpy.mock.calls[0]!;
    expect(String(forwardedUrl)).toBe(
      'https://hr-alb.internal-netbounce.com/employees?dept=eng'
    );
    const forwardedHeaders = new Headers(forwardedInit?.headers);
    expect(forwardedHeaders.get(GATEWAY_SECRET_HEADER)).toBe('aws-secret-abc');
    expect(forwardedHeaders.get('x-forwarded-host')).toBe('hr.netbounce.com');
    expect(forwardedHeaders.get('cf-connecting-ip')).toBeNull();
    expect(forwardedHeaders.get('cf-ray')).toBeNull();
  });

  it('rejects stale stateVersion updates and supports signed Ed25519 emergency recovery with replay protection', async () => {
    const { ns } = createFakeDONamespace();
    const keyPair = (await crypto.subtle.generateKey(
      { name: 'Ed25519' },
      true,
      ['sign', 'verify']
    )) as CryptoKeyPair;
    const rawPub = new Uint8Array(await crypto.subtle.exportKey('raw', keyPair.publicKey));
    const pubHex = Array.from(rawPub)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');

    const env: WorkerEnv = {
      APP_STATE_DO: ns,
      ADMIN_HOSTNAMES: 'gateway-admin.netbounce.com',
      GATEWAY_ADMIN_BEARER_TOKEN: 'bearer-token-0123456789abcdef',
      GATEWAY_CONTROL_HMAC_SECRET: 'hmac-secret-0123456789abcdef0123',
      EMERGENCY_PUBKEY_ANALYST: pubHex,
    };

    // Initialize version 5
    const initReq = await createSignedAdminReq({
      method: 'PUT',
      url: 'https://gateway-admin.netbounce.com/internal/v1/apps/crm.netbounce.com/state',
      bearer: env.GATEWAY_ADMIN_BEARER_TOKEN,
      hmacSecret: env.GATEWAY_CONTROL_HMAC_SECRET,
      body: {
        softwareId: '11111111-1111-4111-8111-111111111111',
        hostname: 'crm.netbounce.com',
        accessStatus: 'ON',
        originTarget: 'https://nb-crm.vercel.app',
        originProvider: 'VERCEL',
        originSecretRef: 'crm-secret',
        stateVersion: 5,
        operationId: '66666666-6666-4666-8666-666666666666',
        updatedBy: 'process.analyst@netbounce.com',
      },
    });
    expect((await handleInternalAdmin(initReq, env)).status).toBe(200);

    // Stale version 4 must be rejected with 409
    const staleReq = await createSignedAdminReq({
      method: 'PUT',
      url: 'https://gateway-admin.netbounce.com/internal/v1/apps/crm.netbounce.com/state',
      bearer: env.GATEWAY_ADMIN_BEARER_TOKEN,
      hmacSecret: env.GATEWAY_CONTROL_HMAC_SECRET,
      body: {
        softwareId: '11111111-1111-4111-8111-111111111111',
        hostname: 'crm.netbounce.com',
        accessStatus: 'OFF',
        originTarget: 'https://nb-crm.vercel.app',
        originProvider: 'VERCEL',
        originSecretRef: 'crm-secret',
        stateVersion: 4,
        operationId: '77777777-7777-4777-8777-777777777777',
        updatedBy: 'process.analyst@netbounce.com',
      },
    });
    expect((await handleInternalAdmin(staleReq, env)).status).toBe(409);

    // Emergency recovery signed toggle OFF
    const payload = {
      softwareId: '11111111-1111-4111-8111-111111111111',
      hostname: 'crm.netbounce.com',
      desiredStatus: 'OFF' as const,
      adminIdentifier: 'process_analyst' as const,
      reason: 'Control API outage emergency shutdown',
      timestamp: Date.now(),
      nonce: 'unique-emergency-nonce-001',
    };
    const msg = buildEmergencyCanonicalMessage(payload);
    const sigBuf = await crypto.subtle.sign(
      'Ed25519',
      keyPair.privateKey,
      new TextEncoder().encode(msg)
    );
    const signatureHex = Array.from(new Uint8Array(sigBuf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');

    const emRes = await handleEmergencyRecovery(
      new Request('https://gateway-admin.netbounce.com/emergency/v1/toggle', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ payload, signatureHex }),
      }),
      env
    );
    expect(emRes.status).toBe(200);
    const emJson = (await emRes.json()) as { applied: boolean; state: GatewayAppState };
    expect(emJson.applied).toBe(true);
    expect(emJson.state.accessStatus).toBe('OFF');

    // Replaying same emergency nonce must fail with 409
    const replayRes = await handleEmergencyRecovery(
      new Request('https://gateway-admin.netbounce.com/emergency/v1/toggle', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ payload, signatureHex }),
      }),
      env
    );
    expect(replayRes.status).toBe(409);

    // Global emergency audit log contains entry
    const auditReq = await createSignedAdminReq({
      method: 'GET',
      url: 'https://gateway-admin.netbounce.com/internal/v1/emergency/audit-log',
      bearer: env.GATEWAY_ADMIN_BEARER_TOKEN,
      hmacSecret: env.GATEWAY_CONTROL_HMAC_SECRET,
    });
    const auditRes = await handleInternalAdmin(auditReq, env);
    const auditJson = (await auditRes.json()) as { entries: EmergencyAuditEntry[] };
    expect(auditJson.entries.length).toBe(1);
    expect(auditJson.entries[0]?.adminIdentifier).toBe('process_analyst');
  });

  it('blocks HMAC nonce replays, strips spoofed gateway headers, and rewrites origin redirect Location back to public URL', async () => {
    const { ns } = createFakeDONamespace();
    const env: WorkerEnv = {
      APP_STATE_DO: ns,
      ADMIN_HOSTNAMES: 'gateway-admin.netbounce.com',
      GATEWAY_ADMIN_BEARER_TOKEN: 'bearer-token-0123456789abcdef',
      GATEWAY_CONTROL_HMAC_SECRET: 'hmac-secret-0123456789abcdef0123',
      APP_ORIGIN_SECRETS_JSON: JSON.stringify({}),
    };

    const req1 = await createSignedAdminReq({
      method: 'PUT',
      url: 'https://gateway-admin.netbounce.com/internal/v1/apps/crm.netbounce.com/state',
      bearer: env.GATEWAY_ADMIN_BEARER_TOKEN,
      hmacSecret: env.GATEWAY_CONTROL_HMAC_SECRET,
      body: {
        softwareId: '11111111-1111-4111-8111-111111111111',
        hostname: 'crm.netbounce.com',
        accessStatus: 'ON',
        originTarget: 'https://nb-crm.vercel.app',
        originProvider: 'VERCEL',
        originSecretRef: 'missing-ref',
        stateVersion: 2,
        operationId: '88888888-8888-4888-8888-888888888888',
        updatedBy: 'man.patel@netbounce.com',
      },
    });
    const req1Clone = req1.clone() as unknown as Request;
    expect((await handleInternalAdmin(req1, env)).status).toBe(200);
    // Replaying exact same signed HMAC request + nonce must be rejected
    expect((await handleInternalAdmin(req1Clone, env)).status).toBe(409);

    // Client spoofing gateway secret header must be stripped, 302 Location & Set-Cookie rewritten, and AES-GCM encrypted secret decrypted
    const aesKey = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    const encryptedEnvelope = await encryptOriginSecretAesGcm(aesKey, 'rotated-dynamic-secret-999');
    const envWithAes: WorkerEnv = {
      ...env,
      ORIGIN_SECRET_ENCRYPTION_KEY: aesKey,
    };

    const putAesReq = await createSignedAdminReq({
      method: 'PUT',
      url: 'https://gateway-admin.netbounce.com/internal/v1/apps/crm.netbounce.com/state',
      bearer: env.GATEWAY_ADMIN_BEARER_TOKEN,
      hmacSecret: env.GATEWAY_CONTROL_HMAC_SECRET,
      body: {
        softwareId: '11111111-1111-4111-8111-111111111111',
        hostname: 'crm.netbounce.com',
        accessStatus: 'ON',
        originTarget: 'https://nb-crm.vercel.app',
        originProvider: 'VERCEL',
        originSecretRef: 'dynamic-ref',
        encryptedOriginSecret: encryptedEnvelope,
        originSecretVersion: 2,
        stateVersion: 3,
        operationId: '99999999-9999-4999-8999-999999999999',
        updatedBy: 'man.patel@netbounce.com',
      },
    });
    expect((await handleInternalAdmin(putAesReq, envWithAes)).status).toBe(200);

    const proxyRes = await handlePublicProxy(
      new Request('https://crm.netbounce.com/dashboard', {
        headers: {
          [GATEWAY_SECRET_HEADER]: 'spoofed-secret',
          'x-forwarded-host': 'evil.example.com',
        },
      }),
      envWithAes,
      async (_input, init) => {
        const h = new Headers(init?.headers);
        expect(h.get(GATEWAY_SECRET_HEADER)).toBe('rotated-dynamic-secret-999');
        expect(h.get('x-forwarded-host')).toBe('crm.netbounce.com');
        return new Response(null, {
          status: 302,
          headers: {
            location: 'https://nb-crm.vercel.app/login?next=/dashboard',
            'set-cookie': 'sid=abc; Path=/; Domain=nb-crm.vercel.app; HttpOnly; Secure',
          },
        });
      }
    );
    expect(proxyRes.status).toBe(302);
    expect(proxyRes.headers.get('location')).toBe(
      'https://crm.netbounce.com/login?next=/dashboard'
    );
    expect(proxyRes.headers.get('set-cookie')).toContain('Domain=crm.netbounce.com');
  });
});
