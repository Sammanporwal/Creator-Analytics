import { Router, type Response, type NextFunction } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { getServerEnv } from '../config/env.js';
import { connectMongoDB } from '../db/mongoose.js';
import { AuditLogModel, ConnectedAccountModel } from '../models/index.js';
import {
  decryptSecret,
  hashPrivateSessionToken,
  isPersistentTokenEncryptionConfigured,
  isValidPrivateSessionTokenFormat,
} from '../security/crypto.js';
import { logSecurityEvent } from '../security/logger.js';
import {
  ALLOWED_READONLY_SCOPES,
  OAUTH_CALLBACK_PATHS,
  OAUTH_STATE_TTL_SECONDS,
  formatOAuthNonceCookieHeader,
} from '../security/oauth.js';
import {
  type AuthenticatedPrivateRequest,
  authorizeAccountAccess,
  clearPrivateSessionCookie,
  generateSessionOwnerId,
  mongoPrivateSessionStore,
  readPrivateSessionTokenFromCookies,
  requireCsrfHeaderForCookieAuth,
  requirePrivateSession,
  verifyPrivateSessionToken,
} from '../security/privateSession.js';
import { createRateLimiter } from '../security/rateLimit.js';
import { allowMethods, clientLogKey } from '../security/requestGuard.js';
import {
  YouTubeApiError,
  buildPreviousUtcDateRange,
  buildUtcDateRange,
  fetchAuthenticatedYouTubeChannel,
  fetchLatestYouTubeChannelSnapshot,
  fetchYouTubeChannelAnalytics,
  validateAnalyticsDateRange,
} from '../services/youtubeAnalyticsService.js';
import { LATEST_SNAPSHOT_TTL_MS, youtubeSnapshotCache } from '../services/youtubeSnapshotCache.js';
import {
  YouTubeOAuthError,
  accountTokenAad,
  createYouTubeAuthorizationRequest,
  getValidYouTubeAccessToken,
  resolveYouTubeRedirectUri,
  revokeGoogleToken,
} from '../services/youtubeOAuthService.js';
import {
  InstagramApiError,
  fetchConnectedInstagramAccount,
  fetchInstagramDailyInsights,
  fetchInstagramMediaWithInsights,
  testInstagramConnection,
  validateInstagramDateRange,
} from '../services/instagramAnalyticsService.js';
import { instagramSnapshotCache } from '../services/instagramSnapshotCache.js';
import { META_LOGIN_CONFIG_ID_RE } from '../config/env.js';
import {
  InstagramOAuthError,
  createInstagramAuthorizationRequest,
  evaluateInstagramConnectionRecord,
  getMetaUnifiedAuthEndpoint,
  getValidInstagramAccessToken,
  resolveInstagramRedirectUri,
  revokeInstagramPermissions,
} from '../services/instagramOAuthService.js';
import {
  buildConfigDiagnostics,
  type DiagnosticStatus,
} from '../services/configDiagnosticsService.js';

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

const youtubeRefreshLimiter = createRateLimiter({
  name: 'youtube_manual_refresh',
  windowMs: 60_000,
  max: 12,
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
    providerName: 'Instagram API with Unified Login',
    accountRequirement:
      'Eligible Instagram Professional account assigned in a Meta Business Portfolio (no Facebook Page required).',
    authorizationEndpoint: getMetaUnifiedAuthEndpoint(),
    callbackPath: OAUTH_CALLBACK_PATHS.instagram,
    scopes: [
      {
        scope: ALLOWED_READONLY_SCOPES.instagram[0],
        label: 'Read assigned Instagram Professional profile details, follower count, and media list (read-only).',
        readOnly: true,
      },
      {
        scope: ALLOWED_READONLY_SCOPES.instagram[1],
        label: 'Read views, reach, engagement, profile activity, saves, and shares where supported (read-only).',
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
 * Ownership-only guard for YouTube endpoints that perform automatic refresh-token rotation.
 * Enforces session, platform, accountId ownership, and active status WITHOUT blocking
 * expired access tokens (so `getValidYouTubeAccessToken` can refresh transparently).
 */
function requireOwnedPlatformAccount(fixedPlatform?: 'youtube' | 'instagram') {
  return async (
    req: AuthenticatedPrivateRequest,
    res: Response,
    next: NextFunction
  ) => {
    const platformCheck = fixedPlatform
      ? { success: true as const, data: fixedPlatform }
      : platformParamSchema.safeParse(req.params.platform);
    if (!platformCheck.success) {
      res.status(400).json({ ok: false, error: 'Unsupported platform.' });
      return;
    }

    const platform = platformCheck.data;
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

    const deny = async (
      status: 401 | 403,
      reason: 'platform_not_authorized' | 'cross_account_denied' | 'no_active_grant'
    ) => {
      const isCrossAccount =
        reason === 'cross_account_denied' || reason === 'platform_not_authorized';
      await AuditLogModel.create({
        action: isCrossAccount ? 'cross_account_access_denied' : 'private_access_denied',
        platform,
        outcome: 'denied',
        metadata: { reason },
      }).catch(() => undefined);

      logSecurityEvent(
        'warn',
        isCrossAccount ? 'cross_account_access_denied' : 'unauthorized_private_access',
        { platform, reason },
        clientLogKey(req)
      );

      res.status(status).json({
        ok: false,
        error: isCrossAccount
          ? 'You are not authorized to access this connected account resource.'
          : 'No active OAuth authorization found for this platform.',
        accessMode: 'connected',
      });
    };

    if (!session.platforms.includes(platform)) {
      await deny(403, 'platform_not_authorized');
      return;
    }

    if (requestedAccountId && !session.connectedAccountIds.includes(requestedAccountId)) {
      await deny(403, 'cross_account_denied');
      return;
    }

    try {
      const account = await mongoPrivateSessionStore.findActiveAccountForOwner({
        sessionOwnerId: session.sessionOwnerId,
        platform,
        accountId: requestedAccountId,
      });

      if (!account) {
        await deny(
          requestedAccountId ? 403 : 401,
          requestedAccountId ? 'cross_account_denied' : 'no_active_grant'
        );
        return;
      }

      if (
        account.sessionOwnerId !== session.sessionOwnerId ||
        !session.connectedAccountIds.includes(account.id)
      ) {
        await deny(403, 'cross_account_denied');
        return;
      }

      req.authorizedAccount = account;
      next();
    } catch (err) {
      logSecurityEvent('error', 'api_error', {
        path: req.originalUrl.split('?')[0],
        errorName: err instanceof Error ? err.name : 'UnknownError',
      });
      res.status(500).json({ ok: false, error: 'Unable to verify authorization status.' });
    }
  };
}

function handleYouTubeEndpointError(res: Response, err: unknown, pathLabel: string) {
  if (err instanceof YouTubeOAuthError) {
    const status =
      err.code === 'token_revoked' || err.code === 'account_not_found'
        ? 401
        : err.code === 'not_configured'
          ? 501
          : 502;
    res.status(status).json({
      ok: false,
      accessMode: 'connected',
      errorCode: err.code,
      error: err.message,
    });
    return;
  }
  if (err instanceof YouTubeApiError) {
    res.status(err.httpStatus).json({
      ok: false,
      accessMode: 'connected',
      errorCode: err.code,
      error: err.message,
    });
    return;
  }
  logSecurityEvent('error', 'api_error', {
    path: pathLabel,
    errorName: err instanceof Error ? err.name : 'UnknownError',
  });
  res.status(500).json({
    ok: false,
    accessMode: 'connected',
    error: 'Unable to retrieve YouTube analytics right now.',
  });
}

function handleInstagramEndpointError(res: Response, err: unknown, pathLabel: string) {
  if (err instanceof InstagramOAuthError) {
    const status =
      err.code === 'token_revoked' ||
      err.code === 'account_not_found' ||
      err.code === 'reauth_required'
        ? 401
        : err.code === 'unsupported_account_type' || err.code === 'missing_required_scope'
          ? 403
          : err.code === 'not_configured'
            ? 501
            : 502;
    res.status(status).json({
      ok: false,
      accessMode: 'connected',
      errorCode: err.code,
      error: err.message,
    });
    return;
  }
  if (err instanceof InstagramApiError) {
    res.status(err.httpStatus).json({
      ok: false,
      accessMode: 'connected',
      errorCode: err.code,
      error: err.message,
    });
    return;
  }
  logSecurityEvent('error', 'api_error', {
    path: pathLabel,
    errorName: err instanceof Error ? err.name : 'UnknownError',
  });
  res.status(500).json({
    ok: false,
    accessMode: 'connected',
    error: 'Unable to retrieve Instagram analytics right now.',
  });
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
    tokenType?: string | null;
    tokenExpiresAt?: Date | null;
    analyticsPermissionGranted?: boolean;
    lastRefreshedAt?: string | null;
    lastSyncedAt?: string | null;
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
          _id: mongoose.trusted({ $in: verification.session.connectedAccountIds }),
          sessionOwnerId: verification.session.sessionOwnerId,
          status: 'active',
        })
          .select({
            platform: 1,
            accountLabel: 1,
            scopes: 1,
            status: 1,
            tokenType: 1,
            tokenExpiresAt: 1,
            analyticsPermissionGranted: 1,
            lastRefreshedAt: 1,
            lastSyncedAt: 1,
          })
          .lean();
        activeConnections = docs.map((d) => ({
          platform: d.platform,
          accountLabel: d.accountLabel,
          scopes: d.scopes,
          status: d.status,
          tokenType: d.tokenType || null,
          tokenExpiresAt: d.tokenExpiresAt || null,
          analyticsPermissionGranted: Boolean(d.analyticsPermissionGranted),
          lastRefreshedAt: d.lastRefreshedAt ? d.lastRefreshedAt.toISOString() : null,
          lastSyncedAt: d.lastSyncedAt ? d.lastSyncedAt.toISOString() : null,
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
  const instagramConfigured = Boolean(
    env.metaAppId &&
      env.metaAppSecret &&
      env.metaLoginConfigId &&
      META_LOGIN_CONFIG_ID_RE.test(env.metaLoginConfigId)
  );
  const appUrlConfigured = Boolean(env.appUrl);

  const ytActiveRaw = activeConnections.find((c) => c.platform === 'youtube') || null;
  const igActiveRaw = activeConnections.find((c) => c.platform === 'instagram') || null;
  const igEval = igActiveRaw ? evaluateInstagramConnectionRecord(igActiveRaw) : null;
  const igConnected = Boolean(igActiveRaw && igEval?.valid);
  const igReauthRequired = Boolean(igActiveRaw && igEval && !igEval.valid);

  const toPublicConnection = (c: (typeof activeConnections)[number]) => ({
    accountLabel: c.accountLabel,
    scopes: c.scopes,
    status: c.status,
    analyticsPermissionGranted: c.analyticsPermissionGranted,
    lastRefreshedAt: c.lastRefreshedAt,
    lastSyncedAt: c.lastSyncedAt,
  });

  res.json({
    ok: true,
    optional: true,
    authenticated,
    tokenEncryptionConfigured: encryptionConfigured,
    platforms: {
      youtube: {
        ...PLATFORM_OAUTH_SPECS.youtube,
        configured: youtubeConfigured && encryptionConfigured && appUrlConfigured,
        credentialsPresent: youtubeConfigured,
        connected: Boolean(ytActiveRaw),
        activeConnection: ytActiveRaw ? toPublicConnection(ytActiveRaw) : null,
      },
      instagram: {
        ...PLATFORM_OAUTH_SPECS.instagram,
        authorizationEndpoint: getMetaUnifiedAuthEndpoint(env.instagramApiVersion),
        configured: instagramConfigured && encryptionConfigured && appUrlConfigured,
        credentialsPresent: instagramConfigured,
        connected: igConnected,
        reauthRequired: igReauthRequired,
        status: igConnected
          ? 'connected'
          : igReauthRequired
            ? 'reauth_required'
            : 'disconnected',
        ...(igReauthRequired && igEval
          ? { reauthReason: igEval.reason }
          : {}),
        activeConnection: igConnected && igActiveRaw ? toPublicConnection(igActiveRaw) : null,
      },
    },
  });
});

/**
 * Protected Integrations & API Configuration diagnostics endpoint.
 * Strictly requires an active private OAuth session (`cps_` HttpOnly cookie).
 * Guest `X-Tracking-Id` (`cp_`) tokens and unauthenticated requests are rejected with 401.
 * NEVER returns environment variable values, secrets, credentials, URIs, hostnames, or partial strings.
 */
privateApiRouter.all(
  '/config/status',
  allowMethods(['GET']),
  privateApiLimiter,
  requirePrivateSession,
  async (req: AuthenticatedPrivateRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const session = req.privateSession!;
    const shouldVerifyLive = req.query.verify === 'true';

    try {
      const docs = await ConnectedAccountModel.find({
        _id: mongoose.trusted({ $in: session.connectedAccountIds }),
        sessionOwnerId: session.sessionOwnerId,
        status: 'active',
      })
        .select({
          platform: 1,
          accountLabel: 1,
          scopes: 1,
          status: 1,
          analyticsPermissionGranted: 1,
          lastRefreshedAt: 1,
          lastSyncedAt: 1,
        })
        .lean();

      let liveYouTubeCheck: {
        dataApiStatus: DiagnosticStatus;
        dataApiSummary: string;
        analyticsApiStatus: DiagnosticStatus;
        analyticsApiSummary: string;
      } | null = null;

      if (shouldVerifyLive) {
        const ytDoc = docs.find((d) => d.platform === 'youtube');
        if (ytDoc) {
          try {
            const tokenRes = await getValidYouTubeAccessToken({
              accountId: String(ytDoc._id),
              sessionOwnerId: session.sessionOwnerId,
            });
            let dataApiStatus: DiagnosticStatus = 'connected';
            let dataApiSummary = 'Live probe succeeded.';
            try {
              const ch = await fetchAuthenticatedYouTubeChannel(tokenRes.accessToken);
              dataApiSummary = `Live Data API v3 check succeeded for ${ch.title}.`;
            } catch (err) {
              dataApiStatus = 'error';
              dataApiSummary =
                err instanceof YouTubeApiError ? err.message : 'YouTube Data API v3 probe failed.';
            }

            let analyticsApiStatus: DiagnosticStatus = 'error';
            let analyticsApiSummary =
              'YouTube Analytics permission (yt-analytics.readonly) was not granted.';
            if (tokenRes.analyticsPermissionGranted) {
              try {
                const probeRange = buildUtcDateRange(7);
                const rep = await fetchYouTubeChannelAnalytics(tokenRes.accessToken, probeRange);
                analyticsApiStatus = 'connected';
                analyticsApiSummary =
                  rep.returnedDays > 0
                    ? `Live Analytics API check succeeded (${rep.returnedDays} daily rows in last 7 days).`
                    : 'Live Analytics API check succeeded, but Google returned 0 finalized rows for the last 7 days.';
              } catch (err) {
                analyticsApiStatus = 'error';
                analyticsApiSummary =
                  err instanceof YouTubeApiError ? err.message : 'YouTube Analytics API probe failed.';
              }
            }

            liveYouTubeCheck = {
              dataApiStatus,
              dataApiSummary,
              analyticsApiStatus,
              analyticsApiSummary,
            };
          } catch (err) {
            const msg =
              err instanceof YouTubeOAuthError ? err.message : 'Unable to refresh or read stored YouTube token.';
            liveYouTubeCheck = {
              dataApiStatus: 'error',
              dataApiSummary: msg,
              analyticsApiStatus: 'error',
              analyticsApiSummary: msg,
            };
          }
        }
      }

      let liveInstagramCheck: {
        accountStatus: DiagnosticStatus;
        accountSummary: string;
        insightsStatus: DiagnosticStatus;
        insightsSummary: string;
      } | null = null;

      if (shouldVerifyLive) {
        const igDoc = docs.find((d) => d.platform === 'instagram');
        if (igDoc) {
          try {
            const env = getServerEnv();
            const igToken = await getValidInstagramAccessToken({
              accountId: String(igDoc._id),
              sessionOwnerId: session.sessionOwnerId,
            });
            const probe = await testInstagramConnection(
              igToken.accessToken,
              igToken.externalAccountId,
              fetch,
              env.instagramApiVersion,
              env.metaAppId && env.metaAppSecret
                ? { appId: env.metaAppId, appSecret: env.metaAppSecret }
                : undefined
            );
            const insightsCheck = probe.checks.find((c) => c.id === 'insights');
            const accountCheck = probe.checks.find((c) => c.id === 'account');
            liveInstagramCheck = {
              accountStatus: probe.accountReachable ? 'connected' : 'error',
              accountSummary: accountCheck?.message || 'Instagram account probe finished.',
              insightsStatus: probe.insightsReachable ? 'connected' : 'error',
              insightsSummary: insightsCheck?.message || 'Instagram insights probe finished.',
            };
          } catch (err) {
            const msg =
              err instanceof InstagramOAuthError
                ? err.message
                : 'Unable to verify stored Instagram authorization.';
            liveInstagramCheck = {
              accountStatus: 'error',
              accountSummary: msg,
              insightsStatus: 'error',
              insightsSummary: msg,
            };
          }
        }
      }

      const payload = buildConfigDiagnostics({
        connectedAccounts: docs.map((d) => ({
          platform: d.platform,
          accountLabel: d.accountLabel,
          scopes: d.scopes || [],
          status: d.status,
          analyticsPermissionGranted: Boolean(d.analyticsPermissionGranted),
          lastRefreshedAt: d.lastRefreshedAt || null,
          lastSyncedAt: d.lastSyncedAt || null,
        })),
        liveYouTubeCheck,
        liveInstagramCheck,
      });

      res.json(payload);
    } catch (err) {
      logSecurityEvent('error', 'api_error', {
        path: '/api/private/config/status',
        errorName: err instanceof Error ? err.name : 'UnknownError',
      });
      res.status(500).json({
        ok: false,
        error: 'Unable to retrieve configuration diagnostics right now.',
      });
    }
  }
);

/**
 * Initiates optional OAuth authorization ONLY when official credentials, APP_URL,
 * and persistent token encryption are configured on the server.
 * YouTube uses official Google OAuth 2.0 + PKCE S256 + single-use state + browser nonce.
 * Instagram remains intentionally unactivated (501) in Phase 3.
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
      : Boolean(
          env.metaAppId &&
            env.metaAppSecret &&
            env.metaLoginConfigId &&
            META_LOGIN_CONFIG_ID_RE.test(env.metaLoginConfigId)
        );
  const encryptionReady = isPersistentTokenEncryptionConfigured();
  const appUrlReady = Boolean(env.appUrl);

  logSecurityEvent('info', 'oauth_connect_requested', {
    platform,
    configured: credentialsPresent && encryptionReady && appUrlReady,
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

  if (!appUrlReady) {
    res.status(501).json({
      ok: false,
      configured: false,
      platform,
      error: 'APP_URL must be configured on the server before starting OAuth.',
      callbackPath: spec.callbackPath,
      scopes: spec.scopes,
    });
    return;
  }

  try {
    const db = await connectMongoDB();
    if (!db) {
      res.status(501).json({
        ok: false,
        configured: false,
        platform,
        error: 'Database persistence is currently unavailable. Please try again shortly.',
        callbackPath: spec.callbackPath,
        scopes: spec.scopes,
      });
      return;
    }

    let sessionOwnerId = generateSessionOwnerId();
    let existingSessionTokenHash: string | undefined;

    const rawExistingToken = readPrivateSessionTokenFromCookies(req);
    if (rawExistingToken && isValidPrivateSessionTokenFormat(rawExistingToken)) {
      const existing = await verifyPrivateSessionToken(rawExistingToken, mongoPrivateSessionStore);
      if (existing.ok) {
        sessionOwnerId = existing.session.sessionOwnerId;
        existingSessionTokenHash = existing.session.tokenHash;
      }
    }

    const auth =
      platform === 'youtube'
        ? await createYouTubeAuthorizationRequest({
            clientId: env.youtubeClientId!,
            redirectUri: resolveYouTubeRedirectUri(),
            sessionOwnerId,
            existingSessionTokenHash,
          })
        : await createInstagramAuthorizationRequest({
            appId: env.metaAppId!,
            configId: env.metaLoginConfigId!,
            redirectUri: resolveInstagramRedirectUri(),
            sessionOwnerId,
            existingSessionTokenHash,
            apiVersion: env.instagramApiVersion,
          });

    const secureCookie = env.isProduction || req.secure;
    res.append(
      'Set-Cookie',
      formatOAuthNonceCookieHeader(auth.browserNonce, {
        secure: secureCookie,
        maxAgeSeconds: OAUTH_STATE_TTL_SECONDS,
      })
    );

    res.json({
      ok: true,
      platform,
      authorizationUrl: auth.authorizationUrl,
      redirectUri: auth.redirectUri,
      scopes: spec.scopes,
      expiresAt: auth.expiresAt.toISOString(),
    });
  } catch (err) {
    if (platform === 'instagram') {
      handleInstagramEndpointError(res, err, '/api/private/oauth/instagram/authorize');
      return;
    }
    handleYouTubeEndpointError(res, err, '/api/private/oauth/youtube/authorize');
  }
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
      let providerRevoked = false;

      if (platform === 'instagram') {
        const revokeRes = await revokeInstagramPermissions();
        providerRevoked = revokeRes.revoked;
      }

      if (platform === 'youtube') {
        const ownedDocs = await ConnectedAccountModel.find({
          _id: mongoose.trusted({ $in: session.connectedAccountIds }),
          sessionOwnerId: session.sessionOwnerId,
          platform: 'youtube',
          status: 'active',
        })
          .select('+accessTokenEncrypted +refreshTokenEncrypted sessionOwnerId')
          .lean();

        const revokeTasks = ownedDocs.map(async (doc) => {
          const aad = accountTokenAad(doc.sessionOwnerId);
          let tokenToRevoke: string | null = null;
          try {
            if (doc.refreshTokenEncrypted) {
              tokenToRevoke = decryptSecret(doc.refreshTokenEncrypted, aad);
            } else if (doc.accessTokenEncrypted) {
              tokenToRevoke = decryptSecret(doc.accessTokenEncrypted, aad);
            }
          } catch {
            return false;
          }
          if (!tokenToRevoke) return false;
          const revoked = await revokeGoogleToken(tokenToRevoke);
          if (!revoked && doc.refreshTokenEncrypted && doc.accessTokenEncrypted) {
            try {
              const accessToken = decryptSecret(doc.accessTokenEncrypted, aad);
              return await revokeGoogleToken(accessToken);
            } catch {
              return false;
            }
          }
          return revoked;
        });

        const settled = await Promise.allSettled(revokeTasks);
        providerRevoked = settled.some(
          (entry) => entry.status === 'fulfilled' && entry.value === true
        );
      }

      if (platform === 'youtube') {
        youtubeSnapshotCache.invalidateAccount(session.sessionOwnerId);
      } else {
        instagramSnapshotCache.invalidateAccount(session.sessionOwnerId);
      }

      const result = await ConnectedAccountModel.updateMany(
        {
          _id: mongoose.trusted({ $in: session.connectedAccountIds }),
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
        _id: mongoose.trusted({ $in: session.connectedAccountIds }),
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
        metadata: { revokedCount: result.modifiedCount, providerRevoked },
      }).catch(() => undefined);

      logSecurityEvent('info', 'oauth_revoked', {
        platform,
        revokedCount: result.modifiedCount,
        providerRevoked,
        sessionEnded: remainingActive === 0,
      });

      res.json({
        ok: true,
        platform,
        status: 'revoked',
        revokedCount: result.modifiedCount,
        providerRevoked,
        note: providerRevoked
          ? 'Authorization revoked with the provider, encrypted tokens cleared, and local session ended.'
          : platform === 'instagram'
            ? 'Local Instagram access revoked, encrypted tokens cleared, and cached data invalidated. To remove access completely on Meta, revoke CreatorPulse under Meta Settings -> Business Integrations.'
            : 'Local access revoked and encrypted tokens cleared. To remove the grant completely on the provider side, also revoke CreatorPulse in your Google account security settings.',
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
 * Live YouTube channel snippet & statistics for the authenticated creator's own channel.
 * Never trusts client-supplied channel IDs; queries `channels?part=snippet,statistics&mine=true`.
 */
privateApiRouter.all(
  '/analytics/youtube/channel',
  allowMethods(['GET']),
  privateApiLimiter,
  requirePrivateSession,
  requireOwnedPlatformAccount('youtube'),
  async (req: AuthenticatedPrivateRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const account = req.authorizedAccount!;

    try {
      const tokenResult = await getValidYouTubeAccessToken({
        accountId: account.id,
        sessionOwnerId: account.sessionOwnerId,
      });

      const channel = await fetchAuthenticatedYouTubeChannel(tokenResult.accessToken);

      const fetchedAt = new Date();
      await ConnectedAccountModel.updateOne(
        { _id: account.id, sessionOwnerId: account.sessionOwnerId, platform: 'youtube' },
        {
          $set: {
            accountLabel: channel.title.slice(0, 160),
            lastSyncedAt: fetchedAt,
          },
        }
      ).catch(() => undefined);

      res.json({
        ok: true,
        accessMode: 'connected',
        platform: 'youtube',
        accountId: account.id,
        analyticsPermissionGranted: tokenResult.analyticsPermissionGranted,
        lastSyncedAt: fetchedAt.toISOString(),
        channel,
      });
    } catch (err) {
      handleYouTubeEndpointError(res, err, '/api/private/analytics/youtube/channel');
    }
  }
);

/**
 * Hybrid YouTube Data API v3 latest snapshot:
 * - `channels.list` (`snippet,statistics,contentDetails`) for latest cumulative channel totals
 * - `playlistItems.list` for recent uploads discovery
 * - Batched `videos.list` (`statistics,snippet,contentDetails`, <=50 IDs) for cumulative video counters
 * Cached server-side (10 min TTL) with a 60s manual refresh cooldown and stale-on-quota fallback.
 */
privateApiRouter.all(
  '/analytics/youtube/latest',
  allowMethods(['GET']),
  privateApiLimiter,
  youtubeRefreshLimiter,
  requirePrivateSession,
  requireOwnedPlatformAccount('youtube'),
  async (req: AuthenticatedPrivateRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const account = req.authorizedAccount!;
    const rawLimit = Number(req.query.maxVideos ?? 25);
    const maxVideos = Number.isFinite(rawLimit)
      ? Math.max(1, Math.min(50, Math.trunc(rawLimit)))
      : 25;
    const forceRefresh = req.query.refresh === 'true' || req.query.refresh === '1';

    try {
      const tokenResult = await getValidYouTubeAccessToken({
        accountId: account.id,
        sessionOwnerId: account.sessionOwnerId,
      });

      const cached = await youtubeSnapshotCache.getOrFetchLatest(
        {
          sessionOwnerId: account.sessionOwnerId,
          accountId: account.id,
          maxVideos,
          forceRefresh,
          allowBackgroundRevalidate: !forceRefresh,
        },
        () =>
          fetchLatestYouTubeChannelSnapshot(tokenResult.accessToken, {
            maxVideos,
          })
      );

      if (cached.cacheStatus === 'fresh') {
        await ConnectedAccountModel.updateOne(
          { _id: account.id, sessionOwnerId: account.sessionOwnerId, platform: 'youtube' },
          {
            $set: {
              accountLabel: cached.snapshot.channel.title.slice(0, 160),
              lastSyncedAt: new Date(cached.snapshot.fetchedAt),
            },
          }
        ).catch(() => undefined);
      }

      const cacheAgeSeconds = cached.ageSeconds;
      const latestPublishedVideoAt = cached.snapshot.videos
        .map((v) => v.publishedAt)
        .filter((d): d is string => Boolean(d))
        .sort((a, b) => b.localeCompare(a))[0] || null;

      res.json({
        ok: true,
        accessMode: 'connected',
        platform: 'youtube',
        accountId: account.id,
        analyticsPermissionGranted: tokenResult.analyticsPermissionGranted,
        cacheStatus: cached.cacheStatus,
        cacheLayer: cached.cacheLayer,
        stale: cached.stale,
        throttled: cached.throttled,
        retryAfterSeconds: cached.retryAfterSeconds,
        expiresAt: cached.expiresAt,
        backgroundRefreshTriggered: cached.backgroundRefreshTriggered,
        coalesced: cached.coalesced,
        previousFetchedAt: cached.previousFetchedAt,
        channelObservedChanges: cached.channelObservedChanges,
        refreshError: cached.refreshError,
        latestPublishedVideoAt,
        freshness: {
          retrievedAt: cached.snapshot.fetchedAt,
          cacheAgeSeconds,
          isFresh:
            cached.cacheStatus === 'fresh' ||
            (!cached.stale && cacheAgeSeconds < Math.floor(LATEST_SNAPSHOT_TTL_MS / 1000)),
          ttlSeconds: Math.floor(LATEST_SNAPSHOT_TTL_MS / 1000),
          cacheLayer: cached.cacheLayer,
          backgroundRefreshTriggered: cached.backgroundRefreshTriggered,
        },
        ...cached.snapshot,
      });
    } catch (err) {
      handleYouTubeEndpointError(res, err, '/api/private/analytics/youtube/latest');
    }
  }
);

/**
 * Live YouTube Analytics daily report strictly scoped to `ids=channel==MINE`.
 * Supports optional `startDate` & `endDate` (YYYY-MM-DD, max 366 days, not in future).
 * Cached server-side (30 min TTL) with stale-on-quota fallback.
 */
privateApiRouter.all(
  '/analytics/youtube/daily',
  allowMethods(['GET']),
  privateApiLimiter,
  requirePrivateSession,
  requireOwnedPlatformAccount('youtube'),
  async (req: AuthenticatedPrivateRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const account = req.authorizedAccount!;
    const forceRefresh = req.query.refresh === 'true' || req.query.refresh === '1';

    try {
      const range = validateAnalyticsDateRange(req.query.startDate, req.query.endDate);
      const tokenResult = await getValidYouTubeAccessToken({
        accountId: account.id,
        sessionOwnerId: account.sessionOwnerId,
      });

      if (!tokenResult.analyticsPermissionGranted) {
        res.status(403).json({
          ok: false,
          accessMode: 'connected',
          errorCode: 'missing_permission',
          error:
            'YouTube Analytics read permission was not granted. Reconnect your channel and allow analytics access.',
        });
        return;
      }

      const cached = await youtubeSnapshotCache.getOrFetchDaily(
        {
          sessionOwnerId: account.sessionOwnerId,
          accountId: account.id,
          startDate: range.startDate,
          endDate: range.endDate,
          forceRefresh,
          allowBackgroundRevalidate: !forceRefresh,
        },
        () => fetchYouTubeChannelAnalytics(tokenResult.accessToken, range)
      );

      if (cached.cacheStatus === 'fresh') {
        await Promise.allSettled([
          ConnectedAccountModel.updateOne(
            { _id: account.id, sessionOwnerId: account.sessionOwnerId, platform: 'youtube' },
            { $set: { lastSyncedAt: new Date(cached.report.fetchedAt) } }
          ),
          AuditLogModel.create({
            action: 'youtube_analytics_fetched',
            platform: 'youtube',
            outcome: 'success',
            metadata: { rowCount: cached.report.rows.length },
          }),
        ]);
      }

      const includeComparison = req.query.compare === 'true' || req.query.compare === '1';
      let previousPeriod: {
        startDate: string;
        endDate: string;
        requestedDays: number;
        returnedDays: number;
        earliestReturnedDate: string | null;
        latestReturnedDate: string | null;
        stale: boolean;
        fetchedAt: string;
        totals: {
          views: number;
          estimatedMinutesWatched: number;
          likes: number;
          comments: number;
          subscribersGained: number;
          subscribersLost: number;
        };
      } | null = null;

      if (includeComparison) {
        const prevRange = buildPreviousUtcDateRange(range.startDate, range.endDate);
        try {
          const prevCached = await youtubeSnapshotCache.getOrFetchDaily(
            {
              sessionOwnerId: account.sessionOwnerId,
              accountId: account.id,
              startDate: prevRange.startDate,
              endDate: prevRange.endDate,
              forceRefresh: false,
            },
            () => fetchYouTubeChannelAnalytics(tokenResult.accessToken, prevRange)
          );
          const totals = prevCached.report.rows.reduce(
            (acc, r) => ({
              views: acc.views + r.views,
              estimatedMinutesWatched: acc.estimatedMinutesWatched + r.estimatedMinutesWatched,
              likes: acc.likes + r.likes,
              comments: acc.comments + r.comments,
              subscribersGained: acc.subscribersGained + r.subscribersGained,
              subscribersLost: acc.subscribersLost + r.subscribersLost,
            }),
            {
              views: 0,
              estimatedMinutesWatched: 0,
              likes: 0,
              comments: 0,
              subscribersGained: 0,
              subscribersLost: 0,
            }
          );
          previousPeriod = {
            startDate: prevCached.report.startDate,
            endDate: prevCached.report.endDate,
            requestedDays: prevCached.report.requestedDays,
            returnedDays: prevCached.report.returnedDays,
            earliestReturnedDate: prevCached.report.earliestReturnedDate,
            latestReturnedDate: prevCached.report.latestReturnedDate,
            stale: prevCached.stale,
            fetchedAt: prevCached.report.fetchedAt,
            totals,
          };
        } catch (compareErr) {
          logSecurityEvent('warn', 'youtube_api_error', {
            endpoint: 'analytics_previous_period',
            category: compareErr instanceof YouTubeApiError ? compareErr.code : 'comparison_unavailable',
          });
          previousPeriod = null;
        }
      }

      res.json({
        ok: true,
        accessMode: 'connected',
        platform: 'youtube',
        accountId: account.id,
        cacheStatus: cached.cacheStatus,
        cacheLayer: cached.cacheLayer,
        ageSeconds: cached.ageSeconds,
        stale: cached.stale,
        throttled: cached.throttled,
        retryAfterSeconds: cached.retryAfterSeconds,
        expiresAt: cached.expiresAt,
        backgroundRefreshTriggered: cached.backgroundRefreshTriggered,
        coalesced: cached.coalesced,
        refreshError: cached.refreshError,
        previousPeriod,
        ...cached.report,
      });
    } catch (err) {
      handleYouTubeEndpointError(res, err, '/api/private/analytics/youtube/daily');
    }
  }
);

/**
 * Live Instagram Professional account profile & counts via Meta Unified Login (graph.facebook.com).
 * Cached per owner/account in memory + Redis with single-flight coalescing.
 */
privateApiRouter.all(
  '/analytics/instagram/account',
  allowMethods(['GET']),
  privateApiLimiter,
  requirePrivateSession,
  requireOwnedPlatformAccount('instagram'),
  async (req: AuthenticatedPrivateRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const account = req.authorizedAccount!;
    const forceRefresh = req.query.refresh === 'true' || req.query.refresh === '1';
    try {
      const tokenResult = await getValidInstagramAccessToken({
        accountId: account.id,
        sessionOwnerId: account.sessionOwnerId,
      });
      const cached = await instagramSnapshotCache.getOrFetchAccount(
        {
          sessionOwnerId: account.sessionOwnerId,
          accountId: account.id,
          forceRefresh,
        },
        () =>
          fetchConnectedInstagramAccount(
            tokenResult.accessToken,
            fetch,
            getServerEnv().instagramApiVersion,
            tokenResult.externalAccountId
          )
      );
      if (cached.cacheStatus === 'fresh') {
        await ConnectedAccountModel.updateOne(
          { _id: account.id, sessionOwnerId: account.sessionOwnerId, platform: 'instagram' },
          {
            $set: {
              accountLabel: `@${cached.data.username}`.slice(0, 160),
              lastSyncedAt: new Date(),
            },
          }
        ).catch(() => undefined);
      }

      res.json({
        ok: true,
        accessMode: 'connected',
        platform: 'instagram',
        accountId: account.id,
        insightsPermissionGranted: tokenResult.insightsPermissionGranted,
        cacheStatus: cached.cacheStatus,
        cacheLayer: cached.cacheLayer,
        stale: cached.stale,
        ageSeconds: cached.ageSeconds,
        expiresAt: cached.expiresAt,
        refreshError: cached.refreshError,
        lastSyncedAt: new Date(Date.now() - cached.ageSeconds * 1000).toISOString(),
        account: cached.data,
      });
    } catch (err) {
      handleInstagramEndpointError(res, err, '/api/private/analytics/instagram/account');
    }
  }
);

/**
 * Live Instagram daily account insights via Meta Unified Login (max 30 days per Meta request).
 * Cached per owner/account/range in memory + Redis.
 */
privateApiRouter.all(
  '/analytics/instagram/daily',
  allowMethods(['GET']),
  privateApiLimiter,
  requirePrivateSession,
  requireOwnedPlatformAccount('instagram'),
  async (req: AuthenticatedPrivateRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const account = req.authorizedAccount!;
    const forceRefresh = req.query.refresh === 'true' || req.query.refresh === '1';
    try {
      const range = validateInstagramDateRange(req.query.startDate, req.query.endDate);
      const tokenResult = await getValidInstagramAccessToken({
        accountId: account.id,
        sessionOwnerId: account.sessionOwnerId,
      });
      if (!tokenResult.insightsPermissionGranted) {
        res.status(403).json({
          ok: false,
          accessMode: 'connected',
          errorCode: 'missing_permission',
          error:
            'Instagram insights permission (instagram_manage_insights) was not granted or is awaiting Meta App Review.',
        });
        return;
      }
      const cached = await instagramSnapshotCache.getOrFetchDaily(
        {
          sessionOwnerId: account.sessionOwnerId,
          accountId: account.id,
          startDate: range.startDate,
          endDate: range.endDate,
          forceRefresh,
        },
        () =>
          fetchInstagramDailyInsights(
            tokenResult.accessToken,
            tokenResult.externalAccountId,
            { startDate: range.startDate, endDate: range.endDate },
            fetch,
            getServerEnv().instagramApiVersion
          )
      );
      if (cached.cacheStatus === 'fresh') {
        await ConnectedAccountModel.updateOne(
          { _id: account.id, sessionOwnerId: account.sessionOwnerId, platform: 'instagram' },
          { $set: { lastSyncedAt: new Date(cached.data.fetchedAt) } }
        ).catch(() => undefined);
      }

      res.json({
        ok: true,
        accessMode: 'connected',
        platform: 'instagram',
        accountId: account.id,
        cacheStatus: cached.cacheStatus,
        cacheLayer: cached.cacheLayer,
        stale: cached.stale,
        ageSeconds: cached.ageSeconds,
        expiresAt: cached.expiresAt,
        refreshError: cached.refreshError,
        ...cached.data,
      });
    } catch (err) {
      handleInstagramEndpointError(res, err, '/api/private/analytics/instagram/daily');
    }
  }
);

/**
 * Live Instagram recent posts/Reels & per-media insights via Meta Unified Login.
 */
privateApiRouter.all(
  '/analytics/instagram/media',
  allowMethods(['GET']),
  privateApiLimiter,
  requirePrivateSession,
  requireOwnedPlatformAccount('instagram'),
  async (req: AuthenticatedPrivateRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const account = req.authorizedAccount!;
    const forceRefresh = req.query.refresh === 'true' || req.query.refresh === '1';
    try {
      const tokenResult = await getValidInstagramAccessToken({
        accountId: account.id,
        sessionOwnerId: account.sessionOwnerId,
      });
      const rawLimit = Number(req.query.limit ?? 10);
      const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(25, Math.trunc(rawLimit))) : 10;
      const cached = await instagramSnapshotCache.getOrFetchMedia(
        {
          sessionOwnerId: account.sessionOwnerId,
          accountId: account.id,
          limit,
          forceRefresh,
        },
        () =>
          fetchInstagramMediaWithInsights(
            tokenResult.accessToken,
            tokenResult.externalAccountId,
            limit,
            fetch,
            getServerEnv().instagramApiVersion
          )
      );
      res.json({
        ok: true,
        accessMode: 'connected',
        platform: 'instagram',
        accountId: account.id,
        cacheStatus: cached.cacheStatus,
        cacheLayer: cached.cacheLayer,
        stale: cached.stale,
        ageSeconds: cached.ageSeconds,
        expiresAt: cached.expiresAt,
        refreshError: cached.refreshError,
        ...cached.data,
      });
    } catch (err) {
      handleInstagramEndpointError(res, err, '/api/private/analytics/instagram/media');
    }
  }
);

/**
 * Dedicated live connection test for an already-connected Instagram Professional account.
 * Probes profile linkage, daily insights permission, and media endpoint safely without exposing tokens.
 */
privateApiRouter.all(
  '/analytics/instagram/test',
  allowMethods(['POST']),
  privateAuthLimiter,
  requirePrivateSession,
  requireOwnedPlatformAccount('instagram'),
  async (req: AuthenticatedPrivateRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const account = req.authorizedAccount!;
    try {
      const tokenResult = await getValidInstagramAccessToken({
        accountId: account.id,
        sessionOwnerId: account.sessionOwnerId,
      });
      const env = getServerEnv();
      const probe = await testInstagramConnection(
        tokenResult.accessToken,
        tokenResult.externalAccountId,
        fetch,
        env.instagramApiVersion,
        env.metaAppId && env.metaAppSecret
          ? { appId: env.metaAppId, appSecret: env.metaAppSecret }
          : undefined
      );
      res.json({
        ok: true,
        platform: 'instagram',
        accountId: account.id,
        ...probe,
      });
    } catch (err) {
      handleInstagramEndpointError(res, err, '/api/private/analytics/instagram/test');
    }
  }
);

/**
 * Protected Connected Analytics endpoint (platform-scoped).
 * Always rejects missing/invalid/expired/revoked sessions and guest `X-Tracking-Id` keys with 401.
 * Returns real channel data for YouTube; Instagram remains unactivated with zero fake metrics.
 */
privateApiRouter.all(
  '/analytics/:platform',
  allowMethods(['GET']),
  privateApiLimiter,
  requirePrivateSession,
  (req: AuthenticatedPrivateRequest, res, next) => {
    if (req.params.platform === 'youtube') {
      void requireOwnedPlatformAccount('youtube')(req, res, next);
      return;
    }
    void requireAuthorizedPlatformAccount(req, res, next);
  },
  async (req: AuthenticatedPrivateRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const account = req.authorizedAccount!;

    if (account.platform === 'youtube') {
      try {
        const tokenResult = await getValidYouTubeAccessToken({
          accountId: account.id,
          sessionOwnerId: account.sessionOwnerId,
        });
        const channel = await fetchAuthenticatedYouTubeChannel(tokenResult.accessToken);
        await ConnectedAccountModel.updateOne(
          { _id: account.id, sessionOwnerId: account.sessionOwnerId, platform: 'youtube' },
          { $set: { accountLabel: channel.title.slice(0, 160), lastSyncedAt: new Date() } }
        ).catch(() => undefined);

        res.json({
          ok: true,
          accessMode: 'connected',
          platform: 'youtube',
          accountId: account.id,
          accountLabel: channel.title,
          analyticsPermissionGranted: tokenResult.analyticsPermissionGranted,
          metricsAvailable: true,
          channel,
        });
      } catch (err) {
        handleYouTubeEndpointError(res, err, '/api/private/analytics/youtube');
      }
      return;
    }

    try {
      const tokenResult = await getValidInstagramAccessToken({
        accountId: account.id,
        sessionOwnerId: account.sessionOwnerId,
      });
      const igAccount = await fetchConnectedInstagramAccount(
        tokenResult.accessToken,
        fetch,
        getServerEnv().instagramApiVersion,
        tokenResult.externalAccountId
      );
      await ConnectedAccountModel.updateOne(
        { _id: account.id, sessionOwnerId: account.sessionOwnerId, platform: 'instagram' },
        { $set: { accountLabel: `@${igAccount.username}`.slice(0, 160), lastSyncedAt: new Date() } }
      ).catch(() => undefined);

      res.json({
        ok: true,
        accessMode: 'connected',
        platform: 'instagram',
        accountId: account.id,
        accountLabel: `@${igAccount.username}`,
        insightsPermissionGranted: tokenResult.insightsPermissionGranted,
        metricsAvailable: true,
        account: igAccount,
      });
    } catch (err) {
      handleInstagramEndpointError(res, err, '/api/private/analytics/instagram');
    }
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
  (req: AuthenticatedPrivateRequest, res, next) => {
    if (req.params.platform === 'youtube') {
      void requireOwnedPlatformAccount('youtube')(req, res, next);
      return;
    }
    void requireAuthorizedPlatformAccount(req, res, next);
  },
  async (req: AuthenticatedPrivateRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const account = req.authorizedAccount!;

    if (account.platform === 'youtube') {
      try {
        const tokenResult = await getValidYouTubeAccessToken({
          accountId: account.id,
          sessionOwnerId: account.sessionOwnerId,
        });
        const channel = await fetchAuthenticatedYouTubeChannel(tokenResult.accessToken);
        await ConnectedAccountModel.updateOne(
          { _id: account.id, sessionOwnerId: account.sessionOwnerId, platform: 'youtube' },
          { $set: { accountLabel: channel.title.slice(0, 160), lastSyncedAt: new Date() } }
        ).catch(() => undefined);

        res.json({
          ok: true,
          accessMode: 'connected',
          platform: 'youtube',
          accountId: account.id,
          accountLabel: channel.title,
          analyticsPermissionGranted: tokenResult.analyticsPermissionGranted,
          metricsAvailable: true,
          channel,
        });
      } catch (err) {
        handleYouTubeEndpointError(res, err, '/api/private/analytics/youtube/accounts');
      }
      return;
    }

    try {
      const tokenResult = await getValidInstagramAccessToken({
        accountId: account.id,
        sessionOwnerId: account.sessionOwnerId,
      });
      const igAccount = await fetchConnectedInstagramAccount(
        tokenResult.accessToken,
        fetch,
        getServerEnv().instagramApiVersion,
        tokenResult.externalAccountId
      );
      await ConnectedAccountModel.updateOne(
        { _id: account.id, sessionOwnerId: account.sessionOwnerId, platform: 'instagram' },
        { $set: { accountLabel: `@${igAccount.username}`.slice(0, 160), lastSyncedAt: new Date() } }
      ).catch(() => undefined);

      res.json({
        ok: true,
        accessMode: 'connected',
        platform: 'instagram',
        accountId: account.id,
        accountLabel: `@${igAccount.username}`,
        insightsPermissionGranted: tokenResult.insightsPermissionGranted,
        metricsAvailable: true,
        account: igAccount,
      });
    } catch (err) {
      handleInstagramEndpointError(res, err, '/api/private/analytics/instagram/accounts');
    }
  }
);
