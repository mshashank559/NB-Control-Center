import type {
  AccessStatus,
  AdminUser,
  ControlOperation,
  ControlSetting,
  HostingProvider,
  SecurityEvent,
  SoftwareActivityLog,
  SoftwareHealthCheck,
  SoftwareRecord,
} from '@netbounce/shared';
import { supabase } from './supabase';

const API_BASE =
  (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? 'http://localhost:4000/api/v1';

export class ApiClientError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string
  ) {
    super(message);
  }
}

async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;

  const headers = new Headers(init.headers);
  headers.set('content-type', 'application/json');
  if (token) {
    headers.set('authorization', `Bearer ${token}`);
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers,
  });

  const text = await res.text();
  const json = text ? (JSON.parse(text) as Record<string, unknown>) : {};

  if (!res.ok) {
    const errObj = json.error as { code?: string; message?: string } | undefined;
    throw new ApiClientError(
      res.status,
      errObj?.code ?? 'API_ERROR',
      errObj?.message ?? `Request failed with HTTP ${res.status}`
    );
  }

  return json as T;
}

export interface OverviewResponse {
  summary: {
    totalSoftware: number;
    activeSoftware: number;
    totalOn: number;
    totalOff: number;
    healthy: number;
    unhealthy: number;
    unknown: number;
  };
  recentActivities: SoftwareActivityLog[];
}

export const apiClient = {
  getMe(auditLogin = false) {
    return apiFetch<{
      admin: {
        id: string;
        name: string;
        email: string;
        role: string;
        is_active: boolean;
        mfaVerified: boolean;
        hasEmergencyKey: boolean;
      };
    }>(`/me${auditLogin ? '?auditLogin=true' : ''}`);
  },

  recordLogoutEvent(scope: 'local' | 'global' = 'local') {
    return apiFetch<{ recorded: boolean }>('/auth/logout-event', {
      method: 'POST',
      body: JSON.stringify({ scope }),
    });
  },

  getOverview() {
    return apiFetch<OverviewResponse>('/overview');
  },

  listSoftware(params?: {
    search?: string;
    provider?: string;
    access?: string;
    health?: string;
  }) {
    const qs = new URLSearchParams();
    if (params?.search) qs.set('search', params.search);
    if (params?.provider) qs.set('provider', params.provider);
    if (params?.access) qs.set('access', params.access);
    if (params?.health) qs.set('health', params.health);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiFetch<{ software: SoftwareRecord[] }>(`/software${suffix}`);
  },

  createSoftware(payload: {
    softwareName: string;
    softwareUrl: string;
    hostingProvider: HostingProvider;
    applicationType: string;
    originReference: {
      targetUrl: string;
      awsTopology?: 'ALB' | 'CLOUDFRONT_S3' | 'API_GATEWAY' | 'AMPLIFY' | 'APP_RUNNER';
      region?: string;
      healthCheckPath?: string;
      secretKeyRef?: string;
    };
    gatewayReference?: {
      dnsMode: 'CLOUDFLARE_DNS' | 'CLOUDFLARE_FOR_SAAS' | 'DIRECT_VERCEL_MIDDLEWARE';
      cnameTarget?: string;
    };
  }) {
    return apiFetch<{ software: SoftwareRecord }>('/software', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateSoftware(
    id: string,
    payload: {
      softwareName?: string;
      applicationType?: string;
      originReference?: {
        targetUrl: string;
        healthCheckPath?: string;
        secretKeyRef?: string;
      };
      gatewayReference?: {
        dnsMode: 'CLOUDFLARE_DNS' | 'CLOUDFLARE_FOR_SAAS' | 'DIRECT_VERCEL_MIDDLEWARE';
        cnameTarget?: string;
      };
      registrationStatus?: 'ACTIVE' | 'INACTIVE';
    }
  ) {
    return apiFetch<{ software: SoftwareRecord }>(`/software/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  deleteSoftware(id: string) {
    return apiFetch<{ deleted: boolean; id: string }>(`/software/${id}`, {
      method: 'DELETE',
    });
  },

  verifyDomain(id: string) {
    return apiFetch<{ verification: { verified: boolean; method: string; details: string } }>(
      `/software/${id}/verify-domain`,
      { method: 'POST', body: JSON.stringify({}) }
    );
  },

  verifyOrigin(id: string) {
    return apiFetch<{
      verification: {
        originReachable: boolean;
        antiBypassEnforced: boolean;
        authorizedStatusCode: number | null;
        directBypassStatusCode: number | null;
        details: string;
      };
    }>(`/software/${id}/verify-origin`, { method: 'POST', body: JSON.stringify({}) });
  },

  activateSoftware(id: string, initialAccessStatus: AccessStatus = 'ON') {
    return apiFetch<{ software: SoftwareRecord }>(`/software/${id}/activate`, {
      method: 'POST',
      body: JSON.stringify({ initialAccessStatus }),
    });
  },

  toggleSoftware(id: string, desiredStatus: AccessStatus, reason?: string) {
    return apiFetch<{
      software: SoftwareRecord;
      operation: ControlOperation;
      deduplicated: boolean;
    }>(`/software/${id}/toggle`, {
      method: 'POST',
      headers: {
        'Idempotency-Key': crypto.randomUUID(),
      },
      body: JSON.stringify({ desiredStatus, reason }),
    });
  },

  reconcileSoftware(id: string) {
    return apiFetch<{ reconciled: boolean; software: SoftwareRecord }>(
      `/software/${id}/reconcile`,
      { method: 'POST', body: JSON.stringify({}) }
    );
  },

  runHealthCheck(id: string) {
    return apiFetch<{ overallHealth: string }>(`/software/${id}/health-check`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  listLogs(params?: {
    softwareId?: string;
    adminId?: string;
    action?: string;
    status?: string;
    from?: string;
    to?: string;
  }) {
    const qs = new URLSearchParams();
    if (params?.softwareId) qs.set('softwareId', params.softwareId);
    if (params?.adminId) qs.set('adminId', params.adminId);
    if (params?.action) qs.set('action', params.action);
    if (params?.status) qs.set('status', params.status);
    if (params?.from) qs.set('from', params.from);
    if (params?.to) qs.set('to', params.to);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiFetch<{ logs: SoftwareActivityLog[] }>(`/logs${suffix}`);
  },

  listHealthChecks(softwareId?: string) {
    const suffix = softwareId ? `?softwareId=${encodeURIComponent(softwareId)}` : '';
    return apiFetch<{ checks: SoftwareHealthCheck[] }>(`/health${suffix}`);
  },

  listUsers() {
    return apiFetch<{ users: AdminUser[] }>('/users');
  },

  createUser(payload: { name: string; email: string; password: string }) {
    return apiFetch<{ user: AdminUser }>('/users', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateUser(id: string, payload: { name?: string; email?: string; password?: string }) {
    return apiFetch<{ user: AdminUser }>(`/users/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  deleteUser(id: string) {
    return apiFetch<{ deleted: boolean; id: string }>(`/users/${id}`, {
      method: 'DELETE',
    });
  },

  updateUserStatus(id: string, isActive: boolean) {
    return apiFetch<{ user: AdminUser }>(`/users/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ isActive }),
    });
  },

  listSettings() {
    return apiFetch<{ settings: ControlSetting[] }>('/settings');
  },

  updateSetting(settingKey: string, settingValue: Record<string, unknown>) {
    return apiFetch<{ setting: ControlSetting }>('/settings', {
      method: 'PATCH',
      body: JSON.stringify({ settingKey, settingValue }),
    });
  },

  replayEmergencyLogs() {
    return apiFetch<{ imported: number; acknowledged?: number; pagesProcessed?: number }>(
      '/emergency/replay-logs',
      {
        method: 'POST',
        body: JSON.stringify({}),
      }
    );
  },

  rotateOriginSecret(id: string, reason?: string) {
    return apiFetch<{
      software: SoftwareRecord;
      secretVersion: number;
      oneTimeSecret: string;
      gatewaySynced: boolean;
    }>(`/software/${id}/rotate-origin-secret`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  },

  listSecurityEvents(limit = 50) {
    return apiFetch<{ events: SecurityEvent[] }>(`/security-events?limit=${limit}`);
  },
};
