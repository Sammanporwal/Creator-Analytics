import {
  INSTAGRAM_API_VERSION_RE,
  META_LOGIN_CONFIG_ID_RE,
  getServerEnv,
  hasStrong32ByteKey,
  parseEncryptionKeyRing,
  validateProductionEnv,
  type ServerEnv,
} from '../config/env.js';
import { getMongoConnectionStatus, type MongoConnectionStatus } from '../db/mongoose.js';
import { ALLOWED_READONLY_SCOPES, validateOAuthRedirectUri } from '../security/oauth.js';
import { getRedisConnectionStatus, type RedisConnectionStatus } from '../security/redis.js';

/**
 * Safe server-side Integrations & API Configuration diagnostics.
 *
 * Security invariant:
 * NEVER includes environment variable values, partial values, prefixes, lengths,
 * credentials, URIs, hostnames, passwords, API keys, or encryption keys.
 */

export type DiagnosticStatus =
  | 'configured'
  | 'missing'
  | 'invalid'
  | 'connected'
  | 'disconnected'
  | 'error'
  | 'optional_unset';

export interface EnvVarAuditItem {
  name: string;
  group: 'youtube' | 'instagram' | 'infrastructure';
  configured: boolean;
  valid: boolean | null;
  status: DiagnosticStatus;
  message: string;
  actionNeeded: string;
}

export interface DiagnosticSectionItem {
  id: string;
  label: string;
  status: DiagnosticStatus;
  summary: string;
  actionNeeded: string;
}

export interface ConnectedAccountDiagInput {
  platform: 'youtube' | 'instagram';
  accountLabel: string;
  scopes: string[];
  status: string;
  analyticsPermissionGranted?: boolean;
  lastRefreshedAt?: Date | null;
  lastSyncedAt?: Date | null;
}

export interface ConfigDiagnosticsPayload {
  ok: true;
  generatedAt: string;
  youtube: {
    overallStatus: DiagnosticStatus;
    connected: boolean;
    channelLabel: string | null;
    lastSyncedAt: string | null;
    items: DiagnosticSectionItem[];
  };
  instagram: {
    overallStatus: DiagnosticStatus;
    connected: boolean;
    accountLabel: string | null;
    lastSyncedAt: string | null;
    items: DiagnosticSectionItem[];
  };
  infrastructure: {
    overallStatus: DiagnosticStatus;
    items: DiagnosticSectionItem[];
  };
  envVariables: EnvVarAuditItem[];
}

function isValidHttpsOrLocalUrl(raw: string, isProd: boolean): boolean {
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    if (isProd && parsed.protocol !== 'https:') return false;
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function buildEnvVarAudit(env: ServerEnv = getServerEnv()): EnvVarAuditItem[] {
  const keyRing = parseEncryptionKeyRing(
    env.tokenEncryptionKeysRaw,
    env.tokenEncryptionKey,
    env.tokenEncryptionActiveVersion
  );
  const keyRingValid = keyRing.entries.length > 0 && keyRing.errors.length === 0;

  const mongoSchemeValid =
    !env.mongodbUri
      ? null
      : env.mongodbUri.startsWith('mongodb://') || env.mongodbUri.startsWith('mongodb+srv://');

  const redisSchemeValid =
    !env.redisUrl
      ? null
      : env.redisUrl.startsWith('redis://') || env.redisUrl.startsWith('rediss://');

  const appUrlValid = env.appUrl ? isValidHttpsOrLocalUrl(env.appUrl, env.isProduction) : null;

  const hostsValid =
    env.allowedHosts.length === 0
      ? null
      : env.allowedHosts.every((h) => !h.includes('*') && /^[a-z0-9.-]+(:\d{1,5})?$/i.test(h));

  const originsValid =
    env.allowedOrigins.length === 0
      ? null
      : env.allowedOrigins.every(
          (o) => !o.includes('*') && isValidHttpsOrLocalUrl(o, env.isProduction)
        );

  const metaRedirectValid = env.metaRedirectUri
    ? validateOAuthRedirectUri('instagram', env.metaRedirectUri).valid
    : null;
  const metaConfigIdValid = env.metaLoginConfigId
    ? META_LOGIN_CONFIG_ID_RE.test(env.metaLoginConfigId)
    : null;
  const instagramVersionValid = env.instagramApiVersion
    ? INSTAGRAM_API_VERSION_RE.test(env.instagramApiVersion)
    : null;

  const signingValid = env.signingSecretKey
    ? hasStrong32ByteKey(env.signingSecretKey) &&
      env.signingSecretKey !== env.tokenEncryptionKey &&
      !keyRing.entries.some((e) => e.key === env.signingSecretKey)
    : null;

  return [
    // YouTube
    {
      name: 'YOUTUBE_CLIENT_ID',
      group: 'youtube',
      configured: Boolean(env.youtubeClientId),
      valid: env.youtubeClientId ? !/\s/.test(env.youtubeClientId) : null,
      status: env.youtubeClientId
        ? /\s/.test(env.youtubeClientId)
          ? 'invalid'
          : 'configured'
        : 'missing',
      message: env.youtubeClientId
        ? /\s/.test(env.youtubeClientId)
          ? 'Configured, but contains unexpected whitespace.'
          : 'Google OAuth Client ID is set on the server.'
        : 'Google OAuth Client ID is not configured.',
      actionNeeded: env.youtubeClientId
        ? /\s/.test(env.youtubeClientId)
          ? 'Remove leading/trailing or embedded whitespace in Render Environment Variables.'
          : 'No action needed.'
        : 'Add YOUTUBE_CLIENT_ID from Google Cloud Console in Render Environment Variables.',
    },
    {
      name: 'YOUTUBE_CLIENT_SECRET',
      group: 'youtube',
      configured: Boolean(env.youtubeClientSecret),
      valid: env.youtubeClientSecret ? !/\s/.test(env.youtubeClientSecret) : null,
      status: env.youtubeClientSecret
        ? /\s/.test(env.youtubeClientSecret)
          ? 'invalid'
          : 'configured'
        : 'missing',
      message: env.youtubeClientSecret
        ? /\s/.test(env.youtubeClientSecret)
          ? 'Configured, but contains unexpected whitespace.'
          : 'Google OAuth Client Secret is set on the server.'
        : 'Google OAuth Client Secret is not configured.',
      actionNeeded: env.youtubeClientSecret
        ? /\s/.test(env.youtubeClientSecret)
          ? 'Remove unexpected whitespace in Render Environment Variables.'
          : 'No action needed.'
        : 'Add YOUTUBE_CLIENT_SECRET from Google Cloud Console in Render Environment Variables.',
    },

    // Instagram API with Unified Login (Facebook Login for Business)
    {
      name: 'META_APP_ID',
      group: 'instagram',
      configured: Boolean(env.metaAppId),
      valid: env.metaAppId ? !/\s/.test(env.metaAppId) : null,
      status: env.metaAppId
        ? /\s/.test(env.metaAppId)
          ? 'invalid'
          : 'configured'
        : 'missing',
      message: env.metaAppId
        ? /\s/.test(env.metaAppId)
          ? 'Configured, but contains unexpected whitespace.'
          : 'Meta App ID is configured on the server.'
        : 'Meta App ID is not configured. Instagram Unified Login remains disabled.',
      actionNeeded: env.metaAppId
        ? /\s/.test(env.metaAppId)
          ? 'Remove unexpected whitespace in Render Environment Variables.'
          : 'No action needed.'
        : 'Add META_APP_ID from Meta App Dashboard -> App settings -> Basic into Render.',
    },
    {
      name: 'META_APP_SECRET',
      group: 'instagram',
      configured: Boolean(env.metaAppSecret),
      valid: env.metaAppSecret ? !/\s/.test(env.metaAppSecret) : null,
      status: env.metaAppSecret
        ? /\s/.test(env.metaAppSecret)
          ? 'invalid'
          : 'configured'
        : 'missing',
      message: env.metaAppSecret
        ? /\s/.test(env.metaAppSecret)
          ? 'Configured, but contains unexpected whitespace.'
          : 'Meta App Secret is configured on the server.'
        : 'Meta App Secret is not configured. Instagram Unified Login remains disabled.',
      actionNeeded: env.metaAppSecret
        ? /\s/.test(env.metaAppSecret)
          ? 'Remove unexpected whitespace in Render Environment Variables.'
          : 'No action needed.'
        : 'Add META_APP_SECRET from Meta App Dashboard -> App settings -> Basic into Render.',
    },
    {
      name: 'META_LOGIN_CONFIG_ID',
      group: 'instagram',
      configured: Boolean(env.metaLoginConfigId),
      valid: metaConfigIdValid,
      status: env.metaLoginConfigId
        ? metaConfigIdValid
          ? 'configured'
          : 'invalid'
        : 'missing',
      message: env.metaLoginConfigId
        ? metaConfigIdValid
          ? 'Numeric Facebook Login for Business configuration ID is set.'
          : 'META_LOGIN_CONFIG_ID must be a numeric configuration ID.'
        : 'META_LOGIN_CONFIG_ID is not configured. Unified Login remains disabled.',
      actionNeeded: env.metaLoginConfigId
        ? metaConfigIdValid
          ? 'Ensure the configuration requests instagram_basic and instagram_manage_insights only.'
          : 'Copy the numeric Configuration ID from API setup with Unified login.'
        : 'Create a Unified Login configuration (SUAT, Instagram account asset, read-only permissions) and add its ID in Render.',
    },
    {
      name: 'META_REDIRECT_URI',
      group: 'instagram',
      configured: Boolean(env.metaRedirectUri),
      valid: metaRedirectValid,
      status: env.metaRedirectUri
        ? metaRedirectValid
          ? 'configured'
          : 'invalid'
        : 'optional_unset',
      message: env.metaRedirectUri
        ? metaRedirectValid
          ? 'Explicit Meta Unified Login redirect URI matches APP_URL and callback path.'
          : 'Configured redirect URI does not match APP_URL origin or /auth/callback/instagram path.'
        : 'Not set explicitly. Server derives /auth/callback/instagram automatically from APP_URL.',
      actionNeeded: env.metaRedirectUri
        ? metaRedirectValid
          ? 'Ensure this exact URI is registered in Facebook Login for Business Valid OAuth Redirect URIs.'
          : 'Set META_REDIRECT_URI to https://<your-domain>/auth/callback/instagram or unset it to derive from APP_URL.'
        : 'Register <APP_URL>/auth/callback/instagram under Facebook Login for Business settings in Meta Dashboard.',
    },
    {
      name: 'INSTAGRAM_API_VERSION',
      group: 'instagram',
      configured: Boolean(env.instagramApiVersion),
      valid: instagramVersionValid,
      status: env.instagramApiVersion
        ? instagramVersionValid
          ? 'configured'
          : 'invalid'
        : 'optional_unset',
      message: env.instagramApiVersion
        ? instagramVersionValid
          ? 'Meta Graph API version format is valid.'
          : 'INSTAGRAM_API_VERSION must match format vXX.0 (for example, v27.0).'
        : 'Defaults to v27.0.',
      actionNeeded: env.instagramApiVersion && !instagramVersionValid
        ? 'Set INSTAGRAM_API_VERSION to a supported version like v27.0 or remove it to use the default.'
        : 'No action needed.',
    },

    // Infrastructure
    {
      name: 'APP_URL',
      group: 'infrastructure',
      configured: Boolean(env.appUrl),
      valid: appUrlValid,
      status: env.appUrl ? (appUrlValid ? 'configured' : 'invalid') : 'missing',
      message: env.appUrl
        ? appUrlValid
          ? 'Canonical application origin is configured and valid.'
          : 'Configured APP_URL failed HTTPS/URL format validation.'
        : 'APP_URL is not configured.',
      actionNeeded: env.appUrl
        ? appUrlValid
          ? 'No action needed.'
          : 'Set APP_URL to your exact https:// origin with no trailing path.'
        : 'Set APP_URL to your exact production HTTPS origin in Render.',
    },
    {
      name: 'ALLOWED_HOSTS',
      group: 'infrastructure',
      configured: env.allowedHosts.length > 0,
      valid: hostsValid,
      status:
        env.allowedHosts.length > 0 ? (hostsValid ? 'configured' : 'invalid') : env.isProduction ? 'missing' : 'optional_unset',
      message:
        env.allowedHosts.length > 0
          ? hostsValid
            ? 'Explicit host allowlist is configured without wildcards.'
            : 'Host allowlist contains an invalid entry or wildcard.'
          : 'Host allowlist is not set.',
      actionNeeded:
        env.allowedHosts.length > 0
          ? hostsValid
            ? 'No action needed.'
            : 'Remove wildcards and protocols; use exact hostnames separated by commas.'
          : 'Set ALLOWED_HOSTS in Render to your exact production hostname.',
    },
    {
      name: 'ALLOWED_ORIGINS',
      group: 'infrastructure',
      configured: env.allowedOrigins.length > 0,
      valid: originsValid,
      status:
        env.allowedOrigins.length > 0 ? (originsValid ? 'configured' : 'invalid') : env.isProduction ? 'missing' : 'optional_unset',
      message:
        env.allowedOrigins.length > 0
          ? originsValid
            ? 'Explicit browser Origin allowlist is configured and valid.'
            : 'Origin allowlist contains an invalid entry or wildcard.'
          : 'Origin allowlist is not set.',
      actionNeeded:
        env.allowedOrigins.length > 0
          ? originsValid
            ? 'No action needed.'
            : 'Use exact https:// origins without wildcards or trailing paths.'
          : 'Set ALLOWED_ORIGINS in Render to your exact production https:// origin.',
    },
    {
      name: 'TOKEN_ENCRYPTION_KEYS',
      group: 'infrastructure',
      configured: Boolean(env.tokenEncryptionKeysRaw || env.tokenEncryptionKey),
      valid: keyRingValid,
      status: keyRingValid
        ? 'configured'
        : env.tokenEncryptionKeysRaw || env.tokenEncryptionKey
          ? 'invalid'
          : 'missing',
      message: keyRingValid
        ? env.tokenEncryptionKeysRaw
          ? 'Versioned AES-256-GCM encryption key ring is configured and valid.'
          : 'AES-256-GCM encryption is active via legacy TOKEN_ENCRYPTION_KEY.'
        : env.tokenEncryptionKeysRaw || env.tokenEncryptionKey
          ? 'Encryption key configuration failed validation.'
          : 'No persistent AES-256-GCM encryption key is configured.',
      actionNeeded: keyRingValid
        ? env.tokenEncryptionKeysRaw
          ? 'No action needed.'
          : 'Optional: migrate to versioned TOKEN_ENCRYPTION_KEYS for zero-downtime key rotation.'
        : 'Configure a valid 32-byte hex or base64 key via TOKEN_ENCRYPTION_KEYS in Render.',
    },
    {
      name: 'TOKEN_ENCRYPTION_ACTIVE_VERSION',
      group: 'infrastructure',
      configured: Boolean(env.tokenEncryptionActiveVersion),
      valid: env.tokenEncryptionActiveVersion ? keyRing.errors.length === 0 : null,
      status: env.tokenEncryptionActiveVersion
        ? keyRing.errors.length === 0
          ? 'configured'
          : 'invalid'
        : 'optional_unset',
      message: env.tokenEncryptionActiveVersion
        ? keyRing.errors.length === 0
          ? 'Active encryption key version matches a key in the ring.'
          : 'Active version label does not match any valid key entry.'
        : 'Not set explicitly; defaults to the first configured key entry.',
      actionNeeded: env.tokenEncryptionActiveVersion
        ? keyRing.errors.length === 0
          ? 'No action needed.'
          : 'Set TOKEN_ENCRYPTION_ACTIVE_VERSION to an existing version label inside TOKEN_ENCRYPTION_KEYS.'
        : 'Optional when using a single encryption key; set explicitly during rotation.',
    },
    {
      name: 'SIGNING_SECRET_KEY',
      group: 'infrastructure',
      configured: Boolean(env.signingSecretKey),
      valid: signingValid,
      status: env.signingSecretKey ? (signingValid ? 'configured' : 'invalid') : 'optional_unset',
      message: env.signingSecretKey
        ? signingValid
          ? 'Dedicated 32-byte signing key is configured separately from encryption keys.'
          : 'Signing key must be a valid 32-byte key distinct from encryption keys.'
        : 'Not set separately; using HKDF-derived signing key separated from AES encryption.',
      actionNeeded: env.signingSecretKey
        ? signingValid
          ? 'No action needed.'
          : 'Generate a distinct 32-byte hex/base64 key for SIGNING_SECRET_KEY.'
        : 'Optional recommended hardening: set a dedicated 32-byte SIGNING_SECRET_KEY in Render.',
    },
    {
      name: 'MONGODB_URI',
      group: 'infrastructure',
      configured: Boolean(env.mongodbUri),
      valid: mongoSchemeValid,
      status: env.mongodbUri ? (mongoSchemeValid ? 'configured' : 'invalid') : 'missing',
      message: env.mongodbUri
        ? mongoSchemeValid
          ? 'MongoDB connection string is configured with a valid scheme.'
          : 'MONGODB_URI must start with mongodb:// or mongodb+srv://.'
        : 'MONGODB_URI is not configured.',
      actionNeeded: env.mongodbUri
        ? mongoSchemeValid
          ? 'No action needed.'
          : 'Verify MONGODB_URI uses mongodb+srv:// or mongodb:// format in Render.'
        : 'Configure MONGODB_URI pointing to your MongoDB Atlas cluster in Render.',
    },
    {
      name: 'REDIS_URL',
      group: 'infrastructure',
      configured: Boolean(env.redisUrl),
      valid: redisSchemeValid,
      status: env.redisUrl ? (redisSchemeValid ? 'configured' : 'invalid') : 'optional_unset',
      message: env.redisUrl
        ? redisSchemeValid
          ? 'Redis connection string is configured with a valid scheme.'
          : 'REDIS_URL must start with redis:// or rediss://.'
        : 'REDIS_URL is not configured; distributed rate limiting is inactive.',
      actionNeeded: env.redisUrl
        ? redisSchemeValid
          ? 'No action needed.'
          : 'Verify REDIS_URL uses rediss:// (TLS) or redis:// format in Render.'
        : 'Add a TLS rediss:// REDIS_URL in Render for distributed rate limiting.',
    },
  ];
}

export function buildConfigDiagnostics(params: {
  env?: ServerEnv;
  connectedAccounts: ConnectedAccountDiagInput[];
  mongoStatus?: MongoConnectionStatus;
  redisStatus?: RedisConnectionStatus;
  liveYouTubeCheck?: {
    dataApiStatus: DiagnosticStatus;
    dataApiSummary: string;
    analyticsApiStatus: DiagnosticStatus;
    analyticsApiSummary: string;
  } | null;
  liveInstagramCheck?: {
    accountStatus: DiagnosticStatus;
    accountSummary: string;
    insightsStatus: DiagnosticStatus;
    insightsSummary: string;
  } | null;
}): ConfigDiagnosticsPayload {
  const env = params.env ?? getServerEnv();
  const mongoStatus = params.mongoStatus ?? getMongoConnectionStatus();
  const redisStatus = params.redisStatus ?? getRedisConnectionStatus();
  const envAudit = buildEnvVarAudit(env);
  const prodCheck = validateProductionEnv(env);
  const encryptionReady =
    parseEncryptionKeyRing(
      env.tokenEncryptionKeysRaw,
      env.tokenEncryptionKey,
      env.tokenEncryptionActiveVersion
    ).entries.length > 0 &&
    parseEncryptionKeyRing(
      env.tokenEncryptionKeysRaw,
      env.tokenEncryptionKey,
      env.tokenEncryptionActiveVersion
    ).errors.length === 0;

  const ytConn = params.connectedAccounts.find((a) => a.platform === 'youtube') || null;
  const ytCredsOk = Boolean(env.youtubeClientId && env.youtubeClientSecret);
  const ytRequiredScopeOk = ytConn
    ? ytConn.scopes.includes(ALLOWED_READONLY_SCOPES.youtube[0])
    : false;
  const ytAnalyticsScopeOk = ytConn
    ? ytConn.scopes.includes(ALLOWED_READONLY_SCOPES.youtube[1]) ||
      Boolean(ytConn.analyticsPermissionGranted)
    : false;

  const ytItems: DiagnosticSectionItem[] = [
    {
      id: 'yt_oauth',
      label: 'OAuth connection status',
      status: ytConn ? 'connected' : ytCredsOk && encryptionReady && env.appUrl ? 'disconnected' : 'missing',
      summary: ytConn
        ? `Connected to ${ytConn.accountLabel}.`
        : ytCredsOk && encryptionReady && env.appUrl
          ? 'Google OAuth credentials are ready. No YouTube channel connected in this session.'
          : 'Missing Google OAuth credentials, APP_URL, or encryption key.',
      actionNeeded: ytConn
        ? 'No action needed.'
        : ytCredsOk
          ? 'Click Connect YouTube to authorize read-only access.'
          : 'Set YOUTUBE_CLIENT_ID and YOUTUBE_CLIENT_SECRET in Render.',
    },
    {
      id: 'yt_data_api',
      label: 'YouTube Data API v3',
      status: params.liveYouTubeCheck
        ? params.liveYouTubeCheck.dataApiStatus
        : ytConn && ytRequiredScopeOk
          ? 'configured'
          : ytConn
            ? 'error'
            : 'disconnected',
      summary: params.liveYouTubeCheck
        ? params.liveYouTubeCheck.dataApiSummary
        : ytConn && ytRequiredScopeOk
          ? 'Required read-only channel scope granted. Run Verify live APIs to probe Google live.'
          : ytConn
            ? 'Missing youtube.readonly scope.'
            : 'Requires an active YouTube OAuth connection.',
      actionNeeded:
        params.liveYouTubeCheck?.dataApiStatus === 'error'
          ? 'Ensure YouTube Data API v3 is enabled in Google Cloud Console and reconnect if expired.'
          : ytConn
            ? 'Open YouTube Analytics or click Verify live APIs to confirm live responses.'
            : 'Connect a YouTube channel first.',
    },
    {
      id: 'yt_analytics_api',
      label: 'YouTube Analytics API',
      status: params.liveYouTubeCheck
        ? params.liveYouTubeCheck.analyticsApiStatus
        : ytConn && ytAnalyticsScopeOk
          ? 'configured'
          : ytConn
            ? 'error'
            : 'disconnected',
      summary: params.liveYouTubeCheck
        ? params.liveYouTubeCheck.analyticsApiSummary
        : ytConn && ytAnalyticsScopeOk
          ? 'Read-only yt-analytics.readonly scope granted. Run Verify live APIs to probe daily reports.'
          : ytConn
            ? 'Analytics permission (yt-analytics.readonly) was not granted during OAuth.'
            : 'Requires an active YouTube OAuth connection.',
      actionNeeded:
        ytConn && !ytAnalyticsScopeOk
          ? 'Reconnect YouTube and approve the YouTube Analytics read-only permission.'
          : params.liveYouTubeCheck?.analyticsApiStatus === 'error'
            ? 'Enable YouTube Analytics API in Google Cloud Console and verify test user access.'
            : 'No action needed.',
    },
    {
      id: 'yt_scopes',
      label: 'Required read-only scopes',
      status: ytConn
        ? ytRequiredScopeOk && ytAnalyticsScopeOk
          ? 'configured'
          : 'error'
        : 'disconnected',
      summary: ytConn
        ? ytRequiredScopeOk && ytAnalyticsScopeOk
          ? 'Both youtube.readonly and yt-analytics.readonly are granted.'
          : ytRequiredScopeOk
            ? 'Only youtube.readonly is granted; yt-analytics.readonly is missing.'
            : 'Required YouTube read-only scopes are missing.'
        : 'Scopes are verified once a YouTube channel connects.',
      actionNeeded:
        ytConn && (!ytRequiredScopeOk || !ytAnalyticsScopeOk)
          ? 'Reconnect YouTube and accept both read-only permissions.'
          : 'No action needed.',
    },
    {
      id: 'yt_sync',
      label: 'Last successful sync',
      status: ytConn?.lastSyncedAt ? 'configured' : ytConn ? 'disconnected' : 'missing',
      summary: ytConn?.lastSyncedAt
        ? `Last retrieved at ${ytConn.lastSyncedAt.toISOString()}.`
        : ytConn
          ? 'No completed analytics sync recorded yet for this connection.'
          : 'Connect a YouTube channel to record sync timestamps.',
      actionNeeded: ytConn?.lastSyncedAt ? 'No action needed.' : 'Open YouTube Analytics to trigger a live fetch.',
    },
  ];

  const igConn = params.connectedAccounts.find((a) => a.platform === 'instagram') || null;
  const igConfigIdValid = Boolean(
    env.metaLoginConfigId && META_LOGIN_CONFIG_ID_RE.test(env.metaLoginConfigId)
  );
  const igCredsOk = Boolean(env.metaAppId && env.metaAppSecret && igConfigIdValid);
  const igBasicScopeOk = igConn ? igConn.scopes.includes('instagram_basic') : false;
  const igInsightsScopeOk = igConn
    ? igConn.scopes.includes('instagram_manage_insights') ||
      Boolean(igConn.analyticsPermissionGranted)
    : false;

  const igItems: DiagnosticSectionItem[] = [
    {
      id: 'ig_oauth_config',
      label: 'OAuth configuration status',
      status: igCredsOk && encryptionReady && env.appUrl ? 'configured' : 'missing',
      summary:
        igCredsOk && encryptionReady && env.appUrl
          ? 'Meta Unified Login credentials, config_id, APP_URL, and encryption are configured.'
          : 'Instagram API with Unified Login is not fully configured on this server yet.',
      actionNeeded:
        igCredsOk && encryptionReady && env.appUrl
          ? 'Register <APP_URL>/auth/callback/instagram under Facebook Login for Business Valid OAuth Redirect URIs.'
          : 'Set META_APP_ID, META_APP_SECRET, and numeric META_LOGIN_CONFIG_ID (plus APP_URL and encryption keys) in Render.',
    },
    {
      id: 'ig_app_id',
      label: 'Meta App ID configuration',
      status: env.metaAppId ? 'configured' : 'missing',
      summary: env.metaAppId ? 'META_APP_ID is configured.' : 'META_APP_ID is missing.',
      actionNeeded: env.metaAppId
        ? 'No action needed.'
        : 'Add META_APP_ID from Meta App Dashboard -> App settings -> Basic.',
    },
    {
      id: 'ig_config_id',
      label: 'Unified Login configuration ID',
      status: igConfigIdValid ? 'configured' : env.metaLoginConfigId ? 'invalid' : 'missing',
      summary: igConfigIdValid
        ? 'Numeric META_LOGIN_CONFIG_ID is configured.'
        : env.metaLoginConfigId
          ? 'META_LOGIN_CONFIG_ID format is invalid.'
          : 'META_LOGIN_CONFIG_ID is missing.',
      actionNeeded: igConfigIdValid
        ? 'Verify the Meta config grants instagram_basic and instagram_manage_insights only.'
        : 'Set numeric META_LOGIN_CONFIG_ID from API setup with Unified login.',
    },
    {
      id: 'ig_permissions',
      label: 'API permission status',
      status: params.liveInstagramCheck
        ? params.liveInstagramCheck.insightsStatus
        : igConn
          ? igBasicScopeOk && igInsightsScopeOk
            ? 'configured'
            : 'error'
          : igCredsOk
            ? 'disconnected'
            : 'missing',
      summary: params.liveInstagramCheck
        ? params.liveInstagramCheck.insightsSummary
        : igConn
          ? igBasicScopeOk && igInsightsScopeOk
            ? 'Read-only instagram_basic and instagram_manage_insights scopes granted.'
            : 'Basic access present; instagram_manage_insights is missing or pending Meta App Review.'
          : 'Requires Unified Login credentials and an assigned Instagram Professional account in a Meta Business Portfolio.',
      actionNeeded: igConn && !igInsightsScopeOk
        ? 'Enable/approve instagram_manage_insights in your Meta Unified Login config and reconnect.'
        : params.liveInstagramCheck?.insightsStatus === 'error'
          ? 'Verify Meta App Review approval and Business Portfolio asset assignment.'
          : igCredsOk
            ? 'Connect an eligible Instagram Professional account via Unified Login.'
            : 'Configure Meta Unified Login credentials first.',
    },
    {
      id: 'ig_connection',
      label: 'Account connection status',
      status: params.liveInstagramCheck
        ? params.liveInstagramCheck.accountStatus
        : igConn
          ? 'connected'
          : 'disconnected',
      summary: params.liveInstagramCheck
        ? params.liveInstagramCheck.accountSummary
        : igConn
          ? `Connected to ${igConn.accountLabel}.`
          : 'No Instagram Professional account is connected in this session.',
      actionNeeded:
        params.liveInstagramCheck?.accountStatus === 'error'
          ? 'Reconnect via Meta Unified Login and verify your Business Portfolio assigns an Instagram account.'
          : igConn
            ? 'No action needed.'
            : igCredsOk
              ? 'Click Connect Instagram to authorize.'
              : 'Configure Meta Unified Login credentials in Render first.',
    },
    {
      id: 'ig_sync',
      label: 'Last successful sync',
      status: igConn?.lastSyncedAt ? 'configured' : 'disconnected',
      summary: igConn?.lastSyncedAt
        ? `Last retrieved at ${igConn.lastSyncedAt.toISOString()}.`
        : 'No completed Instagram insights sync recorded yet.',
      actionNeeded: igConn ? 'Open Instagram Analytics to fetch live insights.' : 'Connect an Instagram Professional account first.',
    },
  ];

  const infraItems: DiagnosticSectionItem[] = [
    {
      id: 'infra_mongo',
      label: 'MongoDB connection status',
      status:
        mongoStatus === 'connected'
          ? 'connected'
          : env.mongodbUri
            ? 'error'
            : 'missing',
      summary:
        mongoStatus === 'connected'
          ? 'Mongoose connection is active and ready.'
          : env.mongodbUri
            ? `MONGODB_URI is set, but database status is "${mongoStatus}".`
            : 'MONGODB_URI is not configured.',
      actionNeeded:
        mongoStatus === 'connected'
          ? 'No action needed.'
          : 'Verify MongoDB Atlas credentials, TLS settings, and Render IP allowlist.',
    },
    {
      id: 'infra_redis',
      label: 'Redis connection status',
      status:
        redisStatus === 'connected'
          ? 'connected'
          : redisStatus === 'not_configured'
            ? 'missing'
            : 'error',
      summary:
        redisStatus === 'connected'
          ? 'Redis client is connected for distributed rate limiting.'
          : redisStatus === 'not_configured'
            ? 'REDIS_URL is not configured; distributed rate limiting is inactive.'
            : `REDIS_URL is set, but client status is "${redisStatus}".`,
      actionNeeded:
        redisStatus === 'connected'
          ? 'No action needed.'
          : 'Verify your TLS rediss:// REDIS_URL and firewall settings in Render.',
    },
    {
      id: 'infra_encryption',
      label: 'Encryption configuration status',
      status: encryptionReady ? 'configured' : 'missing',
      summary: encryptionReady
        ? 'Persistent AES-256-GCM key ring is valid and active for token encryption.'
        : 'Persistent AES-256-GCM key ring is missing or invalid.',
      actionNeeded: encryptionReady
        ? 'No action needed.'
        : 'Set a valid 32-byte key in TOKEN_ENCRYPTION_KEYS in Render.',
    },
    {
      id: 'infra_env',
      label: 'Server environment status',
      status: !env.isProduction ? 'configured' : prodCheck.valid ? 'configured' : 'error',
      summary: !env.isProduction
        ? 'Running in non-production development mode.'
        : prodCheck.valid
          ? 'All required production environment validations passed.'
          : 'One or more production environment checks reported issues.',
      actionNeeded: !env.isProduction || prodCheck.valid
        ? 'No action needed.'
        : 'Review the flagged variables in the audit table below and update Render.',
    },
  ];

  const ytOverall: DiagnosticStatus = ytConn
    ? ytRequiredScopeOk && ytAnalyticsScopeOk && params.liveYouTubeCheck?.dataApiStatus !== 'error' && params.liveYouTubeCheck?.analyticsApiStatus !== 'error'
      ? 'connected'
      : 'error'
    : ytCredsOk && encryptionReady && env.appUrl
      ? 'disconnected'
      : 'missing';

  const igOverall: DiagnosticStatus = igConn
    ? igBasicScopeOk &&
      igInsightsScopeOk &&
      params.liveInstagramCheck?.accountStatus !== 'error' &&
      params.liveInstagramCheck?.insightsStatus !== 'error'
      ? 'connected'
      : 'error'
    : igCredsOk && encryptionReady && env.appUrl
      ? 'disconnected'
      : 'missing';

  const infraOverall: DiagnosticStatus =
    mongoStatus === 'connected' && encryptionReady && (!env.isProduction || prodCheck.valid)
      ? redisStatus === 'connected'
        ? 'connected'
        : 'configured'
      : 'error';

  return {
    ok: true,
    generatedAt: new Date().toISOString(),
    youtube: {
      overallStatus: ytOverall,
      connected: Boolean(ytConn),
      channelLabel: ytConn?.accountLabel || null,
      lastSyncedAt: ytConn?.lastSyncedAt ? ytConn.lastSyncedAt.toISOString() : null,
      items: ytItems,
    },
    instagram: {
      overallStatus: igOverall,
      connected: Boolean(igConn),
      accountLabel: igConn?.accountLabel || null,
      lastSyncedAt: igConn?.lastSyncedAt ? igConn.lastSyncedAt.toISOString() : null,
      items: igItems,
    },
    infrastructure: {
      overallStatus: infraOverall,
      items: infraItems,
    },
    envVariables: envAudit,
  };
}
