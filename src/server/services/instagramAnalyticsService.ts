import { z } from 'zod';
import { logSecurityEvent } from '../security/logger.js';
import { META_GRAPH_VERSION, type FetchLike } from './instagramOAuthService.js';

/**
 * Official Meta Graph API v21.0 client for Instagram Professional accounts
 * (Business or Creator accounts linked to a Facebook Page).
 *
 * Rules:
 * - Official Graph API endpoints only — never scrapes Instagram or uses unofficial endpoints.
 * - Never fabricates missing daily insights or post-level metrics.
 * - Validates all external API responses with Zod and maps errors to safe categories.
 */

const GRAPH_BASE = `https://graph.facebook.com/${META_GRAPH_VERSION}`;
const API_TIMEOUT_MS = 10_000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAILY_RANGE_DAYS = 30; // Official Meta API limit for daily account insights window.

export type InstagramApiErrorCode =
  | 'token_expired'
  | 'permission_denied'
  | 'missing_permission'
  | 'quota_exceeded'
  | 'account_not_found'
  | 'invalid_date_range'
  | 'api_unavailable';

export class InstagramApiError extends Error {
  public readonly code: InstagramApiErrorCode;
  public readonly httpStatus: number;

  constructor(code: InstagramApiErrorCode, safeMessage: string, httpStatus = 502) {
    super(safeMessage);
    this.name = 'InstagramApiError';
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export interface ConnectedInstagramAccount {
  igUserId: string;
  username: string;
  name: string;
  pageId: string;
  pageName: string;
  profilePictureUrl: string | null;
  followersCount: number | null;
  followsCount: number | null;
  mediaCount: number | null;
}

export interface InstagramDailyInsightRow {
  date: string;
  reach: number | null;
  followerCount: number | null;
  accountsEngaged: number | null;
  profileViews: number | null;
}

export interface InstagramDailyInsightsReport {
  startDate: string;
  endDate: string;
  requestedDays: number;
  returnedDays: number;
  metricsAvailable: boolean;
  fetchedAt: string;
  note: string;
  rows: InstagramDailyInsightRow[];
}

export interface InstagramMediaItem {
  id: string;
  caption: string;
  mediaType: string;
  permalink: string | null;
  timestamp: string | null;
  thumbnailUrl: string | null;
  likeCount: number | null;
  commentsCount: number | null;
  insights: {
    reach: number | null;
    saved: number | null;
    shares: number | null;
    views: number | null;
  };
}

function safeHttpsUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

const metaErrorSchema = z.object({
  error: z
    .object({
      code: z.number().optional(),
      error_subcode: z.number().optional(),
      type: z.string().optional(),
    })
    .optional(),
});

function classifyMetaApiError(status: number, body: unknown): InstagramApiError {
  const parsed = metaErrorSchema.safeParse(body);
  const code = parsed.success ? parsed.data.error?.code : undefined;

  if (status === 401 || code === 190) {
    return new InstagramApiError(
      'token_expired',
      'Your Instagram authorization has expired. Please reconnect your account.',
      401
    );
  }
  if (status === 429 || code === 4 || code === 17 || code === 32 || code === 613) {
    return new InstagramApiError(
      'quota_exceeded',
      'Meta API rate limit reached. Please try again later.',
      429
    );
  }
  if (status === 403 || code === 10 || code === 200) {
    return new InstagramApiError(
      'missing_permission',
      'Instagram insights permission is missing or awaiting Meta App Review approval.',
      403
    );
  }
  if (status === 404) {
    return new InstagramApiError(
      'account_not_found',
      'No eligible Instagram Professional account was found.',
      404
    );
  }
  return new InstagramApiError(
    'api_unavailable',
    'Unable to retrieve Instagram data from Meta Graph API right now.',
    502
  );
}

async function fetchMetaJson(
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

const accountsResponseSchema = z.object({
  data: z
    .array(
      z.object({
        id: z.string(),
        name: z.string().optional(),
        instagram_business_account: z
          .object({
            id: z.string(),
            username: z.string().optional(),
            name: z.string().optional(),
            profile_picture_url: z.string().optional(),
            followers_count: z.number().finite().nonnegative().optional(),
            follows_count: z.number().finite().nonnegative().optional(),
            media_count: z.number().finite().nonnegative().optional(),
          })
          .optional(),
      })
    )
    .optional(),
});

export async function fetchConnectedInstagramAccount(
  accessToken: string,
  fetchFn: FetchLike = fetch
): Promise<ConnectedInstagramAccount> {
  const url = new URL(`${GRAPH_BASE}/me/accounts`);
  url.searchParams.set(
    'fields',
    'id,name,instagram_business_account{id,username,name,profile_picture_url,followers_count,follows_count,media_count}'
  );

  let result: { ok: boolean; status: number; data: unknown };
  try {
    result = await fetchMetaJson(fetchFn, url.toString(), accessToken);
  } catch {
    throw new InstagramApiError(
      'api_unavailable',
      'Unable to reach Meta Graph API right now.',
      502
    );
  }

  if (!result.ok) {
    const err = classifyMetaApiError(result.status, result.data);
    logSecurityEvent('warn', 'youtube_api_error', {
      platform: 'instagram',
      endpoint: 'me_accounts',
      category: err.code,
      httpStatus: result.status,
    });
    throw err;
  }

  const parsed = accountsResponseSchema.safeParse(result.data);
  if (!parsed.success) {
    throw new InstagramApiError(
      'api_unavailable',
      'Unexpected response format from Meta Graph API.',
      502
    );
  }

  const pageWithIg = (parsed.data.data || []).find((p) => Boolean(p.instagram_business_account?.id));
  const ig = pageWithIg?.instagram_business_account;
  if (!pageWithIg || !ig) {
    throw new InstagramApiError(
      'account_not_found',
      'No Instagram Business or Creator account is linked to this Meta account\'s Facebook Pages.',
      404
    );
  }

  return {
    igUserId: ig.id,
    username: ig.username || ig.id,
    name: ig.name || ig.username || 'Instagram Professional Account',
    pageId: pageWithIg.id,
    pageName: pageWithIg.name || 'Linked Page',
    profilePictureUrl: safeHttpsUrl(ig.profile_picture_url),
    followersCount: typeof ig.followers_count === 'number' ? Math.trunc(ig.followers_count) : null,
    followsCount: typeof ig.follows_count === 'number' ? Math.trunc(ig.follows_count) : null,
    mediaCount: typeof ig.media_count === 'number' ? Math.trunc(ig.media_count) : null,
  };
}

export function validateInstagramDateRange(
  startDateRaw: unknown,
  endDateRaw: unknown
): { startDate: string; endDate: string; sinceUnix: number; untilUnix: number; requestedDays: number } {
  const today = new Date();
  const defaultEnd = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
  const defaultStart = new Date(defaultEnd.getTime() - 27 * 24 * 60 * 60 * 1000);

  const startDate =
    typeof startDateRaw === 'string' && startDateRaw.trim()
      ? startDateRaw.trim()
      : defaultStart.toISOString().slice(0, 10);
  const endDate =
    typeof endDateRaw === 'string' && endDateRaw.trim()
      ? endDateRaw.trim()
      : defaultEnd.toISOString().slice(0, 10);

  if (!DATE_RE.test(startDate) || !DATE_RE.test(endDate)) {
    throw new InstagramApiError('invalid_date_range', 'Dates must use YYYY-MM-DD format.', 400);
  }

  const startMs = Date.parse(`${startDate}T00:00:00Z`);
  const endMs = Date.parse(`${endDate}T00:00:00Z`);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs > endMs) {
    throw new InstagramApiError(
      'invalid_date_range',
      'startDate must be a valid date on or before endDate.',
      400
    );
  }

  const requestedDays = Math.floor((endMs - startMs) / (24 * 60 * 60 * 1000)) + 1;
  if (requestedDays > MAX_DAILY_RANGE_DAYS) {
    throw new InstagramApiError(
      'invalid_date_range',
      `Meta daily insights requests support up to ${MAX_DAILY_RANGE_DAYS} days per window.`,
      400
    );
  }

  return {
    startDate,
    endDate,
    sinceUnix: Math.floor(startMs / 1000),
    untilUnix: Math.floor((endMs + 24 * 60 * 60 * 1000) / 1000),
    requestedDays,
  };
}

const insightsResponseSchema = z.object({
  data: z
    .array(
      z.object({
        name: z.string(),
        values: z
          .array(
            z.object({
              value: z.union([z.number(), z.string()]).optional(),
              end_time: z.string().optional(),
            })
          )
          .optional(),
      })
    )
    .optional(),
});

export async function fetchInstagramDailyInsights(
  accessToken: string,
  igUserId: string,
  params: { startDate?: unknown; endDate?: unknown },
  fetchFn: FetchLike = fetch
): Promise<InstagramDailyInsightsReport> {
  if (!/^\d{5,32}$/.test(igUserId)) {
    throw new InstagramApiError('account_not_found', 'Invalid Instagram account identifier.', 400);
  }

  const range = validateInstagramDateRange(params.startDate, params.endDate);
  const byDate = new Map<string, InstagramDailyInsightRow>();

  const metricGroups = [
    { metrics: 'reach,follower_count', metricType: 'time_series' as const },
    { metrics: 'accounts_engaged,profile_views', metricType: 'time_series' as const },
  ];

  let lastError: InstagramApiError | null = null;

  for (const group of metricGroups) {
    const url = new URL(`${GRAPH_BASE}/${encodeURIComponent(igUserId)}/insights`);
    url.searchParams.set('metric', group.metrics);
    url.searchParams.set('period', 'day');
    url.searchParams.set('metric_type', group.metricType);
    url.searchParams.set('since', String(range.sinceUnix));
    url.searchParams.set('until', String(range.untilUnix));

    try {
      const result = await fetchMetaJson(fetchFn, url.toString(), accessToken);
      if (!result.ok) {
        const err = classifyMetaApiError(result.status, result.data);
        if (err.code === 'token_expired' || err.code === 'quota_exceeded') {
          throw err;
        }
        lastError = err;
        continue;
      }

      const parsed = insightsResponseSchema.safeParse(result.data);
      if (!parsed.success) continue;

      for (const metric of parsed.data.data || []) {
        for (const entry of metric.values || []) {
          const date = typeof entry.end_time === 'string' ? entry.end_time.slice(0, 10) : '';
          if (!DATE_RE.test(date)) continue;
          const num = typeof entry.value === 'number' ? entry.value : Number(entry.value);
          if (!Number.isFinite(num)) continue;

          const row = byDate.get(date) || {
            date,
            reach: null,
            followerCount: null,
            accountsEngaged: null,
            profileViews: null,
          };
          if (metric.name === 'reach') row.reach = num;
          if (metric.name === 'follower_count') row.followerCount = num;
          if (metric.name === 'accounts_engaged') row.accountsEngaged = num;
          if (metric.name === 'profile_views') row.profileViews = num;
          byDate.set(date, row);
        }
      }
    } catch (err) {
      if (err instanceof InstagramApiError) throw err;
      lastError = new InstagramApiError(
        'api_unavailable',
        'Unable to reach Meta Graph API insights endpoint.',
        502
      );
    }
  }

  const rows = Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
  if (rows.length === 0 && lastError) {
    throw lastError;
  }

  return {
    startDate: range.startDate,
    endDate: range.endDate,
    requestedDays: range.requestedDays,
    returnedDays: rows.length,
    metricsAvailable: rows.length > 0,
    fetchedAt: new Date().toISOString(),
    note: 'Instagram daily insights come directly from Meta Graph API v21.0 (UTC) and require an eligible Creator or Business account with approved instagram_manage_insights permission. Missing metrics are reported honestly as unavailable.',
    rows,
  };
}

const mediaResponseSchema = z.object({
  data: z
    .array(
      z.object({
        id: z.string(),
        caption: z.string().optional(),
        media_type: z.string().optional(),
        permalink: z.string().optional(),
        timestamp: z.string().optional(),
        thumbnail_url: z.string().optional(),
        media_url: z.string().optional(),
        like_count: z.number().finite().nonnegative().optional(),
        comments_count: z.number().finite().nonnegative().optional(),
      })
    )
    .optional(),
});

const mediaInsightsSchema = z.object({
  data: z
    .array(
      z.object({
        name: z.string(),
        values: z
          .array(
            z.object({
              value: z.union([z.number(), z.string()]).optional(),
            })
          )
          .optional(),
      })
    )
    .optional(),
});

export async function fetchInstagramMediaWithInsights(
  accessToken: string,
  igUserId: string,
  limit = 10,
  fetchFn: FetchLike = fetch
): Promise<{ items: InstagramMediaItem[]; fetchedAt: string }> {
  if (!/^\d{5,32}$/.test(igUserId)) {
    throw new InstagramApiError('account_not_found', 'Invalid Instagram account identifier.', 400);
  }
  const safeLimit = Math.max(1, Math.min(25, Math.trunc(limit)));
  const url = new URL(`${GRAPH_BASE}/${encodeURIComponent(igUserId)}/media`);
  url.searchParams.set(
    'fields',
    'id,caption,media_type,permalink,timestamp,thumbnail_url,media_url,like_count,comments_count'
  );
  url.searchParams.set('limit', String(safeLimit));

  const result = await fetchMetaJson(fetchFn, url.toString(), accessToken);
  if (!result.ok) {
    throw classifyMetaApiError(result.status, result.data);
  }

  const parsed = mediaResponseSchema.safeParse(result.data);
  if (!parsed.success) {
    throw new InstagramApiError(
      'api_unavailable',
      'Unexpected media response from Meta Graph API.',
      502
    );
  }

  const items: InstagramMediaItem[] = [];
  for (const media of parsed.data.data || []) {
    const insights = { reach: null as number | null, saved: null as number | null, shares: null as number | null, views: null as number | null };
    try {
      const insUrl = new URL(`${GRAPH_BASE}/${encodeURIComponent(media.id)}/insights`);
      insUrl.searchParams.set('metric', 'reach,saved,shares,views');
      const insRes = await fetchMetaJson(fetchFn, insUrl.toString(), accessToken);
      if (insRes.ok) {
        const insParsed = mediaInsightsSchema.safeParse(insRes.data);
        if (insParsed.success) {
          for (const entry of insParsed.data.data || []) {
            const rawVal = entry.values?.[0]?.value;
            const val = typeof rawVal === 'number' ? rawVal : Number(rawVal);
            if (!Number.isFinite(val)) continue;
            if (entry.name === 'reach') insights.reach = val;
            if (entry.name === 'saved') insights.saved = val;
            if (entry.name === 'shares') insights.shares = val;
            if (entry.name === 'views') insights.views = val;
          }
        }
      }
    } catch {
      // Leave unavailable per-post insights honestly null.
    }

    items.push({
      id: media.id,
      caption: (media.caption || '').slice(0, 240) || 'Untitled Instagram media',
      mediaType: media.media_type || 'MEDIA',
      permalink: safeHttpsUrl(media.permalink),
      timestamp: media.timestamp || null,
      thumbnailUrl: safeHttpsUrl(media.thumbnail_url || media.media_url),
      likeCount: typeof media.like_count === 'number' ? Math.trunc(media.like_count) : null,
      commentsCount: typeof media.comments_count === 'number' ? Math.trunc(media.comments_count) : null,
      insights,
    });
  }

  return {
    items,
    fetchedAt: new Date().toISOString(),
  };
}
