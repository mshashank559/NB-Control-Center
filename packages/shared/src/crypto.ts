export const GATEWAY_SECRET_HEADER = 'x-netbounce-gateway-secret';
export const EDGE_PROBE_HEADER = 'x-edge-gate-probe';
export const EDGE_PROBE_RESPONSE_HEADER = 'x-edge-gate-status';
export const CONTROL_SIGNATURE_HEADER = 'x-control-signature';
export const CONTROL_TIMESTAMP_HEADER = 'x-control-timestamp';
export const CONTROL_NONCE_HEADER = 'x-control-nonce';

export const DEFAULT_MAX_CLOCK_SKEW_MS = 30_000;

const encoder = new TextEncoder();

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function fromHex(hex: string): Uint8Array<ArrayBuffer> {
  if (hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) {
    throw new Error('Invalid hex string');
  }
  const buffer = new ArrayBuffer(hex.length / 2);
  const out = new Uint8Array(buffer);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i += 1) {
    mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return mismatch === 0;
}

export function buildCanonicalSigningString(params: {
  method: string;
  path: string;
  timestamp: string;
  nonce: string;
  body: string;
}): string {
  return [
    params.method.toUpperCase(),
    params.path,
    params.timestamp,
    params.nonce,
    params.body,
  ].join('\n');
}

export async function signHmacSha256(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(message));
  return toHex(new Uint8Array(sig));
}

export async function verifyHmacSha256(params: {
  secret: string;
  message: string;
  signatureHex: string;
  timestampMs: number;
  nowMs?: number;
  maxSkewMs?: number;
}): Promise<{ valid: boolean; reason?: string }> {
  const now = params.nowMs ?? Date.now();
  const maxSkew = params.maxSkewMs ?? DEFAULT_MAX_CLOCK_SKEW_MS;

  if (!Number.isFinite(params.timestampMs) || Math.abs(now - params.timestampMs) > maxSkew) {
    return { valid: false, reason: 'Request timestamp outside replay tolerance window' };
  }

  const expectedHex = await signHmacSha256(params.secret, params.message);
  if (!timingSafeEqualHex(expectedHex, params.signatureHex.toLowerCase())) {
    return { valid: false, reason: 'HMAC signature mismatch' };
  }

  return { valid: true };
}

export function buildEmergencyCanonicalMessage(payload: {
  softwareId: string;
  hostname: string;
  desiredStatus: 'ON' | 'OFF';
  adminIdentifier: string;
  reason: string;
  timestamp: number;
  nonce: string;
}): string {
  return JSON.stringify({
    softwareId: payload.softwareId,
    hostname: payload.hostname.toLowerCase(),
    desiredStatus: payload.desiredStatus,
    adminIdentifier: payload.adminIdentifier,
    reason: payload.reason,
    timestamp: payload.timestamp,
    nonce: payload.nonce,
  });
}

export async function verifyEd25519Signature(params: {
  publicKeyHex: string;
  signatureHex: string;
  message: string;
}): Promise<boolean> {
  try {
    const publicKeyBytes = fromHex(params.publicKeyHex);
    const signatureBytes = fromHex(params.signatureHex);
    const key = await crypto.subtle.importKey(
      'raw',
      publicKeyBytes,
      { name: 'Ed25519' },
      false,
      ['verify']
    );
    return await crypto.subtle.verify(
      'Ed25519',
      key,
      signatureBytes,
      encoder.encode(params.message) as unknown as BufferSource
    );
  } catch {
    return false;
  }
}

/**
 * Encrypts an origin authentication secret with AES-256-GCM using a 32-byte (64 hex chars) key.
 * Envelope format: `v1:<ivHex>:<ciphertextHex>`
 */
export async function encryptOriginSecretAesGcm(
  keyHex: string,
  plaintextSecret: string
): Promise<string> {
  const keyBytes = fromHex(keyHex);
  if (keyBytes.length !== 32) {
    throw new Error('ORIGIN_SECRET_ENCRYPTION_KEY must be 64 hex characters (32 bytes)');
  }
  const aesKey = await crypto.subtle.importKey('raw', keyBytes, { name: 'AES-GCM' }, false, [
    'encrypt',
  ]);
  const iv = new Uint8Array(new ArrayBuffer(12));
  crypto.getRandomValues(iv);
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    aesKey,
    encoder.encode(plaintextSecret) as unknown as BufferSource
  );
  return `v1:${toHex(iv)}:${toHex(new Uint8Array(encrypted))}`;
}

/**
 * Decrypts a `v1:<ivHex>:<ciphertextHex>` AES-256-GCM origin secret envelope.
 */
export async function decryptOriginSecretAesGcm(
  keyHex: string,
  envelope: string
): Promise<string> {
  const parts = envelope.split(':');
  if (parts.length !== 3 || parts[0] !== 'v1' || !parts[1] || !parts[2]) {
    throw new Error('Invalid encrypted origin secret envelope');
  }
  const keyBytes = fromHex(keyHex);
  if (keyBytes.length !== 32) {
    throw new Error('ORIGIN_SECRET_ENCRYPTION_KEY must be 64 hex characters (32 bytes)');
  }
  const iv = fromHex(parts[1]);
  const ciphertext = fromHex(parts[2]);
  const aesKey = await crypto.subtle.importKey('raw', keyBytes, { name: 'AES-GCM' }, false, [
    'decrypt',
  ]);
  const decrypted = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv },
    aesKey,
    ciphertext
  );
  return new TextDecoder().decode(decrypted);
}
