import { describe, it, expect } from 'vitest';
import {
  buildCanonicalSigningString,
  buildEmergencyCanonicalMessage,
  decryptOriginSecretAesGcm,
  encryptOriginSecretAesGcm,
  signHmacSha256,
  verifyEd25519Signature,
  verifyHmacSha256,
} from './crypto.js';

describe('crypto helpers', () => {
  it('signs and verifies valid HMAC-SHA256 requests within clock skew', async () => {
    const now = 1_750_000_000_000;
    const message = buildCanonicalSigningString({
      method: 'PUT',
      path: '/internal/v1/apps/crm.netbounce.com/state',
      timestamp: String(now),
      nonce: 'nonce-1234567890abcdef',
      body: '{"accessStatus":"OFF"}',
    });

    const sig = await signHmacSha256('super-secret-hmac-key', message);
    const verified = await verifyHmacSha256({
      secret: 'super-secret-hmac-key',
      message,
      signatureHex: sig,
      timestampMs: now,
      nowMs: now + 5_000,
    });

    expect(verified).toEqual({ valid: true });
  });

  it('rejects expired or tampered HMAC signatures', async () => {
    const now = 1_750_000_000_000;
    const message = buildCanonicalSigningString({
      method: 'PUT',
      path: '/internal/v1/apps/crm.netbounce.com/state',
      timestamp: String(now),
      nonce: 'nonce-1234567890abcdef',
      body: '{"accessStatus":"OFF"}',
    });
    const sig = await signHmacSha256('super-secret-hmac-key', message);

    const expired = await verifyHmacSha256({
      secret: 'super-secret-hmac-key',
      message,
      signatureHex: sig,
      timestampMs: now,
      nowMs: now + 60_000,
    });
    expect(expired.valid).toBe(false);

    const tampered = await verifyHmacSha256({
      secret: 'super-secret-hmac-key',
      message: message.replace('OFF', 'ON'),
      signatureHex: sig,
      timestampMs: now,
      nowMs: now + 1_000,
    });
    expect(tampered.valid).toBe(false);
  });

  it('verifies Ed25519 emergency signatures', async () => {
    const keyPair = (await crypto.subtle.generateKey(
      { name: 'Ed25519' },
      true,
      ['sign', 'verify']
    )) as CryptoKeyPair;

    const rawPub = new Uint8Array(await crypto.subtle.exportKey('raw', keyPair.publicKey));
    const publicKeyHex = Array.from(rawPub)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');

    const payload = {
      softwareId: '11111111-1111-4111-8111-111111111111',
      hostname: 'crm.netbounce.com',
      desiredStatus: 'OFF' as const,
      adminIdentifier: 'process_analyst',
      reason: 'Emergency incident lockdown',
      timestamp: Date.now(),
      nonce: 'emergency-nonce-123456',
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

    expect(
      await verifyEd25519Signature({ publicKeyHex, signatureHex, message: msg })
    ).toBe(true);

    expect(
      await verifyEd25519Signature({
        publicKeyHex,
        signatureHex,
        message: msg.replace('OFF', 'ON'),
      })
    ).toBe(false);
  });

  it('encrypts and decrypts origin secret envelopes with AES-256-GCM and rejects tampering', async () => {
    const keyHex = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    const secret = 'nbsec_live_super_secret_token_987654';
    const envelope = await encryptOriginSecretAesGcm(keyHex, secret);
    expect(envelope.startsWith('v1:')).toBe(true);
    expect(envelope).not.toContain(secret);

    const decrypted = await decryptOriginSecretAesGcm(keyHex, envelope);
    expect(decrypted).toBe(secret);

    const tampered = envelope.slice(0, -2) + (envelope.endsWith('aa') ? 'bb' : 'aa');
    await expect(decryptOriginSecretAesGcm(keyHex, tampered)).rejects.toThrow();
  });
});
