import type { NextFunction, Request, Response } from 'express';
import type { AdminUser } from '@netbounce/shared';
import type { ControlStore, TokenVerifier } from '../db/types.js';
import { AppError } from './errorHandler.js';

export interface AuthenticatedRequest extends Request {
  admin?: AdminUser;
  authAal?: string | null;
}

async function safeRecordSecurityDeny(
  store: ControlStore,
  req: Request,
  params: {
    eventType: string;
    actorAdminId?: string | null;
    actorEmail?: string | null;
    reason: string;
  }
) {
  try {
    await store.appendSecurityEvent({
      eventType: params.eventType,
      actorAdminId: params.actorAdminId ?? null,
      actorEmail: params.actorEmail ?? null,
      outcome: 'DENIED',
      ipAddress: req.ip ?? null,
      userAgent: req.header('user-agent') ?? null,
      details: { path: req.path, method: req.method, reason: params.reason },
    });
  } catch {
    // Do not mask primary 401/403 response if audit DB is temporarily unreachable
  }
}

export function createAuthMiddleware(params: {
  store: ControlStore;
  tokenVerifier: TokenVerifier;
  enforceMfaAal2: boolean;
  mfaExemptEmails?: string[];
}) {
  return async (
    req: AuthenticatedRequest,
    _res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const authHeader = req.header('authorization');
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        await safeRecordSecurityDeny(params.store, req, {
          eventType: 'UNAUTHORIZED_ACCESS_ATTEMPT',
          reason: 'Missing or malformed Bearer token',
        });
        throw new AppError(401, 'UNAUTHORIZED', 'Missing or malformed Bearer token');
      }

      const token = authHeader.slice('Bearer '.length).trim();
      if (!token) {
        await safeRecordSecurityDeny(params.store, req, {
          eventType: 'UNAUTHORIZED_ACCESS_ATTEMPT',
          reason: 'Empty Bearer token',
        });
        throw new AppError(401, 'UNAUTHORIZED', 'Empty Bearer token');
      }

      const identity = await params.tokenVerifier.verifyBearerToken(token);
      if (!identity) {
        await safeRecordSecurityDeny(params.store, req, {
          eventType: 'INVALID_TOKEN_ATTEMPT',
          reason: 'Invalid or expired authentication token',
        });
        throw new AppError(401, 'INVALID_TOKEN', 'Invalid or expired authentication token');
      }

      const admin = await params.store.getAdminByAuthUserId(identity.authUserId);
      if (!admin) {
        await safeRecordSecurityDeny(params.store, req, {
          eventType: 'NON_ADMIN_ACCESS_ATTEMPT',
          actorEmail: identity.email,
          reason: 'User is not registered as a Control Admin',
        });
        throw new AppError(403, 'NOT_AUTHORIZED_ADMIN', 'User is not registered as a Control Admin');
      }

      const mfaExempt = (params.mfaExemptEmails ?? []).includes(
        admin.email.toLowerCase()
      );
      if (params.enforceMfaAal2 && !mfaExempt && identity.aal !== 'aal2') {
        await safeRecordSecurityDeny(params.store, req, {
          eventType: 'MFA_ENFORCEMENT_DENIED',
          actorAdminId: admin.id,
          actorEmail: admin.email,
          reason: `Session AAL=${identity.aal ?? 'none'} (aal2 required)`,
        });
        throw new AppError(
          403,
          'MFA_REQUIRED',
          'Multi-factor authentication (aal2) is required to access NetBounce Control Center'
        );
      }

      if (!admin.is_active) {
        await safeRecordSecurityDeny(params.store, req, {
          eventType: 'REVOKED_ADMIN_ACCESS_DENIED',
          actorAdminId: admin.id,
          actorEmail: admin.email,
          reason: 'Administrator access has been revoked',
        });
        throw new AppError(403, 'ACCOUNT_REVOKED', 'Administrator access has been revoked');
      }

      if (admin.role !== 'CONTROL_ADMIN') {
        await safeRecordSecurityDeny(params.store, req, {
          eventType: 'INSUFFICIENT_ROLE_DENIED',
          actorAdminId: admin.id,
          actorEmail: admin.email,
          reason: `Role=${admin.role}`,
        });
        throw new AppError(403, 'INSUFFICIENT_ROLE', 'CONTROL_ADMIN role is required');
      }

      req.admin = admin;
      req.authAal = identity.aal;
      next();
    } catch (err) {
      next(err);
    }
  };
}
