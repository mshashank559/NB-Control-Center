import { z } from 'zod';

export const HostingProviderSchema = z.enum(['VERCEL', 'AWS']);
export const AccessStatusSchema = z.enum(['ON', 'OFF']);
export const HealthStatusSchema = z.enum(['HEALTHY', 'UNHEALTHY', 'UNREACHABLE', 'UNKNOWN']);
export const RegistrationStatusSchema = z.enum(['ACTIVE', 'INACTIVE', 'PENDING_VERIFICATION']);
export const AwsTopologySchema = z.enum([
  'ALB',
  'CLOUDFRONT_S3',
  'API_GATEWAY',
  'AMPLIFY',
  'APP_RUNNER',
]);
export const DnsModeSchema = z.enum([
  'CLOUDFLARE_DNS',
  'CLOUDFLARE_FOR_SAAS',
  'DIRECT_VERCEL_MIDDLEWARE',
]);

export const OriginReferenceSchema = z.object({
  targetUrl: z.string().url('Origin targetUrl must be a valid URL'),
  awsTopology: AwsTopologySchema.optional(),
  region: z.string().trim().min(1).max(64).optional(),
  healthCheckPath: z
    .string()
    .trim()
    .startsWith('/', 'healthCheckPath must start with /')
    .default('/')
    .optional(),
  secretKeyRef: z.string().trim().min(1).max(128).optional(),
  customHeaders: z.record(z.string(), z.string()).optional(),
});

export const GatewayReferenceSchema = z.object({
  dnsMode: DnsModeSchema.default('CLOUDFLARE_DNS'),
  doObjectName: z.string().trim().min(1).optional(),
  workerRoute: z.string().trim().optional(),
  customHostnameId: z.string().trim().optional(),
  txtVerificationName: z.string().trim().optional(),
  txtVerificationValue: z.string().trim().optional(),
  cnameTarget: z.string().trim().optional(),
});

export const CreateSoftwareSchema = z.object({
  softwareName: z.string().trim().min(2).max(100),
  softwareUrl: z.string().trim().url('Website URL must be a valid https URL'),
  hostingProvider: HostingProviderSchema,
  applicationType: z.string().trim().min(2).max(60),
  originReference: OriginReferenceSchema,
  gatewayReference: GatewayReferenceSchema.optional(),
});

export const UpdateSoftwareSchema = z.object({
  softwareName: z.string().trim().min(2).max(100).optional(),
  applicationType: z.string().trim().min(2).max(60).optional(),
  originReference: OriginReferenceSchema.optional(),
  gatewayReference: GatewayReferenceSchema.optional(),
  registrationStatus: z.enum(['ACTIVE', 'INACTIVE']).optional(),
});

export const ToggleSoftwareSchema = z.object({
  desiredStatus: AccessStatusSchema,
  reason: z.string().trim().max(500).optional(),
});

export const ActivateSoftwareSchema = z.object({
  initialAccessStatus: AccessStatusSchema.default('ON'),
});

export const UpdateAdminStatusSchema = z.object({
  isActive: z.boolean(),
});

export const CreateAdminUserSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(100),
  email: z.string().trim().email('Valid email address is required').toLowerCase(),
  password: z
    .string()
    .min(10, 'Password must be at least 10 characters')
    .max(128),
});

export const UpdateAdminUserSchema = z
  .object({
    name: z.string().trim().min(2).max(100).optional(),
    email: z.string().trim().email().toLowerCase().optional(),
    password: z.string().min(10, 'Password must be at least 10 characters').max(128).optional(),
  })
  .refine((data) => Boolean(data.name || data.email || data.password), {
    message: 'Provide at least one field to update (name, email, or password)',
  });

export const UpdateControlSettingSchema = z.object({
  settingKey: z.string().trim().min(2).max(80),
  settingValue: z.record(z.string(), z.unknown()),
});

export const GatewayStatePushSchema = z.object({
  softwareId: z.string().uuid(),
  hostname: z.string().trim().min(3),
  accessStatus: AccessStatusSchema,
  originTarget: z.string().url(),
  originProvider: HostingProviderSchema,
  originSecretRef: z.string().trim().min(1),
  encryptedOriginSecret: z.string().trim().min(1).optional(),
  originSecretVersion: z.number().int().positive().optional(),
  stateVersion: z.number().int().positive(),
  operationId: z.string().uuid(),
  updatedBy: z.string().trim().min(1),
  unavailableTitle: z.string().trim().max(120).optional(),
  unavailableMessage: z.string().trim().max(500).optional(),
  unavailableStatusCode: z.number().int().min(400).max(599).optional(),
});

export const RotateOriginSecretSchema = z.object({
  customSecret: z.string().trim().min(16).max(256).optional(),
  reason: z.string().trim().max(500).optional(),
});

export const EmergencyAuditAckSchema = z.object({
  ids: z.array(z.string().min(1)).min(1).max(200),
});

export const EmergencyTogglePayloadSchema = z.object({
  softwareId: z.string().uuid(),
  hostname: z.string().trim().min(3),
  desiredStatus: AccessStatusSchema,
  adminIdentifier: z.enum(['process_analyst', 'man_patel']),
  reason: z.string().trim().min(5).max(500),
  timestamp: z.number().int().positive(),
  nonce: z.string().trim().min(16).max(128),
});
