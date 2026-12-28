/**
 * Typed server-side environment loader.
 * Credentials are strictly read from process.env and never hardcoded.
 */

export interface ServerEnv {
  nodeEnv: string;
  isProduction: boolean;
  port: number;
  appUrl: string;
  mongodbUri: string;
  redisUrl: string;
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
    youtubeOAuth: {
      provider: 'YouTube Data & Analytics API',
      configured: Boolean(env.youtubeClientId && env.youtubeClientSecret),
    },
    instagramOAuth: {
      provider: 'Instagram Graph API',
      configured: Boolean(env.instagramAppId && env.instagramAppSecret),
    },
  };
}
