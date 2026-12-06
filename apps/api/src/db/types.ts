import type {
  AccessStatus,
  AdminUser,
  ControlOperation,
  ControlSetting,
  ExecutionChannel,
  GatewayReference,
  HealthStatus,
  HostingProvider,
  OperationStatus,
  OriginReference,
  ProbeTarget,
  RegistrationStatus,
  SecurityEvent,
  SecurityEventOutcome,
  SoftwareActivityLog,
  SoftwareHealthCheck,
  SoftwareRecord,
} from '@netbounce/shared';

export interface VerifiedAuthIdentity {
  authUserId: string;
  email: string;
  aal: string | null;
}

export interface TokenVerifier {
  verifyBearerToken(token: string): Promise<VerifiedAuthIdentity | null>;
}

export interface CreateSoftwareInput {
  softwareName: string;
  softwareUrl: string;
  normalizedHostname: string;
  hostingProvider: HostingProvider;
  applicationType: string;
  originReference: OriginReference;
  gatewayReference: GatewayReference;
  encryptedOriginSecret?: string | null;
  createdBy: string;
}

export interface LogFilterParams {
  softwareId?: string;
  adminId?: string;
  actionType?: string;
  operationStatus?: 'SUCCEEDED' | 'FAILED';
  from?: string;
  to?: string;
  limit?: number;
  offset?: number;
}

export interface SecurityEventFilterParams {
  eventType?: string;
  outcome?: SecurityEventOutcome;
  limit?: number;
}

export interface ControlStore {
  getAdminByAuthUserId(authUserId: string): Promise<AdminUser | null>;
  getAdminById(id: string): Promise<AdminUser | null>;
  getAdminByEmailOrIdentifier(identifier: string): Promise<AdminUser | null>;
  listAdmins(): Promise<AdminUser[]>;
  createAdminUser(input: {
    name: string;
    email: string;
    password: string;
  }): Promise<AdminUser>;
  updateAdminUser(
    id: string,
    patch: { name?: string; email?: string; password?: string }
  ): Promise<AdminUser>;
  updateAdminActiveStatus(id: string, isActive: boolean): Promise<AdminUser>;
  deleteAdminUser(id: string): Promise<void>;

  listSoftware(filters?: {
    search?: string;
    provider?: HostingProvider;
    accessStatus?: AccessStatus;
    healthStatus?: HealthStatus;
  }): Promise<SoftwareRecord[]>;
  getSoftwareById(id: string): Promise<SoftwareRecord | null>;
  getSoftwareByUrlOrHostname(url: string, hostname: string): Promise<SoftwareRecord | null>;
  getEncryptedOriginSecret(id: string): Promise<string | null>;
  createSoftware(input: CreateSoftwareInput): Promise<SoftwareRecord>;
  updateSoftware(
    id: string,
    patch: Partial<{
      software_name: string;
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
      encrypted_origin_secret: string | null;
      origin_secret_version: number;
      origin_secret_rotated_at: string | null;
    }>
  ): Promise<SoftwareRecord>;
  deleteSoftware(id: string): Promise<void>;

  findOperationByIdempotencyKey(
    softwareId: string,
    idempotencyKey: string
  ): Promise<ControlOperation | null>;
  listPendingOperations(): Promise<ControlOperation[]>;
  listLatestSuccessfulOperations(): Promise<ControlOperation[]>;
  createOperation(input: {
    softwareId: string;
    requestedBy: string;
    requestedStatus: AccessStatus;
    targetVersion: number;
    idempotencyKey: string;
    executionChannel: ExecutionChannel;
    initialStatus?: OperationStatus;
  }): Promise<ControlOperation>;
  updateOperation(
    id: string,
    patch: {
      operationStatus: OperationStatus;
      completedAt?: string;
      errorDetails?: string | null;
    }
  ): Promise<ControlOperation>;

  appendActivityLog(input: {
    softwareId: string;
    operationId?: string | null;
    performedBy: string;
    actorNameSnapshot: string;
    actorEmailSnapshot: string;
    actionType: string;
    previousStatus?: string | null;
    newStatus?: string | null;
    operationStatus: 'SUCCEEDED' | 'FAILED';
    executionChannel: ExecutionChannel;
    errorMessage?: string | null;
    metadata?: Record<string, unknown> | null;
  }): Promise<SoftwareActivityLog>;
  hasEmergencyNonceLogged(nonce: string): Promise<boolean>;
  listActivityLogs(filters: LogFilterParams): Promise<SoftwareActivityLog[]>;

  appendSecurityEvent(input: {
    eventType: string;
    actorAdminId?: string | null;
    actorEmail?: string | null;
    targetAdminId?: string | null;
    targetSoftwareId?: string | null;
    outcome: SecurityEventOutcome;
    ipAddress?: string | null;
    userAgent?: string | null;
    details?: Record<string, unknown> | null;
  }): Promise<SecurityEvent>;
  listSecurityEvents(filters?: SecurityEventFilterParams): Promise<SecurityEvent[]>;

  recordHealthCheck(input: {
    softwareId: string;
    probeTarget: ProbeTarget;
    healthStatus: HealthStatus;
    responseTime: number | null;
    responseCode: number | null;
    errorDetails: string | null;
  }): Promise<SoftwareHealthCheck>;
  listHealthChecks(softwareId?: string, limit?: number): Promise<SoftwareHealthCheck[]>;

  listSettings(): Promise<ControlSetting[]>;
  getSetting(key: string): Promise<ControlSetting | null>;
  upsertSetting(
    key: string,
    value: Record<string, unknown>,
    updatedBy: string
  ): Promise<ControlSetting>;
}
