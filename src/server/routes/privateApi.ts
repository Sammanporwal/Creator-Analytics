import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { isValidTrackingIdFormat } from '../../shared/channelInput.js';
import { getServerEnv } from '../config/env.js';
import { connectMongoDB } from '../db/mongoose.js';
import { AuditLogModel, ConnectedAccountModel } from '../models/index.js';
import {
  isPersistentTokenEncryptionConfigured,
  sha256Hex,
} from '../security/crypto.js';
import { logSecurityEvent } from '../security/logger.js';
import {
  ALLOWED_READONLY_SCOPES,
  OAUTH_CALLBACK_PATHS,
  isTokenExpired,
} from '../security/oauth.js';
import { createRateLimiter } from '../security/rateLimit.js';
import { allowMethods, clientLogKey } from '../security/requestGuard.js';

export const privateApiRouter = Router();

const privateApiLimiter = createRateLimiter({
  name: 'private_api',
  windowMs: 60_000,
  max: 30,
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

function readTrackingOwnerHash(req: Request): string | null {
  const headerVal = req.headers['x-tracking-id'];
  if (typeof headerVal !== 'string') return null;
  const trimmed = headerVal.trim();
  return isValidTrackingIdFormat(trimmed) ? sha256Hex(trimmed) : null;
}

/**
 * Authorization guard protecting all Connected Analytics endpoints.
 * Private analytics MUST NEVER be returned without a verified, active, non-expired OAuth grant.
 */
async function requireActiveConnectedGrant(req: Request, res: Response, next: NextFunction) {
  const platformCheck = platformParamSchema.safeParse(req.params.platform);
  if (!platformCheck.success) {
    res.status(400).json({ ok: false, error: 'Unsupported platform.' });
    return;
  }

  const ownerHash = readTrackingOwnerHash(req);
  if (!ownerHash) {
    logSecurityEvent(
      'warn',
      'unauthorized_private_access',
      { platform: platformCheck.data, reason: 'missing_authorization' },
      clientLogKey(req)
    );
    res.status(401).json({
      ok: false,
      error: 'Valid authorization is required to access Connected Analytics.',
      accessMode: 'connected',
    });
    return;
  }

  try {
    const db = await connectMongoDB();
    if (!db) {
      logSecurityEvent(
        'info',
        'unauthorized_private_access',
        { platform: platformCheck.data, reason: 'no_active_grant_store' },
        clientLogKey(req)
      );
      res.status(401).json({
        ok: false,
        error: 'No authorized OAuth connection is active. Connected Analytics are unavailable without authorization.',
        accessMode: 'connected',
      });
      return;
    }

    const account = await ConnectedAccountModel.findOne({
      trackingOwnerHash: ownerHash,
      platform: platformCheck.data,
      status: 'active',
    })
      .select({ _id: 1, status: 1, tokenExpiresAt: 1 })
      .lean();

    const expired = account ? isTokenExpired(account.tokenExpiresAt) : false;

    if (!account || expired) {
      await AuditLogModel.create({
        trackingOwnerHash: ownerHash,
        action: 'private_access_denied',
        platform: platformCheck.data,
        outcome: 'denied',
        metadata: { reason: expired ? 'token_expired' : 'no_active_grant' },
      });
      logSecurityEvent(
        'warn',
        'unauthorized_private_access',
        { platform: platformCheck.data, reason: expired ? 'token_expired' : 'no_active_grant' },
        clientLogKey(req)
      );
      res.status(401).json({
        ok: false,
        error: expired
          ? 'Your OAuth authorization has expired. Reconnect your account for Connected Analytics.'
          : 'No active OAuth authorization found for this platform.',
        accessMode: 'connected',
      });
      return;
    }

    next();
  } catch (err) {
    logSecurityEvent('error', 'api_error', {
      path: '/api/private/analytics/:platform',
      errorName: err instanceof Error ? err.name : 'UnknownError',
    });
    res.status(500).json({ ok: false, error: 'Unable to verify authorization status.' });
  }
}

/**
 * Returns optional OAuth readiness, read-only scopes, and active connection status.
 * Never returns client secrets, access tokens, refresh tokens, or server env var names.
 */
privateApiRouter.all('/oauth/status', allowMethods(['GET']), privateApiLimiter, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const env = getServerEnv();
  const ownerHash = readTrackingOwnerHash(req);
  const encryptionConfigured = isPersistentTokenEncryptionConfigured();

  let activeConnections: Array<{
    platform: 'youtube' | 'instagram';
    accountLabel: string;
    scopes: string[];
    status: string;
  }> = [];

  try {
    const db = await connectMongoDB();
    if (db && ownerHash) {
      const docs = await ConnectedAccountModel.find({
        trackingOwnerHash: ownerHash,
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
 * are configured on the server. Never fakes authorization or collects passwords.
 */
privateApiRouter.all('/oauth/:platform/authorize', allowMethods(['POST']), privateApiLimiter, async (req, res) => {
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

  const ownerHash = readTrackingOwnerHash(req);
  try {
    const db = await connectMongoDB();
    if (db && ownerHash) {
      await AuditLogModel.create({
        trackingOwnerHash: ownerHash,
        action: 'oauth_connect_requested',
        platform,
        outcome: credentialsPresent && encryptionReady ? 'success' : 'failed',
        metadata: {
          credentialsPresent,
          encryptionReady,
        },
      });
    }
  } catch {
    // Non-fatal audit write failure
  }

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
 * Disconnects and marks any optional OAuth grant as revoked for the caller's tracking key.
 * Clears encrypted token payloads on revocation so stale secrets cannot linger.
 */
privateApiRouter.all('/oauth/:platform/disconnect', allowMethods(['POST']), privateApiLimiter, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const platformCheck = platformParamSchema.safeParse(req.params.platform);
  if (!platformCheck.success) {
    res.status(400).json({ ok: false, error: 'Unsupported OAuth platform.' });
    return;
  }

  const platform = platformCheck.data;
  const ownerHash = readTrackingOwnerHash(req);

  try {
    const db = await connectMongoDB();
    if (!db || !ownerHash) {
      res.json({
        ok: true,
        platform,
        status: 'disconnected',
        note: 'No server-side OAuth tokens are active for this browser.',
      });
      return;
    }

    const result = await ConnectedAccountModel.updateMany(
      { trackingOwnerHash: ownerHash, platform, status: 'active' },
      {
        $set: { status: 'revoked', revokedAt: new Date() },
        $unset: { refreshTokenEncrypted: 1 },
      }
    );

    await AuditLogModel.create({
      trackingOwnerHash: ownerHash,
      action: 'oauth_revoked',
      platform,
      outcome: 'success',
      metadata: { revokedCount: result.modifiedCount },
    });
    logSecurityEvent('info', 'oauth_revoked', {
      platform,
      revokedCount: result.modifiedCount,
    });

    res.json({
      ok: true,
      platform,
      status: 'revoked',
      revokedCount: result.modifiedCount,
      note: 'Local access revoked. To remove the grant completely on the provider side, also revoke CreatorPulse in your Google or Meta account security settings.',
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
});

/**
 * Protected Connected Analytics endpoint.
 * Always rejects unauthorized requests with 401 — never returns private or simulated metrics.
 */
privateApiRouter.all(
  '/analytics/:platform',
  allowMethods(['GET']),
  privateApiLimiter,
  requireActiveConnectedGrant,
  (req, res) => {
    const platform = req.params.platform;
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      accessMode: 'connected',
      platform,
      metricsAvailable: false,
      note: 'Authorization verified, but live platform insights syncing is not yet activated.',
    });
  }
);
