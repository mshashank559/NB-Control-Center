import { z } from 'zod';

const EnvSchema = z.object({
  PORT: z.coerce.number().int().positive().default(4000),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  SUPABASE_URL: z.string().url(),
  SUPABASE_ANON_KEY: z.string().min(1),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
  ENFORCE_MFA_AAL2: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  MFA_EXEMPT_EMAILS: z.string().default(''),
  GATEWAY_ADMIN_BASE_URL: z.string().url(),
  GATEWAY_ADMIN_BEARER_TOKEN: z.string().min(16),
  GATEWAY_CONTROL_HMAC_SECRET: z.string().min(16),
  ORIGIN_SECRET_ENCRYPTION_KEY: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, 'ORIGIN_SECRET_ENCRYPTION_KEY must be 64 hex chars')
    .optional(),
  APP_ORIGIN_SECRETS_JSON: z.string().default('{}'),
  HEALTH_CHECK_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  HEALTH_CHECK_INTERVAL_MS: z.coerce.number().int().min(5000).default(60000),
  HEALTH_CHECK_TIMEOUT_MS: z.coerce.number().int().min(1000).default(8000),
});

export type AppEnv = z.infer<typeof EnvSchema> & {
  originSecrets: Record<string, string>;
  mfaExemptEmails: string[];
};

export function loadEnv(raw: NodeJS.ProcessEnv = process.env): AppEnv {
  const parsed = EnvSchema.parse(raw);
  let originSecrets: Record<string, string> = {};
  try {
    const rawMap = JSON.parse(parsed.APP_ORIGIN_SECRETS_JSON) as unknown;
    if (rawMap && typeof rawMap === 'object' && !Array.isArray(rawMap)) {
      originSecrets = Object.fromEntries(
        Object.entries(rawMap).filter(
          (entry): entry is [string, string] => typeof entry[1] === 'string'
        )
      );
    }
  } catch {
    throw new Error('APP_ORIGIN_SECRETS_JSON must be valid JSON object');
  }

  const mfaExemptEmails = parsed.MFA_EXEMPT_EMAILS.split(',')
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.length > 0);

  return {
    ...parsed,
    originSecrets,
    mfaExemptEmails,
  };
}
