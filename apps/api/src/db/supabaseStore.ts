import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import WebSocket from 'ws';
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
import type {
  ControlStore,
  CreateSoftwareInput,
  LogFilterParams,
  SecurityEventFilterParams,
  TokenVerifier,
  VerifiedAuthIdentity,
} from './types.js';

const PUBLIC_SOFTWARE_COLUMNS =
  'id, software_name, software_url, normalized_hostname, hosting_provider, application_type, origin_reference, gateway_reference, access_status, health_status, registration_status, state_version, domain_verified_at, origin_verified_at, gateway_verified_at, origin_secret_version, origin_secret_rotated_at, created_by, created_at, updated_at';

function decodeJwtAalClaim(jwt: string): string | null {
  try {
    const parts = jwt.split('.');
    if (parts.length !== 3 || !parts[1]) return null;
    const json = Buffer.from(parts[1], 'base64url').toString('utf8');
    const payload = JSON.parse(json) as { aal?: unknown };
    return typeof payload.aal === 'string' ? payload.aal : null;
  } catch {
    return null;
  }
}

export class SupabaseTokenVerifier implements TokenVerifier {
  constructor(private readonly client: SupabaseClient) {}

  async verifyBearerToken(token: string): Promise<VerifiedAuthIdentity | null> {
    const { data, error } = await this.client.auth.getUser(token);
    if (error || !data.user || !data.user.email) {
      return null;
    }
    return {
      authUserId: data.user.id,
      email: data.user.email,
      aal: decodeJwtAalClaim(token),
    };
  }
}

export class SupabaseControlStore implements ControlStore {
  private readonly client: SupabaseClient;

  constructor(supabaseUrl: string, serviceRoleKey: string) {
    if (typeof globalThis.WebSocket === 'undefined') {
      globalThis.WebSocket = WebSocket as unknown as typeof globalThis.WebSocket;
    }
    this.client = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }

  getClient(): SupabaseClient {
    return this.client;
  }

  async getAdminByAuthUserId(authUserId: string): Promise<AdminUser | null> {
    const { data, error } = await this.client
      .from('admin_users')
      .select('*')
      .eq('auth_user_id', authUserId)
      .maybeSingle();
    if (error) throw error;
    return data as AdminUser | null;
  }

  async getAdminById(id: string): Promise<AdminUser | null> {
    const { data, error } = await this.client
      .from('admin_users')
      .select('*')
      .eq('id', id)
      .maybeSingle();
    if (error) throw error;
    return data as AdminUser | null;
  }

  async getAdminByEmailOrIdentifier(identifier: string): Promise<AdminUser | null> {
    const normalized = identifier.toLowerCase();
    const { data, error } = await this.client.from('admin_users').select('*');
    if (error) throw error;
    const rows = (data ?? []) as AdminUser[];
    return (
      rows.find(
        (a) =>
          a.email.toLowerCase() === normalized ||
          a.name.toLowerCase().replace(/\s+/g, '_') === normalized
      ) ?? null
    );
  }

  async listAdmins(): Promise<AdminUser[]> {
    const { data, error } = await this.client
      .from('admin_users')
      .select('*')
      .order('created_at', { ascending: true });
    if (error) throw error;
    return (data ?? []) as AdminUser[];
  }

  async createAdminUser(input: {
    name: string;
    email: string;
    password: string;
  }): Promise<AdminUser> {
    const email = input.email.toLowerCase();
    const { data: authCreated, error: authErr } = await this.client.auth.admin.createUser({
      email,
      password: input.password,
      email_confirm: true,
      user_metadata: { name: input.name },
    });
    if (authErr || !authCreated.user) {
      throw authErr ?? new Error('Failed to create Supabase Auth user');
    }

    const { data, error } = await this.client
      .from('admin_users')
      .insert({
        auth_user_id: authCreated.user.id,
        name: input.name,
        email,
        role: 'CONTROL_ADMIN',
        is_active: true,
      })
      .select('*')
      .single();

    if (error) {
      await this.client.auth.admin.deleteUser(authCreated.user.id).catch(() => undefined);
      throw error;
    }
    return data as AdminUser;
  }

  async updateAdminUser(
    id: string,
    patch: { name?: string; email?: string; password?: string }
  ): Promise<AdminUser> {
    const existing = await this.getAdminById(id);
    if (!existing) {
      throw new Error('Administrator not found');
    }

    const authPatch: {
      email?: string;
      password?: string;
      user_metadata?: { name: string };
      email_confirm?: boolean;
    } = {};
    if (patch.email) {
      authPatch.email = patch.email.toLowerCase();
      authPatch.email_confirm = true;
    }
    if (patch.password) {
      authPatch.password = patch.password;
    }
    if (patch.name) {
      authPatch.user_metadata = { name: patch.name };
    }

    if (Object.keys(authPatch).length > 0) {
      const { error: authErr } = await this.client.auth.admin.updateUserById(
        existing.auth_user_id,
        authPatch
      );
      if (authErr) throw authErr;
    }

    const dbPatch: { name?: string; email?: string } = {};
    if (patch.name) dbPatch.name = patch.name;
    if (patch.email) dbPatch.email = patch.email.toLowerCase();

    if (Object.keys(dbPatch).length === 0) {
      return existing;
    }

    const { data, error } = await this.client
      .from('admin_users')
      .update(dbPatch)
      .eq('id', id)
      .select('*')
      .single();
    if (error) throw error;
    return data as AdminUser;
  }

  async updateAdminActiveStatus(id: string, isActive: boolean): Promise<AdminUser> {
    const existing = await this.getAdminById(id);
    if (existing) {
      await this.client.auth.admin
        .updateUserById(existing.auth_user_id, {
          ban_duration: isActive ? 'none' : '876000h',
        })
        .catch(() => undefined);
    }

    const { data, error } = await this.client
      .from('admin_users')
      .update({ is_active: isActive })
      .eq('id', id)
      .select('*')
      .single();
    if (error) throw error;
    return data as AdminUser;
  }

  async deleteAdminUser(id: string): Promise<void> {
    const existing = await this.getAdminById(id);
    if (!existing) {
      throw new Error('Administrator not found');
    }

    const { error } = await this.client.from('admin_users').delete().eq('id', id);
    if (error) throw error;

    const { error: authErr } = await this.client.auth.admin.deleteUser(
      existing.auth_user_id
    );
    if (authErr) throw authErr;
  }

  async listSoftware(filters?: {
    search?: string;
    provider?: HostingProvider;
    accessStatus?: AccessStatus;
    healthStatus?: HealthStatus;
  }): Promise<SoftwareRecord[]> {
    let query = this.client
      .from('software_registry')
      .select(PUBLIC_SOFTWARE_COLUMNS)
      .order('created_at', { ascending: false });

    if (filters?.provider) query = query.eq('hosting_provider', filters.provider);
    if (filters?.accessStatus) query = query.eq('access_status', filters.accessStatus);
    if (filters?.healthStatus) query = query.eq('health_status', filters.healthStatus);

    const { data, error } = await query;
    if (error) throw error;
    const rows = (data ?? []) as SoftwareRecord[];
    if (filters?.search) {
      const q = filters.search.toLowerCase();
      return rows.filter(
        (r) =>
          r.software_name.toLowerCase().includes(q) ||
          r.software_url.toLowerCase().includes(q) ||
          r.application_type.toLowerCase().includes(q)
      );
    }
    return rows;
  }

  async getSoftwareById(id: string): Promise<SoftwareRecord | null> {
    const { data, error } = await this.client
      .from('software_registry')
      .select(PUBLIC_SOFTWARE_COLUMNS)
      .eq('id', id)
      .maybeSingle();
    if (error) throw error;
    return data as SoftwareRecord | null;
  }

  async getSoftwareByUrlOrHostname(
    url: string,
    hostname: string
  ): Promise<SoftwareRecord | null> {
    const { data, error } = await this.client
      .from('software_registry')
      .select(PUBLIC_SOFTWARE_COLUMNS)
      .or(`software_url.eq.${url},normalized_hostname.eq.${hostname}`)
      .maybeSingle();
    if (error) throw error;
    return data as SoftwareRecord | null;
  }

  async getEncryptedOriginSecret(id: string): Promise<string | null> {
    const { data, error } = await this.client
      .from('software_registry')
      .select('encrypted_origin_secret')
      .eq('id', id)
      .maybeSingle();
    if (error) throw error;
    return (data as { encrypted_origin_secret?: string | null } | null)?.encrypted_origin_secret ?? null;
  }

  async createSoftware(input: CreateSoftwareInput): Promise<SoftwareRecord> {
    const { data, error } = await this.client
      .from('software_registry')
      .insert({
        software_name: input.softwareName,
        software_url: input.softwareUrl,
        normalized_hostname: input.normalizedHostname,
        hosting_provider: input.hostingProvider,
        application_type: input.applicationType,
        origin_reference: input.originReference,
        gateway_reference: input.gatewayReference,
        encrypted_origin_secret: input.encryptedOriginSecret ?? null,
        created_by: input.createdBy,
      })
      .select(PUBLIC_SOFTWARE_COLUMNS)
      .single();
    if (error) throw error;
    return data as SoftwareRecord;
  }

  async updateSoftware(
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
  ): Promise<SoftwareRecord> {
    const { data, error } = await this.client
      .from('software_registry')
      .update(patch)
      .eq('id', id)
      .select(PUBLIC_SOFTWARE_COLUMNS)
      .single();
    if (error) throw error;
    return data as SoftwareRecord;
  }

  async deleteSoftware(id: string): Promise<void> {
    const { error } = await this.client.from('software_registry').delete().eq('id', id);
    if (error) {
      const code = (error as { code?: string }).code;
      if (code === '23503') {
        throw new Error(
          'Database foreign key prevented deletion. Run supabase/migrations/0007_software_delete_fk.sql in Supabase SQL Editor first.'
        );
      }
      throw new Error(error.message || 'Failed to delete software from database');
    }
  }

  async findOperationByIdempotencyKey(
    softwareId: string,
    idempotencyKey: string
  ): Promise<ControlOperation | null> {
    const { data, error } = await this.client
      .from('control_operations')
      .select('*')
      .eq('software_id', softwareId)
      .eq('idempotency_key', idempotencyKey)
      .maybeSingle();
    if (error) throw error;
    return data as ControlOperation | null;
  }

  async listPendingOperations(): Promise<ControlOperation[]> {
    const { data, error } = await this.client
      .from('control_operations')
      .select('*')
      .in('operation_status', ['PENDING', 'IN_PROGRESS'])
      .order('created_at', { ascending: false });
    if (error) throw error;
    return (data ?? []) as ControlOperation[];
  }

  async listLatestSuccessfulOperations(): Promise<ControlOperation[]> {
    const { data, error } = await this.client
      .from('control_operations')
      .select('*')
      .eq('operation_status', 'SUCCEEDED')
      .order('completed_at', { ascending: false })
      .limit(200);
    if (error) throw error;
    return (data ?? []) as ControlOperation[];
  }

  async createOperation(input: {
    softwareId: string;
    requestedBy: string;
    requestedStatus: AccessStatus;
    targetVersion: number;
    idempotencyKey: string;
    executionChannel: ExecutionChannel;
    initialStatus?: OperationStatus;
  }): Promise<ControlOperation> {
    const { data, error } = await this.client
      .from('control_operations')
      .insert({
        software_id: input.softwareId,
        requested_by: input.requestedBy,
        requested_status: input.requestedStatus,
        target_version: input.targetVersion,
        operation_status: input.initialStatus ?? 'PENDING',
        idempotency_key: input.idempotencyKey,
        execution_channel: input.executionChannel,
      })
      .select('*')
      .single();
    if (error) throw error;
    return data as ControlOperation;
  }

  async updateOperation(
    id: string,
    patch: {
      operationStatus: OperationStatus;
      completedAt?: string;
      errorDetails?: string | null;
    }
  ): Promise<ControlOperation> {
    const { data, error } = await this.client
      .from('control_operations')
      .update({
        operation_status: patch.operationStatus,
        completed_at: patch.completedAt ?? null,
        error_details: patch.errorDetails ?? null,
      })
      .eq('id', id)
      .select('*')
      .single();
    if (error) throw error;
    return data as ControlOperation;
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
  }): Promise<SoftwareActivityLog> {
    const { data, error } = await this.client
      .from('software_activity_logs')
      .insert({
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
      })
      .select('*')
      .single();
    if (error) throw error;
    return data as SoftwareActivityLog;
  }

  async hasEmergencyNonceLogged(nonce: string): Promise<boolean> {
    const { data, error } = await this.client
      .from('software_activity_logs')
      .select('id')
      .eq('action_type', 'EMERGENCY_TOGGLE')
      .contains('metadata', { emergencyNonce: nonce })
      .limit(1);
    if (error) throw error;
    return (data ?? []).length > 0;
  }

  async listActivityLogs(filters: LogFilterParams): Promise<SoftwareActivityLog[]> {
    let query = this.client
      .from('software_activity_logs')
      .select('*')
      .order('created_at', { ascending: false });

    if (filters.softwareId) query = query.eq('software_id', filters.softwareId);
    if (filters.adminId) query = query.eq('performed_by', filters.adminId);
    if (filters.actionType) query = query.eq('action_type', filters.actionType);
    if (filters.operationStatus) query = query.eq('operation_status', filters.operationStatus);
    if (filters.from) query = query.gte('created_at', filters.from);
    if (filters.to) query = query.lte('created_at', filters.to);

    const limit = Math.min(filters.limit ?? 50, 200);
    const offset = filters.offset ?? 0;
    query = query.range(offset, offset + limit - 1);

    const { data, error } = await query;
    if (error) throw error;
    return (data ?? []) as SoftwareActivityLog[];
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
  }): Promise<SecurityEvent> {
    const { data, error } = await this.client
      .from('security_events')
      .insert({
        event_type: input.eventType,
        actor_admin_id: input.actorAdminId ?? null,
        actor_email: input.actorEmail ?? null,
        target_admin_id: input.targetAdminId ?? null,
        target_software_id: input.targetSoftwareId ?? null,
        outcome: input.outcome,
        ip_address: input.ipAddress ?? null,
        user_agent: input.userAgent ?? null,
        details: input.details ?? null,
      })
      .select('*')
      .single();
    if (error) throw error;
    return data as SecurityEvent;
  }

  async listSecurityEvents(
    filters: SecurityEventFilterParams = {}
  ): Promise<SecurityEvent[]> {
    let query = this.client
      .from('security_events')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(Math.min(filters.limit ?? 100, 200));

    if (filters.eventType) query = query.eq('event_type', filters.eventType);
    if (filters.outcome) query = query.eq('outcome', filters.outcome);

    const { data, error } = await query;
    if (error) throw error;
    return (data ?? []) as SecurityEvent[];
  }

  async recordHealthCheck(input: {
    softwareId: string;
    probeTarget: ProbeTarget;
    healthStatus: HealthStatus;
    responseTime: number | null;
    responseCode: number | null;
    errorDetails: string | null;
  }): Promise<SoftwareHealthCheck> {
    const { data, error } = await this.client
      .from('software_health_checks')
      .insert({
        software_id: input.softwareId,
        probe_target: input.probeTarget,
        health_status: input.healthStatus,
        response_time: input.responseTime,
        response_code: input.responseCode,
        error_details: input.errorDetails,
      })
      .select('*')
      .single();
    if (error) throw error;
    return data as SoftwareHealthCheck;
  }

  async listHealthChecks(
    softwareId?: string,
    limit = 100
  ): Promise<SoftwareHealthCheck[]> {
    let query = this.client
      .from('software_health_checks')
      .select('*')
      .order('checked_at', { ascending: false })
      .limit(Math.min(limit, 500));

    if (softwareId) query = query.eq('software_id', softwareId);

    const { data, error } = await query;
    if (error) throw error;
    return (data ?? []) as SoftwareHealthCheck[];
  }

  async listSettings(): Promise<ControlSetting[]> {
    const { data, error } = await this.client
      .from('control_settings')
      .select('*')
      .order('setting_key', { ascending: true });
    if (error) throw error;
    return (data ?? []) as ControlSetting[];
  }

  async getSetting(key: string): Promise<ControlSetting | null> {
    const { data, error } = await this.client
      .from('control_settings')
      .select('*')
      .eq('setting_key', key)
      .maybeSingle();
    if (error) throw error;
    return data as ControlSetting | null;
  }

  async upsertSetting(
    key: string,
    value: Record<string, unknown>,
    updatedBy: string
  ): Promise<ControlSetting> {
    const { data, error } = await this.client
      .from('control_settings')
      .upsert(
        {
          setting_key: key,
          setting_value: value,
          updated_by: updatedBy,
        },
        { onConflict: 'setting_key' }
      )
      .select('*')
      .single();
    if (error) throw error;
    return data as ControlSetting;
  }
}
