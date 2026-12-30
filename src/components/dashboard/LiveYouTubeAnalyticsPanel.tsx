import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  AlertCircle,
  ArrowRight,
  Clock,
  ExternalLink,
  Eye,
  Info,
  RefreshCw,
  Unplug,
  Users,
  Video,
  Youtube,
} from 'lucide-react';
import { MultiSeriesAreaChart, MultiSeriesBarChart } from '../charts/AnalyticsCharts';
import { AnimatedBanner, SPRING_CRISP } from '../motion/MotionPrimitives';
import {
  ChartCardSkeleton,
  KpiGridSkeleton,
  TableCardSkeleton,
} from './DashboardSkeletons';
import { KpiCard } from './KpiCard';
import {
  type DailyPeriodTotals,
  aggregateDailyToMonthly,
  aggregateDailyToWeekly,
  computeChannelAverages,
  computeLikeCommentRatio,
  computePeriodComparison,
  computeTopVideos,
  formatPctDelta,
  identifyBestDay,
  shortenVideoLabel,
  sliceLatestDailyPreview,
  sumDailyTotals,
} from '../../utils/youtubeAnalyticsHelpers';

type CacheStatus = 'fresh' | 'cache_hit' | 'stale_fallback' | 'throttled';
type ViewGranularity = 'daily' | 'weekly' | 'monthly';

interface ObservedCounterChanges {
  previousFetchedAt: string;
  viewDelta: number | null;
  likeDelta: number | null;
  commentDelta: number | null;
}

interface LiveYouTubeChannel {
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

interface LiveYouTubeVideo {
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

interface LatestMeta {
  fetchedAt: string | null;
  expiresAt: string | null;
  previousFetchedAt: string | null;
  latestPublishedVideoAt: string | null;
  cacheAgeSeconds: number | null;
  cacheStatus: CacheStatus;
  cacheLayer?: 'upstream' | 'memory' | 'redis';
  backgroundRefreshTriggered?: boolean;
  stale: boolean;
  throttled: boolean;
  retryAfterSeconds: number;
  refreshError: { code: string; message: string } | null;
  channelObservedChanges: ObservedCounterChanges | null;
  pagination: {
    requestedLimit: number;
    discoveredCount: number;
    returnedCount: number;
    pagesFetched: number;
    hasMore: boolean;
  };
  realtimeLimitationNote: string;
}

interface DailyAnalyticsRow {
  date: string;
  views: number;
  estimatedMinutesWatched: number;
  averageViewDurationSeconds: number;
  likes: number;
  comments: number;
  subscribersGained: number;
  subscribersLost: number;
}

interface PreviousPeriodSummary {
  startDate: string;
  endDate: string;
  requestedDays: number;
  returnedDays: number;
  earliestReturnedDate: string | null;
  latestReturnedDate: string | null;
  stale: boolean;
  fetchedAt: string;
  totals: DailyPeriodTotals;
}

interface DailyReportMeta {
  earliestReturnedDate: string | null;
  latestReturnedDate: string | null;
  requestedDays: number;
  returnedDays: number;
  missingDays: number;
  reportingTimezone: string;
  reportingDelayNote: string;
  fetchedAt: string | null;
  cacheStatus: CacheStatus;
  stale: boolean;
  refreshError: { code: string; message: string } | null;
  previousPeriod: PreviousPeriodSummary | null;
}

interface LiveYouTubeAnalyticsPanelProps {
  onReconnect?: () => void;
  onDisconnect?: () => void;
  disconnectBusy?: boolean;
}

type RangeDays = 7 | 28 | 90;

const DEFAULT_REALTIME_NOTE =
  "YouTube Studio's 60-minute and 48-hour realtime reports are not available via official public APIs. Data API v3 counters below represent latest cumulative lifetime totals, and any delta shown is strictly an observed change between two fetched snapshots.";

function buildDateRange(days: RangeDays): { startDate: string; endDate: string } {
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

function formatOptionalCount(value: number | null | undefined, fallback = 'Unavailable'): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return value.toLocaleString();
}

function formatDurationSeconds(seconds: number | null | undefined): string {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return '—';
  const total = Math.round(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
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

function formatSignedDelta(delta: number | null | undefined): string | null {
  if (typeof delta !== 'number' || !Number.isFinite(delta)) return null;
  return `${delta >= 0 ? '+' : ''}${delta.toLocaleString()}`;
}

function formatCacheAge(seconds: number | null | undefined): string {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return 'just now';
  if (seconds < 60) return `${seconds}s ago`;
  const mins = Math.floor(seconds / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h ago`;
}

function cacheStatusLabel(status: CacheStatus, stale: boolean): { label: string; className: string } {
  if (stale || status === 'stale_fallback') {
    return {
      label: 'Stale fallback',
      className: 'text-amber-700 dark:text-amber-400',
    };
  }
  if (status === 'throttled') {
    return {
      label: 'Cooldown active',
      className: 'text-slate-600 dark:text-slate-400',
    };
  }
  if (status === 'cache_hit') {
    return {
      label: 'Cached',
      className: 'text-blue-700 dark:text-blue-400',
    };
  }
  return {
    label: 'Fresh',
    className: 'text-emerald-700 dark:text-emerald-400',
  };
}

export function LiveYouTubeAnalyticsPanel({
  onReconnect,
  onDisconnect,
  disconnectBusy = false,
}: LiveYouTubeAnalyticsPanelProps) {
  const [rangeDays, setRangeDays] = useState<RangeDays>(28);
  const [granularity, setGranularity] = useState<ViewGranularity>('daily');
  const [latestLoading, setLatestLoading] = useState(true);
  const [dailyLoading, setDailyLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshNotice, setRefreshNotice] = useState<string | null>(null);

  const [channel, setChannel] = useState<LiveYouTubeChannel | null>(null);
  const [videos, setVideos] = useState<LiveYouTubeVideo[]>([]);
  const [latestMeta, setLatestMeta] = useState<LatestMeta | null>(null);
  const [analyticsPermissionGranted, setAnalyticsPermissionGranted] = useState<boolean>(true);
  const [rows, setRows] = useState<DailyAnalyticsRow[]>([]);
  const [reportMeta, setReportMeta] = useState<DailyReportMeta | null>(null);
  const [metricsAvailable, setMetricsAvailable] = useState<boolean>(false);
  const [channelError, setChannelError] = useState<{ code?: string; message: string } | null>(null);
  const [dailyError, setDailyError] = useState<{ code?: string; message: string } | null>(null);
  const [dateWindow, setDateWindow] = useState(() => buildDateRange(28));

  const latestReqIdRef = useRef(0);
  const dailyReqIdRef = useRef(0);
  const hasLoadedLatestRef = useRef(false);

  const fetchLatestSnapshot = useCallback(async (forceRefresh = false): Promise<boolean> => {
    const reqId = ++latestReqIdRef.current;
    if (forceRefresh) {
      setRefreshing(true);
      setRefreshNotice(null);
    } else if (!hasLoadedLatestRef.current) {
      setLatestLoading(true);
    }
    setChannelError(null);

    try {
      const params = new URLSearchParams({ maxVideos: '25' });
      if (forceRefresh) params.set('refresh', 'true');

      const res = await fetch(`/api/private/analytics/youtube/latest?${params.toString()}`, {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      if (reqId !== latestReqIdRef.current) return false;

      const data = (await res.json()) as {
        ok: boolean;
        channel?: LiveYouTubeChannel;
        videos?: LiveYouTubeVideo[];
        analyticsPermissionGranted?: boolean;
        fetchedAt?: string;
        expiresAt?: string;
        previousFetchedAt?: string | null;
        latestPublishedVideoAt?: string | null;
        freshness?: {
          retrievedAt: string;
          cacheAgeSeconds: number;
          isFresh: boolean;
          ttlSeconds: number;
        };
        cacheStatus?: CacheStatus;
        cacheLayer?: 'upstream' | 'memory' | 'redis';
        backgroundRefreshTriggered?: boolean;
        stale?: boolean;
        throttled?: boolean;
        retryAfterSeconds?: number;
        refreshError?: { code: string; message: string } | null;
        channelObservedChanges?: ObservedCounterChanges | null;
        pagination?: LatestMeta['pagination'];
        realtimeLimitationNote?: string;
        error?: string;
        errorCode?: string;
      };

      if (!res.ok || !data.ok || !data.channel) {
        setChannel(null);
        setVideos([]);
        setLatestMeta(null);
        setChannelError({
          code: data.errorCode,
          message:
            data.error ||
            'Unable to retrieve latest channel statistics from YouTube Data API v3.',
        });
        return false;
      }

      hasLoadedLatestRef.current = true;
      setChannel(data.channel);
      const videoList = Array.isArray(data.videos) ? data.videos : [];
      setVideos(videoList);
      const hasAnalyticsScope = data.analyticsPermissionGranted !== false;
      setAnalyticsPermissionGranted(hasAnalyticsScope);
      const newestPublished =
        data.latestPublishedVideoAt ??
        videoList
          .map((v) => v.publishedAt)
          .filter((d): d is string => Boolean(d))
          .sort((a, b) => b.localeCompare(a))[0] ??
        null;
      setLatestMeta({
        fetchedAt: data.fetchedAt || null,
        expiresAt: data.expiresAt || null,
        previousFetchedAt: data.previousFetchedAt || null,
        latestPublishedVideoAt: newestPublished,
        cacheAgeSeconds:
          typeof data.freshness?.cacheAgeSeconds === 'number'
            ? data.freshness.cacheAgeSeconds
            : null,
        cacheStatus: data.cacheStatus || 'fresh',
        cacheLayer: data.cacheLayer,
        backgroundRefreshTriggered: Boolean(data.backgroundRefreshTriggered),
        stale: Boolean(data.stale),
        throttled: Boolean(data.throttled),
        retryAfterSeconds: data.retryAfterSeconds || 0,
        refreshError: data.refreshError || null,
        channelObservedChanges: data.channelObservedChanges || null,
        pagination: data.pagination || {
          requestedLimit: 25,
          discoveredCount: videoList.length,
          returnedCount: videoList.length,
          pagesFetched: 1,
          hasMore: false,
        },
        realtimeLimitationNote: data.realtimeLimitationNote || DEFAULT_REALTIME_NOTE,
      });

      if (data.throttled && data.retryAfterSeconds) {
        setRefreshNotice(
          `Showing cached snapshot to protect YouTube API quota. Next manual refresh available in ${data.retryAfterSeconds}s.`
        );
      } else if (data.stale && data.refreshError) {
        setRefreshNotice(
          `Refresh hit an API limit or temporary error (${data.refreshError.message}). Showing previous snapshot honestly.`
        );
      } else if (forceRefresh) {
        setRefreshNotice('Latest Data API v3 snapshot refreshed.');
      }

      return hasAnalyticsScope;
    } catch {
      if (reqId !== latestReqIdRef.current) return false;
      if (!hasLoadedLatestRef.current) {
        setChannelError({
          message: 'Network error while loading latest YouTube Data API v3 statistics.',
        });
      } else {
        setRefreshNotice('Network error while refreshing latest statistics. Showing previous snapshot.');
      }
      return false;
    } finally {
      if (reqId === latestReqIdRef.current) {
        setLatestLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  const fetchDailyReport = useCallback(async (days: RangeDays, forceRefresh = false) => {
    const reqId = ++dailyReqIdRef.current;
    const range = buildDateRange(days);
    setDateWindow(range);
    setDailyLoading(true);
    setDailyError(null);

    try {
      const query = new URLSearchParams({
        startDate: range.startDate,
        endDate: range.endDate,
        compare: 'true',
      });
      if (forceRefresh) query.set('refresh', 'true');

      const repRes = await fetch(`/api/private/analytics/youtube/daily?${query.toString()}`, {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      if (reqId !== dailyReqIdRef.current) return;

      const repData = (await repRes.json()) as {
        ok: boolean;
        metricsAvailable?: boolean;
        rows?: DailyAnalyticsRow[];
        earliestReturnedDate?: string | null;
        latestReturnedDate?: string | null;
        requestedDays?: number;
        returnedDays?: number;
        missingDays?: number;
        reportingTimezone?: string;
        reportingDelayNote?: string;
        fetchedAt?: string;
        cacheStatus?: CacheStatus;
        stale?: boolean;
        refreshError?: { code: string; message: string } | null;
        previousPeriod?: PreviousPeriodSummary | null;
        error?: string;
        errorCode?: string;
      };

      if (!repRes.ok || !repData.ok) {
        setRows([]);
        setReportMeta(null);
        setMetricsAvailable(false);
        setDailyError({
          code: repData.errorCode,
          message:
            repData.error ||
            'Daily YouTube Analytics reports are unavailable right now.',
        });
        return;
      }

      const validRows = Array.isArray(repData.rows)
        ? [...repData.rows].sort((a, b) => a.date.localeCompare(b.date))
        : [];
      setRows(validRows);
      setMetricsAvailable(Boolean(repData.metricsAvailable) && validRows.length > 0);
      setReportMeta({
        earliestReturnedDate:
          repData.earliestReturnedDate ?? (validRows.length > 0 ? validRows[0].date : null),
        latestReturnedDate:
          repData.latestReturnedDate ??
          (validRows.length > 0 ? validRows[validRows.length - 1].date : null),
        requestedDays: typeof repData.requestedDays === 'number' ? repData.requestedDays : days,
        returnedDays:
          typeof repData.returnedDays === 'number' ? repData.returnedDays : validRows.length,
        missingDays:
          typeof repData.missingDays === 'number'
            ? repData.missingDays
            : Math.max(0, days - validRows.length),
        reportingTimezone: repData.reportingTimezone || 'America/Los_Angeles',
        reportingDelayNote:
          repData.reportingDelayNote ||
          'YouTube Analytics reports daily metrics in Pacific Time (PT). Recent dates are commonly delayed 24–72 hours, and days with no finalized activity may be omitted by Google.',
        fetchedAt: repData.fetchedAt || null,
        cacheStatus: repData.cacheStatus || 'fresh',
        stale: Boolean(repData.stale),
        refreshError: repData.refreshError || null,
        previousPeriod: repData.previousPeriod ?? null,
      });
    } catch {
      if (reqId !== dailyReqIdRef.current) return;
      setDailyError({
        message: 'Network error while fetching daily YouTube Analytics. Please try again.',
      });
    } finally {
      if (reqId === dailyReqIdRef.current) {
        setDailyLoading(false);
      }
    }
  }, []);

  // Load latest snapshot once on mount (server-cached 10 min; never re-fetched on date-range switch).
  useEffect(() => {
    let active = true;
    void fetchLatestSnapshot(false).then((hasAnalytics) => {
      if (!active) return;
      if (!hasAnalytics) {
        setDailyLoading(false);
      }
    });
    return () => {
      active = false;
    };
  }, [fetchLatestSnapshot]);

  // Fetch finalized historical daily analytics whenever range changes or after initial latest load succeeds.
  useEffect(() => {
    if (!channel) return;
    if (!analyticsPermissionGranted) {
      setRows([]);
      setReportMeta(null);
      setMetricsAvailable(false);
      setDailyLoading(false);
      setDailyError({
        code: 'missing_permission',
        message:
          'YouTube Analytics read permission (yt-analytics.readonly) was not granted. Reconnect your channel and allow analytics access to load daily watch time and subscriber changes.',
      });
      return;
    }
    void fetchDailyReport(rangeDays, false);
  }, [channel, analyticsPermissionGranted, rangeDays, fetchDailyReport]);

  // Safe one-shot auto-revalidation when cached snapshot expires (never a tight polling loop).
  useEffect(() => {
    if (!latestMeta?.expiresAt || !channel) return;
    const expiresMs = Date.parse(latestMeta.expiresAt);
    if (!Number.isFinite(expiresMs)) return;
    const delayMs = Math.max(15_000, expiresMs - Date.now() + 2_000);
    if (delayMs > 60 * 60 * 1000) return;

    const timer = window.setTimeout(() => {
      if (document.visibilityState === 'visible') {
        void fetchLatestSnapshot(false);
      }
    }, delayMs);

    return () => window.clearTimeout(timer);
  }, [latestMeta?.expiresAt, channel, fetchLatestSnapshot]);

  const handleManualRefresh = useCallback(async () => {
    const hasScope = await fetchLatestSnapshot(true);
    if (hasScope) {
      await fetchDailyReport(rangeDays, true);
    }
  }, [fetchLatestSnapshot, fetchDailyReport, rangeDays]);

  const totals = useMemo(() => {
    const summed = sumDailyTotals(rows);
    return {
      views: summed.views,
      watchMinutes: summed.estimatedMinutesWatched,
      likes: summed.likes,
      comments: summed.comments,
      subsGained: summed.subscribersGained,
      subsLost: summed.subscribersLost,
      raw: summed,
    };
  }, [rows]);

  const periodComparison = useMemo(() => {
    if (!reportMeta?.previousPeriod || reportMeta.previousPeriod.returnedDays === 0) {
      return null;
    }
    return computePeriodComparison(totals.raw, reportMeta.previousPeriod.totals);
  }, [totals.raw, reportMeta?.previousPeriod]);

  const topVideos = useMemo(() => computeTopVideos(videos, 5), [videos]);
  const topVideosChartData = useMemo(
    () =>
      topVideos.map((v) => ({
        label: shortenVideoLabel(v.title, 20),
        views: v.viewCount ?? 0,
        likes: v.likeCount ?? 0,
      })),
    [topVideos]
  );

  const weeklyBuckets = useMemo(() => aggregateDailyToWeekly(rows), [rows]);
  const monthlyBuckets = useMemo(() => aggregateDailyToMonthly(rows), [rows]);
  const channelAverages = useMemo(() => computeChannelAverages(rows, videos), [rows, videos]);
  const bestDay = useMemo(() => identifyBestDay(rows), [rows]);

  const chartData = useMemo(() => {
    if (granularity === 'weekly') {
      return weeklyBuckets.map((b) => ({
        label: b.label,
        views: b.views,
        watchHours: Number((b.estimatedMinutesWatched / 60).toFixed(2)),
        subscribersGained: b.subscribersGained,
        subscribersLost: b.subscribersLost,
      }));
    }
    if (granularity === 'monthly') {
      return monthlyBuckets.map((b) => ({
        label: b.label,
        views: b.views,
        watchHours: Number((b.estimatedMinutesWatched / 60).toFixed(2)),
        subscribersGained: b.subscribersGained,
        subscribersLost: b.subscribersLost,
      }));
    }
    return rows.map((r) => ({
      label: r.date.slice(5),
      views: r.views,
      watchHours: Number((r.estimatedMinutesWatched / 60).toFixed(2)),
      subscribersGained: r.subscribersGained,
      subscribersLost: r.subscribersLost,
    }));
  }, [rows, weeklyBuckets, monthlyBuckets, granularity]);

  const previewRows = useMemo(() => sliceLatestDailyPreview(rows, 5), [rows]);

  const busy = latestLoading || refreshing;
  const needsReconnect =
    channelError?.code === 'token_revoked' ||
    channelError?.code === 'token_expired' ||
    dailyError?.code === 'token_revoked' ||
    dailyError?.code === 'token_expired';

  const latestFetchedLabel = formatTimestamp(latestMeta?.fetchedAt);
  const previousFetchedLabel = formatTimestamp(latestMeta?.previousFetchedAt);
  const latestPublishedLabel = latestMeta?.latestPublishedVideoAt
    ? latestMeta.latestPublishedVideoAt.slice(0, 10)
    : null;
  const dailyFetchedLabel = formatTimestamp(reportMeta?.fetchedAt);
  const channelViewDeltaLabel = formatSignedDelta(latestMeta?.channelObservedChanges?.viewDelta);
  const hasObservedChanges = Boolean(
    latestMeta?.previousFetchedAt &&
      (channelViewDeltaLabel !== null || videos.some((v) => v.observedChanges !== null))
  );
  const latestStatus = latestMeta ? cacheStatusLabel(latestMeta.cacheStatus, latestMeta.stale) : null;
  const dailyStatus = reportMeta ? cacheStatusLabel(reportMeta.cacheStatus, reportMeta.stale) : null;
  const topVideoLeader = topVideos[0] ?? null;
  const topVideoDerivedRatio = topVideoLeader
    ? computeLikeCommentRatio(
        topVideoLeader.likeCount,
        topVideoLeader.commentCount,
        topVideoLeader.viewCount
      )
    : null;

  return (
    <section
      aria-label="Hybrid YouTube analytics dashboard"
      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] overflow-hidden"
    >
      {/* Header */}
      <div className="px-6 py-5 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          {channel?.thumbnailUrl ? (
            <img
              src={channel.thumbnailUrl}
              alt={channel.title}
              referrerPolicy="no-referrer"
              className="w-10 h-10 rounded-full object-cover border border-slate-200 dark:border-slate-700 shrink-0"
            />
          ) : (
            <div className="w-10 h-10 rounded-full bg-red-50 dark:bg-red-950/40 flex items-center justify-center shrink-0">
              <Youtube className="w-5 h-5 text-red-600 dark:text-red-400" aria-hidden="true" />
            </div>
          )}
          <div className="min-w-0">
            <p className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
              Hybrid Live Analytics · Official Google OAuth (Read-Only)
            </p>
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-white truncate">
              {channel ? channel.title : 'Connected YouTube Channel'}
            </h2>
            {channel?.customUrl && (
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {channel.customUrl}
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleManualRefresh()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 transition-colors whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} aria-hidden="true" />
            {refreshing ? 'Refreshing...' : 'Refresh'}
          </button>

          {onDisconnect && (
            <button
              type="button"
              disabled={disconnectBusy}
              onClick={onDisconnect}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/40 disabled:opacity-60 transition-colors whitespace-nowrap"
            >
              <Unplug className="w-3.5 h-3.5" aria-hidden="true" />
              Disconnect
            </button>
          )}
        </div>
      </div>

      <div className="p-6 space-y-8">
        {latestLoading && !channel ? (
          <div className="space-y-6">
            <KpiGridSkeleton count={4} />
            <TableCardSkeleton rows={5} columns={5} />
          </div>
        ) : channelError ? (
          <div
            role="alert"
            className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 text-xs text-red-800 dark:text-red-200"
          >
            <div className="flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{channelError.message}</span>
            </div>
            {needsReconnect && onReconnect && (
              <button
                type="button"
                onClick={onReconnect}
                className="px-3 py-1.5 rounded-lg bg-red-700 hover:bg-red-800 text-white font-medium whitespace-nowrap self-start sm:self-auto"
              >
                Reconnect YouTube
              </button>
            )}
          </div>
        ) : channel ? (
          <>
            <AnimatedBanner show={Boolean(refreshNotice)} bannerKey={refreshNotice || 'yt-notice'}>
              <div
                role="status"
                className="flex items-start gap-2.5 px-4 py-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/50 text-xs text-slate-700 dark:text-slate-200"
              >
                <Info className="w-4 h-4 shrink-0 mt-0.5 text-blue-700 dark:text-blue-400" aria-hidden="true" />
                <span>{refreshNotice}</span>
              </div>
            </AnimatedBanner>

            {/* SECTION 1: Data Freshness Information (3 distinct timestamps) */}
            <section
              aria-label="Data Freshness Information"
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#080D1A] p-4 sm:p-5 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Clock className="w-4 h-4 text-blue-600 dark:text-blue-400" aria-hidden="true" />
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Data Freshness &amp; Sources
                  </h3>
                </div>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  Live totals and finalized daily reports update on different schedules
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] p-3.5 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      Data API v3 retrieval
                    </span>
                    {latestStatus && (
                      <span className={`text-[11px] font-medium ${latestStatus.className}`}>
                        {latestStatus.label}
                      </span>
                    )}
                  </div>
                  <p className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                    {latestFetchedLabel || 'Unavailable'}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Cumulative lifetime totals · fetched{' '}
                    {formatCacheAge(latestMeta?.cacheAgeSeconds)}
                    {latestMeta?.cacheLayer && latestMeta.cacheLayer !== 'upstream'
                      ? ` · ${latestMeta.cacheLayer}`
                      : ''}
                    {latestMeta?.backgroundRefreshTriggered ? ' · refreshing in background' : ''}
                  </p>
                </div>

                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] p-3.5 space-y-1">
                  <span className="font-semibold text-slate-900 dark:text-slate-100 block">
                    Newest uploaded video
                  </span>
                  <p className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                    {latestPublishedLabel || 'No videos returned'}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Publication date · uploads playlist
                  </p>
                </div>

                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] p-3.5 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      Latest finalized daily row
                    </span>
                    {dailyStatus && (
                      <span className={`text-[11px] font-medium ${dailyStatus.className}`}>
                        {dailyStatus.label}
                      </span>
                    )}
                  </div>
                  <p className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                    {dailyLoading
                      ? 'Loading...'
                      : reportMeta?.latestReturnedDate || 'No finalized rows'}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Analytics API ({reportMeta?.reportingTimezone || 'PT'}) · lags 24–72h
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-2 pt-0.5 text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 text-slate-500" aria-hidden="true" />
                <span>
                  {latestMeta?.realtimeLimitationNote || DEFAULT_REALTIME_NOTE}
                  {previousFetchedLabel
                    ? ` Observed changes compare against snapshot from ${previousFetchedLabel}.`
                    : ''}
                  {dailyFetchedLabel
                    ? ` Daily report last retrieved ${dailyFetchedLabel}.`
                    : ''}
                </span>
              </div>
            </section>

            {/* SECTION 2: Latest Channel Statistics (Cumulative Data API v3) */}
            <section aria-label="Latest Channel Statistics" className="space-y-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Latest Channel Statistics
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Cumulative lifetime totals from YouTube Data API v3 — distinct from finalized daily views below.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <KpiCard
                  label="Lifetime channel views"
                  value={formatOptionalCount(channel.statistics.viewCount)}
                  delta={channelViewDeltaLabel ? `${channelViewDeltaLabel} obs.` : null}
                  deltaTone={
                    (latestMeta?.channelObservedChanges?.viewDelta ?? 0) > 0
                      ? 'positive'
                      : 'neutral'
                  }
                  icon={<Eye className="w-4 h-4" aria-hidden="true" />}
                  meta="Cumulative · Data API v3"
                />
                <KpiCard
                  label="Subscribers"
                  value={
                    channel.hiddenSubscriberCount
                      ? 'Hidden'
                      : formatOptionalCount(channel.statistics.subscriberCount)
                  }
                  icon={<Users className="w-4 h-4" aria-hidden="true" />}
                  meta={
                    channel.hiddenSubscriberCount
                      ? 'Hidden by channel owner'
                      : 'Cumulative · Data API v3'
                  }
                />
                <KpiCard
                  label="Videos published"
                  value={formatOptionalCount(channel.statistics.videoCount)}
                  icon={<Video className="w-4 h-4" aria-hidden="true" />}
                  meta="Cumulative · Data API v3"
                />
                <KpiCard
                  label="Recent videos loaded"
                  value={String(latestMeta?.pagination.returnedCount ?? videos.length)}
                  icon={<Youtube className="w-4 h-4" aria-hidden="true" />}
                  meta={
                    latestMeta?.pagination.hasMore
                      ? `Latest ${latestMeta.pagination.requestedLimit} (more on channel)`
                      : 'From uploads playlist'
                  }
                />
              </div>
            </section>

            {/* SECTION 2B: Top Performing Videos & Video-by-Video Comparison */}
            {topVideos.length >= 2 && (
              <section
                aria-label="Top Performing Videos"
                className="grid grid-cols-1 xl:grid-cols-3 gap-5"
              >
                <div className="xl:col-span-2 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-[#080D1A] space-y-3">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                      Top recent videos comparison
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Cumulative lifetime views across your top {topVideos.length} loaded uploads (Data API v3).
                    </p>
                  </div>
                  <MultiSeriesBarChart
                    data={topVideosChartData as unknown as Array<Record<string, unknown>>}
                    xKey="label"
                    series={[{ dataKey: 'views', label: 'Lifetime Views', color: '#dc2626' }]}
                    height={230}
                    ariaLabel="Top recent videos lifetime views comparison"
                    tooltipSuffix=""
                  />
                </div>

                {topVideoLeader && (
                  <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] flex flex-col justify-between gap-4">
                    <div className="space-y-3">
                      <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                        Top upload in loaded batch
                      </p>
                      <div className="flex items-start gap-3">
                        {topVideoLeader.thumbnailUrl ? (
                          <img
                            src={topVideoLeader.thumbnailUrl}
                            alt={topVideoLeader.title}
                            referrerPolicy="no-referrer"
                            className="w-20 h-12 rounded-md object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                          />
                        ) : (
                          <div className="w-20 h-12 rounded-md bg-slate-100 dark:bg-slate-800 shrink-0" />
                        )}
                        <div className="min-w-0 space-y-1">
                          <h4 className="text-sm font-semibold text-slate-900 dark:text-white line-clamp-2 leading-snug">
                            {topVideoLeader.title}
                          </h4>
                          <p className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                            {topVideoLeader.publishedAt ? topVideoLeader.publishedAt.slice(0, 10) : '—'}
                          </p>
                        </div>
                      </div>
                      <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
                        <div>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">Views</p>
                          <p className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                            {formatOptionalCount(topVideoLeader.viewCount)}
                          </p>
                        </div>
                        <div>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">Likes</p>
                          <p className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                            {formatOptionalCount(topVideoLeader.likeCount)}
                          </p>
                        </div>
                        <div>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">Comments</p>
                          <p className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                            {formatOptionalCount(topVideoLeader.commentCount)}
                          </p>
                        </div>
                      </div>
                    </div>

                    {topVideoDerivedRatio ? (
                      <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-0.5">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">
                            Derived engagement ratio
                          </span>
                          <span className="font-mono text-sm font-semibold tabular-nums text-blue-700 dark:text-blue-400">
                            {topVideoDerivedRatio.ratioPct.toFixed(2)}%
                          </span>
                        </div>
                        <p className="text-[10px] leading-snug text-slate-500 dark:text-slate-400">
                          {topVideoDerivedRatio.basisLabel} · {topVideoDerivedRatio.formula}
                        </p>
                      </div>
                    ) : (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 pt-2 border-t border-slate-100 dark:border-slate-800">
                        Derived engagement ratio unavailable because likes, comments, or views are missing.
                      </p>
                    )}
                  </div>
                )}
              </section>
            )}

            {/* SECTION 3: Latest Video Performance (Cumulative Data API v3) */}
            <section
              aria-label="Latest Video Performance"
              className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden"
            >
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#080D1A] flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Latest Video Performance ({videos.length})
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Current cumulative lifetime views, likes, and comments per video (YouTube Data API v3 — not daily views).
                  </p>
                </div>
              </div>

              {videos.length === 0 ? (
                <p className="p-5 text-xs text-slate-500 dark:text-slate-400">
                  No recent videos were returned from this channel&apos;s uploads playlist.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-900/60 text-slate-600 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                      <tr>
                        <th className="py-2.5 px-4 font-medium">Video</th>
                        <th className="py-2.5 px-4 font-medium whitespace-nowrap">Published</th>
                        <th className="py-2.5 px-4 font-medium text-right whitespace-nowrap">Duration</th>
                        <th className="py-2.5 px-4 font-medium text-right whitespace-nowrap">
                          Total views (lifetime)
                        </th>
                        <th className="py-2.5 px-4 font-medium text-right whitespace-nowrap">Likes</th>
                        <th className="py-2.5 px-4 font-medium text-right whitespace-nowrap">Comments</th>
                        {hasObservedChanges && (
                          <th className="py-2.5 px-4 font-medium text-right whitespace-nowrap">
                            Observed view change
                          </th>
                        )}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {videos.map((video) => {
                        const viewDelta = formatSignedDelta(video.observedChanges?.viewDelta);
                        return (
                          <tr
                            key={video.videoId}
                            className="hover:bg-slate-50 dark:hover:bg-slate-900/40 transition-colors"
                          >
                            <td className="py-2.5 px-4 max-w-[320px]">
                              <div className="flex items-center gap-3 min-w-0">
                                {video.thumbnailUrl ? (
                                  <img
                                    src={video.thumbnailUrl}
                                    alt={video.title}
                                    referrerPolicy="no-referrer"
                                    className="w-16 h-9 rounded object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                                  />
                                ) : (
                                  <div className="w-16 h-9 rounded bg-slate-100 dark:bg-slate-800 shrink-0" />
                                )}
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <span className="truncate font-medium text-slate-900 dark:text-slate-100">
                                    {video.title}
                                  </span>
                                  <a
                                    href={`https://www.youtube.com/watch?v=${encodeURIComponent(video.videoId)}`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    aria-label={`Open ${video.title} on YouTube`}
                                    className="text-blue-700 dark:text-blue-400 shrink-0"
                                  >
                                    <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                                  </a>
                                </div>
                              </div>
                            </td>
                            <td className="py-2.5 px-4 text-slate-600 dark:text-slate-400 whitespace-nowrap font-mono tabular-nums">
                              {video.publishedAt ? video.publishedAt.slice(0, 10) : '—'}
                            </td>
                            <td className="py-2.5 px-4 text-right text-slate-700 dark:text-slate-300 whitespace-nowrap font-mono tabular-nums">
                              {formatDurationSeconds(video.durationSeconds)}
                            </td>
                            <td className="py-2.5 px-4 text-right font-semibold text-slate-900 dark:text-slate-100 font-mono tabular-nums">
                              {formatOptionalCount(video.viewCount)}
                            </td>
                            <td className="py-2.5 px-4 text-right text-slate-800 dark:text-slate-200 font-mono tabular-nums">
                              {formatOptionalCount(video.likeCount)}
                            </td>
                            <td className="py-2.5 px-4 text-right text-slate-800 dark:text-slate-200 font-mono tabular-nums">
                              {formatOptionalCount(video.commentCount)}
                            </td>
                            {hasObservedChanges && (
                              <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                                {viewDelta !== null ? viewDelta : '—'}
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* SECTION 4: Historical Daily Analytics (Finalized YouTube Analytics API) */}
            <section aria-label="Historical Daily Analytics" className="space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t border-slate-200 dark:border-slate-800 pt-6">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Historical Daily Analytics
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Finalized per-day metrics from YouTube Analytics API (`dimensions=day`, reporting timezone:{' '}
                    {reportMeta?.reportingTimezone || 'America/Los_Angeles'}).
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
                  <div
                    role="group"
                    aria-label="Chart aggregation granularity"
                    className="inline-flex items-center p-1 rounded-lg bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700"
                  >
                    {(['daily', 'weekly', 'monthly'] as ViewGranularity[]).map((g) => {
                      const active = granularity === g;
                      return (
                        <button
                          key={g}
                          type="button"
                          onClick={() => setGranularity(g)}
                          className={`relative px-2.5 py-1 text-xs font-medium rounded-md capitalize transition-colors whitespace-nowrap ${
                            active
                              ? 'text-slate-900 dark:text-white'
                              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                          }`}
                        >
                          {active && (
                            <motion.span
                              layoutId="yt-granularity-pill"
                              transition={SPRING_CRISP}
                              className="absolute inset-0 rounded-md bg-white dark:bg-slate-900 shadow-sm"
                              aria-hidden="true"
                            />
                          )}
                          <span className="relative z-10">{g}</span>
                        </button>
                      );
                    })}
                  </div>

                  <div
                    role="group"
                    aria-label="Historical analytics date range"
                    className="inline-flex items-center p-1 rounded-lg bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700"
                  >
                    {([7, 28, 90] as RangeDays[]).map((d) => {
                      const active = rangeDays === d;
                      return (
                        <button
                          key={d}
                          type="button"
                          onClick={() => setRangeDays(d)}
                          className={`relative px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                            active
                              ? 'text-slate-900 dark:text-white'
                              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                          }`}
                        >
                          {active && (
                            <motion.span
                              layoutId="yt-range-pill"
                              transition={SPRING_CRISP}
                              className="absolute inset-0 rounded-md bg-white dark:bg-slate-900 shadow-sm"
                              aria-hidden="true"
                            />
                          )}
                          <span className="relative z-10">{d}d</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {dailyLoading ? (
                <div className="space-y-5">
                  <KpiGridSkeleton count={4} />
                  <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
                    <ChartCardSkeleton heightClass="h-56" />
                    <ChartCardSkeleton heightClass="h-56" />
                  </div>
                </div>
              ) : dailyError ? (
                <div
                  role="status"
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 text-xs text-amber-900 dark:text-amber-200"
                >
                  <div className="flex items-start gap-2.5">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{dailyError.message}</span>
                  </div>
                  {(dailyError.code === 'missing_permission' || needsReconnect) && onReconnect && (
                    <button
                      type="button"
                      onClick={onReconnect}
                      className="px-3 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white font-medium whitespace-nowrap self-start sm:self-auto"
                    >
                      Reconnect with analytics access
                    </button>
                  )}
                </div>
              ) : !metricsAvailable ? (
                <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#080D1A] text-xs text-slate-600 dark:text-slate-400 space-y-1.5">
                  <p className="font-medium text-slate-800 dark:text-slate-200">
                    No daily YouTube Analytics rows returned for {dateWindow.startDate} to {dateWindow.endDate}.
                  </p>
                  <p>{reportMeta?.reportingDelayNote}</p>
                </div>
              ) : (
                <div className="space-y-6">
                  {reportMeta?.stale && reportMeta.refreshError && (
                    <div
                      role="status"
                      className="flex items-start gap-2.5 p-3.5 rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 text-xs text-amber-900 dark:text-amber-200"
                    >
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                      <span>
                        Showing previously cached daily report ({reportMeta.refreshError.message}).
                      </span>
                    </div>
                  )}

                  <div className="flex items-start gap-2.5 p-3.5 rounded-lg border border-blue-200/80 dark:border-blue-900/50 bg-blue-50/60 dark:bg-blue-950/25 text-xs text-blue-950 dark:text-blue-100">
                    <Info className="w-4 h-4 shrink-0 mt-0.5 text-blue-700 dark:text-blue-400" aria-hidden="true" />
                    <div className="space-y-0.5 leading-relaxed">
                      <p>
                        <span className="font-semibold">
                          Showing {reportMeta?.returnedDays ?? rows.length} of{' '}
                          {reportMeta?.requestedDays ?? rangeDays} requested days
                        </span>{' '}
                        ({dateWindow.startDate} to {dateWindow.endDate}).
                        {reportMeta && reportMeta.missingDays > 0
                          ? ` ${reportMeta.missingDays} day${reportMeta.missingDays === 1 ? ' was' : 's were'} omitted by YouTube and are not fabricated.`
                          : ''}
                      </p>
                      <p className="text-blue-900/80 dark:text-blue-200/80">
                        {reportMeta?.reportingDelayNote}
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    <KpiCard
                      label={`Daily views total (${rangeDays}d)`}
                      value={totals.views.toLocaleString()}
                      delta={
                        periodComparison?.views.pctChange !== null &&
                        periodComparison?.views.pctChange !== undefined
                          ? `${formatPctDelta(periodComparison.views.pctChange)} vs prior`
                          : null
                      }
                      deltaTone={
                        (periodComparison?.views.pctChange ?? 0) > 0
                          ? 'positive'
                          : (periodComparison?.views.pctChange ?? 0) < 0
                            ? 'negative'
                            : 'neutral'
                      }
                      meta="Finalized · Analytics API"
                    />
                    <KpiCard
                      label={`Watch time (${rangeDays}d)`}
                      value={`${Math.round(totals.watchMinutes / 60).toLocaleString()} hrs`}
                      delta={
                        periodComparison?.estimatedMinutesWatched.pctChange !== null &&
                        periodComparison?.estimatedMinutesWatched.pctChange !== undefined
                          ? `${formatPctDelta(periodComparison.estimatedMinutesWatched.pctChange)} vs prior`
                          : null
                      }
                      deltaTone={
                        (periodComparison?.estimatedMinutesWatched.pctChange ?? 0) > 0
                          ? 'positive'
                          : (periodComparison?.estimatedMinutesWatched.pctChange ?? 0) < 0
                            ? 'negative'
                            : 'neutral'
                      }
                      meta="Finalized · Analytics API"
                    />
                    <KpiCard
                      label={`Likes (${rangeDays}d)`}
                      value={totals.likes.toLocaleString()}
                      delta={
                        periodComparison?.likes.pctChange !== null &&
                        periodComparison?.likes.pctChange !== undefined
                          ? `${formatPctDelta(periodComparison.likes.pctChange)} vs prior`
                          : null
                      }
                      deltaTone={
                        (periodComparison?.likes.pctChange ?? 0) > 0
                          ? 'positive'
                          : (periodComparison?.likes.pctChange ?? 0) < 0
                            ? 'negative'
                            : 'neutral'
                      }
                      meta={`${totals.comments.toLocaleString()} comments · Analytics API`}
                    />
                    <KpiCard
                      label={`Net subscribers (${rangeDays}d)`}
                      value={`${totals.subsGained - totals.subsLost >= 0 ? '+' : ''}${(totals.subsGained - totals.subsLost).toLocaleString()}`}
                      delta={
                        periodComparison?.netSubscribers.delta !== null &&
                        periodComparison?.netSubscribers.delta !== undefined
                          ? `${periodComparison.netSubscribers.delta >= 0 ? '+' : ''}${periodComparison.netSubscribers.delta.toLocaleString()} vs prior`
                          : null
                      }
                      deltaTone={
                        (periodComparison?.netSubscribers.delta ?? 0) > 0
                          ? 'positive'
                          : (periodComparison?.netSubscribers.delta ?? 0) < 0
                            ? 'negative'
                            : 'neutral'
                      }
                      meta={`+${totals.subsGained.toLocaleString()} gained · -${totals.subsLost.toLocaleString()} lost`}
                    />
                  </div>

                  {/* Average performance & best-day strip */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#080D1A] px-4 py-3 space-y-0.5">
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">Avg views / returned day</p>
                      <p className="font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-white">
                        {channelAverages.avgDailyViews !== null ? channelAverages.avgDailyViews.toLocaleString() : '—'}
                      </p>
                    </div>
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#080D1A] px-4 py-3 space-y-0.5">
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">Avg watch min / returned day</p>
                      <p className="font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-white">
                        {channelAverages.avgDailyWatchMinutes !== null
                          ? channelAverages.avgDailyWatchMinutes.toLocaleString()
                          : '—'}
                      </p>
                    </div>
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#080D1A] px-4 py-3 space-y-0.5">
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">Avg lifetime views / loaded video</p>
                      <p className="font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-white">
                        {channelAverages.avgViewsPerLoadedVideo !== null
                          ? channelAverages.avgViewsPerLoadedVideo.toLocaleString()
                          : '—'}
                      </p>
                    </div>
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#080D1A] px-4 py-3 space-y-0.5">
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">Best finalized day ({rangeDays}d)</p>
                      <p className="font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-white truncate">
                        {bestDay ? `${bestDay.date} · ${bestDay.views.toLocaleString()}` : '—'}
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
                    <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-[#080D1A] space-y-3">
                      <div>
                        <h4 className="text-sm font-semibold text-slate-900 dark:text-white capitalize">
                          {granularity} views ({rangeDays}d)
                        </h4>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {dateWindow.startDate} to {dateWindow.endDate} · {chartData.length}{' '}
                          {granularity === 'daily'
                            ? 'returned days'
                            : granularity === 'weekly'
                              ? 'weeks'
                              : 'months'}
                        </p>
                      </div>
                      <MultiSeriesAreaChart
                        data={chartData as unknown as Array<Record<string, unknown>>}
                        xKey="label"
                        series={[{ dataKey: 'views', label: 'Views', color: '#dc2626' }]}
                        height={240}
                        ariaLabel="Live YouTube daily views chart"
                        tooltipSuffix=""
                      />
                    </div>

                    <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-[#080D1A] space-y-3">
                      <div>
                        <h4 className="text-sm font-semibold text-slate-900 dark:text-white capitalize">
                          {granularity} watch time in hours ({rangeDays}d)
                        </h4>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {dateWindow.startDate} to {dateWindow.endDate} · Finalized {granularity} totals
                        </p>
                      </div>
                      <MultiSeriesAreaChart
                        data={chartData as unknown as Array<Record<string, unknown>>}
                        xKey="label"
                        series={[{ dataKey: 'watchHours', label: 'Watch Hours', color: '#1d4ed8' }]}
                        height={240}
                        ariaLabel={`Live YouTube ${granularity} watch time chart`}
                        tooltipSuffix=""
                      />
                    </div>
                  </div>

                  <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-[#080D1A] space-y-3">
                    <div>
                      <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
                        Subscribers gained vs lost ({rangeDays}d)
                      </h4>
                      <p className="text-xs text-slate-500 dark:text-slate-400 capitalize">
                        {dateWindow.startDate} to {dateWindow.endDate} · {granularity} subscriber flow
                      </p>
                    </div>
                    <MultiSeriesBarChart
                      data={chartData as unknown as Array<Record<string, unknown>>}
                      xKey="label"
                      series={[
                        { dataKey: 'subscribersGained', label: 'Gained', color: '#16a34a' },
                        { dataKey: 'subscribersLost', label: 'Lost', color: '#dc2626' },
                      ]}
                      height={240}
                      ariaLabel="Live YouTube subscribers gained and lost chart"
                      tooltipSuffix=""
                    />
                  </div>

                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                    <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#080D1A] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
                          Daily breakdown preview (latest {previewRows.length} of {rows.length})
                        </h4>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          Most recent finalized rows from YouTube Analytics API. Open the full table to sort and inspect every day.
                        </p>
                      </div>
                      <Link
                        to={`/app/youtube/daily?range=${rangeDays}`}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1120] text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap self-start sm:self-auto"
                      >
                        Show All
                        <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                      </Link>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 dark:bg-slate-900/60 text-slate-600 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                          <tr>
                            <th className="py-2.5 px-4 font-medium whitespace-nowrap">Date (PT)</th>
                            <th className="py-2.5 px-4 font-medium text-right whitespace-nowrap">Views</th>
                            <th className="py-2.5 px-4 font-medium text-right whitespace-nowrap">Watch time (min)</th>
                            <th className="py-2.5 px-4 font-medium text-right whitespace-nowrap">Avg view</th>
                            <th className="py-2.5 px-4 font-medium text-right whitespace-nowrap">Likes</th>
                            <th className="py-2.5 px-4 font-medium text-right whitespace-nowrap">Comments</th>
                            <th className="py-2.5 px-4 font-medium text-right whitespace-nowrap">Subs gained</th>
                            <th className="py-2.5 px-4 font-medium text-right whitespace-nowrap">Subs lost</th>
                            <th className="py-2.5 px-4 font-medium text-right whitespace-nowrap">Net subs</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200 dark:divide-slate-800 font-mono tabular-nums">
                          {previewRows.map((row) => {
                            const net = row.subscribersGained - row.subscribersLost;
                            return (
                              <tr
                                key={row.date}
                                className="hover:bg-slate-50 dark:hover:bg-slate-900/40 transition-colors"
                              >
                                <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                                  {row.date}
                                </td>
                                <td className="py-2.5 px-4 text-right text-slate-800 dark:text-slate-200">
                                  {row.views.toLocaleString()}
                                </td>
                                <td className="py-2.5 px-4 text-right text-slate-800 dark:text-slate-200">
                                  {Math.round(row.estimatedMinutesWatched).toLocaleString()}
                                </td>
                                <td className="py-2.5 px-4 text-right text-slate-700 dark:text-slate-300">
                                  {formatDurationSeconds(row.averageViewDurationSeconds)}
                                </td>
                                <td className="py-2.5 px-4 text-right text-slate-800 dark:text-slate-200">
                                  {row.likes.toLocaleString()}
                                </td>
                                <td className="py-2.5 px-4 text-right text-slate-800 dark:text-slate-200">
                                  {row.comments.toLocaleString()}
                                </td>
                                <td className="py-2.5 px-4 text-right text-emerald-700 dark:text-emerald-400">
                                  +{row.subscribersGained.toLocaleString()}
                                </td>
                                <td className="py-2.5 px-4 text-right text-red-700 dark:text-red-400">
                                  -{row.subscribersLost.toLocaleString()}
                                </td>
                                <td
                                  className={`py-2.5 px-4 text-right font-semibold ${
                                    net > 0
                                      ? 'text-emerald-700 dark:text-emerald-400'
                                      : net < 0
                                        ? 'text-red-700 dark:text-red-400'
                                        : 'text-slate-600 dark:text-slate-400'
                                  }`}
                                >
                                  {net >= 0 ? `+${net.toLocaleString()}` : net.toLocaleString()}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}
            </section>
          </>
        ) : null}
      </div>
    </section>
  );
}
