import { useMemo, useState } from 'react';
import { DataModeBadge } from '../../components/dashboard/DataModeBadge';
import {
  MultiSeriesAreaChart,
  MultiSeriesBarChart,
  MultiSeriesLineChart,
} from '../../components/charts/AnalyticsCharts';
import { DateRangeBar } from '../../components/dashboard/DateRangeBar';
import { MediaThumbnail } from '../../components/dashboard/MediaThumbnail';
import { DemoPreviewNotice } from '../../components/ui/DemoPreviewNotice';
import {
  DEMO_DATE_BOUNDS,
  DEMO_INSTAGRAM_REELS,
  DEMO_YOUTUBE_VIDEOS,
  filterSeriesByDateRange,
  summarizeSeries,
  type DatePreset,
} from '../../data/demoAnalytics';

type CompareTab = 'platforms' | 'videos' | 'reels';

export function DashboardComparePage() {
  const [tab, setTab] = useState<CompareTab>('platforms');
  const [preset, setPreset] = useState<DatePreset>('30d');
  const [customStart, setCustomStart] = useState(DEMO_DATE_BOUNDS.min);
  const [customEnd, setCustomEnd] = useState(DEMO_DATE_BOUNDS.max);
  const [videoAId, setVideoAId] = useState(DEMO_YOUTUBE_VIDEOS[0].id);
  const [videoBId, setVideoBId] = useState(DEMO_YOUTUBE_VIDEOS[1].id);
  const [reelAId, setReelAId] = useState(DEMO_INSTAGRAM_REELS[0].id);
  const [reelBId, setReelBId] = useState(DEMO_INSTAGRAM_REELS[1].id);

  const series = useMemo(
    () => filterSeriesByDateRange(preset, customStart, customEnd),
    [preset, customStart, customEnd]
  );
  const summary = useMemo(() => summarizeSeries(series), [series]);

  const platformBar = useMemo(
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
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              Content Comparison
            </h1>
            <DataModeBadge mode="demo" compact />
          </div>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Side-by-side comparisons for YouTube vs Instagram, individual videos, and Reels.
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Comparison type"
          className="inline-flex flex-wrap items-center p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/80 self-start lg:self-auto"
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
        description="Side-by-side comparisons below use sample demo figures."
      />

      {tab === 'platforms' && (
        <div className="space-y-6">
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

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <section className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] space-y-4">
              <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                Period totals (DEMO DATA)
              </h2>
              <MultiSeriesBarChart
                data={platformBar as unknown as Array<Record<string, unknown>>}
                xKey="metric"
                series={[
                  { dataKey: 'youtube', label: 'YouTube', color: '#dc2626' },
                  { dataKey: 'instagram', label: 'Instagram', color: '#a21caf' },
                ]}
                height={280}
              />
            </section>
            <section className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] space-y-4">
              <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                Daily views overlay (DEMO DATA)
              </h2>
              <MultiSeriesAreaChart
                data={series as unknown as Array<Record<string, unknown>>}
                xKey="label"
                series={[
                  { dataKey: 'youtubeViews', label: 'YouTube Views', color: '#dc2626' },
                  { dataKey: 'instagramViews', label: 'Instagram Views', color: '#a21caf' },
                ]}
                height={280}
              />
            </section>
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120]">
            <table className="w-full text-left text-sm min-w-[540px]">
              <thead className="bg-slate-50 dark:bg-slate-900/80 border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-600 dark:text-slate-400">
                <tr>
                  <th className="py-3 px-5">Metric</th>
                  <th className="py-3 px-5 text-right">YouTube</th>
                  <th className="py-3 px-5 text-right">Instagram</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                <tr>
                  <td className="py-3 px-5 text-slate-700 dark:text-slate-300">Views</td>
                  <td className="py-3 px-5 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {summary.youtubeViews.toLocaleString()}
                  </td>
                  <td className="py-3 px-5 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {summary.instagramViews.toLocaleString()}
                  </td>
                </tr>
                <tr>
                  <td className="py-3 px-5 text-slate-700 dark:text-slate-300">Likes</td>
                  <td className="py-3 px-5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                    {summary.youtubeLikes.toLocaleString()}
                  </td>
                  <td className="py-3 px-5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                    {summary.instagramLikes.toLocaleString()}
                  </td>
                </tr>
                <tr>
                  <td className="py-3 px-5 text-slate-700 dark:text-slate-300">Comments</td>
                  <td className="py-3 px-5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                    {summary.youtubeComments.toLocaleString()}
                  </td>
                  <td className="py-3 px-5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                    {summary.instagramComments.toLocaleString()}
                  </td>
                </tr>
                <tr>
                  <td className="py-3 px-5 text-slate-700 dark:text-slate-300">Net audience gained</td>
                  <td className="py-3 px-5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                    {summary.youtubeSubsNet >= 0 ? `+${summary.youtubeSubsNet.toLocaleString()}` : summary.youtubeSubsNet.toLocaleString()}
                  </td>
                  <td className="py-3 px-5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                    {summary.instagramFollowersNet >= 0
                      ? `+${summary.instagramFollowersNet.toLocaleString()}`
                      : summary.instagramFollowersNet.toLocaleString()}
                  </td>
                </tr>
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
              <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                Totals side by side (DEMO DATA)
              </h2>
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
              <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                Daily views trajectory aligned by launch day
              </h2>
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
              <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                Engagement side by side (DEMO DATA)
              </h2>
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
              <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                Daily views trajectory aligned by launch day
              </h2>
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
    </div>
  );
}
