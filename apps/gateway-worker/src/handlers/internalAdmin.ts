import {
  buildCanonicalSigningString,
  CONTROL_NONCE_HEADER,
  CONTROL_SIGNATURE_HEADER,
  CONTROL_TIMESTAMP_HEADER,
  EmergencyAuditAckSchema,
  GatewayStatePushSchema,
  timingSafeEqualHex,
  verifyHmacSha256,
} from '@netbounce/shared';
import type { WorkerEnv } from '../types.js';

export const GLOBAL_AUDIT_DO_NAME = '__global_emergency_audit__';

async function authenticateInternalRequest(
  request: Request,
  env: WorkerEnv,
  rawBody: string
): Promise<{ ok: true } | { ok: false; response: Response }> {
  const auth = request.headers.get('authorization');
  if (!auth || !auth.startsWith('Bearer ')) {
    return { ok: false, response: Response.json({ error: 'UNAUTHORIZED' }, { status: 401 }) };
  }

  const token = auth.slice('Bearer '.length).trim();
  if (!timingSafeEqualHex(token, env.GATEWAY_ADMIN_BEARER_TOKEN)) {
    return { ok: false, response: Response.json({ error: 'FORBIDDEN' }, { status: 403 }) };
  }

  const timestamp = request.headers.get(CONTROL_TIMESTAMP_HEADER);
  const nonce = request.headers.get(CONTROL_NONCE_HEADER);
  const signature = request.headers.get(CONTROL_SIGNATURE_HEADER);

  if (!timestamp || !nonce || !signature) {
    return {
      ok: false,
      response: Response.json({ error: 'MISSING_SIGNATURE_HEADERS' }, { status: 401 }),
    };
  }

  const url = new URL(request.url);
  const canonical = buildCanonicalSigningString({
    method: request.method,
    path: url.pathname,
    timestamp,
    nonce,
    body: rawBody,
  });

  const verification = await verifyHmacSha256({
    secret: env.GATEWAY_CONTROL_HMAC_SECRET,
    message: canonical,
    signatureHex: signature,
    timestampMs: Number(timestamp),
  });

  if (!verification.valid) {
    return {
      ok: false,
      response: Response.json(
        { error: 'INVALID_SIGNATURE', reason: verification.reason },
        { status: 401 }
      ),
    };
  }

  // Single-use nonce enforcement within the replay window
  const nonceDoId = env.APP_STATE_DO.idFromName(GLOBAL_AUDIT_DO_NAME);
  const nonceStub = env.APP_STATE_DO.get(nonceDoId);
  const nonceRes = await nonceStub.fetch('https://do.internal/nonce-check', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ nonce }),
  });
  if (!nonceRes.ok) {
    return {
      ok: false,
      response: Response.json({ error: 'REPLAY_NONCE_REJECTED' }, { status: 409 }),
    };
  }

  return { ok: true };
}

export async function handleInternalAdmin(
  request: Request,
  env: WorkerEnv
): Promise<Response> {
  const url = new URL(request.url);
  const rawBody = request.method === 'PUT' || request.method === 'POST' ? await request.text() : '';

  const authResult = await authenticateInternalRequest(request, env, rawBody);
  if (!authResult.ok) {
    return authResult.response;
  }

  if (url.pathname === '/internal/v1/emergency/audit-log' && request.method === 'GET') {
    const auditId = env.APP_STATE_DO.idFromName(GLOBAL_AUDIT_DO_NAME);
    const auditStub = env.APP_STATE_DO.get(auditId);
    const forwardUrl = new URL('https://do.internal/audit-index');
    forwardUrl.search = url.search;
    return auditStub.fetch(forwardUrl.toString());
  }

  if (url.pathname === '/internal/v1/emergency/audit-log/ack' && request.method === 'POST') {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawBody);
    } catch {
      return Response.json({ error: 'INVALID_JSON' }, { status: 400 });
    }
    const parsed = EmergencyAuditAckSchema.safeParse(parsedJson);
    if (!parsed.success) {
      return Response.json(
        { error: 'VALIDATION_ERROR', details: parsed.error.flatten() },
        { status: 400 }
      );
    }
    const auditId = env.APP_STATE_DO.idFromName(GLOBAL_AUDIT_DO_NAME);
    const auditStub = env.APP_STATE_DO.get(auditId);
    return auditStub.fetch('https://do.internal/audit-index/mark-replayed', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(parsed.data),
    });
  }

  const stateMatch = /^\/internal\/v1\/apps\/([^/]+)\/state$/.exec(url.pathname);
  if (!stateMatch?.[1]) {
    return Response.json({ error: 'NOT_FOUND' }, { status: 404 });
  }

  const hostname = decodeURIComponent(stateMatch[1]).toLowerCase();
  const doId = env.APP_STATE_DO.idFromName(hostname);
  const stub = env.APP_STATE_DO.get(doId);

  if (request.method === 'GET') {
    return stub.fetch('https://do.internal/state');
  }

  if (request.method === 'PUT') {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawBody);
    } catch {
      return Response.json({ error: 'INVALID_JSON' }, { status: 400 });
    }

    const parsed = GatewayStatePushSchema.safeParse(parsedJson);
    if (!parsed.success) {
      return Response.json(
        { error: 'VALIDATION_ERROR', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    return stub.fetch('https://do.internal/state', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(parsed.data),
    });
  }

  return Response.json({ error: 'METHOD_NOT_ALLOWED' }, { status: 405 });
}
