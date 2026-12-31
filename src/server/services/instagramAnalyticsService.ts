import { z } from 'zod';
import { logSecurityEvent } from '../security/logger.js';
import { withHttpRetry } from '../utils/resilience.js';
import {
  META_GRAPH_HOST,
  inspectMetaTokenDiagnostics,
  resolveInstagramApiVersion,
  type FetchLike,
  type SafeMetaTokenDiagnostics,
} from './instagramOAuthService.js';

/**
 * Official Meta Instagram API with Unified Login client (`graph.facebook.com`).
 *
 * Rules:
 * - Uses `GET /me/assigned_instagram_accounts` for account discovery (NO `/me/accounts` or Facebook Page dependency).
 * - Preserves independent metric querying and strictly keeps unavailable metrics `null` (never fabricated).
 * - Provides safe `/debug_token` diagnostics when assigned accounts are empty (counts/booleans only, never raw IDs or tokens).
 */

export const INSTAGRAM_GRAPH_HOST = META_GRAPH_HOST;
const API_TIMEOUT_MS = 10_000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAILY_RANGE_DAYS = 30; // Official Meta API limit per daily insights window.

export function getInstagramGraphBase(apiVersion?: string): string {
  return `${META_GRAPH_HOST}/${resolveInstagramApiVersion(apiVersion)}`;
}

export type InstagramApiErrorCode =
  | 'token_expired'
  | 'permission_denied'
  | 'missing_permission'
  | 'quota_exceeded'
  | 'unsupported_account_type'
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
  accountType: 'creator' | 'business' | 'professional';
  profilePictureUrl: string | null;
  followersCount: number | null;
  followsCount: number | null;
  mediaCount: number | null;
}

export interface InstagramDailyInsightRow {
  date: string;
  reach: number | null;
  followerCount: number | null;
  views: number | null;
  accountsEngaged: number | null;
  profileViews: number | null;
}

export interface InstagramSummaryTotals {
  views: number | null;
  reach: number | null;
  accountsEngaged: number | null;
  totalInteractions: number | null;
  profileViews: number | null;
  profileLinksTaps: number | null;
}

export interface InstagramDailyInsightsReport {
  apiVersion: string;
  startDate: string;
  endDate: string;
  requestedDays: number;
  returnedDays: number;
  metricsAvailable: boolean;
  fetchedAt: string;
  note: string;
  summaryTotals: InstagramSummaryTotals;
  rows: InstagramDailyInsightRow[];
}

export interface InstagramMediaItem {
  id: string;
  caption: string;
  mediaType: string;
  mediaProductType: string | null;
  permalink: string | null;
  timestamp: string | null;
  thumbnailUrl: string | null;
  likeCount: number | null;
  commentsCount: number | null;
  insights: {
    views: number | null;
    reach: number | null;
    saved: number | null;
    shares: number | null;
    totalInteractions: number | null;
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

const igErrorSchema = z.object({
  error: z
    .object({
      code: z.number().optional(),
      error_subcode: z.number().optional(),
      type: z.string().optional(),
    })
    .optional(),
});

function classifyInstagramApiError(status: number, body: unknown): InstagramApiError {
  const parsed = igErrorSchema.safeParse(body);
  const code = parsed.success ? parsed.data.error?.code : undefined;

  if (status === 401 || code === 190) {
    return new InstagramApiError(
      'token_expired',
      'Your Instagram authorization has expired or been revoked. Please reconnect via Meta Unified Login.',
      401
    );
  }
  if (status === 429 || code === 4 || code === 17 || code === 32 || code === 613) {
    return new InstagramApiError(
      'quota_exceeded',
      'Meta Graph API rate limit reached. Please try again later.',
      429
    );
  }
  if (status === 403 || code === 10 || code === 200) {
    return new InstagramApiError(
      'missing_permission',
      'Instagram insights permission (instagram_manage_insights) is missing or awaiting Meta App Review approval.',
      403
    );
  }
  if (status === 404) {
    return new InstagramApiError(
      'account_not_found',
      'No assigned Instagram Professional account was found.',
      404
    );
  }
  return new InstagramApiError(
    'api_unavailable',
    'Unable to retrieve Instagram data from Meta Graph API right now.',
    502
  );
}

async function fetchInstagramJson(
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

const assignedAccountEntrySchema = z.object({
  id: z.string(),
  username: z.string().optional(),
  name: z.string().optional(),
  profile_picture_url: z.string().optional(),
  followers_count: z.number().finite().nonnegative().optional(),
  follows_count: z.number().finite().nonnegative().optional(),
  media_count: z.number().finite().nonnegative().optional(),
});

const assignedAccountsResponseSchema = z.object({
  data: z.array(assignedAccountEntrySchema).optional(),
});

/**
 * Discovers Instagram Professional accounts assigned to the Unified Login token
 * via `GET https://graph.facebook.com/{version}/me/assigned_instagram_accounts`.
 * Never queries `/me/accounts` or requires a linked Facebook Page.
 */
export async function fetchAssignedInstagramAccounts(
  accessToken: string,
  fetchFn: FetchLike = fetch,
  apiVersion?: string
): Promise<ConnectedInstagramAccount[]> {
  const graphBase = getInstagramGraphBase(apiVersion);
  const url = new URL(`${graphBase}/me/assigned_instagram_accounts`);
  url.searchParams.set(
    'fields',
    'id,username,name,profile_picture_url,followers_count,follows_count,media_count'
  );

  let result: { ok: boolean; status: number; data: unknown };
  try {
    result = await fetchInstagramJson(fetchFn, url.toString(), accessToken);
  } catch {
    throw new InstagramApiError(
      'api_unavailable',
      'Unable to reach Meta Graph API right now.',
      502
    );
  }

  if (!result.ok) {
    const err = classifyInstagramApiError(result.status, result.data);
    logSecurityEvent('warn', 'instagram_api_error', {
      platform: 'instagram',
      endpoint: 'assigned_instagram_accounts',
      category: err.code,
      httpStatus: result.status,
    });
    throw err;
  }

  const parsed = assignedAccountsResponseSchema.safeParse(result.data);
  if (!parsed.success) {
    throw new InstagramApiError(
      'api_unavailable',
      'Unexpected response from Meta assigned Instagram accounts endpoint.',
      502
    );
  }

  const accounts: ConnectedInstagramAccount[] = [];
  for (const item of parsed.data.data || []) {
    const id = item.id.trim();
    if (!/^\d{5,32}$/.test(id)) continue;
    accounts.push({
      igUserId: id,
      username: item.username || id,
      name: item.name || item.username || 'Instagram Professional Account',
      accountType: 'professional',
      profilePictureUrl: safeHttpsUrl(item.profile_picture_url),
      followersCount:
        typeof item.followers_count === 'number' ? Math.trunc(item.followers_count) : null,
      followsCount:
        typeof item.follows_count === 'number' ? Math.trunc(item.follows_count) : null,
      mediaCount:
        typeof item.media_count === 'number' ? Math.trunc(item.media_count) : null,
    });
  }

  return accounts;
}

/**
 * Returns the connected Instagram Professional account from `/me/assigned_instagram_accounts`.
 * Logs safe non-secret diagnostics when Meta returns an empty array.
 */
export async function fetchConnectedInstagramAccount(
  accessToken: string,
  fetchFn: FetchLike = fetch,
  apiVersion?: string,
  preferredIgUserId?: string | null
): Promise<ConnectedInstagramAccount> {
  const accounts = await fetchAssignedInstagramAccounts(accessToken, fetchFn, apiVersion);
  if (accounts.length === 0) {
    logSecurityEvent('warn', 'instagram_api_error', {
      platform: 'instagram',
      endpoint: 'assigned_instagram_accounts',
      category: 'empty_assigned_accounts',
      httpStatus: 200,
    });
    throw new InstagramApiError(
      'account_not_found',
      'No Instagram Professional account was assigned in your Meta Business Portfolio during Unified Login. Ensure you selected a Business Portfolio and assigned a Creator or Business Instagram account (note: in Development Mode Meta may return an empty list if the portfolio or app role does not match).',
      404
    );
  }

  if (preferredIgUserId) {
    const matched = accounts.find((a) => a.igUserId === preferredIgUserId);
    if (!matched) {
      logSecurityEvent('warn', 'instagram_api_error', {
        platform: 'instagram',
        endpoint: 'assigned_instagram_accounts',
        category: 'preferred_account_mismatch',
        httpStatus: 200,
      });
      throw new InstagramApiError(
        'account_not_found',
        'The previously connected Instagram Professional account is no longer assigned to this Meta authorization. Please reconnect.',
        404
      );
    }
    return matched;
  }

  return accounts[0];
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
      `Instagram daily insights requests support up to ${MAX_DAILY_RANGE_DAYS} days per window.`,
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
        total_value: z
          .object({
            value: z.union([z.number(), z.string()]).optional(),
          })
          .optional(),
      })
    )
    .optional(),
});

function parseNumericMetric(raw: number | string | undefined): number | null {
  if (raw === undefined) return null;
  const num = typeof raw === 'number' ? raw : Number(raw);
  return Number.isFinite(num) ? num : null;
}

export async function fetchInstagramDailyInsights(
  accessToken: string,
  igUserId: string,
  params: { startDate?: unknown; endDate?: unknown },
  fetchFn: FetchLike = fetch,
  apiVersion?: string
): Promise<InstagramDailyInsightsReport> {
  if (!/^\d{5,32}$/.test(igUserId)) {
    throw new InstagramApiError('account_not_found', 'Invalid Instagram account identifier.', 400);
  }

  const version = resolveInstagramApiVersion(apiVersion);
  const graphBase = getInstagramGraphBase(version);
  const range = validateInstagramDateRange(params.startDate, params.endDate);
  const byDate = new Map<string, InstagramDailyInsightRow>();
  const summaryTotals: InstagramSummaryTotals = {
    views: null,
    reach: null,
    accountsEngaged: null,
    totalInteractions: null,
    profileViews: null,
    profileLinksTaps: null,
  };

  // Query each metric independently so one ineligible metric never wipes out valid data from others.
  const queries: Array<{ metric: string; metricType: 'time_series' | 'total_value' }> = [
    { metric: 'reach', metricType: 'time_series' },
    { metric: 'follower_count', metricType: 'time_series' },
    { metric: 'views', metricType: 'total_value' },
    { metric: 'accounts_engaged', metricType: 'total_value' },
    { metric: 'total_interactions', metricType: 'total_value' },
    { metric: 'profile_views', metricType: 'total_value' },
    { metric: 'profile_links_taps', metricType: 'total_value' },
  ];

  let lastError: InstagramApiError | null = null;
  let anySuccess = false;

  for (const query of queries) {
    const url = new URL(`${graphBase}/${encodeURIComponent(igUserId)}/insights`);
    url.searchParams.set('metric', query.metric);
    url.searchParams.set('period', 'day');
    url.searchParams.set('metric_type', query.metricType);
    url.searchParams.set('since', String(range.sinceUnix));
    url.searchParams.set('until', String(range.untilUnix));

    try {
      const result = await fetchInstagramJson(fetchFn, url.toString(), accessToken);
      if (!result.ok) {
        const err = classifyInstagramApiError(result.status, result.data);
        if (err.code === 'token_expired' || err.code === 'quota_exceeded') {
          throw err;
        }
        lastError = err;
        continue;
      }

      const parsed = insightsResponseSchema.safeParse(result.data);
      if (!parsed.success) continue;
      anySuccess = true;

      for (const metric of parsed.data.data || []) {
        if (query.metricType === 'total_value') {
          const totalNum = parseNumericMetric(metric.total_value?.value);
          if (totalNum !== null) {
            if (metric.name === 'views') summaryTotals.views = totalNum;
            if (metric.name === 'accounts_engaged') summaryTotals.accountsEngaged = totalNum;
            if (metric.name === 'total_interactions') summaryTotals.totalInteractions = totalNum;
            if (metric.name === 'profile_views') summaryTotals.profileViews = totalNum;
            if (metric.name === 'profile_links_taps') summaryTotals.profileLinksTaps = totalNum;
          }
          continue;
        }

        for (const entry of metric.values || []) {
          const date = typeof entry.end_time === 'string' ? entry.end_time.slice(0, 10) : '';
          if (!DATE_RE.test(date)) continue;
          const num = parseNumericMetric(entry.value);
          if (num === null) continue;

          const row = byDate.get(date) || {
            date,
            reach: null,
            followerCount: null,
            views: null,
            accountsEngaged: null,
            profileViews: null,
          };
          if (metric.name === 'reach') row.reach = num;
          if (metric.name === 'follower_count') row.followerCount = num;
          if (metric.name === 'views') row.views = num;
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
  const reachValues = rows.map((r) => r.reach).filter((v): v is number => typeof v === 'number');
  if (reachValues.length > 0) {
    summaryTotals.reach = reachValues.reduce((sum, v) => sum + v, 0);
  }

  const hasSummaryValue = Object.values(summaryTotals).some((v) => v !== null);
  if (!anySuccess && rows.length === 0 && !hasSummaryValue && lastError) {
    throw lastError;
  }

  return {
    apiVersion: version,
    startDate: range.startDate,
    endDate: range.endDate,
    requestedDays: range.requestedDays,
    returnedDays: rows.length,
    metricsAvailable: rows.length > 0 || hasSummaryValue,
    fetchedAt: new Date().toISOString(),
    note: `Instagram insights come directly from graph.facebook.com (${version}, UTC) via Instagram API with Unified Login. Daily requests support up to 30 days per window, and some metrics require 100+ followers. Unavailable metrics remain honestly marked as unavailable.`,
    summaryTotals,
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
        media_product_type: z.string().optional(),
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
  fetchFn: FetchLike = fetch,
  apiVersion?: string
): Promise<{ items: InstagramMediaItem[]; fetchedAt: string; apiVersion: string }> {
  if (!/^\d{5,32}$/.test(igUserId)) {
    throw new InstagramApiError('account_not_found', 'Invalid Instagram account identifier.', 400);
  }
  const version = resolveInstagramApiVersion(apiVersion);
  const graphBase = getInstagramGraphBase(version);
  const safeLimit = Math.max(1, Math.min(25, Math.trunc(limit)));
  const url = new URL(`${graphBase}/${encodeURIComponent(igUserId)}/media`);
  url.searchParams.set(
    'fields',
    'id,caption,media_type,media_product_type,permalink,timestamp,thumbnail_url,media_url,like_count,comments_count'
  );
  url.searchParams.set('limit', String(safeLimit));

  const result = await fetchInstagramJson(fetchFn, url.toString(), accessToken);
  if (!result.ok) {
    throw classifyInstagramApiError(result.status, result.data);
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
    const insights = {
      views: null as number | null,
      reach: null as number | null,
      saved: null as number | null,
      shares: null as number | null,
      totalInteractions: null as number | null,
    };
    try {
      const insUrl = new URL(`${graphBase}/${encodeURIComponent(media.id)}/insights`);
      insUrl.searchParams.set('metric', 'views,reach,saved,shares,total_interactions');
      const insRes = await fetchInstagramJson(fetchFn, insUrl.toString(), accessToken);
      if (insRes.ok) {
        const insParsed = mediaInsightsSchema.safeParse(insRes.data);
        if (insParsed.success) {
          for (const entry of insParsed.data.data || []) {
            const val = parseNumericMetric(entry.values?.[0]?.value);
            if (val === null) continue;
            if (entry.name === 'views') insights.views = val;
            if (entry.name === 'reach') insights.reach = val;
            if (entry.name === 'saved') insights.saved = val;
            if (entry.name === 'shares') insights.shares = val;
            if (entry.name === 'total_interactions') insights.totalInteractions = val;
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
      mediaProductType: media.media_product_type || null,
      permalink: safeHttpsUrl(media.permalink),
      timestamp: media.timestamp || null,
      thumbnailUrl: safeHttpsUrl(media.thumbnail_url || media.media_url),
      likeCount: typeof media.like_count === 'number' ? Math.trunc(media.like_count) : null,
      commentsCount:
        typeof media.comments_count === 'number' ? Math.trunc(media.comments_count) : null,
      insights,
    });
  }

  return {
    items,
    fetchedAt: new Date().toISOString(),
    apiVersion: version,
  };
}

export interface InstagramConnectionTestResult {
  checkedAt: string;
  apiHost: 'graph.facebook.com';
  graphApiVersion: string;
  overallOk: boolean;
  accountReachable: boolean;
  insightsReachable: boolean;
  mediaReachable: boolean;
  username: string | null;
  accountType: 'creator' | 'business' | 'professional' | null;
  tokenDiagnostics: SafeMetaTokenDiagnostics | null;
  summary: string;
  checks: Array<{
    id: 'account' | 'insights' | 'media' | 'token';
    label: string;
    ok: boolean;
    message: string;
  }>;
}

/**
 * Runs a safe, read-only diagnostic probe against `graph.facebook.com`
 * for an already-authorized Unified Login connection. Never exposes tokens or raw IDs.
 */
export async function testInstagramConnection(
  accessToken: string,
  expectedIgUserId?: string | null,
  fetchFn: FetchLike = fetch,
  apiVersion?: string,
  appCredentials?: { appId: string; appSecret: string }
): Promise<InstagramConnectionTestResult> {
  const version = resolveInstagramApiVersion(apiVersion);
  const checks: InstagramConnectionTestResult['checks'] = [];
  let accountReachable = false;
  let insightsReachable = false;
  let mediaReachable = false;
  let username: string | null = null;
  let accountType: InstagramConnectionTestResult['accountType'] = null;
  let resolvedIgId = expectedIgUserId || '';
  let tokenDiagnostics: SafeMetaTokenDiagnostics | null = null;

  if (appCredentials?.appId && appCredentials?.appSecret) {
    tokenDiagnostics = await inspectMetaTokenDiagnostics(
      {
        accessToken,
        appId: appCredentials.appId,
        appSecret: appCredentials.appSecret,
        apiVersion: version,
      },
      fetchFn
    );
    const countLabel =
      tokenDiagnostics.assignedInstagramTargetCount === null
        ? 'target count unavailable'
        : `${tokenDiagnostics.assignedInstagramTargetCount} assigned Instagram asset${tokenDiagnostics.assignedInstagramTargetCount === 1 ? '' : 's'} in granular_scopes`;
    checks.push({
      id: 'token',
      label: 'Meta token diagnostics',
      ok: tokenDiagnostics.isValid === true,
      message:
        tokenDiagnostics.isValid === true
          ? `Valid ${tokenDiagnostics.tokenTypeCategory === 'system_user' ? 'System User (SUAT)' : tokenDiagnostics.tokenTypeCategory} token (${countLabel}).`
          : `Token inspection status: ${tokenDiagnostics.errorCode || 'invalid or unreadable'}.`,
    });
  }

  try {
    const account = await fetchConnectedInstagramAccount(
      accessToken,
      fetchFn,
      version,
      expectedIgUserId
    );
    accountReachable = true;
    username = account.username;
    accountType = account.accountType;
    resolvedIgId = account.igUserId;
    checks.push({
      id: 'account',
      label: 'Assigned Instagram account',
      ok: true,
      message: `Verified @${account.username} via graph.facebook.com/${version}/me/assigned_instagram_accounts.`,
    });
  } catch (err) {
    const extraHint =
      tokenDiagnostics && tokenDiagnostics.assignedInstagramTargetCount === 0
        ? ' Meta /debug_token also reports 0 assigned Instagram target assets on this token.'
        : '';
    checks.push({
      id: 'account',
      label: 'Assigned Instagram account',
      ok: false,
      message: `${
        err instanceof InstagramApiError
          ? err.message
          : 'Unable to retrieve assigned Instagram Professional account.'
      }${extraHint}`,
    });
  }

  if (accountReachable && resolvedIgId && /^\d{5,32}$/.test(resolvedIgId)) {
    const end = new Date();
    const start = new Date(end.getTime() - 2 * 24 * 60 * 60 * 1000);
    try {
      const insights = await fetchInstagramDailyInsights(
        accessToken,
        resolvedIgId,
        {
          startDate: start.toISOString().slice(0, 10),
          endDate: end.toISOString().slice(0, 10),
        },
        fetchFn,
        version
      );
      insightsReachable = true;
      checks.push({
        id: 'insights',
        label: 'Account insights permission',
        ok: true,
        message: insights.metricsAvailable
          ? `Insights endpoint responded (${insights.returnedDays} daily row${insights.returnedDays === 1 ? '' : 's'}).`
          : 'Insights endpoint reachable (no metrics returned for the last 3 days — accounts under 100 followers may have restricted insights).',
      });
    } catch (err) {
      checks.push({
        id: 'insights',
        label: 'Account insights permission',
        ok: false,
        message:
          err instanceof InstagramApiError
            ? err.message
            : 'Insights check failed. Confirm instagram_manage_insights is enabled and granted.',
      });
    }

    try {
      const media = await fetchInstagramMediaWithInsights(
        accessToken,
        resolvedIgId,
        1,
        fetchFn,
        version
      );
      mediaReachable = true;
      checks.push({
        id: 'media',
        label: 'Recent media endpoint',
        ok: true,
        message:
          media.items.length > 0
            ? 'Recent media and supported insights returned cleanly.'
            : 'Media endpoint reachable (no published posts found).',
      });
    } catch (err) {
      checks.push({
        id: 'media',
        label: 'Recent media endpoint',
        ok: false,
        message:
          err instanceof InstagramApiError ? err.message : 'Media endpoint check failed.',
      });
    }
  } else {
    checks.push(
      {
        id: 'insights',
        label: 'Account insights permission',
        ok: false,
        message: 'Skipped until an assigned Instagram Professional account is returned.',
      },
      {
        id: 'media',
        label: 'Recent media endpoint',
        ok: false,
        message: 'Skipped until an assigned Instagram Professional account is returned.',
      }
    );
  }

  const overallOk = accountReachable && insightsReachable && mediaReachable;
  return {
    checkedAt: new Date().toISOString(),
    apiHost: 'graph.facebook.com',
    graphApiVersion: version,
    overallOk,
    accountReachable,
    insightsReachable,
    mediaReachable,
    username,
    accountType,
    tokenDiagnostics,
    summary: overallOk
      ? 'All Instagram API with Unified Login checks passed.'
      : accountReachable
        ? 'Account assigned, but one or more insights/media checks need attention.'
        : 'No assigned Instagram Professional account could be verified.',
    checks,
  };
}
