import { z } from 'zod';
import { logSecurityEvent } from '../security/logger.js';
import { withHttpRetry } from '../utils/resilience.js';
import type { FetchLike } from './youtubeOAuthService.js';

/**
 * Official YouTube Data API v3 & YouTube Analytics API client.
 *
 * Rules:
 * - Strictly server-side using verified `accessToken` bound to `channel==MINE`.
 * - Never trusts frontend-supplied channel IDs for ownership.
 * - Never returns placeholder or fabricated numbers.
 * - Validates all external API responses with Zod and maps errors to safe categories.
 */

const YOUTUBE_CHANNELS_ENDPOINT = 'https://www.googleapis.com/youtube/v3/channels';
const YOUTUBE_PLAYLIST_ITEMS_ENDPOINT = 'https://www.googleapis.com/youtube/v3/playlistItems';
const YOUTUBE_VIDEOS_ENDPOINT = 'https://www.googleapis.com/youtube/v3/videos';
const YOUTUBE_ANALYTICS_REPORTS_ENDPOINT = 'https://youtubeanalytics.googleapis.com/v2/reports';
const API_TIMEOUT_MS = 10_000;
const YOUTUBE_VIDEO_BATCH_SIZE = 50; // Official Data API v3 max IDs per videos.list request
const MAX_PLAYLIST_PAGES = 2; // Cap at 100 items max per snapshot to protect API quota
const MAX_PLAYLIST_PAGE_SIZE = 50;
const VIDEO_ID_RE = /^[A-Za-z0-9_-]{6,32}$/;
const PLAYLIST_ID_RE = /^[A-Za-z0-9_-]{6,64}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DATE_RANGE_DAYS = 366;

export type YouTubeApiErrorCode =
  | 'token_expired'
  | 'permission_denied'
  | 'missing_permission'
  | 'quota_exceeded'
  | 'channel_not_found'
  | 'report_unavailable'
  | 'invalid_date_range'
  | 'api_unavailable';

export class YouTubeApiError extends Error {
  public readonly code: YouTubeApiErrorCode;
  public readonly httpStatus: number;

  constructor(code: YouTubeApiErrorCode, safeMessage: string, httpStatus = 502) {
    super(safeMessage);
    this.name = 'YouTubeApiError';
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export interface AuthenticatedYouTubeChannel {
  channelId: string;
  title: string;
  customUrl: string | null;
  thumbnailUrl: string | null;
  publishedAt: string | null;
  hiddenSubscriberCount: boolean;
  uploadsPlaylistId: string | null;
  statistics: {
    viewCount: number | null;
    subscriberCount: number | null;
    videoCount: number | null;
  };
}

export interface ObservedCounterChanges {
  previousFetchedAt: string;
  viewDelta: number | null;
  likeDelta: number | null;
  commentDelta: number | null;
}

export interface YouTubeVideoStatistics {
  videoId: string;
  title: string;
  publishedAt: string | null;
  thumbnailUrl: string | null;
  durationIso: string | null;
  durationSeconds: number | null;
  privacyStatus: string | null;
  viewCount: number | null;
  likeCount: number | null;
  commentCount: number | null;
  observedChanges: ObservedCounterChanges | null;
}

export interface LatestYouTubeChannelSnapshot {
  fetchedAt: string;
  channel: AuthenticatedYouTubeChannel;
  videos: YouTubeVideoStatistics[];
  pagination: {
    requestedLimit: number;
    discoveredCount: number;
    returnedCount: number;
    pagesFetched: number;
    hasMore: boolean;
  };
  realtimeLimitationNote: string;
}

export const YOUTUBE_REALTIME_LIMITATION_NOTE =
  "YouTube Studio's 60-minute and 48-hour realtime reports are not available via official public APIs. Data API v3 counters below represent latest cumulative lifetime totals, and any delta shown is strictly an observed change between two fetched snapshots.";

export interface YouTubeDailyAnalyticsRow {
  date: string;
  views: number;
  estimatedMinutesWatched: number;
  averageViewDurationSeconds: number;
  likes: number;
  comments: number;
  subscribersGained: number;
  subscribersLost: number;
}

export const YOUTUBE_REPORTING_TIMEZONE = 'America/Los_Angeles';
export const YOUTUBE_REPORTING_DELAY_NOTE =
  'YouTube Analytics reports daily metrics in Pacific Time (PT). Recent dates are commonly delayed 24–72 hours, and days with no finalized activity may be omitted by Google.';

export interface YouTubeDailyAnalyticsReport {
  startDate: string;
  endDate: string;
  earliestReturnedDate: string | null;
  latestReturnedDate: string | null;
  requestedDays: number;
  returnedDays: number;
  missingDays: number;
  reportingTimezone: string;
  reportingDelayNote: string;
  fetchedAt: string;
  metricsAvailable: boolean;
  rows: YouTubeDailyAnalyticsRow[];
}

/**
 * Returns the equal-length UTC date window immediately preceding `[startDate, endDate]`.
 * Example: `2026-04-08..2026-04-14` (7 days) -> `2026-04-01..2026-04-07` (7 days).
 */
export function buildPreviousUtcDateRange(
  startDate: string,
  endDate: string
): { startDate: string; endDate: string } {
  const dayMs = 24 * 60 * 60 * 1000;
  const startMs = Date.parse(`${startDate}T00:00:00Z`);
  const endMs = Date.parse(`${endDate}T00:00:00Z`);
  const lengthDays = Math.max(1, Math.floor((endMs - startMs) / dayMs) + 1);
  const prevEndMs = startMs - dayMs;
  const prevStartMs = prevEndMs - (lengthDays - 1) * dayMs;
  return {
    startDate: new Date(prevStartMs).toISOString().slice(0, 10),
    endDate: new Date(prevEndMs).toISOString().slice(0, 10),
  };
}

export function buildUtcDateRange(
  days: number,
  referenceDate: Date = new Date()
): { startDate: string; endDate: string } {
  const clampedDays = Math.max(1, Math.min(MAX_DATE_RANGE_DAYS, Math.trunc(days)));
  const end = new Date(
    Date.UTC(referenceDate.getUTCFullYear(), referenceDate.getUTCMonth(), referenceDate.getUTCDate() - 1)
  );
  const start = new Date(end.getTime() - (clampedDays - 1) * 24 * 60 * 60 * 1000);
  return {
    startDate: start.toISOString().slice(0, 10),
    endDate: end.toISOString().slice(0, 10),
  };
}

function parseOptionalCount(raw: string | undefined): number | null {
  if (raw === undefined || raw === '') return null;
  const num = Number(raw);
  return Number.isFinite(num) && num >= 0 ? Math.trunc(num) : null;
}

function safeHttpsThumbnail(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

const googleApiErrorSchema = z.object({
  error: z
    .object({
      code: z.number().optional(),
      errors: z
        .array(
          z.object({
            reason: z.string().optional(),
          })
        )
        .optional(),
      status: z.string().optional(),
    })
    .optional(),
});

function classifyGoogleApiError(
  status: number,
  body: unknown,
  context: 'channels' | 'analytics'
): YouTubeApiError {
  const parsed = googleApiErrorSchema.safeParse(body);
  const reasons = parsed.success
    ? (parsed.data.error?.errors || []).map((e) => e.reason || '').filter(Boolean)
    : [];

  if (status === 401) {
    return new YouTubeApiError(
      'token_expired',
      'Your YouTube authorization has expired. Please reconnect your channel.',
      401
    );
  }
  if (
    status === 429 ||
    reasons.some((r) => /quotaExceeded|rateLimitExceeded|userRateLimitExceeded/i.test(r))
  ) {
    return new YouTubeApiError(
      'quota_exceeded',
      'YouTube API quota limit reached. Please try again later.',
      429
    );
  }
  if (
    status === 403 &&
    reasons.some((r) => /insufficientPermissions|forbidden|accessNotConfigured/i.test(r))
  ) {
    return new YouTubeApiError(
      context === 'analytics' ? 'missing_permission' : 'permission_denied',
      context === 'analytics'
        ? 'YouTube Analytics permission is missing. Reconnect and grant read-only analytics access.'
        : 'YouTube read permission is unavailable for this account.',
      403
    );
  }
  if (status === 403) {
    return new YouTubeApiError(
      context === 'analytics' ? 'missing_permission' : 'permission_denied',
      'Access to the requested YouTube resource was denied by Google.',
      403
    );
  }
  if (context === 'analytics' && (status === 400 || status === 404)) {
    return new YouTubeApiError(
      'report_unavailable',
      'YouTube Analytics report is not available for the selected date range.',
      404
    );
  }
  if (context === 'channels' && status === 404) {
    return new YouTubeApiError(
      'channel_not_found',
      'No YouTube channel was found for the authorized Google account.',
      404
    );
  }
  return new YouTubeApiError(
    'api_unavailable',
    'Unable to retrieve YouTube data right now. Please try again shortly.',
    502
  );
}

const channelResponseSchema = z.object({
  items: z
    .array(
      z.object({
        id: z.string().min(2).max(120),
        snippet: z
          .object({
            title: z.string().min(1).max(200),
            customUrl: z.string().max(120).optional(),
            publishedAt: z.string().max(64).optional(),
            thumbnails: z
              .object({
                high: z.object({ url: z.string().optional() }).optional(),
                medium: z.object({ url: z.string().optional() }).optional(),
                default: z.object({ url: z.string().optional() }).optional(),
              })
              .optional(),
          })
          .optional(),
        contentDetails: z
          .object({
            relatedPlaylists: z
              .object({
                uploads: z.string().max(64).optional(),
              })
              .optional(),
          })
          .optional(),
        statistics: z
          .object({
            viewCount: z.string().optional(),
            subscriberCount: z.string().optional(),
            videoCount: z.string().optional(),
            hiddenSubscriberCount: z.boolean().optional(),
          })
          .optional(),
      })
    )
    .optional(),
});

async function fetchJsonWithTimeout(
  fetchFn: FetchLike,
  url: string,
  accessToken: string
): Promise<{ ok: boolean; status: number; data: unknown }> {
  const { result } = await withHttpRetry(
    async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), API_TIMEOUT_MS);
      try {
        const resp = await fetchFn(url, {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            Accept: 'application/json',
          },
          signal: controller.signal,
        });
        const data = await resp.json().catch(() => null);
        return {
          ok: resp.ok,
          status: resp.status,
          data,
          retryAfterHeader: resp.headers?.get?.('retry-after') ?? null,
        };
      } finally {
        clearTimeout(timer);
      }
    },
    { maxRetries: 2, baseDelayMs: 150, maxDelayMs: 1_500 }
  );
  return { ok: result.ok, status: result.status, data: result.data };
}

export async function fetchAuthenticatedYouTubeChannel(
  accessToken: string,
  fetchFn: FetchLike = fetch
): Promise<AuthenticatedYouTubeChannel> {
  const url = new URL(YOUTUBE_CHANNELS_ENDPOINT);
  url.searchParams.set('part', 'snippet,statistics,contentDetails');
  url.searchParams.set('mine', 'true');

  let result: { ok: boolean; status: number; data: unknown };
  try {
    result = await fetchJsonWithTimeout(fetchFn, url.toString(), accessToken);
  } catch {
    logSecurityEvent('warn', 'youtube_api_error', {
      endpoint: 'channels',
      category: 'network_error',
    });
    throw new YouTubeApiError(
      'api_unavailable',
      'Unable to reach YouTube Data API right now.',
      502
    );
  }

  if (!result.ok) {
    const apiErr = classifyGoogleApiError(result.status, result.data, 'channels');
    logSecurityEvent('warn', 'youtube_api_error', {
      endpoint: 'channels',
      category: apiErr.code,
      httpStatus: result.status,
    });
    throw apiErr;
  }

  const parsed = channelResponseSchema.safeParse(result.data);
  if (!parsed.success) {
    throw new YouTubeApiError(
      'api_unavailable',
      'Unexpected response format from YouTube Data API.',
      502
    );
  }

  const first = parsed.data.items?.[0];
  if (!first) {
    throw new YouTubeApiError(
      'channel_not_found',
      'No YouTube channel is associated with this Google account.',
      404
    );
  }

  const hiddenSubscriberCount = Boolean(first.statistics?.hiddenSubscriberCount);
  const thumbRaw =
    first.snippet?.thumbnails?.medium?.url ||
    first.snippet?.thumbnails?.high?.url ||
    first.snippet?.thumbnails?.default?.url;

  const rawUploadsId = first.contentDetails?.relatedPlaylists?.uploads;
  const uploadsPlaylistId =
    typeof rawUploadsId === 'string' && PLAYLIST_ID_RE.test(rawUploadsId)
      ? rawUploadsId
      : null;

  return {
    channelId: first.id,
    title: first.snippet?.title || 'YouTube Channel',
    customUrl: first.snippet?.customUrl || null,
    thumbnailUrl: safeHttpsThumbnail(thumbRaw),
    publishedAt: first.snippet?.publishedAt || null,
    hiddenSubscriberCount,
    uploadsPlaylistId,
    statistics: {
      viewCount: parseOptionalCount(first.statistics?.viewCount),
      subscriberCount: hiddenSubscriberCount
        ? null
        : parseOptionalCount(first.statistics?.subscriberCount),
      videoCount: parseOptionalCount(first.statistics?.videoCount),
    },
  };
}

/**
 * Parses an ISO 8601 YouTube duration string (e.g. `PT1H2M3S`, `PT15M`, `PT42S`, `P1DT2H`)
 * into whole seconds. Returns `null` when missing or unrecognized.
 */
export function parseIso8601DurationSeconds(raw: string | undefined): number | null {
  if (!raw || typeof raw !== 'string') return null;
  const match = raw.trim().match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
  if (!match) return null;
  const days = match[1] ? Number(match[1]) : 0;
  const hours = match[2] ? Number(match[2]) : 0;
  const mins = match[3] ? Number(match[3]) : 0;
  const secs = match[4] ? Number(match[4]) : 0;
  if (!match[1] && !match[2] && !match[3] && !match[4]) return null;
  const total = days * 86_400 + hours * 3600 + mins * 60 + secs;
  return Number.isFinite(total) && total >= 0 ? Math.trunc(total) : null;
}

const playlistItemsResponseSchema = z.object({
  nextPageToken: z.string().max(256).optional(),
  items: z
    .array(
      z.object({
        contentDetails: z
          .object({
            videoId: z.string().optional(),
            videoPublishedAt: z.string().max(64).optional(),
          })
          .optional(),
        snippet: z
          .object({
            publishedAt: z.string().max(64).optional(),
            resourceId: z
              .object({
                kind: z.string().optional(),
                videoId: z.string().optional(),
              })
              .optional(),
          })
          .optional(),
      })
    )
    .optional(),
});

/**
 * Discovers recent uploaded video IDs from a channel's uploads playlist using
 * `playlistItems.list` with bounded pagination to protect YouTube API quota.
 */
export async function fetchUploadsPlaylistVideoIds(
  accessToken: string,
  uploadsPlaylistId: string,
  options: { maxVideos?: number; maxPages?: number } = {},
  fetchFn: FetchLike = fetch
): Promise<{
  videoIds: string[];
  pagesFetched: number;
  hasMore: boolean;
}> {
  if (!PLAYLIST_ID_RE.test(uploadsPlaylistId)) {
    throw new YouTubeApiError('api_unavailable', 'Invalid uploads playlist identifier.', 400);
  }

  const maxVideos = Math.max(1, Math.min(100, Math.trunc(options.maxVideos ?? 25)));
  const maxPages = Math.max(1, Math.min(MAX_PLAYLIST_PAGES, Math.trunc(options.maxPages ?? MAX_PLAYLIST_PAGES)));

  const discovered = new Set<string>();
  const seenPageTokens = new Set<string>();
  let pageToken: string | undefined;
  let pagesFetched = 0;
  let hasMore = false;

  while (pagesFetched < maxPages && discovered.size < maxVideos) {
    const remaining = maxVideos - discovered.size;
    const pageSize = Math.max(1, Math.min(MAX_PLAYLIST_PAGE_SIZE, remaining));

    const url = new URL(YOUTUBE_PLAYLIST_ITEMS_ENDPOINT);
    url.searchParams.set('part', 'snippet,contentDetails');
    url.searchParams.set('playlistId', uploadsPlaylistId);
    url.searchParams.set('maxResults', String(pageSize));
    if (pageToken) {
      url.searchParams.set('pageToken', pageToken);
    }

    let result: { ok: boolean; status: number; data: unknown };
    try {
      result = await fetchJsonWithTimeout(fetchFn, url.toString(), accessToken);
    } catch {
      logSecurityEvent('warn', 'youtube_api_error', {
        endpoint: 'playlist_items',
        category: 'network_error',
      });
      throw new YouTubeApiError(
        'api_unavailable',
        'Unable to reach YouTube Data API playlist endpoint right now.',
        502
      );
    }

    if (!result.ok) {
      const apiErr = classifyGoogleApiError(result.status, result.data, 'channels');
      logSecurityEvent('warn', 'youtube_api_error', {
        endpoint: 'playlist_items',
        category: apiErr.code,
        httpStatus: result.status,
      });
      throw apiErr;
    }

    const parsed = playlistItemsResponseSchema.safeParse(result.data);
    if (!parsed.success) {
      throw new YouTubeApiError(
        'api_unavailable',
        'Unexpected response format from YouTube playlistItems API.',
        502
      );
    }

    pagesFetched += 1;
    for (const item of parsed.data.items || []) {
      const rawId = item.contentDetails?.videoId || item.snippet?.resourceId?.videoId;
      if (typeof rawId === 'string' && VIDEO_ID_RE.test(rawId)) {
        discovered.add(rawId);
        if (discovered.size >= maxVideos) break;
      }
    }

    const nextToken = parsed.data.nextPageToken?.trim();
    if (!nextToken) {
      hasMore = false;
      break;
    }

    // Guard against malformed or looping pagination tokens.
    if (seenPageTokens.has(nextToken)) {
      hasMore = false;
      break;
    }
    seenPageTokens.add(nextToken);
    pageToken = nextToken;
    hasMore = true;
  }

  return {
    videoIds: Array.from(discovered),
    pagesFetched,
    hasMore,
  };
}

const videosListResponseSchema = z.object({
  items: z
    .array(
      z.object({
        id: z.string().min(2).max(64),
        snippet: z
          .object({
            title: z.string().max(300).optional(),
            publishedAt: z.string().max(64).optional(),
            thumbnails: z
              .object({
                maxres: z.object({ url: z.string().optional() }).optional(),
                high: z.object({ url: z.string().optional() }).optional(),
                medium: z.object({ url: z.string().optional() }).optional(),
                default: z.object({ url: z.string().optional() }).optional(),
              })
              .optional(),
          })
          .optional(),
        contentDetails: z
          .object({
            duration: z.string().max(64).optional(),
          })
          .optional(),
        status: z
          .object({
            privacyStatus: z.string().max(32).optional(),
          })
          .optional(),
        statistics: z
          .object({
            viewCount: z.string().optional(),
            likeCount: z.string().optional(),
            commentCount: z.string().optional(),
          })
          .optional(),
      })
    )
    .optional(),
});

/**
 * Retrieves current cumulative lifetime statistics for videos via `videos.list`
 * (`part=statistics,snippet,contentDetails`), automatically batched in chunks of <=50 IDs.
 */
export async function fetchYouTubeVideosBatch(
  accessToken: string,
  videoIds: string[],
  fetchFn: FetchLike = fetch
): Promise<YouTubeVideoStatistics[]> {
  const uniqueIds = Array.from(
    new Set(videoIds.map((id) => id.trim()).filter((id) => VIDEO_ID_RE.test(id)))
  );
  if (uniqueIds.length === 0) return [];

  const collected: YouTubeVideoStatistics[] = [];

  for (let offset = 0; offset < uniqueIds.length; offset += YOUTUBE_VIDEO_BATCH_SIZE) {
    const chunk = uniqueIds.slice(offset, offset + YOUTUBE_VIDEO_BATCH_SIZE);
    const url = new URL(YOUTUBE_VIDEOS_ENDPOINT);
    url.searchParams.set('part', 'statistics,snippet,contentDetails,status');
    url.searchParams.set('id', chunk.join(','));

    let result: { ok: boolean; status: number; data: unknown };
    try {
      result = await fetchJsonWithTimeout(fetchFn, url.toString(), accessToken);
    } catch {
      logSecurityEvent('warn', 'youtube_api_error', {
        endpoint: 'videos',
        category: 'network_error',
      });
      throw new YouTubeApiError(
        'api_unavailable',
        'Unable to reach YouTube Data API videos endpoint right now.',
        502
      );
    }

    if (!result.ok) {
      const apiErr = classifyGoogleApiError(result.status, result.data, 'channels');
      logSecurityEvent('warn', 'youtube_api_error', {
        endpoint: 'videos',
        category: apiErr.code,
        httpStatus: result.status,
      });
      throw apiErr;
    }

    const parsed = videosListResponseSchema.safeParse(result.data);
    if (!parsed.success) {
      throw new YouTubeApiError(
        'api_unavailable',
        'Unexpected response format from YouTube videos API.',
        502
      );
    }

    for (const item of parsed.data.items || []) {
      const thumbRaw =
        item.snippet?.thumbnails?.medium?.url ||
        item.snippet?.thumbnails?.high?.url ||
        item.snippet?.thumbnails?.default?.url;
      const durationIso = item.contentDetails?.duration || null;

      collected.push({
        videoId: item.id,
        title: item.snippet?.title || 'Untitled video',
        publishedAt: item.snippet?.publishedAt || null,
        thumbnailUrl: safeHttpsThumbnail(thumbRaw),
        durationIso,
        durationSeconds: parseIso8601DurationSeconds(durationIso || undefined),
        privacyStatus: item.status?.privacyStatus || null,
        viewCount: parseOptionalCount(item.statistics?.viewCount),
        likeCount: parseOptionalCount(item.statistics?.likeCount),
        commentCount: parseOptionalCount(item.statistics?.commentCount),
        observedChanges: null,
      });
    }
  }

  return collected.sort((a, b) => {
    const aTime = a.publishedAt || '';
    const bTime = b.publishedAt || '';
    return bTime.localeCompare(aTime);
  });
}

/**
 * Fetches latest cumulative channel statistics + recent videos via official YouTube Data API v3:
 * 1) `channels.list` (`snippet,statistics,contentDetails`)
 * 2) `playlistItems.list` (uploads playlist discovery)
 * 3) Batched `videos.list` (`statistics,snippet,contentDetails`, <=50 IDs per request)
 */
export async function fetchLatestYouTubeChannelSnapshot(
  accessToken: string,
  options: { maxVideos?: number } = {},
  fetchFn: FetchLike = fetch
): Promise<LatestYouTubeChannelSnapshot> {
  const requestedLimit = Math.max(1, Math.min(50, Math.trunc(options.maxVideos ?? 25)));
  const channel = await fetchAuthenticatedYouTubeChannel(accessToken, fetchFn);

  let videoIds: string[] = [];
  let pagesFetched = 0;
  let hasMore = false;
  let videos: YouTubeVideoStatistics[] = [];

  if (channel.uploadsPlaylistId) {
    const discovered = await fetchUploadsPlaylistVideoIds(
      accessToken,
      channel.uploadsPlaylistId,
      { maxVideos: requestedLimit },
      fetchFn
    );
    videoIds = discovered.videoIds;
    pagesFetched = discovered.pagesFetched;
    hasMore = discovered.hasMore;

    if (videoIds.length > 0) {
      videos = await fetchYouTubeVideosBatch(accessToken, videoIds, fetchFn);
    }
  }

  return {
    fetchedAt: new Date().toISOString(),
    channel,
    videos,
    pagination: {
      requestedLimit,
      discoveredCount: videoIds.length,
      returnedCount: videos.length,
      pagesFetched,
      hasMore,
    },
    realtimeLimitationNote: YOUTUBE_REALTIME_LIMITATION_NOTE,
  };
}

export function validateAnalyticsDateRange(
  startDateRaw: unknown,
  endDateRaw: unknown
): { startDate: string; endDate: string } {
  const defaultRange = buildUtcDateRange(28);
  const startDate =
    typeof startDateRaw === 'string' && startDateRaw.trim()
      ? startDateRaw.trim()
      : defaultRange.startDate;
  const endDate =
    typeof endDateRaw === 'string' && endDateRaw.trim()
      ? endDateRaw.trim()
      : defaultRange.endDate;

  if (!DATE_RE.test(startDate) || !DATE_RE.test(endDate)) {
    throw new YouTubeApiError(
      'invalid_date_range',
      'Dates must use YYYY-MM-DD format.',
      400
    );
  }

  const startMs = Date.parse(`${startDate}T00:00:00Z`);
  const endMs = Date.parse(`${endDate}T00:00:00Z`);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs > endMs) {
    throw new YouTubeApiError(
      'invalid_date_range',
      'startDate must be a valid date on or before endDate.',
      400
    );
  }

  const rangeDays = Math.floor((endMs - startMs) / (24 * 60 * 60 * 1000)) + 1;
  if (rangeDays > MAX_DATE_RANGE_DAYS) {
    throw new YouTubeApiError(
      'invalid_date_range',
      'Date range cannot exceed 366 days.',
      400
    );
  }

  const nowMs = Date.now();
  if (endMs > nowMs + 24 * 60 * 60 * 1000) {
    throw new YouTubeApiError(
      'invalid_date_range',
      'endDate cannot be in the future.',
      400
    );
  }

  return { startDate, endDate };
}

const analyticsResponseSchema = z.object({
  columnHeaders: z
    .array(
      z.object({
        name: z.string(),
      })
    )
    .optional(),
  rows: z.array(z.array(z.union([z.string(), z.number()]))).optional(),
});

function toFiniteNumber(val: string | number | undefined): number {
  const num = typeof val === 'number' ? val : Number(val);
  return Number.isFinite(num) ? num : 0;
}

export async function fetchYouTubeChannelAnalytics(
  accessToken: string,
  params: { startDate: string; endDate: string },
  fetchFn: FetchLike = fetch
): Promise<YouTubeDailyAnalyticsReport> {
  const range = validateAnalyticsDateRange(params.startDate, params.endDate);

  const url = new URL(YOUTUBE_ANALYTICS_REPORTS_ENDPOINT);
  // Strictly scoped to the authenticated creator's own channel.
  url.searchParams.set('ids', 'channel==MINE');
  url.searchParams.set('startDate', range.startDate);
  url.searchParams.set('endDate', range.endDate);
  url.searchParams.set('dimensions', 'day');
  url.searchParams.set(
    'metrics',
    'views,estimatedMinutesWatched,averageViewDuration,likes,comments,subscribersGained,subscribersLost'
  );
  url.searchParams.set('sort', 'day');

  let result: { ok: boolean; status: number; data: unknown };
  try {
    result = await fetchJsonWithTimeout(fetchFn, url.toString(), accessToken);
  } catch {
    logSecurityEvent('warn', 'youtube_api_error', {
      endpoint: 'analytics_reports',
      category: 'network_error',
    });
    throw new YouTubeApiError(
      'api_unavailable',
      'Unable to reach YouTube Analytics API right now.',
      502
    );
  }

  if (!result.ok) {
    const apiErr = classifyGoogleApiError(result.status, result.data, 'analytics');
    logSecurityEvent('warn', 'youtube_api_error', {
      endpoint: 'analytics_reports',
      category: apiErr.code,
      httpStatus: result.status,
    });
    throw apiErr;
  }

  const parsed = analyticsResponseSchema.safeParse(result.data);
  if (!parsed.success) {
    throw new YouTubeApiError(
      'api_unavailable',
      'Unexpected response format from YouTube Analytics API.',
      502
    );
  }

  const headers = (parsed.data.columnHeaders || []).map((h) => h.name);
  const idx = (name: string) => headers.indexOf(name);
  const dayIdx = idx('day');
  const readMetric = (row: Array<string | number>, name: string): number => {
    const colIdx = idx(name);
    if (colIdx < 0) return 0;
    return toFiniteNumber(row[colIdx]);
  };

  const rows: YouTubeDailyAnalyticsRow[] =
    dayIdx < 0
      ? []
      : (parsed.data.rows || [])
          .map((row) => ({
            date: String(row[dayIdx] ?? ''),
            views: readMetric(row, 'views'),
            estimatedMinutesWatched: readMetric(row, 'estimatedMinutesWatched'),
            averageViewDurationSeconds: readMetric(row, 'averageViewDuration'),
            likes: readMetric(row, 'likes'),
            comments: readMetric(row, 'comments'),
            subscribersGained: readMetric(row, 'subscribersGained'),
            subscribersLost: readMetric(row, 'subscribersLost'),
          }))
          .filter((row) => DATE_RE.test(row.date))
          .sort((a, b) => a.date.localeCompare(b.date));

  const startMs = Date.parse(`${range.startDate}T00:00:00Z`);
  const endMs = Date.parse(`${range.endDate}T00:00:00Z`);
  const requestedDays = Math.max(1, Math.floor((endMs - startMs) / (24 * 60 * 60 * 1000)) + 1);
  const returnedDays = rows.length;
  const missingDays = Math.max(0, requestedDays - returnedDays);

  const earliestReturnedDate = rows.length > 0 ? rows[0].date : null;
  const latestReturnedDate = rows.length > 0 ? rows[rows.length - 1].date : null;

  return {
    startDate: range.startDate,
    endDate: range.endDate,
    earliestReturnedDate,
    latestReturnedDate,
    requestedDays,
    returnedDays,
    missingDays,
    reportingTimezone: YOUTUBE_REPORTING_TIMEZONE,
    reportingDelayNote: YOUTUBE_REPORTING_DELAY_NOTE,
    fetchedAt: new Date().toISOString(),
    metricsAvailable: returnedDays > 0,
    rows,
  };
}
