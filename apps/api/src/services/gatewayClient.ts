import crypto from 'node:crypto';
import {
  buildCanonicalSigningString,
  CONTROL_NONCE_HEADER,
  CONTROL_SIGNATURE_HEADER,
  CONTROL_TIMESTAMP_HEADER,
  signHmacSha256,
  type EmergencyAuditPage,
  type GatewayAppState,
  type GatewayStateAck,
} from '@netbounce/shared';
import { AppError } from '../middleware/errorHandler.js';

export interface GatewayClient {
  pushAppState(payload: GatewayAppState): Promise<GatewayStateAck>;
  getAppState(hostname: string): Promise<GatewayAppState | null>;
  fetchEmergencyAuditLogs(options?: {
    cursor?: string;
    limit?: number;
    onlyUnreplayed?: boolean;
  }): Promise<EmergencyAuditPage>;
  ackEmergencyAuditLogs(ids: string[]): Promise<number>;
}

export class CloudflareGatewayClient implements GatewayClient {
  constructor(
    private readonly baseUrl: string,
    private readonly bearerToken: string,
    private readonly hmacSecret: string,
    private readonly fetchImpl: typeof fetch = fetch
  ) {}

  private async signedFetch<T>(
    method: 'GET' | 'PUT' | 'POST',
    pathWithQuery: string,
    bodyObj?: unknown
  ): Promise<{ status: number; data: T }> {
    const body = bodyObj !== undefined ? JSON.stringify(bodyObj) : '';
    const timestamp = String(Date.now());
    const nonce = crypto.randomUUID();
    const parsedUrl = new URL(`https://signing.local${pathWithQuery}`);
    const signingString = buildCanonicalSigningString({
      method,
      path: parsedUrl.pathname,
      timestamp,
      nonce,
      body,
    });
    const signature = await signHmacSha256(this.hmacSecret, signingString);
    const url = `${this.baseUrl.replace(/\/$/, '')}${pathWithQuery}`;

    const response = await this.fetchImpl(url, {
      method,
      headers: {
        authorization: `Bearer ${this.bearerToken}`,
        'content-type': 'application/json',
        [CONTROL_TIMESTAMP_HEADER]: timestamp,
        [CONTROL_NONCE_HEADER]: nonce,
        [CONTROL_SIGNATURE_HEADER]: signature,
      },
      body: method === 'PUT' || method === 'POST' ? body : undefined,
      signal: AbortSignal.timeout(10_000),
    });

    const text = await response.text();
    let parsed: unknown = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = { raw: text };
      }
    }

    return { status: response.status, data: parsed as T };
  }

  async pushAppState(payload: GatewayAppState): Promise<GatewayStateAck> {
    const path = `/internal/v1/apps/${encodeURIComponent(payload.hostname)}/state`;
    let res: { status: number; data: GatewayStateAck & { error?: string } };
    try {
      res = await this.signedFetch<GatewayStateAck & { error?: string }>('PUT', path, payload);
    } catch (err) {
      throw new AppError(
        502,
        'GATEWAY_UNREACHABLE',
        `Failed to reach Cloudflare Gateway: ${err instanceof Error ? err.message : 'Network error'}`
      );
    }

    if (res.status < 200 || res.status >= 300 || !res.data?.applied) {
      throw new AppError(
        502,
        'GATEWAY_SYNC_FAILED',
        res.data?.error ?? `Gateway rejected state update with HTTP ${res.status}`
      );
    }

    return res.data;
  }

  async getAppState(hostname: string): Promise<GatewayAppState | null> {
    const path = `/internal/v1/apps/${encodeURIComponent(hostname)}/state`;
    const res = await this.signedFetch<GatewayAppState | { error?: string }>('GET', path);
    if (res.status === 404) return null;
    if (res.status < 200 || res.status >= 300) {
      throw new AppError(502, 'GATEWAY_READ_FAILED', `Gateway returned HTTP ${res.status}`);
    }
    return res.data as GatewayAppState;
  }

  async fetchEmergencyAuditLogs(
    options: { cursor?: string; limit?: number; onlyUnreplayed?: boolean } = {}
  ): Promise<EmergencyAuditPage> {
    const qs = new URLSearchParams();
    if (options.cursor) qs.set('cursor', options.cursor);
    if (options.limit) qs.set('limit', String(options.limit));
    if (options.onlyUnreplayed) qs.set('onlyUnreplayed', 'true');
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    const path = `/internal/v1/emergency/audit-log${suffix}`;

    const res = await this.signedFetch<EmergencyAuditPage>('GET', path);
    if (res.status < 200 || res.status >= 300) {
      throw new AppError(
        502,
        'GATEWAY_AUDIT_READ_FAILED',
        `Gateway returned HTTP ${res.status} reading emergency audit logs`
      );
    }
    return {
      entries: res.data.entries ?? [],
      hasMore: Boolean(res.data.hasMore),
      nextCursor: res.data.nextCursor ?? null,
    };
  }

  async ackEmergencyAuditLogs(ids: string[]): Promise<number> {
    if (ids.length === 0) return 0;
    const res = await this.signedFetch<{ updated: number }>(
      'POST',
      '/internal/v1/emergency/audit-log/ack',
      { ids }
    );
    if (res.status < 200 || res.status >= 300) {
      throw new AppError(
        502,
        'GATEWAY_AUDIT_ACK_FAILED',
        `Gateway returned HTTP ${res.status} acknowledging emergency audit logs`
      );
    }
    return res.data.updated ?? 0;
  }
}
