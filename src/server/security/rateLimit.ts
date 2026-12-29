import type { Request, Response, NextFunction } from 'express';
import { logSecurityEvent } from './logger.js';
import { clientLogKey, resolveClientIp } from './requestGuard.js';

/**
 * Bounded in-memory sliding-window rate limiter with trusted-proxy IP resolution
 * and structured violation logging.
 *
 * Production note: back with Redis (e.g. rate-limiter-flexible or Redis Lua script)
 * when scaling horizontally across multiple server instances or behind Cloudflare.
 */

interface RateBucket {
  count: number;
  resetAt: number;
}

interface RateLimiterOptions {
  name: string;
  windowMs: number;
  max: number;
  keyGenerator?: (req: Request) => string;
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

function pruneStore(store: Map<string, RateBucket>, now: number) {
  if (store.size < MAX_BUCKETS_PER_LIMITER) return;
  for (const [k, bucket] of store.entries()) {
    if (bucket.resetAt <= now) {
      store.delete(k);
    }
  }
  if (store.size >= MAX_BUCKETS_PER_LIMITER) {
    const excess = store.size - MAX_BUCKETS_PER_LIMITER + 500;
    let removed = 0;
    for (const k of store.keys()) {
      store.delete(k);
      removed += 1;
      if (removed >= excess) break;
    }
  }
}

export function createRateLimiter(options: RateLimiterOptions) {
  const store = getStore(options.name);
  const keyFn = options.keyGenerator || resolveClientIp;

  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    pruneStore(store, now);

    const key = keyFn(req);
    const existing = store.get(key);

    if (!existing || existing.resetAt <= now) {
      store.set(key, { count: 1, resetAt: now + options.windowMs });
      res.setHeader('X-RateLimit-Limit', String(options.max));
      res.setHeader('X-RateLimit-Remaining', String(Math.max(0, options.max - 1)));
      res.setHeader('X-RateLimit-Reset', String(Math.ceil((now + options.windowMs) / 1000)));
      next();
      return;
    }

    existing.count += 1;
    const remaining = Math.max(0, options.max - existing.count);
    res.setHeader('X-RateLimit-Limit', String(options.max));
    res.setHeader('X-RateLimit-Remaining', String(remaining));
    res.setHeader('X-RateLimit-Reset', String(Math.ceil(existing.resetAt / 1000)));

    if (existing.count > options.max) {
      const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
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
  };
}
