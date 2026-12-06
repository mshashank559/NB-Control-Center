export type HostingProvider = 'VERCEL' | 'AWS';
export type AccessStatus = 'ON' | 'OFF';
export type HealthStatus = 'HEALTHY' | 'UNHEALTHY' | 'UNREACHABLE' | 'UNKNOWN';
export type RegistrationStatus = 'ACTIVE' | 'INACTIVE' | 'PENDING_VERIFICATION';
export type OperationStatus = 'PENDING' | 'IN_PROGRESS' | 'SUCCEEDED' | 'FAILED';
export type AdminRole = 'CONTROL_ADMIN';
export type ExecutionChannel = 'DASHBOARD' | 'EMERGENCY_RECOVERY' | 'RECONCILER';
export type ProbeTarget = 'GATEWAY' | 'ORIGIN';

export type AwsTopology = 'ALB' | 'CLOUDFRONT_S3' | 'API_GATEWAY' | 'AMPLIFY' | 'APP_RUNNER';
export type DnsMode =
  | 'CLOUDFLARE_DNS'
  | 'CLOUDFLARE_FOR_SAAS'
  | 'DIRECT_VERCEL_MIDDLEWARE';

export interface OriginReference {
  targetUrl: string;
  awsTopology?: AwsTopology;
  region?: string;
  healthCheckPath?: string;
  secretKeyRef?: string; // Reference name only; never raw secret value
  originSecretVersion?: number;
  customHeaders?: Record<string, string>;
}

export interface GatewayReference {
  dnsMode: DnsMode;
  doObjectName: string;
  workerRoute?: string;
  customHostnameId?: string;
  txtVerificationName?: string;
  txtVerificationValue?: string;
  cnameTarget?: string;
}

export interface AdminUser {
  id: string;
  auth_user_id: string;
  name: string;
  email: string;
  role: AdminRole;
  is_active: boolean;
  emergency_pubkey: string | null;
  created_at: string;
  updated_at: string;
}

export interface SoftwareRecord {
  id: string;
  software_name: string;
  software_url: string;
  normalized_hostname: string;
  hosting_provider: HostingProvider;
  application_type: string;
  origin_reference: OriginReference;
  gateway_reference: GatewayReference;
  access_status: AccessStatus;
  health_status: HealthStatus;
  registration_status: RegistrationStatus;
  state_version: number;
  domain_verified_at: string | null;
  origin_verified_at: string | null;
  gateway_verified_at: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
  origin_secret_version?: number;
  origin_secret_rotated_at?: string | null;
  last_action?: SoftwareActivityLog | null;
  last_successful_action?: SoftwareActivityLog | null;
  pending_operation?: ControlOperation | null;
  last_synced_at?: string | null;
}

export interface ControlOperation {
  id: string;
  software_id: string;
  requested_by: string;
  requested_status: AccessStatus;
  target_version: number;
  operation_status: OperationStatus;
  idempotency_key: string;
  execution_channel: ExecutionChannel;
  created_at: string;
  completed_at: string | null;
  error_details: string | null;
}

export interface SoftwareActivityLog {
  id: string;
  software_id: string;
  operation_id: string | null;
  performed_by: string;
  actor_name_snapshot: string;
  actor_email_snapshot: string;
  action_type: string;
  previous_status: string | null;
  new_status: string | null;
  operation_status: 'SUCCEEDED' | 'FAILED';
  execution_channel: ExecutionChannel;
  error_message: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
}

export interface SoftwareHealthCheck {
  id: string;
  software_id: string;
  probe_target: ProbeTarget;
  health_status: HealthStatus;
  response_time: number | null;
  response_code: number | null;
  error_details: string | null;
  checked_at: string;
}

export interface ControlSetting {
  id: string;
  setting_key: string;
  setting_value: Record<string, unknown>;
  updated_by: string | null;
  updated_at: string;
}

export interface GatewayAppState {
  softwareId: string;
  hostname: string;
  accessStatus: AccessStatus;
  originTarget: string;
  originProvider: HostingProvider;
  originSecretRef: string;
  encryptedOriginSecret?: string; // AES-256-GCM encrypted envelope; decrypted only inside Worker
  originSecretVersion?: number;
  stateVersion: number;
  operationId: string;
  updatedAt: string;
  updatedBy: string;
  unavailableTitle?: string;
  unavailableMessage?: string;
  unavailableStatusCode?: number;
}

export interface GatewayStateAck {
  applied: boolean;
  hostname: string;
  accessStatus: AccessStatus;
  stateVersion: number;
  operationId: string;
  appliedAt: string;
}

export interface EmergencyAuditEntry {
  id: string;
  softwareId: string;
  hostname: string;
  adminIdentifier: string;
  previousStatus: AccessStatus | null;
  newStatus: AccessStatus;
  stateVersion: number;
  reason: string;
  nonce: string;
  executedAt: string;
  replayedToDb: boolean;
}

export interface EmergencyAuditPage {
  entries: EmergencyAuditEntry[];
  hasMore: boolean;
  nextCursor: string | null;
}

export type SecurityEventOutcome = 'SUCCEEDED' | 'FAILED' | 'DENIED';

export interface SecurityEvent {
  id: string;
  event_type: string;
  actor_admin_id: string | null;
  actor_email: string | null;
  target_admin_id: string | null;
  target_software_id: string | null;
  outcome: SecurityEventOutcome;
  ip_address: string | null;
  user_agent: string | null;
  details: Record<string, unknown> | null;
  created_at: string;
}
