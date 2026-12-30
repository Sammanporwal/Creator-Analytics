import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  AlertCircle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Info,
  RefreshCw,
  Youtube,
} from 'lucide-react';
import { useYouTubeOAuth } from '../../hooks/useYouTubeOAuth';
import {
  KpiGridSkeleton,
  TableCardSkeleton,
} from '../../components/dashboard/DashboardSkeletons';
import { KpiCard } from '../../components/dashboard/KpiCard';
import { AnimatedBanner, SPRING_CRISP } from '../../components/motion/MotionPrimitives';
import {
  type DailyAnalyticsRowLike,
  type DailySortField,
  type SortDirection,
  buildSafeCsv,
  paginateRows,
  sortDailyRows,
  sumDailyTotals,
  validateCustomDateRange,
} from '../../utils/youtubeAnalyticsHelpers';

type RangeDays = 7 | 28 | 90;
const PAGE_SIZE = 15;

interface DailyReportMeta {
  startDate: string;
  endDate: string;
  earliestReturnedDate: string | null;
  latestReturnedDate: string | null;
  requestedDays: number;
  returnedDays: number;
  missingDays: number;
  reportingTimezone: string;
  reportingDelayNote: string;
  fetchedAt: string | null;
  cacheStatus: 'fresh' | 'cache_hit' | 'stale_fallback' | 'throttled';
  stale: boolean;
  throttled: boolean;
  retryAfterSeconds: number;
  refreshError: { code: string; message: string } | null;
}

function parseRangeParam(raw: string | null): RangeDays {
  if (raw === '7') return 7;
  if (raw === '90') return 90;
  return 28;
}

function buildUtcDateRange(days: RangeDays): { startDate: string; endDate: string } {
  const today = new Date();
  const end = new Date(
    Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - 1)
  );
  const start = new Date(end.getTime() - (days - 1) * 24 * 60 * 60 * 1000);
  return {
    startDate: start.toISOString().slice(0, 10),
    endDate: end.toISOString().slice(0, 10),
  };
}

function formatDurationSeconds(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function formatTimestamp(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

export function DashboardYouTubeDailyPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const oauth = useYouTubeOAuth();
  const rangeDays = parseRangeParam(searchParams.get('range'));

  const [rows, setRows] = useState<DailyAnalyticsRowLike[]>([]);
  const [meta, setMeta] = useState<DailyReportMeta | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<{ code?: string; message: string } | null>(null);

  const [sortBy, setSortBy] = useState<DailySortField>('date');
  const [sortDir, setSortDir] = useState<SortDirection>('desc');
  const [page, setPage] = useState(1);
  const [customOpen, setCustomOpen] = useState(false);
  const [customStart, setCustomStart] = useState(() => buildUtcDateRange(28).startDate);
  const [customEnd, setCustomEnd] = useState(() => buildUtcDateRange(28).endDate);
  const [customRangeActive, setCustomRangeActive] = useState<{ startDate: string; endDate: string } | null>(null);
  const [customError, setCustomError] = useState<string | null>(null);

  const reqIdRef = useRef(0);

  const fetchDaily = useCallback(
    async (
      days: RangeDays,
      forceRefresh = false,
      explicitRange?: { startDate: string; endDate: string } | null
    ) => {
    const reqId = ++reqIdRef.current;
    const windowRange = explicitRange || buildUtcDateRange(days);

    if (forceRefresh) {
      setRefreshing(true);
      setNotice(null);
    } else {
      setLoading(true);
    }
    setError(null);

    try {
      const query = new URLSearchParams({
        startDate: windowRange.startDate,
        endDate: windowRange.endDate,
      });
      if (forceRefresh) query.set('refresh', 'true');

      const res = await fetch(`/api/private/analytics/youtube/daily?${query.toString()}`, {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      if (reqId !== reqIdRef.current) return;

      const data = (await res.json()) as {
        ok: boolean;
        rows?: DailyAnalyticsRowLike[];
        startDate?: string;
        endDate?: string;
        earliestReturnedDate?: string | null;
        latestReturnedDate?: string | null;
        requestedDays?: number;
        returnedDays?: number;
        missingDays?: number;
        reportingTimezone?: string;
        reportingDelayNote?: string;
        fetchedAt?: string;
        cacheStatus?: DailyReportMeta['cacheStatus'];
        stale?: boolean;
        throttled?: boolean;
        retryAfterSeconds?: number;
        refreshError?: { code: string; message: string } | null;
        error?: string;
        errorCode?: string;
      };

      if (!res.ok || !data.ok) {
        setRows([]);
        setMeta(null);
        setError({
          code: data.errorCode,
          message: data.error || 'Daily YouTube Analytics records are unavailable right now.',
        });
        return;
      }

      const validRows = Array.isArray(data.rows) ? data.rows : [];
      setRows(validRows);
      setMeta({
        startDate: data.startDate || windowRange.startDate,
        endDate: data.endDate || windowRange.endDate,
        earliestReturnedDate:
          data.earliestReturnedDate ??
          (validRows.length > 0 ? [...validRows].sort((a, b) => a.date.localeCompare(b.date))[0].date : null),
        latestReturnedDate:
          data.latestReturnedDate ??
          (validRows.length > 0 ? [...validRows].sort((a, b) => b.date.localeCompare(a.date))[0].date : null),
        requestedDays: typeof data.requestedDays === 'number' ? data.requestedDays : days,
        returnedDays: typeof data.returnedDays === 'number' ? data.returnedDays : validRows.length,
        missingDays:
          typeof data.missingDays === 'number'
            ? data.missingDays
            : Math.max(0, days - validRows.length),
        reportingTimezone: data.reportingTimezone || 'America/Los_Angeles',
        reportingDelayNote:
          data.reportingDelayNote ||
          'YouTube Analytics reports daily metrics in Pacific Time (PT). Recent dates are commonly delayed 24–72 hours, and days with no finalized activity may be omitted by Google.',
        fetchedAt: data.fetchedAt || null,
        cacheStatus: data.cacheStatus || 'fresh',
        stale: Boolean(data.stale),
        throttled: Boolean(data.throttled),
        retryAfterSeconds: data.retryAfterSeconds || 0,
        refreshError: data.refreshError || null,
      });

      if (data.throttled && data.retryAfterSeconds) {
        setNotice(
          `Showing cached daily records to protect API quota. Next manual refresh in ${data.retryAfterSeconds}s.`
        );
      } else if (data.stale && data.refreshError) {
        setNotice(
          `Refresh hit a temporary API limit (${data.refreshError.message}). Showing previously cached records.`
        );
      } else if (forceRefresh) {
        setNotice('Daily YouTube Analytics records refreshed.');
      }
    } catch {
      if (reqId !== reqIdRef.current) return;
      setError({ message: 'Network error while loading daily YouTube Analytics records.' });
    } finally {
      if (reqId === reqIdRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    if (oauth.loading) return;
    if (!oauth.youtubeConnected) {
      setLoading(false);
      return;
    }
    void fetchDaily(rangeDays, false, customRangeActive);
  }, [oauth.loading, oauth.youtubeConnected, rangeDays, customRangeActive, fetchDaily]);

  const handleRangeChange = (nextDays: RangeDays) => {
    setCustomRangeActive(null);
    setCustomOpen(false);
    setCustomError(null);
    const next = new URLSearchParams(searchParams);
    next.set('range', String(nextDays));
    setSearchParams(next, { replace: true });
    setPage(1);
  };

  const handleApplyCustomRange = () => {
    const check = validateCustomDateRange(customStart, customEnd);
    if (!check.valid) {
      setCustomError(check.error);
      return;
    }
    setCustomError(null);
    setCustomRangeActive({ startDate: check.startDate, endDate: check.endDate });
    setPage(1);
  };

  const handleExportCsv = () => {
    if (sortedRows.length === 0) return;
    const headers = [
      'Date (PT)',
      'Views',
      'Watch Time (min)',
      'Avg View Duration (sec)',
      'Likes',
      'Comments',
      'Subscribers Gained',
      'Subscribers Lost',
      'Net Subscribers',
    ];
    const dataRows = sortedRows.map((r) => [
      r.date,
      r.views,
      r.estimatedMinutesWatched,
      r.averageViewDurationSeconds,
      r.likes,
      r.comments,
      r.subscribersGained,
      r.subscribersLost,
      r.subscribersGained - r.subscribersLost,
    ]);
    const csv = buildSafeCsv(headers, dataRows);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    const fileLabel = customRangeActive
      ? `${customRangeActive.startDate}_to_${customRangeActive.endDate}`
      : `${rangeDays}d`;
    anchor.download = `creatorpulse-youtube-daily-${fileLabel}.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
    setNotice(`Exported ${sortedRows.length} finalized daily row${sortedRows.length === 1 ? '' : 's'} to CSV.`);
  };

  const handleSort = (field: DailySortField) => {
    if (sortBy === field) {
      setSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortBy(field);
      setSortDir('desc');
    }
    setPage(1);
  };

  const sortedRows = useMemo(() => sortDailyRows(rows, sortBy, sortDir), [rows, sortBy, sortDir]);
  const paged = useMemo(() => paginateRows(sortedRows, page, PAGE_SIZE), [sortedRows, page]);
  const totals = useMemo(() => sumDailyTotals(rows), [rows]);

  const renderSortIcon = (field: DailySortField) => {
    if (sortBy !== field) {
      return <ArrowUpDown className="w-3 h-3 text-slate-400" aria-hidden="true" />;
    }
    return sortDir === 'asc' ? (
      <ArrowUp className="w-3 h-3 text-blue-600 dark:text-blue-400" aria-hidden="true" />
    ) : (
      <ArrowDown className="w-3 h-3 text-blue-600 dark:text-blue-400" aria-hidden="true" />
    );
  };

  const columns: Array<{
    field: DailySortField;
    label: string;
    align: 'left' | 'right';
  }> = [
    { field: 'date', label: 'Date (PT)', align: 'left' },
    { field: 'views', label: 'Views', align: 'right' },
    { field: 'estimatedMinutesWatched', label: 'Watch time (min)', align: 'right' },
    { field: 'averageViewDurationSeconds', label: 'Avg duration', align: 'right' },
    { field: 'likes', label: 'Likes', align: 'right' },
    { field: 'comments', label: 'Comments', align: 'right' },
    { field: 'subscribersGained', label: 'Subs gained', align: 'right' },
    { field: 'subscribersLost', label: 'Subs lost', align: 'right' },
    { field: 'netSubscribers', label: 'Net subs', align: 'right' },
  ];

  const fetchedLabel = formatTimestamp(meta?.fetchedAt);
  const netTotal = totals.subscribersGained - totals.subscribersLost;

  return (
    <div className="space-y-6 animate-fade-up">
      {/* Header & navigation */}
      <div className="flex flex-col gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
        <Link
          to="/app/youtube"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white w-fit transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
          Back to Analytics
        </Link>

        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="space-y-1">
            <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              Daily YouTube Breakdown
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Complete finalized daily records from the official YouTube Analytics API
              {meta ? ` · ${meta.reportingTimezone}` : ''}.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div
              role="group"
              aria-label="Daily records date range"
              className="inline-flex items-center p-1 rounded-lg bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700"
            >
              {([7, 28, 90] as RangeDays[]).map((d) => {
                const isActive = !customRangeActive && rangeDays === d;
                return (
                  <button
                    key={d}
                    type="button"
                    onClick={() => handleRangeChange(d)}
                    className={`relative px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      isActive
                        ? 'text-slate-900 dark:text-white'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {isActive && (
                      <motion.span
                        layoutId="daily-range-pill"
                        transition={SPRING_CRISP}
                        className="absolute inset-0 rounded-md bg-white dark:bg-slate-900 shadow-sm"
                        aria-hidden="true"
                      />
                    )}
                    <span className="relative z-10">{d}d</span>
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => setCustomOpen((prev) => !prev)}
                className={`relative px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  customRangeActive
                    ? 'text-slate-900 dark:text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {customRangeActive && (
                  <motion.span
                    layoutId="daily-range-pill"
                    transition={SPRING_CRISP}
                    className="absolute inset-0 rounded-md bg-white dark:bg-slate-900 shadow-sm"
                    aria-hidden="true"
                  />
                )}
                <span className="relative z-10">Custom</span>
              </button>
            </div>

            {oauth.youtubeConnected && rows.length > 0 && (
              <button
                type="button"
                onClick={handleExportCsv}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                Export CSV
              </button>
            )}

            {oauth.youtubeConnected && (
              <button
                type="button"
                disabled={loading || refreshing}
                onClick={() => void fetchDaily(rangeDays, true, customRangeActive)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 transition-colors whitespace-nowrap"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                {refreshing ? 'Refreshing...' : 'Refresh'}
              </button>
            )}
          </div>
        </div>

        <AnimatedBanner show={customOpen} bannerKey="custom-range-bar">
          <div className="flex flex-wrap items-end gap-3 p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#080D1A] text-xs">
            <label className="space-y-1">
              <span className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                Start date
              </span>
              <input
                type="date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1120] text-slate-900 dark:text-slate-100 font-mono text-xs"
              />
            </label>
            <label className="space-y-1">
              <span className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                End date
              </span>
              <input
                type="date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1120] text-slate-900 dark:text-slate-100 font-mono text-xs"
              />
            </label>
            <button
              type="button"
              onClick={handleApplyCustomRange}
              className="px-3 py-1.5 rounded-md bg-blue-700 hover:bg-blue-800 text-white font-medium transition-colors"
            >
              Apply range
            </button>
            {customError && (
              <span className="text-rose-700 dark:text-rose-400 text-[11px]">{customError}</span>
            )}
          </div>
        </AnimatedBanner>
      </div>

      {/* Disconnected state */}
      {!oauth.loading && !oauth.youtubeConnected ? (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] p-8 text-center space-y-4">
          <div className="w-11 h-11 rounded-full bg-red-50 dark:bg-red-950/40 flex items-center justify-center mx-auto">
            <Youtube className="w-5 h-5 text-red-600 dark:text-red-400" aria-hidden="true" />
          </div>
          <div className="space-y-1 max-w-md mx-auto">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Connect your YouTube channel
            </h2>
            <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              Daily historical breakdowns require read-only Google OAuth access to your channel&apos;s
              YouTube Analytics API reports.
            </p>
          </div>
          <div className="flex items-center justify-center gap-3">
            <button
              type="button"
              disabled={oauth.busyPlatform === 'youtube' || !oauth.youtubeConfigured}
              onClick={() => void oauth.authorize('youtube')}
              className="px-4 py-2 text-xs font-medium rounded-lg bg-red-600 hover:bg-red-700 text-white disabled:opacity-60 transition-colors"
            >
              {oauth.busyPlatform === 'youtube' ? 'Redirecting...' : 'Connect YouTube'}
            </button>
            <Link
              to="/app/youtube"
              className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
            >
              Return to overview
            </Link>
          </div>
        </section>
      ) : oauth.loading || loading ? (
        <div className="space-y-6">
          <KpiGridSkeleton count={4} />
          <TableCardSkeleton rows={8} columns={6} />
        </div>
      ) : error ? (
        <div
          role="alert"
          className="rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs text-amber-900 dark:text-amber-200"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{error.message}</span>
          </div>
          {(error.code === 'token_expired' ||
            error.code === 'token_revoked' ||
            error.code === 'missing_permission') && (
            <button
              type="button"
              onClick={() => void oauth.authorize('youtube')}
              className="px-3 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white font-medium whitespace-nowrap self-start sm:self-auto"
            >
              Reconnect YouTube
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-6 animate-tab-enter">
          <AnimatedBanner show={Boolean(notice)} bannerKey={notice || 'notice'}>
            <div
              role="status"
              className="flex items-start gap-2.5 px-4 py-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/50 text-xs text-slate-700 dark:text-slate-200"
            >
              <Info className="w-4 h-4 shrink-0 mt-0.5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
              <span>{notice}</span>
            </div>
          </AnimatedBanner>

          {/* Freshness & window summary line (clean, zero pill clutter) */}
          {meta && (
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#080D1A] text-xs text-slate-600 dark:text-slate-400">
              <span className="inline-flex items-center gap-1.5 text-slate-800 dark:text-slate-200 font-medium">
                <Clock className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
                {meta.returnedDays} of {meta.requestedDays} days returned
              </span>
              <span>
                Window:{' '}
                <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                  {meta.startDate} – {meta.endDate}
                </span>
              </span>
              {meta.latestReturnedDate && (
                <span>
                  Latest finalized date:{' '}
                  <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                    {meta.latestReturnedDate}
                  </span>
                </span>
              )}
              {fetchedLabel && (
                <span>
                  Retrieved:{' '}
                  <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                    {fetchedLabel}
                  </span>
                </span>
              )}
              <span>
                Status:{' '}
                <span className="font-medium text-slate-800 dark:text-slate-200">
                  {meta.stale
                    ? 'Stale fallback'
                    : meta.cacheStatus === 'cache_hit'
                      ? 'Cached'
                      : meta.cacheStatus === 'throttled'
                        ? 'Cooldown active'
                        : 'Fresh'}
                </span>
              </span>
            </div>
          )}

          {/* Totals strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <KpiCard
              label={`Views (${rangeDays}d total)`}
              value={totals.views.toLocaleString()}
              meta="Sum of returned finalized rows"
            />
            <KpiCard
              label={`Watch time (${rangeDays}d total)`}
              value={`${Math.round(totals.estimatedMinutesWatched / 60).toLocaleString()} hrs`}
              meta={`${totals.estimatedMinutesWatched.toLocaleString()} minutes`}
            />
            <KpiCard
              label={`Engagement (${rangeDays}d total)`}
              value={totals.likes.toLocaleString()}
              meta={`Likes · ${totals.comments.toLocaleString()} comments`}
            />
            <KpiCard
              label={`Net subscribers (${rangeDays}d)`}
              value={`${netTotal >= 0 ? '+' : ''}${netTotal.toLocaleString()}`}
              meta={`+${totals.subscribersGained.toLocaleString()} gained · -${totals.subscribersLost.toLocaleString()} lost`}
            />
          </div>

          {/* Sortable, paginated full records table */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  All daily records ({rows.length})
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Click any column header to sort. Missing dates omitted by Google are never filled
                  with estimates.
                </p>
              </div>
              {rows.length > 0 && (
                <p className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                  Showing {paged.startIndex}–{paged.endIndex} of {paged.totalItems}
                </p>
              )}
            </div>

            {rows.length === 0 ? (
              <div className="p-8 text-center space-y-2 text-xs text-slate-500 dark:text-slate-400">
                <p className="font-medium text-slate-800 dark:text-slate-200">
                  No finalized daily records returned for this period.
                </p>
                <p>{meta?.reportingDelayNote}</p>
              </div>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-900/60 text-slate-600 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                      <tr>
                        {columns.map((col) => {
                          const isActive = sortBy === col.field;
                          return (
                            <th
                              key={col.field}
                              scope="col"
                              aria-sort={
                                isActive
                                  ? sortDir === 'asc'
                                    ? 'ascending'
                                    : 'descending'
                                  : 'none'
                              }
                              className={`py-2.5 px-4 font-medium whitespace-nowrap ${col.align === 'right' ? 'text-right' : 'text-left'}`}
                            >
                              <button
                                type="button"
                                onClick={() => handleSort(col.field)}
                                className={`inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white transition-colors ${col.align === 'right' ? 'flex-row-reverse' : ''}`}
                              >
                                <span>{col.label}</span>
                                {renderSortIcon(col.field)}
                              </button>
                            </th>
                          );
                        })}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
                      {paged.items.map((row) => {
                        const net = row.subscribersGained - row.subscribersLost;
                        return (
                          <tr
                            key={row.date}
                            className="hover:bg-slate-50 dark:hover:bg-slate-900/40 transition-colors"
                          >
                            <td className="py-3 px-4 font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                              {row.date}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                              {row.views.toLocaleString()}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                              {row.estimatedMinutesWatched.toLocaleString()}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                              {formatDurationSeconds(row.averageViewDurationSeconds)}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                              {row.likes.toLocaleString()}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                              {row.comments.toLocaleString()}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                              +{row.subscribersGained.toLocaleString()}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-rose-700 dark:text-rose-400">
                              -{row.subscribersLost.toLocaleString()}
                            </td>
                            <td
                              className={`py-3 px-4 text-right font-mono tabular-nums font-medium ${
                                net > 0
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : net < 0
                                    ? 'text-rose-700 dark:text-rose-400'
                                    : 'text-slate-600 dark:text-slate-400'
                              }`}
                            >
                              {net > 0 ? `+${net.toLocaleString()}` : net.toLocaleString()}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Pagination controls */}
                {paged.totalPages > 1 && (
                  <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-[#080D1A] flex items-center justify-between gap-4">
                    <button
                      type="button"
                      disabled={paged.page <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-800 disabled:opacity-50 transition-colors"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
                      Previous
                    </button>
                    <span className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400">
                      Page {paged.page} of {paged.totalPages}
                    </span>
                    <button
                      type="button"
                      disabled={paged.page >= paged.totalPages}
                      onClick={() => setPage((p) => Math.min(paged.totalPages, p + 1))}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-800 disabled:opacity-50 transition-colors"
                    >
                      Next
                      <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                )}
              </>
            )}
          </section>

          {meta && (
            <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
              {meta.reportingDelayNote}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
