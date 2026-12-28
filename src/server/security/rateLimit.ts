import type { Request, Response, NextFunction } from 'express';

/**
 * Lightweight bounded in-memory sliding-window rate limiter.
 * Suitable for single-instance preview and development.
 *
 * Production note: replace with a Redis-backed limiter (e.g. rate-limiter-flexible
 * or Upstash/Redis Lua script) before scaling across multiple server instances.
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
  // If still full after pruning expired entries, drop oldest entries (insertion order).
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
  const keyFn =
    options.keyGenerator ||
    ((req: Request) => {
      const forwarded = req.headers['x-forwarded-for'];
      if (typeof forwarded === 'string' && forwarded.trim()) {
        return forwarded.split(',')[0].trim();
      }
      return req.ip || req.socket.remoteAddress || 'unknown';
    });

  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    pruneStore(store, now);

    const key = keyFn(req);
    const existing = store.get(key);

    if (!existing || existing.resetAt <= now) {
      store.set(key, { count: 1, resetAt: now + options.windowMs });
      res.setHeader('X-RateLimit-Limit', String(options.max));
      res.setHeader('X-RateLimit-Remaining', String(Math.max(0, options.max - 1)));
      next();
      return;
    }

    existing.count += 1;
    const remaining = Math.max(0, options.max - existing.count);
    res.setHeader('X-RateLimit-Limit', String(options.max));
    res.setHeader('X-RateLimit-Remaining', String(remaining));

    if (existing.count > options.max) {
      const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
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
