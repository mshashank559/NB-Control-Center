import crypto from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  buildEmergencyCanonicalMessage,
  type AccessStatus,
} from '@netbounce/shared';

export interface EmergencyKeyPair {
  publicKeyHex: string;
  privateKeyPkcs8Base64: string;
}

export async function generateEmergencyKeyPair(): Promise<EmergencyKeyPair> {
  const kp = (await crypto.webcrypto.subtle.generateKey(
    { name: 'Ed25519' },
    true,
    ['sign', 'verify']
  )) as CryptoKeyPair;

  const rawPub = new Uint8Array(await crypto.webcrypto.subtle.exportKey('raw', kp.publicKey));
  const pkcs8Priv = new Uint8Array(
    await crypto.webcrypto.subtle.exportKey('pkcs8', kp.privateKey)
  );

  return {
    publicKeyHex: Buffer.from(rawPub).toString('hex'),
    privateKeyPkcs8Base64: Buffer.from(pkcs8Priv).toString('base64'),
  };
}

export async function signEmergencyToggleRequest(params: {
  privateKeyPkcs8Base64: string;
  softwareId: string;
  hostname: string;
  desiredStatus: AccessStatus;
  adminIdentifier: 'process_analyst' | 'man_patel';
  reason: string;
}): Promise<{
  payload: {
    softwareId: string;
    hostname: string;
    desiredStatus: AccessStatus;
    adminIdentifier: 'process_analyst' | 'man_patel';
    reason: string;
    timestamp: number;
    nonce: string;
  };
  signatureHex: string;
}> {
  const keyBytes = Buffer.from(params.privateKeyPkcs8Base64, 'base64');
  const privateKey = await crypto.webcrypto.subtle.importKey(
    'pkcs8',
    keyBytes,
    { name: 'Ed25519' },
    false,
    ['sign']
  );

  const payload = {
    softwareId: params.softwareId,
    hostname: params.hostname.toLowerCase(),
    desiredStatus: params.desiredStatus,
    adminIdentifier: params.adminIdentifier,
    reason: params.reason,
    timestamp: Date.now(),
    nonce: crypto.randomUUID(),
  };

  const canonical = buildEmergencyCanonicalMessage(payload);
  const sig = await crypto.webcrypto.subtle.sign(
    'Ed25519',
    privateKey,
    new TextEncoder().encode(canonical)
  );

  return {
    payload,
    signatureHex: Buffer.from(sig).toString('hex'),
  };
}

async function main() {
  const [, , command, ...args] = process.argv;

  if (command === 'keygen') {
    const pair = await generateEmergencyKeyPair();
    console.log(JSON.stringify(pair, null, 2));
    return;
  }

  if (command === 'toggle') {
    const getArg = (flag: string): string | undefined => {
      const idx = args.indexOf(flag);
      return idx >= 0 ? args[idx + 1] : undefined;
    };

    const endpoint = getArg('--endpoint');
    const softwareId = getArg('--software-id');
    const hostname = getArg('--hostname');
    const status = getArg('--status') as AccessStatus | undefined;
    const admin = getArg('--admin') as 'process_analyst' | 'man_patel' | undefined;
    const reason = getArg('--reason') ?? 'Emergency break-glass recovery action';
    const privateKeyPkcs8Base64 = process.env.NETBOUNCE_EMERGENCY_PRIVKEY;

    if (
      !endpoint ||
      !softwareId ||
      !hostname ||
      (status !== 'ON' && status !== 'OFF') ||
      (admin !== 'process_analyst' && admin !== 'man_patel') ||
      !privateKeyPkcs8Base64
    ) {
      console.error(
        'Usage: NETBOUNCE_EMERGENCY_PRIVKEY=<base64> node dist/cli.js toggle --endpoint <url> --software-id <uuid> --hostname <host> --status <ON|OFF> --admin <process_analyst|man_patel> --reason <text>'
      );
      process.exit(1);
    }

    const signed = await signEmergencyToggleRequest({
      privateKeyPkcs8Base64,
      softwareId,
      hostname,
      desiredStatus: status,
      adminIdentifier: admin,
      reason,
    });

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(signed),
    });

    const text = await res.text();
    console.log(`HTTP ${res.status}: ${text}`);
    if (!res.ok) process.exit(1);
    return;
  }

  console.log('Commands: keygen | toggle');
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  void main();
}
