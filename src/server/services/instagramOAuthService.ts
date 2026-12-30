import mongoose from 'mongoose';
import { z } from 'zod';
import { getServerEnv } from '../config/env.js';
import {
  ConnectedAccountModel,
  OAuthStateModel,
  type IEncryptedToken,
} from '../models/index.js';
import {
  type EncryptedSecretPayload,
  decryptSecret,
  encryptSecret,
  sha256Hex,
  timingSafeEqualHex,
} from '../security/crypto.js';
import { logSecurityEvent } from '../security/logger.js';
import {
  ALLOWED_READONLY_SCOPES,
  OAUTH_CALLBACK_PATHS,
  OAUTH_STATE_TTL_MS,
  filterAllowedReadOnlyScopes,
  generateOpaqueOAuthValue,
  generatePkcePair,
  isTokenExpired,
  isValidOpaqueOAuthStateFormat,
  validateOAuthRedirectUri,
} from '../security/oauth.js';

/**
 * Server-only Meta OAuth 2.0 service for Instagram Professional accounts
 * (Creator / Business accounts linked to a Facebook Page via official Graph API v21.0).
 *
 * Security invariants:
 * - Official Meta OAuth 2.0 authorization code flow + PKCE S256 + single-use SHA-256 state + browser nonce.
 * - Exchanges short-lived code token for a long-lived token (typically ~60 days) server-side.
 * - Encrypts access tokens with AES-256-GCM + AAD (`${sessionOwnerId}:instagram`).
 * - Strictly read-only scopes (`instagram_basic`, `instagram_manage_insights`, `pages_show_list`).
 * - Never scrapes Instagram, never fakes credentials, and never exposes tokens/secrets to callers or logs.
 */

export const META_GRAPH_VERSION = 'v21.0';
export const META_AUTH_ENDPOINT = `https://www.facebook.com/${META_GRAPH_VERSION}/dialog/oauth`;
export const META_TOKEN_ENDPOINT = `https://graph.facebook.com/${META_GRAPH_VERSION}/oauth/access_token`;
export const META_PERMISSIONS_ENDPOINT = `https://graph.facebook.com/${META_GRAPH_VERSION}/me/permissions`;

const OUTBOUND_TIMEOUT_MS = 10_000;
const REVOKE_TIMEOUT_MS = 8_000;

export type FetchLike = typeof fetch;

const metaTokenResponseSchema = z.object({
  access_token: z.string().min(10).max(4096),
  token_type: z.string().max(64).optional(),
  expires_in: z.number().finite().positive().max(86_400 * 365).optional(),
});

const metaPermissionsResponseSchema = z.object({
  data: z
    .array(
      z.object({
        permission: z.string(),
        status: z.string(),
      })
    )
    .optional(),
});

export interface ValidatedMetaTokens {
  accessToken: string;
  expiresAt: Date | null;
  grantedScopes: string[];
  insightsPermissionGranted: boolean;
  tokenType: string;
  isSystemUserToken: boolean;
}

export class InstagramOAuthError extends Error {
  public readonly code:
    | 'not_configured'
    | 'invalid_redirect_uri'
    | 'invalid_state'
    | 'state_replayed_or_expired'
    | 'nonce_mismatch'
    | 'session_mismatch'
    | 'token_exchange_failed'
    | 'token_refresh_failed'
    | 'token_revoked'
    | 'missing_required_scope'
    | 'account_not_found';

  constructor(code: InstagramOAuthError['code'], safeMessage: string) {
    super(safeMessage);
    this.name = 'InstagramOAuthError';
    this.code = code;
  }
}

function stateAad(stateHash: string): string {
  return `oauth-state:instagram:${stateHash}`;
}

export function instagramTokenAad(sessionOwnerId: string): string {
  return `${sessionOwnerId}:instagram`;
}

export function resolveInstagramRedirectUri(): string {
  const env = getServerEnv();
  const candidate = env.metaRedirectUri || `${env.appUrl}${OAUTH_CALLBACK_PATHS.instagram}`;
  const check = validateOAuthRedirectUri('instagram', candidate);
  if (!check.valid || !check.uri) {
    throw new InstagramOAuthError(
      'invalid_redirect_uri',
      'Meta OAuth redirect URI is not properly configured on this server.'
    );
  }
  return check.uri;
}

export function buildMetaInstagramAuthUrl(params: {
  appId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  configId?: string;
}): string {
  const url = new URL(META_AUTH_ENDPOINT);
  url.searchParams.set('client_id', params.appId);
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('response_type', 'code');
  const trimmedConfigId = params.configId?.trim();
  if (trimmedConfigId) {
    // Facebook Login for Business / Unified Login locks permissions inside the saved configuration ID.
    url.searchParams.set('config_id', trimmedConfigId);
  } else {
    url.searchParams.set('scope', ALLOWED_READONLY_SCOPES.instagram.join(','));
  }
  url.searchParams.set('state', params.state);
  url.searchParams.set('code_challenge', params.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  return url.toString();
}

export interface InstagramOAuthStateStore {
  create(doc: {
    stateHash: string;
    platform: 'instagram';
    sessionOwnerId: string;
    existingSessionTokenHash?: string;
    browserNonceHash: string;
    codeVerifierEncrypted: IEncryptedToken;
    redirectUri: string;
    expiresAt: Date;
  }): Promise<void>;
  consumeAtomically(
    stateHash: string,
    now: Date
  ): Promise<{
    stateHash: string;
    sessionOwnerId: string;
    existingSessionTokenHash?: string | null;
    browserNonceHash: string;
    codeVerifierEncrypted: IEncryptedToken;
    redirectUri: string;
  } | null>;
}

export const mongoInstagramOAuthStateStore: InstagramOAuthStateStore = {
  async create(doc) {
    await OAuthStateModel.create(doc);
  },
  async consumeAtomically(stateHash, now) {
    const consumed = await OAuthStateModel.findOneAndUpdate(
      {
        stateHash,
        platform: 'instagram',
        usedAt: null,
        expiresAt: mongoose.trusted({ $gt: now }),
      },
      { $set: { usedAt: now } },
      { new: false }
    ).lean();
    if (!consumed) return null;
    return {
      stateHash: consumed.stateHash,
      sessionOwnerId: consumed.sessionOwnerId,
      existingSessionTokenHash: consumed.existingSessionTokenHash || null,
      browserNonceHash: consumed.browserNonceHash,
      codeVerifierEncrypted: consumed.codeVerifierEncrypted,
      redirectUri: consumed.redirectUri,
    };
  },
};

export async function createInstagramAuthorizationRequest(
  params: {
    appId: string;
    redirectUri: string;
    sessionOwnerId: string;
    existingSessionTokenHash?: string;
    configId?: string;
  },
  store: InstagramOAuthStateStore = mongoInstagramOAuthStateStore
): Promise<{
  authorizationUrl: string;
  browserNonce: string;
  redirectUri: string;
  expiresAt: Date;
}> {
  const state = generateOpaqueOAuthValue();
  const browserNonce = generateOpaqueOAuthValue();
  const stateHash = sha256Hex(state);
  const browserNonceHash = sha256Hex(browserNonce);
  const pkce = generatePkcePair();
  const expiresAt = new Date(Date.now() + OAUTH_STATE_TTL_MS);
  const codeVerifierEncrypted = encryptSecret(pkce.codeVerifier, stateAad(stateHash));

  await store.create({
    stateHash,
    platform: 'instagram',
    sessionOwnerId: params.sessionOwnerId,
    existingSessionTokenHash: params.existingSessionTokenHash,
    browserNonceHash,
    codeVerifierEncrypted,
    redirectUri: params.redirectUri,
    expiresAt,
  });

  const authorizationUrl = buildMetaInstagramAuthUrl({
    appId: params.appId,
    redirectUri: params.redirectUri,
    state,
    codeChallenge: pkce.codeChallenge,
    configId: params.configId,
  });

  return {
    authorizationUrl,
    browserNonce,
    redirectUri: params.redirectUri,
    expiresAt,
  };
}

export async function consumeInstagramOAuthState(
  params: {
    receivedState: unknown;
    cookieNonce: string | null;
    currentSessionTokenHash?: string | null;
  },
  store: InstagramOAuthStateStore = mongoInstagramOAuthStateStore
): Promise<{
  sessionOwnerId: string;
  existingSessionTokenHash: string | null;
  codeVerifier: string;
  redirectUri: string;
}> {
  if (!isValidOpaqueOAuthStateFormat(params.receivedState)) {
    throw new InstagramOAuthError('invalid_state', 'Invalid or missing OAuth state parameter.');
  }
  if (!params.cookieNonce || !isValidOpaqueOAuthStateFormat(params.cookieNonce)) {
    throw new InstagramOAuthError('nonce_mismatch', 'Missing OAuth browser binding cookie.');
  }

  const stateHash = sha256Hex(params.receivedState);
  const consumed = await store.consumeAtomically(stateHash, new Date());
  if (!consumed) {
    throw new InstagramOAuthError(
      'state_replayed_or_expired',
      'OAuth authorization request has expired or was already used.'
    );
  }

  const presentedNonceHash = sha256Hex(params.cookieNonce);
  if (!timingSafeEqualHex(consumed.browserNonceHash, presentedNonceHash)) {
    throw new InstagramOAuthError(
      'nonce_mismatch',
      'OAuth browser verification failed. Please restart the connection.'
    );
  }

  if (consumed.existingSessionTokenHash) {
    if (
      !params.currentSessionTokenHash ||
      !timingSafeEqualHex(consumed.existingSessionTokenHash, params.currentSessionTokenHash)
    ) {
      throw new InstagramOAuthError(
        'session_mismatch',
        'OAuth session binding mismatch. Please restart from your active session.'
      );
    }
  }

  const codeVerifier = decryptSecret(consumed.codeVerifierEncrypted, stateAad(consumed.stateHash));
  return {
    sessionOwnerId: consumed.sessionOwnerId,
    existingSessionTokenHash: consumed.existingSessionTokenHash || null,
    codeVerifier,
    redirectUri: consumed.redirectUri,
  };
}

async function fetchWithTimeout(
  fetchFn: FetchLike,
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<globalThis.Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchFn(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchGrantedMetaPermissions(
  accessToken: string,
  fetchFn: FetchLike
): Promise<string[]> {
  try {
    const resp = await fetchWithTimeout(
      fetchFn,
      META_PERMISSIONS_ENDPOINT,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/json',
        },
      },
      OUTBOUND_TIMEOUT_MS
    );
    if (!resp.ok) return [];
    const json = await resp.json().catch(() => null);
    const parsed = metaPermissionsResponseSchema.safeParse(json);
    if (!parsed.success) return [];
    const granted = (parsed.data.data || [])
      .filter((entry) => entry.status === 'granted')
      .map((entry) => entry.permission);
    return filterAllowedReadOnlyScopes('instagram', granted);
  } catch {
    return [];
  }
}

/**
 * Exchanges a Meta authorization code for an access token.
 * - In Facebook Login for Business / Unified Login (SUAT) mode (or when Meta omits `expires_in`),
 *   skips `fb_exchange_token` and marks the token as non-expiring (`expiresAt: null`, `tokenType: 'suat'`).
 * - In legacy User Access Token mode, upgrades short-lived tokens to long-lived (~60 days).
 * Always verifies granted read-only permissions via `/me/permissions`.
 */
export async function exchangeMetaAuthCode(
  params: {
    code: string;
    codeVerifier: string;
    redirectUri: string;
    appId: string;
    appSecret: string;
    isBusinessConfigFlow?: boolean;
  },
  fetchFn: FetchLike = fetch
): Promise<ValidatedMetaTokens> {
  const body = new URLSearchParams({
    client_id: params.appId,
    client_secret: params.appSecret,
    redirect_uri: params.redirectUri,
    code: params.code,
    code_verifier: params.codeVerifier,
  });

  let shortResp: globalThis.Response;
  try {
    shortResp = await fetchWithTimeout(
      fetchFn,
      META_TOKEN_ENDPOINT,
      {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: body.toString(),
      },
      OUTBOUND_TIMEOUT_MS
    );
  } catch {
    throw new InstagramOAuthError(
      'token_exchange_failed',
      'Unable to reach Meta authorization server. Please try again.'
    );
  }

  const shortData = (await shortResp.json().catch(() => null)) as Record<string, unknown> | null;
  if (!shortResp.ok || !shortData) {
    const rawErr =
      shortData?.error && typeof shortData.error === 'object'
        ? (shortData.error as Record<string, unknown>).code
        : undefined;
    logSecurityEvent('warn', 'oauth_callback_failed', {
      platform: 'instagram',
      stage: 'token_exchange',
      httpStatus: shortResp.status,
      providerError:
        typeof rawErr === 'number' || typeof rawErr === 'string'
          ? String(rawErr).slice(0, 32)
          : 'provider_error',
    });
    throw new InstagramOAuthError(
      'token_exchange_failed',
      'Meta authorization code exchange failed. Please restart the connection.'
    );
  }

  const shortParsed = metaTokenResponseSchema.safeParse(shortData);
  if (!shortParsed.success) {
    throw new InstagramOAuthError(
      'token_exchange_failed',
      'Meta returned an unexpected token response.'
    );
  }

  let finalToken = shortParsed.data.access_token;
  let expiresAt: Date | null;
  let tokenType = shortParsed.data.token_type || 'Bearer';
  const isSystemUserToken =
    Boolean(params.isBusinessConfigFlow) || shortParsed.data.expires_in === undefined;

  if (isSystemUserToken) {
    // Business Integration System User Access Tokens (SUAT) never expire and must not use fb_exchange_token.
    expiresAt = null;
    tokenType = 'suat';
  } else {
    let expiresIn = shortParsed.data.expires_in ?? 3600;
    try {
      const longUrl = new URL(META_TOKEN_ENDPOINT);
      longUrl.searchParams.set('grant_type', 'fb_exchange_token');
      longUrl.searchParams.set('client_id', params.appId);
      longUrl.searchParams.set('client_secret', params.appSecret);
      longUrl.searchParams.set('fb_exchange_token', shortParsed.data.access_token);
      const longResp = await fetchWithTimeout(
        fetchFn,
        longUrl.toString(),
        { method: 'GET', headers: { Accept: 'application/json' } },
        OUTBOUND_TIMEOUT_MS
      );
      if (longResp.ok) {
        const longJson = await longResp.json().catch(() => null);
        const longParsed = metaTokenResponseSchema.safeParse(longJson);
        if (longParsed.success) {
          finalToken = longParsed.data.access_token;
          expiresIn = longParsed.data.expires_in ?? 60 * 86_400;
          tokenType = longParsed.data.token_type || tokenType;
        }
      }
    } catch {
      // Keep validated short-lived token if long-lived upgrade times out.
    }
    expiresAt = new Date(Date.now() + expiresIn * 1000);
  }

  const grantedScopes = await fetchGrantedMetaPermissions(finalToken, fetchFn);
  if (!grantedScopes.includes('instagram_basic')) {
    throw new InstagramOAuthError(
      'missing_required_scope',
      'Required read-only Instagram permission (instagram_basic) was not granted.'
    );
  }

  const insightsPermissionGranted = grantedScopes.includes('instagram_manage_insights');

  return {
    accessToken: finalToken,
    expiresAt,
    grantedScopes,
    insightsPermissionGranted,
    tokenType,
    isSystemUserToken,
  };
}

/**
 * Refreshes a long-lived Meta user token using `fb_exchange_token` when supported.
 */
export async function refreshMetaLongLivedToken(
  params: {
    accessToken: string;
    appId: string;
    appSecret: string;
    existingScopes: string[];
  },
  fetchFn: FetchLike = fetch
): Promise<ValidatedMetaTokens> {
  const url = new URL(META_TOKEN_ENDPOINT);
  url.searchParams.set('grant_type', 'fb_exchange_token');
  url.searchParams.set('client_id', params.appId);
  url.searchParams.set('client_secret', params.appSecret);
  url.searchParams.set('fb_exchange_token', params.accessToken);

  let resp: globalThis.Response;
  try {
    resp = await fetchWithTimeout(
      fetchFn,
      url.toString(),
      { method: 'GET', headers: { Accept: 'application/json' } },
      OUTBOUND_TIMEOUT_MS
    );
  } catch {
    throw new InstagramOAuthError(
      'token_refresh_failed',
      'Unable to refresh Instagram authorization right now.'
    );
  }

  const json = await resp.json().catch(() => null);
  if (!resp.ok) {
    const isRevoked = resp.status === 400 || resp.status === 401;
    throw new InstagramOAuthError(
      isRevoked ? 'token_revoked' : 'token_refresh_failed',
      isRevoked
        ? 'Your Meta authorization has expired or been revoked. Please reconnect Instagram.'
        : 'Unable to refresh Instagram authorization right now.'
    );
  }

  const parsed = metaTokenResponseSchema.safeParse(json);
  if (!parsed.success) {
    throw new InstagramOAuthError(
      'token_refresh_failed',
      'Invalid token refresh response from Meta.'
    );
  }

  const grantedScopes = filterAllowedReadOnlyScopes('instagram', params.existingScopes);
  return {
    accessToken: parsed.data.access_token,
    expiresAt: new Date(Date.now() + (parsed.data.expires_in ?? 60 * 86_400) * 1000),
    grantedScopes,
    insightsPermissionGranted: grantedScopes.includes('instagram_manage_insights'),
    tokenType: parsed.data.token_type || 'Bearer',
    isSystemUserToken: false,
  };
}

/**
 * Revokes granted Meta permissions server-side using Authorization Bearer header.
 */
export async function revokeMetaPermissions(
  accessToken: string,
  fetchFn: FetchLike = fetch
): Promise<boolean> {
  if (!accessToken) return false;
  try {
    const resp = await fetchWithTimeout(
      fetchFn,
      META_PERMISSIONS_ENDPOINT,
      {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/json',
        },
      },
      REVOKE_TIMEOUT_MS
    );
    return resp.ok;
  } catch {
    return false;
  }
}

export interface InstagramTokenStore {
  getOwnedAccountWithToken(params: {
    accountId: string;
    sessionOwnerId: string;
  }): Promise<{
    id: string;
    sessionOwnerId: string;
    externalAccountId: string;
    scopes: string[];
    status: string;
    tokenType?: string | null;
    tokenExpiresAt?: Date | null;
    analyticsPermissionGranted: boolean;
    accessTokenEncrypted?: EncryptedSecretPayload | null;
  } | null>;
  saveRefreshedToken(params: {
    accountId: string;
    sessionOwnerId: string;
    accessTokenEncrypted: EncryptedSecretPayload;
    tokenExpiresAt: Date;
    refreshedAt: Date;
  }): Promise<void>;
  markAccountExpiredAndClearToken(params: {
    accountId: string;
    sessionOwnerId: string;
  }): Promise<void>;
}

export const mongoInstagramTokenStore: InstagramTokenStore = {
  async getOwnedAccountWithToken({ accountId, sessionOwnerId }) {
    const doc = await ConnectedAccountModel.findOne({
      _id: accountId,
      sessionOwnerId,
      platform: 'instagram',
      status: 'active',
    })
      .select(
        '+accessTokenEncrypted sessionOwnerId externalAccountId scopes status tokenType tokenExpiresAt analyticsPermissionGranted'
      )
      .lean();
    if (!doc) return null;
    return {
      id: String(doc._id),
      sessionOwnerId: doc.sessionOwnerId,
      externalAccountId: doc.externalAccountId,
      scopes: doc.scopes || [],
      status: doc.status,
      tokenType: doc.tokenType || null,
      tokenExpiresAt: doc.tokenExpiresAt || null,
      analyticsPermissionGranted: Boolean(doc.analyticsPermissionGranted),
      accessTokenEncrypted: doc.accessTokenEncrypted || null,
    };
  },

  async saveRefreshedToken(params) {
    await ConnectedAccountModel.updateOne(
      { _id: params.accountId, sessionOwnerId: params.sessionOwnerId, platform: 'instagram' },
      {
        $set: {
          accessTokenEncrypted: params.accessTokenEncrypted,
          tokenExpiresAt: params.tokenExpiresAt,
          lastRefreshedAt: params.refreshedAt,
        },
      }
    );
  },

  async markAccountExpiredAndClearToken({ accountId, sessionOwnerId }) {
    await ConnectedAccountModel.updateOne(
      { _id: accountId, sessionOwnerId, platform: 'instagram' },
      {
        $set: { status: 'expired' },
        $unset: { accessTokenEncrypted: 1, refreshTokenEncrypted: 1 },
      }
    );
  },
};

export async function getValidInstagramAccessToken(
  params: {
    accountId: string;
    sessionOwnerId: string;
    appId?: string;
    appSecret?: string;
  },
  deps: { store?: InstagramTokenStore; fetchFn?: FetchLike } = {}
): Promise<{
  accessToken: string;
  externalAccountId: string;
  scopes: string[];
  insightsPermissionGranted: boolean;
}> {
  const store = deps.store ?? mongoInstagramTokenStore;
  const fetchFn = deps.fetchFn ?? fetch;
  const env = getServerEnv();
  const appId = params.appId ?? env.metaAppId;
  const appSecret = params.appSecret ?? env.metaAppSecret;

  const account = await store.getOwnedAccountWithToken({
    accountId: params.accountId,
    sessionOwnerId: params.sessionOwnerId,
  });
  if (
    !account ||
    account.status !== 'active' ||
    account.sessionOwnerId !== params.sessionOwnerId ||
    !account.accessTokenEncrypted
  ) {
    throw new InstagramOAuthError('account_not_found', 'Connected Instagram account not found.');
  }

  const aad = instagramTokenAad(account.sessionOwnerId);
  const currentToken = decryptSecret(account.accessTokenEncrypted, aad);

  if (
    account.tokenType === 'suat' ||
    !account.tokenExpiresAt ||
    !isTokenExpired(account.tokenExpiresAt, 24 * 60 * 60_000)
  ) {
    return {
      accessToken: currentToken,
      externalAccountId: account.externalAccountId,
      scopes: account.scopes,
      insightsPermissionGranted: account.analyticsPermissionGranted,
    };
  }

  if (!appId || !appSecret) {
    throw new InstagramOAuthError(
      'not_configured',
      'Meta OAuth credentials are not configured on this server.'
    );
  }

  try {
    const refreshed = await refreshMetaLongLivedToken(
      {
        accessToken: currentToken,
        appId,
        appSecret,
        existingScopes: account.scopes,
      },
      fetchFn
    );
    await store.saveRefreshedToken({
      accountId: account.id,
      sessionOwnerId: account.sessionOwnerId,
      accessTokenEncrypted: encryptSecret(refreshed.accessToken, aad),
      tokenExpiresAt: refreshed.expiresAt ?? new Date(Date.now() + 60 * 86_400 * 1000),
      refreshedAt: new Date(),
    });
    logSecurityEvent('info', 'oauth_token_refreshed', { platform: 'instagram' });
    return {
      accessToken: refreshed.accessToken,
      externalAccountId: account.externalAccountId,
      scopes: refreshed.grantedScopes,
      insightsPermissionGranted: refreshed.insightsPermissionGranted,
    };
  } catch (err) {
    if (err instanceof InstagramOAuthError && err.code === 'token_revoked') {
      await store.markAccountExpiredAndClearToken({
        accountId: account.id,
        sessionOwnerId: account.sessionOwnerId,
      });
    }
    logSecurityEvent('warn', 'oauth_token_refresh_failed', {
      platform: 'instagram',
      reason: err instanceof InstagramOAuthError ? err.code : 'refresh_error',
    });
    throw err;
  }
}
