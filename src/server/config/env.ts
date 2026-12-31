/**
 * Typed server-side environment loader and strict production validator.
 * Credentials are strictly read from process.env and never hardcoded or exposed to client bundles.
 */

export interface KeyRingEntry {
  version: string;
  key: string;
}

export interface ServerEnv {
  nodeEnv: string;
  isProduction: boolean;
  port: number;
  appUrl: string;
  mongodbUri: string;
  redisUrl: string;
  tokenEncryptionKey: string;
  tokenEncryptionKeysRaw: string;
  tokenEncryptionActiveVersion: string;
  signingSecretKey: string;
  youtubeApiKey: string;
  youtubeClientId: string;
  youtubeClientSecret: string;
  instagramAppId: string;
  instagramAppSecret: string;
  instagramRedirectUri: string;
  instagramApiVersion: string;
  metaAppId: string;
  metaAppSecret: string;
  metaRedirectUri: string;
  metaLoginConfigId: string;
  metaAppIdLegacyFallback: boolean;
  metaAppSecretLegacyFallback: boolean;
  trustProxy: boolean | number | string;
  trustCloudflareHeaders: boolean;
  allowedHosts: string[];
  allowedOrigins: string[];
  cspFrameAncestors: string[];
  requestTimeoutMs: number;
  allowLocalProdTest: boolean;
}

const KEY_VERSION_RE = /^[a-zA-Z0-9_-]{2,32}$/;
const PLACEHOLDER_RE = /^(MY_|CHANGE_ME|REPLACE_|EXAMPLE|TODO|PLACEHOLDER)/i;
const VALID_HOST_RE = /^[a-z0-9.-]+(:\d{1,5})?$/i;
export const DEFAULT_INSTAGRAM_API_VERSION = 'v27.0';
export const INSTAGRAM_API_VERSION_RE = /^v\d{2,3}\.0$/;
export const META_LOGIN_CONFIG_ID_RE = /^\d{6,32}$/;

function parseList(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function parseTrustProxy(raw: string | undefined): boolean | number | string {
  const value = (raw || '').trim();
  // Fail-closed: do not trust X-Forwarded-* headers unless deployment explicitly sets TRUST_PROXY.
  if (!value || value === 'false' || value === '0') return false;
  if (value === 'true') return 1; // Avoid blindly trusting arbitrary proxy chains.
  if (/^\d+$/.test(value)) {
    const hops = Number(value);
    return hops >= 0 && hops <= 5 ? hops : false;
  }
  return value;
}

export function hasStrong32ByteKey(rawKey: string): boolean {
  if (!rawKey || PLACEHOLDER_RE.test(rawKey)) return false;
  if (/^[0-9a-fA-F]{64}$/.test(rawKey)) return true;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(rawKey)) return false;
  try {
    return Buffer.from(rawKey, 'base64').length === 32;
  } catch {
    return false;
  }
}

export function hasStrongTokenEncryptionKey(rawKey: string): boolean {
  return hasStrong32ByteKey(rawKey);
}

/**
 * Parses a versioned encryption key ring from `TOKEN_ENCRYPTION_KEYS`
 * (format: `v2:<key>,v1:<key>` or JSON object `{"v2":"<key>","v1":"<key>"}`)
 * plus optional legacy `TOKEN_ENCRYPTION_KEY` mapped as `env-v1`.
 */
export function parseEncryptionKeyRing(
  keysRaw: string,
  legacySingleKey: string,
  activeVersionRaw: string
): { entries: KeyRingEntry[]; activeVersion: string; errors: string[] } {
  const errors: string[] = [];
  const entriesMap = new Map<string, string>();
  const trimmedRaw = keysRaw.trim();

  if (trimmedRaw) {
    if (trimmedRaw.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmedRaw) as Record<string, unknown>;
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          errors.push('TOKEN_ENCRYPTION_KEYS JSON must be an object mapping version to key.');
        } else {
          for (const [ver, val] of Object.entries(parsed)) {
            if (!KEY_VERSION_RE.test(ver)) {
              errors.push(`TOKEN_ENCRYPTION_KEYS contains invalid version identifier "${ver}".`);
              continue;
            }
            if (typeof val !== 'string' || !hasStrong32ByteKey(val.trim())) {
              errors.push(`TOKEN_ENCRYPTION_KEYS entry "${ver}" is not a valid 32-byte hex or base64 key.`);
              continue;
            }
            entriesMap.set(ver, val.trim());
          }
        }
      } catch {
        errors.push('TOKEN_ENCRYPTION_KEYS is not valid JSON.');
      }
    } else {
      for (const pair of trimmedRaw.split(',').map((s) => s.trim()).filter(Boolean)) {
        const colonIdx = pair.indexOf(':');
        if (colonIdx <= 0) {
          errors.push('TOKEN_ENCRYPTION_KEYS entries must use "version:key" format.');
          continue;
        }
        const ver = pair.slice(0, colonIdx).trim();
        const key = pair.slice(colonIdx + 1).trim();
        if (!KEY_VERSION_RE.test(ver)) {
          errors.push(`TOKEN_ENCRYPTION_KEYS contains invalid version identifier "${ver}".`);
          continue;
        }
        if (!hasStrong32ByteKey(key)) {
          errors.push(`TOKEN_ENCRYPTION_KEYS entry "${ver}" is not a valid 32-byte hex or base64 key.`);
          continue;
        }
        entriesMap.set(ver, key);
      }
    }
  }

  if (legacySingleKey) {
    if (!hasStrong32ByteKey(legacySingleKey)) {
      errors.push('TOKEN_ENCRYPTION_KEY must be a valid 32-byte hex (64 chars) or base64 value.');
    } else if (!entriesMap.has('env-v1')) {
      entriesMap.set('env-v1', legacySingleKey);
    }
  }

  const entries = Array.from(entriesMap.entries()).map(([version, key]) => ({ version, key }));
  const requestedActive = activeVersionRaw.trim();
  let activeVersion = requestedActive;

  if (requestedActive) {
    if (!entriesMap.has(requestedActive)) {
      errors.push(`TOKEN_ENCRYPTION_ACTIVE_VERSION "${requestedActive}" is not present in the configured key ring.`);
    }
  } else if (entries.length > 0) {
    activeVersion = entries[0].version;
  }

  return { entries, activeVersion, errors };
}

export function getServerEnv(source: NodeJS.ProcessEnv = process.env): ServerEnv {
  const nodeEnv = source.NODE_ENV || 'development';
  const isProduction = nodeEnv === 'production';
  const rawPort = Number(source.PORT || '3000');
  const rawTimeout = Number(source.REQUEST_TIMEOUT_MS || '15000');

  const frameAncestorsEnv = parseList(source.CSP_FRAME_ANCESTORS);
  const defaultFrameAncestors = isProduction
    ? ["'self'"]
    : ["'self'", 'https://aistudio.google.com', 'https://*.google.com'];

  return {
    nodeEnv,
    isProduction,
    port: Number.isFinite(rawPort) && rawPort > 0 && rawPort <= 65535 ? rawPort : 3000,
    appUrl: (source.APP_URL || '').trim().replace(/\/+$/, ''),
    mongodbUri: (source.MONGODB_URI || '').trim(),
    redisUrl: (source.REDIS_URL || '').trim(),
    tokenEncryptionKey: (source.TOKEN_ENCRYPTION_KEY || '').trim(),
    tokenEncryptionKeysRaw: (source.TOKEN_ENCRYPTION_KEYS || '').trim(),
    tokenEncryptionActiveVersion: (source.TOKEN_ENCRYPTION_ACTIVE_VERSION || '').trim(),
    signingSecretKey: (source.SIGNING_SECRET_KEY || '').trim(),
    youtubeApiKey: (source.YOUTUBE_API_KEY || '').trim(),
    youtubeClientId: (source.YOUTUBE_CLIENT_ID || '').trim(),
    youtubeClientSecret: (source.YOUTUBE_CLIENT_SECRET || '').trim(),
    instagramAppId: (source.INSTAGRAM_APP_ID || '').trim(),
    instagramAppSecret: (source.INSTAGRAM_APP_SECRET || '').trim(),
    instagramRedirectUri: (source.INSTAGRAM_REDIRECT_URI || '').trim(),
    instagramApiVersion: (source.INSTAGRAM_API_VERSION || DEFAULT_INSTAGRAM_API_VERSION).trim(),
    metaAppId: (source.META_APP_ID || '').trim(),
    metaAppSecret: (source.META_APP_SECRET || '').trim(),
    metaRedirectUri: (source.META_REDIRECT_URI || '').trim(),
    metaLoginConfigId: (source.META_LOGIN_CONFIG_ID || '').trim(),
    metaAppIdLegacyFallback: false,
    metaAppSecretLegacyFallback: false,
    trustProxy: parseTrustProxy(source.TRUST_PROXY),
    trustCloudflareHeaders: source.TRUST_CLOUDFLARE_HEADERS === 'true',
    allowedHosts: parseList(source.ALLOWED_HOSTS),
    allowedOrigins: parseList(source.ALLOWED_ORIGINS),
    cspFrameAncestors: frameAncestorsEnv.length > 0 ? frameAncestorsEnv : defaultFrameAncestors,
    requestTimeoutMs:
      Number.isFinite(rawTimeout) && rawTimeout >= 3000 && rawTimeout <= 60_000
        ? rawTimeout
        : 15_000,
    allowLocalProdTest: source.ALLOW_LOCAL_PROD_TEST === 'true',
  };
}

/**
 * Validates required production configuration strictly.
 * Returns structured error descriptions WITHOUT ever including raw secret values.
 */
export function validateProductionEnv(env: ServerEnv = getServerEnv()): {
  valid: boolean;
  errors: string[];
  warnings: string[];
} {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!env.isProduction) {
    return { valid: true, errors, warnings };
  }

  // 1. APP_URL
  if (!env.appUrl || PLACEHOLDER_RE.test(env.appUrl)) {
    errors.push('APP_URL is required in production and must not be a placeholder.');
  } else {
    try {
      const parsed = new URL(env.appUrl);
      if (parsed.protocol !== 'https:' && !env.allowLocalProdTest) {
        errors.push('APP_URL must use https:// in production.');
      }
      if (parsed.pathname !== '/' && parsed.pathname !== '') {
        errors.push('APP_URL must be an origin without a trailing path.');
      }
      if (
        !env.allowLocalProdTest &&
        (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
      ) {
        errors.push('APP_URL must not point to localhost in production.');
      }
    } catch {
      errors.push('APP_URL is not a valid URL.');
    }
  }

  // 2. ALLOWED_HOSTS
  if (env.allowedHosts.length === 0) {
    errors.push('ALLOWED_HOSTS is required in production.');
  } else {
    for (const host of env.allowedHosts) {
      if (host.includes('*') || !VALID_HOST_RE.test(host)) {
        errors.push('ALLOWED_HOSTS must contain exact hostnames without wildcards.');
        break;
      }
    }
  }

  // 3. ALLOWED_ORIGINS
  if (env.allowedOrigins.length === 0) {
    errors.push('ALLOWED_ORIGINS is required in production.');
  } else {
    for (const origin of env.allowedOrigins) {
      if (origin.includes('*')) {
        errors.push('ALLOWED_ORIGINS must not contain wildcards.');
        break;
      }
      try {
        const parsed = new URL(origin);
        if (parsed.protocol !== 'https:' && !env.allowLocalProdTest) {
          errors.push('ALLOWED_ORIGINS entries must use https:// in production.');
          break;
        }
        if (parsed.pathname !== '/' && parsed.pathname !== '') {
          errors.push('ALLOWED_ORIGINS entries must be exact origins without paths.');
          break;
        }
      } catch {
        errors.push('ALLOWED_ORIGINS contains an invalid URL.');
        break;
      }
    }
  }

  // 4. Encryption key ring (requires TOKEN_ENCRYPTION_KEY or TOKEN_ENCRYPTION_KEYS)
  const keyRing = parseEncryptionKeyRing(
    env.tokenEncryptionKeysRaw,
    env.tokenEncryptionKey,
    env.tokenEncryptionActiveVersion
  );
  if (keyRing.entries.length === 0 && keyRing.errors.length === 0) {
    errors.push('TOKEN_ENCRYPTION_KEY (or TOKEN_ENCRYPTION_KEYS) is required in production.');
  }
  errors.push(...keyRing.errors);

  // 5. Separate signing key (optional; recommended distinct from encryption key)
  if (env.signingSecretKey) {
    if (!hasStrong32ByteKey(env.signingSecretKey)) {
      errors.push('SIGNING_SECRET_KEY must be a valid 32-byte hex (64 chars) or base64 value.');
    } else if (
      env.signingSecretKey === env.tokenEncryptionKey ||
      keyRing.entries.some((e) => e.key === env.signingSecretKey)
    ) {
      errors.push('SIGNING_SECRET_KEY must be distinct from encryption keys.');
    }
  } else {
    warnings.push('SIGNING_SECRET_KEY is not set; falling back to HKDF-derived signing key.');
  }

  // 6. Optional MongoDB & Redis URI sanity checks
  if (env.mongodbUri) {
    if (
      !env.mongodbUri.startsWith('mongodb://') &&
      !env.mongodbUri.startsWith('mongodb+srv://')
    ) {
      errors.push('MONGODB_URI must use mongodb:// or mongodb+srv:// scheme.');
    }
  }

  if (env.redisUrl) {
    if (!env.redisUrl.startsWith('redis://') && !env.redisUrl.startsWith('rediss://')) {
      errors.push('REDIS_URL must use redis:// or rediss:// scheme.');
    } else if (env.redisUrl.startsWith('redis://') && !env.allowLocalProdTest) {
      warnings.push('REDIS_URL uses plaintext redis://; prefer TLS rediss:// in production.');
    }
  } else {
    warnings.push('REDIS_URL is not configured; distributed rate limiting is inactive.');
  }

  // 7. Optional Instagram API version validation
  if (env.instagramApiVersion && !INSTAGRAM_API_VERSION_RE.test(env.instagramApiVersion)) {
    errors.push('INSTAGRAM_API_VERSION must match format vXX.0 (for example, v27.0).');
  }

  // 8. Meta Unified Login (Facebook Login for Business) configuration ID format check
  if (env.metaLoginConfigId && !META_LOGIN_CONFIG_ID_RE.test(env.metaLoginConfigId)) {
    errors.push('META_LOGIN_CONFIG_ID must be a numeric configuration ID from Meta App Dashboard.');
  }

  return { valid: errors.length === 0, errors, warnings };
}

/**
 * Throws a safe, redacted startup error if production environment requirements are unmet.
 */
export function assertProductionEnv(env: ServerEnv = getServerEnv()): void {
  const result = validateProductionEnv(env);
  if (!result.valid) {
    const err = new Error(
      `Production environment validation failed: ${result.errors.join(' | ')}`
    );
    err.name = 'InvalidProductionEnvError';
    throw err;
  }
}

export function getIntegrationReadiness() {
  const env = getServerEnv();
  const keyRing = parseEncryptionKeyRing(
    env.tokenEncryptionKeysRaw,
    env.tokenEncryptionKey,
    env.tokenEncryptionActiveVersion
  );
  return {
    database: {
      provider: 'MongoDB Atlas (Mongoose)',
      configured: Boolean(env.mongodbUri),
    },
    queue: {
      provider: 'Redis + BullMQ',
      configured: Boolean(env.redisUrl),
    },
    tokenEncryption: {
      provider: 'AES-256-GCM versioned token encryption',
      configured: keyRing.entries.length > 0 && keyRing.errors.length === 0,
    },
    youtubePublicApi: {
      provider: 'YouTube Data API v3 (Public)',
      configured: Boolean(env.youtubeApiKey),
    },
    youtubeOAuth: {
      provider: 'Google OAuth for YouTube (Optional)',
      configured: Boolean(env.youtubeClientId && env.youtubeClientSecret),
    },
    instagramOAuth: {
      provider: 'Instagram API with Unified Login (Optional)',
      configured: Boolean(
        env.metaAppId &&
          env.metaAppSecret &&
          env.metaLoginConfigId &&
          META_LOGIN_CONFIG_ID_RE.test(env.metaLoginConfigId)
      ),
    },
  };
}
