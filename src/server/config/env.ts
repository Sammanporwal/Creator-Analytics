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
}

export function getServerEnv(): ServerEnv {
  const nodeEnv = process.env.NODE_ENV || 'development';
  const rawPort = Number(process.env.PORT || '3000');

  return {
    nodeEnv,
    isProduction: nodeEnv === 'production',
    port: Number.isFinite(rawPort) && rawPort > 0 ? rawPort : 3000,
    appUrl: (process.env.APP_URL || '').trim().replace(/\/+$/, ''),
    mongodbUri: (process.env.MONGODB_URI || '').trim(),
    redisUrl: (process.env.REDIS_URL || '').trim(),
    tokenEncryptionKey: (process.env.TOKEN_ENCRYPTION_KEY || '').trim(),
    youtubeApiKey: (process.env.YOUTUBE_API_KEY || '').trim(),
    youtubeClientId: (process.env.YOUTUBE_CLIENT_ID || '').trim(),
    youtubeClientSecret: (process.env.YOUTUBE_CLIENT_SECRET || '').trim(),
    instagramAppId: (process.env.INSTAGRAM_APP_ID || '').trim(),
    instagramAppSecret: (process.env.INSTAGRAM_APP_SECRET || '').trim(),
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
      configured: Boolean(env.tokenEncryptionKey),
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
