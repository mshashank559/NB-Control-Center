import {
  EDGE_PROBE_HEADER,
  GATEWAY_SECRET_HEADER,
  type HealthStatus,
  type ProbeTarget,
  type SoftwareRecord,
} from '@netbounce/shared';
import type { ControlStore } from '../db/types.js';
import { resolveOriginSecretForApp } from './originSecretResolver.js';

export interface ProbeOutcome {
  probeTarget: ProbeTarget;
  healthStatus: HealthStatus;
  responseTime: number | null;
  responseCode: number | null;
  errorDetails: string | null;
}

export class HealthMonitorService {
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly store: ControlStore,
    private readonly originSecrets: Record<string, string>,
    private readonly timeoutMs = 8000,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly encryptionKeyHex?: string
  ) {}

  start(intervalMs: number): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.runAllChecks();
    }, intervalMs);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async runAllChecks(): Promise<void> {
    try {
      const apps = await this.store.listSoftware();
      const activeApps = apps.filter((a) => a.registration_status === 'ACTIVE');
      await Promise.allSettled(activeApps.map((app) => this.checkSoftware(app)));
    } catch (err) {
      console.warn(
        '[HealthMonitor] Skipping cycle:',
        err instanceof Error ? err.message : 'Store unavailable'
      );
    }
  }

  async checkSoftware(software: SoftwareRecord): Promise<{
    overallHealth: HealthStatus;
    originProbe: ProbeOutcome;
    gatewayProbe: ProbeOutcome;
  }> {
    const healthPath = software.origin_reference.healthCheckPath ?? '/';
    const originUrl = new URL(healthPath, software.origin_reference.targetUrl).toString();
    const gatewayUrl = new URL(healthPath, software.software_url).toString();

    const originSecret = await resolveOriginSecretForApp({
      software,
      store: this.store,
      encryptionKeyHex: this.encryptionKeyHex,
      staticSecrets: this.originSecrets,
    });

    const isDirectEdge =
      software.gateway_reference.dnsMode === 'DIRECT_VERCEL_MIDDLEWARE';
    const originProbe = await this.probeEndpoint('ORIGIN', originUrl, {
      ...(originSecret ? { [GATEWAY_SECRET_HEADER]: originSecret } : {}),
      ...(isDirectEdge ? { [EDGE_PROBE_HEADER]: '1' } : {}),
      'x-forwarded-host': software.normalized_hostname,
    });

    const gatewayProbe = await this.probeEndpoint('GATEWAY', gatewayUrl, {});

    await this.store.recordHealthCheck({
      softwareId: software.id,
      ...originProbe,
    });
    await this.store.recordHealthCheck({
      softwareId: software.id,
      ...gatewayProbe,
    });

    // Separate ON/OFF enforcement from actual application health:
    // When Access=OFF, Gateway returning 503 is expected behavior; Origin probe determines app health.
    let overallHealth: HealthStatus;
    if (software.access_status === 'OFF') {
      overallHealth = originProbe.healthStatus;
    } else if (
      originProbe.healthStatus === 'HEALTHY' &&
      gatewayProbe.healthStatus === 'HEALTHY'
    ) {
      overallHealth = 'HEALTHY';
    } else if (
      originProbe.healthStatus === 'UNREACHABLE' ||
      gatewayProbe.healthStatus === 'UNREACHABLE'
    ) {
      overallHealth = 'UNREACHABLE';
    } else {
      overallHealth = 'UNHEALTHY';
    }

    if (overallHealth !== software.health_status) {
      await this.store.updateSoftware(software.id, { health_status: overallHealth });
    }

    return { overallHealth, originProbe, gatewayProbe };
  }

  private async probeEndpoint(
    probeTarget: ProbeTarget,
    url: string,
    headers: Record<string, string>
  ): Promise<ProbeOutcome> {
    const start = Date.now();
    try {
      const res = await this.fetchImpl(url, {
        method: 'GET',
        headers,
        redirect: 'manual',
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      const elapsed = Date.now() - start;
      const healthy = res.status >= 200 && res.status < 400;
      return {
        probeTarget,
        healthStatus: healthy ? 'HEALTHY' : 'UNHEALTHY',
        responseTime: elapsed,
        responseCode: res.status,
        errorDetails: healthy ? null : `HTTP ${res.status}`,
      };
    } catch (err) {
      return {
        probeTarget,
        healthStatus: 'UNREACHABLE',
        responseTime: Date.now() - start,
        responseCode: null,
        errorDetails: err instanceof Error ? err.message : 'Probe timeout/network failure',
      };
    }
  }
}
