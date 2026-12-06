import { decryptOriginSecretAesGcm, type SoftwareRecord } from '@netbounce/shared';
import type { ControlStore } from '../db/types.js';

export async function resolveOriginSecretForApp(params: {
  software: SoftwareRecord;
  store: ControlStore;
  encryptionKeyHex?: string;
  staticSecrets: Record<string, string>;
}): Promise<string | null> {
  const encrypted = await params.store.getEncryptedOriginSecret(params.software.id);
  if (encrypted && params.encryptionKeyHex) {
    return decryptOriginSecretAesGcm(params.encryptionKeyHex, encrypted);
  }
  const secretRef = params.software.origin_reference.secretKeyRef ?? params.software.id;
  return params.staticSecrets[secretRef] ?? null;
}
