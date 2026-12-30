/**
 * Reusable backend resilience primitives:
 * - Bounded exponential backoff retry with full jitter for transient HTTP/network failures.
 * - Single-flight request coalescing to prevent duplicate upstream API calls under concurrency.
 *
 * Security invariants:
 * - Never retries client auth/permission/validation errors (400, 401, 403, 404).
 * - Caps Retry-After delays strictly so upstream headers cannot stall request handlers.
 * - Never retains rejected promises in SingleFlightMap.
 */

export interface RetryOptions {
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  jitterRatio?: number;
  sleepFn?: (ms: number) => Promise<void>;
  randomFn?: () => number;
  shouldRetryStatus?: (status: number) => boolean;
  shouldRetryError?: (err: unknown) => boolean;
}

const DEFAULT_RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504]);

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function isTransientHttpStatus(status: number): boolean {
  return DEFAULT_RETRYABLE_STATUSES.has(status);
}

/**
 * Parses a numeric Retry-After header (seconds) into milliseconds capped safely.
 * Returns null if missing or non-numeric.
 */
export function parseRetryAfterMs(headerValue: string | null | undefined, maxCapMs = 5_000): number | null {
  if (!headerValue || typeof headerValue !== 'string') return null;
  const trimmed = headerValue.trim();
  if (!/^\d{1,5}$/.test(trimmed)) return null;
  const seconds = Number(trimmed);
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  return Math.min(seconds * 1000, maxCapMs);
}

export function computeBackoffDelayMs(
  attempt: number,
  options: {
    baseDelayMs: number;
    maxDelayMs: number;
    jitterRatio: number;
    randomFn: () => number;
    retryAfterMs?: number | null;
  }
): number {
  if (typeof options.retryAfterMs === 'number' && options.retryAfterMs > 0) {
    return Math.min(options.retryAfterMs, options.maxDelayMs);
  }
  const exp = Math.min(options.maxDelayMs, options.baseDelayMs * Math.pow(2, Math.max(0, attempt)));
  const jitterSpread = Math.max(0, Math.min(1, options.jitterRatio));
  const factor = 1 - jitterSpread + options.randomFn() * jitterSpread;
  return Math.max(10, Math.round(exp * factor));
}

export async function withHttpRetry<T extends { status: number; retryAfterHeader?: string | null }>(
  operation: (attempt: number) => Promise<T>,
  options: RetryOptions = {}
): Promise<{ result: T; attempts: number }> {
  const maxRetries = Math.max(0, Math.min(3, Math.trunc(options.maxRetries ?? 2)));
  const baseDelayMs = Math.max(10, Math.trunc(options.baseDelayMs ?? 150));
  const maxDelayMs = Math.max(baseDelayMs, Math.trunc(options.maxDelayMs ?? 2_000));
  const jitterRatio = options.jitterRatio ?? 0.35;
  const sleepFn = options.sleepFn ?? defaultSleep;
  const randomFn = options.randomFn ?? Math.random;
  const shouldRetryStatus = options.shouldRetryStatus ?? isTransientHttpStatus;
  const shouldRetryError =
    options.shouldRetryError ??
    ((err: unknown) => {
      if (err instanceof Error) {
        return err.name === 'AbortError' || err.name === 'TypeError' || err.name === 'FetchError';
      }
      return false;
    });

  let lastErr: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const result = await operation(attempt);
      if (!shouldRetryStatus(result.status) || attempt === maxRetries) {
        return { result, attempts: attempt + 1 };
      }
      const retryAfterMs = parseRetryAfterMs(result.retryAfterHeader, maxDelayMs);
      const delayMs = computeBackoffDelayMs(attempt, {
        baseDelayMs,
        maxDelayMs,
        jitterRatio,
        randomFn,
        retryAfterMs,
      });
      await sleepFn(delayMs);
    } catch (err) {
      lastErr = err;
      if (!shouldRetryError(err) || attempt === maxRetries) {
        throw err;
      }
      const delayMs = computeBackoffDelayMs(attempt, {
        baseDelayMs,
        maxDelayMs,
        jitterRatio,
        randomFn,
      });
      await sleepFn(delayMs);
    }
  }

  throw lastErr ?? new Error('Retry operation exhausted.');
}

/**
 * In-flight request coalescing map (single-flight).
 * Concurrent callers for the same cache key share a single upstream Promise.
 */
export class SingleFlightMap {
  private readonly inflight = new Map<string, Promise<unknown>>();

  get size(): number {
    return this.inflight.size;
  }

  has(key: string): boolean {
    return this.inflight.has(key);
  }

  async run<T>(key: string, fn: () => Promise<T>): Promise<{ value: T; coalesced: boolean }> {
    const existing = this.inflight.get(key) as Promise<T> | undefined;
    if (existing) {
      const value = await existing;
      return { value, coalesced: true };
    }

    const promise = Promise.resolve().then(fn);
    this.inflight.set(key, promise);
    try {
      const value = await promise;
      return { value, coalesced: false };
    } finally {
      if (this.inflight.get(key) === promise) {
        this.inflight.delete(key);
      }
    }
  }
}
