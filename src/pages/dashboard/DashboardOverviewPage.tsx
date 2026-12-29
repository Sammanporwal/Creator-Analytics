import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Lock } from 'lucide-react';
import { MultiSeriesAreaChart, MultiSeriesBarChart } from '../../components/charts/AnalyticsCharts';
import { DataModeBadge } from '../../components/dashboard/DataModeBadge';
import { DateRangeBar } from '../../components/dashboard/DateRangeBar';
import { GuestChannelTracker } from '../../components/dashboard/GuestChannelTracker';
import { KpiCard } from '../../components/dashboard/KpiCard';
import { LiveInstagramAnalyticsPanel } from '../../components/dashboard/LiveInstagramAnalyticsPanel';
import { LiveYouTubeAnalyticsPanel } from '../../components/dashboard/LiveYouTubeAnalyticsPanel';
import { MediaThumbnail } from '../../components/dashboard/MediaThumbnail';
import { OptionalOAuthCard, YouTubeConnectBanner } from '../../components/dashboard/OptionalOAuthCard';
import { DemoPreviewNotice } from '../../components/ui/DemoPreviewNotice';
import { useTracking, type DashboardDataMode } from '../../context/TrackingContext';
import { useYouTubeOAuth } from '../../hooks/useYouTubeOAuth';
import {
  DEMO_DATE_BOUNDS,
  DEMO_INSTAGRAM_REELS,
  DEMO_YOUTUBE_VIDEOS,
  filterSeriesByDateRange,
  summarizeSeries,
  type DatePreset,
} from '../../data/demoAnalytics';

type PlatformFilter = 'all' | 'youtube' | 'instagram';

const MODE_TABS: Array<{ id: DashboardDataMode; label: string }> = [
  { id: 'demo', label: 'Demo Data' },
  { id: 'public', label: 'Public Analytics' },
  { id: 'connected', label: 'Connected Analytics' },
];

export function DashboardOverviewPage() {
  const { dataMode, setDataMode, channels } = useTracking();
  const oauth = useYouTubeOAuth();
  const [platform, setPlatform] = useState<PlatformFilter>('all');
  const [preset, setPreset] = useState<DatePreset>('30d');
  const [customStart, setCustomStart] = useState(DEMO_DATE_BOUNDS.min);
  const [customEnd, setCustomEnd] = useState(DEMO_DATE_BOUNDS.max);
  const [chartTab, setChartTab] = useState<'views' | 'engagement'>('views');

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const connected = params.get('connected');
    if (connected === 'youtube' || connected === 'instagram' || params.get('oauth_error')) {
      setDataMode('connected');
    }
  }, [setDataMode]);

  const series = useMemo(
    () => filterSeriesByDateRange(preset, customStart, customEnd),
    [preset, customStart, customEnd]
  );

  const summary = useMemo(() => summarizeSeries(series), [series]);

  const recentUploads = useMemo(() => {
    const yt = DEMO_YOUTUBE_VIDEOS.map((v) => ({
      id: v.id,
      platform: 'YouTube' as const,
      title: v.title,
      uploadDate: v.uploadDate,
      uploadLabel: v.uploadLabel,
      duration: v.duration,
      thumbnailSrc: v.thumbnailSrc,
      accent: v.thumbnailAccent,
      views: v.views,
      to: `/app/videos/${v.id}`,
    }));
    const ig = DEMO_INSTAGRAM_REELS.map((r) => ({
      id: r.id,
      platform: 'Instagram' as const,
      title: r.caption,
      uploadDate: r.uploadDate,
      uploadLabel: r.uploadLabel,
      duration: r.duration,
      thumbnailSrc: r.thumbnailSrc,
      accent: r.thumbnailAccent,
      views: r.views,
      to: `/app/reels/${r.id}`,
    }));
    const combined =
      platform === 'youtube' ? yt : platform === 'instagram' ? ig : [...yt, ...ig];
    return combined.sort((a, b) => (a.uploadDate < b.uploadDate ? 1 : -1)).slice(0, 5);
  }, [platform]);

  const topContent = useMemo(() => {
    const yt = DEMO_YOUTUBE_VIDEOS.map((v) => ({
      id: v.id,
      platform: 'YouTube' as const,
      title: v.title,
      views: v.views,
      secondary: `${v.watchHours.toLocaleString()} watch hrs`,
      to: `/app/videos/${v.id}`,
    }));
    const ig = DEMO_INSTAGRAM_REELS.map((r) => ({
      id: r.id,
      platform: 'Instagram' as const,
      title: r.caption,
      views: r.views,
      secondary: `${r.saves.toLocaleString()} saves`,
      to: `/app/reels/${r.id}`,
    }));
    const combined =
      platform === 'youtube' ? yt : platform === 'instagram' ? ig : [...yt, ...ig];
    return combined.sort((a, b) => b.views - a.views).slice(0, 5);
  }, [platform]);

  const platformComparisonData = useMemo(
    () => [
      { metric: 'Views', youtube: summary.youtubeViews, instagram: summary.instagramViews },
      { metric: 'Likes', youtube: summary.youtubeLikes, instagram: summary.instagramLikes },
      { metric: 'Comments', youtube: summary.youtubeComments, instagram: summary.instagramComments },
      {
        metric: 'Net Audience',
        youtube: Math.max(0, summary.youtubeSubsNet),
        instagram: Math.max(0, summary.instagramFollowersNet),
      },
    ],
    [summary]
  );

  const viewsSeries = useMemo(() => {
    const list = [];
    if (platform === 'all' || platform === 'youtube') {
      list.push({ dataKey: 'youtubeViews', label: 'YouTube Views', color: '#dc2626' });
    }
    if (platform === 'all' || platform === 'instagram') {
      list.push({ dataKey: 'instagramViews', label: 'Instagram Views', color: '#a21caf' });
    }
    return list;
  }, [platform]);

  const engagementSeries = useMemo(() => {
    if (platform === 'youtube') {
      return [
        { dataKey: 'youtubeLikes', label: 'YouTube Likes', color: '#dc2626' },
        { dataKey: 'youtubeComments', label: 'YouTube Comments', color: '#1d4ed8' },
      ];
    }
    if (platform === 'instagram') {
      return [
        { dataKey: 'instagramLikes', label: 'Instagram Likes', color: '#a21caf' },
        { dataKey: 'instagramSaves', label: 'Instagram Saves', color: '#0f766e' },
        { dataKey: 'instagramShares', label: 'Instagram Shares', color: '#1d4ed8' },
      ];
    }
    return [
      { dataKey: 'youtubeLikes', label: 'YouTube Likes', color: '#dc2626' },
      { dataKey: 'instagramLikes', label: 'Instagram Likes', color: '#a21caf' },
      { dataKey: 'youtubeComments', label: 'YT Comments', color: '#1d4ed8' },
    ];
  }, [platform]);

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-4">
        <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-4">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                Overview Dashboard
              </h1>
              <DataModeBadge mode={dataMode} compact />
            </div>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              Know Your Growth. Every Single Day. · Guest Mode enabled (no mandatory login).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 self-start xl:self-auto">
            <div
              role="tablist"
              aria-label="Data access mode"
              className="inline-flex items-center p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/80"
            >
              {MODE_TABS.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={dataMode === tab.id}
                  onClick={() => setDataMode(tab.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    dataMode === tab.id
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {dataMode === 'demo' && (
          <div className="flex flex-col gap-3">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <DateRangeBar
                preset={preset}
                onPresetChange={setPreset}
                presets={['today', 'yesterday', '7d', '30d', '90d', '365d', 'custom']}
                customStart={customStart}
                customEnd={customEnd}
                onCustomChange={(s, e) => {
                  setCustomStart(s);
                  setCustomEnd(e);
                }}
              />
              <div
                role="tablist"
                aria-label="Platform filter"
                className="inline-flex items-center p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/80 self-start lg:self-auto"
              >
                {(
                  [
                    { id: 'all', label: 'All Platforms' },
                    { id: 'youtube', label: 'YouTube' },
                    { id: 'instagram', label: 'Instagram' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={platform === item.id}
                    onClick={() => setPlatform(item.id)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      platform === item.id
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Direct Optional YouTube Connect Bar (visible to guest visitors in Demo & Public modes) */}
      {dataMode !== 'connected' && (
        <YouTubeConnectBanner
          oauth={oauth}
          onViewLive={() => setDataMode('connected')}
        />
      )}

      {/* PUBLIC ANALYTICS MODE: Guest tracking without login or OAuth */}
      {dataMode === 'public' && (
        <div className="space-y-6">
          <GuestChannelTracker />

          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] p-6 space-y-5">
            <div className="space-y-1">
              <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                Public Analytics snapshot status
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Unavailable or uncollected metrics are never displayed as real values.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <KpiCard
                label="Tracked channels"
                value={String(channels.length)}
                meta="Public Analytics"
              />
              <KpiCard
                label="Latest public views"
                value="Not available"
                meta="Awaiting live public API sync"
              />
              <KpiCard
                label="Public videos / posts"
                value="Not available"
                meta="Collected after tracking starts"
              />
              <KpiCard
                label="Watch time & gains/losses"
                value="OAuth required"
                meta="Optional Connected Analytics"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-slate-800 text-xs">
              <span className="text-slate-500 dark:text-slate-400">
                Want to explore charts and tables using sample records? Switch back to Demo Data anytime.
              </span>
              <button
                type="button"
                onClick={() => setDataMode('connected')}
                className="font-medium text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap"
              >
                Connect Account for Advanced Analytics
              </button>
            </div>
          </section>
        </div>
      )}

      {/* CONNECTED ANALYTICS MODE: Optional OAuth with strict authorization boundary */}
      {dataMode === 'connected' && (
        <div className="space-y-6">
          <div
            role="status"
            className="flex items-start gap-3 p-4 rounded-xl border border-blue-200 dark:border-blue-900/60 bg-blue-50/70 dark:bg-blue-950/30 text-sm text-blue-950 dark:text-blue-100"
          >
            <Lock className="w-4 h-4 mt-0.5 shrink-0 text-blue-700 dark:text-blue-400" aria-hidden="true" />
            <div className="space-y-1">
              <p className="font-semibold text-sm">Connected Analytics require valid OAuth authorization</p>
              <p className="text-xs text-blue-900/80 dark:text-blue-200/80 leading-relaxed">
                Private metrics (YouTube watch time, subscriber gains and losses, Instagram professional insights, and advanced content analytics) are never displayed without an active, authorized connection. Connecting is completely optional.
              </p>
            </div>
          </div>

          <OptionalOAuthCard oauth={oauth} />

          {oauth.youtubeConnected && (
            <LiveYouTubeAnalyticsPanel
              onReconnect={() => void oauth.authorize('youtube')}
              onDisconnect={() => void oauth.disconnect('youtube')}
              disconnectBusy={oauth.busyPlatform === 'youtube'}
            />
          )}

          {oauth.instagramConnected && (
            <LiveInstagramAnalyticsPanel
              onReconnect={() => void oauth.authorize('instagram')}
              onDisconnect={() => void oauth.disconnect('instagram')}
              disconnectBusy={oauth.busyPlatform === 'instagram'}
            />
          )}
        </div>
      )}

      {/* DEMO DATA MODE: Preserves full existing Overview Dashboard UI */}
      {dataMode === 'demo' && (
        <>
          <DemoPreviewNotice
            title="Demo Data"
            description="All figures, charts, uploads, and comparisons below are sample demo data. Switch to Public Analytics to track channels as a guest, or Connected Analytics for optional OAuth details."
          />

          {/* Platform-Aware KPI Cards */}
          {platform === 'all' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
              <KpiCard label="YouTube views" value={summary.youtubeViews.toLocaleString()} meta="Demo Data" />
              <KpiCard label="Instagram views" value={summary.instagramViews.toLocaleString()} meta="Demo Data" />
              <KpiCard
                label="Likes & comments"
                value={(summary.totalLikes + summary.totalComments).toLocaleString()}
                meta={`${summary.totalLikes.toLocaleString()} likes · ${summary.totalComments.toLocaleString()} comments`}
              />
              <KpiCard
                label="YT subscribers"
                value={summary.youtubeSubsCurrent.toLocaleString()}
                meta={`${summary.youtubeSubsNet >= 0 ? '+' : ''}${summary.youtubeSubsNet.toLocaleString()} in period`}
              />
              <KpiCard
                label="IG followers"
                value={summary.instagramFollowersCurrent.toLocaleString()}
                meta={`${summary.instagramFollowersNet >= 0 ? '+' : ''}${summary.instagramFollowersNet.toLocaleString()} in period`}
              />
              <KpiCard
                label="Watch time"
                value={`${summary.youtubeWatchHours.toLocaleString()} hrs`}
                meta="Demo Data · OAuth for live"
              />
            </div>
          )}

          {platform === 'youtube' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
              <KpiCard label="YouTube views" value={summary.youtubeViews.toLocaleString()} meta="Demo Data" />
              <KpiCard label="Likes" value={summary.youtubeLikes.toLocaleString()} meta="Demo Data" />
              <KpiCard label="Comments" value={summary.youtubeComments.toLocaleString()} meta="Demo Data" />
              <KpiCard label="Watch time" value={`${summary.youtubeWatchHours.toLocaleString()} hrs`} meta="Demo Data · OAuth for live" />
              <KpiCard
                label="YT subscribers"
                value={summary.youtubeSubsCurrent.toLocaleString()}
                meta={`${summary.youtubeSubsNet >= 0 ? '+' : ''}${summary.youtubeSubsNet.toLocaleString()} net`}
              />
            </div>
          )}

          {platform === 'instagram' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
              <KpiCard label="Instagram views" value={summary.instagramViews.toLocaleString()} meta="Demo Data" />
              <KpiCard label="Reach" value={summary.instagramReach.toLocaleString()} meta="Demo Data · OAuth for live" />
              <KpiCard label="Likes" value={summary.instagramLikes.toLocaleString()} meta="Demo Data" />
              <KpiCard label="Saves & shares" value={(summary.instagramSaves + summary.instagramShares).toLocaleString()} meta="Demo Data · OAuth for live" />
              <KpiCard
                label="IG followers"
                value={summary.instagramFollowersCurrent.toLocaleString()}
                meta={`${summary.instagramFollowersNet >= 0 ? '+' : ''}${summary.instagramFollowersNet.toLocaleString()} net`}
              />
            </div>
          )}

          {/* Main Daily Chart */}
          <section className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-0.5">
                <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                  Daily performance
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Demo Data · {series[0]?.date} to {series[series.length - 1]?.date}
                </p>
              </div>

              <div
                role="tablist"
                aria-label="Overview chart metric"
                className="inline-flex items-center p-1 rounded-lg bg-slate-100 dark:bg-slate-800/80 self-start"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={chartTab === 'views'}
                  onClick={() => setChartTab('views')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    chartTab === 'views'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  Daily views
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={chartTab === 'engagement'}
                  onClick={() => setChartTab('engagement')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    chartTab === 'engagement'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  Engagement
                </button>
              </div>
            </div>

            <MultiSeriesAreaChart
              data={series as unknown as Array<Record<string, unknown>>}
              xKey="label"
              series={chartTab === 'views' ? viewsSeries : engagementSeries}
              height={320}
              ariaLabel="Daily performance demo chart"
            />
          </section>

          {/* Platform Comparison + Top Performing Content */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
            <section className="xl:col-span-6 p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] space-y-5">
              <div className="flex items-center justify-between gap-4">
                <div className="space-y-0.5">
                  <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                    Platform comparison
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Selected period totals · Demo Data
                  </p>
                </div>
                <Link
                  to="/app/compare"
                  className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0"
                >
                  Content Comparison
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </Link>
              </div>
              <MultiSeriesBarChart
                data={platformComparisonData as unknown as Array<Record<string, unknown>>}
                xKey="metric"
                series={[
                  { dataKey: 'youtube', label: 'YouTube', color: '#dc2626' },
                  { dataKey: 'instagram', label: 'Instagram', color: '#a21caf' },
                ]}
                height={260}
                ariaLabel="YouTube vs Instagram comparison demo bar chart"
              />
            </section>

            <section className="xl:col-span-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
                <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                  Top performing content
                </h2>
                <span className="text-xs text-slate-500 dark:text-slate-400">Demo Data</span>
              </div>
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {topContent.map((item, idx) => (
                  <Link
                    key={item.id}
                    to={item.to}
                    className="px-5 py-3.5 flex items-center justify-between gap-4 hover:bg-slate-50 dark:hover:bg-slate-900/60 transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="font-mono text-xs text-slate-400 w-5 shrink-0 tabular-nums">
                        0{idx + 1}
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                          {item.title}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {item.platform} · {item.secondary}
                        </p>
                      </div>
                    </div>
                    <span className="font-mono text-xs font-medium tabular-nums text-slate-900 dark:text-slate-100 shrink-0">
                      {item.views.toLocaleString()} views
                    </span>
                  </Link>
                ))}
              </div>
            </section>
          </div>

          {/* Recent Uploads */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-4">
              <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                Recent uploads
              </h2>
              <div className="flex items-center gap-4 text-xs font-medium">
                <Link to="/app/videos" className="text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap">
                  YouTube Videos
                </Link>
                <Link to="/app/reels" className="text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap">
                  Instagram Reels
                </Link>
              </div>
            </div>
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {recentUploads.map((item) => (
                <Link
                  key={item.id}
                  to={item.to}
                  className="px-5 py-3.5 flex items-center justify-between gap-4 hover:bg-slate-50 dark:hover:bg-slate-900/60 transition-colors"
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <MediaThumbnail
                      src={item.thumbnailSrc}
                      alt={item.title}
                      variant={item.platform === 'YouTube' ? 'video' : 'reel'}
                      duration={item.duration}
                      accentColor={item.accent}
                      className={item.platform === 'YouTube' ? 'w-20' : 'w-10'}
                    />
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                        {item.title}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {item.platform} · Uploaded {item.uploadLabel}
                      </p>
                    </div>
                  </div>
                  <span className="font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300 shrink-0 hidden sm:inline">
                    {item.views.toLocaleString()} views
                  </span>
                </Link>
              ))}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
