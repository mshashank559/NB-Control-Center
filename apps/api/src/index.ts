import 'dotenv/config';
import { loadEnv } from './config/env.js';
import { SupabaseControlStore, SupabaseTokenVerifier } from './db/supabaseStore.js';
import { CloudflareGatewayClient } from './services/gatewayClient.js';
import { HealthMonitorService } from './services/healthMonitor.js';
import { VerificationService } from './services/verificationService.js';
import { createApp } from './app.js';

const env = loadEnv();
const store = new SupabaseControlStore(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY);
const tokenVerifier = new SupabaseTokenVerifier(store.getClient());
const gatewayClient = new CloudflareGatewayClient(
  env.GATEWAY_ADMIN_BASE_URL,
  env.GATEWAY_ADMIN_BEARER_TOKEN,
  env.GATEWAY_CONTROL_HMAC_SECRET
);
const verificationService = new VerificationService(
  env.originSecrets,
  undefined,
  fetch,
  store,
  env.ORIGIN_SECRET_ENCRYPTION_KEY,
  env.NODE_ENV === 'development'
);
const healthMonitor = new HealthMonitorService(
  store,
  env.originSecrets,
  env.HEALTH_CHECK_TIMEOUT_MS,
  fetch,
  env.ORIGIN_SECRET_ENCRYPTION_KEY
);

const app = createApp({
  corsOrigin: env.CORS_ORIGIN,
  enforceMfaAal2: env.ENFORCE_MFA_AAL2,
  mfaExemptEmails: env.mfaExemptEmails,
  allowHttpInDev: env.NODE_ENV === 'development',
  originSecretEncryptionKeyHex: env.ORIGIN_SECRET_ENCRYPTION_KEY,
  store,
  tokenVerifier,
  gatewayClient,
  verificationService,
  healthMonitor,
});

if (env.HEALTH_CHECK_ENABLED) {
  healthMonitor.start(env.HEALTH_CHECK_INTERVAL_MS);
}

const server = app.listen(env.PORT, () => {
  console.log(`NetBounce Control API listening on port ${env.PORT}`);
});

function shutdown() {
  healthMonitor.stop();
  server.close(() => process.exit(0));
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
