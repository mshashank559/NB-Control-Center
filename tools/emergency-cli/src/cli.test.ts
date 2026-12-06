import { describe, expect, it } from 'vitest';
import { buildEmergencyCanonicalMessage, verifyEd25519Signature } from '@netbounce/shared';
import { generateEmergencyKeyPair, signEmergencyToggleRequest } from './cli.js';

describe('emergency CLI keygen & signing', () => {
  it('generates Ed25519 keypairs and creates payloads verifiable by the Gateway Worker', async () => {
    const kp = await generateEmergencyKeyPair();
    const signed = await signEmergencyToggleRequest({
      privateKeyPkcs8Base64: kp.privateKeyPkcs8Base64,
      softwareId: '11111111-1111-4111-8111-111111111111',
      hostname: 'crm.netbounce.com',
      desiredStatus: 'OFF',
      adminIdentifier: 'man_patel',
      reason: 'Supabase outage break-glass lock',
    });

    const canonical = buildEmergencyCanonicalMessage(signed.payload);
    const verified = await verifyEd25519Signature({
      publicKeyHex: kp.publicKeyHex,
      signatureHex: signed.signatureHex,
      message: canonical,
    });

    expect(verified).toBe(true);
  });
});
