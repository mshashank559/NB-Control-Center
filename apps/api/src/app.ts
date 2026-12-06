import cors from 'cors';
import express, { type Express } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import type { ControlStore, TokenVerifier } from './db/types.js';
import { createAuthMiddleware } from './middleware/auth.js';
import { errorHandler } from './middleware/errorHandler.js';
import { createApiRouter } from './routes/apiRouter.js';
import { ControlService } from './services/controlService.js';
import type { GatewayClient } from './services/gatewayClient.js';
import { HealthMonitorService } from './services/healthMonitor.js';
import type { VerificationService } from './services/verificationService.js';

export interface AppDependencies {
  corsOrigin: string;
  enforceMfaAal2: boolean;
  mfaExemptEmails?: string[];
  allowHttpInDev?: boolean;
  originSecretEncryptionKeyHex?: string;
  rateLimitMax?: number;
  store: ControlStore;
  tokenVerifier: TokenVerifier;
  gatewayClient: GatewayClient;
  verificationService: VerificationService;
  healthMonitor: HealthMonitorService;
}

export function createApp(deps: AppDependencies): Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(helmet());
  app.use(
    cors({
      origin: deps.corsOrigin.split(',').map((s) => s.trim()),
      credentials: true,
    })
  );
  app.use(express.json({ limit: '256kb' }));

  app.get('/healthz', (_req, res) => {
    res.json({ status: 'ok', service: 'netbounce-control-api' });
  });

  const apiLimiter = rateLimit({
    windowMs: 60_000,
    max: deps.rateLimitMax ?? 120,
    standardHeaders: true,
    legacyHeaders: false,
  });

  const controlService = new ControlService(
    deps.store,
    deps.gatewayClient,
    deps.verificationService,
    deps.allowHttpInDev ?? false,
    deps.originSecretEncryptionKeyHex
  );

  app.use(
    '/api/v1',
    apiLimiter,
    createAuthMiddleware({
      store: deps.store,
      tokenVerifier: deps.tokenVerifier,
      enforceMfaAal2: deps.enforceMfaAal2,
      mfaExemptEmails: deps.mfaExemptEmails,
    }),
    createApiRouter({
      store: deps.store,
      controlService,
      healthMonitor: deps.healthMonitor,
    })
  );

  app.use(errorHandler);
  return app;
}
