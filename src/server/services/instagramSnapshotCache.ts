import { sha256Hex } from '../security/crypto.js';
import {
  delRedisKeys,
  getRedisJson,
  setRedisJson,
  type RedisCacheClient,
} from '../security/redis.js';
import { SingleFlightMap } from '../utils/resilience.js';
import {
  InstagramApiError,
  type ConnectedInstagramAccount,
  type InstagramDailyInsightsReport,
  type InstagramMediaItem,
} from './instagramAnalyticsService.js';

/**
 * Owner-scoped hybrid cache (Memory + Redis) with single-flight coalescing
 * and safe stale-on-quota fallback for Meta Graph API Instagram analytics.
 */

export const IG_ACCOUNT_TTL_MS = 10 * 60 * 1000;
export const IG_DAILY_TTL_MS = 30 * 60 * 1000;
export const IG_MEDIA_TTL_MS = 15 * 60 * 1000;
const MAX_CACHE_ENTRIES = 300;
const STALE_RETENTION_MS = 12 * 60 * 60 * 1000;

interface CacheEnvelope<T> {
  data: T;
  fetchedAtMs: number;
  expiresAtMs: number;
}

export interface InstagramCachedResult<T> {
  data: T;
  cacheStatus: 'fresh' | 'cache_hit' | 'stale_fallback';
  cacheLayer: 'upstream' | 'memory' | 'redis';
  stale: boolean;
  ageSeconds: number;
  expiresAt: string;
  refreshError: { code: string; message: string } | null;
}

function isTransientIgError(err: unknown): err is InstagramApiError {
  return (
    err instanceof InstagramApiError &&
    (err.code === 'quota_exceeded' || err.code === 'api_unavailable')
  );
}

export class InstagramSnapshotCache {
  private readonly entries = new Map<string, CacheEnvelope<unknown>>();
  private readonly accountRedisKeys = new Map<string, Set<string>>();
  private readonly singleFlight = new SingleFlightMap();
  private readonly nowFn: () => number;
  private readonly redisClient?: RedisCacheClient | null;
  private readonly enableRedis: boolean;

  constructor(
    options: {
      nowFn?: () => number;
      redisClient?: RedisCacheClient | null;
      enableRedis?: boolean;
    } = {}
  ) {
    this.nowFn = options.nowFn ?? Date.now;
    this.redisClient = options.redisClient;
    this.enableRedis = options.enableRedis ?? true;
  }

  private toRedisKey(localKey: string): string {
    return `cp:ig:v1:${sha256Hex(localKey).slice(0, 32)}`;
  }

  private trackRedisKey(scope: string, redisKey: string) {
    let set = this.accountRedisKeys.get(scope);
    if (!set) {
      if (this.accountRedisKeys.size >= 500) {
        const first = this.accountRedisKeys.keys().next().value;
        if (first) this.accountRedisKeys.delete(first);
      }
      set = new Set();
      this.accountRedisKeys.set(scope, set);
    }
    set.add(redisKey);
  }

  private async getOrFetch<T>(
    sessionOwnerId: string,
    accountId: string,
    suffix: string,
    ttlMs: number,
    forceRefresh: boolean,
    fetcher: () => Promise<T>
  ): Promise<InstagramCachedResult<T>> {
    const scope = `${sessionOwnerId}:${accountId}:`;
    const localKey = `${scope}${suffix}`;
    const now = this.nowFn();

    let existing = this.entries.get(localKey) as CacheEnvelope<T> | undefined;
    let layer: 'memory' | 'redis' = 'memory';

    if (!existing && this.enableRedis) {
      const fromRedis = await getRedisJson<CacheEnvelope<T>>(
        this.toRedisKey(localKey),
        this.redisClient
      );
      if (fromRedis && typeof fromRedis.fetchedAtMs === 'number') {
        existing = fromRedis;
        layer = 'redis';
        this.entries.set(localKey, fromRedis);
      }
    }

    if (existing && !forceRefresh && existing.expiresAtMs > now) {
      return {
        data: existing.data,
        cacheStatus: 'cache_hit',
        cacheLayer: layer,
        stale: false,
        ageSeconds: Math.max(0, Math.floor((now - existing.fetchedAtMs) / 1000)),
        expiresAt: new Date(existing.expiresAtMs).toISOString(),
        refreshError: null,
      };
    }

    try {
      const { value } = await this.singleFlight.run(`ig:${localKey}`, async () => {
        const data = await fetcher();
        const fetchedAtMs = this.nowFn();
        const envelope: CacheEnvelope<T> = {
          data,
          fetchedAtMs,
          expiresAtMs: fetchedAtMs + ttlMs,
        };
        if (this.entries.size >= MAX_CACHE_ENTRIES) {
          const oldest = this.entries.keys().next().value;
          if (oldest) this.entries.delete(oldest);
        }
        this.entries.set(localKey, envelope);
        if (this.enableRedis) {
          const rKey = this.toRedisKey(localKey);
          this.trackRedisKey(scope, rKey);
          await setRedisJson(rKey, envelope, STALE_RETENTION_MS, this.redisClient);
        }
        return envelope;
      });

      return {
        data: value.data,
        cacheStatus: 'fresh',
        cacheLayer: 'upstream',
        stale: false,
        ageSeconds: 0,
        expiresAt: new Date(value.expiresAtMs).toISOString(),
        refreshError: null,
      };
    } catch (err) {
      if (existing && isTransientIgError(err)) {
        return {
          data: existing.data,
          cacheStatus: 'stale_fallback',
          cacheLayer: layer,
          stale: true,
          ageSeconds: Math.max(0, Math.floor((this.nowFn() - existing.fetchedAtMs) / 1000)),
          expiresAt: new Date(existing.expiresAtMs).toISOString(),
          refreshError: { code: err.code, message: err.message },
        };
      }
      throw err;
    }
  }

  getOrFetchAccount(
    params: { sessionOwnerId: string; accountId: string; forceRefresh?: boolean },
    fetcher: () => Promise<ConnectedInstagramAccount>
  ) {
    return this.getOrFetch(
      params.sessionOwnerId,
      params.accountId,
      'account',
      IG_ACCOUNT_TTL_MS,
      Boolean(params.forceRefresh),
      fetcher
    );
  }

  getOrFetchDaily(
    params: {
      sessionOwnerId: string;
      accountId: string;
      startDate: string;
      endDate: string;
      forceRefresh?: boolean;
    },
    fetcher: () => Promise<InstagramDailyInsightsReport>
  ) {
    return this.getOrFetch(
      params.sessionOwnerId,
      params.accountId,
      `daily:${params.startDate}:${params.endDate}`,
      IG_DAILY_TTL_MS,
      Boolean(params.forceRefresh),
      fetcher
    );
  }

  getOrFetchMedia(
    params: {
      sessionOwnerId: string;
      accountId: string;
      limit: number;
      forceRefresh?: boolean;
    },
    fetcher: () => Promise<{ items: InstagramMediaItem[]; fetchedAt: string }>
  ) {
    return this.getOrFetch(
      params.sessionOwnerId,
      params.accountId,
      `media:${params.limit}`,
      IG_MEDIA_TTL_MS,
      Boolean(params.forceRefresh),
      fetcher
    );
  }

  invalidateAccount(sessionOwnerId: string, accountId?: string): void {
    const prefix = accountId ? `${sessionOwnerId}:${accountId}:` : `${sessionOwnerId}:`;
    const redisKeys: string[] = [];

    for (const k of Array.from(this.entries.keys())) {
      if (k.startsWith(prefix)) {
        this.entries.delete(k);
        redisKeys.push(this.toRedisKey(k));
      }
    }
    for (const [scope, set] of Array.from(this.accountRedisKeys.entries())) {
      if (scope.startsWith(prefix)) {
        for (const rKey of set) redisKeys.push(rKey);
        this.accountRedisKeys.delete(scope);
      }
    }
    if (this.enableRedis && redisKeys.length > 0) {
      void delRedisKeys(Array.from(new Set(redisKeys)), this.redisClient);
    }
  }
}

export const instagramSnapshotCache = new InstagramSnapshotCache();
