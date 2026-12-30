import { sha256Hex } from '../security/crypto.js';
import { logSecurityEvent } from '../security/logger.js';
import {
  delRedisKeys,
  getRedisJson,
  setRedisJson,
  type RedisCacheClient,
} from '../security/redis.js';
import { SingleFlightMap } from '../utils/resilience.js';
import {
  YouTubeApiError,
  type LatestYouTubeChannelSnapshot,
  type ObservedCounterChanges,
  type YouTubeDailyAnalyticsReport,
  type YouTubeVideoStatistics,
} from './youtubeAnalyticsService.js';

/**
 * Bounded, owner-scoped hybrid cache (Memory + Redis read/write-through) with
 * single-flight request deduplication, manual refresh cooldown, and safe
 * stale-while-revalidate support for YouTube API data.
 *
 * Security & honesty invariants:
 * - Cache keys ALWAYS scope by both `sessionOwnerId` and `accountId` (hashed in Redis keys).
 * - Never stores OAuth access tokens or refresh tokens.
 * - Preserves the original `fetchedAt` timestamp when serving cached or stale data.
 * - Never suppresses auth/permission errors (`token_expired`, `permission_denied`, `missing_permission`).
 * - Deltas between Data API v3 snapshots are strictly labeled as `observedChanges`, never realtime views.
 */

export const LATEST_SNAPSHOT_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const LATEST_STALE_MAX_AGE_MS = 24 * 60 * 60 * 1000; // keep stale fallback in Redis up to 24h
export const MANUAL_REFRESH_COOLDOWN_MS = 60 * 1000; // 60 seconds per connected account
export const DAILY_REPORT_TTL_MS = 30 * 60 * 1000; // 30 minutes per (account, date range)
export const DAILY_STALE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_LATEST_ENTRIES = 200;
const MAX_DAILY_ENTRIES = 600;

export type CacheStatus = 'fresh' | 'cache_hit' | 'stale_fallback' | 'throttled';
export type CacheLayer = 'upstream' | 'memory' | 'redis';

export interface CachedLatestSnapshotResult {
  snapshot: LatestYouTubeChannelSnapshot;
  cacheStatus: CacheStatus;
  cacheLayer: CacheLayer;
  stale: boolean;
  throttled: boolean;
  retryAfterSeconds: number;
  ageSeconds: number;
  expiresAt: string;
  previousFetchedAt: string | null;
  channelObservedChanges: ObservedCounterChanges | null;
  refreshError: { code: string; message: string } | null;
  backgroundRefreshTriggered: boolean;
  coalesced: boolean;
}

export interface CachedDailyReportResult {
  report: YouTubeDailyAnalyticsReport;
  cacheStatus: CacheStatus;
  cacheLayer: CacheLayer;
  stale: boolean;
  throttled: boolean;
  retryAfterSeconds: number;
  ageSeconds: number;
  expiresAt: string;
  refreshError: { code: string; message: string } | null;
  backgroundRefreshTriggered: boolean;
  coalesced: boolean;
}

interface SerializedCounterBaseline {
  fetchedAt: string;
  channel: {
    viewCount: number | null;
    subscriberCount: number | null;
    videoCount: number | null;
  };
  videos: Array<
    [string, { viewCount: number | null; likeCount: number | null; commentCount: number | null }]
  >;
}

interface LatestCacheEntry {
  snapshot: LatestYouTubeChannelSnapshot;
  fetchedAtMs: number;
  expiresAtMs: number;
  baselineForDeltas: SerializedCounterBaseline | null;
  channelObservedChanges: ObservedCounterChanges | null;
}

interface DailyCacheEntry {
  report: YouTubeDailyAnalyticsReport;
  fetchedAtMs: number;
  expiresAtMs: number;
}

function isQuotaOrTransientError(err: unknown): err is YouTubeApiError {
  return (
    err instanceof YouTubeApiError &&
    (err.code === 'quota_exceeded' || err.code === 'api_unavailable')
  );
}

function logBackgroundRefreshFailure(endpoint: 'latest_snapshot' | 'daily_analytics', err: unknown) {
  if (err instanceof YouTubeApiError) {
    logSecurityEvent('warn', 'youtube_api_error', {
      endpoint,
      phase: 'background_revalidate',
      category: err.code,
      httpStatus: err.httpStatus,
    });
    return;
  }
  logSecurityEvent('warn', 'youtube_api_error', {
    endpoint,
    phase: 'background_revalidate',
    category: 'api_unavailable',
    errorName: err instanceof Error ? err.name : 'UnknownError',
  });
}

function computeDelta(curr: number | null, prev: number | null | undefined): number | null {
  if (typeof curr !== 'number' || typeof prev !== 'number') return null;
  if (!Number.isFinite(curr) || !Number.isFinite(prev)) return null;
  return curr - prev;
}

function computeAgeSeconds(fetchedAtIso: string, nowMs: number): number {
  const ts = Date.parse(fetchedAtIso);
  if (!Number.isFinite(ts)) return 0;
  return Math.max(0, Math.floor((nowMs - ts) / 1000));
}

function extractBaseline(snapshot: LatestYouTubeChannelSnapshot): SerializedCounterBaseline {
  return {
    fetchedAt: snapshot.fetchedAt,
    channel: {
      viewCount: snapshot.channel.statistics.viewCount,
      subscriberCount: snapshot.channel.statistics.subscriberCount,
      videoCount: snapshot.channel.statistics.videoCount,
    },
    videos: snapshot.videos.map((v) => [
      v.videoId,
      { viewCount: v.viewCount, likeCount: v.likeCount, commentCount: v.commentCount },
    ]),
  };
}

function applyObservedChanges(
  fresh: LatestYouTubeChannelSnapshot,
  baseline: SerializedCounterBaseline | null
): {
  snapshot: LatestYouTubeChannelSnapshot;
  channelObservedChanges: ObservedCounterChanges | null;
} {
  if (!baseline) {
    return {
      snapshot: {
        ...fresh,
        videos: fresh.videos.map((v) => ({ ...v, observedChanges: null })),
      },
      channelObservedChanges: null,
    };
  }

  const prevVideos = new Map(baseline.videos);
  const videosWithChanges: YouTubeVideoStatistics[] = fresh.videos.map((v) => {
    const prev = prevVideos.get(v.videoId);
    if (!prev) {
      return { ...v, observedChanges: null };
    }
    return {
      ...v,
      observedChanges: {
        previousFetchedAt: baseline.fetchedAt,
        viewDelta: computeDelta(v.viewCount, prev.viewCount),
        likeDelta: computeDelta(v.likeCount, prev.likeCount),
        commentDelta: computeDelta(v.commentCount, prev.commentCount),
      },
    };
  });

  const channelObservedChanges: ObservedCounterChanges = {
    previousFetchedAt: baseline.fetchedAt,
    viewDelta: computeDelta(fresh.channel.statistics.viewCount, baseline.channel.viewCount),
    likeDelta: null,
    commentDelta: null,
  };

  return {
    snapshot: {
      ...fresh,
      videos: videosWithChanges,
    },
    channelObservedChanges,
  };
}

function enforceBound<K, V>(map: Map<K, V>, maxEntries: number) {
  if (map.size < maxEntries) return;
  const oldestKey = map.keys().next().value;
  if (oldestKey !== undefined) {
    map.delete(oldestKey);
  }
}

export interface YouTubeSnapshotCacheOptions {
  latestTtlMs?: number;
  latestStaleMaxAgeMs?: number;
  refreshCooldownMs?: number;
  dailyTtlMs?: number;
  dailyStaleMaxAgeMs?: number;
  nowFn?: () => number;
  redisClient?: RedisCacheClient | null;
  enableRedis?: boolean;
}

export class YouTubeSnapshotCache {
  private readonly latestEntries = new Map<string, LatestCacheEntry>();
  private readonly dailyEntries = new Map<string, DailyCacheEntry>();
  private readonly accountRedisKeys = new Map<string, Set<string>>();
  private readonly singleFlight = new SingleFlightMap();
  private readonly latestTtlMs: number;
  private readonly latestStaleMaxAgeMs: number;
  private readonly refreshCooldownMs: number;
  private readonly dailyTtlMs: number;
  private readonly dailyStaleMaxAgeMs: number;
  private readonly nowFn: () => number;
  private readonly redisClient?: RedisCacheClient | null;
  private readonly enableRedis: boolean;

  constructor(options: YouTubeSnapshotCacheOptions = {}) {
    this.latestTtlMs = options.latestTtlMs ?? LATEST_SNAPSHOT_TTL_MS;
    this.latestStaleMaxAgeMs = options.latestStaleMaxAgeMs ?? LATEST_STALE_MAX_AGE_MS;
    this.refreshCooldownMs = options.refreshCooldownMs ?? MANUAL_REFRESH_COOLDOWN_MS;
    this.dailyTtlMs = options.dailyTtlMs ?? DAILY_REPORT_TTL_MS;
    this.dailyStaleMaxAgeMs = options.dailyStaleMaxAgeMs ?? DAILY_STALE_MAX_AGE_MS;
    this.nowFn = options.nowFn ?? Date.now;
    this.redisClient = options.redisClient;
    this.enableRedis = options.enableRedis ?? true;
  }

  private ownerKeyPrefix(sessionOwnerId: string, accountId?: string): string {
    return accountId ? `${sessionOwnerId}:${accountId}:` : `${sessionOwnerId}:`;
  }

  private latestKey(sessionOwnerId: string, accountId: string, maxVideos: number): string {
    return `${sessionOwnerId}:${accountId}:v:${maxVideos}`;
  }

  private dailyKey(
    sessionOwnerId: string,
    accountId: string,
    startDate: string,
    endDate: string
  ): string {
    return `${sessionOwnerId}:${accountId}:d:${startDate}:${endDate}`;
  }

  private toRedisKey(localKey: string): string {
    return `cp:yt:v1:${sha256Hex(localKey).slice(0, 32)}`;
  }

  private trackRedisKey(sessionOwnerId: string, accountId: string, redisKey: string) {
    const scope = this.ownerKeyPrefix(sessionOwnerId, accountId);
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

  private async readLatest(
    key: string
  ): Promise<{ entry: LatestCacheEntry; layer: 'memory' | 'redis' } | null> {
    const mem = this.latestEntries.get(key);
    if (mem) {
      return { entry: mem, layer: 'memory' };
    }
    if (!this.enableRedis) return null;
    const fromRedis = await getRedisJson<LatestCacheEntry>(this.toRedisKey(key), this.redisClient);
    if (fromRedis && fromRedis.snapshot && typeof fromRedis.fetchedAtMs === 'number') {
      enforceBound(this.latestEntries, MAX_LATEST_ENTRIES);
      this.latestEntries.set(key, fromRedis);
      return { entry: fromRedis, layer: 'redis' };
    }
    return null;
  }

  private async readDaily(
    key: string
  ): Promise<{ entry: DailyCacheEntry; layer: 'memory' | 'redis' } | null> {
    const mem = this.dailyEntries.get(key);
    if (mem) {
      return { entry: mem, layer: 'memory' };
    }
    if (!this.enableRedis) return null;
    const fromRedis = await getRedisJson<DailyCacheEntry>(this.toRedisKey(key), this.redisClient);
    if (fromRedis && fromRedis.report && typeof fromRedis.fetchedAtMs === 'number') {
      enforceBound(this.dailyEntries, MAX_DAILY_ENTRIES);
      this.dailyEntries.set(key, fromRedis);
      return { entry: fromRedis, layer: 'redis' };
    }
    return null;
  }

  private async storeLatest(
    sessionOwnerId: string,
    accountId: string,
    key: string,
    entry: LatestCacheEntry
  ) {
    this.latestEntries.delete(key);
    enforceBound(this.latestEntries, MAX_LATEST_ENTRIES);
    this.latestEntries.set(key, entry);

    if (this.enableRedis) {
      const rKey = this.toRedisKey(key);
      this.trackRedisKey(sessionOwnerId, accountId, rKey);
      await setRedisJson(rKey, entry, this.latestStaleMaxAgeMs, this.redisClient);
    }
  }

  private async storeDaily(
    sessionOwnerId: string,
    accountId: string,
    key: string,
    entry: DailyCacheEntry
  ) {
    this.dailyEntries.delete(key);
    enforceBound(this.dailyEntries, MAX_DAILY_ENTRIES);
    this.dailyEntries.set(key, entry);

    if (this.enableRedis) {
      const rKey = this.toRedisKey(key);
      this.trackRedisKey(sessionOwnerId, accountId, rKey);
      await setRedisJson(rKey, entry, this.dailyStaleMaxAgeMs, this.redisClient);
    }
  }

  private refreshLatestUpstream(
    sessionOwnerId: string,
    accountId: string,
    key: string,
    existing: LatestCacheEntry | null,
    fetcher: () => Promise<LatestYouTubeChannelSnapshot>
  ): Promise<{ value: LatestCacheEntry; coalesced: boolean }> {
    return this.singleFlight.run(`yt:latest:${key}`, async () => {
      const rawFresh = await fetcher();
      const fetchedAtMs = this.nowFn();
      const normalizedFresh: LatestYouTubeChannelSnapshot = {
        ...rawFresh,
        fetchedAt: rawFresh.fetchedAt || new Date(fetchedAtMs).toISOString(),
      };

      const previousBaseline = existing ? extractBaseline(existing.snapshot) : null;
      const { snapshot, channelObservedChanges } = applyObservedChanges(
        normalizedFresh,
        previousBaseline
      );
      const entry: LatestCacheEntry = {
        snapshot,
        fetchedAtMs,
        expiresAtMs: fetchedAtMs + this.latestTtlMs,
        baselineForDeltas: previousBaseline,
        channelObservedChanges,
      };
      await this.storeLatest(sessionOwnerId, accountId, key, entry);
      return entry;
    });
  }

  private refreshDailyUpstream(
    sessionOwnerId: string,
    accountId: string,
    key: string,
    fetcher: () => Promise<YouTubeDailyAnalyticsReport>
  ): Promise<{ value: DailyCacheEntry; coalesced: boolean }> {
    return this.singleFlight.run(`yt:daily:${key}`, async () => {
      const report = await fetcher();
      const fetchedAtMs = this.nowFn();
      const entry: DailyCacheEntry = {
        report,
        fetchedAtMs,
        expiresAtMs: fetchedAtMs + this.dailyTtlMs,
      };
      await this.storeDaily(sessionOwnerId, accountId, key, entry);
      return entry;
    });
  }

  async getOrFetchLatest(
    params: {
      sessionOwnerId: string;
      accountId: string;
      maxVideos: number;
      forceRefresh?: boolean;
      allowBackgroundRevalidate?: boolean;
    },
    fetcher: () => Promise<LatestYouTubeChannelSnapshot>
  ): Promise<CachedLatestSnapshotResult> {
    const key = this.latestKey(params.sessionOwnerId, params.accountId, params.maxVideos);
    const now = this.nowFn();
    const cached = await this.readLatest(key);
    const existing = cached?.entry ?? null;
    const layer = cached?.layer ?? 'memory';

    if (existing) {
      const elapsedMs = now - existing.fetchedAtMs;

      if (!params.forceRefresh && existing.expiresAtMs > now) {
        return {
          snapshot: existing.snapshot,
          cacheStatus: 'cache_hit',
          cacheLayer: layer,
          stale: false,
          throttled: false,
          retryAfterSeconds: 0,
          ageSeconds: computeAgeSeconds(existing.snapshot.fetchedAt, now),
          expiresAt: new Date(existing.expiresAtMs).toISOString(),
          previousFetchedAt: existing.baselineForDeltas?.fetchedAt || null,
          channelObservedChanges: existing.channelObservedChanges,
          refreshError: null,
          backgroundRefreshTriggered: false,
          coalesced: false,
        };
      }

      if (params.forceRefresh && elapsedMs < this.refreshCooldownMs) {
        const retryAfterSeconds = Math.max(
          1,
          Math.ceil((this.refreshCooldownMs - elapsedMs) / 1000)
        );
        return {
          snapshot: existing.snapshot,
          cacheStatus: 'throttled',
          cacheLayer: layer,
          stale: existing.expiresAtMs <= now,
          throttled: true,
          retryAfterSeconds,
          ageSeconds: computeAgeSeconds(existing.snapshot.fetchedAt, now),
          expiresAt: new Date(existing.expiresAtMs).toISOString(),
          previousFetchedAt: existing.baselineForDeltas?.fetchedAt || null,
          channelObservedChanges: existing.channelObservedChanges,
          refreshError: null,
          backgroundRefreshTriggered: false,
          coalesced: false,
        };
      }

      // Non-blocking stale-while-revalidate for expired non-forced reads within max stale age.
      if (
        !params.forceRefresh &&
        params.allowBackgroundRevalidate &&
        existing.expiresAtMs <= now &&
        elapsedMs < this.latestStaleMaxAgeMs
      ) {
        const flightKey = `yt:latest:${key}`;
        const alreadyRefreshing = this.singleFlight.has(flightKey);
        if (!alreadyRefreshing) {
          void this.refreshLatestUpstream(
            params.sessionOwnerId,
            params.accountId,
            key,
            existing,
            fetcher
          ).catch((err) => {
            logBackgroundRefreshFailure('latest_snapshot', err);
          });
        }
        return {
          snapshot: existing.snapshot,
          cacheStatus: 'stale_fallback',
          cacheLayer: layer,
          stale: true,
          throttled: false,
          retryAfterSeconds: 0,
          ageSeconds: computeAgeSeconds(existing.snapshot.fetchedAt, now),
          expiresAt: new Date(existing.expiresAtMs).toISOString(),
          previousFetchedAt: existing.baselineForDeltas?.fetchedAt || null,
          channelObservedChanges: existing.channelObservedChanges,
          refreshError: null,
          backgroundRefreshTriggered: true,
          coalesced: alreadyRefreshing,
        };
      }
    }

    try {
      const { value: entry, coalesced } = await this.refreshLatestUpstream(
        params.sessionOwnerId,
        params.accountId,
        key,
        existing,
        fetcher
      );
      return {
        snapshot: entry.snapshot,
        cacheStatus: 'fresh',
        cacheLayer: 'upstream',
        stale: false,
        throttled: false,
        retryAfterSeconds: 0,
        ageSeconds: computeAgeSeconds(entry.snapshot.fetchedAt, this.nowFn()),
        expiresAt: new Date(entry.expiresAtMs).toISOString(),
        previousFetchedAt: entry.baselineForDeltas?.fetchedAt || null,
        channelObservedChanges: entry.channelObservedChanges,
        refreshError: null,
        backgroundRefreshTriggered: false,
        coalesced,
      };
    } catch (err) {
      // Never mask authentication or permission failures with stale cache data.
      if (existing && isQuotaOrTransientError(err)) {
        return {
          snapshot: existing.snapshot,
          cacheStatus: 'stale_fallback',
          cacheLayer: layer,
          stale: true,
          throttled: false,
          retryAfterSeconds: 0,
          ageSeconds: computeAgeSeconds(existing.snapshot.fetchedAt, this.nowFn()),
          expiresAt: new Date(existing.expiresAtMs).toISOString(),
          previousFetchedAt: existing.baselineForDeltas?.fetchedAt || null,
          channelObservedChanges: existing.channelObservedChanges,
          refreshError: {
            code: err.code,
            message: err.message,
          },
          backgroundRefreshTriggered: false,
          coalesced: false,
        };
      }
      throw err;
    }
  }

  async getOrFetchDaily(
    params: {
      sessionOwnerId: string;
      accountId: string;
      startDate: string;
      endDate: string;
      forceRefresh?: boolean;
      allowBackgroundRevalidate?: boolean;
    },
    fetcher: () => Promise<YouTubeDailyAnalyticsReport>
  ): Promise<CachedDailyReportResult> {
    const key = this.dailyKey(
      params.sessionOwnerId,
      params.accountId,
      params.startDate,
      params.endDate
    );
    const now = this.nowFn();
    const cached = await this.readDaily(key);
    const existing = cached?.entry ?? null;
    const layer = cached?.layer ?? 'memory';

    if (existing) {
      const elapsedMs = now - existing.fetchedAtMs;

      if (!params.forceRefresh && existing.expiresAtMs > now) {
        return {
          report: existing.report,
          cacheStatus: 'cache_hit',
          cacheLayer: layer,
          stale: false,
          throttled: false,
          retryAfterSeconds: 0,
          ageSeconds: computeAgeSeconds(existing.report.fetchedAt, now),
          expiresAt: new Date(existing.expiresAtMs).toISOString(),
          refreshError: null,
          backgroundRefreshTriggered: false,
          coalesced: false,
        };
      }

      if (params.forceRefresh && elapsedMs < this.refreshCooldownMs) {
        const retryAfterSeconds = Math.max(
          1,
          Math.ceil((this.refreshCooldownMs - elapsedMs) / 1000)
        );
        return {
          report: existing.report,
          cacheStatus: 'throttled',
          cacheLayer: layer,
          stale: existing.expiresAtMs <= now,
          throttled: true,
          retryAfterSeconds,
          ageSeconds: computeAgeSeconds(existing.report.fetchedAt, now),
          expiresAt: new Date(existing.expiresAtMs).toISOString(),
          refreshError: null,
          backgroundRefreshTriggered: false,
          coalesced: false,
        };
      }

      if (
        !params.forceRefresh &&
        params.allowBackgroundRevalidate &&
        existing.expiresAtMs <= now &&
        elapsedMs < this.dailyStaleMaxAgeMs
      ) {
        const flightKey = `yt:daily:${key}`;
        const alreadyRefreshing = this.singleFlight.has(flightKey);
        if (!alreadyRefreshing) {
          void this.refreshDailyUpstream(
            params.sessionOwnerId,
            params.accountId,
            key,
            fetcher
          ).catch((err) => {
            logBackgroundRefreshFailure('daily_analytics', err);
          });
        }
        return {
          report: existing.report,
          cacheStatus: 'stale_fallback',
          cacheLayer: layer,
          stale: true,
          throttled: false,
          retryAfterSeconds: 0,
          ageSeconds: computeAgeSeconds(existing.report.fetchedAt, now),
          expiresAt: new Date(existing.expiresAtMs).toISOString(),
          refreshError: null,
          backgroundRefreshTriggered: true,
          coalesced: alreadyRefreshing,
        };
      }
    }

    try {
      const { value: entry, coalesced } = await this.refreshDailyUpstream(
        params.sessionOwnerId,
        params.accountId,
        key,
        fetcher
      );
      return {
        report: entry.report,
        cacheStatus: 'fresh',
        cacheLayer: 'upstream',
        stale: false,
        throttled: false,
        retryAfterSeconds: 0,
        ageSeconds: computeAgeSeconds(entry.report.fetchedAt, this.nowFn()),
        expiresAt: new Date(entry.expiresAtMs).toISOString(),
        refreshError: null,
        backgroundRefreshTriggered: false,
        coalesced,
      };
    } catch (err) {
      if (existing && isQuotaOrTransientError(err)) {
        return {
          report: existing.report,
          cacheStatus: 'stale_fallback',
          cacheLayer: layer,
          stale: true,
          throttled: false,
          retryAfterSeconds: 0,
          ageSeconds: computeAgeSeconds(existing.report.fetchedAt, this.nowFn()),
          expiresAt: new Date(existing.expiresAtMs).toISOString(),
          refreshError: {
            code: err.code,
            message: err.message,
          },
          backgroundRefreshTriggered: false,
          coalesced: false,
        };
      }
      throw err;
    }
  }

  /**
   * Clears cached entries (both memory and Redis) belonging strictly to a disconnected account.
   */
  invalidateAccount(sessionOwnerId: string, accountId?: string): void {
    const prefix = this.ownerKeyPrefix(sessionOwnerId, accountId);
    const redisKeysToDelete: string[] = [];

    for (const k of Array.from(this.latestEntries.keys())) {
      if (k.startsWith(prefix)) {
        this.latestEntries.delete(k);
        redisKeysToDelete.push(this.toRedisKey(k));
      }
    }
    for (const k of Array.from(this.dailyEntries.keys())) {
      if (k.startsWith(prefix)) {
        this.dailyEntries.delete(k);
        redisKeysToDelete.push(this.toRedisKey(k));
      }
    }
    for (const [scope, keySet] of Array.from(this.accountRedisKeys.entries())) {
      if (scope.startsWith(prefix)) {
        for (const rKey of keySet) {
          redisKeysToDelete.push(rKey);
        }
        this.accountRedisKeys.delete(scope);
      }
    }

    if (this.enableRedis && redisKeysToDelete.length > 0) {
      void delRedisKeys(Array.from(new Set(redisKeysToDelete)), this.redisClient);
    }
  }
}

export const youtubeSnapshotCache = new YouTubeSnapshotCache();
