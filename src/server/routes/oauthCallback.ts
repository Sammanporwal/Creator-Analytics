import { Router, type Request, type Response } from 'express';
import { getServerEnv } from '../config/env.js';
import { connectMongoDB } from '../db/mongoose.js';
import { AuditLogModel, ConnectedAccountModel } from '../models/index.js';
import {
  encryptSecret,
  hashPrivateSessionToken,
  isPersistentTokenEncryptionConfigured,
  isValidPrivateSessionTokenFormat,
} from '../security/crypto.js';
import { logSecurityEvent } from '../security/logger.js';
import {
  OAUTH_CALLBACK_PATHS,
  OAUTH_NONCE_COOKIE_LOCAL,
  OAUTH_NONCE_COOKIE_SECURE,
  formatOAuthNonceCookieHeader,
  renderOAuthCallbackHtml,
} from '../security/oauth.js';
import {
  issuePrivateSession,
  mongoPrivateSessionStore,
  parseCookieHeader,
  readPrivateSessionTokenFromCookies,
  rotatePrivateSession,
  setPrivateSessionCookie,
} from '../security/privateSession.js';
import { createRateLimiter } from '../security/rateLimit.js';
import { allowMethods, clientLogKey } from '../security/requestGuard.js';
import {
  YouTubeApiError,
  fetchAuthenticatedYouTubeChannel,
} from '../services/youtubeAnalyticsService.js';
import {
  YouTubeOAuthError,
  accountTokenAad,
  consumeYouTubeOAuthState,
  exchangeGoogleAuthCode,
  revokeGoogleToken,
} from '../services/youtubeOAuthService.js';
import {
  InstagramApiError,
  fetchConnectedInstagramAccount,
} from '../services/instagramAnalyticsService.js';
import {
  InstagramOAuthError,
  consumeInstagramOAuthState,
  exchangeMetaUnifiedAuthCode,
  instagramTokenAad,
  normalizeInstagramAuthCode,
  revokeInstagramPermissions,
} from '../services/instagramOAuthService.js';
import { META_LOGIN_CONFIG_ID_RE } from '../config/env.js';

export const oauthCallbackRouter = Router();

// Keep failClosed=false on callback route so a transient Redis outage never causes proxy 503 pages
// that strip Set-Cookie headers during OAuth completion.
const oauthCallbackLimiter = createRateLimiter({
  name: 'oauth_callback',
  windowMs: 60_000,
  max: 30,
  failClosed: false,
});

function clearNonceCookie(res: Response, req: Request) {
  const env = getServerEnv();
  const secure = env.isProduction || req.secure;
  res.append('Set-Cookie', formatOAuthNonceCookieHeader('', { secure, maxAgeSeconds: 0 }));
}

function sendCallbackHtml(
  res: Response,
  status: number,
  params: {
    platform?: 'youtube' | 'instagram';
    success: boolean;
    errorCode?: string;
    message?: string;
  }
) {
  const nonce = String(res.locals.cspNonce || '');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.status(status).send(
    renderOAuthCallbackHtml({
      success: params.success,
      platform: params.platform || 'youtube',
      nonce,
      errorCode: params.errorCode,
      message: params.message,
    })
  );
}

/**
 * Official Google OAuth 2.0 callback for YouTube Analytics.
 * Mounted at root (`/auth/callback/youtube`) ahead of Vite/SPA fallback handlers.
 *
 * Never emits HTTP 502/503/504 (uses 400/500 safe HTML instead) and never leaks
 * authorization codes, tokens, secrets, or raw provider error messages.
 */
oauthCallbackRouter.all(
  [OAUTH_CALLBACK_PATHS.youtube, `${OAUTH_CALLBACK_PATHS.youtube}/`],
  allowMethods(['GET']),
  oauthCallbackLimiter,
  async (req: Request, res: Response) => {
    clearNonceCookie(res, req);

    const env = getServerEnv();
    const logIpKey = clientLogKey(req);

    const providerError = typeof req.query.error === 'string' ? req.query.error.trim() : '';
    if (providerError) {
      const denied = providerError === 'access_denied';
      await AuditLogModel.create({
        action: 'oauth_state_invalid',
        platform: 'youtube',
        outcome: 'denied',
        metadata: { reason: denied ? 'access_denied' : 'provider_error' },
      }).catch(() => undefined);
      logSecurityEvent(
        'info',
        'oauth_callback_failed',
        { platform: 'youtube', stage: 'provider_redirect', reason: denied ? 'access_denied' : 'provider_error' },
        logIpKey
      );
      sendCallbackHtml(res, 400, {
        success: false,
        errorCode: denied ? 'access_denied' : 'provider_error',
        message: denied
          ? 'Google authorization was cancelled. You can continue using Public Analytics without connecting.'
          : 'Google could not complete authorization. Please try again.',
      });
      return;
    }

    const code = typeof req.query.code === 'string' ? req.query.code.trim() : '';
    const state = typeof req.query.state === 'string' ? req.query.state.trim() : '';
    if (!code || code.length > 2048 || !state || state.length > 128) {
      logSecurityEvent(
        'warn',
        'oauth_callback_failed',
        { platform: 'youtube', stage: 'param_validation', reason: 'missing_or_invalid_params' },
        logIpKey
      );
      sendCallbackHtml(res, 400, {
        success: false,
        errorCode: 'invalid_callback',
        message: 'Invalid authorization callback parameters. Please restart the connection.',
      });
      return;
    }

    if (!env.youtubeClientId || !env.youtubeClientSecret || !isPersistentTokenEncryptionConfigured()) {
      logSecurityEvent(
        'warn',
        'oauth_callback_failed',
        { platform: 'youtube', stage: 'config_check', reason: 'not_configured' },
        logIpKey
      );
      sendCallbackHtml(res, 400, {
        success: false,
        errorCode: 'not_configured',
        message: 'Google OAuth is not configured on this server yet.',
      });
      return;
    }

    const cookies = parseCookieHeader(req.headers.cookie);
    const cookieNonce =
      cookies[OAUTH_NONCE_COOKIE_SECURE] ?? cookies[OAUTH_NONCE_COOKIE_LOCAL] ?? null;

    const existingSessionRaw = readPrivateSessionTokenFromCookies(req);
    const currentSessionTokenHash =
      existingSessionRaw && isValidPrivateSessionTokenFormat(existingSessionRaw)
        ? hashPrivateSessionToken(existingSessionRaw)
        : null;

    try {
      const db = await connectMongoDB();
      if (!db) {
        logSecurityEvent(
          'error',
          'oauth_callback_failed',
          { platform: 'youtube', stage: 'db_connect', reason: 'store_unavailable' },
          logIpKey
        );
        sendCallbackHtml(res, 500, {
          success: false,
          errorCode: 'server_unavailable',
          message: 'Unable to store your connection securely right now. Please try again shortly.',
        });
        return;
      }

      const consumed = await consumeYouTubeOAuthState({
        receivedState: state,
        cookieNonce,
        currentSessionTokenHash,
      });

      const tokens = await exchangeGoogleAuthCode({
        code,
        codeVerifier: consumed.codeVerifier,
        redirectUri: consumed.redirectUri,
        clientId: env.youtubeClientId,
        clientSecret: env.youtubeClientSecret,
      });

      let channel;
      try {
        channel = await fetchAuthenticatedYouTubeChannel(tokens.accessToken);
      } catch (channelErr) {
        if (channelErr instanceof YouTubeApiError && channelErr.code === 'channel_not_found') {
          await revokeGoogleToken(tokens.accessToken);
          logSecurityEvent(
            'info',
            'oauth_callback_failed',
            { platform: 'youtube', stage: 'channel_lookup', reason: 'channel_not_found' },
            logIpKey
          );
          sendCallbackHtml(res, 400, {
            success: false,
            errorCode: 'channel_not_found',
            message: 'No YouTube channel was found on this Google account.',
          });
          return;
        }
        throw channelErr;
      }

      const aad = accountTokenAad(consumed.sessionOwnerId);
      const accessTokenEncrypted = encryptSecret(tokens.accessToken, aad);
      const now = new Date();

      const setFields: Record<string, unknown> = {
        accountLabel: channel.title.slice(0, 160),
        accountType: 'channel',
        scopes: tokens.grantedScopes,
        accessTokenEncrypted,
        tokenType: tokens.tokenType,
        tokenExpiresAt: tokens.expiresAt,
        analyticsPermissionGranted: tokens.analyticsPermissionGranted,
        status: 'active',
        lastRefreshedAt: now,
      };
      if (tokens.refreshToken) {
        setFields.refreshTokenEncrypted = encryptSecret(tokens.refreshToken, aad);
      }

      const accountDoc = await ConnectedAccountModel.findOneAndUpdate(
        {
          sessionOwnerId: consumed.sessionOwnerId,
          platform: 'youtube',
          externalAccountId: channel.channelId,
        },
        {
          $set: setFields,
          $unset: { revokedAt: 1 },
          $setOnInsert: {
            sessionOwnerId: consumed.sessionOwnerId,
            platform: 'youtube',
            externalAccountId: channel.channelId,
          },
        },
        { new: true, upsert: true }
      )
        .select({ _id: 1 })
        .lean();

      const connectedAccountId = String(accountDoc._id);

      // Always issue a fresh private session token (or rotate the existing active one)
      // to prevent session fixation across authentication boundaries.
      let issued: { rawToken: string };
      if (consumed.existingSessionTokenHash) {
        const existingSession = await mongoPrivateSessionStore.findSessionByTokenHash(
          consumed.existingSessionTokenHash
        );
        if (
          existingSession &&
          existingSession.status === 'active' &&
          !existingSession.revokedAt &&
          existingSession.sessionOwnerId === consumed.sessionOwnerId
        ) {
          issued = await rotatePrivateSession(
            {
              ...existingSession,
              connectedAccountIds: Array.from(
                new Set([...existingSession.connectedAccountIds, connectedAccountId])
              ),
              platforms: Array.from(new Set([...existingSession.platforms, 'youtube'])),
            },
            mongoPrivateSessionStore
          );
        } else {
          issued = await issuePrivateSession(
            {
              sessionOwnerId: consumed.sessionOwnerId,
              connectedAccountIds: [connectedAccountId],
              platforms: ['youtube'],
            },
            mongoPrivateSessionStore
          );
        }
      } else {
        issued = await issuePrivateSession(
          {
            sessionOwnerId: consumed.sessionOwnerId,
            connectedAccountIds: [connectedAccountId],
            platforms: ['youtube'],
          },
          mongoPrivateSessionStore
        );
      }

      setPrivateSessionCookie(res, issued.rawToken, req);

      await AuditLogModel.create({
        action: 'oauth_connected',
        platform: 'youtube',
        outcome: 'success',
        metadata: {
          analyticsPermissionGranted: tokens.analyticsPermissionGranted,
        },
      }).catch(() => undefined);

      logSecurityEvent(
        'info',
        'oauth_callback_succeeded',
        {
          platform: 'youtube',
          analyticsPermissionGranted: tokens.analyticsPermissionGranted,
        },
        logIpKey
      );

      sendCallbackHtml(res, 200, { success: true });
    } catch (err) {
      if (err instanceof YouTubeOAuthError) {
        const isStateRejection =
          err.code === 'invalid_state' ||
          err.code === 'state_replayed_or_expired' ||
          err.code === 'nonce_mismatch' ||
          err.code === 'session_mismatch';

        if (isStateRejection) {
          await AuditLogModel.create({
            action: 'oauth_state_invalid',
            platform: 'youtube',
            outcome: 'denied',
            metadata: { reason: err.code },
          }).catch(() => undefined);
        }

        logSecurityEvent(
          'warn',
          'oauth_callback_failed',
          {
            platform: 'youtube',
            stage: isStateRejection ? 'state_validation' : 'token_exchange',
            reason: err.code,
            hasBrowserBinding: Boolean(cookieNonce),
            hasExistingSession: Boolean(currentSessionTokenHash),
          },
          logIpKey
        );
        sendCallbackHtml(res, 400, {
          success: false,
          errorCode: err.code,
          message: err.message,
        });
        return;
      }

      if (err instanceof YouTubeApiError) {
        logSecurityEvent(
          'warn',
          'oauth_callback_failed',
          { platform: 'youtube', stage: 'channel_lookup', reason: err.code },
          logIpKey
        );
        sendCallbackHtml(res, err.httpStatus >= 500 ? 500 : 400, {
          success: false,
          errorCode: err.code,
          message: err.message,
        });
        return;
      }

      logSecurityEvent(
        'error',
        'oauth_callback_failed',
        {
          platform: 'youtube',
          stage: 'unexpected',
          errorName: err instanceof Error ? err.name : 'UnknownError',
          hasBrowserBinding: Boolean(cookieNonce),
          hasExistingSession: Boolean(currentSessionTokenHash),
        },
        logIpKey
      );
      sendCallbackHtml(res, 500, {
        platform: 'youtube',
        success: false,
        errorCode: 'auth_failed',
        message: 'Unable to complete YouTube authorization right now. Please try again.',
      });
    }
  }
);

/**
 * Official Meta Instagram API with Unified Login callback (Facebook Login for Business -> graph.facebook.com).
 * Mounted at root (`/auth/callback/instagram`) ahead of Vite/SPA fallback handlers.
 */
oauthCallbackRouter.all(
  [OAUTH_CALLBACK_PATHS.instagram, `${OAUTH_CALLBACK_PATHS.instagram}/`],
  allowMethods(['GET']),
  oauthCallbackLimiter,
  async (req: Request, res: Response) => {
    clearNonceCookie(res, req);

    const env = getServerEnv();
    const logIpKey = clientLogKey(req);

    const providerError = typeof req.query.error === 'string' ? req.query.error.trim() : '';
    if (providerError) {
      const denied = providerError === 'access_denied';
      await AuditLogModel.create({
        action: 'oauth_state_invalid',
        platform: 'instagram',
        outcome: 'denied',
        metadata: { reason: denied ? 'access_denied' : 'provider_error' },
      }).catch(() => undefined);
      logSecurityEvent(
        'info',
        'oauth_callback_failed',
        { platform: 'instagram', stage: 'provider_redirect', reason: denied ? 'access_denied' : 'provider_error' },
        logIpKey
      );
      sendCallbackHtml(res, 400, {
        platform: 'instagram',
        success: false,
        errorCode: denied ? 'access_denied' : 'provider_error',
        message: denied
          ? 'Instagram authorization was cancelled. You can continue using Public Analytics without connecting.'
          : 'Instagram could not complete authorization. Please try again.',
      });
      return;
    }

    const rawCode = typeof req.query.code === 'string' ? req.query.code : '';
    const code = normalizeInstagramAuthCode(rawCode);
    const state = typeof req.query.state === 'string' ? req.query.state.trim() : '';
    if (!code || code.length > 2048 || !state || state.length > 128) {
      logSecurityEvent(
        'warn',
        'oauth_callback_failed',
        { platform: 'instagram', stage: 'param_validation', reason: 'missing_or_invalid_params' },
        logIpKey
      );
      sendCallbackHtml(res, 400, {
        platform: 'instagram',
        success: false,
        errorCode: 'invalid_callback',
        message: 'Invalid authorization callback parameters. Please restart the connection.',
      });
      return;
    }

    if (
      !env.metaAppId ||
      !env.metaAppSecret ||
      !env.metaLoginConfigId ||
      !META_LOGIN_CONFIG_ID_RE.test(env.metaLoginConfigId) ||
      !isPersistentTokenEncryptionConfigured()
    ) {
      sendCallbackHtml(res, 400, {
        platform: 'instagram',
        success: false,
        errorCode: 'not_configured',
        message: 'Instagram API with Unified Login is not configured on this server yet.',
      });
      return;
    }

    const cookies = parseCookieHeader(req.headers.cookie);
    const cookieNonce =
      cookies[OAUTH_NONCE_COOKIE_SECURE] ?? cookies[OAUTH_NONCE_COOKIE_LOCAL] ?? null;

    const existingSessionRaw = readPrivateSessionTokenFromCookies(req);
    const currentSessionTokenHash =
      existingSessionRaw && isValidPrivateSessionTokenFormat(existingSessionRaw)
        ? hashPrivateSessionToken(existingSessionRaw)
        : null;

    try {
      const db = await connectMongoDB();
      if (!db) {
        sendCallbackHtml(res, 500, {
          platform: 'instagram',
          success: false,
          errorCode: 'server_unavailable',
          message: 'Unable to store your connection securely right now. Please try again shortly.',
        });
        return;
      }

      const consumed = await consumeInstagramOAuthState({
        receivedState: state,
        cookieNonce,
        currentSessionTokenHash,
      });

      const tokens = await exchangeMetaUnifiedAuthCode({
        code,
        redirectUri: consumed.redirectUri,
        appId: env.metaAppId,
        appSecret: env.metaAppSecret,
        apiVersion: env.instagramApiVersion,
      });

      let igAccount;
      try {
        igAccount = await fetchConnectedInstagramAccount(
          tokens.accessToken,
          fetch,
          env.instagramApiVersion
        );
      } catch (acctErr) {
        if (
          acctErr instanceof InstagramApiError &&
          (acctErr.code === 'account_not_found' || acctErr.code === 'unsupported_account_type')
        ) {
          logSecurityEvent(
            'warn',
            'oauth_callback_failed',
            {
              platform: 'instagram',
              stage: 'account_lookup',
              reason: acctErr.code,
              tokenTypeCategory: tokens.diagnostics.tokenTypeCategory,
              tokenValid: tokens.diagnostics.isValid,
              assignedInstagramTargetCount: tokens.diagnostics.assignedInstagramTargetCount,
            },
            logIpKey
          );
          await revokeInstagramPermissions();
          sendCallbackHtml(res, 400, {
            platform: 'instagram',
            success: false,
            errorCode:
              acctErr.code === 'unsupported_account_type'
                ? 'unsupported_account_type'
                : 'instagram_account_not_found',
            message: acctErr.message,
          });
          return;
        }
        throw acctErr;
      }

      const aad = instagramTokenAad(consumed.sessionOwnerId);
      const accessTokenEncrypted = encryptSecret(tokens.accessToken, aad);
      const now = new Date();

      const igSetFields: Record<string, unknown> = {
        accountLabel: `@${igAccount.username}`.slice(0, 160),
        accountType: igAccount.accountType,
        scopes: tokens.grantedScopes,
        accessTokenEncrypted,
        tokenType: tokens.tokenType,
        analyticsPermissionGranted: tokens.insightsPermissionGranted,
        status: 'active',
        lastRefreshedAt: now,
      };
      const igUnsetFields: Record<string, 1> = {
        revokedAt: 1,
        refreshTokenEncrypted: 1,
      };
      if (tokens.expiresAt) {
        igSetFields.tokenExpiresAt = tokens.expiresAt;
      } else {
        igUnsetFields.tokenExpiresAt = 1;
      }

      const accountDoc = await ConnectedAccountModel.findOneAndUpdate(
        {
          sessionOwnerId: consumed.sessionOwnerId,
          platform: 'instagram',
          externalAccountId: igAccount.igUserId,
        },
        {
          $set: igSetFields,
          $unset: igUnsetFields,
          $setOnInsert: {
            sessionOwnerId: consumed.sessionOwnerId,
            platform: 'instagram',
            externalAccountId: igAccount.igUserId,
          },
        },
        { new: true, upsert: true }
      )
        .select({ _id: 1 })
        .lean();

      const connectedAccountId = String(accountDoc._id);

      let issued: { rawToken: string };
      if (consumed.existingSessionTokenHash) {
        const existingSession = await mongoPrivateSessionStore.findSessionByTokenHash(
          consumed.existingSessionTokenHash
        );
        if (
          existingSession &&
          existingSession.status === 'active' &&
          !existingSession.revokedAt &&
          existingSession.sessionOwnerId === consumed.sessionOwnerId
        ) {
          issued = await rotatePrivateSession(
            {
              ...existingSession,
              connectedAccountIds: Array.from(
                new Set([...existingSession.connectedAccountIds, connectedAccountId])
              ),
              platforms: Array.from(new Set([...existingSession.platforms, 'instagram'])),
            },
            mongoPrivateSessionStore
          );
        } else {
          issued = await issuePrivateSession(
            {
              sessionOwnerId: consumed.sessionOwnerId,
              connectedAccountIds: [connectedAccountId],
              platforms: ['instagram'],
            },
            mongoPrivateSessionStore
          );
        }
      } else {
        issued = await issuePrivateSession(
          {
            sessionOwnerId: consumed.sessionOwnerId,
            connectedAccountIds: [connectedAccountId],
            platforms: ['instagram'],
          },
          mongoPrivateSessionStore
        );
      }

      setPrivateSessionCookie(res, issued.rawToken, req);

      await AuditLogModel.create({
        action: 'oauth_connected',
        platform: 'instagram',
        outcome: 'success',
        metadata: {
          insightsPermissionGranted: tokens.insightsPermissionGranted,
        },
      }).catch(() => undefined);

      logSecurityEvent(
        'info',
        'oauth_callback_succeeded',
        {
          platform: 'instagram',
          insightsPermissionGranted: tokens.insightsPermissionGranted,
        },
        logIpKey
      );

      sendCallbackHtml(res, 200, { platform: 'instagram', success: true });
    } catch (err) {
      if (err instanceof InstagramOAuthError) {
        const isStateRejection =
          err.code === 'invalid_state' ||
          err.code === 'state_replayed_or_expired' ||
          err.code === 'nonce_mismatch' ||
          err.code === 'session_mismatch';

        logSecurityEvent(
          'warn',
          'oauth_callback_failed',
          {
            platform: 'instagram',
            stage: isStateRejection ? 'state_validation' : 'token_exchange',
            reason: err.code,
            hasBrowserBinding: Boolean(cookieNonce),
            hasExistingSession: Boolean(currentSessionTokenHash),
          },
          logIpKey
        );
        sendCallbackHtml(res, 400, {
          platform: 'instagram',
          success: false,
          errorCode: err.code,
          message: err.message,
        });
        return;
      }

      if (err instanceof InstagramApiError) {
        logSecurityEvent(
          'warn',
          'oauth_callback_failed',
          { platform: 'instagram', stage: 'account_lookup', reason: err.code },
          logIpKey
        );
        sendCallbackHtml(res, err.httpStatus >= 500 ? 500 : 400, {
          platform: 'instagram',
          success: false,
          errorCode: err.code,
          message: err.message,
        });
        return;
      }

      logSecurityEvent(
        'error',
        'oauth_callback_failed',
        {
          platform: 'instagram',
          stage: 'unexpected',
          errorName: err instanceof Error ? err.name : 'UnknownError',
          hasBrowserBinding: Boolean(cookieNonce),
          hasExistingSession: Boolean(currentSessionTokenHash),
        },
        logIpKey
      );
      sendCallbackHtml(res, 500, {
        platform: 'instagram',
        success: false,
        errorCode: 'auth_failed',
        message: 'Unable to complete Instagram authorization right now. Please try again.',
      });
    }
  }
);
