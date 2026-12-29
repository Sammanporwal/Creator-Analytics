import { z } from 'zod';
import { logSecurityEvent } from '../security/logger.js';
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
const YOUTUBE_ANALYTICS_REPORTS_ENDPOINT = 'https://youtubeanalytics.googleapis.com/v2/reports';
const API_TIMEOUT_MS = 10_000;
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
  statistics: {
    viewCount: number | null;
    subscriberCount: number | null;
    videoCount: number | null;
  };
}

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
  requestedDays: number;
  returnedDays: number;
  missingDays: number;
  reportingTimezone: string;
  reportingDelayNote: string;
  fetchedAt: string;
  metricsAvailable: boolean;
  rows: YouTubeDailyAnalyticsRow[];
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
    return { ok: resp.ok, status: resp.status, data };
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchAuthenticatedYouTubeChannel(
  accessToken: string,
  fetchFn: FetchLike = fetch
): Promise<AuthenticatedYouTubeChannel> {
  const url = new URL(YOUTUBE_CHANNELS_ENDPOINT);
  url.searchParams.set('part', 'snippet,statistics');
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

  return {
    channelId: first.id,
    title: first.snippet?.title || 'YouTube Channel',
    customUrl: first.snippet?.customUrl || null,
    thumbnailUrl: safeHttpsThumbnail(thumbRaw),
    publishedAt: first.snippet?.publishedAt || null,
    hiddenSubscriberCount,
    statistics: {
      viewCount: parseOptionalCount(first.statistics?.viewCount),
      subscriberCount: hiddenSubscriberCount
        ? null
        : parseOptionalCount(first.statistics?.subscriberCount),
      videoCount: parseOptionalCount(first.statistics?.videoCount),
    },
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

  return {
    startDate: range.startDate,
    endDate: range.endDate,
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
