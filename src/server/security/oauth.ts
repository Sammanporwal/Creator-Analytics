import crypto from 'crypto';
import { getServerEnv } from '../config/env.js';
import { hmacSha256Hex, timingSafeEqualHex } from './crypto.js';

/**
 * OAuth 2.0 security readiness primitives for future Google (YouTube) and
 * Meta (Instagram Professional) optional account connections.
 *
 * Enforces:
 * - PKCE S256 code verifier / challenge generation
 * - Cryptographically random HMAC-bound state parameter validation
 * - Exact redirect URI allowlist verification
 * - Minimum read-only scope enforcement
 * - Safe token expiry checks
 */

export type OAuthPlatform = 'youtube' | 'instagram';

export const ALLOWED_READONLY_SCOPES: Record<OAuthPlatform, readonly string[]> = {
  youtube: [
    'https://www.googleapis.com/auth/youtube.readonly',
    'https://www.googleapis.com/auth/yt-analytics.readonly',
  ],
  instagram: [
    'instagram_basic',
    'instagram_manage_insights',
    'pages_show_list',
    'pages_read_engagement',
  ],
} as const;

export const OAUTH_CALLBACK_PATHS: Record<OAuthPlatform, string> = {
  youtube: '/auth/callback/youtube',
  instagram: '/auth/callback/instagram',
};

const STATE_TTL_MS = 10 * 60_000; // 10 minutes max for an OAuth round-trip.

export interface PkcePair {
  codeVerifier: string;
  codeChallenge: string;
  codeChallengeMethod: 'S256';
}

export function generatePkcePair(): PkcePair {
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto.createHash('sha256').update(codeVerifier, 'ascii').digest('base64url');
  return {
    codeVerifier,
    codeChallenge,
    codeChallengeMethod: 'S256',
  };
}

export interface SignedOAuthState {
  state: string;
  expiresAt: number;
}

/**
 * Generates an opaque CSRF state value bound to the caller's tracking owner hash
 * and platform using HMAC-SHA256.
 */
export function createSignedOAuthState(
  platform: OAuthPlatform,
  trackingOwnerHash: string
): SignedOAuthState {
  const nonce = crypto.randomBytes(24).toString('base64url');
  const expiresAt = Date.now() + STATE_TTL_MS;
  const payload = `${platform}.${expiresAt}.${nonce}`;
  const sig = hmacSha256Hex(`${payload}.${trackingOwnerHash}`);
  return {
    state: `${payload}.${sig}`,
    expiresAt,
  };
}

export function verifySignedOAuthState(
  receivedState: unknown,
  expectedPlatform: OAuthPlatform,
  trackingOwnerHash: string
): { valid: boolean; reason?: string } {
  if (typeof receivedState !== 'string' || receivedState.length > 300) {
    return { valid: false, reason: 'missing_or_oversized' };
  }
  const parts = receivedState.split('.');
  if (parts.length !== 4) {
    return { valid: false, reason: 'malformed_state' };
  }
  const [platform, rawExpiresAt, nonce, receivedSig] = parts;
  if (platform !== expectedPlatform) {
    return { valid: false, reason: 'platform_mismatch' };
  }
  if (!/^[A-Za-z0-9_-]{24,64}$/.test(nonce)) {
    return { valid: false, reason: 'invalid_nonce' };
  }
  const expiresAt = Number(rawExpiresAt);
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
    return { valid: false, reason: 'expired_state' };
  }
  const payload = `${platform}.${rawExpiresAt}.${nonce}`;
  const expectedSig = hmacSha256Hex(`${payload}.${trackingOwnerHash}`);
  if (!timingSafeEqualHex(receivedSig, expectedSig)) {
    return { valid: false, reason: 'signature_mismatch' };
  }
  return { valid: true };
}

/**
 * Strictly validates an OAuth redirect URI against the configured APP_URL origin
 * and exact expected callback path. Prevents open-redirect & token theft.
 */
export function validateOAuthRedirectUri(
  platform: OAuthPlatform,
  candidateUri: string
): { valid: boolean; uri?: string; reason?: string } {
  const env = getServerEnv();
  if (!env.appUrl) {
    return { valid: false, reason: 'app_url_not_configured' };
  }

  let expectedBase: URL;
  let candidate: URL;
  try {
    expectedBase = new URL(env.appUrl);
    candidate = new URL(candidateUri);
  } catch {
    return { valid: false, reason: 'invalid_url' };
  }

  if (env.isProduction && candidate.protocol !== 'https:') {
    return { valid: false, reason: 'https_required_in_production' };
  }
  if (candidate.protocol !== 'https:' && candidate.protocol !== 'http:') {
    return { valid: false, reason: 'unsupported_scheme' };
  }
  if (candidate.origin !== expectedBase.origin) {
    return { valid: false, reason: 'origin_mismatch' };
  }
  if (candidate.pathname !== OAUTH_CALLBACK_PATHS[platform]) {
    return { valid: false, reason: 'path_mismatch' };
  }
  if (candidate.search || candidate.hash) {
    return { valid: false, reason: 'unexpected_query_or_hash' };
  }

  return { valid: true, uri: `${candidate.origin}${candidate.pathname}` };
}

/** Returns only scopes that exist in the explicit read-only allowlist. */
export function filterAllowedReadOnlyScopes(
  platform: OAuthPlatform,
  requestedScopes: string[]
): string[] {
  const allowlist = new Set(ALLOWED_READONLY_SCOPES[platform]);
  return Array.from(new Set(requestedScopes.filter((scope) => allowlist.has(scope))));
}

/** Safe expiration check with a 60-second clock-skew safety buffer. */
export function isTokenExpired(expiresAt?: Date | string | null, bufferMs = 60_000): boolean {
  if (!expiresAt) return false;
  const ts = expiresAt instanceof Date ? expiresAt.getTime() : Date.parse(expiresAt);
  if (!Number.isFinite(ts)) return true;
  return ts - bufferMs <= Date.now();
}

export const OAUTH_STATE_TTL_MS = STATE_TTL_MS;
export const OAUTH_STATE_TTL_SECONDS = Math.floor(STATE_TTL_MS / 1000);
export const OAUTH_NONCE_COOKIE_SECURE = '__Host-cp_oauth_nonce';
export const OAUTH_NONCE_COOKIE_LOCAL = 'cp_oauth_nonce';

export function generateOpaqueOAuthValue(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function isValidOpaqueOAuthStateFormat(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{32,128}$/.test(value);
}

export function formatOAuthNonceCookieHeader(
  nonce: string,
  options: { secure: boolean; maxAgeSeconds: number }
): string {
  const name = options.secure ? OAUTH_NONCE_COOKIE_SECURE : OAUTH_NONCE_COOKIE_LOCAL;
  const parts = [
    `${name}=${encodeURIComponent(nonce)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${Math.max(0, Math.floor(options.maxAgeSeconds))}`,
  ];
  if (options.secure) {
    // Unpartitioned SameSite=None; Secure so top-level OAuth popups share the cookie jar with embedded iframes.
    parts.push('Secure', 'SameSite=None');
  } else {
    parts.push('SameSite=Lax');
  }
  return parts.join('; ');
}

export function escapeCallbackText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Renders minimal HTML for OAuth popup/redirect completion.
 * Uses exact same-origin postMessage (never wildcard) and a hardcoded relative fallback path.
 * Never embeds tokens, authorization codes, or internal error details.
 */
export function renderOAuthCallbackHtml(params: {
  success: boolean;
  platform: OAuthPlatform;
  nonce: string;
  errorCode?: string;
  message?: string;
}): string {
  const platformLabel = params.platform === 'instagram' ? 'Instagram Professional account' : 'YouTube channel';
  const safeMessage =
    params.message ||
    (params.success
      ? `${platformLabel} connected. This window will close automatically.`
      : 'Authorization could not be completed. You can close this window and try again.');
  const fallbackPath = params.success
    ? `/app/settings?connected=${params.platform}`
    : `/app/settings?oauth_error=${encodeURIComponent(params.errorCode || 'auth_failed')}`;
  const payload = params.success
    ? { type: 'OAUTH_AUTH_SUCCESS', platform: params.platform }
    : {
        type: 'OAUTH_AUTH_ERROR',
        platform: params.platform,
        error: params.errorCode || 'auth_failed',
        message: safeMessage,
      };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const safeFallbackJson = JSON.stringify(fallbackPath).replace(/</g, '\\u003c');
  const safeNonce = escapeCallbackText(params.nonce);

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="robots" content="noindex, nofollow" />
    <title>CreatorPulse Authorization</title>
  </head>
  <body>
    <p>${escapeCallbackText(safeMessage)}</p>
    <script nonce="${safeNonce}">
      (function () {
        var msg = ${safeJson};
        var fallback = ${safeFallbackJson};
        try {
          if (window.opener && !window.opener.closed) {
            window.opener.postMessage(msg, window.location.origin);
            window.close();
            return;
          }
        } catch (_e) {}
        window.location.replace(fallback);
      })();
    </script>
  </body>
</html>`;
}
