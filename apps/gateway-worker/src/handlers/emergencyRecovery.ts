import {
  buildEmergencyCanonicalMessage,
  DEFAULT_MAX_CLOCK_SKEW_MS,
  EmergencyTogglePayloadSchema,
  verifyEd25519Signature,
  type EmergencyAuditEntry,
} from '@netbounce/shared';
import type { WorkerEnv } from '../types.js';
import { GLOBAL_AUDIT_DO_NAME } from './internalAdmin.js';

export async function handleEmergencyRecovery(
  request: Request,
  env: WorkerEnv
): Promise<Response> {
  if (request.method !== 'POST') {
    return Response.json({ error: 'METHOD_NOT_ALLOWED' }, { status: 405 });
  }

  let body: { payload?: unknown; signatureHex?: unknown };
  try {
    body = (await request.json()) as { payload?: unknown; signatureHex?: unknown };
  } catch {
    return Response.json({ error: 'INVALID_JSON' }, { status: 400 });
  }

  const parsed = EmergencyTogglePayloadSchema.safeParse(body.payload);
  if (!parsed.success || typeof body.signatureHex !== 'string') {
    return Response.json({ error: 'INVALID_EMERGENCY_PAYLOAD' }, { status: 400 });
  }

  const payload = parsed.data;
  if (Math.abs(Date.now() - payload.timestamp) > DEFAULT_MAX_CLOCK_SKEW_MS * 2) {
    return Response.json({ error: 'EXPIRED_EMERGENCY_TIMESTAMP' }, { status: 401 });
  }

  const pubKey =
    payload.adminIdentifier === 'process_analyst'
      ? env.EMERGENCY_PUBKEY_ANALYST
      : env.EMERGENCY_PUBKEY_MAN_PATEL;

  if (!pubKey) {
    return Response.json(
      { error: 'EMERGENCY_PUBLIC_KEY_NOT_CONFIGURED' },
      { status: 503 }
    );
  }

  const canonicalMessage = buildEmergencyCanonicalMessage(payload);
  const sigValid = await verifyEd25519Signature({
    publicKeyHex: pubKey,
    signatureHex: body.signatureHex,
    message: canonicalMessage,
  });

  if (!sigValid) {
    return Response.json({ error: 'INVALID_ED25519_SIGNATURE' }, { status: 403 });
  }

  const hostname = payload.hostname.toLowerCase();
  const doId = env.APP_STATE_DO.idFromName(hostname);
  const stub = env.APP_STATE_DO.get(doId);

  const doRes = await stub.fetch('https://do.internal/emergency', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });

  if (!doRes.ok) {
    return doRes;
  }

  const result = (await doRes.json()) as {
    applied: boolean;
    state: unknown;
    auditEntry: EmergencyAuditEntry;
  };

  // Index emergency log globally so Backend reconciliation can replay it once DB recovers
  const auditId = env.APP_STATE_DO.idFromName(GLOBAL_AUDIT_DO_NAME);
  const auditStub = env.APP_STATE_DO.get(auditId);
  await auditStub.fetch('https://do.internal/audit-index', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(result.auditEntry),
  });

  return Response.json(result);
}
