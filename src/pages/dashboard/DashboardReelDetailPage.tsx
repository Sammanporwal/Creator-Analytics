import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { MultiSeriesAreaChart } from '../../components/charts/AnalyticsCharts';
import { KpiCard } from '../../components/dashboard/KpiCard';
import { MediaThumbnail } from '../../components/dashboard/MediaThumbnail';
import { DemoPreviewNotice } from '../../components/ui/DemoPreviewNotice';
import { DEMO_INSTAGRAM_REELS } from '../../data/demoAnalytics';

export function DashboardReelDetailPage() {
  const { reelId } = useParams<{ reelId: string }>();
  const reel = DEMO_INSTAGRAM_REELS.find((r) => r.id === reelId);
  const [metric, setMetric] = useState<'reach' | 'engagement'>('reach');

  const history = useMemo(() => (reel ? reel.dailyHistory : []), [reel]);

  if (!reel) {
    return (
      <div className="p-10 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] text-center space-y-4">
        <h1 className="font-display text-xl font-bold text-slate-900 dark:text-white">
          Reel not found
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          This demo Reel record does not exist.
        </p>
        <Link
          to="/app/reels"
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-blue-700 hover:bg-blue-800 text-white"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          Back to Instagram Reels
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div className="space-y-4">
        <Link
          to="/app/reels"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
          Back to Instagram Reels
        </Link>

        <div className="flex flex-col sm:flex-row gap-6 items-start">
          <MediaThumbnail
            src={reel.thumbnailSrc}
            alt={reel.caption}
            variant="reel"
            duration={reel.duration}
            accentColor={reel.thumbnailAccent}
            className="w-36"
          />
          <div className="space-y-2 min-w-0 flex-1">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Instagram Reel · Uploaded {reel.uploadLabel} · DEMO DATA
            </p>
            <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white leading-snug">
              {reel.caption}
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              {reel.audioLabel} · Completion rate {reel.completionPct.toFixed(1)}%
            </p>
          </div>
        </div>
      </div>

      <DemoPreviewNotice
        title="DEMO DATA"
        description="Individual Reel stats and daily history below are sample figures illustrating the Reel detail view."
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
        <KpiCard label="Views" value={reel.views.toLocaleString()} meta="DEMO DATA" />
        <KpiCard label="Reach" value={reel.reach.toLocaleString()} meta="DEMO DATA" />
        <KpiCard label="Likes" value={reel.likes.toLocaleString()} meta="DEMO DATA" />
        <KpiCard label="Comments" value={reel.comments.toLocaleString()} meta="DEMO DATA" />
        <KpiCard label="Shares" value={reel.shares.toLocaleString()} meta="DEMO DATA" />
        <KpiCard label="Saves" value={reel.saves.toLocaleString()} meta="DEMO DATA" />
      </div>

      <section className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-0.5">
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
              Daily performance history
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {history.length} days archived · DEMO DATA
            </p>
          </div>

          <div
            role="tablist"
            aria-label="Reel history metric"
            className="inline-flex items-center p-1 rounded-lg bg-slate-100 dark:bg-slate-800/80 self-start"
          >
            <button
              type="button"
              role="tab"
              aria-selected={metric === 'reach'}
              onClick={() => setMetric('reach')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                metric === 'reach'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Views &amp; Reach
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={metric === 'engagement'}
              onClick={() => setMetric('engagement')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                metric === 'engagement'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Saves, shares &amp; likes
            </button>
          </div>
        </div>

        {metric === 'reach' ? (
          <MultiSeriesAreaChart
            data={history as unknown as Array<Record<string, unknown>>}
            xKey="label"
            series={[
              { dataKey: 'views', label: 'Views', color: '#a21caf' },
              { dataKey: 'reach', label: 'Reach', color: '#1d4ed8' },
            ]}
            height={290}
          />
        ) : (
          <MultiSeriesAreaChart
            data={history as unknown as Array<Record<string, unknown>>}
            xKey="label"
            series={[
              { dataKey: 'likes', label: 'Likes', color: '#a21caf' },
              { dataKey: 'saves', label: 'Saves', color: '#0f766e' },
              { dataKey: 'shares', label: 'Shares', color: '#1d4ed8' },
            ]}
            height={290}
          />
        )}
      </section>

      <section className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120]">
        <table className="w-full text-left text-sm min-w-[680px]">
          <thead className="bg-slate-50 dark:bg-slate-900/80 border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-600 dark:text-slate-400">
            <tr>
              <th className="py-3 px-4">Date</th>
              <th className="py-3 px-4 text-right">Views</th>
              <th className="py-3 px-4 text-right">Reach</th>
              <th className="py-3 px-4 text-right">Likes</th>
              <th className="py-3 px-4 text-right">Shares</th>
              <th className="py-3 px-4 text-right">Saves</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
            {[...history].reverse().map((row) => (
              <tr key={row.date} className="hover:bg-slate-50 dark:hover:bg-slate-900/50">
                <td className="py-2.5 px-4 font-mono text-xs text-slate-700 dark:text-slate-300">
                  {row.date}
                </td>
                <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {row.views.toLocaleString()}
                </td>
                <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                  {(row.reach ?? 0).toLocaleString()}
                </td>
                <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                  {row.likes.toLocaleString()}
                </td>
                <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                  {(row.shares ?? 0).toLocaleString()}
                </td>
                <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                  {(row.saves ?? 0).toLocaleString()}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
