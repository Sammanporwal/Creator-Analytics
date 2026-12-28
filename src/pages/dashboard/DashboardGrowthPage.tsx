import { useMemo, useState } from 'react';
import {
  MultiSeriesAreaChart,
  MultiSeriesBarChart,
  MultiSeriesLineChart,
} from '../../components/charts/AnalyticsCharts';
import { KpiCard } from '../../components/dashboard/KpiCard';
import { MediaThumbnail } from '../../components/dashboard/MediaThumbnail';
import { DemoPreviewNotice } from '../../components/ui/DemoPreviewNotice';
import {
  DEMO_INSTAGRAM_REELS,
  DEMO_YOUTUBE_VIDEOS,
  aggregateByCadence,
  filterSeriesByDateRange,
} from '../../data/demoAnalytics';

type ComparisonTab = 'platforms' | 'videos' | 'reels';
type Cadence = 'daily' | 'weekly' | 'monthly';

export function DashboardGrowthPage() {
  const [tab, setTab] = useState<ComparisonTab>('platforms');
  const [cadence, setCadence] = useState<Cadence>('weekly');
  const [videoAId, setVideoAId] = useState(DEMO_YOUTUBE_VIDEOS[0].id);
  const [videoBId, setVideoBId] = useState(DEMO_YOUTUBE_VIDEOS[1].id);
  const [reelAId, setReelAId] = useState(DEMO_INSTAGRAM_REELS[0].id);
  const [reelBId, setReelBId] = useState(DEMO_INSTAGRAM_REELS[1].id);

  const growthSeries = useMemo(() => {
    const windowRows =
      cadence === 'daily'
        ? filterSeriesByDateRange('30d')
        : cadence === 'weekly'
          ? filterSeriesByDateRange('90d')
          : filterSeriesByDateRange('365d');
    return aggregateByCadence(windowRows, cadence);
  }, [cadence]);

  const videoA = DEMO_YOUTUBE_VIDEOS.find((v) => v.id === videoAId) || DEMO_YOUTUBE_VIDEOS[0];
  const videoB = DEMO_YOUTUBE_VIDEOS.find((v) => v.id === videoBId) || DEMO_YOUTUBE_VIDEOS[1];

  const videoCompareBar = useMemo(
    () => [
      { metric: 'Views', a: videoA.views, b: videoB.views },
      { metric: 'Watch Hours', a: videoA.watchHours, b: videoB.watchHours },
      { metric: 'Likes', a: videoA.likes, b: videoB.likes },
      { metric: 'Comments', a: videoA.comments, b: videoB.comments },
    ],
    [videoA, videoB]
  );

  const videoOverlayCurve = useMemo(() => {
    const maxLen = Math.max(videoA.dailyHistory.length, videoB.dailyHistory.length);
    return Array.from({ length: maxLen }, (_, idx) => ({
      day: `Day ${idx + 1}`,
      aViews: videoA.dailyHistory[idx]?.views ?? 0,
      bViews: videoB.dailyHistory[idx]?.views ?? 0,
    }));
  }, [videoA, videoB]);

  const reelA = DEMO_INSTAGRAM_REELS.find((r) => r.id === reelAId) || DEMO_INSTAGRAM_REELS[0];
  const reelB = DEMO_INSTAGRAM_REELS.find((r) => r.id === reelBId) || DEMO_INSTAGRAM_REELS[1];

  const reelCompareBar = useMemo(
    () => [
      { metric: 'Views', a: reelA.views, b: reelB.views },
      { metric: 'Reach', a: reelA.reach, b: reelB.reach },
      { metric: 'Likes', a: reelA.likes, b: reelB.likes },
      { metric: 'Saves', a: reelA.saves, b: reelB.saves },
      { metric: 'Shares', a: reelA.shares, b: reelB.shares },
    ],
    [reelA, reelB]
  );

  const reelOverlayCurve = useMemo(() => {
    const maxLen = Math.max(reelA.dailyHistory.length, reelB.dailyHistory.length);
    return Array.from({ length: maxLen }, (_, idx) => ({
      day: `Day ${idx + 1}`,
      aViews: reelA.dailyHistory[idx]?.views ?? 0,
      bViews: reelB.dailyHistory[idx]?.views ?? 0,
    }));
  }, [reelA, reelB]);

  return (
    <div className="space-y-8">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Growth &amp; Comparison
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Compare platforms, individual videos, Reels, and daily, weekly, or monthly growth trends.
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Comparison mode"
          className="inline-flex flex-wrap items-center p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800/80 self-start lg:self-auto"
        >
          {(
            [
              { id: 'platforms', label: 'YouTube vs Instagram' },
              { id: 'videos', label: 'Video vs Video' },
              { id: 'reels', label: 'Reel vs Reel' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              onClick={() => setTab(item.id)}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                tab === item.id
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      <DemoPreviewNotice
        title="DEMO DATA"
        description="All growth buckets and side-by-side comparisons use sample demo data."
      />

      {tab === 'platforms' && (
        <div className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
              {cadence === 'daily'
                ? 'Daily growth (last 30 days)'
                : cadence === 'weekly'
                  ? 'Weekly growth (last 90 days)'
                  : 'Monthly growth (last 365 days)'}
            </h2>

            <div
              role="group"
              aria-label="Growth cadence"
              className="inline-flex items-center p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800/80 self-start"
            >
              {(['daily', 'weekly', 'monthly'] as const).map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setCadence(c)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize transition-colors whitespace-nowrap shrink-0 ${
                    cadence === c
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {c}
                </button>
              ))}
            </div>
          </div>

          <section className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] space-y-4">
            <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
              Views comparison ({cadence} · DEMO DATA)
            </h3>
            <MultiSeriesAreaChart
              data={growthSeries as unknown as Array<Record<string, unknown>>}
              xKey="period"
              series={[
                { dataKey: 'youtubeViews', label: 'YouTube Views', color: '#dc2626' },
                { dataKey: 'instagramViews', label: 'Instagram Views', color: '#a21caf' },
              ]}
              height={300}
            />
          </section>

          <section className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] space-y-4">
            <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
              Net audience growth ({cadence} · DEMO DATA)
            </h3>
            <MultiSeriesBarChart
              data={growthSeries as unknown as Array<Record<string, unknown>>}
              xKey="period"
              series={[
                { dataKey: 'youtubeSubsNet', label: 'YouTube Net Subs', color: '#dc2626' },
                { dataKey: 'instagramFollowersNet', label: 'Instagram Net Followers', color: '#a21caf' },
              ]}
              height={260}
            />
          </section>

          <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120]">
            <table className="w-full text-left text-sm min-w-[700px]">
              <thead className="bg-slate-50 dark:bg-slate-900/80 border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-600 dark:text-slate-400">
                <tr>
                  <th className="py-3 px-4">Period</th>
                  <th className="py-3 px-4 text-right">YT Views</th>
                  <th className="py-3 px-4 text-right">YT Net Subs</th>
                  <th className="py-3 px-4 text-right">IG Views</th>
                  <th className="py-3 px-4 text-right">IG Reach</th>
                  <th className="py-3 px-4 text-right">IG Net Followers</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {[...growthSeries].reverse().slice(0, 14).map((row) => (
                  <tr key={row.period} className="hover:bg-slate-50 dark:hover:bg-slate-900/50">
                    <td className="py-2.5 px-4 font-mono text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {row.period}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {row.youtubeViews.toLocaleString()}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {row.youtubeSubsNet >= 0 ? `+${row.youtubeSubsNet.toLocaleString()}` : row.youtubeSubsNet.toLocaleString()}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {row.instagramViews.toLocaleString()}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {row.instagramReach.toLocaleString()}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {row.instagramFollowersNet >= 0
                        ? `+${row.instagramFollowersNet.toLocaleString()}`
                        : row.instagramFollowersNet.toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'videos' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] space-y-4">
              <label className="block space-y-1.5 text-xs font-medium text-slate-600 dark:text-slate-400">
                Video A
                <select
                  value={videoAId}
                  onChange={(e) => setVideoAId(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1120] text-slate-900 dark:text-white"
                >
                  {DEMO_YOUTUBE_VIDEOS.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.title}
                    </option>
                  ))}
                </select>
              </label>
              <div className="flex items-center gap-4">
                <MediaThumbnail
                  src={videoA.thumbnailSrc}
                  alt={videoA.title}
                  variant="video"
                  duration={videoA.duration}
                  className="w-28"
                />
                <div className="text-xs space-y-1 text-slate-600 dark:text-slate-400">
                  <p className="font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-white">
                    {videoA.views.toLocaleString()} views
                  </p>
                  <p>{videoA.watchHours.toLocaleString()} watch hrs · {videoA.avgViewPct.toFixed(1)}% retention</p>
                  <p>CTR {videoA.ctrPct.toFixed(1)}% · {videoA.format}</p>
                </div>
              </div>
            </div>

            <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] space-y-4">
              <label className="block space-y-1.5 text-xs font-medium text-slate-600 dark:text-slate-400">
                Video B
                <select
                  value={videoBId}
                  onChange={(e) => setVideoBId(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1120] text-slate-900 dark:text-white"
                >
                  {DEMO_YOUTUBE_VIDEOS.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.title}
                    </option>
                  ))}
                </select>
              </label>
              <div className="flex items-center gap-4">
                <MediaThumbnail
                  src={videoB.thumbnailSrc}
                  alt={videoB.title}
                  variant="video"
                  duration={videoB.duration}
                  className="w-28"
                />
                <div className="text-xs space-y-1 text-slate-600 dark:text-slate-400">
                  <p className="font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-white">
                    {videoB.views.toLocaleString()} views
                  </p>
                  <p>{videoB.watchHours.toLocaleString()} watch hrs · {videoB.avgViewPct.toFixed(1)}% retention</p>
                  <p>CTR {videoB.ctrPct.toFixed(1)}% · {videoB.format}</p>
                </div>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <section className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] space-y-4">
              <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                Totals side by side (DEMO DATA)
              </h3>
              <MultiSeriesBarChart
                data={videoCompareBar as unknown as Array<Record<string, unknown>>}
                xKey="metric"
                series={[
                  { dataKey: 'a', label: 'Video A', color: '#dc2626' },
                  { dataKey: 'b', label: 'Video B', color: '#1d4ed8' },
                ]}
                height={260}
              />
            </section>
            <section className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] space-y-4">
              <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                Daily views trajectory aligned by launch day
              </h3>
              <MultiSeriesLineChart
                data={videoOverlayCurve as unknown as Array<Record<string, unknown>>}
                xKey="day"
                series={[
                  { dataKey: 'aViews', label: 'Video A', color: '#dc2626' },
                  { dataKey: 'bViews', label: 'Video B', color: '#1d4ed8' },
                ]}
                height={260}
              />
            </section>
          </div>
        </div>
      )}

      {tab === 'reels' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] space-y-4">
              <label className="block space-y-1.5 text-xs font-medium text-slate-600 dark:text-slate-400">
                Reel A
                <select
                  value={reelAId}
                  onChange={(e) => setReelAId(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1120] text-slate-900 dark:text-white"
                >
                  {DEMO_INSTAGRAM_REELS.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.caption}
                    </option>
                  ))}
                </select>
              </label>
              <div className="flex items-center gap-4">
                <MediaThumbnail
                  src={reelA.thumbnailSrc}
                  alt={reelA.caption}
                  variant="reel"
                  duration={reelA.duration}
                  className="w-16"
                />
                <div className="text-xs space-y-1 text-slate-600 dark:text-slate-400">
                  <p className="font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-white">
                    {reelA.views.toLocaleString()} views
                  </p>
                  <p>{reelA.reach.toLocaleString()} reach · {reelA.saves.toLocaleString()} saves</p>
                  <p>{reelA.shares.toLocaleString()} shares · {reelA.completionPct.toFixed(1)}% completion</p>
                </div>
              </div>
            </div>

            <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] space-y-4">
              <label className="block space-y-1.5 text-xs font-medium text-slate-600 dark:text-slate-400">
                Reel B
                <select
                  value={reelBId}
                  onChange={(e) => setReelBId(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1120] text-slate-900 dark:text-white"
                >
                  {DEMO_INSTAGRAM_REELS.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.caption}
                    </option>
                  ))}
                </select>
              </label>
              <div className="flex items-center gap-4">
                <MediaThumbnail
                  src={reelB.thumbnailSrc}
                  alt={reelB.caption}
                  variant="reel"
                  duration={reelB.duration}
                  className="w-16"
                />
                <div className="text-xs space-y-1 text-slate-600 dark:text-slate-400">
                  <p className="font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-white">
                    {reelB.views.toLocaleString()} views
                  </p>
                  <p>{reelB.reach.toLocaleString()} reach · {reelB.saves.toLocaleString()} saves</p>
                  <p>{reelB.shares.toLocaleString()} shares · {reelB.completionPct.toFixed(1)}% completion</p>
                </div>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <section className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] space-y-4">
              <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                Engagement side by side (DEMO DATA)
              </h3>
              <MultiSeriesBarChart
                data={reelCompareBar as unknown as Array<Record<string, unknown>>}
                xKey="metric"
                series={[
                  { dataKey: 'a', label: 'Reel A', color: '#a21caf' },
                  { dataKey: 'b', label: 'Reel B', color: '#0f766e' },
                ]}
                height={260}
              />
            </section>
            <section className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] space-y-4">
              <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                Daily views trajectory aligned by launch day
              </h3>
              <MultiSeriesLineChart
                data={reelOverlayCurve as unknown as Array<Record<string, unknown>>}
                xKey="day"
                series={[
                  { dataKey: 'aViews', label: 'Reel A', color: '#a21caf' },
                  { dataKey: 'bViews', label: 'Reel B', color: '#0f766e' },
                ]}
                height={260}
              />
            </section>
          </div>
        </div>
      )}

      {/* Subtle summary note for quick cadence context */}
      {tab === 'platforms' && growthSeries.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <KpiCard
            label={`Latest ${cadence} YT views`}
            value={growthSeries[growthSeries.length - 1].youtubeViews.toLocaleString()}
            meta={growthSeries[growthSeries.length - 1].period}
          />
          <KpiCard
            label={`Latest ${cadence} IG views`}
            value={growthSeries[growthSeries.length - 1].instagramViews.toLocaleString()}
            meta={growthSeries[growthSeries.length - 1].period}
          />
          <KpiCard
            label={`Latest ${cadence} IG engagement`}
            value={growthSeries[growthSeries.length - 1].instagramEngagement.toLocaleString()}
            meta="Likes + comments + shares + saves"
          />
        </div>
      )}
    </div>
  );
}
