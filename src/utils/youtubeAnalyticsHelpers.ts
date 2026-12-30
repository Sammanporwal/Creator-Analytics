export interface DailyAnalyticsRowLike {
  date: string;
  views: number;
  estimatedMinutesWatched: number;
  averageViewDurationSeconds: number;
  likes: number;
  comments: number;
  subscribersGained: number;
  subscribersLost: number;
}

export interface VideoStatisticsLike {
  videoId: string;
  title: string;
  publishedAt: string | null;
  thumbnailUrl: string | null;
  durationSeconds: number | null;
  viewCount: number | null;
  likeCount: number | null;
  commentCount: number | null;
}

export type DailySortField =
  | 'date'
  | 'views'
  | 'estimatedMinutesWatched'
  | 'averageViewDurationSeconds'
  | 'likes'
  | 'comments'
  | 'subscribersGained'
  | 'subscribersLost'
  | 'netSubscribers';

export type SortDirection = 'asc' | 'desc';

export interface DailyPeriodTotals {
  views: number;
  estimatedMinutesWatched: number;
  likes: number;
  comments: number;
  subscribersGained: number;
  subscribersLost: number;
}

export interface MetricDeltaResult {
  current: number;
  previous: number | null;
  delta: number | null;
  pctChange: number | null;
}

export interface DerivedEngagementRatio {
  ratioPct: number;
  formula: string;
  basisLabel: string;
}

export const DERIVED_ENGAGEMENT_FORMULA = '(likes + comments) ÷ cumulative views × 100';

/**
 * Returns the latest `count` daily records ordered newest-first (default 5).
 */
export function sliceLatestDailyPreview<T extends { date: string }>(
  rows: readonly T[],
  count = 5
): T[] {
  const limit = Math.max(0, Math.trunc(count));
  if (limit === 0 || rows.length === 0) return [];
  return [...rows].sort((a, b) => b.date.localeCompare(a.date)).slice(0, limit);
}

function getSortValue(row: DailyAnalyticsRowLike, field: DailySortField): number | string {
  switch (field) {
    case 'date':
      return row.date;
    case 'netSubscribers':
      return row.subscribersGained - row.subscribersLost;
    default:
      return row[field];
  }
}

/**
 * Pure comparator sort for finalized daily YouTube Analytics rows.
 */
export function sortDailyRows<T extends DailyAnalyticsRowLike>(
  rows: readonly T[],
  sortBy: DailySortField,
  direction: SortDirection = 'desc'
): T[] {
  const factor = direction === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    if (sortBy === 'date') {
      return a.date.localeCompare(b.date) * factor;
    }
    const aVal = getSortValue(a, sortBy) as number;
    const bVal = getSortValue(b, sortBy) as number;
    if (aVal !== bVal) {
      return (aVal - bVal) * factor;
    }
    // Stable secondary tie-break by newest date first.
    return b.date.localeCompare(a.date);
  });
}

export interface PaginatedResult<T> {
  items: T[];
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
  startIndex: number;
  endIndex: number;
}

/**
 * Safe client-side pagination helper clamping page bounds automatically.
 */
export function paginateRows<T>(
  rows: readonly T[],
  page: number,
  pageSize = 15
): PaginatedResult<T> {
  const safePageSize = Math.max(1, Math.trunc(pageSize));
  const totalItems = rows.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / safePageSize));
  const clampedPage = Math.max(1, Math.min(totalPages, Math.trunc(page) || 1));
  const startOffset = (clampedPage - 1) * safePageSize;
  const items = rows.slice(startOffset, startOffset + safePageSize);
  return {
    items,
    page: clampedPage,
    pageSize: safePageSize,
    totalItems,
    totalPages,
    startIndex: totalItems === 0 ? 0 : startOffset + 1,
    endIndex: totalItems === 0 ? 0 : startOffset + items.length,
  };
}

export function sumDailyTotals(rows: readonly DailyAnalyticsRowLike[]): DailyPeriodTotals {
  return rows.reduce<DailyPeriodTotals>(
    (acc, r) => ({
      views: acc.views + r.views,
      estimatedMinutesWatched: acc.estimatedMinutesWatched + r.estimatedMinutesWatched,
      likes: acc.likes + r.likes,
      comments: acc.comments + r.comments,
      subscribersGained: acc.subscribersGained + r.subscribersGained,
      subscribersLost: acc.subscribersLost + r.subscribersLost,
    }),
    {
      views: 0,
      estimatedMinutesWatched: 0,
      likes: 0,
      comments: 0,
      subscribersGained: 0,
      subscribersLost: 0,
    }
  );
}

function compareMetric(current: number, previous: number | null): MetricDeltaResult {
  if (previous === null || !Number.isFinite(previous)) {
    return { current, previous: null, delta: null, pctChange: null };
  }
  const delta = current - previous;
  // Never compute percentage change when previous denominator is zero or negative.
  const pctChange = previous > 0 ? Number(((delta / previous) * 100).toFixed(1)) : null;
  return { current, previous, delta, pctChange };
}

/**
 * Compares the selected period totals against the preceding equal-length period.
 * Returns `pctChange: null` whenever the prior period is unavailable or has a zero denominator.
 */
export function computePeriodComparison(
  currentTotals: DailyPeriodTotals,
  previousTotals: DailyPeriodTotals | null | undefined
): {
  views: MetricDeltaResult;
  estimatedMinutesWatched: MetricDeltaResult;
  likes: MetricDeltaResult;
  comments: MetricDeltaResult;
  netSubscribers: MetricDeltaResult;
} {
  const prev = previousTotals ?? null;
  const currentNet = currentTotals.subscribersGained - currentTotals.subscribersLost;
  const prevNet = prev ? prev.subscribersGained - prev.subscribersLost : null;

  return {
    views: compareMetric(currentTotals.views, prev ? prev.views : null),
    estimatedMinutesWatched: compareMetric(
      currentTotals.estimatedMinutesWatched,
      prev ? prev.estimatedMinutesWatched : null
    ),
    likes: compareMetric(currentTotals.likes, prev ? prev.likes : null),
    comments: compareMetric(currentTotals.comments, prev ? prev.comments : null),
    netSubscribers: {
      current: currentNet,
      previous: prevNet,
      delta: prevNet === null ? null : currentNet - prevNet,
      // Net subscriber change can cross zero/negative, so percentage change is often misleading.
      pctChange: null,
    },
  };
}

/**
 * Returns the top `limit` videos ranked strictly by non-null cumulative Data API v3 `viewCount`.
 */
export function computeTopVideos<T extends VideoStatisticsLike>(
  videos: readonly T[],
  limit = 5
): T[] {
  const max = Math.max(0, Math.trunc(limit));
  if (max === 0) return [];
  return [...videos]
    .filter((v) => typeof v.viewCount === 'number' && Number.isFinite(v.viewCount) && v.viewCount >= 0)
    .sort((a, b) => (b.viewCount ?? 0) - (a.viewCount ?? 0))
    .slice(0, max);
}

/**
 * Computes a clearly labeled derived engagement ratio ONLY when all required cumulative counters
 * are finite non-null numbers and `viewCount > 0`.
 */
export function computeLikeCommentRatio(
  likeCount: number | null | undefined,
  commentCount: number | null | undefined,
  viewCount: number | null | undefined
): DerivedEngagementRatio | null {
  if (
    typeof likeCount !== 'number' ||
    typeof commentCount !== 'number' ||
    typeof viewCount !== 'number'
  ) {
    return null;
  }
  if (!Number.isFinite(likeCount) || !Number.isFinite(commentCount) || !Number.isFinite(viewCount)) {
    return null;
  }
  if (likeCount < 0 || commentCount < 0 || viewCount <= 0) {
    return null;
  }
  const ratioPct = Number((((likeCount + commentCount) / viewCount) * 100).toFixed(2));
  return {
    ratioPct,
    formula: DERIVED_ENGAGEMENT_FORMULA,
    basisLabel: 'Derived metric · Data API v3 cumulative totals',
  };
}

export function formatPctDelta(pct: number | null | undefined): string | null {
  if (typeof pct !== 'number' || !Number.isFinite(pct)) return null;
  return `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`;
}

export function shortenVideoLabel(title: string, maxLength = 22): string {
  const cleaned = title.trim();
  if (cleaned.length <= maxLength) return cleaned;
  return `${cleaned.slice(0, Math.max(1, maxLength - 1)).trimEnd()}…`;
}

export interface AggregatedAnalyticsBucket {
  bucketKey: string;
  label: string;
  startDate: string;
  endDate: string;
  daysIncluded: number;
  views: number;
  estimatedMinutesWatched: number;
  likes: number;
  comments: number;
  subscribersGained: number;
  subscribersLost: number;
  netSubscribers: number;
}

function isoWeekStartUtc(dateStr: string): string {
  const dt = new Date(`${dateStr}T00:00:00Z`);
  if (Number.isNaN(dt.getTime())) return dateStr;
  const day = dt.getUTCDay(); // 0 = Sun, 1 = Mon, ...
  const diffToMonday = day === 0 ? -6 : 1 - day;
  dt.setUTCDate(dt.getUTCDate() + diffToMonday);
  return dt.toISOString().slice(0, 10);
}

/**
 * Aggregates finalized daily YouTube Analytics rows into Monday-aligned weekly buckets.
 * Never fabricates missing days; `daysIncluded` reports how many finalized rows fell inside each week.
 */
export function aggregateDailyToWeekly(
  rows: readonly DailyAnalyticsRowLike[]
): AggregatedAnalyticsBucket[] {
  const buckets = new Map<string, AggregatedAnalyticsBucket>();
  const sorted = [...rows].sort((a, b) => a.date.localeCompare(b.date));

  for (const r of sorted) {
    const weekStart = isoWeekStartUtc(r.date);
    const existing = buckets.get(weekStart);
    if (!existing) {
      buckets.set(weekStart, {
        bucketKey: weekStart,
        label: weekStart.slice(5),
        startDate: r.date,
        endDate: r.date,
        daysIncluded: 1,
        views: r.views,
        estimatedMinutesWatched: r.estimatedMinutesWatched,
        likes: r.likes,
        comments: r.comments,
        subscribersGained: r.subscribersGained,
        subscribersLost: r.subscribersLost,
        netSubscribers: r.subscribersGained - r.subscribersLost,
      });
    } else {
      existing.endDate = r.date;
      existing.daysIncluded += 1;
      existing.views += r.views;
      existing.estimatedMinutesWatched += r.estimatedMinutesWatched;
      existing.likes += r.likes;
      existing.comments += r.comments;
      existing.subscribersGained += r.subscribersGained;
      existing.subscribersLost += r.subscribersLost;
      existing.netSubscribers = existing.subscribersGained - existing.subscribersLost;
    }
  }

  return Array.from(buckets.values()).sort((a, b) => a.bucketKey.localeCompare(b.bucketKey));
}

/**
 * Aggregates finalized daily YouTube Analytics rows into calendar-month (`YYYY-MM`) buckets.
 */
export function aggregateDailyToMonthly(
  rows: readonly DailyAnalyticsRowLike[]
): AggregatedAnalyticsBucket[] {
  const buckets = new Map<string, AggregatedAnalyticsBucket>();
  const sorted = [...rows].sort((a, b) => a.date.localeCompare(b.date));

  for (const r of sorted) {
    const monthKey = r.date.slice(0, 7);
    const existing = buckets.get(monthKey);
    if (!existing) {
      buckets.set(monthKey, {
        bucketKey: monthKey,
        label: monthKey,
        startDate: r.date,
        endDate: r.date,
        daysIncluded: 1,
        views: r.views,
        estimatedMinutesWatched: r.estimatedMinutesWatched,
        likes: r.likes,
        comments: r.comments,
        subscribersGained: r.subscribersGained,
        subscribersLost: r.subscribersLost,
        netSubscribers: r.subscribersGained - r.subscribersLost,
      });
    } else {
      existing.endDate = r.date;
      existing.daysIncluded += 1;
      existing.views += r.views;
      existing.estimatedMinutesWatched += r.estimatedMinutesWatched;
      existing.likes += r.likes;
      existing.comments += r.comments;
      existing.subscribersGained += r.subscribersGained;
      existing.subscribersLost += r.subscribersLost;
      existing.netSubscribers = existing.subscribersGained - existing.subscribersLost;
    }
  }

  return Array.from(buckets.values()).sort((a, b) => a.bucketKey.localeCompare(b.bucketKey));
}

export interface ChannelAverages {
  avgDailyViews: number | null;
  avgDailyWatchMinutes: number | null;
  avgViewsPerLoadedVideo: number | null;
  daysEvaluated: number;
  videosEvaluated: number;
}

export function computeChannelAverages(
  rows: readonly DailyAnalyticsRowLike[],
  videos: readonly VideoStatisticsLike[]
): ChannelAverages {
  const days = rows.length;
  const totals = sumDailyTotals(rows);
  const validVideoViews = videos
    .map((v) => v.viewCount)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0);

  return {
    avgDailyViews: days > 0 ? Math.round(totals.views / days) : null,
    avgDailyWatchMinutes: days > 0 ? Math.round(totals.estimatedMinutesWatched / days) : null,
    avgViewsPerLoadedVideo:
      validVideoViews.length > 0
        ? Math.round(validVideoViews.reduce((s, v) => s + v, 0) / validVideoViews.length)
        : null,
    daysEvaluated: days,
    videosEvaluated: validVideoViews.length,
  };
}

export function identifyBestDay<T extends DailyAnalyticsRowLike>(rows: readonly T[]): T | null {
  if (rows.length === 0) return null;
  let best = rows[0];
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].views > best.views) {
      best = rows[i];
    } else if (rows[i].views === best.views && rows[i].date > best.date) {
      best = rows[i];
    }
  }
  return best;
}

export function validateCustomDateRange(
  startDate: string,
  endDate: string
): { valid: true; startDate: string; endDate: string; days: number } | { valid: false; error: string } {
  const re = /^\d{4}-\d{2}-\d{2}$/;
  const s = startDate.trim();
  const e = endDate.trim();
  if (!re.test(s) || !re.test(e)) {
    return { valid: false, error: 'Use YYYY-MM-DD format for both start and end dates.' };
  }
  const sMs = Date.parse(`${s}T00:00:00Z`);
  const eMs = Date.parse(`${e}T00:00:00Z`);
  if (!Number.isFinite(sMs) || !Number.isFinite(eMs)) {
    return { valid: false, error: 'One of the selected dates is invalid.' };
  }
  if (sMs > eMs) {
    return { valid: false, error: 'Start date must be on or before end date.' };
  }
  const days = Math.floor((eMs - sMs) / (24 * 60 * 60 * 1000)) + 1;
  if (days > 366) {
    return { valid: false, error: 'Custom range cannot exceed 366 days.' };
  }
  if (eMs > Date.now() + 24 * 60 * 60 * 1000) {
    return { valid: false, error: 'End date cannot be in the future.' };
  }
  return { valid: true, startDate: s, endDate: e, days };
}

/**
 * Neutralizes spreadsheet formula injection (CWE-1236) and escapes CSV values per RFC 4180.
 */
export function neutralizeCsvCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return '';
  let str = String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildSafeCsv(
  headers: readonly string[],
  rows: ReadonlyArray<ReadonlyArray<string | number | boolean | null | undefined>>
): string {
  const headerLine = headers.map((h) => neutralizeCsvCell(h)).join(',');
  const dataLines = rows.map((row) => row.map((cell) => neutralizeCsvCell(cell)).join(','));
  return [headerLine, ...dataLines].join('\r\n');
}
