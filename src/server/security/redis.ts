import { Redis } from 'ioredis';
import { getServerEnv } from '../config/env.js';
import { logSecurityEvent } from './logger.js';

/**
 * Lazy Redis client manager for distributed rate limiting (and future BullMQ queues).
 *
 * Security invariants:
 * - Only connects when `REDIS_URL` is configured.
 * - Enables TLS automatically for `rediss://` URLs.
 * - Never logs `REDIS_URL`, credentials, or raw Redis error messages.
 * - Disables offline queue so outages fail fast instead of hanging HTTP requests.
 */

let redisClient: Redis | null = null;
let lastRedisErrorLogAt = 0;

// Atomic fixed-window counter with millisecond TTL.
// Returns [currentCount, pttlMs].
const RATE_LIMIT_LUA = `
local current = redis.call('INCR', KEYS[1])
if current == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
local ttl = redis.call('PTTL', KEYS[1])
if ttl < 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return { current, ttl }
`;

function logRedisErrorThrottled(reason: string) {
  const now = Date.now();
  if (now - lastRedisErrorLogAt < 10_000) return;
  lastRedisErrorLogAt = now;
  logSecurityEvent('warn', 'redis_error', { reason });
}

export function isRedisConfigured(): boolean {
  return Boolean(getServerEnv().redisUrl);
}

export function getRedisClient(): Redis | null {
  const { redisUrl } = getServerEnv();
  if (!redisUrl) return null;

  if (redisClient) return redisClient;

  const useTls = redisUrl.startsWith('rediss://');
  const client = new Redis(redisUrl, {
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    connectTimeout: 3000,
    commandTimeout: 2000,
    lazyConnect: false,
    ...(useTls ? { tls: { rejectUnauthorized: true } } : {}),
    retryStrategy(times) {
      if (times > 5) return 15_000;
      return Math.min(times * 500, 5000);
    },
  });

  client.on('error', () => {
    // Deliberately suppress raw error messages/hosts/credentials.
    logRedisErrorThrottled('connection_error');
  });

  redisClient = client;
  return client;
}

export async function incrementRedisRateLimit(
  key: string,
  windowMs: number
): Promise<{ count: number; ttlMs: number }> {
  const client = getRedisClient();
  if (!client) {
    throw new Error('Redis client is not configured.');
  }

  const res = (await client.eval(RATE_LIMIT_LUA, 1, key, String(windowMs))) as [number, number];
  const count = Number(res?.[0] ?? 1);
  const ttlMs = Math.max(1000, Number(res?.[1] ?? windowMs));
  return { count, ttlMs };
}

export async function disconnectRedis(): Promise<void> {
  if (!redisClient) return;
  const current = redisClient;
  redisClient = null;
  try {
    await current.quit();
  } catch {
    current.disconnect();
  }
}
