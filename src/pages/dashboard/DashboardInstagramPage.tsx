import { useMemo, useState } from 'react';
import { DataModeBadge } from '../../components/dashboard/DataModeBadge';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { MultiSeriesAreaChart, MultiSeriesBarChart } from '../../components/charts/AnalyticsCharts';
import { DateRangeBar } from '../../components/dashboard/DateRangeBar';
import { KpiCard } from '../../components/dashboard/KpiCard';
import { LiveInstagramAnalyticsPanel } from '../../components/dashboard/LiveInstagramAnalyticsPanel';
import { MediaThumbnail } from '../../components/dashboard/MediaThumbnail';
import { InstagramConnectBanner } from '../../components/dashboard/OptionalOAuthCard';
import { InstagramSetupGuide } from '../../components/dashboard/InstagramSetupGuide';
import { DemoPreviewNotice } from '../../components/ui/DemoPreviewNotice';
import { useYouTubeOAuth } from '../../hooks/useYouTubeOAuth';
import {
  DEMO_DATE_BOUNDS,
  DEMO_INSTAGRAM_REELS,
  filterSeriesByDateRange,
  summarizeSeries,
  type DatePreset,
} from '../../data/demoAnalytics';

export function DashboardInstagramPage() {
  const oauth = useYouTubeOAuth();
  const [preset, setPreset] = useState<DatePreset>('30d');
  const [customStart, setCustomStart] = useState(DEMO_DATE_BOUNDS.min);
  const [customEnd, setCustomEnd] = useState(DEMO_DATE_BOUNDS.max);
  const [chartMetric, setChartMetric] = useState<'reach' | 'engagement'>('reach');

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
              Instagram Analytics
            </h1>
            <DataModeBadge mode={oauth.instagramConnected ? 'connected' : 'demo'} compact />
          </div>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Followers, reach, engagement trends, and recent posts/Reels insights.
          </p>
        </div>

        {!oauth.instagramConnected && (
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

      {oauth.instagramConnected ? (
        <LiveInstagramAnalyticsPanel
          onReconnect={() => void oauth.authorize('instagram')}
          onDisconnect={() => void oauth.disconnect('instagram')}
          disconnectBusy={oauth.busyPlatform === 'instagram'}
        />
      ) : (
        <>
          <InstagramConnectBanner oauth={oauth} />

          <DemoPreviewNotice
            title={
              oauth.instagramConfigured
                ? 'DEMO DATA · Instagram not connected yet'
                : 'DEMO DATA · Instagram Unified Login not configured'
            }
            description={
              oauth.instagramConfigured
                ? 'Sample figures are shown below for preview only. Connect your Instagram Professional account above via Meta Instagram API with Unified Login (read-only, Business Portfolio required, no Facebook Page required) to load your real insights.'
                : 'Sample figures are shown below for preview only. Meta Unified Login credentials (META_APP_ID, META_APP_SECRET, META_LOGIN_CONFIG_ID) are not configured on this server yet, and no scraping or fake live metrics are used.'
            }
          />

          {!oauth.instagramConfigured && (
            <InstagramSetupGuide configured={false} connected={false} compact />
          )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <KpiCard
          label="Followers"
          value={summary.instagramFollowersCurrent.toLocaleString()}
          meta="DEMO DATA"
        />
        <KpiCard
          label="Follower growth"
          value={`${summary.instagramFollowersNet >= 0 ? '+' : ''}${summary.instagramFollowersNet.toLocaleString()}`}
          meta={`+${summary.instagramFollowersGained.toLocaleString()} / -${summary.instagramFollowersLost.toLocaleString()}`}
        />
        <KpiCard label="Reach" value={summary.instagramReach.toLocaleString()} meta="DEMO DATA" />
        <KpiCard label="Views" value={summary.instagramViews.toLocaleString()} meta="DEMO DATA" />
        <KpiCard
          label="Engagement"
          value={summary.totalInstagramEngagement.toLocaleString()}
          meta={`${summary.engagementRatePct.toFixed(1)}% of reach`}
        />
      </div>

      <section className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-0.5">
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
              Daily performance
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              DEMO DATA · {series[0]?.date} to {series[series.length - 1]?.date}
            </p>
          </div>

          <div
            role="tablist"
            aria-label="Instagram chart metric"
            className="inline-flex items-center p-1 rounded-lg bg-slate-100 dark:bg-slate-800/80 self-start"
          >
            <button
              type="button"
              role="tab"
              aria-selected={chartMetric === 'reach'}
              onClick={() => setChartMetric('reach')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                chartMetric === 'reach'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Views &amp; Reach
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={chartMetric === 'engagement'}
              onClick={() => setChartMetric('engagement')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                chartMetric === 'engagement'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Saves, shares &amp; comments
            </button>
          </div>
        </div>

        {chartMetric === 'reach' ? (
          <MultiSeriesAreaChart
            data={series as unknown as Array<Record<string, unknown>>}
            xKey="label"
            series={[
              { dataKey: 'instagramViews', label: 'Views', color: '#a21caf' },
              { dataKey: 'instagramReach', label: 'Reach', color: '#1d4ed8' },
            ]}
            height={300}
            ariaLabel="Instagram daily views and reach demo chart"
          />
        ) : (
          <MultiSeriesAreaChart
            data={series as unknown as Array<Record<string, unknown>>}
            xKey="label"
            series={[
              { dataKey: 'instagramSaves', label: 'Saves', color: '#a21caf' },
              { dataKey: 'instagramShares', label: 'Shares', color: '#0f766e' },
              { dataKey: 'instagramComments', label: 'Comments', color: '#1d4ed8' },
            ]}
            height={300}
            ariaLabel="Instagram engagement breakdown demo chart"
          />
        )}
      </section>

      <section className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] space-y-4">
        <div className="space-y-0.5">
          <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
            Follower growth breakdown
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Daily followers gained vs lost · DEMO DATA
          </p>
        </div>
        <MultiSeriesBarChart
          data={series as unknown as Array<Record<string, unknown>>}
          xKey="label"
          series={[
            { dataKey: 'instagramFollowersGained', label: 'Gained', color: '#16a34a' },
            { dataKey: 'instagramFollowersLost', label: 'Lost', color: '#dc2626' },
          ]}
          height={250}
          ariaLabel="Instagram followers gained vs lost demo chart"
        />
      </section>

      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
          <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
            Top Reels in archive (DEMO DATA)
          </h2>
          <Link
            to="/app/reels"
            className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap"
          >
            All Instagram Reels
            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </Link>
        </div>
        <div className="divide-y divide-slate-200 dark:divide-slate-800">
          {DEMO_INSTAGRAM_REELS.slice(0, 4).map((reel) => (
            <Link
              key={reel.id}
              to={`/app/reels/${reel.id}`}
              className="px-5 py-3.5 flex items-center justify-between gap-4 hover:bg-slate-50 dark:hover:bg-slate-900/60 transition-colors"
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <MediaThumbnail
                  src={reel.thumbnailSrc}
                  alt={reel.caption}
                  variant="reel"
                  duration={reel.duration}
                  accentColor={reel.thumbnailAccent}
                  className="w-10"
                />
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                    {reel.caption}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {reel.uploadLabel} · {reel.saves.toLocaleString()} saves
                  </p>
                </div>
              </div>
              <div className="text-right shrink-0 hidden sm:block">
                <p className="font-mono text-xs font-medium tabular-nums text-slate-900 dark:text-slate-100">
                  {reel.views.toLocaleString()} views
                </p>
                <p className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
                  {reel.reach.toLocaleString()} reach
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
