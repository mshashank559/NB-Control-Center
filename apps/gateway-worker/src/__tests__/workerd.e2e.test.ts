import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Unstable_DevWorker } from 'wrangler';
import {
  buildCanonicalSigningString,
  buildEmergencyCanonicalMessage,
  CONTROL_NONCE_HEADER,
  CONTROL_SIGNATURE_HEADER,
  CONTROL_TIMESTAMP_HEADER,
  encryptOriginSecretAesGcm,
  GATEWAY_SECRET_HEADER,
  signHmacSha256,
} from '@netbounce/shared';

const BEARER_TOKEN = 'e2e-bearer-token-0123456789abcdef';
const HMAC_SECRET = 'e2e-hmac-secret-0123456789abcdef0123';
const AES_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const ORIGIN_SECRET = 'nbsec_e2e_live_secret_token_001';

async function signInternalRequest(params: {
  method: 'GET' | 'PUT' | 'POST';
  pathWithQuery: string;
  body?: unknown;
}) {
  const parsed = new URL(`https://signing.local${params.pathWithQuery}`);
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
  const sig = await signHmacSha256(HMAC_SECRET, canonical);
  return {
    headers: {
      authorization: `Bearer ${BEARER_TOKEN}`,
      'content-type': 'application/json',
      [CONTROL_TIMESTAMP_HEADER]: ts,
      [CONTROL_NONCE_HEADER]: nonce,
      [CONTROL_SIGNATURE_HEADER]: sig,
    },
    body: bodyStr,
  };
}

describe('Workerd + SQLite Durable Object E2E Integration', () => {
  let originServer: http.Server;
  let originBaseUrl: string;
  let originHits = 0;
  let worker: Unstable_DevWorker;
  let analystKeyPair: CryptoKeyPair;
  let analystPubHex: string;
  const wranglerTmpDir = path.resolve(process.cwd(), '.wrangler-test');
  const runPersistDir = path.join(wranglerTmpDir, `run-${crypto.randomUUID()}`);

  beforeAll(async () => {
    await fs.mkdir(runPersistDir, { recursive: true });
    process.env.XDG_CONFIG_HOME = wranglerTmpDir;
    process.env.APPDATA = wranglerTmpDir;
    process.env.WRANGLER_LOG = 'none';

    originServer = http.createServer((req, res) => {
      if (req.headers[GATEWAY_SECRET_HEADER] !== ORIGIN_SECRET) {
        res.writeHead(403, { 'content-type': 'text/plain' });
        res.end('Direct Origin Bypass Forbidden');
        return;
      }

      originHits += 1;
      if (req.url?.startsWith('/redirect-leak-test')) {
        res.writeHead(302, {
          location: `${originBaseUrl}/welcome?ok=1`,
          'content-type': 'text/plain',
        });
        res.end();
        return;
      }

      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          ok: true,
          url: req.url,
          forwardedHost: req.headers['x-forwarded-host'],
        })
      );
    });

    await new Promise<void>((resolve) => {
      originServer.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = originServer.address() as { port: number };
    originBaseUrl = `http://127.0.0.1:${addr.port}`;

    analystKeyPair = (await crypto.subtle.generateKey(
      { name: 'Ed25519' },
      true,
      ['sign', 'verify']
    )) as CryptoKeyPair;
    const rawPub = new Uint8Array(
      await crypto.subtle.exportKey('raw', analystKeyPair.publicKey)
    );
    analystPubHex = Array.from(rawPub)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');

    const { unstable_dev } = await import('wrangler');
    worker = await unstable_dev(path.resolve(process.cwd(), 'src/index.ts'), {
      config: path.resolve(process.cwd(), 'wrangler.toml'),
      local: true,
      persist: true,
      persistTo: runPersistDir,
      experimental: { disableExperimentalWarning: true },
      vars: {
        ADMIN_HOSTNAMES: 'gateway-admin.local',
        GATEWAY_ADMIN_BEARER_TOKEN: BEARER_TOKEN,
        GATEWAY_CONTROL_HMAC_SECRET: HMAC_SECRET,
        ORIGIN_SECRET_ENCRYPTION_KEY: AES_KEY,
        EMERGENCY_PUBKEY_ANALYST: analystPubHex,
      },
    });
  }, 45_000);

  afterAll(async () => {
    await worker?.stop();
    await new Promise<void>((resolve) => originServer?.close(() => resolve()));
    try {
      await fs.rm(runPersistDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {
      // Windows log/sqlite handle cleanup is best-effort
    }
  });

  it('executes full ON -> OFF -> Emergency ON lifecycle against real workerd SQLite DO and real HTTP origin', async () => {
    // 1. Direct origin bypass check (must return 403)
    const directRes = await fetch(`${originBaseUrl}/hello`);
    expect(directRes.status).toBe(403);

    // 2. Internal admin route requested via a public app hostname must be blocked (403)
    const encryptedSecret = await encryptOriginSecretAesGcm(AES_KEY, ORIGIN_SECRET);
    const putOnPath = '/internal/v1/apps/crm.local/state';
    const putOn = await signInternalRequest({
      method: 'PUT',
      pathWithQuery: putOnPath,
      body: {
        softwareId: '11111111-1111-4111-8111-111111111111',
        hostname: 'crm.local',
        accessStatus: 'ON',
        originTarget: originBaseUrl,
        originProvider: 'VERCEL',
        originSecretRef: 'crm-ref',
        encryptedOriginSecret: encryptedSecret,
        originSecretVersion: 1,
        stateVersion: 2,
        operationId: '22222222-2222-4222-8222-222222222222',
        updatedBy: 'process.analyst@netbounce.com',
        unavailableMessage: 'Custom CRM Maintenance Page',
      },
    });

    const wrongHostRes = await worker.fetch(`https://crm.local${putOnPath}`, {
      method: 'PUT',
      headers: putOn.headers,
      body: putOn.body,
    });
    expect(wrongHostRes.status).toBe(403);

    // 3. Provision crm.local ON via gateway-admin.local
    const putOnRes = await worker.fetch(`https://gateway-admin.local${putOnPath}`, {
      method: 'PUT',
      headers: putOn.headers,
      body: putOn.body,
    });
    expect(putOnRes.status).toBe(200);
    const putOnJson = (await putOnRes.json()) as { applied: boolean; accessStatus: string };
    expect(putOnJson.applied).toBe(true);
    expect(putOnJson.accessStatus).toBe('ON');

    // 4. Provision hr.local ON as well to test independent isolation
    const putHrPath = '/internal/v1/apps/hr.local/state';
    const putHr = await signInternalRequest({
      method: 'PUT',
      pathWithQuery: putHrPath,
      body: {
        softwareId: '44444444-4444-4444-8444-444444444444',
        hostname: 'hr.local',
        accessStatus: 'ON',
        originTarget: originBaseUrl,
        originProvider: 'AWS',
        originSecretRef: 'hr-ref',
        encryptedOriginSecret: encryptedSecret,
        originSecretVersion: 1,
        stateVersion: 2,
        operationId: '55555555-5555-4555-8555-555555555555',
        updatedBy: 'man.patel@netbounce.com',
      },
    });
    expect(
      (
        await worker.fetch(`https://gateway-admin.local${putHrPath}`, {
          method: 'PUT',
          headers: putHr.headers,
          body: putHr.body,
        })
      ).status
    ).toBe(200);

    // 5. Public request to crm.local when ON proxies to real origin
    const hitsBefore = originHits;
    const onReq = await worker.fetch('https://crm.local/deals?page=2');
    expect(onReq.status).toBe(200);
    const onJson = (await onReq.json()) as { ok: boolean; url: string; forwardedHost: string };
    expect(onJson.ok).toBe(true);
    expect(onJson.url).toBe('/deals?page=2');
    expect(onJson.forwardedHost).toBe('crm.local');
    expect(originHits).toBe(hitsBefore + 1);

    // 6. Redirect Location rewrite ensures private originBaseUrl is never leaked
    const redirReq = await worker.fetch('https://crm.local/redirect-leak-test', {
      redirect: 'manual',
    });
    expect(redirReq.status).toBe(302);
    expect(redirReq.headers.get('location')).toBe('https://crm.local/welcome?ok=1');

    // 7. Switch crm.local OFF -> origin is NEVER hit, 503 returned, hr.local remains ON
    const putOff = await signInternalRequest({
      method: 'PUT',
      pathWithQuery: putOnPath,
      body: {
        softwareId: '11111111-1111-4111-8111-111111111111',
        hostname: 'crm.local',
        accessStatus: 'OFF',
        originTarget: originBaseUrl,
        originProvider: 'VERCEL',
        originSecretRef: 'crm-ref',
        encryptedOriginSecret: encryptedSecret,
        originSecretVersion: 1,
        stateVersion: 3,
        operationId: '33333333-3333-4333-8333-333333333333',
        updatedBy: 'man.patel@netbounce.com',
        unavailableMessage: 'Custom CRM Maintenance Page',
      },
    });
    expect(
      (
        await worker.fetch(`https://gateway-admin.local${putOnPath}`, {
          method: 'PUT',
          headers: putOff.headers,
          body: putOff.body,
        })
      ).status
    ).toBe(200);

    const hitsAtOff = originHits;
    const offReq = await worker.fetch('https://crm.local/deals', {
      headers: { accept: 'text/html' },
    });
    expect(offReq.status).toBe(503);
    expect(await offReq.text()).toContain('Custom CRM Maintenance Page');
    expect(originHits).toBe(hitsAtOff);

    // Unrelated HR Dashboard remains accessible
    const hrReq = await worker.fetch('https://hr.local/employees');
    expect(hrReq.status).toBe(200);

    // 8. Emergency Recovery Ed25519 restores crm.local to ON & paginates + ACKs audit log
    const emPayload = {
      softwareId: '11111111-1111-4111-8111-111111111111',
      hostname: 'crm.local',
      desiredStatus: 'ON' as const,
      adminIdentifier: 'process_analyst' as const,
      reason: 'E2E emergency restore test',
      timestamp: Date.now(),
      nonce: 'e2e-em-nonce-0001',
    };
    const canonicalEm = buildEmergencyCanonicalMessage(emPayload);
    const sigBuf = await crypto.subtle.sign(
      'Ed25519',
      analystKeyPair.privateKey,
      new TextEncoder().encode(canonicalEm)
    );
    const sigHex = Array.from(new Uint8Array(sigBuf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');

    const emRes = await worker.fetch('https://gateway-admin.local/emergency/v1/toggle', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ payload: emPayload, signatureHex: sigHex }),
    });
    expect(emRes.status).toBe(200);

    const restoredReq = await worker.fetch('https://crm.local/deals?restored=true');
    expect(restoredReq.status).toBe(200);

    // Fetch unreplayed audit log, ACK, then confirm unreplayed list is empty
    const getAudit = await signInternalRequest({
      method: 'GET',
      pathWithQuery: '/internal/v1/emergency/audit-log?onlyUnreplayed=true&limit=10',
    });
    const auditRes = await worker.fetch(
      'https://gateway-admin.local/internal/v1/emergency/audit-log?onlyUnreplayed=true&limit=10',
      { headers: getAudit.headers }
    );
    expect(auditRes.status).toBe(200);
    const auditPage = (await auditRes.json()) as {
      entries: Array<{ id: string; nonce: string }>;
      hasMore: boolean;
    };
    expect(auditPage.entries.length).toBe(1);
    expect(auditPage.entries[0]?.nonce).toBe('e2e-em-nonce-0001');

    const ackSigned = await signInternalRequest({
      method: 'POST',
      pathWithQuery: '/internal/v1/emergency/audit-log/ack',
      body: { ids: [auditPage.entries[0]!.id] },
    });
    const ackRes = await worker.fetch(
      'https://gateway-admin.local/internal/v1/emergency/audit-log/ack',
      {
        method: 'POST',
        headers: ackSigned.headers,
        body: ackSigned.body,
      }
    );
    expect(ackRes.status).toBe(200);

    const getAuditAfter = await signInternalRequest({
      method: 'GET',
      pathWithQuery: '/internal/v1/emergency/audit-log?onlyUnreplayed=true&limit=10',
    });
    const afterRes = await worker.fetch(
      'https://gateway-admin.local/internal/v1/emergency/audit-log?onlyUnreplayed=true&limit=10',
      { headers: getAuditAfter.headers }
    );
    const afterPage = (await afterRes.json()) as { entries: unknown[] };
    expect(afterPage.entries.length).toBe(0);
  });
});
