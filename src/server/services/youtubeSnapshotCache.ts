import {
  YouTubeApiError,
  type LatestYouTubeChannelSnapshot,
  type ObservedCounterChanges,
  type YouTubeDailyAnalyticsReport,
  type YouTubeVideoStatistics,
} from './youtubeAnalyticsService.js';

/**
 * Bounded, owner-scoped server-side cache and refresh throttle for YouTube API data.
 *
 * Security & honesty invariants:
 * - Cache keys ALWAYS include both `sessionOwnerId` and `accountId` so accounts never cross-leak.
 * - Never stores OAuth access tokens or refresh tokens.
 * - Preserves the original `fetchedAt` timestamp when serving cached or stale-fallback data.
 * - Never suppresses auth/permission errors (`token_expired`, `permission_denied`, `missing_permission`).
 * - Deltas computed between two Data API v3 snapshots are strictly labeled as `observedChanges`
 *   (observed counter changes), never as finalized or realtime YouTube views.
 */

export const LATEST_SNAPSHOT_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const MANUAL_REFRESH_COOLDOWN_MS = 60 * 1000; // 60 seconds per connected account
export const DAILY_REPORT_TTL_MS = 30 * 60 * 1000; // 30 minutes per (account, date range)
const MAX_LATEST_ENTRIES = 200;
const MAX_DAILY_ENTRIES = 600;

export type CacheStatus = 'fresh' | 'cache_hit' | 'stale_fallback' | 'throttled';

export interface CachedLatestSnapshotResult {
  snapshot: LatestYouTubeChannelSnapshot;
  cacheStatus: CacheStatus;
  stale: boolean;
  throttled: boolean;
  retryAfterSeconds: number;
  expiresAt: string;
  previousFetchedAt: string | null;
  channelObservedChanges: ObservedCounterChanges | null;
  refreshError: { code: string; message: string } | null;
}

export interface CachedDailyReportResult {
  report: YouTubeDailyAnalyticsReport;
  cacheStatus: CacheStatus;
  stale: boolean;
  throttled: boolean;
  retryAfterSeconds: number;
  expiresAt: string;
  refreshError: { code: string; message: string } | null;
}

interface CounterBaseline {
  fetchedAt: string;
  channel: {
    viewCount: number | null;
    subscriberCount: number | null;
    videoCount: number | null;
  };
  videos: Map<
    string,
    { viewCount: number | null; likeCount: number | null; commentCount: number | null }
  >;
}

interface LatestCacheEntry {
  snapshot: LatestYouTubeChannelSnapshot;
  fetchedAtMs: number;
  expiresAtMs: number;
  baselineForDeltas: CounterBaseline | null;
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

function computeDelta(curr: number | null, prev: number | null | undefined): number | null {
  if (typeof curr !== 'number' || typeof prev !== 'number') return null;
  if (!Number.isFinite(curr) || !Number.isFinite(prev)) return null;
  return curr - prev;
}

function extractBaseline(snapshot: LatestYouTubeChannelSnapshot): CounterBaseline {
  const videos = new Map<
    string,
    { viewCount: number | null; likeCount: number | null; commentCount: number | null }
  >();
  for (const v of snapshot.videos) {
    videos.set(v.videoId, {
      viewCount: v.viewCount,
      likeCount: v.likeCount,
      commentCount: v.commentCount,
    });
  }
  return {
    fetchedAt: snapshot.fetchedAt,
    channel: {
      viewCount: snapshot.channel.statistics.viewCount,
      subscriberCount: snapshot.channel.statistics.subscriberCount,
      videoCount: snapshot.channel.statistics.videoCount,
    },
    videos,
  };
}

function applyObservedChanges(
  fresh: LatestYouTubeChannelSnapshot,
  baseline: CounterBaseline | null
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

  const videosWithChanges: YouTubeVideoStatistics[] = fresh.videos.map((v) => {
    const prev = baseline.videos.get(v.videoId);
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

export class YouTubeSnapshotCache {
  private readonly latestEntries = new Map<string, LatestCacheEntry>();
  private readonly dailyEntries = new Map<string, DailyCacheEntry>();
  private readonly latestTtlMs: number;
  private readonly refreshCooldownMs: number;
  private readonly dailyTtlMs: number;
  private readonly nowFn: () => number;

  constructor(
    options: {
      latestTtlMs?: number;
      refreshCooldownMs?: number;
      dailyTtlMs?: number;
      nowFn?: () => number;
    } = {}
  ) {
    this.latestTtlMs = options.latestTtlMs ?? LATEST_SNAPSHOT_TTL_MS;
    this.refreshCooldownMs = options.refreshCooldownMs ?? MANUAL_REFRESH_COOLDOWN_MS;
    this.dailyTtlMs = options.dailyTtlMs ?? DAILY_REPORT_TTL_MS;
    this.nowFn = options.nowFn ?? Date.now;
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

  async getOrFetchLatest(
    params: {
      sessionOwnerId: string;
      accountId: string;
      maxVideos: number;
      forceRefresh?: boolean;
    },
    fetcher: () => Promise<LatestYouTubeChannelSnapshot>
  ): Promise<CachedLatestSnapshotResult> {
    const key = this.latestKey(params.sessionOwnerId, params.accountId, params.maxVideos);
    const now = this.nowFn();
    const existing = this.latestEntries.get(key);

    if (existing) {
      const elapsedMs = now - existing.fetchedAtMs;

      if (!params.forceRefresh && existing.expiresAtMs > now) {
        return {
          snapshot: existing.snapshot,
          cacheStatus: 'cache_hit',
          stale: false,
          throttled: false,
          retryAfterSeconds: 0,
          expiresAt: new Date(existing.expiresAtMs).toISOString(),
          previousFetchedAt: existing.baselineForDeltas?.fetchedAt || null,
          channelObservedChanges: existing.channelObservedChanges,
          refreshError: null,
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
          stale: existing.expiresAtMs <= now,
          throttled: true,
          retryAfterSeconds,
          expiresAt: new Date(existing.expiresAtMs).toISOString(),
          previousFetchedAt: existing.baselineForDeltas?.fetchedAt || null,
          channelObservedChanges: existing.channelObservedChanges,
          refreshError: null,
        };
      }
    }

    try {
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
      const expiresAtMs = fetchedAtMs + this.latestTtlMs;

      this.latestEntries.delete(key);
      enforceBound(this.latestEntries, MAX_LATEST_ENTRIES);
      this.latestEntries.set(key, {
        snapshot,
        fetchedAtMs,
        expiresAtMs,
        baselineForDeltas: previousBaseline,
        channelObservedChanges,
      });

      return {
        snapshot,
        cacheStatus: 'fresh',
        stale: false,
        throttled: false,
        retryAfterSeconds: 0,
        expiresAt: new Date(expiresAtMs).toISOString(),
        previousFetchedAt: previousBaseline?.fetchedAt || null,
        channelObservedChanges,
        refreshError: null,
      };
    } catch (err) {
      // Never mask authentication or permission failures with stale cache data.
      if (existing && isQuotaOrTransientError(err)) {
        return {
          snapshot: existing.snapshot,
          cacheStatus: 'stale_fallback',
          stale: true,
          throttled: false,
          retryAfterSeconds: 0,
          expiresAt: new Date(existing.expiresAtMs).toISOString(),
          previousFetchedAt: existing.baselineForDeltas?.fetchedAt || null,
          channelObservedChanges: existing.channelObservedChanges,
          refreshError: {
            code: err.code,
            message: err.message,
          },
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
    const existing = this.dailyEntries.get(key);

    if (existing) {
      const elapsedMs = now - existing.fetchedAtMs;

      if (!params.forceRefresh && existing.expiresAtMs > now) {
        return {
          report: existing.report,
          cacheStatus: 'cache_hit',
          stale: false,
          throttled: false,
          retryAfterSeconds: 0,
          expiresAt: new Date(existing.expiresAtMs).toISOString(),
          refreshError: null,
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
          stale: existing.expiresAtMs <= now,
          throttled: true,
          retryAfterSeconds,
          expiresAt: new Date(existing.expiresAtMs).toISOString(),
          refreshError: null,
        };
      }
    }

    try {
      const report = await fetcher();
      const fetchedAtMs = this.nowFn();
      const expiresAtMs = fetchedAtMs + this.dailyTtlMs;

      this.dailyEntries.delete(key);
      enforceBound(this.dailyEntries, MAX_DAILY_ENTRIES);
      this.dailyEntries.set(key, {
        report,
        fetchedAtMs,
        expiresAtMs,
      });

      return {
        report,
        cacheStatus: 'fresh',
        stale: false,
        throttled: false,
        retryAfterSeconds: 0,
        expiresAt: new Date(expiresAtMs).toISOString(),
        refreshError: null,
      };
    } catch (err) {
      if (existing && isQuotaOrTransientError(err)) {
        return {
          report: existing.report,
          cacheStatus: 'stale_fallback',
          stale: true,
          throttled: false,
          retryAfterSeconds: 0,
          expiresAt: new Date(existing.expiresAtMs).toISOString(),
          refreshError: {
            code: err.code,
            message: err.message,
          },
        };
      }
      throw err;
    }
  }

  /**
   * Clears cached entries belonging strictly to a disconnected account.
   */
  invalidateAccount(sessionOwnerId: string, accountId?: string): void {
    const prefix = accountId ? `${sessionOwnerId}:${accountId}:` : `${sessionOwnerId}:`;
    for (const k of Array.from(this.latestEntries.keys())) {
      if (k.startsWith(prefix)) this.latestEntries.delete(k);
    }
    for (const k of Array.from(this.dailyEntries.keys())) {
      if (k.startsWith(prefix)) this.dailyEntries.delete(k);
    }
  }
}

export const youtubeSnapshotCache = new YouTubeSnapshotCache();
