/**
 * Typed server-side environment loader.
 * Credentials are strictly read from process.env and never hardcoded or exposed to client bundles.
 */

export interface ServerEnv {
  nodeEnv: string;
  isProduction: boolean;
  port: number;
  appUrl: string;
  mongodbUri: string;
  redisUrl: string;
  tokenEncryptionKey: string;
  youtubeApiKey: string;
  youtubeClientId: string;
  youtubeClientSecret: string;
  instagramAppId: string;
  instagramAppSecret: string;
  trustProxy: boolean | number | string;
  trustCloudflareHeaders: boolean;
  allowedHosts: string[];
  allowedOrigins: string[];
  cspFrameAncestors: string[];
  requestTimeoutMs: number;
}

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

export function getServerEnv(): ServerEnv {
  const nodeEnv = process.env.NODE_ENV || 'development';
  const isProduction = nodeEnv === 'production';
  const rawPort = Number(process.env.PORT || '3000');
  const rawTimeout = Number(process.env.REQUEST_TIMEOUT_MS || '15000');

  const frameAncestorsEnv = parseList(process.env.CSP_FRAME_ANCESTORS);
  const defaultFrameAncestors = isProduction
    ? ["'self'"]
    : ["'self'", 'https://aistudio.google.com', 'https://*.google.com'];

  return {
    nodeEnv,
    isProduction,
    port: Number.isFinite(rawPort) && rawPort > 0 && rawPort <= 65535 ? rawPort : 3000,
    appUrl: (process.env.APP_URL || '').trim().replace(/\/+$/, ''),
    mongodbUri: (process.env.MONGODB_URI || '').trim(),
    redisUrl: (process.env.REDIS_URL || '').trim(),
    tokenEncryptionKey: (process.env.TOKEN_ENCRYPTION_KEY || '').trim(),
    youtubeApiKey: (process.env.YOUTUBE_API_KEY || '').trim(),
    youtubeClientId: (process.env.YOUTUBE_CLIENT_ID || '').trim(),
    youtubeClientSecret: (process.env.YOUTUBE_CLIENT_SECRET || '').trim(),
    instagramAppId: (process.env.INSTAGRAM_APP_ID || '').trim(),
    instagramAppSecret: (process.env.INSTAGRAM_APP_SECRET || '').trim(),
    trustProxy: parseTrustProxy(process.env.TRUST_PROXY),
    trustCloudflareHeaders: process.env.TRUST_CLOUDFLARE_HEADERS === 'true',
    allowedHosts: parseList(process.env.ALLOWED_HOSTS),
    allowedOrigins: parseList(process.env.ALLOWED_ORIGINS),
    cspFrameAncestors: frameAncestorsEnv.length > 0 ? frameAncestorsEnv : defaultFrameAncestors,
    requestTimeoutMs:
      Number.isFinite(rawTimeout) && rawTimeout >= 3000 && rawTimeout <= 60_000
        ? rawTimeout
        : 15_000,
  };
}

export function getIntegrationReadiness() {
  const env = getServerEnv();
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
      provider: 'AES-256-GCM token encryption',
      configured: hasStrongTokenEncryptionKey(env.tokenEncryptionKey),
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
      provider: 'Meta OAuth for Instagram Professional (Optional)',
      configured: Boolean(env.instagramAppId && env.instagramAppSecret),
    },
  };
}

export function hasStrongTokenEncryptionKey(rawKey: string): boolean {
  if (!rawKey) return false;
  if (/^[0-9a-fA-F]{64}$/.test(rawKey)) return true;
  try {
    return Buffer.from(rawKey, 'base64').length === 32;
  } catch {
    return false;
  }
}
