import { AppStateDO } from './durable-objects/AppStateDO.js';
import { handleEmergencyRecovery } from './handlers/emergencyRecovery.js';
import { handleInternalAdmin } from './handlers/internalAdmin.js';
import { handlePublicProxy } from './handlers/publicProxy.js';
import type { WorkerEnv } from './types.js';

export { AppStateDO };

function isAdminHostname(hostname: string, env: WorkerEnv): boolean {
  const configured = (env.ADMIN_HOSTNAMES ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return configured.includes(hostname.toLowerCase());
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname.startsWith('/internal/v1/')) {
      if (env.ADMIN_HOSTNAMES && !isAdminHostname(url.hostname, env)) {
        return Response.json({ error: 'FORBIDDEN_ADMIN_HOSTNAME' }, { status: 403 });
      }
      return handleInternalAdmin(request, env);
    }

    if (url.pathname.startsWith('/emergency/v1/toggle')) {
      if (env.ADMIN_HOSTNAMES && !isAdminHostname(url.hostname, env)) {
        return Response.json({ error: 'FORBIDDEN_RECOVERY_HOSTNAME' }, { status: 403 });
      }
      return handleEmergencyRecovery(request, env);
    }

    return handlePublicProxy(request, env);
  },
};
