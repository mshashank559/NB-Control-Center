import { Router, type NextFunction, type Response } from 'express';
import {
  ActivateSoftwareSchema,
  CreateAdminUserSchema,
  CreateSoftwareSchema,
  normalizeWebsiteUrl,
  RotateOriginSecretSchema,
  ToggleSoftwareSchema,
  UpdateAdminStatusSchema,
  UpdateAdminUserSchema,
  UpdateControlSettingSchema,
  UpdateSoftwareSchema,
  type AccessStatus,
  type HealthStatus,
  type HostingProvider,
  type SecurityEventOutcome,
} from '@netbounce/shared';
import type { ControlStore } from '../db/types.js';
import type { AuthenticatedRequest } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import type { ControlService } from '../services/controlService.js';
import type { HealthMonitorService } from '../services/healthMonitor.js';

const SENSITIVE_SETTING_PATTERN = /(secret|token|password|private_key|service_role|api_key)/i;

function asyncRoute(
  fn: (req: AuthenticatedRequest, res: Response, next: NextFunction) => Promise<void>
) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    void fn(req, res, next).catch(next);
  };
}

function requireAdmin(req: AuthenticatedRequest) {
  if (!req.admin) {
    throw new AppError(401, 'UNAUTHORIZED', 'Missing authenticated admin context');
  }
  return req.admin;
}

export function createApiRouter(deps: {
  store: ControlStore;
  controlService: ControlService;
  healthMonitor: HealthMonitorService;
}): Router {
  const router = Router();
  const { store, controlService, healthMonitor } = deps;

  router.get(
    '/me',
    asyncRoute(async (req, res) => {
      const admin = requireAdmin(req);
      if (req.query.auditLogin === 'true') {
        await store.appendSecurityEvent({
          eventType: 'ADMIN_LOGIN_VERIFIED',
          actorAdminId: admin.id,
          actorEmail: admin.email,
          outcome: 'SUCCEEDED',
          ipAddress: req.ip ?? null,
          userAgent: req.header('user-agent') ?? null,
          details: { aal: req.authAal ?? null },
        });
      }
      res.json({
        admin: {
          id: admin.id,
          name: admin.name,
          email: admin.email,
          role: admin.role,
          is_active: admin.is_active,
          mfaVerified: req.authAal === 'aal2',
          hasEmergencyKey: Boolean(admin.emergency_pubkey),
        },
      });
    })
  );

  router.post(
    '/auth/logout-event',
    asyncRoute(async (req, res) => {
      const admin = requireAdmin(req);
      const scope =
        typeof req.body?.scope === 'string' && req.body.scope === 'global'
          ? 'global'
          : 'local';
      await store.appendSecurityEvent({
        eventType: scope === 'global' ? 'ADMIN_GLOBAL_LOGOUT' : 'ADMIN_LOGOUT',
        actorAdminId: admin.id,
        actorEmail: admin.email,
        outcome: 'SUCCEEDED',
        ipAddress: req.ip ?? null,
        userAgent: req.header('user-agent') ?? null,
        details: { scope },
      });
      res.json({ recorded: true });
    })
  );

  router.get(
    '/overview',
    asyncRoute(async (_req, res) => {
      const [apps, recentLogs] = await Promise.all([
        store.listSoftware(),
        store.listActivityLogs({ limit: 10 }),
      ]);

      res.json({
        summary: {
          totalSoftware: apps.length,
          activeSoftware: apps.filter((a) => a.registration_status === 'ACTIVE').length,
          totalOn: apps.filter((a) => a.access_status === 'ON').length,
          totalOff: apps.filter((a) => a.access_status === 'OFF').length,
          healthy: apps.filter((a) => a.health_status === 'HEALTHY').length,
          unhealthy: apps.filter(
            (a) => a.health_status === 'UNHEALTHY' || a.health_status === 'UNREACHABLE'
          ).length,
          unknown: apps.filter((a) => a.health_status === 'UNKNOWN').length,
        },
        recentActivities: recentLogs,
      });
    })
  );

  router.get(
    '/software',
    asyncRoute(async (req, res) => {
      const search = typeof req.query.search === 'string' ? req.query.search : undefined;
      const provider =
        typeof req.query.provider === 'string' &&
        (req.query.provider === 'VERCEL' || req.query.provider === 'AWS')
          ? (req.query.provider as HostingProvider)
          : undefined;
      const accessStatus =
        typeof req.query.access === 'string' &&
        (req.query.access === 'ON' || req.query.access === 'OFF')
          ? (req.query.access as AccessStatus)
          : undefined;
      const healthStatus =
        typeof req.query.health === 'string' &&
        ['HEALTHY', 'UNHEALTHY', 'UNREACHABLE', 'UNKNOWN'].includes(req.query.health)
          ? (req.query.health as HealthStatus)
          : undefined;

      const [software, recentLogs, pendingOps, succeededOps] = await Promise.all([
        store.listSoftware({
          search,
          provider,
          accessStatus,
          healthStatus,
        }),
        store.listActivityLogs({ limit: 200 }),
        store.listPendingOperations(),
        store.listLatestSuccessfulOperations(),
      ]);

      const latestBySoftware = new Map<string, (typeof recentLogs)[number]>();
      const latestSuccessBySoftware = new Map<string, (typeof recentLogs)[number]>();
      for (const log of recentLogs) {
        if (!latestBySoftware.has(log.software_id)) {
          latestBySoftware.set(log.software_id, log);
        }
        if (log.operation_status === 'SUCCEEDED' && !latestSuccessBySoftware.has(log.software_id)) {
          latestSuccessBySoftware.set(log.software_id, log);
        }
      }

      const pendingBySoftware = new Map<string, (typeof pendingOps)[number]>();
      for (const op of pendingOps) {
        if (!pendingBySoftware.has(op.software_id)) {
          pendingBySoftware.set(op.software_id, op);
        }
      }

      const lastSyncedBySoftware = new Map<string, string>();
      for (const op of succeededOps) {
        if (op.completed_at && !lastSyncedBySoftware.has(op.software_id)) {
          lastSyncedBySoftware.set(op.software_id, op.completed_at);
        }
      }

      const enriched = software.map((sw) => ({
        ...sw,
        last_action: latestBySoftware.get(sw.id) ?? null,
        last_successful_action: latestSuccessBySoftware.get(sw.id) ?? null,
        pending_operation: pendingBySoftware.get(sw.id) ?? null,
        last_synced_at: lastSyncedBySoftware.get(sw.id) ?? sw.gateway_verified_at ?? null,
      }));
      res.json({ software: enriched });
    })
  );

  router.post(
    '/software',
    asyncRoute(async (req, res) => {
      const admin = requireAdmin(req);
      const parsed = CreateSoftwareSchema.parse(req.body);
      const created = await controlService.registerSoftware(admin, parsed);
      res.status(201).json({ software: created });
    })
  );

  router.patch(
    '/software/:id',
    asyncRoute(async (req, res) => {
      const admin = requireAdmin(req);
      const id = String(req.params.id);
      const existing = await store.getSoftwareById(id);
      if (!existing) {
        throw new AppError(404, 'SOFTWARE_NOT_FOUND', `Software "${id}" was not found`);
      }

      const patch = UpdateSoftwareSchema.parse(req.body);

      const dnsModeChanged = Boolean(
        patch.gatewayReference?.dnsMode &&
          patch.gatewayReference.dnsMode !== existing.gateway_reference.dnsMode
      );

      if (patch.registrationStatus === 'ACTIVE') {
        const fullyVerified =
          Boolean(existing.domain_verified_at) &&
          Boolean(existing.origin_verified_at) &&
          Boolean(existing.gateway_verified_at) &&
          !patch.originReference &&
          !dnsModeChanged;
        if (!fullyVerified) {
          throw new AppError(
            400,
            'VERIFICATION_INCOMPLETE',
            'Cannot mark software ACTIVE without passing domain, origin, and gateway verification'
          );
        }
      }

      const normalizedOriginPatch = patch.originReference
        ? {
            ...patch.originReference,
            targetUrl: normalizeWebsiteUrl(patch.originReference.targetUrl, {
              allowHttpInDev: process.env.NODE_ENV === 'development',
            }).canonicalUrl,
          }
        : undefined;

      const updated = await store.updateSoftware(id, {
        ...(patch.softwareName ? { software_name: patch.softwareName } : {}),
        ...(patch.applicationType ? { application_type: patch.applicationType } : {}),
        ...(normalizedOriginPatch
          ? {
              origin_reference: normalizedOriginPatch,
              origin_verified_at: null,
              registration_status: 'PENDING_VERIFICATION',
            }
          : {}),
        ...(patch.gatewayReference
          ? {
              gateway_reference: {
                ...existing.gateway_reference,
                ...patch.gatewayReference,
                doObjectName:
                  patch.gatewayReference.doObjectName ??
                  existing.gateway_reference.doObjectName,
              },
              ...(dnsModeChanged
                ? {
                    domain_verified_at: null,
                    registration_status: 'PENDING_VERIFICATION' as const,
                  }
                : {}),
            }
          : {}),
        ...(patch.registrationStatus && !normalizedOriginPatch && !dnsModeChanged
          ? { registration_status: patch.registrationStatus }
          : {}),
      });

      await store.appendActivityLog({
        softwareId: id,
        performedBy: admin.id,
        actorNameSnapshot: admin.name,
        actorEmailSnapshot: admin.email,
        actionType: 'CONFIG_UPDATE',
        previousStatus: existing.registration_status,
        newStatus: updated.registration_status,
        operationStatus: 'SUCCEEDED',
        executionChannel: 'DASHBOARD',
        metadata: { updatedFields: Object.keys(patch) },
      });

      await store.appendSecurityEvent({
        eventType: 'SOFTWARE_MODIFIED',
        actorAdminId: admin.id,
        actorEmail: admin.email,
        targetSoftwareId: id,
        outcome: 'SUCCEEDED',
        ipAddress: req.ip ?? null,
        userAgent: req.header('user-agent') ?? null,
        details: { updatedFields: Object.keys(patch) },
      });

      res.json({ software: updated });
    })
  );

  router.delete(
    '/software/:id',
    asyncRoute(async (req, res) => {
      const admin = requireAdmin(req);
      const id = String(req.params.id);
      await controlService.deleteSoftware(admin, id);
      res.json({ deleted: true, id });
    })
  );

  router.post(
    '/software/:id/rotate-origin-secret',
    asyncRoute(async (req, res) => {
      const admin = requireAdmin(req);
      const { customSecret, reason } = RotateOriginSecretSchema.parse(req.body ?? {});
      const result = await controlService.rotateOriginSecret({
        admin,
        softwareId: String(req.params.id),
        customSecret,
        reason,
      });
      res.json(result);
    })
  );

  router.post(
    '/software/:id/verify-domain',
    asyncRoute(async (req, res) => {
      const admin = requireAdmin(req);
      const result = await controlService.verifyDomain(admin, String(req.params.id));
      res.json({ verification: result });
    })
  );

  router.post(
    '/software/:id/verify-origin',
    asyncRoute(async (req, res) => {
      const admin = requireAdmin(req);
      const result = await controlService.verifyOrigin(admin, String(req.params.id));
      res.json({ verification: result });
    })
  );

  router.post(
    '/software/:id/activate',
    asyncRoute(async (req, res) => {
      const admin = requireAdmin(req);
      const { initialAccessStatus } = ActivateSoftwareSchema.parse(req.body ?? {});
      const software = await controlService.activateSoftware(
        admin,
        String(req.params.id),
        initialAccessStatus
      );
      res.json({ software });
    })
  );

  router.post(
    '/software/:id/toggle',
    asyncRoute(async (req, res) => {
      const admin = requireAdmin(req);
      const idempotencyKey = req.header('idempotency-key')?.trim();
      if (!idempotencyKey || idempotencyKey.length < 8) {
        throw new AppError(
          400,
          'MISSING_IDEMPOTENCY_KEY',
          'Header "Idempotency-Key" (min 8 characters) is required for ON/OFF operations'
        );
      }

      const { desiredStatus, reason } = ToggleSoftwareSchema.parse(req.body);
      const result = await controlService.toggleSoftware({
        admin,
        softwareId: String(req.params.id),
        desiredStatus,
        idempotencyKey,
        reason,
      });

      res.json(result);
    })
  );

  router.post(
    '/software/:id/reconcile',
    asyncRoute(async (req, res) => {
      const admin = requireAdmin(req);
      const result = await controlService.reconcileSoftware(admin, String(req.params.id));
      res.json(result);
    })
  );

  router.post(
    '/software/:id/health-check',
    asyncRoute(async (req, res) => {
      requireAdmin(req);
      const sw = await store.getSoftwareById(String(req.params.id));
      if (!sw) {
        throw new AppError(404, 'SOFTWARE_NOT_FOUND', 'Software not found');
      }
      const outcome = await healthMonitor.checkSoftware(sw);
      res.json(outcome);
    })
  );

  router.get(
    '/logs',
    asyncRoute(async (req, res) => {
      requireAdmin(req);
      const logs = await store.listActivityLogs({
        softwareId: typeof req.query.softwareId === 'string' ? req.query.softwareId : undefined,
        adminId: typeof req.query.adminId === 'string' ? req.query.adminId : undefined,
        actionType: typeof req.query.action === 'string' ? req.query.action : undefined,
        operationStatus:
          req.query.status === 'SUCCEEDED' || req.query.status === 'FAILED'
            ? req.query.status
            : undefined,
        from: typeof req.query.from === 'string' ? req.query.from : undefined,
        to: typeof req.query.to === 'string' ? req.query.to : undefined,
        limit: req.query.limit ? Number(req.query.limit) : 50,
        offset: req.query.offset ? Number(req.query.offset) : 0,
      });
      res.json({ logs });
    })
  );

  router.get(
    '/security-events',
    asyncRoute(async (req, res) => {
      requireAdmin(req);
      const eventType =
        typeof req.query.eventType === 'string' ? req.query.eventType : undefined;
      const outcome =
        req.query.outcome === 'SUCCEEDED' ||
        req.query.outcome === 'FAILED' ||
        req.query.outcome === 'DENIED'
          ? (req.query.outcome as SecurityEventOutcome)
          : undefined;
      const limit = req.query.limit ? Number(req.query.limit) : 100;
      const events = await store.listSecurityEvents({ eventType, outcome, limit });
      res.json({ events });
    })
  );

  router.get(
    '/health',
    asyncRoute(async (req, res) => {
      requireAdmin(req);
      const softwareId =
        typeof req.query.softwareId === 'string' ? req.query.softwareId : undefined;
      const limit = req.query.limit ? Number(req.query.limit) : 100;
      const checks = await store.listHealthChecks(softwareId, limit);
      res.json({ checks });
    })
  );

  router.get(
    '/users',
    asyncRoute(async (_req, res) => {
      const users = await store.listAdmins();
      res.json({ users });
    })
  );

  router.post(
    '/users',
    asyncRoute(async (req, res) => {
      const currentAdmin = requireAdmin(req);
      const parsed = CreateAdminUserSchema.parse(req.body);
      const existing = await store.getAdminByEmailOrIdentifier(parsed.email);
      if (existing) {
        throw new AppError(
          409,
          'DUPLICATE_ADMIN_EMAIL',
          `An administrator with email "${parsed.email}" already exists`
        );
      }

      const created = await store.createAdminUser(parsed);
      await store.appendSecurityEvent({
        eventType: 'ADMIN_USER_CREATED',
        actorAdminId: currentAdmin.id,
        actorEmail: currentAdmin.email,
        targetAdminId: created.id,
        outcome: 'SUCCEEDED',
        ipAddress: req.ip ?? null,
        userAgent: req.header('user-agent') ?? null,
        details: { createdEmail: created.email, createdName: created.name },
      });

      res.status(201).json({ user: created });
    })
  );

  router.patch(
    '/users/:id',
    asyncRoute(async (req, res) => {
      const currentAdmin = requireAdmin(req);
      const targetId = String(req.params.id);
      const target = await store.getAdminById(targetId);
      if (!target) {
        throw new AppError(404, 'ADMIN_NOT_FOUND', 'Administrator not found');
      }

      const patch = UpdateAdminUserSchema.parse(req.body);
      if (patch.email && patch.email !== target.email.toLowerCase()) {
        const collision = await store.getAdminByEmailOrIdentifier(patch.email);
        if (collision && collision.id !== targetId) {
          throw new AppError(
            409,
            'DUPLICATE_ADMIN_EMAIL',
            `Email "${patch.email}" is already assigned to another administrator`
          );
        }
      }

      const updated = await store.updateAdminUser(targetId, patch);
      await store.appendSecurityEvent({
        eventType: 'ADMIN_USER_UPDATED',
        actorAdminId: currentAdmin.id,
        actorEmail: currentAdmin.email,
        targetAdminId: target.id,
        outcome: 'SUCCEEDED',
        ipAddress: req.ip ?? null,
        userAgent: req.header('user-agent') ?? null,
        details: {
          updatedFields: Object.keys(patch).filter((k) => k !== 'password'),
          passwordChanged: Boolean(patch.password),
          previousEmail: target.email,
          newEmail: updated.email,
        },
      });

      res.json({ user: updated });
    })
  );

  router.delete(
    '/users/:id',
    asyncRoute(async (req, res) => {
      const currentAdmin = requireAdmin(req);
      const targetId = String(req.params.id);

      if (currentAdmin.id === targetId) {
        throw new AppError(
          400,
          'SELF_DELETE_BLOCKED',
          'Administrators cannot delete their own currently active account'
        );
      }

      const target = await store.getAdminById(targetId);
      if (!target) {
        throw new AppError(404, 'ADMIN_NOT_FOUND', 'Administrator not found');
      }

      const allAdmins = await store.listAdmins();
      const remainingActive = allAdmins.filter((a) => a.is_active && a.id !== targetId);
      if (remainingActive.length === 0) {
        throw new AppError(
          400,
          'LAST_ADMIN_DELETE_BLOCKED',
          'Cannot delete the last remaining active administrator'
        );
      }

      await store.deleteAdminUser(targetId);
      await store.appendSecurityEvent({
        eventType: 'ADMIN_USER_DELETED',
        actorAdminId: currentAdmin.id,
        actorEmail: currentAdmin.email,
        targetAdminId: null,
        outcome: 'SUCCEEDED',
        ipAddress: req.ip ?? null,
        userAgent: req.header('user-agent') ?? null,
        details: { deletedEmail: target.email, deletedName: target.name },
      });

      res.json({ deleted: true, id: targetId });
    })
  );

  router.patch(
    '/users/:id/status',
    asyncRoute(async (req, res) => {
      const currentAdmin = requireAdmin(req);
      const targetId = String(req.params.id);
      const { isActive } = UpdateAdminStatusSchema.parse(req.body);

      if (currentAdmin.id === targetId && !isActive) {
        throw new AppError(
          400,
          'SELF_REVOCATION_BLOCKED',
          'Administrators cannot revoke their own currently active session'
        );
      }

      const target = await store.getAdminById(targetId);
      if (!target) {
        throw new AppError(404, 'ADMIN_NOT_FOUND', 'Administrator not found');
      }

      const updated = await store.updateAdminActiveStatus(targetId, isActive);
      await store.appendSecurityEvent({
        eventType: isActive ? 'ADMIN_ACCESS_RESTORED' : 'ADMIN_ACCESS_REVOKED',
        actorAdminId: currentAdmin.id,
        actorEmail: currentAdmin.email,
        targetAdminId: target.id,
        outcome: 'SUCCEEDED',
        ipAddress: req.ip ?? null,
        userAgent: req.header('user-agent') ?? null,
        details: { targetEmail: target.email, isActive },
      });

      res.json({ user: updated });
    })
  );

  router.get(
    '/settings',
    asyncRoute(async (_req, res) => {
      const settings = await store.listSettings();
      res.json({ settings });
    })
  );

  router.patch(
    '/settings',
    asyncRoute(async (req, res) => {
      const admin = requireAdmin(req);
      const { settingKey, settingValue } = UpdateControlSettingSchema.parse(req.body);
      const serialized = JSON.stringify(settingValue);
      if (
        SENSITIVE_SETTING_PATTERN.test(settingKey) ||
        SENSITIVE_SETTING_PATTERN.test(serialized)
      ) {
        await store.appendSecurityEvent({
          eventType: 'SENSITIVE_SETTING_REJECTED',
          actorAdminId: admin.id,
          actorEmail: admin.email,
          outcome: 'DENIED',
          ipAddress: req.ip ?? null,
          userAgent: req.header('user-agent') ?? null,
          details: { settingKey },
        });
        throw new AppError(
          400,
          'SENSITIVE_SETTING_FORBIDDEN',
          'Sensitive credentials and secrets must not be stored in control_settings'
        );
      }

      const setting = await store.upsertSetting(settingKey, settingValue, admin.id);
      await store.appendSecurityEvent({
        eventType: 'SECURITY_SETTING_UPDATED',
        actorAdminId: admin.id,
        actorEmail: admin.email,
        outcome: 'SUCCEEDED',
        ipAddress: req.ip ?? null,
        userAgent: req.header('user-agent') ?? null,
        details: { settingKey },
      });

      res.json({ setting });
    })
  );

  router.post(
    '/emergency/replay-logs',
    asyncRoute(async (req, res) => {
      const admin = requireAdmin(req);
      const result = await controlService.replayEmergencyAuditLogs(admin);
      res.json(result);
    })
  );

  return router;
}
