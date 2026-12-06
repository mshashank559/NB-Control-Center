import crypto from 'node:crypto';
import {
  encryptOriginSecretAesGcm,
  isRawHostingOriginHostname,
  normalizeWebsiteUrl,
  type AccessStatus,
  type AdminUser,
  type ControlOperation,
  type DnsMode,
  type SoftwareRecord,
} from '@netbounce/shared';
import type { ControlStore } from '../db/types.js';
import { AppError } from '../middleware/errorHandler.js';
import type { GatewayClient } from './gatewayClient.js';
import type { VerificationService } from './verificationService.js';

export class ControlService {
  private readonly softwareLocks = new Map<string, Promise<unknown>>();

  constructor(
    private readonly store: ControlStore,
    private readonly gatewayClient: GatewayClient,
    private readonly verifier: VerificationService,
    private readonly allowHttpInDev = false,
    private readonly originSecretEncryptionKeyHex?: string
  ) {}

  /**
   * Serializes state-mutating gateway commands per softwareId so concurrent admin toggles
   * strictly advance monotonic state_version without colliding.
   */
  private async withSoftwareLock<T>(softwareId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.softwareLocks.get(softwareId) ?? Promise.resolve();
    const run = prev.then(fn, fn);
    const tracked = run.then(
      () => undefined,
      () => undefined
    );
    this.softwareLocks.set(softwareId, tracked);
    try {
      return await run;
    } finally {
      if (this.softwareLocks.get(softwareId) === tracked) {
        this.softwareLocks.delete(softwareId);
      }
    }
  }

  private async getUnavailableConfig(): Promise<{
    unavailableTitle?: string;
    unavailableMessage?: string;
    unavailableStatusCode?: number;
  }> {
    const setting = await this.store.getSetting('unavailable_response');
    if (!setting) return {};
    const val = setting.setting_value;
    return {
      unavailableTitle: typeof val.title === 'string' ? val.title : undefined,
      unavailableMessage: typeof val.message === 'string' ? val.message : undefined,
      unavailableStatusCode:
        typeof val.statusCode === 'number' ? val.statusCode : undefined,
    };
  }

  async registerSoftware(
    admin: AdminUser,
    input: {
      softwareName: string;
      softwareUrl: string;
      hostingProvider: 'VERCEL' | 'AWS';
      applicationType: string;
      originReference: {
        targetUrl: string;
        awsTopology?: 'ALB' | 'CLOUDFRONT_S3' | 'API_GATEWAY' | 'AMPLIFY' | 'APP_RUNNER';
        region?: string;
        healthCheckPath?: string;
        secretKeyRef?: string;
        customHeaders?: Record<string, string>;
      };
      gatewayReference?: {
        dnsMode?: DnsMode;
        doObjectName?: string;
        workerRoute?: string;
        customHostnameId?: string;
        txtVerificationName?: string;
        txtVerificationValue?: string;
        cnameTarget?: string;
      };
    }
  ): Promise<SoftwareRecord> {
    const normalizedPublic = normalizeWebsiteUrl(input.softwareUrl, {
      allowHttpInDev: this.allowHttpInDev,
    });
    const normalizedOrigin = normalizeWebsiteUrl(input.originReference.targetUrl, {
      allowHttpInDev: this.allowHttpInDev,
    });

    const dnsMode = input.gatewayReference?.dnsMode ?? 'CLOUDFLARE_DNS';
    if (dnsMode === 'DIRECT_VERCEL_MIDDLEWARE' && input.hostingProvider !== 'VERCEL') {
      throw new AppError(
        400,
        'INVALID_HOSTING_PROVIDER',
        'Direct Vercel Edge Middleware mode requires Vercel hosting provider'
      );
    }

    if (
      dnsMode !== 'DIRECT_VERCEL_MIDDLEWARE' &&
      isRawHostingOriginHostname(normalizedPublic.hostname)
    ) {
      throw new AppError(
        400,
        'INVALID_PUBLIC_URL',
        'Website URL must be the preserved company domain, not a raw Vercel or AWS origin URL'
      );
    }

    const existing = await this.store.getSoftwareByUrlOrHostname(
      normalizedPublic.canonicalUrl,
      normalizedPublic.hostname
    );
    if (existing) {
      throw new AppError(
        409,
        'DUPLICATE_SOFTWARE',
        `Website "${normalizedPublic.hostname}" is already registered`
      );
    }

    const created = await this.store.createSoftware({
      softwareName: input.softwareName,
      softwareUrl: normalizedPublic.canonicalUrl,
      normalizedHostname: normalizedPublic.hostname,
      hostingProvider: input.hostingProvider,
      applicationType: input.applicationType,
      originReference: {
        ...input.originReference,
        targetUrl: normalizedOrigin.canonicalUrl,
      },
      gatewayReference: {
        dnsMode: input.gatewayReference?.dnsMode ?? 'CLOUDFLARE_DNS',
        doObjectName: input.gatewayReference?.doObjectName ?? normalizedPublic.hostname,
        ...input.gatewayReference,
      },
      createdBy: admin.id,
    });

    await this.store.appendActivityLog({
      softwareId: created.id,
      performedBy: admin.id,
      actorNameSnapshot: admin.name,
      actorEmailSnapshot: admin.email,
      actionType: 'REGISTER',
      previousStatus: null,
      newStatus: created.registration_status,
      operationStatus: 'SUCCEEDED',
      executionChannel: 'DASHBOARD',
      metadata: {
        hostname: created.normalized_hostname,
        provider: created.hosting_provider,
      },
    });

    await this.store.appendSecurityEvent({
      eventType: 'SOFTWARE_REGISTERED',
      actorAdminId: admin.id,
      actorEmail: admin.email,
      targetSoftwareId: created.id,
      outcome: 'SUCCEEDED',
      details: {
        hostname: created.normalized_hostname,
        provider: created.hosting_provider,
      },
    });

    return created;
  }

  async verifyDomain(admin: AdminUser, softwareId: string) {
    const software = await this.requireSoftware(softwareId);
    const result = await this.verifier.verifyDomainOwnership(software);
    if (result.verified) {
      await this.store.updateSoftware(software.id, {
        domain_verified_at: new Date().toISOString(),
      });
    }

    await this.store.appendActivityLog({
      softwareId: software.id,
      performedBy: admin.id,
      actorNameSnapshot: admin.name,
      actorEmailSnapshot: admin.email,
      actionType: 'VERIFY_DOMAIN',
      operationStatus: result.verified ? 'SUCCEEDED' : 'FAILED',
      executionChannel: 'DASHBOARD',
      errorMessage: result.verified ? null : result.details,
      metadata: { method: result.method },
    });

    return result;
  }

  async verifyOrigin(admin: AdminUser, softwareId: string) {
    const software = await this.requireSoftware(softwareId);
    const result = await this.verifier.verifyOriginAndAntiBypass(software);
    const passed = result.originReachable && result.antiBypassEnforced;
    if (passed) {
      await this.store.updateSoftware(software.id, {
        origin_verified_at: new Date().toISOString(),
      });
    }

    await this.store.appendActivityLog({
      softwareId: software.id,
      performedBy: admin.id,
      actorNameSnapshot: admin.name,
      actorEmailSnapshot: admin.email,
      actionType: 'VERIFY_ORIGIN',
      operationStatus: passed ? 'SUCCEEDED' : 'FAILED',
      executionChannel: 'DASHBOARD',
      errorMessage: passed ? null : result.details,
      metadata: {
        authorizedStatusCode: result.authorizedStatusCode,
        directBypassStatusCode: result.directBypassStatusCode,
      },
    });

    return result;
  }

  async activateSoftware(
    admin: AdminUser,
    softwareId: string,
    initialAccessStatus: AccessStatus = 'ON'
  ): Promise<SoftwareRecord> {
    return this.withSoftwareLock(softwareId, async () => {
      const software = await this.requireSoftware(softwareId);
      if (!software.domain_verified_at || !software.origin_verified_at) {
        throw new AppError(
          400,
          'VERIFICATION_INCOMPLETE',
          'Domain ownership and origin anti-bypass checks must pass before gateway activation'
        );
      }

      const targetVersion = software.state_version + 1;
      const op = await this.store.createOperation({
        softwareId: software.id,
        requestedBy: admin.id,
        requestedStatus: initialAccessStatus,
        targetVersion,
        idempotencyKey: `activate-${software.id}-${targetVersion}`,
        executionChannel: 'DASHBOARD',
        initialStatus: 'IN_PROGRESS',
      });

      try {
        const isDirectEdge =
          software.gateway_reference.dnsMode === 'DIRECT_VERCEL_MIDDLEWARE';
        if (!isDirectEdge) {
          const [encryptedSecret, unavailableCfg] = await Promise.all([
            this.store.getEncryptedOriginSecret(software.id),
            this.getUnavailableConfig(),
          ]);

          await this.gatewayClient.pushAppState({
            softwareId: software.id,
            hostname: software.normalized_hostname,
            accessStatus: initialAccessStatus,
            originTarget: software.origin_reference.targetUrl,
            originProvider: software.hosting_provider,
            originSecretRef: software.origin_reference.secretKeyRef ?? software.id,
            ...(encryptedSecret ? { encryptedOriginSecret: encryptedSecret } : {}),
            ...(software.origin_secret_version
              ? { originSecretVersion: software.origin_secret_version }
              : {}),
            stateVersion: targetVersion,
            operationId: op.id,
            updatedAt: new Date().toISOString(),
            updatedBy: admin.email,
            ...unavailableCfg,
          });
        }

        const updated = await this.store.updateSoftware(software.id, {
          access_status: initialAccessStatus,
          registration_status: 'ACTIVE',
          gateway_verified_at: new Date().toISOString(),
          state_version: targetVersion,
        });

        await this.store.updateOperation(op.id, {
          operationStatus: 'SUCCEEDED',
          completedAt: new Date().toISOString(),
        });

        await this.store.appendActivityLog({
          softwareId: software.id,
          operationId: op.id,
          performedBy: admin.id,
          actorNameSnapshot: admin.name,
          actorEmailSnapshot: admin.email,
          actionType: 'ACTIVATE_GATEWAY',
          previousStatus: software.registration_status,
          newStatus: 'ACTIVE',
          operationStatus: 'SUCCEEDED',
          executionChannel: 'DASHBOARD',
          metadata: { initialAccessStatus, stateVersion: targetVersion },
        });

        return updated;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Gateway activation failed';
        await this.store.updateOperation(op.id, {
          operationStatus: 'FAILED',
          completedAt: new Date().toISOString(),
          errorDetails: msg,
        });
        await this.store.appendActivityLog({
          softwareId: software.id,
          operationId: op.id,
          performedBy: admin.id,
          actorNameSnapshot: admin.name,
          actorEmailSnapshot: admin.email,
          actionType: 'ACTIVATE_GATEWAY',
          previousStatus: software.registration_status,
          newStatus: 'ACTIVE',
          operationStatus: 'FAILED',
          executionChannel: 'DASHBOARD',
          errorMessage: msg,
        });
        throw err;
      }
    });
  }

  async toggleSoftware(params: {
    admin: AdminUser;
    softwareId: string;
    desiredStatus: AccessStatus;
    idempotencyKey: string;
    reason?: string;
  }): Promise<{
    software: SoftwareRecord;
    operation: ControlOperation;
    deduplicated: boolean;
  }> {
    const { admin, softwareId, desiredStatus, idempotencyKey, reason } = params;

    return this.withSoftwareLock(softwareId, async () => {
      const software = await this.requireSoftware(softwareId);

      if (software.registration_status !== 'ACTIVE') {
        throw new AppError(
          400,
          'SOFTWARE_NOT_ACTIVE',
          'Software must complete verification and be ACTIVE before toggling access'
        );
      }

      const existingOp = await this.store.findOperationByIdempotencyKey(
        software.id,
        idempotencyKey
      );
      if (existingOp) {
        if (existingOp.operation_status === 'SUCCEEDED') {
          return { software, operation: existingOp, deduplicated: true };
        }
        if (
          existingOp.operation_status === 'PENDING' ||
          existingOp.operation_status === 'IN_PROGRESS'
        ) {
          throw new AppError(
            409,
            'OPERATION_IN_PROGRESS',
            'A command with this Idempotency-Key is currently executing'
          );
        }
      }

      const previousStatus = software.access_status;
      const targetVersion = software.state_version + 1;

      const operation = await this.store.createOperation({
        softwareId: software.id,
        requestedBy: admin.id,
        requestedStatus: desiredStatus,
        targetVersion,
        idempotencyKey,
        executionChannel: 'DASHBOARD',
        initialStatus: 'IN_PROGRESS',
      });

      try {
        const isDirectEdge =
          software.gateway_reference.dnsMode === 'DIRECT_VERCEL_MIDDLEWARE';

        let ackAccessStatus: AccessStatus = desiredStatus;
        let ackStateVersion = targetVersion;
        let ackAppliedAt = new Date().toISOString();

        if (!isDirectEdge) {
          const [encryptedSecret, unavailableCfg] = await Promise.all([
            this.store.getEncryptedOriginSecret(software.id),
            this.getUnavailableConfig(),
          ]);

          const ack = await this.gatewayClient.pushAppState({
            softwareId: software.id,
            hostname: software.normalized_hostname,
            accessStatus: desiredStatus,
            originTarget: software.origin_reference.targetUrl,
            originProvider: software.hosting_provider,
            originSecretRef: software.origin_reference.secretKeyRef ?? software.id,
            ...(encryptedSecret ? { encryptedOriginSecret: encryptedSecret } : {}),
            ...(software.origin_secret_version
              ? { originSecretVersion: software.origin_secret_version }
              : {}),
            stateVersion: targetVersion,
            operationId: operation.id,
            updatedAt: new Date().toISOString(),
            updatedBy: admin.email,
            ...unavailableCfg,
          });
          ackAccessStatus = ack.accessStatus;
          ackStateVersion = ack.stateVersion;
          ackAppliedAt = ack.appliedAt;
        }

        const updatedSoftware = await this.store.updateSoftware(software.id, {
          access_status: ackAccessStatus,
          state_version: ackStateVersion,
        });

        const completedOp = await this.store.updateOperation(operation.id, {
          operationStatus: 'SUCCEEDED',
          completedAt: ackAppliedAt,
        });

        await this.store.appendActivityLog({
          softwareId: software.id,
          operationId: operation.id,
          performedBy: admin.id,
          actorNameSnapshot: admin.name,
          actorEmailSnapshot: admin.email,
          actionType: 'ACCESS_TOGGLE',
          previousStatus,
          newStatus: ackAccessStatus,
          operationStatus: 'SUCCEEDED',
          executionChannel: 'DASHBOARD',
          metadata: {
            stateVersion: ackStateVersion,
            reason: reason ?? null,
            idempotencyKey,
            ...(isDirectEdge ? { controlMode: 'DIRECT_VERCEL_MIDDLEWARE' } : {}),
          },
        });

        return { software: updatedSoftware, operation: completedOp, deduplicated: false };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Gateway synchronization error';
        await this.store.updateOperation(operation.id, {
          operationStatus: 'FAILED',
          completedAt: new Date().toISOString(),
          errorDetails: msg,
        });

        await this.store.appendActivityLog({
          softwareId: software.id,
          operationId: operation.id,
          performedBy: admin.id,
          actorNameSnapshot: admin.name,
          actorEmailSnapshot: admin.email,
          actionType: 'ACCESS_TOGGLE',
          previousStatus,
          newStatus: desiredStatus,
          operationStatus: 'FAILED',
          executionChannel: 'DASHBOARD',
          errorMessage: msg,
          metadata: {
            retainedVerifiedState: previousStatus,
            reason: reason ?? null,
            idempotencyKey,
          },
        });

        throw err;
      }
    });
  }

  /**
   * Generates (or wraps) a per-app origin secret with AES-256-GCM using ORIGIN_SECRET_ENCRYPTION_KEY,
   * pushes the encrypted envelope to the Cloudflare DO (if ACTIVE), and returns the secret once.
   */
  async rotateOriginSecret(params: {
    admin: AdminUser;
    softwareId: string;
    customSecret?: string;
    reason?: string;
  }): Promise<{
    software: SoftwareRecord;
    secretVersion: number;
    oneTimeSecret: string;
    gatewaySynced: boolean;
  }> {
    if (!this.originSecretEncryptionKeyHex) {
      throw new AppError(
        503,
        'ORIGIN_ENCRYPTION_NOT_CONFIGURED',
        'ORIGIN_SECRET_ENCRYPTION_KEY must be configured on the API to manage encrypted origin secrets'
      );
    }

    return this.withSoftwareLock(params.softwareId, async () => {
      const software = await this.requireSoftware(params.softwareId);
      const newSecret =
        params.customSecret ?? `nbsec_${crypto.randomBytes(24).toString('hex')}`;
      const encryptedEnvelope = await encryptOriginSecretAesGcm(
        this.originSecretEncryptionKeyHex!,
        newSecret
      );
      const nextSecretVersion = (software.origin_secret_version ?? 1) + 1;
      const rotatedAt = new Date().toISOString();

      let gatewaySynced = false;
      let nextStateVersion = software.state_version;
      if (
        software.registration_status === 'ACTIVE' &&
        software.gateway_reference.dnsMode !== 'DIRECT_VERCEL_MIDDLEWARE'
      ) {
        nextStateVersion = software.state_version + 1;
        const op = await this.store.createOperation({
          softwareId: software.id,
          requestedBy: params.admin.id,
          requestedStatus: software.access_status,
          targetVersion: nextStateVersion,
          idempotencyKey: `rotate-secret-${software.id}-${nextSecretVersion}`,
          executionChannel: 'DASHBOARD',
          initialStatus: 'IN_PROGRESS',
        });

        try {
          const unavailableCfg = await this.getUnavailableConfig();
          await this.gatewayClient.pushAppState({
            softwareId: software.id,
            hostname: software.normalized_hostname,
            accessStatus: software.access_status,
            originTarget: software.origin_reference.targetUrl,
            originProvider: software.hosting_provider,
            originSecretRef: software.origin_reference.secretKeyRef ?? software.id,
            encryptedOriginSecret: encryptedEnvelope,
            originSecretVersion: nextSecretVersion,
            stateVersion: nextStateVersion,
            operationId: op.id,
            updatedAt: rotatedAt,
            updatedBy: params.admin.email,
            ...unavailableCfg,
          });
          await this.store.updateOperation(op.id, {
            operationStatus: 'SUCCEEDED',
            completedAt: new Date().toISOString(),
          });
          gatewaySynced = true;
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Gateway secret sync failed';
          await this.store.updateOperation(op.id, {
            operationStatus: 'FAILED',
            completedAt: new Date().toISOString(),
            errorDetails: msg,
          });
          throw err;
        }
      }

      const updated = await this.store.updateSoftware(software.id, {
        encrypted_origin_secret: encryptedEnvelope,
        origin_secret_version: nextSecretVersion,
        origin_secret_rotated_at: rotatedAt,
        state_version: nextStateVersion,
        origin_reference: {
          ...software.origin_reference,
          originSecretVersion: nextSecretVersion,
        },
      });

      await this.store.appendActivityLog({
        softwareId: software.id,
        performedBy: params.admin.id,
        actorNameSnapshot: params.admin.name,
        actorEmailSnapshot: params.admin.email,
        actionType: 'ROTATE_ORIGIN_SECRET',
        previousStatus: `v${software.origin_secret_version ?? 1}`,
        newStatus: `v${nextSecretVersion}`,
        operationStatus: 'SUCCEEDED',
        executionChannel: 'DASHBOARD',
        metadata: {
          gatewaySynced,
          reason: params.reason ?? null,
        },
      });

      await this.store.appendSecurityEvent({
        eventType: 'ORIGIN_SECRET_ROTATED',
        actorAdminId: params.admin.id,
        actorEmail: params.admin.email,
        targetSoftwareId: software.id,
        outcome: 'SUCCEEDED',
        details: {
          secretVersion: nextSecretVersion,
          gatewaySynced,
          reason: params.reason ?? null,
        },
      });

      return {
        software: updated,
        secretVersion: nextSecretVersion,
        oneTimeSecret: newSecret,
        gatewaySynced,
      };
    });
  }

  async reconcileSoftware(admin: AdminUser, softwareId: string): Promise<{
    reconciled: boolean;
    software: SoftwareRecord;
    gatewayStateVersion: number | null;
  }> {
    return this.withSoftwareLock(softwareId, async () => {
      const software = await this.requireSoftware(softwareId);
      if (software.gateway_reference.dnsMode === 'DIRECT_VERCEL_MIDDLEWARE') {
        return {
          reconciled: false,
          software,
          gatewayStateVersion: software.state_version,
        };
      }
      const live = await this.gatewayClient.getAppState(software.normalized_hostname);
      if (!live) {
        throw new AppError(
          404,
          'GATEWAY_STATE_MISSING',
          'No live Durable Object state found on gateway for this hostname'
        );
      }

      if (
        live.stateVersion > software.state_version ||
        live.accessStatus !== software.access_status
      ) {
        const updated = await this.store.updateSoftware(software.id, {
          access_status: live.accessStatus,
          state_version: Math.max(live.stateVersion, software.state_version),
        });

        await this.store.appendActivityLog({
          softwareId: software.id,
          performedBy: admin.id,
          actorNameSnapshot: admin.name,
          actorEmailSnapshot: admin.email,
          actionType: 'RECONCILE_STATE',
          previousStatus: software.access_status,
          newStatus: live.accessStatus,
          operationStatus: 'SUCCEEDED',
          executionChannel: 'RECONCILER',
          metadata: {
            previousVersion: software.state_version,
            gatewayVersion: live.stateVersion,
          },
        });

        return { reconciled: true, software: updated, gatewayStateVersion: live.stateVersion };
      }

      return { reconciled: false, software, gatewayStateVersion: live.stateVersion };
    });
  }

  async replayEmergencyAuditLogs(reconcilerAdmin: AdminUser): Promise<{
    imported: number;
    acknowledged: number;
    pagesProcessed: number;
  }> {
    let cursor: string | undefined;
    let hasMore = true;
    let imported = 0;
    let pagesProcessed = 0;
    const syncedIds: string[] = [];

    while (hasMore) {
      const page = await this.gatewayClient.fetchEmergencyAuditLogs({
        cursor,
        limit: 100,
        onlyUnreplayed: true,
      });
      pagesProcessed += 1;

      for (const entry of page.entries) {
        const alreadyLogged = await this.store.hasEmergencyNonceLogged(entry.nonce);
        if (!alreadyLogged) {
          const actor =
            (await this.store.getAdminByEmailOrIdentifier(entry.adminIdentifier)) ??
            reconcilerAdmin;

          await this.store.appendActivityLog({
            softwareId: entry.softwareId,
            performedBy: actor.id,
            actorNameSnapshot: actor.name,
            actorEmailSnapshot: actor.email,
            actionType: 'EMERGENCY_TOGGLE',
            previousStatus: entry.previousStatus,
            newStatus: entry.newStatus,
            operationStatus: 'SUCCEEDED',
            executionChannel: 'EMERGENCY_RECOVERY',
            metadata: {
              emergencyNonce: entry.nonce,
              reason: entry.reason,
              executedAt: entry.executedAt,
              stateVersion: entry.stateVersion,
            },
          });

          await this.store.appendSecurityEvent({
            eventType: 'EMERGENCY_RECOVERY_EXECUTED',
            actorAdminId: actor.id,
            actorEmail: actor.email,
            targetSoftwareId: entry.softwareId,
            outcome: 'SUCCEEDED',
            details: {
              emergencyNonce: entry.nonce,
              previousStatus: entry.previousStatus,
              newStatus: entry.newStatus,
              reason: entry.reason,
              executedAt: entry.executedAt,
            },
          });

          imported += 1;
        }
        syncedIds.push(entry.id);
      }

      hasMore = page.hasMore && Boolean(page.nextCursor);
      cursor = page.nextCursor ?? undefined;
    }

    let acknowledged = 0;
    for (let i = 0; i < syncedIds.length; i += 200) {
      const batch = syncedIds.slice(i, i + 200);
      acknowledged += await this.gatewayClient.ackEmergencyAuditLogs(batch);
    }

    return { imported, acknowledged, pagesProcessed };
  }

  private async requireSoftware(id: string): Promise<SoftwareRecord> {
    const sw = await this.store.getSoftwareById(id);
    if (!sw) {
      throw new AppError(404, 'SOFTWARE_NOT_FOUND', `Software "${id}" was not found`);
    }
    return sw;
  }

  async deleteSoftware(admin: AdminUser, softwareId: string): Promise<void> {
    return this.withSoftwareLock(softwareId, async () => {
      const software = await this.requireSoftware(softwareId);

      await this.store.deleteSoftware(softwareId);

      await this.store.appendSecurityEvent({
        eventType: 'SOFTWARE_DELETED',
        actorAdminId: admin.id,
        actorEmail: admin.email,
        targetSoftwareId: null,
        outcome: 'SUCCEEDED',
        details: {
          deletedSoftwareId: software.id,
          softwareName: software.software_name,
          hostname: software.normalized_hostname,
          hostingProvider: software.hosting_provider,
          dnsMode: software.gateway_reference.dnsMode,
        },
      });
    });
  }
}
