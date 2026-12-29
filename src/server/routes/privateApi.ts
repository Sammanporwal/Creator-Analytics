import { Router, type Response, type NextFunction } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { getServerEnv } from '../config/env.js';
import { connectMongoDB } from '../db/mongoose.js';
import { AuditLogModel, ConnectedAccountModel } from '../models/index.js';
import {
  hashPrivateSessionToken,
  isPersistentTokenEncryptionConfigured,
} from '../security/crypto.js';
import { logSecurityEvent } from '../security/logger.js';
import {
  ALLOWED_READONLY_SCOPES,
  OAUTH_CALLBACK_PATHS,
} from '../security/oauth.js';
import {
  type AuthenticatedPrivateRequest,
  authorizeAccountAccess,
  clearPrivateSessionCookie,
  mongoPrivateSessionStore,
  readPrivateSessionTokenFromCookies,
  requireCsrfHeaderForCookieAuth,
  requirePrivateSession,
  verifyPrivateSessionToken,
} from '../security/privateSession.js';
import { createRateLimiter } from '../security/rateLimit.js';
import { allowMethods, clientLogKey } from '../security/requestGuard.js';

export const privateApiRouter = Router();

const privateApiLimiter = createRateLimiter({
  name: 'private_api',
  windowMs: 60_000,
  max: 30,
  failClosed: true,
});

const privateAuthLimiter = createRateLimiter({
  name: 'private_auth_sensitive',
  windowMs: 60_000,
  max: 10,
  failClosed: true,
});

const privateDestructiveLimiter = createRateLimiter({
  name: 'private_destructive_ops',
  windowMs: 60_000,
  max: 10,
  failClosed: true,
});

const platformParamSchema = z.enum(['youtube', 'instagram']);

export interface OAuthScopeDescriptor {
  scope: string;
  label: string;
  readOnly: boolean;
}

const PLATFORM_OAUTH_SPECS: Record<
  'youtube' | 'instagram',
  {
    providerName: string;
    accountRequirement: string;
    authorizationEndpoint: string;
    callbackPath: string;
    scopes: OAuthScopeDescriptor[];
  }
> = {
  youtube: {
    providerName: 'Google OAuth for YouTube',
    accountRequirement: 'Any YouTube channel linked to a Google account.',
    authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
    callbackPath: OAUTH_CALLBACK_PATHS.youtube,
    scopes: [
      {
        scope: ALLOWED_READONLY_SCOPES.youtube[0],
        label: 'Read basic channel details and public video list (read-only).',
        readOnly: true,
      },
      {
        scope: ALLOWED_READONLY_SCOPES.youtube[1],
        label: 'Read watch time, retention, and subscriber gains/losses where available (read-only).',
        readOnly: true,
      },
    ],
  },
  instagram: {
    providerName: 'Meta OAuth for Instagram Professional Accounts',
    accountRequirement: 'Eligible Instagram Creator or Business account linked to a Meta app.',
    authorizationEndpoint: 'https://www.facebook.com/v20.0/dialog/oauth',
    callbackPath: OAUTH_CALLBACK_PATHS.instagram,
    scopes: [
      {
        scope: ALLOWED_READONLY_SCOPES.instagram[0],
        label: 'Read basic professional profile information and media metadata (read-only).',
        readOnly: true,
      },
      {
        scope: ALLOWED_READONLY_SCOPES.instagram[1],
        label: 'Read reach, saves, shares, and account insights where permitted (read-only).',
        readOnly: true,
      },
    ],
  },
};

// Apply CSRF protection for cookie-authenticated state-changing requests across all private routes.
privateApiRouter.use(requireCsrfHeaderForCookieAuth);

/**
 * Resource-level authorization guard protecting Connected Analytics routes.
 * Requires a verified independent private session (via `requirePrivateSession`).
 * NEVER accepts guest `X-Tracking-Id` keys.
 */
async function requireAuthorizedPlatformAccount(
  req: AuthenticatedPrivateRequest,
  res: Response,
  next: NextFunction
) {
  const platformCheck = platformParamSchema.safeParse(req.params.platform);
  if (!platformCheck.success) {
    res.status(400).json({ ok: false, error: 'Unsupported platform.' });
    return;
  }

  const session = req.privateSession;
  if (!session) {
    res.status(401).json({
      ok: false,
      error: 'Valid private OAuth session is required.',
      accessMode: 'connected',
    });
    return;
  }

  const requestedAccountId =
    typeof req.params.accountId === 'string' ? req.params.accountId.trim() : undefined;
  if (requestedAccountId && !mongoose.Types.ObjectId.isValid(requestedAccountId)) {
    res.status(400).json({ ok: false, error: 'Invalid connected account identifier.' });
    return;
  }

  try {
    const authResult = await authorizeAccountAccess(
      session,
      platformCheck.data,
      requestedAccountId,
      mongoPrivateSessionStore
    );

    if (!authResult.ok) {
      const isCrossAccount =
        authResult.reason === 'cross_account_denied' ||
        authResult.reason === 'platform_not_authorized';
      await AuditLogModel.create({
        action: isCrossAccount ? 'cross_account_access_denied' : 'private_access_denied',
        platform: platformCheck.data,
        outcome: 'denied',
        metadata: { reason: authResult.reason },
      }).catch(() => undefined);

      logSecurityEvent(
        'warn',
        isCrossAccount ? 'cross_account_access_denied' : 'unauthorized_private_access',
        { platform: platformCheck.data, reason: authResult.reason },
        clientLogKey(req)
      );

      res.status(authResult.status).json({
        ok: false,
        error: isCrossAccount
          ? 'You are not authorized to access this connected account resource.'
          : authResult.reason === 'token_expired'
            ? 'Your OAuth authorization has expired. Reconnect your account for Connected Analytics.'
            : 'No active OAuth authorization found for this platform.',
        accessMode: 'connected',
      });
      return;
    }

    req.authorizedAccount = authResult.account;
    next();
  } catch (err) {
    logSecurityEvent('error', 'api_error', {
      path: req.originalUrl.split('?')[0],
      errorName: err instanceof Error ? err.name : 'UnknownError',
    });
    res.status(500).json({ ok: false, error: 'Unable to verify authorization status.' });
  }
}

/**
 * Returns optional OAuth readiness and read-only scopes.
 * Returns active connection details ONLY when a valid independent private session cookie
 * is present. `X-Tracking-Id` guest keys are completely ignored.
 */
privateApiRouter.all('/oauth/status', allowMethods(['GET']), privateApiLimiter, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const env = getServerEnv();
  const encryptionConfigured = isPersistentTokenEncryptionConfigured();

  let authenticated = false;
  let activeConnections: Array<{
    platform: 'youtube' | 'instagram';
    accountLabel: string;
    scopes: string[];
    status: string;
  }> = [];

  try {
    const rawSessionToken = readPrivateSessionTokenFromCookies(req);
    const db = await connectMongoDB();
    if (db && rawSessionToken) {
      const verification = await verifyPrivateSessionToken(
        rawSessionToken,
        mongoPrivateSessionStore
      );
      if (verification.ok) {
        authenticated = true;
        const docs = await ConnectedAccountModel.find({
          _id: { $in: verification.session.connectedAccountIds },
          sessionOwnerId: verification.session.sessionOwnerId,
          status: 'active',
        })
          .select({ platform: 1, accountLabel: 1, scopes: 1, status: 1 })
          .lean();
        activeConnections = docs.map((d) => ({
          platform: d.platform,
          accountLabel: d.accountLabel,
          scopes: d.scopes,
          status: d.status,
        }));
      }
    }
  } catch (err) {
    logSecurityEvent('error', 'api_error', {
      path: '/api/private/oauth/status',
      errorName: err instanceof Error ? err.name : 'UnknownError',
    });
  }

  const youtubeConfigured = Boolean(env.youtubeClientId && env.youtubeClientSecret);
  const instagramConfigured = Boolean(env.instagramAppId && env.instagramAppSecret);

  res.json({
    ok: true,
    optional: true,
    authenticated,
    tokenEncryptionConfigured: encryptionConfigured,
    platforms: {
      youtube: {
        ...PLATFORM_OAUTH_SPECS.youtube,
        configured: youtubeConfigured && encryptionConfigured,
        credentialsPresent: youtubeConfigured,
        connected: activeConnections.some((c) => c.platform === 'youtube'),
        activeConnection: activeConnections.find((c) => c.platform === 'youtube') || null,
      },
      instagram: {
        ...PLATFORM_OAUTH_SPECS.instagram,
        configured: instagramConfigured && encryptionConfigured,
        credentialsPresent: instagramConfigured,
        connected: activeConnections.some((c) => c.platform === 'instagram'),
        activeConnection: activeConnections.find((c) => c.platform === 'instagram') || null,
      },
    },
  });
});

/**
 * Initiates optional OAuth authorization ONLY when official credentials and token encryption
 * are configured on the server. Never fakes authorization, never creates mock sessions,
 * and never accepts guest tracking IDs as credentials.
 */
privateApiRouter.all('/oauth/:platform/authorize', allowMethods(['POST']), privateAuthLimiter, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const platformCheck = platformParamSchema.safeParse(req.params.platform);
  if (!platformCheck.success) {
    res.status(400).json({ ok: false, error: 'Unsupported OAuth platform.' });
    return;
  }

  const platform = platformCheck.data;
  const spec = PLATFORM_OAUTH_SPECS[platform];
  const env = getServerEnv();
  const credentialsPresent =
    platform === 'youtube'
      ? Boolean(env.youtubeClientId && env.youtubeClientSecret)
      : Boolean(env.instagramAppId && env.instagramAppSecret);
  const encryptionReady = isPersistentTokenEncryptionConfigured();

  logSecurityEvent('info', 'oauth_connect_requested', {
    platform,
    configured: credentialsPresent && encryptionReady,
  });

  if (!credentialsPresent || !encryptionReady) {
    res.status(501).json({
      ok: false,
      configured: false,
      platform,
      error: `${spec.providerName} is not configured on this server yet. You can continue using Public Analytics without connecting an account.`,
      callbackPath: spec.callbackPath,
      scopes: spec.scopes,
    });
    return;
  }

  res.status(501).json({
    ok: false,
    configured: true,
    platform,
    error:
      'Optional OAuth callback exchange is not yet activated on this deployment. No authorization session was started.',
    callbackPath: spec.callbackPath,
    scopes: spec.scopes,
  });
});

/**
 * Disconnects and revokes an optional OAuth grant strictly for the authenticated private session.
 * Unsets BOTH access and refresh encrypted token payloads. Rejects unauthenticated or guest requests.
 */
privateApiRouter.all(
  '/oauth/:platform/disconnect',
  allowMethods(['POST']),
  privateDestructiveLimiter,
  requirePrivateSession,
  async (req: AuthenticatedPrivateRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const platformCheck = platformParamSchema.safeParse(req.params.platform);
    if (!platformCheck.success) {
      res.status(400).json({ ok: false, error: 'Unsupported OAuth platform.' });
      return;
    }

    const platform = platformCheck.data;
    const session = req.privateSession!;

    try {
      const result = await ConnectedAccountModel.updateMany(
        {
          _id: { $in: session.connectedAccountIds },
          sessionOwnerId: session.sessionOwnerId,
          platform,
          status: 'active',
        },
        {
          $set: { status: 'revoked', revokedAt: new Date() },
          $unset: { accessTokenEncrypted: 1, refreshTokenEncrypted: 1 },
        }
      );

      // Revoke the current session when disconnecting if no active connected accounts remain.
      const remainingActive = await ConnectedAccountModel.countDocuments({
        _id: { $in: session.connectedAccountIds },
        sessionOwnerId: session.sessionOwnerId,
        status: 'active',
      });
      if (remainingActive === 0) {
        await mongoPrivateSessionStore.revokeSessionByTokenHash(session.tokenHash, new Date());
        clearPrivateSessionCookie(res, req);
      }

      await AuditLogModel.create({
        action: 'oauth_revoked',
        platform,
        outcome: 'success',
        metadata: { revokedCount: result.modifiedCount },
      }).catch(() => undefined);

      logSecurityEvent('info', 'oauth_revoked', {
        platform,
        revokedCount: result.modifiedCount,
        sessionEnded: remainingActive === 0,
      });

      res.json({
        ok: true,
        platform,
        status: 'revoked',
        revokedCount: result.modifiedCount,
        note: 'Local access revoked and encrypted tokens cleared. To remove the grant completely on the provider side, also revoke CreatorPulse in your Google or Meta account security settings.',
      });
    } catch (err) {
      logSecurityEvent('error', 'api_error', {
        path: '/api/private/oauth/disconnect',
        errorName: err instanceof Error ? err.name : 'UnknownError',
      });
      res.status(500).json({
        ok: false,
        error: 'Unable to revoke OAuth connection right now.',
      });
    }
  }
);

/**
 * Revokes the caller's private session cookie immediately and marks the hashed session revoked in DB.
 */
privateApiRouter.all('/session/logout', allowMethods(['POST']), privateAuthLimiter, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const rawToken = readPrivateSessionTokenFromCookies(req);
  try {
    if (rawToken) {
      const db = await connectMongoDB();
      if (db && rawToken.startsWith('cps_')) {
        const tokenHash = hashPrivateSessionToken(rawToken);
        const revoked = await mongoPrivateSessionStore.revokeSessionByTokenHash(
          tokenHash,
          new Date()
        );
        if (revoked) {
          await AuditLogModel.create({
            action: 'private_session_revoked',
            outcome: 'success',
          }).catch(() => undefined);
          logSecurityEvent('info', 'private_session_revoked', { reason: 'user_logout' });
        }
      }
    }
  } catch (err) {
    logSecurityEvent('error', 'api_error', {
      path: '/api/private/session/logout',
      errorName: err instanceof Error ? err.name : 'UnknownError',
    });
  } finally {
    clearPrivateSessionCookie(res, req);
  }

  res.json({ ok: true, status: 'logged_out' });
});

/**
 * Protected Connected Analytics endpoint (platform-scoped).
 * Always rejects missing/invalid/expired/revoked sessions and guest `X-Tracking-Id` keys with 401.
 */
privateApiRouter.all(
  '/analytics/:platform',
  allowMethods(['GET']),
  privateApiLimiter,
  requirePrivateSession,
  requireAuthorizedPlatformAccount,
  (req: AuthenticatedPrivateRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      accessMode: 'connected',
      platform: req.authorizedAccount!.platform,
      accountLabel: req.authorizedAccount!.accountLabel,
      metricsAvailable: false,
      note: 'Private session verified, but live platform insights syncing is not yet activated.',
    });
  }
);

/**
 * Protected Connected Analytics endpoint (resource-scoped by connected account ID).
 * Rejects cross-account access attempts with 403.
 */
privateApiRouter.all(
  '/analytics/:platform/accounts/:accountId',
  allowMethods(['GET']),
  privateApiLimiter,
  requirePrivateSession,
  requireAuthorizedPlatformAccount,
  (req: AuthenticatedPrivateRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      accessMode: 'connected',
      platform: req.authorizedAccount!.platform,
      accountId: req.authorizedAccount!.id,
      accountLabel: req.authorizedAccount!.accountLabel,
      metricsAvailable: false,
      note: 'Private session and account ownership verified, but live platform insights syncing is not yet activated.',
    });
  }
);
