import { useMemo, useState } from 'react';
import { DataModeBadge } from '../../components/dashboard/DataModeBadge';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { MultiSeriesAreaChart, MultiSeriesBarChart } from '../../components/charts/AnalyticsCharts';
import { DateRangeBar } from '../../components/dashboard/DateRangeBar';
import { KpiCard } from '../../components/dashboard/KpiCard';
import { LiveYouTubeAnalyticsPanel } from '../../components/dashboard/LiveYouTubeAnalyticsPanel';
import { MediaThumbnail } from '../../components/dashboard/MediaThumbnail';
import { YouTubeConnectBanner } from '../../components/dashboard/OptionalOAuthCard';
import { DemoPreviewNotice } from '../../components/ui/DemoPreviewNotice';
import { useYouTubeOAuth } from '../../hooks/useYouTubeOAuth';
import {
  DEMO_DATE_BOUNDS,
  DEMO_YOUTUBE_VIDEOS,
  filterSeriesByDateRange,
  summarizeSeries,
  type DatePreset,
} from '../../data/demoAnalytics';

export function DashboardYouTubePage() {
  const oauth = useYouTubeOAuth();
  const [preset, setPreset] = useState<DatePreset>('30d');
  const [customStart, setCustomStart] = useState(DEMO_DATE_BOUNDS.min);
  const [customEnd, setCustomEnd] = useState(DEMO_DATE_BOUNDS.max);
  const [historyMetric, setHistoryMetric] = useState<'views' | 'watchTime' | 'engagement'>('views');

  const series = useMemo(
    () => filterSeriesByDateRange(preset, customStart, customEnd),
    [preset, customStart, customEnd]
  );

  const summary = useMemo(() => summarizeSeries(series), [series]);

  return (
    <div className="space-y-8">
      <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              YouTube Analytics
            </h1>
            <DataModeBadge mode={oauth.youtubeConnected ? 'connected' : 'demo'} compact />
          </div>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Channel overview, daily engagement, watch time, and subscriber gained vs lost.
          </p>
        </div>

        {!oauth.youtubeConnected && (
          <DateRangeBar
            preset={preset}
            onPresetChange={setPreset}
            presets={['7d', '30d', '90d', '365d', 'custom']}
            customStart={customStart}
            customEnd={customEnd}
            onCustomChange={(s, e) => {
              setCustomStart(s);
              setCustomEnd(e);
            }}
          />
        )}
      </div>

      {oauth.youtubeConnected ? (
        <LiveYouTubeAnalyticsPanel
          onReconnect={() => void oauth.authorize('youtube')}
          onDisconnect={() => void oauth.disconnect('youtube')}
          disconnectBusy={oauth.busyPlatform === 'youtube'}
        />
      ) : (
        <>
          <YouTubeConnectBanner oauth={oauth} />

          <DemoPreviewNotice
            title="DEMO DATA · YouTube not connected yet"
            description="Sample figures are shown below for preview only. Connect your YouTube channel above (optional, read-only, no account required) to replace them with your real YouTube Data API v3 and Analytics API numbers."
          />

      {/* Channel Overview Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
        <KpiCard label="Total views" value={summary.youtubeViews.toLocaleString()} meta="DEMO DATA" />
        <KpiCard label="Likes" value={summary.youtubeLikes.toLocaleString()} meta="DEMO DATA" />
        <KpiCard label="Comments" value={summary.youtubeComments.toLocaleString()} meta="DEMO DATA" />
        <KpiCard label="Watch time" value={`${summary.youtubeWatchHours.toLocaleString()} hrs`} meta="DEMO DATA" />
        <KpiCard label="Subs gained" value={`+${summary.youtubeSubsGained.toLocaleString()}`} meta={`Lost ${summary.youtubeSubsLost.toLocaleString()}`} />
        <KpiCard
          label="Subscribers"
          value={summary.youtubeSubsCurrent.toLocaleString()}
          meta={`Net ${summary.youtubeSubsNet >= 0 ? '+' : ''}${summary.youtubeSubsNet.toLocaleString()}`}
        />
      </div>

      {/* Historical Performance Graph */}
      <section className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-0.5">
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
              Historical performance graph
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              DEMO DATA · {series[0]?.date} to {series[series.length - 1]?.date}
            </p>
          </div>

          <div
            role="tablist"
            aria-label="YouTube metric series"
            className="inline-flex items-center p-1 rounded-lg bg-slate-100 dark:bg-slate-800/80 self-start"
          >
            {(
              [
                { id: 'views', label: 'Daily views' },
                { id: 'watchTime', label: 'Watch time' },
                { id: 'engagement', label: 'Likes & comments' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={historyMetric === tab.id}
                onClick={() => setHistoryMetric(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  historyMetric === tab.id
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {historyMetric === 'views' && (
          <MultiSeriesAreaChart
            data={series as unknown as Array<Record<string, unknown>>}
            xKey="label"
            series={[{ dataKey: 'youtubeViews', label: 'Daily Views', color: '#dc2626' }]}
            height={300}
            ariaLabel="YouTube daily views demo chart"
          />
        )}
        {historyMetric === 'watchTime' && (
          <MultiSeriesAreaChart
            data={series as unknown as Array<Record<string, unknown>>}
            xKey="label"
            series={[{ dataKey: 'youtubeWatchHours', label: 'Watch Hours', color: '#1d4ed8' }]}
            height={300}
            ariaLabel="YouTube daily watch hours demo chart"
          />
        )}
        {historyMetric === 'engagement' && (
          <MultiSeriesAreaChart
            data={series as unknown as Array<Record<string, unknown>>}
            xKey="label"
            series={[
              { dataKey: 'youtubeLikes', label: 'Likes', color: '#dc2626' },
              { dataKey: 'youtubeComments', label: 'Comments', color: '#0f766e' },
            ]}
            height={300}
            ariaLabel="YouTube daily likes and comments demo chart"
          />
        )}
      </section>

      {/* Subscribers Gained vs Lost */}
      <section className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] space-y-4">
        <div className="space-y-0.5">
          <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
            Subscribers gained and lost
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Daily subscriber flow · DEMO DATA
          </p>
        </div>
        <MultiSeriesBarChart
          data={series as unknown as Array<Record<string, unknown>>}
          xKey="label"
          series={[
            { dataKey: 'youtubeSubsGained', label: 'Gained', color: '#16a34a' },
            { dataKey: 'youtubeSubsLost', label: 'Lost', color: '#dc2626' },
          ]}
          height={260}
          ariaLabel="YouTube subscribers gained and lost demo chart"
        />
      </section>

      {/* Quick Video Links */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
          <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
            Top videos in archive (DEMO DATA)
          </h2>
          <Link
            to="/app/videos"
            className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap"
          >
            All YouTube videos
            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </Link>
        </div>
        <div className="divide-y divide-slate-200 dark:divide-slate-800">
          {DEMO_YOUTUBE_VIDEOS.slice(0, 4).map((video) => (
            <Link
              key={video.id}
              to={`/app/videos/${video.id}`}
              className="px-5 py-3.5 flex items-center justify-between gap-4 hover:bg-slate-50 dark:hover:bg-slate-900/60 transition-colors"
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <MediaThumbnail
                  src={video.thumbnailSrc}
                  alt={video.title}
                  variant="video"
                  duration={video.duration}
                  accentColor={video.thumbnailAccent}
                  className="w-20"
                />
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                    {video.title}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {video.format} · {video.uploadLabel}
                  </p>
                </div>
              </div>
              <div className="text-right shrink-0 hidden sm:block">
                <p className="font-mono text-xs font-medium tabular-nums text-slate-900 dark:text-slate-100">
                  {video.views.toLocaleString()} views
                </p>
                <p className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
                  {video.watchHours.toLocaleString()} hrs
                </p>
              </div>
            </Link>
          ))}
        </div>
      </section>
        </>
      )}
    </div>
  );
}
