import type { Request, Response, NextFunction } from 'express';
import { getServerEnv } from '../config/env.js';
import { logSecurityEvent } from './logger.js';
import { incrementRedisRateLimit, isRedisConfigured } from './redis.js';
import { clientLogKey, resolveClientIp } from './requestGuard.js';

/**
 * Distributed Redis-backed rate limiter with safe outage handling.
 *
 * Behavior:
 * - When `REDIS_URL` is configured (or an injected backend is supplied), uses atomic Redis counters
 *   shared across all server instances.
 * - On Redis outage:
 *   - Sensitive/destructive/auth limiters (`failClosed: true`) return `503 Service Unavailable`
 *     with zero internal Redis error details.
 *   - Non-sensitive read limiters (`failClosed: false`) degrade safely to a bounded local limiter
 *     that NEVER evicts active attacker buckets (rejects new unknown buckets if saturated).
 * - In local development/preview when `REDIS_URL` is unset, uses the bounded local limiter.
 */

export interface RateLimitBackend {
  increment(key: string, windowMs: number): Promise<{ count: number; ttlMs: number }>;
}

interface RateBucket {
  count: number;
  resetAt: number;
}

export interface RateLimiterOptions {
  name: string;
  windowMs: number;
  max: number;
  failClosed?: boolean;
  keyGenerator?: (req: Request) => string;
  backend?: RateLimitBackend;
  isDistributed?: () => boolean;
}

const MAX_BUCKETS_PER_LIMITER = 5000;
const stores = new Map<string, Map<string, RateBucket>>();

function getStore(name: string): Map<string, RateBucket> {
  let store = stores.get(name);
  if (!store) {
    store = new Map<string, RateBucket>();
    stores.set(name, store);
  }
  return store;
}

function pruneExpired(store: Map<string, RateBucket>, now: number) {
  if (store.size < MAX_BUCKETS_PER_LIMITER) return;
  for (const [k, bucket] of store.entries()) {
    if (bucket.resetAt <= now) {
      store.delete(k);
    }
  }
}

function consumeMemoryBucket(
  store: Map<string, RateBucket>,
  key: string,
  windowMs: number,
  now: number
): { count: number; ttlMs: number; saturated: boolean } {
  pruneExpired(store, now);
  const existing = store.get(key);

  if (existing && existing.resetAt > now) {
    existing.count += 1;
    return {
      count: existing.count,
      ttlMs: Math.max(1, existing.resetAt - now),
      saturated: false,
    };
  }

  // Do NOT evict active attacker buckets when full — refuse new keys conservatively instead.
  if (store.size >= MAX_BUCKETS_PER_LIMITER) {
    return { count: Number.MAX_SAFE_INTEGER, ttlMs: 30_000, saturated: true };
  }

  store.set(key, { count: 1, resetAt: now + windowMs });
  return { count: 1, ttlMs: windowMs, saturated: false };
}

const defaultRedisBackend: RateLimitBackend = {
  increment: incrementRedisRateLimit,
};

function applyHeadersAndCheckLimit(
  req: Request,
  res: Response,
  next: NextFunction,
  options: RateLimiterOptions,
  count: number,
  ttlMs: number
) {
  const remaining = Math.max(0, options.max - count);
  const resetEpoch = Math.ceil((Date.now() + ttlMs) / 1000);
  res.setHeader('X-RateLimit-Limit', String(options.max));
  res.setHeader('X-RateLimit-Remaining', String(remaining));
  res.setHeader('X-RateLimit-Reset', String(resetEpoch));

  if (count > options.max) {
    const retryAfterSec = Math.max(1, Math.ceil(ttlMs / 1000));
    res.setHeader('Retry-After', String(retryAfterSec));
    logSecurityEvent(
      'warn',
      'rate_limit_exceeded',
      {
        limiter: options.name,
        path: req.originalUrl.split('?')[0],
        method: req.method,
        retryAfterSec,
      },
      clientLogKey(req)
    );
    res.status(429).json({
      ok: false,
      error: 'Too many requests. Please wait a moment and try again.',
      retryAfterSeconds: retryAfterSec,
    });
    return;
  }

  next();
}

export function createRateLimiter(options: RateLimiterOptions) {
  const store = getStore(options.name);
  const keyFn = options.keyGenerator || resolveClientIp;
  const backend = options.backend || defaultRedisBackend;
  const checkDistributed = options.isDistributed || isRedisConfigured;

  return async (req: Request, res: Response, next: NextFunction) => {
    const clientKey = keyFn(req);
    const redisKey = `cp:rl:${options.name}:${clientKey}`;

    if (checkDistributed()) {
      try {
        const { count, ttlMs } = await backend.increment(redisKey, options.windowMs);
        applyHeadersAndCheckLimit(req, res, next, options, count, ttlMs);
        return;
      } catch (err) {
        const reason =
          err instanceof Error && err.name === 'RedisNotReadyError'
            ? 'client_not_ready'
            : 'operation_failed';
        const shouldFailClosed =
          options.failClosed ?? getServerEnv().isProduction;

        if (shouldFailClosed) {
          logSecurityEvent(
            'warn',
            'redis_outage_fail_closed',
            { limiter: options.name, path: req.originalUrl.split('?')[0], reason },
            clientLogKey(req)
          );
          res.setHeader('Retry-After', '30');
          res.status(503).json({
            ok: false,
            error: 'Service temporarily unavailable. Please try again shortly.',
          });
          return;
        }

        logSecurityEvent('warn', 'redis_outage_fallback', {
          limiter: options.name,
          path: req.originalUrl.split('?')[0],
          reason,
        });
      }
    }

    const mem = consumeMemoryBucket(store, clientKey, options.windowMs, Date.now());
    if (mem.saturated) {
      res.setHeader('Retry-After', '30');
      res.status(429).json({
        ok: false,
        error: 'Too many requests. Please wait a moment and try again.',
      });
      return;
    }

    applyHeadersAndCheckLimit(req, res, next, options, mem.count, mem.ttlMs);
  };
}
