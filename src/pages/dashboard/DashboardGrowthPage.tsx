import { useMemo, useState } from 'react';
import { DataModeBadge } from '../../components/dashboard/DataModeBadge';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import {
  MultiSeriesAreaChart,
  MultiSeriesBarChart,
  MultiSeriesLineChart,
} from '../../components/charts/AnalyticsCharts';
import { KpiCard } from '../../components/dashboard/KpiCard';
import { PaginationBar } from '../../components/dashboard/PaginationBar';
import { DemoPreviewNotice } from '../../components/ui/DemoPreviewNotice';
import {
  aggregateByCadence,
  filterSeriesByDateRange,
  summarizeSeries,
} from '../../data/demoAnalytics';

type Cadence = 'daily' | 'weekly' | 'monthly';
type PlatformFilter = 'all' | 'youtube' | 'instagram';

export function DashboardGrowthPage() {
  const [cadence, setCadence] = useState<Cadence>('weekly');
  const [platform, setPlatform] = useState<PlatformFilter>('all');
  const [page, setPage] = useState(1);
  const pageSize = 10;

  const rawWindow = useMemo(
    () =>
      cadence === 'daily'
        ? filterSeriesByDateRange('30d')
        : cadence === 'weekly'
          ? filterSeriesByDateRange('90d')
          : filterSeriesByDateRange('365d'),
    [cadence]
  );

  const summary = useMemo(() => summarizeSeries(rawWindow), [rawWindow]);
  const buckets = useMemo(() => aggregateByCadence(rawWindow, cadence), [rawWindow, cadence]);
  const reversedBuckets = useMemo(() => [...buckets].reverse(), [buckets]);

  const safePage = Math.min(page, Math.max(1, Math.ceil(reversedBuckets.length / pageSize)));
  const pagedBuckets = useMemo(
    () => reversedBuckets.slice((safePage - 1) * pageSize, safePage * pageSize),
    [reversedBuckets, safePage]
  );

  const cumulativeSeries = useMemo(() => {
    const out = [];
    if (platform === 'all' || platform === 'youtube') {
      out.push({ dataKey: 'youtubeSubsTotal', label: 'YouTube Subscribers', color: '#dc2626' });
    }
    if (platform === 'all' || platform === 'instagram') {
      out.push({ dataKey: 'instagramFollowersTotal', label: 'Instagram Followers', color: '#a21caf' });
    }
    return out;
  }, [platform]);

  const netGrowthSeries = useMemo(() => {
    const out = [];
    if (platform === 'all' || platform === 'youtube') {
      out.push({ dataKey: 'youtubeSubsNet', label: 'YT Net Subscribers', color: '#dc2626' });
    }
    if (platform === 'all' || platform === 'instagram') {
      out.push({ dataKey: 'instagramFollowersNet', label: 'IG Net Followers', color: '#a21caf' });
    }
    return out;
  }, [platform]);

  const viewsSeries = useMemo(() => {
    const out = [];
    if (platform === 'all' || platform === 'youtube') {
      out.push({ dataKey: 'youtubeViews', label: 'YouTube Views', color: '#dc2626' });
    }
    if (platform === 'all' || platform === 'instagram') {
      out.push({ dataKey: 'instagramViews', label: 'Instagram Views', color: '#a21caf' });
    }
    return out;
  }, [platform]);

  const avgDailyYt = Math.round(summary.youtubeViews / Math.max(1, rawWindow.length));
  const avgDailyIg = Math.round(summary.instagramViews / Math.max(1, rawWindow.length));

  return (
    <div className="space-y-8">
      <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              Growth Analytics
            </h1>
            <DataModeBadge mode="demo" compact />
          </div>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Track daily, weekly, and monthly audience compounding across your selected channels.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div
            role="tablist"
            aria-label="Growth platform filter"
            className="inline-flex items-center p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/80"
          >
            {(
              [
                { id: 'all', label: 'All' },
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

          <div
            role="group"
            aria-label="Growth cadence"
            className="inline-flex items-center p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/80"
          >
            {(['daily', 'weekly', 'monthly'] as const).map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => {
                  setCadence(c);
                  setPage(1);
                }}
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
      </div>

      <DemoPreviewNotice
        title="DEMO DATA"
        description="Cumulative totals, growth deltas, and period rollups below use sample demo data."
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard
          label="YT net subscribers"
          value={`${summary.youtubeSubsNet >= 0 ? '+' : ''}${summary.youtubeSubsNet.toLocaleString()}`}
          meta={`${rawWindow.length}d window · DEMO DATA`}
        />
        <KpiCard
          label="IG net followers"
          value={`${summary.instagramFollowersNet >= 0 ? '+' : ''}${summary.instagramFollowersNet.toLocaleString()}`}
          meta={`${rawWindow.length}d window · DEMO DATA`}
        />
        <KpiCard
          label="Avg daily YT views"
          value={avgDailyYt.toLocaleString()}
          meta="DEMO DATA"
        />
        <KpiCard
          label="Avg daily IG views"
          value={avgDailyIg.toLocaleString()}
          meta="DEMO DATA"
        />
      </div>

      {/* Cumulative Audience Curve */}
      <section className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-0.5">
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
              Cumulative audience growth
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Total subscribers &amp; followers over {rawWindow.length} days · DEMO DATA
            </p>
          </div>
          <Link
            to="/app/compare"
            className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap"
          >
            Compare videos &amp; Reels
            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </Link>
        </div>
        <MultiSeriesLineChart
          data={rawWindow as unknown as Array<Record<string, unknown>>}
          xKey="label"
          series={cumulativeSeries}
          height={290}
          ariaLabel="Cumulative audience growth demo chart"
        />
      </section>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <section className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] space-y-4">
          <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
            Net audience added ({cadence} · DEMO DATA)
          </h2>
          <MultiSeriesBarChart
            data={buckets as unknown as Array<Record<string, unknown>>}
            xKey="period"
            series={netGrowthSeries}
            height={260}
          />
        </section>

        <section className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] space-y-4">
          <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
            Views velocity ({cadence} · DEMO DATA)
          </h2>
          <MultiSeriesAreaChart
            data={buckets as unknown as Array<Record<string, unknown>>}
            xKey="period"
            series={viewsSeries}
            height={260}
          />
        </section>
      </div>

      {/* Period Rollup Table */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm min-w-[700px]">
            <thead className="bg-slate-50 dark:bg-slate-900/80 border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-600 dark:text-slate-400">
              <tr>
                <th className="py-3 px-4">Period ({cadence})</th>
                {(platform === 'all' || platform === 'youtube') && (
                  <>
                    <th className="py-3 px-4 text-right">YT Views</th>
                    <th className="py-3 px-4 text-right">YT Watch hrs</th>
                    <th className="py-3 px-4 text-right">YT Net Subs</th>
                  </>
                )}
                {(platform === 'all' || platform === 'instagram') && (
                  <>
                    <th className="py-3 px-4 text-right">IG Views</th>
                    <th className="py-3 px-4 text-right">IG Reach</th>
                    <th className="py-3 px-4 text-right">IG Net Followers</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {pagedBuckets.map((row) => (
                <tr key={row.period} className="hover:bg-slate-50 dark:hover:bg-slate-900/50">
                  <td className="py-2.5 px-4 font-mono text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                    {row.period}
                  </td>
                  {(platform === 'all' || platform === 'youtube') && (
                    <>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                        {row.youtubeViews.toLocaleString()}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {row.youtubeWatchHours.toLocaleString()}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {row.youtubeSubsNet >= 0 ? `+${row.youtubeSubsNet.toLocaleString()}` : row.youtubeSubsNet.toLocaleString()}
                      </td>
                    </>
                  )}
                  {(platform === 'all' || platform === 'instagram') && (
                    <>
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
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <PaginationBar
          page={safePage}
          pageSize={pageSize}
          totalItems={reversedBuckets.length}
          onPageChange={setPage}
        />
      </div>
    </div>
  );
}
