import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle, RefreshCw, Unplug, Youtube } from 'lucide-react';
import { MultiSeriesAreaChart, MultiSeriesBarChart } from '../charts/AnalyticsCharts';
import { KpiCard } from './KpiCard';

interface LiveYouTubeChannel {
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

interface LiveYouTubeAnalyticsPanelProps {
  onReconnect?: () => void;
  onDisconnect?: () => void;
  disconnectBusy?: boolean;
}

type RangeDays = 7 | 28 | 90;

function buildDateRange(days: RangeDays): { startDate: string; endDate: string } {
  const today = new Date();
  const end = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - 1));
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

export function LiveYouTubeAnalyticsPanel({
  onReconnect,
  onDisconnect,
  disconnectBusy = false,
}: LiveYouTubeAnalyticsPanelProps) {
  const [rangeDays, setRangeDays] = useState<RangeDays>(28);
  const [loading, setLoading] = useState(true);
  const [channel, setChannel] = useState<LiveYouTubeChannel | null>(null);
  const [analyticsPermissionGranted, setAnalyticsPermissionGranted] = useState<boolean>(true);
  const [rows, setRows] = useState<DailyAnalyticsRow[]>([]);
  const [metricsAvailable, setMetricsAvailable] = useState<boolean>(false);
  const [channelError, setChannelError] = useState<{ code?: string; message: string } | null>(null);
  const [dailyError, setDailyError] = useState<{ code?: string; message: string } | null>(null);
  const [dateWindow, setDateWindow] = useState(() => buildDateRange(28));

  const fetchLive = useCallback(async (days: RangeDays) => {
    setLoading(true);
    setChannelError(null);
    setDailyError(null);
    const range = buildDateRange(days);
    setDateWindow(range);

    try {
      const chRes = await fetch('/api/private/analytics/youtube/channel', {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      const chData = (await chRes.json()) as {
        ok: boolean;
        channel?: LiveYouTubeChannel;
        analyticsPermissionGranted?: boolean;
        error?: string;
        errorCode?: string;
      };

      if (!chRes.ok || !chData.ok || !chData.channel) {
        setChannel(null);
        setRows([]);
        setMetricsAvailable(false);
        setChannelError({
          code: chData.errorCode,
          message:
            chData.error ||
            'Unable to retrieve your connected YouTube channel right now.',
        });
        setLoading(false);
        return;
      }

      setChannel(chData.channel);
      const hasAnalyticsScope = chData.analyticsPermissionGranted !== false;
      setAnalyticsPermissionGranted(hasAnalyticsScope);

      if (!hasAnalyticsScope) {
        setRows([]);
        setMetricsAvailable(false);
        setDailyError({
          code: 'missing_permission',
          message:
            'YouTube Analytics read permission was not granted. Reconnect your channel and allow analytics access to load daily watch time and subscriber changes.',
        });
        setLoading(false);
        return;
      }

      const query = new URLSearchParams({
        startDate: range.startDate,
        endDate: range.endDate,
      });
      const repRes = await fetch(`/api/private/analytics/youtube/daily?${query.toString()}`, {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      const repData = (await repRes.json()) as {
        ok: boolean;
        metricsAvailable?: boolean;
        rows?: DailyAnalyticsRow[];
        error?: string;
        errorCode?: string;
      };

      if (!repRes.ok || !repData.ok) {
        setRows([]);
        setMetricsAvailable(false);
        setDailyError({
          code: repData.errorCode,
          message:
            repData.error ||
            'Daily YouTube Analytics reports are unavailable right now.',
        });
        return;
      }

      const validRows = Array.isArray(repData.rows) ? repData.rows : [];
      setRows(validRows);
      setMetricsAvailable(Boolean(repData.metricsAvailable) && validRows.length > 0);
    } catch {
      setChannelError({
        message: 'Network error while loading live YouTube data. Please try again.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchLive(rangeDays);
  }, [fetchLive, rangeDays]);

  const totals = useMemo(() => {
    return rows.reduce(
      (acc, r) => ({
        views: acc.views + r.views,
        watchMinutes: acc.watchMinutes + r.estimatedMinutesWatched,
        likes: acc.likes + r.likes,
        comments: acc.comments + r.comments,
        subsGained: acc.subsGained + r.subscribersGained,
        subsLost: acc.subsLost + r.subscribersLost,
      }),
      { views: 0, watchMinutes: 0, likes: 0, comments: 0, subsGained: 0, subsLost: 0 }
    );
  }, [rows]);

  const chartData = useMemo(
    () =>
      rows.map((r) => ({
        label: r.date.slice(5),
        views: r.views,
        watchHours: Number((r.estimatedMinutesWatched / 60).toFixed(2)),
        subscribersGained: r.subscribersGained,
        subscribersLost: r.subscribersLost,
      })),
    [rows]
  );

  const needsReconnect =
    channelError?.code === 'token_revoked' ||
    channelError?.code === 'token_expired' ||
    dailyError?.code === 'token_revoked' ||
    dailyError?.code === 'token_expired';

  return (
    <section
      aria-label="Live connected YouTube channel analytics"
      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] overflow-hidden"
    >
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
              Live Connected Data · Read-only OAuth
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
          <div
            role="group"
            aria-label="Live analytics date range"
            className="inline-flex items-center p-1 rounded-lg bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700"
          >
            {([7, 28, 90] as RangeDays[]).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setRangeDays(d)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  rangeDays === d
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {d}d
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={loading}
            onClick={() => void fetchLive(rangeDays)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 transition-colors whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            Refresh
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

      <div className="p-6 space-y-6">
        {loading && !channel ? (
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Loading live channel statistics from YouTube...
          </p>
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
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <KpiCard
                label="Total channel views"
                value={formatOptionalCount(channel.statistics.viewCount)}
                meta="YouTube Data API v3"
              />
              <KpiCard
                label="Subscribers"
                value={
                  channel.hiddenSubscriberCount
                    ? 'Hidden'
                    : formatOptionalCount(channel.statistics.subscriberCount)
                }
                meta={channel.hiddenSubscriberCount ? 'Hidden by channel owner' : 'YouTube Data API v3'}
              />
              <KpiCard
                label="Videos published"
                value={formatOptionalCount(channel.statistics.videoCount)}
                meta="YouTube Data API v3"
              />
              <KpiCard
                label={`Watch time (${rangeDays}d)`}
                value={
                  analyticsPermissionGranted && metricsAvailable
                    ? `${Math.round(totals.watchMinutes / 60).toLocaleString()} hrs`
                    : analyticsPermissionGranted
                      ? 'No rows'
                      : 'Permission required'
                }
                meta={`${dateWindow.startDate} to ${dateWindow.endDate}`}
              />
            </div>

            {dailyError ? (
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
              <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#080D1A] text-xs text-slate-600 dark:text-slate-400">
                No daily YouTube Analytics rows were returned for {dateWindow.startDate} to {dateWindow.endDate}. YouTube Analytics can take 24–72 hours to populate data for newer channels or recent dates.
              </div>
            ) : (
              <div className="space-y-6">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <KpiCard
                    label={`Views (${rangeDays}d)`}
                    value={totals.views.toLocaleString()}
                    meta="YouTube Analytics API"
                  />
                  <KpiCard
                    label={`Likes (${rangeDays}d)`}
                    value={totals.likes.toLocaleString()}
                    meta="YouTube Analytics API"
                  />
                  <KpiCard
                    label={`Comments (${rangeDays}d)`}
                    value={totals.comments.toLocaleString()}
                    meta="YouTube Analytics API"
                  />
                  <KpiCard
                    label={`Net subscribers (${rangeDays}d)`}
                    value={`${totals.subsGained - totals.subsLost >= 0 ? '+' : ''}${(totals.subsGained - totals.subsLost).toLocaleString()}`}
                    meta={`+${totals.subsGained.toLocaleString()} gained · -${totals.subsLost.toLocaleString()} lost`}
                  />
                </div>

                <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
                  <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-[#080D1A] space-y-3">
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                        Daily views ({rangeDays}d)
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {dateWindow.startDate} to {dateWindow.endDate}
                      </p>
                    </div>
                    <MultiSeriesAreaChart
                      data={chartData as unknown as Array<Record<string, unknown>>}
                      xKey="label"
                      series={[{ dataKey: 'views', label: 'Views', color: '#dc2626' }]}
                      height={240}
                      ariaLabel="Live YouTube daily views chart"
                    />
                  </div>

                  <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-[#080D1A] space-y-3">
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                        Subscribers gained vs lost ({rangeDays}d)
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {dateWindow.startDate} to {dateWindow.endDate}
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
                    />
                  </div>
                </div>
              </div>
            )}
          </>
        ) : null}
      </div>
    </section>
  );
}
