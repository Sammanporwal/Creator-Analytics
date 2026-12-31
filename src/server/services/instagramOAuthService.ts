import mongoose from 'mongoose';
import { z } from 'zod';
import {
  DEFAULT_INSTAGRAM_API_VERSION,
  INSTAGRAM_API_VERSION_RE,
  META_LOGIN_CONFIG_ID_RE,
  getServerEnv,
} from '../config/env.js';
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
  isValidOpaqueOAuthStateFormat,
  validateOAuthRedirectUri,
} from '../security/oauth.js';

/**
 * Server-only OAuth 2.0 service for Meta's official Instagram API with Unified Login
 * (built on Facebook Login for Business using `config_id`).
 *
 * Security invariants:
 * - Uses official Meta hosts (`www.facebook.com`, `graph.facebook.com`) and versioned Graph API (default `v27.0`).
 * - Sends `config_id` with NO raw `scope` parameter and NO undocumented PKCE parameters.
 * - Single-use SHA-256 hashed state + browser-bound HttpOnly nonce cookie + session-hash binding.
 * - Classifies token type conditionally from Meta's actual token response and `/debug_token`:
 *   - `'meta_unified_suat'` ONLY when Meta explicitly confirms `type: 'SYSTEM_USER'` via `/debug_token`
 *     (persisting `expires_at` when present, or `null` only when Meta explicitly returns `expires_at: 0`).
 *   - `'meta_unified_user'` (with required positive expiry) ONLY when Meta confirms `type: 'USER'`.
 *   - Fails closed if `/debug_token` fails, times out, returns `is_valid !== true`, or reports an unknown type/expiry.
 * - Rejects legacy `'suat'`, `'ig_long_lived'`, `'Bearer'`, and unknown tokenType records with `reauth_required`.
 * - Encrypts access tokens with AES-256-GCM + AAD (`${sessionOwnerId}:instagram`).
 * - Never logs or exposes access tokens, authorization codes, app secrets, or raw target IDs.
 */

export const META_DIALOG_HOST = 'https://www.facebook.com';
export const META_GRAPH_HOST = 'https://graph.facebook.com';
export const META_UNIFIED_SUAT_TOKEN_TYPE = 'meta_unified_suat';
export const META_UNIFIED_USER_TOKEN_TYPE = 'meta_unified_user';

export function isValidUnifiedInstagramTokenType(
  tokenType?: string | null
): tokenType is typeof META_UNIFIED_SUAT_TOKEN_TYPE | typeof META_UNIFIED_USER_TOKEN_TYPE {
  return tokenType === META_UNIFIED_SUAT_TOKEN_TYPE || tokenType === META_UNIFIED_USER_TOKEN_TYPE;
}

export function evaluateInstagramConnectionRecord(
  record: {
    status?: string | null;
    tokenType?: string | null;
    tokenExpiresAt?: Date | string | null;
  },
  nowMs = Date.now()
): { valid: boolean; reason: 'ok' | 'inactive' | 'reauth_required' | 'token_expired' } {
  if (record.status !== 'active') {
    return { valid: false, reason: 'inactive' };
  }
  if (!isValidUnifiedInstagramTokenType(record.tokenType)) {
    return { valid: false, reason: 'reauth_required' };
  }
  const expiresMs =
    record.tokenExpiresAt instanceof Date
      ? record.tokenExpiresAt.getTime()
      : typeof record.tokenExpiresAt === 'string'
        ? Date.parse(record.tokenExpiresAt)
        : null;
  if (record.tokenType === META_UNIFIED_USER_TOKEN_TYPE && (expiresMs === null || !Number.isFinite(expiresMs))) {
    return { valid: false, reason: 'reauth_required' };
  }
  if (expiresMs !== null && (!Number.isFinite(expiresMs) || expiresMs <= nowMs + 60_000)) {
    return { valid: false, reason: 'token_expired' };
  }
  return { valid: true, reason: 'ok' };
}

const OUTBOUND_TIMEOUT_MS = 10_000;

export type FetchLike = typeof fetch;

export function resolveInstagramApiVersion(override?: string): string {
  const candidate = (override ?? getServerEnv().instagramApiVersion ?? DEFAULT_INSTAGRAM_API_VERSION).trim();
  return INSTAGRAM_API_VERSION_RE.test(candidate) ? candidate : DEFAULT_INSTAGRAM_API_VERSION;
}

export function getMetaUnifiedAuthEndpoint(apiVersion?: string): string {
  return `${META_DIALOG_HOST}/${resolveInstagramApiVersion(apiVersion)}/dialog/oauth`;
}

export function getMetaTokenExchangeEndpoint(apiVersion?: string): string {
  return `${META_GRAPH_HOST}/${resolveInstagramApiVersion(apiVersion)}/oauth/access_token`;
}

export function getMetaDebugTokenEndpoint(apiVersion?: string): string {
  return `${META_GRAPH_HOST}/${resolveInstagramApiVersion(apiVersion)}/debug_token`;
}

export interface SafeMetaTokenDiagnostics {
  inspected: boolean;
  isValid: boolean | null;
  tokenTypeCategory: 'system_user' | 'user' | 'unknown';
  expiresAt: Date | null;
  expiresAtReported: boolean;
  scopesReported: boolean;
  grantedScopes: string[];
  assignedInstagramTargetCount: number | null;
  errorCode: string | null;
}

export interface ValidatedInstagramTokens {
  accessToken: string;
  tokenType: typeof META_UNIFIED_SUAT_TOKEN_TYPE | typeof META_UNIFIED_USER_TOKEN_TYPE;
  isSystemUserToken: boolean;
  expiresAt: Date | null;
  grantedScopes: string[];
  permissionsReported: boolean;
  insightsPermissionGranted: boolean;
  diagnostics: SafeMetaTokenDiagnostics;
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
    | 'token_revoked'
    | 'reauth_required'
    | 'missing_required_scope'
    | 'unsupported_account_type'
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

/**
 * Strips any trailing `#_` fragment Meta appends to OAuth authorization codes.
 */
export function normalizeInstagramAuthCode(rawCode: string): string {
  return rawCode.trim().replace(/#_$/, '').trim();
}

export function resolveInstagramRedirectUri(): string {
  const env = getServerEnv();
  const candidate = env.metaRedirectUri || `${env.appUrl}${OAUTH_CALLBACK_PATHS.instagram}`;
  const check = validateOAuthRedirectUri('instagram', candidate);
  if (!check.valid || !check.uri) {
    throw new InstagramOAuthError(
      'invalid_redirect_uri',
      'Meta Unified Login redirect URI is not properly configured on this server.'
    );
  }
  return check.uri;
}

/**
 * Builds the official Facebook Login for Business (Unified Login) authorization URL.
 * Sends `config_id` and omits raw `scope` and undocumented PKCE parameters.
 */
export function buildMetaUnifiedLoginAuthUrl(params: {
  appId: string;
  configId: string;
  redirectUri: string;
  state: string;
  apiVersion?: string;
}): string {
  if (!META_LOGIN_CONFIG_ID_RE.test(params.configId)) {
    throw new InstagramOAuthError(
      'not_configured',
      'META_LOGIN_CONFIG_ID must be a numeric configuration ID from Meta App Dashboard.'
    );
  }
  const url = new URL(getMetaUnifiedAuthEndpoint(params.apiVersion));
  url.searchParams.set('client_id', params.appId);
  url.searchParams.set('config_id', params.configId);
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('override_default_response_type', 'true');
  url.searchParams.set('display', 'popup');
  url.searchParams.set('prompt', 'login');
  url.searchParams.set('state', params.state);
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
      existingSessionTokenHash: consumed.existingSessionTokenHash ?? null,
      browserNonceHash: consumed.browserNonceHash,
      codeVerifierEncrypted: consumed.codeVerifierEncrypted,
      redirectUri: consumed.redirectUri,
    };
  },
};

export async function createInstagramAuthorizationRequest(
  params: {
    appId: string;
    configId: string;
    redirectUri: string;
    sessionOwnerId: string;
    existingSessionTokenHash?: string;
    apiVersion?: string;
  },
  store: InstagramOAuthStateStore = mongoInstagramOAuthStateStore
): Promise<{
  authorizationUrl: string;
  redirectUri: string;
  browserNonce: string;
  expiresAt: Date;
}> {
  const redirectCheck = validateOAuthRedirectUri('instagram', params.redirectUri);
  if (!redirectCheck.valid || !redirectCheck.uri) {
    throw new InstagramOAuthError(
      'invalid_redirect_uri',
      'Meta Unified Login redirect URI failed origin validation.'
    );
  }

  const state = generateOpaqueOAuthValue();
  const browserNonce = generateOpaqueOAuthValue();
  const bindingSecret = generateOpaqueOAuthValue();
  const stateHash = sha256Hex(state);
  const browserNonceHash = sha256Hex(browserNonce);
  const expiresAt = new Date(Date.now() + OAUTH_STATE_TTL_MS);

  const authorizationUrl = buildMetaUnifiedLoginAuthUrl({
    appId: params.appId,
    configId: params.configId,
    redirectUri: redirectCheck.uri,
    state,
    apiVersion: params.apiVersion,
  });

  // Reuse existing required schema field with an encrypted random binding secret (no schema migration required).
  const codeVerifierEncrypted = encryptSecret(bindingSecret, stateAad(stateHash));

  await store.create({
    stateHash,
    platform: 'instagram',
    sessionOwnerId: params.sessionOwnerId,
    existingSessionTokenHash: params.existingSessionTokenHash,
    browserNonceHash,
    codeVerifierEncrypted,
    redirectUri: redirectCheck.uri,
    expiresAt,
  });

  return {
    authorizationUrl,
    redirectUri: redirectCheck.uri,
    browserNonce,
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
        'Your active session changed during authorization. Please restart from the dashboard.'
      );
    }
  }

  try {
    decryptSecret(consumed.codeVerifierEncrypted, stateAad(stateHash));
  } catch {
    throw new InstagramOAuthError('invalid_state', 'Stored OAuth state integrity check failed.');
  }

  return {
    sessionOwnerId: consumed.sessionOwnerId,
    existingSessionTokenHash: consumed.existingSessionTokenHash ?? null,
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

const tokenExchangeSchema = z.object({
  access_token: z.string().min(10).max(4096),
  token_type: z.string().max(64).optional(),
  expires_in: z.number().finite().positive().max(86_400 * 365).optional(),
});

const debugTokenResponseSchema = z.object({
  data: z
    .object({
      is_valid: z.boolean().optional(),
      type: z.string().optional(),
      expires_at: z.number().finite().nonnegative().optional(),
      scopes: z.array(z.string()).optional(),
      granular_scopes: z
        .array(
          z.object({
            scope: z.string(),
            target_ids: z.array(z.string()).optional(),
          })
        )
        .optional(),
    })
    .optional(),
});

const permissionsResponseSchema = z.object({
  data: z
    .array(
      z.object({
        permission: z.string(),
        status: z.string(),
      })
    )
    .optional(),
});

/**
 * Safely inspects a Meta token via `GET /debug_token` using server-side app credentials.
 * Returns ONLY non-secret booleans, enum category, allowlisted scopes, and numeric counts.
 * Never logs or returns tokens, app secrets, user IDs, or target asset IDs.
 */
export async function inspectMetaTokenDiagnostics(
  params: {
    accessToken: string;
    appId: string;
    appSecret: string;
    apiVersion?: string;
  },
  fetchFn: FetchLike = fetch
): Promise<SafeMetaTokenDiagnostics> {
  if (!params.appId || !params.appSecret) {
    return {
      inspected: false,
      isValid: null,
      tokenTypeCategory: 'unknown',
      expiresAt: null,
      expiresAtReported: false,
      scopesReported: false,
      grantedScopes: [],
      assignedInstagramTargetCount: null,
      errorCode: 'missing_app_credentials',
    };
  }

  try {
    const url = new URL(getMetaDebugTokenEndpoint(params.apiVersion));
    url.searchParams.set('input_token', params.accessToken);
    url.searchParams.set('access_token', `${params.appId}|${params.appSecret}`);
    const resp = await fetchWithTimeout(
      fetchFn,
      url.toString(),
      { method: 'GET', headers: { Accept: 'application/json' } },
      OUTBOUND_TIMEOUT_MS
    );
    const body = (await resp.json().catch(() => null)) as unknown;
    if (!resp.ok) {
      return {
        inspected: true,
        isValid: null,
        tokenTypeCategory: 'unknown',
        expiresAt: null,
        expiresAtReported: false,
        scopesReported: false,
        grantedScopes: [],
        assignedInstagramTargetCount: null,
        errorCode: `http_${resp.status}`,
      };
    }

    const parsed = debugTokenResponseSchema.safeParse(body);
    if (!parsed.success || !parsed.data.data) {
      return {
        inspected: true,
        isValid: null,
        tokenTypeCategory: 'unknown',
        expiresAt: null,
        expiresAtReported: false,
        scopesReported: false,
        grantedScopes: [],
        assignedInstagramTargetCount: null,
        errorCode: 'invalid_debug_response',
      };
    }

    const info = parsed.data.data;
    const rawType = (info.type || '').toUpperCase();
    const tokenTypeCategory: SafeMetaTokenDiagnostics['tokenTypeCategory'] =
      rawType === 'SYSTEM_USER' ? 'system_user' : rawType === 'USER' ? 'user' : 'unknown';

    const expiresAtReported = typeof info.expires_at === 'number';
    const expiresAt =
      expiresAtReported && info.expires_at! > 0
        ? new Date(info.expires_at! * 1000)
        : null;

    const scopesReported = Array.isArray(info.scopes);
    const grantedScopes = filterAllowedReadOnlyScopes('instagram', info.scopes || []);

    const igGranular = (info.granular_scopes || []).filter(
      (g) => g.scope === 'instagram_basic' || g.scope === 'instagram_manage_insights'
    );
    const targetIdSet = new Set<string>();
    for (const entry of igGranular) {
      for (const id of entry.target_ids || []) {
        if (id) targetIdSet.add(id);
      }
    }

    return {
      inspected: true,
      isValid: typeof info.is_valid === 'boolean' ? info.is_valid : null,
      tokenTypeCategory,
      expiresAt,
      expiresAtReported,
      scopesReported,
      grantedScopes,
      assignedInstagramTargetCount:
        Array.isArray(info.granular_scopes) ? targetIdSet.size : null,
      errorCode: null,
    };
  } catch {
    return {
      inspected: true,
      isValid: null,
      tokenTypeCategory: 'unknown',
      expiresAt: null,
      expiresAtReported: false,
      scopesReported: false,
      grantedScopes: [],
      assignedInstagramTargetCount: null,
      errorCode: 'network_error',
    };
  }
}

/**
 * Exchanges an authorization code from Meta Unified Login (Facebook Login for Business)
 * via `GET https://graph.facebook.com/{version}/oauth/access_token`.
 *
 * Determines SUAT vs expiring token conditionally from the ACTUAL token response and `/debug_token`.
 */
export async function exchangeMetaUnifiedAuthCode(
  params: {
    code: string;
    redirectUri: string;
    appId: string;
    appSecret: string;
    apiVersion?: string;
  },
  fetchFn: FetchLike = fetch
): Promise<ValidatedInstagramTokens> {
  const cleanCode = normalizeInstagramAuthCode(params.code);
  if (!cleanCode) {
    throw new InstagramOAuthError(
      'token_exchange_failed',
      'Missing or invalid Meta authorization code.'
    );
  }

  const version = resolveInstagramApiVersion(params.apiVersion);
  const exchangeUrl = new URL(getMetaTokenExchangeEndpoint(version));
  exchangeUrl.searchParams.set('client_id', params.appId);
  exchangeUrl.searchParams.set('client_secret', params.appSecret);
  exchangeUrl.searchParams.set('redirect_uri', params.redirectUri);
  exchangeUrl.searchParams.set('code', cleanCode);

  let resp: globalThis.Response;
  try {
    resp = await fetchWithTimeout(
      fetchFn,
      exchangeUrl.toString(),
      { method: 'GET', headers: { Accept: 'application/json' } },
      OUTBOUND_TIMEOUT_MS
    );
  } catch {
    throw new InstagramOAuthError(
      'token_exchange_failed',
      'Unable to reach Meta authorization server. Please try again.'
    );
  }

  const rawBody = (await resp.json().catch(() => null)) as unknown;
  const parsed = tokenExchangeSchema.safeParse(rawBody);
  if (!resp.ok || !parsed.success) {
    const errCode =
      rawBody && typeof rawBody === 'object' && 'error' in rawBody
        ? String((rawBody as { error?: { code?: unknown } }).error?.code ?? 'unknown')
        : `http_${resp.status}`;
    logSecurityEvent('warn', 'oauth_callback_failed', {
      platform: 'instagram',
      stage: 'token_exchange',
      httpStatus: resp.status,
      providerErrorCode: errCode,
    });
    throw new InstagramOAuthError(
      'token_exchange_failed',
      'Meta rejected the authorization code exchange. Verify META_APP_ID, META_APP_SECRET, META_LOGIN_CONFIG_ID, and the registered redirect URI.'
    );
  }

  const accessToken = parsed.data.access_token;
  const responseExpiresIn = parsed.data.expires_in;

  // Inspect actual token type/expiration/scopes safely using /debug_token.
  const diagnostics = await inspectMetaTokenDiagnostics(
    {
      accessToken,
      appId: params.appId,
      appSecret: params.appSecret,
      apiVersion: version,
    },
    fetchFn
  );

  // Fail closed when /debug_token cannot reliably establish token validity and type.
  if (!diagnostics.inspected || diagnostics.errorCode !== null) {
    logSecurityEvent('warn', 'oauth_callback_failed', {
      platform: 'instagram',
      stage: 'token_inspection',
      reason: diagnostics.errorCode || 'debug_token_unavailable',
    });
    throw new InstagramOAuthError(
      'token_exchange_failed',
      'Unable to verify Meta token validity and expiration metadata. Please try again.'
    );
  }

  if (diagnostics.isValid === false) {
    logSecurityEvent('warn', 'oauth_callback_failed', {
      platform: 'instagram',
      stage: 'token_inspection',
      reason: 'token_invalid',
    });
    throw new InstagramOAuthError(
      'token_revoked',
      'Meta reported that the issued authorization token is invalid or revoked.'
    );
  }

  if (diagnostics.isValid !== true) {
    throw new InstagramOAuthError(
      'token_exchange_failed',
      'Meta did not confirm token validity. Please try again.'
    );
  }

  // Strictly determine tokenType and expiration from Meta's confirmed response — never assume non-expiring SUAT.
  const nowMs = Date.now();
  const responseExpiryDate =
    typeof responseExpiresIn === 'number' && responseExpiresIn > 0
      ? new Date(nowMs + responseExpiresIn * 1000)
      : null;

  let tokenType: ValidatedInstagramTokens['tokenType'];
  let expiresAt: Date | null;
  if (diagnostics.tokenTypeCategory === 'system_user') {
    tokenType = META_UNIFIED_SUAT_TOKEN_TYPE;
    if (diagnostics.expiresAt) {
      expiresAt = diagnostics.expiresAt;
    } else if (responseExpiryDate) {
      expiresAt = responseExpiryDate;
    } else if (diagnostics.expiresAtReported) {
      // Meta explicitly reported expires_at: 0 (non-expiring System User token).
      expiresAt = null;
    } else {
      throw new InstagramOAuthError(
        'token_exchange_failed',
        'Meta did not confirm expiration metadata for the issued System User token.'
      );
    }
  } else if (diagnostics.tokenTypeCategory === 'user') {
    tokenType = META_UNIFIED_USER_TOKEN_TYPE;
    expiresAt = diagnostics.expiresAt ?? responseExpiryDate;
    if (!expiresAt) {
      throw new InstagramOAuthError(
        'token_exchange_failed',
        'Meta did not provide an expiration timestamp for the issued user token.'
      );
    }
  } else {
    throw new InstagramOAuthError(
      'token_exchange_failed',
      'Meta returned an unrecognized token type for Unified Login.'
    );
  }

  if (expiresAt && expiresAt.getTime() <= nowMs + 60_000) {
    throw new InstagramOAuthError(
      'token_revoked',
      'The authorization token issued by Meta is already expired or expiring immediately.'
    );
  }

  // Verify granted permissions via /me/permissions, falling back to /debug_token when scopes are reported.
  let rawGranted: string[] = [];
  let permissionsReported = false;
  try {
    const permUrl = new URL(`${META_GRAPH_HOST}/${version}/me/permissions`);
    const permResp = await fetchWithTimeout(
      fetchFn,
      permUrl.toString(),
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/json',
        },
      },
      OUTBOUND_TIMEOUT_MS
    );
    if (permResp.ok) {
      const permJson = (await permResp.json().catch(() => null)) as unknown;
      const permParsed = permissionsResponseSchema.safeParse(permJson);
      if (permParsed.success && Array.isArray(permParsed.data.data)) {
        permissionsReported = true;
        rawGranted = permParsed.data.data
          .filter((p) => p.status.toLowerCase() === 'granted')
          .map((p) => p.permission);
      }
    }
  } catch {
    // Fall back to /debug_token scopes below if explicitly reported.
  }

  if (!permissionsReported && diagnostics.scopesReported) {
    permissionsReported = true;
    rawGranted = diagnostics.grantedScopes;
  }

  if (!permissionsReported) {
    throw new InstagramOAuthError(
      'missing_required_scope',
      'Unable to verify required Instagram read-only permissions (instagram_basic) with Meta. Please try again.'
    );
  }

  const grantedScopes = filterAllowedReadOnlyScopes('instagram', rawGranted);

  if (!grantedScopes.includes('instagram_basic')) {
    throw new InstagramOAuthError(
      'missing_required_scope',
      'Required read-only permission (instagram_basic) was not granted. Please authorize instagram_basic and try again.'
    );
  }

  const insightsPermissionGranted = grantedScopes.includes('instagram_manage_insights');

  return {
    accessToken,
    tokenType,
    isSystemUserToken: tokenType === META_UNIFIED_SUAT_TOKEN_TYPE,
    expiresAt,
    grantedScopes,
    permissionsReported,
    insightsPermissionGranted,
    diagnostics,
  };
}

/**
 * Remote Meta revocation is intentionally not executed here:
 * - Meta Business Integration System User Access Tokens (`meta_unified_suat`) cannot be reliably
 *   revoked via `DELETE /me/permissions`.
 * - For consistency and non-blocking disconnect semantics, expiring `meta_unified_user` tokens are
 *   also not remotely revoked here.
 *
 * CreatorPulse always deletes encrypted tokens, invalidates cached snapshots, and ends the local
 * session immediately. Users revoke the Meta grant permanently in:
 * Meta Settings -> Business Integrations.
 */
export async function revokeInstagramPermissions(): Promise<{
  supported: false;
  revoked: false;
}> {
  return { supported: false, revoked: false };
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
    lastRefreshedAt?: Date | null;
    analyticsPermissionGranted: boolean;
    accessTokenEncrypted?: EncryptedSecretPayload | null;
  } | null>;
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
        '+accessTokenEncrypted sessionOwnerId externalAccountId scopes status tokenType tokenExpiresAt lastRefreshedAt analyticsPermissionGranted'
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
      lastRefreshedAt: doc.lastRefreshedAt || null,
      analyticsPermissionGranted: Boolean(doc.analyticsPermissionGranted),
      accessTokenEncrypted: doc.accessTokenEncrypted || null,
    };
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
  },
  deps: { store?: InstagramTokenStore; nowFn?: () => number } = {}
): Promise<{
  accessToken: string;
  externalAccountId: string;
  scopes: string[];
  tokenType: typeof META_UNIFIED_SUAT_TOKEN_TYPE | typeof META_UNIFIED_USER_TOKEN_TYPE;
  insightsPermissionGranted: boolean;
  tokenExpiresAt: Date | null;
}> {
  const store = deps.store ?? mongoInstagramTokenStore;
  const nowMs = (deps.nowFn ?? Date.now)();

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

  // Strictly reject legacy ('suat', 'ig_long_lived', 'Bearer') or unrecognized token formats.
  if (!isValidUnifiedInstagramTokenType(account.tokenType)) {
    throw new InstagramOAuthError(
      'reauth_required',
      'This Instagram connection used an older token format and cannot be reused with Unified Login. Please reconnect.'
    );
  }

  // Enforce missing expiry fail-closed for user tokens.
  if (account.tokenType === META_UNIFIED_USER_TOKEN_TYPE && !account.tokenExpiresAt) {
    throw new InstagramOAuthError(
      'reauth_required',
      'This Instagram user token is missing expiration metadata and requires reconnection.'
    );
  }

  // Enforce tokenExpiresAt for ALL token types (including expiring SUAT tokens).
  if (
    account.tokenExpiresAt &&
    account.tokenExpiresAt.getTime() <= nowMs + 60_000
  ) {
    await store.markAccountExpiredAndClearToken({
      accountId: account.id,
      sessionOwnerId: account.sessionOwnerId,
    });
    throw new InstagramOAuthError(
      'token_revoked',
      'Your Instagram authorization has expired. Please reconnect via Meta Unified Login.'
    );
  }

  const aad = instagramTokenAad(account.sessionOwnerId);
  const currentToken = decryptSecret(account.accessTokenEncrypted, aad);

  return {
    accessToken: currentToken,
    externalAccountId: account.externalAccountId,
    scopes: account.scopes,
    tokenType: account.tokenType,
    insightsPermissionGranted: account.analyticsPermissionGranted,
    tokenExpiresAt: account.tokenExpiresAt || null,
  };
}
