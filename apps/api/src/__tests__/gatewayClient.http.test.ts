import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  buildCanonicalSigningString,
  CONTROL_NONCE_HEADER,
  CONTROL_SIGNATURE_HEADER,
  CONTROL_TIMESTAMP_HEADER,
  verifyHmacSha256,
} from '@netbounce/shared';
import { CloudflareGatewayClient } from '../services/gatewayClient.js';

describe('CloudflareGatewayClient real HTTP + HMAC transport', () => {
  let server: http.Server;
  let baseUrl: string;
  const bearer = 'http-test-bearer-0123456789abcdef';
  const hmacSecret = 'http-test-hmac-0123456789abcdef0123';
  const seenNonces = new Set<string>();

  beforeAll(async () => {
    server = http.createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(chunk as Buffer);
      }
      const rawBody = Buffer.concat(chunks).toString('utf8');
      const parsed = new URL(req.url ?? '/', 'http://127.0.0.1');

      if (req.headers.authorization !== `Bearer ${bearer}`) {
        res.writeHead(401, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'UNAUTHORIZED' }));
        return;
      }

      const ts = String(req.headers[CONTROL_TIMESTAMP_HEADER] ?? '');
      const nonce = String(req.headers[CONTROL_NONCE_HEADER] ?? '');
      const sig = String(req.headers[CONTROL_SIGNATURE_HEADER] ?? '');
      if (seenNonces.has(nonce)) {
        res.writeHead(409, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'REPLAY_NONCE_REJECTED' }));
        return;
      }
      seenNonces.add(nonce);

      const canonical = buildCanonicalSigningString({
        method: req.method ?? 'GET',
        path: parsed.pathname,
        timestamp: ts,
        nonce,
        body: rawBody,
      });
      const verified = await verifyHmacSha256({
        secret: hmacSecret,
        message: canonical,
        signatureHex: sig,
        timestampMs: Number(ts),
      });
      if (!verified.valid) {
        res.writeHead(401, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: verified.reason }));
        return;
      }

      if (req.method === 'PUT' && parsed.pathname === '/internal/v1/apps/crm.netbounce.com/state') {
        const payload = JSON.parse(rawBody) as {
          hostname: string;
          accessStatus: string;
          stateVersion: number;
          operationId: string;
        };
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            applied: true,
            hostname: payload.hostname,
            accessStatus: payload.accessStatus,
            stateVersion: payload.stateVersion,
            operationId: payload.operationId,
            appliedAt: new Date().toISOString(),
          })
        );
        return;
      }

      if (req.method === 'GET' && parsed.pathname === '/internal/v1/emergency/audit-log') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            entries: [
              {
                id: 'em-http-1',
                softwareId: '11111111-1111-4111-8111-111111111111',
                hostname: 'crm.netbounce.com',
                adminIdentifier: 'man_patel',
                previousStatus: 'ON',
                newStatus: 'OFF',
                stateVersion: 9,
                reason: 'HTTP transport test',
                nonce: 'nonce-http-1',
                executedAt: new Date().toISOString(),
                replayedToDb: false,
              },
            ],
            hasMore: false,
            nextCursor: null,
          })
        );
        return;
      }

      if (req.method === 'POST' && parsed.pathname === '/internal/v1/emergency/audit-log/ack') {
        const body = JSON.parse(rawBody) as { ids: string[] };
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ updated: body.ids.length }));
        return;
      }

      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('sends valid HMAC-SHA256 signed requests over HTTP for push, paginated audit fetch, and ACK', async () => {
    const client = new CloudflareGatewayClient(baseUrl, bearer, hmacSecret);

    const ack = await client.pushAppState({
      softwareId: '11111111-1111-4111-8111-111111111111',
      hostname: 'crm.netbounce.com',
      accessStatus: 'OFF',
      originTarget: 'https://nb-crm.vercel.app',
      originProvider: 'VERCEL',
      originSecretRef: 'crm-ref',
      stateVersion: 2,
      operationId: '22222222-2222-4222-8222-222222222222',
      updatedAt: new Date().toISOString(),
      updatedBy: 'man.patel@netbounce.com',
    });
    expect(ack.applied).toBe(true);
    expect(ack.accessStatus).toBe('OFF');

    const page = await client.fetchEmergencyAuditLogs({ onlyUnreplayed: true, limit: 50 });
    expect(page.entries.length).toBe(1);
    expect(page.entries[0]?.id).toBe('em-http-1');

    const updated = await client.ackEmergencyAuditLogs(['em-http-1']);
    expect(updated).toBe(1);
  });
});
