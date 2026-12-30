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
  reencryptSecret,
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
 * Server-only Google OAuth 2.0 service for YouTube Analytics.
 *
 * Security invariants:
 * - Official Google OAuth 2.0 authorization code flow + PKCE S256.
 * - Single-use state stored as SHA-256 hash in MongoDB (10 min TTL) with atomic consumption.
 * - Browser-bound nonce hash verified in constant time (blocks Login CSRF / RFC 6749 §10.12).
 * - PKCE code_verifier, access tokens, and refresh tokens encrypted with AES-256-GCM + AAD.
 * - Requests strictly read-only scopes with `include_granted_scopes=false`.
 * - Never returns raw tokens, auth codes, client secrets, or code verifiers to callers/clients.
 */

export const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
export const GOOGLE_REVOKE_ENDPOINT = 'https://oauth2.googleapis.com/revoke';

const OUTBOUND_TIMEOUT_MS = 10_000;
const REVOKE_TIMEOUT_MS = 8_000;

export type FetchLike = typeof fetch;

const googleTokenResponseSchema = z.object({
  access_token: z.string().min(10).max(4096),
  expires_in: z.number().finite().positive().max(86_400 * 30).optional(),
  refresh_token: z.string().min(10).max(4096).optional(),
  scope: z.string().max(2048).optional(),
  token_type: z.string().max(64).optional(),
});

export interface ValidatedGoogleTokens {
  accessToken: string;
  refreshToken?: string;
  expiresAt: Date;
  grantedScopes: string[];
  analyticsPermissionGranted: boolean;
  tokenType: string;
}

export class YouTubeOAuthError extends Error {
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

  constructor(code: YouTubeOAuthError['code'], safeMessage: string) {
    super(safeMessage);
    this.name = 'YouTubeOAuthError';
    this.code = code;
  }
}

function stateAad(stateHash: string): string {
  return `oauth-state:youtube:${stateHash}`;
}

export function accountTokenAad(sessionOwnerId: string): string {
  return `${sessionOwnerId}:youtube`;
}

export function resolveYouTubeRedirectUri(): string {
  const env = getServerEnv();
  const candidate = `${env.appUrl}${OAUTH_CALLBACK_PATHS.youtube}`;
  const check = validateOAuthRedirectUri('youtube', candidate);
  if (!check.valid || !check.uri) {
    throw new YouTubeOAuthError(
      'invalid_redirect_uri',
      'OAuth redirect URI is not properly configured on this server.'
    );
  }
  return check.uri;
}

export function buildGoogleYouTubeAuthUrl(params: {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
}): string {
  const url = new URL(GOOGLE_AUTH_ENDPOINT);
  url.searchParams.set('client_id', params.clientId);
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', ALLOWED_READONLY_SCOPES.youtube.join(' '));
  url.searchParams.set('state', params.state);
  url.searchParams.set('code_challenge', params.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('access_type', 'offline');
  url.searchParams.set('prompt', 'consent');
  // Prevent incremental escalation to previously granted write scopes.
  url.searchParams.set('include_granted_scopes', 'false');
  return url.toString();
}

export interface OAuthStateStore {
  create(doc: {
    stateHash: string;
    platform: 'youtube';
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

export const mongoOAuthStateStore: OAuthStateStore = {
  async create(doc) {
    await OAuthStateModel.create(doc);
  },
  async consumeAtomically(stateHash, now) {
    const consumed = await OAuthStateModel.findOneAndUpdate(
      {
        stateHash,
        platform: 'youtube',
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

export async function createYouTubeAuthorizationRequest(
  params: {
    clientId: string;
    redirectUri: string;
    sessionOwnerId: string;
    existingSessionTokenHash?: string;
  },
  store: OAuthStateStore = mongoOAuthStateStore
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
    platform: 'youtube',
    sessionOwnerId: params.sessionOwnerId,
    existingSessionTokenHash: params.existingSessionTokenHash,
    browserNonceHash,
    codeVerifierEncrypted,
    redirectUri: params.redirectUri,
    expiresAt,
  });

  const authorizationUrl = buildGoogleYouTubeAuthUrl({
    clientId: params.clientId,
    redirectUri: params.redirectUri,
    state,
    codeChallenge: pkce.codeChallenge,
  });

  return {
    authorizationUrl,
    browserNonce,
    redirectUri: params.redirectUri,
    expiresAt,
  };
}

export async function consumeYouTubeOAuthState(
  params: {
    receivedState: unknown;
    cookieNonce: string | null;
    currentSessionTokenHash?: string | null;
  },
  store: OAuthStateStore = mongoOAuthStateStore
): Promise<{
  sessionOwnerId: string;
  existingSessionTokenHash: string | null;
  codeVerifier: string;
  redirectUri: string;
}> {
  if (!isValidOpaqueOAuthStateFormat(params.receivedState)) {
    throw new YouTubeOAuthError('invalid_state', 'Invalid or missing OAuth state parameter.');
  }
  if (!params.cookieNonce || !isValidOpaqueOAuthStateFormat(params.cookieNonce)) {
    throw new YouTubeOAuthError('nonce_mismatch', 'Missing OAuth browser binding cookie.');
  }

  const stateHash = sha256Hex(params.receivedState);
  const consumed = await store.consumeAtomically(stateHash, new Date());
  if (!consumed) {
    throw new YouTubeOAuthError(
      'state_replayed_or_expired',
      'OAuth authorization request has expired or was already used.'
    );
  }

  const presentedNonceHash = sha256Hex(params.cookieNonce);
  if (!timingSafeEqualHex(consumed.browserNonceHash, presentedNonceHash)) {
    throw new YouTubeOAuthError(
      'nonce_mismatch',
      'OAuth browser verification failed. Please restart the connection.'
    );
  }

  if (consumed.existingSessionTokenHash) {
    if (
      !params.currentSessionTokenHash ||
      !timingSafeEqualHex(consumed.existingSessionTokenHash, params.currentSessionTokenHash)
    ) {
      throw new YouTubeOAuthError(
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

function parseValidatedGoogleTokenPayload(
  raw: unknown,
  fallbackScopes: string[] = []
): ValidatedGoogleTokens {
  const parsed = googleTokenResponseSchema.safeParse(raw);
  if (!parsed.success) {
    throw new YouTubeOAuthError(
      'token_exchange_failed',
      'Authorization server returned an unexpected token response.'
    );
  }

  const rawScopes = parsed.data.scope
    ? parsed.data.scope
        .split(/\s+/)
        .map((s) => s.trim())
        .filter(Boolean)
    : fallbackScopes;

  // Keep strictly allowlisted read-only scopes — never persist write/management scopes.
  const grantedScopes = filterAllowedReadOnlyScopes('youtube', rawScopes);
  const hasChannelScope = grantedScopes.includes(ALLOWED_READONLY_SCOPES.youtube[0]);
  if (!hasChannelScope && rawScopes.length > 0) {
    throw new YouTubeOAuthError(
      'missing_required_scope',
      'Required read-only YouTube channel permission was not granted.'
    );
  }

  const effectiveScopes = hasChannelScope ? grantedScopes : ALLOWED_READONLY_SCOPES.youtube.slice(0, 1);
  const analyticsPermissionGranted = effectiveScopes.includes(ALLOWED_READONLY_SCOPES.youtube[1]);
  const expiresInSeconds = parsed.data.expires_in ?? 3600;

  return {
    accessToken: parsed.data.access_token,
    refreshToken: parsed.data.refresh_token,
    expiresAt: new Date(Date.now() + expiresInSeconds * 1000),
    grantedScopes: effectiveScopes,
    analyticsPermissionGranted,
    tokenType: parsed.data.token_type || 'Bearer',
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

export async function exchangeGoogleAuthCode(
  params: {
    code: string;
    codeVerifier: string;
    redirectUri: string;
    clientId: string;
    clientSecret: string;
  },
  fetchFn: FetchLike = fetch
): Promise<ValidatedGoogleTokens> {
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: params.clientId,
    client_secret: params.clientSecret,
    code: params.code,
    redirect_uri: params.redirectUri,
    code_verifier: params.codeVerifier,
  });

  let resp: globalThis.Response;
  try {
    resp = await fetchWithTimeout(
      fetchFn,
      GOOGLE_TOKEN_ENDPOINT,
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
    throw new YouTubeOAuthError(
      'token_exchange_failed',
      'Unable to reach Google authorization server. Please try again.'
    );
  }

  let data: Record<string, unknown>;
  try {
    data = (await resp.json()) as Record<string, unknown>;
  } catch {
    throw new YouTubeOAuthError(
      'token_exchange_failed',
      'Invalid response received from Google authorization server.'
    );
  }

  if (!resp.ok) {
    const errCode = typeof data.error === 'string' ? data.error : `http_${resp.status}`;
    logSecurityEvent('warn', 'oauth_callback_failed', {
      platform: 'youtube',
      stage: 'token_exchange',
      providerError: /^[a-z0-9_]{1,48}$/i.test(errCode) ? errCode : 'provider_error',
      httpStatus: resp.status,
    });
    throw new YouTubeOAuthError(
      'token_exchange_failed',
      'Authorization code exchange failed. Please restart the connection.'
    );
  }

  return parseValidatedGoogleTokenPayload(data);
}

export async function refreshGoogleAccessToken(
  params: {
    refreshToken: string;
    clientId: string;
    clientSecret: string;
    existingScopes: string[];
  },
  fetchFn: FetchLike = fetch
): Promise<ValidatedGoogleTokens> {
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    client_id: params.clientId,
    client_secret: params.clientSecret,
    refresh_token: params.refreshToken,
  });

  let resp: globalThis.Response;
  try {
    resp = await fetchWithTimeout(
      fetchFn,
      GOOGLE_TOKEN_ENDPOINT,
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
    throw new YouTubeOAuthError(
      'token_refresh_failed',
      'Unable to refresh YouTube authorization right now.'
    );
  }

  let data: Record<string, unknown>;
  try {
    data = (await resp.json()) as Record<string, unknown>;
  } catch {
    throw new YouTubeOAuthError(
      'token_refresh_failed',
      'Invalid token refresh response received from Google.'
    );
  }

  if (!resp.ok) {
    const providerError = typeof data.error === 'string' ? data.error : `http_${resp.status}`;
    const isRevoked =
      providerError === 'invalid_grant' || resp.status === 400 || resp.status === 401;
    throw new YouTubeOAuthError(
      isRevoked ? 'token_revoked' : 'token_refresh_failed',
      isRevoked
        ? 'Your Google authorization is no longer valid. Please reconnect your YouTube channel.'
        : 'Unable to refresh YouTube authorization right now.'
    );
  }

  return parseValidatedGoogleTokenPayload(data, params.existingScopes);
}

/**
 * Revokes an OAuth token with Google using POST form encoding (never query params or logs).
 * Returns true when Google confirms revocation (HTTP 200).
 */
export async function revokeGoogleToken(
  token: string,
  fetchFn: FetchLike = fetch
): Promise<boolean> {
  if (!token) return false;
  try {
    const body = new URLSearchParams({ token });
    const resp = await fetchWithTimeout(
      fetchFn,
      GOOGLE_REVOKE_ENDPOINT,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      },
      REVOKE_TIMEOUT_MS
    );
    return resp.ok;
  } catch {
    return false;
  }
}

export interface TokenRefreshStore {
  getOwnedAccountWithTokens(params: {
    accountId: string;
    sessionOwnerId: string;
  }): Promise<{
    id: string;
    sessionOwnerId: string;
    scopes: string[];
    status: string;
    tokenExpiresAt?: Date | null;
    analyticsPermissionGranted: boolean;
    accessTokenEncrypted?: EncryptedSecretPayload | null;
    refreshTokenEncrypted?: EncryptedSecretPayload | null;
  } | null>;
  saveRefreshedTokens(params: {
    accountId: string;
    sessionOwnerId: string;
    accessTokenEncrypted: EncryptedSecretPayload;
    refreshTokenEncrypted?: EncryptedSecretPayload;
    tokenExpiresAt: Date;
    scopes: string[];
    analyticsPermissionGranted: boolean;
    refreshedAt: Date;
  }): Promise<void>;
  markAccountExpiredAndClearTokens(params: {
    accountId: string;
    sessionOwnerId: string;
  }): Promise<void>;
}

export const mongoTokenRefreshStore: TokenRefreshStore = {
  async getOwnedAccountWithTokens({ accountId, sessionOwnerId }) {
    const doc = await ConnectedAccountModel.findOne({
      _id: accountId,
      sessionOwnerId,
      platform: 'youtube',
      status: 'active',
    })
      .select(
        '+accessTokenEncrypted +refreshTokenEncrypted sessionOwnerId scopes status tokenExpiresAt analyticsPermissionGranted'
      )
      .lean();
    if (!doc) return null;
    return {
      id: String(doc._id),
      sessionOwnerId: doc.sessionOwnerId,
      scopes: doc.scopes || [],
      status: doc.status,
      tokenExpiresAt: doc.tokenExpiresAt || null,
      analyticsPermissionGranted: Boolean(doc.analyticsPermissionGranted),
      accessTokenEncrypted: doc.accessTokenEncrypted || null,
      refreshTokenEncrypted: doc.refreshTokenEncrypted || null,
    };
  },

  async saveRefreshedTokens(params) {
    const setFields: Record<string, unknown> = {
      accessTokenEncrypted: params.accessTokenEncrypted,
      tokenExpiresAt: params.tokenExpiresAt,
      scopes: params.scopes,
      analyticsPermissionGranted: params.analyticsPermissionGranted,
      lastRefreshedAt: params.refreshedAt,
    };
    if (params.refreshTokenEncrypted) {
      setFields.refreshTokenEncrypted = params.refreshTokenEncrypted;
    }
    await ConnectedAccountModel.updateOne(
      { _id: params.accountId, sessionOwnerId: params.sessionOwnerId, platform: 'youtube' },
      { $set: setFields }
    );
  },

  async markAccountExpiredAndClearTokens({ accountId, sessionOwnerId }) {
    await ConnectedAccountModel.updateOne(
      { _id: accountId, sessionOwnerId, platform: 'youtube' },
      {
        $set: { status: 'expired' },
        $unset: { accessTokenEncrypted: 1, refreshTokenEncrypted: 1 },
      }
    );
  },
};

/**
 * Returns a valid decrypted YouTube access token STRICTLY in server memory.
 * - Verifies explicit owner binding before decrypting.
 * - Automatically refreshes expired access tokens via encrypted refresh_token.
 * - Marks account expired and clears encrypted tokens if refresh fails with invalid_grant/revoked.
 */
export async function getValidYouTubeAccessToken(
  params: {
    accountId: string;
    sessionOwnerId: string;
    clientId?: string;
    clientSecret?: string;
  },
  deps: { store?: TokenRefreshStore; fetchFn?: FetchLike } = {}
): Promise<{
  accessToken: string;
  scopes: string[];
  analyticsPermissionGranted: boolean;
}> {
  const store = deps.store ?? mongoTokenRefreshStore;
  const fetchFn = deps.fetchFn ?? fetch;
  const env = getServerEnv();
  const clientId = params.clientId ?? env.youtubeClientId;
  const clientSecret = params.clientSecret ?? env.youtubeClientSecret;

  const account = await store.getOwnedAccountWithTokens({
    accountId: params.accountId,
    sessionOwnerId: params.sessionOwnerId,
  });
  if (!account || account.status !== 'active' || account.sessionOwnerId !== params.sessionOwnerId) {
    throw new YouTubeOAuthError('account_not_found', 'Connected YouTube account not found.');
  }

  const aad = accountTokenAad(account.sessionOwnerId);

  if (account.accessTokenEncrypted && !isTokenExpired(account.tokenExpiresAt)) {
    const accessToken = decryptSecret(account.accessTokenEncrypted, aad);
    return {
      accessToken,
      scopes: account.scopes,
      analyticsPermissionGranted: account.analyticsPermissionGranted,
    };
  }

  if (!account.refreshTokenEncrypted) {
    await store.markAccountExpiredAndClearTokens({
      accountId: account.id,
      sessionOwnerId: account.sessionOwnerId,
    });
    logSecurityEvent('warn', 'oauth_token_refresh_failed', {
      platform: 'youtube',
      reason: 'missing_refresh_token',
    });
    throw new YouTubeOAuthError(
      'token_revoked',
      'Your YouTube authorization expired. Please reconnect your channel.'
    );
  }

  if (!clientId || !clientSecret) {
    throw new YouTubeOAuthError(
      'not_configured',
      'Google OAuth credentials are not configured on this server.'
    );
  }

  const refreshToken = decryptSecret(account.refreshTokenEncrypted, aad);
  try {
    const refreshed = await refreshGoogleAccessToken(
      {
        refreshToken,
        clientId,
        clientSecret,
        existingScopes: account.scopes,
      },
      fetchFn
    );

    const newAccessEnc = encryptSecret(refreshed.accessToken, aad);
    let nextRefreshEnc: EncryptedSecretPayload | undefined;
    if (refreshed.refreshToken) {
      nextRefreshEnc = encryptSecret(refreshed.refreshToken, aad);
    } else {
      const reenc = reencryptSecret(account.refreshTokenEncrypted, aad);
      nextRefreshEnc = reenc.rotated ? reenc.payload : undefined;
    }

    await store.saveRefreshedTokens({
      accountId: account.id,
      sessionOwnerId: account.sessionOwnerId,
      accessTokenEncrypted: newAccessEnc,
      refreshTokenEncrypted: nextRefreshEnc,
      tokenExpiresAt: refreshed.expiresAt,
      scopes: refreshed.grantedScopes,
      analyticsPermissionGranted: refreshed.analyticsPermissionGranted,
      refreshedAt: new Date(),
    });

    logSecurityEvent('info', 'oauth_token_refreshed', { platform: 'youtube' });

    return {
      accessToken: refreshed.accessToken,
      scopes: refreshed.grantedScopes,
      analyticsPermissionGranted: refreshed.analyticsPermissionGranted,
    };
  } catch (err) {
    if (err instanceof YouTubeOAuthError && err.code === 'token_revoked') {
      await store.markAccountExpiredAndClearTokens({
        accountId: account.id,
        sessionOwnerId: account.sessionOwnerId,
      });
    }
    logSecurityEvent('warn', 'oauth_token_refresh_failed', {
      platform: 'youtube',
      reason: err instanceof YouTubeOAuthError ? err.code : 'refresh_error',
    });
    throw err;
  }
}
