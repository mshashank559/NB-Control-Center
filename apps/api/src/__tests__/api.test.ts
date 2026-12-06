import crypto from 'node:crypto';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import type {
  AccessStatus,
  AdminUser,
  ControlOperation,
  ControlSetting,
  EmergencyAuditEntry,
  EmergencyAuditPage,
  ExecutionChannel,
  GatewayAppState,
  GatewayStateAck,
  HealthStatus,
  HostingProvider,
  OperationStatus,
  ProbeTarget,
  SecurityEvent,
  SecurityEventOutcome,
  SoftwareActivityLog,
  SoftwareHealthCheck,
  SoftwareRecord,
} from '@netbounce/shared';
import { createApp } from '../app.js';
import type {
  ControlStore,
  CreateSoftwareInput,
  LogFilterParams,
  SecurityEventFilterParams,
  TokenVerifier,
  VerifiedAuthIdentity,
} from '../db/types.js';
import type { GatewayClient } from '../services/gatewayClient.js';
import { HealthMonitorService } from '../services/healthMonitor.js';
import { VerificationService, type DnsLookup } from '../services/verificationService.js';
import { AppError } from '../middleware/errorHandler.js';

class InMemoryControlStore implements ControlStore {
  admins: AdminUser[] = [
    {
      id: '10000000-0000-4000-8000-000000000001',
      auth_user_id: 'auth-process-analyst',
      name: 'Process Analyst',
      email: 'process.analyst@netbounce.com',
      role: 'CONTROL_ADMIN',
      is_active: true,
      emergency_pubkey: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    },
    {
      id: '10000000-0000-4000-8000-000000000002',
      auth_user_id: 'auth-man-patel',
      name: 'Man Patel',
      email: 'man.patel@netbounce.com',
      role: 'CONTROL_ADMIN',
      is_active: true,
      emergency_pubkey: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    },
  ];
  software: SoftwareRecord[] = [];
  encryptedSecrets = new Map<string, string>();
  operations: ControlOperation[] = [];
  logs: SoftwareActivityLog[] = [];
  securityEvents: SecurityEvent[] = [];
  healthChecks: SoftwareHealthCheck[] = [];
  settings: ControlSetting[] = [
    {
      id: 'setting-unavailable',
      setting_key: 'unavailable_response',
      setting_value: {
        title: 'Service Temporarily Unavailable',
        message: 'Configured maintenance unavailable message',
        statusCode: 503,
      },
      updated_by: null,
      updated_at: new Date().toISOString(),
    },
  ];

  async getAdminByAuthUserId(authUserId: string) {
    return this.admins.find((a) => a.auth_user_id === authUserId) ?? null;
  }
  async getAdminById(id: string) {
    return this.admins.find((a) => a.id === id) ?? null;
  }
  async getAdminByEmailOrIdentifier(identifier: string) {
    const low = identifier.toLowerCase();
    return (
      this.admins.find(
        (a) =>
          a.email.toLowerCase() === low ||
          a.name.toLowerCase().replace(/\s+/g, '_') === low
      ) ?? null
    );
  }
  async listAdmins() {
    return [...this.admins];
  }
  async createAdminUser(input: { name: string; email: string; password: string }) {
    const now = new Date().toISOString();
    const created: AdminUser = {
      id: crypto.randomUUID(),
      auth_user_id: `auth-${crypto.randomUUID()}`,
      name: input.name,
      email: input.email.toLowerCase(),
      role: 'CONTROL_ADMIN',
      is_active: true,
      emergency_pubkey: null,
      created_at: now,
      updated_at: now,
    };
    this.admins.push(created);
    return created;
  }
  async updateAdminUser(
    id: string,
    patch: { name?: string; email?: string; password?: string }
  ) {
    const admin = this.admins.find((a) => a.id === id);
    if (!admin) throw new Error('Admin not found');
    if (patch.name) admin.name = patch.name;
    if (patch.email) admin.email = patch.email.toLowerCase();
    admin.updated_at = new Date().toISOString();
    return admin;
  }
  async updateAdminActiveStatus(id: string, isActive: boolean) {
    const admin = this.admins.find((a) => a.id === id);
    if (!admin) throw new Error('Admin not found');
    admin.is_active = isActive;
    admin.updated_at = new Date().toISOString();
    return admin;
  }
  async deleteAdminUser(id: string) {
    const idx = this.admins.findIndex((a) => a.id === id);
    if (idx === -1) throw new Error('Admin not found');
    this.admins.splice(idx, 1);
  }
  async listSoftware(filters?: {
    search?: string;
    provider?: HostingProvider;
    accessStatus?: AccessStatus;
    healthStatus?: HealthStatus;
  }) {
    return this.software.filter((s) => {
      if (filters?.provider && s.hosting_provider !== filters.provider) return false;
      if (filters?.accessStatus && s.access_status !== filters.accessStatus) return false;
      if (filters?.healthStatus && s.health_status !== filters.healthStatus) return false;
      if (
        filters?.search &&
        !s.software_name.toLowerCase().includes(filters.search.toLowerCase()) &&
        !s.software_url.toLowerCase().includes(filters.search.toLowerCase())
      ) {
        return false;
      }
      return true;
    });
  }
  async getSoftwareById(id: string) {
    return this.software.find((s) => s.id === id) ?? null;
  }
  async getSoftwareByUrlOrHostname(url: string, hostname: string) {
    return (
      this.software.find(
        (s) => s.software_url === url || s.normalized_hostname === hostname
      ) ?? null
    );
  }
  async getEncryptedOriginSecret(id: string) {
    return this.encryptedSecrets.get(id) ?? null;
  }
  async createSoftware(input: CreateSoftwareInput) {
    const now = new Date().toISOString();
    const record: SoftwareRecord = {
      id: crypto.randomUUID(),
      software_name: input.softwareName,
      software_url: input.softwareUrl,
      normalized_hostname: input.normalizedHostname,
      hosting_provider: input.hostingProvider,
      application_type: input.applicationType,
      origin_reference: input.originReference,
      gateway_reference: input.gatewayReference,
      access_status: 'ON',
      health_status: 'UNKNOWN',
      registration_status: 'PENDING_VERIFICATION',
      state_version: 1,
      domain_verified_at: null,
      origin_verified_at: null,
      gateway_verified_at: null,
      origin_secret_version: 1,
      origin_secret_rotated_at: null,
      created_by: input.createdBy,
      created_at: now,
      updated_at: now,
    };
    if (input.encryptedOriginSecret) {
      this.encryptedSecrets.set(record.id, input.encryptedOriginSecret);
    }
    this.software.push(record);
    return record;
  }
  async updateSoftware(
    id: string,
    patch: Partial<SoftwareRecord> & { encrypted_origin_secret?: string | null }
  ) {
    const idx = this.software.findIndex((s) => s.id === id);
    if (idx === -1) throw new Error('Software not found');
    if (patch.encrypted_origin_secret !== undefined) {
      if (patch.encrypted_origin_secret === null) {
        this.encryptedSecrets.delete(id);
      } else {
        this.encryptedSecrets.set(id, patch.encrypted_origin_secret);
      }
    }
    const { encrypted_origin_secret: _omit, ...rest } = patch;
    const updated = {
      ...this.software[idx]!,
      ...rest,
      updated_at: new Date().toISOString(),
    };
    this.software[idx] = updated;
    return updated;
  }
  async deleteSoftware(id: string) {
    const idx = this.software.findIndex((s) => s.id === id);
    if (idx === -1) throw new Error('Software not found');
    this.software.splice(idx, 1);
    this.encryptedSecrets.delete(id);
  }
  async findOperationByIdempotencyKey(softwareId: string, idempotencyKey: string) {
    return (
      this.operations.find(
        (o) => o.software_id === softwareId && o.idempotency_key === idempotencyKey
      ) ?? null
    );
  }
  async listPendingOperations() {
    return this.operations.filter(
      (o) => o.operation_status === 'PENDING' || o.operation_status === 'IN_PROGRESS'
    );
  }
  async listLatestSuccessfulOperations() {
    return this.operations
      .filter((o) => o.operation_status === 'SUCCEEDED')
      .sort((a, b) => (b.completed_at ?? '').localeCompare(a.completed_at ?? ''));
  }
  async createOperation(input: {
    softwareId: string;
    requestedBy: string;
    requestedStatus: AccessStatus;
    targetVersion: number;
    idempotencyKey: string;
    executionChannel: ExecutionChannel;
    initialStatus?: OperationStatus;
  }) {
    const op: ControlOperation = {
      id: crypto.randomUUID(),
      software_id: input.softwareId,
      requested_by: input.requestedBy,
      requested_status: input.requestedStatus,
      target_version: input.targetVersion,
      operation_status: input.initialStatus ?? 'PENDING',
      idempotency_key: input.idempotencyKey,
      execution_channel: input.executionChannel,
      created_at: new Date().toISOString(),
      completed_at: null,
      error_details: null,
    };
    this.operations.push(op);
    return op;
  }
  async updateOperation(
    id: string,
    patch: { operationStatus: OperationStatus; completedAt?: string; errorDetails?: string | null }
  ) {
    const op = this.operations.find((o) => o.id === id);
    if (!op) throw new Error('Operation not found');
    op.operation_status = patch.operationStatus;
    op.completed_at = patch.completedAt ?? null;
    op.error_details = patch.errorDetails ?? null;
    return op;
  }
  async appendActivityLog(input: {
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
  }) {
    const log: SoftwareActivityLog = {
      id: crypto.randomUUID(),
      software_id: input.softwareId,
      operation_id: input.operationId ?? null,
      performed_by: input.performedBy,
      actor_name_snapshot: input.actorNameSnapshot,
      actor_email_snapshot: input.actorEmailSnapshot,
      action_type: input.actionType,
      previous_status: input.previousStatus ?? null,
      new_status: input.newStatus ?? null,
      operation_status: input.operationStatus,
      execution_channel: input.executionChannel,
      error_message: input.errorMessage ?? null,
      metadata: input.metadata ?? null,
      created_at: new Date().toISOString(),
    };
    this.logs.unshift(log);
    return log;
  }
  async hasEmergencyNonceLogged(nonce: string) {
    return this.logs.some(
      (l) => l.action_type === 'EMERGENCY_TOGGLE' && l.metadata?.emergencyNonce === nonce
    );
  }
  async listActivityLogs(filters: LogFilterParams) {
    return this.logs.filter((l) => {
      if (filters.softwareId && l.software_id !== filters.softwareId) return false;
      if (filters.adminId && l.performed_by !== filters.adminId) return false;
      if (filters.actionType && l.action_type !== filters.actionType) return false;
      if (filters.operationStatus && l.operation_status !== filters.operationStatus) return false;
      return true;
    });
  }
  async appendSecurityEvent(input: {
    eventType: string;
    actorAdminId?: string | null;
    actorEmail?: string | null;
    targetAdminId?: string | null;
    targetSoftwareId?: string | null;
    outcome: SecurityEventOutcome;
    ipAddress?: string | null;
    userAgent?: string | null;
    details?: Record<string, unknown> | null;
  }) {
    const ev: SecurityEvent = {
      id: crypto.randomUUID(),
      event_type: input.eventType,
      actor_admin_id: input.actorAdminId ?? null,
      actor_email: input.actorEmail ?? null,
      target_admin_id: input.targetAdminId ?? null,
      target_software_id: input.targetSoftwareId ?? null,
      outcome: input.outcome,
      ip_address: input.ipAddress ?? null,
      user_agent: input.userAgent ?? null,
      details: input.details ?? null,
      created_at: new Date().toISOString(),
    };
    this.securityEvents.unshift(ev);
    return ev;
  }
  async listSecurityEvents(filters: SecurityEventFilterParams = {}) {
    return this.securityEvents
      .filter((e) => {
        if (filters.eventType && e.event_type !== filters.eventType) return false;
        if (filters.outcome && e.outcome !== filters.outcome) return false;
        return true;
      })
      .slice(0, filters.limit ?? 100);
  }
  async recordHealthCheck(input: {
    softwareId: string;
    probeTarget: ProbeTarget;
    healthStatus: HealthStatus;
    responseTime: number | null;
    responseCode: number | null;
    errorDetails: string | null;
  }) {
    const row: SoftwareHealthCheck = {
      id: crypto.randomUUID(),
      software_id: input.softwareId,
      probe_target: input.probeTarget,
      health_status: input.healthStatus,
      response_time: input.responseTime,
      response_code: input.responseCode,
      error_details: input.errorDetails,
      checked_at: new Date().toISOString(),
    };
    this.healthChecks.unshift(row);
    return row;
  }
  async listHealthChecks(softwareId?: string, limit = 100) {
    const filtered = softwareId
      ? this.healthChecks.filter((h) => h.software_id === softwareId)
      : this.healthChecks;
    return filtered.slice(0, limit);
  }
  async listSettings() {
    return [...this.settings];
  }
  async getSetting(key: string) {
    return this.settings.find((s) => s.setting_key === key) ?? null;
  }
  async upsertSetting(key: string, value: Record<string, unknown>, updatedBy: string) {
    const existing = this.settings.find((s) => s.setting_key === key);
    if (existing) {
      existing.setting_value = value;
      existing.updated_by = updatedBy;
      existing.updated_at = new Date().toISOString();
      return existing;
    }
    const created: ControlSetting = {
      id: crypto.randomUUID(),
      setting_key: key,
      setting_value: value,
      updated_by: updatedBy,
      updated_at: new Date().toISOString(),
    };
    this.settings.push(created);
    return created;
  }
}

function buildTestHarness(options?: {
  failGateway?: boolean;
  bypassNotBlocked?: boolean;
  emergencyPages?: EmergencyAuditEntry[][];
  mfaExemptEmails?: string[];
}) {
  const store = new InMemoryControlStore();
  const gatewayState = new Map<string, GatewayAppState>();
  const aesKey = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  const emergencyEntries = [...(options?.emergencyPages ?? [])];
  const ackedIds: string[] = [];

  const tokenMap: Record<string, VerifiedAuthIdentity> = {
    'token-analyst-aal2': {
      authUserId: 'auth-process-analyst',
      email: 'process.analyst@netbounce.com',
      aal: 'aal2',
    },
    'token-man-aal2': {
      authUserId: 'auth-man-patel',
      email: 'man.patel@netbounce.com',
      aal: 'aal2',
    },
    'token-analyst-aal1': {
      authUserId: 'auth-process-analyst',
      email: 'process.analyst@netbounce.com',
      aal: 'aal1',
    },
  };

  const tokenVerifier: TokenVerifier = {
    async verifyBearerToken(token) {
      return tokenMap[token] ?? null;
    },
  };

  const pushSpy = vi.fn(async (payload: GatewayAppState): Promise<GatewayStateAck> => {
    if (options?.failGateway) {
      throw new AppError(502, 'GATEWAY_UNREACHABLE', 'Simulated Cloudflare timeout');
    }
    gatewayState.set(payload.hostname, payload);
    return {
      applied: true,
      hostname: payload.hostname,
      accessStatus: payload.accessStatus,
      stateVersion: payload.stateVersion,
      operationId: payload.operationId,
      appliedAt: new Date().toISOString(),
    };
  });

  const gatewayClient: GatewayClient = {
    pushAppState: pushSpy,
    async getAppState(hostname) {
      return gatewayState.get(hostname) ?? null;
    },
    async fetchEmergencyAuditLogs(query = {}): Promise<EmergencyAuditPage> {
      const pageIndex = query.cursor ? Number(query.cursor) : 0;
      const entries = emergencyEntries[pageIndex] ?? [];
      const hasMore = pageIndex + 1 < emergencyEntries.length;
      return {
        entries,
        hasMore,
        nextCursor: hasMore ? String(pageIndex + 1) : null,
      };
    },
    async ackEmergencyAuditLogs(ids: string[]) {
      ackedIds.push(...ids);
      return ids.length;
    },
  };

  const dnsLookup: DnsLookup = {
    async resolveTxt() {
      return [['netbounce-verify=valid-token']];
    },
    async resolveCname() {
      return [];
    },
  };

  const mockOriginFetch: typeof fetch = async (_input, init) => {
    const headers = new Headers(init?.headers);
    if (headers.get('x-netbounce-gateway-secret') === 'secret-crm-123') {
      const respHeaders = new Headers();
      if (headers.get('x-edge-gate-probe') === '1' && !options?.bypassNotBlocked) {
        respHeaders.set('x-edge-gate-status', 'ready');
      }
      return new Response('ok', { status: 200, headers: respHeaders });
    }
    if (options?.bypassNotBlocked) {
      return new Response('leaked', { status: 200 });
    }
    return new Response('Forbidden', { status: 403 });
  };

  const originSecrets = { 'crm-secret': 'secret-crm-123' };
  const verificationService = new VerificationService(
    originSecrets,
    dnsLookup,
    mockOriginFetch,
    store,
    aesKey
  );
  const healthMonitor = new HealthMonitorService(
    store,
    originSecrets,
    5000,
    mockOriginFetch,
    aesKey
  );

  const app = createApp({
    corsOrigin: 'http://localhost:5173',
    enforceMfaAal2: true,
    mfaExemptEmails: options?.mfaExemptEmails,
    originSecretEncryptionKeyHex: aesKey,
    store,
    tokenVerifier,
    gatewayClient,
    verificationService,
    healthMonitor,
  });

  return { app, store, gatewayState, pushSpy, ackedIds };
}

describe('NetBounce Control Center API', () => {
  it('blocks unauthenticated and non-MFA (aal1) requests', async () => {
    const { app } = buildTestHarness();

    const unauth = await request(app).get('/api/v1/software');
    expect(unauth.status).toBe(401);

    const noMfa = await request(app)
      .get('/api/v1/software')
      .set('Authorization', 'Bearer token-analyst-aal1');
    expect(noMfa.status).toBe(403);
    expect(noMfa.body.error.code).toBe('MFA_REQUIRED');
  });

  it('allows aal1 sessions for MFA-exempt admin emails', async () => {
    const { app } = buildTestHarness({
      mfaExemptEmails: ['process.analyst@netbounce.com'],
    });

    const res = await request(app)
      .get('/api/v1/me')
      .set('Authorization', 'Bearer token-analyst-aal1');
    expect(res.status).toBe(200);
    expect(res.body.admin.email).toBe('process.analyst@netbounce.com');
    expect(res.body.admin.mfaVerified).toBe(false);

    const other = await request(app)
      .get('/api/v1/me')
      .set('Authorization', 'Bearer token-man-aal2');
    expect(other.status).toBe(200);
    expect(other.body.admin.mfaVerified).toBe(true);
  });

  it('enforces verification gate before activation, prevents duplicates, and runs independent idempotent ON/OFF toggles', async () => {
    const { app, store, pushSpy } = buildTestHarness();

    // 1. Register CRM
    const createRes = await request(app)
      .post('/api/v1/software')
      .set('Authorization', 'Bearer token-analyst-aal2')
      .send({
        softwareName: 'NetBounce CRM',
        softwareUrl: 'https://crm.netbounce.com',
        hostingProvider: 'VERCEL',
        applicationType: 'CRM',
        originReference: {
          targetUrl: 'https://nb-crm-internal.vercel.app',
          secretKeyRef: 'crm-secret',
        },
      });
    expect(createRes.status).toBe(201);
    const crmId = createRes.body.software.id as string;

    // Duplicate registration blocked
    const dupRes = await request(app)
      .post('/api/v1/software')
      .set('Authorization', 'Bearer token-analyst-aal2')
      .send({
        softwareName: 'NetBounce CRM Duplicate',
        softwareUrl: 'https://CRM.netbounce.com/',
        hostingProvider: 'VERCEL',
        applicationType: 'CRM',
        originReference: {
          targetUrl: 'https://nb-crm-internal.vercel.app',
          secretKeyRef: 'crm-secret',
        },
      });
    expect(dupRes.status).toBe(409);

    // Cannot activate before domain + origin verification
    const earlyActivate = await request(app)
      .post(`/api/v1/software/${crmId}/activate`)
      .set('Authorization', 'Bearer token-analyst-aal2')
      .send({});
    expect(earlyActivate.status).toBe(400);

    // Run domain + origin verification
    const domRes = await request(app)
      .post(`/api/v1/software/${crmId}/verify-domain`)
      .set('Authorization', 'Bearer token-analyst-aal2');
    expect(domRes.body.verification.verified).toBe(true);

    const origRes = await request(app)
      .post(`/api/v1/software/${crmId}/verify-origin`)
      .set('Authorization', 'Bearer token-analyst-aal2');
    expect(origRes.body.verification.originReachable).toBe(true);
    expect(origRes.body.verification.antiBypassEnforced).toBe(true);

    // Activate CRM
    const actRes = await request(app)
      .post(`/api/v1/software/${crmId}/activate`)
      .set('Authorization', 'Bearer token-analyst-aal2')
      .send({ initialAccessStatus: 'ON' });
    expect(actRes.status).toBe(200);
    expect(actRes.body.software.registration_status).toBe('ACTIVE');

    // Register & activate second app (HR Dashboard on AWS) to test independence
    const hrCreate = await request(app)
      .post('/api/v1/software')
      .set('Authorization', 'Bearer token-man-aal2')
      .send({
        softwareName: 'HR Dashboard',
        softwareUrl: 'https://hr.netbounce.com',
        hostingProvider: 'AWS',
        applicationType: 'HR',
        originReference: {
          targetUrl: 'https://hr-origin.internal-netbounce.com',
          awsTopology: 'ALB',
          secretKeyRef: 'crm-secret',
        },
      });
    const hrId = hrCreate.body.software.id as string;
    await request(app)
      .post(`/api/v1/software/${hrId}/verify-domain`)
      .set('Authorization', 'Bearer token-man-aal2');
    await request(app)
      .post(`/api/v1/software/${hrId}/verify-origin`)
      .set('Authorization', 'Bearer token-man-aal2');
    await request(app)
      .post(`/api/v1/software/${hrId}/activate`)
      .set('Authorization', 'Bearer token-man-aal2')
      .send({ initialAccessStatus: 'ON' });

    // Man Patel switches CRM OFF with Idempotency-Key
    const toggleOff = await request(app)
      .post(`/api/v1/software/${crmId}/toggle`)
      .set('Authorization', 'Bearer token-man-aal2')
      .set('Idempotency-Key', 'idem-crm-off-001')
      .send({ desiredStatus: 'OFF', reason: 'Maintenance window' });
    expect(toggleOff.status).toBe(200);
    expect(toggleOff.body.software.access_status).toBe('OFF');
    expect(toggleOff.body.deduplicated).toBe(false);

    // Duplicate retry with same Idempotency-Key does NOT call gateway again
    const callsBeforeRetry = pushSpy.mock.calls.length;
    const retryOff = await request(app)
      .post(`/api/v1/software/${crmId}/toggle`)
      .set('Authorization', 'Bearer token-man-aal2')
      .set('Idempotency-Key', 'idem-crm-off-001')
      .send({ desiredStatus: 'OFF' });
    expect(retryOff.status).toBe(200);
    expect(retryOff.body.deduplicated).toBe(true);
    expect(pushSpy.mock.calls.length).toBe(callsBeforeRetry);

    // HR Dashboard remains ON (independent control)
    const hrRecord = await store.getSoftwareById(hrId);
    expect(hrRecord?.access_status).toBe('ON');

    // Activity log accurately records Man Patel (never Process Analyst)
    const logs = await store.listActivityLogs({ softwareId: crmId, actionType: 'ACCESS_TOGGLE' });
    expect(logs[0]?.actor_name_snapshot).toBe('Man Patel');
    expect(logs[0]?.previous_status).toBe('ON');
    expect(logs[0]?.new_status).toBe('OFF');
  });

  it('retains previous verified state when gateway confirmation fails', async () => {
    const { app, store } = buildTestHarness({ failGateway: true });

    const createRes = await request(app)
      .post('/api/v1/software')
      .set('Authorization', 'Bearer token-analyst-aal2')
      .send({
        softwareName: 'Marketing Dashboard',
        softwareUrl: 'https://marketing.netbounce.com',
        hostingProvider: 'VERCEL',
        applicationType: 'Marketing',
        originReference: {
          targetUrl: 'https://nb-mkt.vercel.app',
          secretKeyRef: 'crm-secret',
        },
      });
    const id = createRes.body.software.id as string;
    await store.updateSoftware(id, {
      registration_status: 'ACTIVE',
      access_status: 'ON',
      domain_verified_at: new Date().toISOString(),
      origin_verified_at: new Date().toISOString(),
    });

    const toggleRes = await request(app)
      .post(`/api/v1/software/${id}/toggle`)
      .set('Authorization', 'Bearer token-analyst-aal2')
      .set('Idempotency-Key', 'idem-fail-001')
      .send({ desiredStatus: 'OFF' });

    expect(toggleRes.status).toBe(502);
    const after = await store.getSoftwareById(id);
    expect(after?.access_status).toBe('ON');

    const failedLogs = await store.listActivityLogs({
      softwareId: id,
      operationStatus: 'FAILED',
    });
    expect(failedLogs.length).toBe(1);
  });

  it('rejects direct-origin bypass vulnerability during origin verification and blocks secret storage in control_settings', async () => {
    const { app } = buildTestHarness({ bypassNotBlocked: true });

    const createRes = await request(app)
      .post('/api/v1/software')
      .set('Authorization', 'Bearer token-analyst-aal2')
      .send({
        softwareName: 'Open Origin App',
        softwareUrl: 'https://open.netbounce.com',
        hostingProvider: 'VERCEL',
        applicationType: 'Internal Tool',
        originReference: {
          targetUrl: 'https://open-origin.vercel.app',
          secretKeyRef: 'crm-secret',
        },
      });
    const id = createRes.body.software.id as string;
    const origRes = await request(app)
      .post(`/api/v1/software/${id}/verify-origin`)
      .set('Authorization', 'Bearer token-analyst-aal2');
    expect(origRes.body.verification.antiBypassEnforced).toBe(false);

    const secretSetting = await request(app)
      .patch('/api/v1/settings')
      .set('Authorization', 'Bearer token-analyst-aal2')
      .send({
        settingKey: 'cloudflare_api_token',
        settingValue: { token: 'plain-text' },
      });
    expect(secretSetting.status).toBe(400);
    expect(secretSetting.body.error.code).toBe('SENSITIVE_SETTING_FORBIDDEN');
  });

  it('prevents bypassing verification via PATCH registrationStatus=ACTIVE, enforces revoked admin lockout, enriches last_action, and keeps Access OFF separate from Health', async () => {
    const { app, store } = buildTestHarness();

    const createRes = await request(app)
      .post('/api/v1/software')
      .set('Authorization', 'Bearer token-analyst-aal2')
      .send({
        softwareName: 'Recruitment Dashboard',
        softwareUrl: 'https://recruit.netbounce.com',
        hostingProvider: 'AWS',
        applicationType: 'Recruitment',
        originReference: {
          targetUrl: 'https://recruit-origin.internal-netbounce.com',
          secretKeyRef: 'crm-secret',
        },
      });
    const id = createRes.body.software.id as string;

    // Attempt to force ACTIVE via PATCH without completing verification
    const bypassActivate = await request(app)
      .patch(`/api/v1/software/${id}`)
      .set('Authorization', 'Bearer token-analyst-aal2')
      .send({ registrationStatus: 'ACTIVE' });
    expect(bypassActivate.status).toBe(400);
    expect(bypassActivate.body.error.code).toBe('VERIFICATION_INCOMPLETE');

    // Enriched listSoftware includes last_action
    const listRes = await request(app)
      .get('/api/v1/software')
      .set('Authorization', 'Bearer token-analyst-aal2');
    expect(listRes.status).toBe(200);
    expect(listRes.body.software[0].last_action.action_type).toBe('REGISTER');

    // HealthMonitor keeps Access=OFF + healthy origin as HEALTHY even when gateway returns 503
    const sw = (await store.getSoftwareById(id))!;
    await store.updateSoftware(id, {
      registration_status: 'ACTIVE',
      access_status: 'OFF',
    });
    const offSw = (await store.getSoftwareById(id))!;
    const splitMonitor = new HealthMonitorService(
      store,
      { 'crm-secret': 'secret-crm-123' },
      5000,
      async (input) => {
        const u = String(input);
        if (u.includes('recruit.netbounce.com')) {
          return new Response('Unavailable', { status: 503 });
        }
        return new Response('OK', { status: 200 });
      }
    );
    const probeOutcome = await splitMonitor.checkSoftware(offSw);
    expect(probeOutcome.overallHealth).toBe('HEALTHY');
    expect(sw.access_status).toBe('ON');

    // Revoking Man Patel immediately blocks API calls and writes security_event
    await store.updateAdminActiveStatus(store.admins[1]!.id, false);
    const revokedRes = await request(app)
      .get('/api/v1/software')
      .set('Authorization', 'Bearer token-man-aal2');
    expect(revokedRes.status).toBe(403);
    expect(revokedRes.body.error.code).toBe('ACCOUNT_REVOKED');
    expect(
      store.securityEvents.some(
        (e) => e.event_type === 'REVOKED_ADMIN_ACCESS_DENIED' && e.outcome === 'DENIED'
      )
    ).toBe(true);
  });

  it('handles concurrent toggles cleanly, rotates encrypted origin secrets without exposing plaintext, records security_events, and replays paginated emergency logs idempotently', async () => {
    const swId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const page1: EmergencyAuditEntry[] = [
      {
        id: 'em-1',
        softwareId: swId,
        hostname: 'crm.netbounce.com',
        adminIdentifier: 'process_analyst',
        previousStatus: 'ON',
        newStatus: 'OFF',
        stateVersion: 10,
        reason: 'Incident 1',
        nonce: 'em-nonce-1',
        executedAt: '2026-12-01T10:00:00.000Z',
        replayedToDb: false,
      },
    ];
    const page2: EmergencyAuditEntry[] = [
      {
        id: 'em-2',
        softwareId: swId,
        hostname: 'crm.netbounce.com',
        adminIdentifier: 'man_patel',
        previousStatus: 'OFF',
        newStatus: 'ON',
        stateVersion: 11,
        reason: 'Incident 1 resolved',
        nonce: 'em-nonce-2',
        executedAt: '2026-12-01T10:05:00.000Z',
        replayedToDb: false,
      },
    ];

    const { app, store, gatewayState, ackedIds } = buildTestHarness({
      emergencyPages: [page1, page2],
    });

    // Seed active app
    const sw = await store.createSoftware({
      softwareName: 'NetBounce CRM',
      softwareUrl: 'https://crm.netbounce.com',
      normalizedHostname: 'crm.netbounce.com',
      hostingProvider: 'VERCEL',
      applicationType: 'CRM',
      originReference: { targetUrl: 'https://nb-crm.vercel.app', secretKeyRef: 'crm-secret' },
      gatewayReference: { dnsMode: 'CLOUDFLARE_DNS', doObjectName: 'crm.netbounce.com' },
      createdBy: store.admins[0]!.id,
    });
    await store.updateSoftware(sw.id, {
      registration_status: 'ACTIVE',
      domain_verified_at: new Date().toISOString(),
      origin_verified_at: new Date().toISOString(),
      gateway_verified_at: new Date().toISOString(),
    });

    // Login & logout audit events
    const meRes = await request(app)
      .get('/api/v1/me?auditLogin=true')
      .set('Authorization', 'Bearer token-analyst-aal2');
    expect(meRes.status).toBe(200);

    await request(app)
      .post('/api/v1/auth/logout-event')
      .set('Authorization', 'Bearer token-analyst-aal2')
      .send({ scope: 'local' });

    // Concurrent toggles on same app must serialize monotonically without version collision
    const [t1, t2] = await Promise.all([
      request(app)
        .post(`/api/v1/software/${sw.id}/toggle`)
        .set('Authorization', 'Bearer token-analyst-aal2')
        .set('Idempotency-Key', 'concurrent-key-1')
        .send({ desiredStatus: 'OFF' }),
      request(app)
        .post(`/api/v1/software/${sw.id}/toggle`)
        .set('Authorization', 'Bearer token-man-aal2')
        .set('Idempotency-Key', 'concurrent-key-2')
        .send({ desiredStatus: 'ON' }),
    ]);
    expect(t1.status).toBe(200);
    expect(t2.status).toBe(200);
    const updatedAfterConcurrent = await store.getSoftwareById(sw.id);
    expect(updatedAfterConcurrent?.state_version).toBe(3);

    // Rotate encrypted origin secret
    const rotRes = await request(app)
      .post(`/api/v1/software/${sw.id}/rotate-origin-secret`)
      .set('Authorization', 'Bearer token-man-aal2')
      .send({ reason: 'Quarterly key rotation' });
    expect(rotRes.status).toBe(200);
    expect(rotRes.body.secretVersion).toBe(2);
    expect(rotRes.body.gatewaySynced).toBe(true);
    expect(rotRes.body.oneTimeSecret).toMatch(/^nbsec_/);
    // Secret must never appear in stored logs or public software record
    expect(JSON.stringify(store.logs)).not.toContain(rotRes.body.oneTimeSecret);
    expect(JSON.stringify(store.securityEvents)).not.toContain(rotRes.body.oneTimeSecret);
    expect(JSON.stringify(rotRes.body.software)).not.toContain(rotRes.body.oneTimeSecret);
    expect(gatewayState.get('crm.netbounce.com')?.encryptedOriginSecret).toMatch(/^v1:/);

    // Paginated emergency replay across 2 pages + ACK
    const replay1 = await request(app)
      .post('/api/v1/emergency/replay-logs')
      .set('Authorization', 'Bearer token-analyst-aal2')
      .send({});
    expect(replay1.status).toBe(200);
    expect(replay1.body).toEqual({ imported: 2, acknowledged: 2, pagesProcessed: 2 });
    expect(ackedIds).toEqual(['em-1', 'em-2']);

    // Re-running replay does not create duplicate audit records
    const replay2 = await request(app)
      .post('/api/v1/emergency/replay-logs')
      .set('Authorization', 'Bearer token-analyst-aal2')
      .send({});
    expect(replay2.body.imported).toBe(0);

    // Security events endpoint returns login, logout, rotation, and emergency events
    const secRes = await request(app)
      .get('/api/v1/security-events')
      .set('Authorization', 'Bearer token-analyst-aal2');
    expect(secRes.status).toBe(200);
    const types = (secRes.body.events as SecurityEvent[]).map((e) => e.event_type);
    expect(types).toContain('ADMIN_LOGIN_VERIFIED');
    expect(types).toContain('ADMIN_LOGOUT');
    expect(types).toContain('ORIGIN_SECRET_ROTATED');
    expect(types).toContain('EMERGENCY_RECOVERY_EXECUTED');
  });

  it('creates, edits ID/password, and deletes administrator users while protecting self-delete and audit logs', async () => {
    const { app, store } = buildTestHarness();

    // Create new user (e.g., Aditi)
    const createRes = await request(app)
      .post('/api/v1/users')
      .set('Authorization', 'Bearer token-analyst-aal2')
      .send({
        name: 'Aditi (Process Analyst)',
        email: 'aditi.m@netbounceplacement.com',
        password: 'StrongPassword#2026',
      });
    expect(createRes.status).toBe(201);
    const createdId = createRes.body.user.id as string;
    expect(JSON.stringify(store.securityEvents)).not.toContain('StrongPassword#2026');

    // Duplicate email rejected
    const dupRes = await request(app)
      .post('/api/v1/users')
      .set('Authorization', 'Bearer token-analyst-aal2')
      .send({
        name: 'Duplicate Aditi',
        email: 'aditi.m@netbounceplacement.com',
        password: 'AnotherStrong#2026',
      });
    expect(dupRes.status).toBe(409);

    // Edit user email + password
    const editRes = await request(app)
      .patch(`/api/v1/users/${createdId}`)
      .set('Authorization', 'Bearer token-analyst-aal2')
      .send({
        email: 'aditi.updated@netbounceplacement.com',
        password: 'NewStrongPassword#99',
      });
    expect(editRes.status).toBe(200);
    expect(editRes.body.user.email).toBe('aditi.updated@netbounceplacement.com');
    expect(JSON.stringify(store.securityEvents)).not.toContain('NewStrongPassword#99');

    // Self-delete is blocked
    const selfDel = await request(app)
      .delete(`/api/v1/users/${store.admins[0]!.id}`)
      .set('Authorization', 'Bearer token-analyst-aal2');
    expect(selfDel.status).toBe(400);
    expect(selfDel.body.error.code).toBe('SELF_DELETE_BLOCKED');

    // Delete created user
    const delRes = await request(app)
      .delete(`/api/v1/users/${createdId}`)
      .set('Authorization', 'Bearer token-analyst-aal2');
    expect(delRes.status).toBe(200);
    expect(store.admins.some((a) => a.id === createdId)).toBe(false);
  });

  it('supports DIRECT_VERCEL_MIDDLEWARE mode for raw *.vercel.app URLs and toggles ON/OFF via DB without Cloudflare DO', async () => {
    const unguarded = buildTestHarness({ bypassNotBlocked: true });
    const unguardedCreate = await request(unguarded.app)
      .post('/api/v1/software')
      .set('Authorization', 'Bearer token-analyst-aal2')
      .send({
        softwareName: 'Vercel CRM Unguarded',
        softwareUrl: 'https://netbounce-placement-crm.vercel.app',
        hostingProvider: 'VERCEL',
        applicationType: 'CRM',
        originReference: {
          targetUrl: 'https://netbounce-placement-crm.vercel.app',
          healthCheckPath: '/',
          secretKeyRef: 'crm-secret',
        },
        gatewayReference: {
          dnsMode: 'DIRECT_VERCEL_MIDDLEWARE',
        },
      });
    expect(unguardedCreate.status).toBe(201);
    const failProbe = await request(unguarded.app)
      .post(`/api/v1/software/${unguardedCreate.body.software.id}/verify-origin`)
      .set('Authorization', 'Bearer token-analyst-aal2')
      .send({});
    expect(failProbe.status).toBe(200);
    expect(failProbe.body.verification.antiBypassEnforced).toBe(false);

    const { app, pushSpy } = buildTestHarness();
    const createRes = await request(app)
      .post('/api/v1/software')
      .set('Authorization', 'Bearer token-analyst-aal2')
      .send({
        softwareName: 'NetBounce CRM',
        softwareUrl: 'https://netbounce-placement-crm.vercel.app',
        hostingProvider: 'VERCEL',
        applicationType: 'CRM',
        originReference: {
          targetUrl: 'https://netbounce-placement-crm.vercel.app',
          healthCheckPath: '/',
          secretKeyRef: 'crm-secret',
        },
        gatewayReference: {
          dnsMode: 'DIRECT_VERCEL_MIDDLEWARE',
        },
      });
    expect(createRes.status).toBe(201);
    const swId = createRes.body.software.id as string;

    const domRes = await request(app)
      .post(`/api/v1/software/${swId}/verify-domain`)
      .set('Authorization', 'Bearer token-analyst-aal2')
      .send({});
    expect(domRes.status).toBe(200);
    expect(domRes.body.verification.verified).toBe(true);
    expect(domRes.body.verification.method).toBe('VERCEL_EDGE');

    const origRes = await request(app)
      .post(`/api/v1/software/${swId}/verify-origin`)
      .set('Authorization', 'Bearer token-analyst-aal2')
      .send({});
    expect(origRes.status).toBe(200);
    expect(origRes.body.verification.originReachable).toBe(true);
    expect(origRes.body.verification.antiBypassEnforced).toBe(true);

    const actRes = await request(app)
      .post(`/api/v1/software/${swId}/activate`)
      .set('Authorization', 'Bearer token-analyst-aal2')
      .send({ initialAccessStatus: 'ON' });
    expect(actRes.status).toBe(200);
    expect(actRes.body.software.registration_status).toBe('ACTIVE');
    expect(actRes.body.software.access_status).toBe('ON');

    const toggleOffRes = await request(app)
      .post(`/api/v1/software/${swId}/toggle`)
      .set('Authorization', 'Bearer token-analyst-aal2')
      .set('Idempotency-Key', 'idem-direct-vercel-off-1')
      .send({ desiredStatus: 'OFF', reason: 'Direct Vercel edge disable test' });
    expect(toggleOffRes.status).toBe(200);
    expect(toggleOffRes.body.software.access_status).toBe('OFF');
    expect(pushSpy).not.toHaveBeenCalled();

    const delSwRes = await request(app)
      .delete(`/api/v1/software/${swId}`)
      .set('Authorization', 'Bearer token-analyst-aal2');
    expect(delSwRes.status).toBe(200);
    expect(delSwRes.body).toEqual({ deleted: true, id: swId });
  });
});
