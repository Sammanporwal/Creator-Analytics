import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { MultiSeriesAreaChart } from '../../components/charts/AnalyticsCharts';
import { KpiCard } from '../../components/dashboard/KpiCard';
import { MediaThumbnail } from '../../components/dashboard/MediaThumbnail';
import { DemoPreviewNotice } from '../../components/ui/DemoPreviewNotice';
import { DEMO_YOUTUBE_VIDEOS } from '../../data/demoAnalytics';

export function DashboardVideoDetailPage() {
  const { videoId } = useParams<{ videoId: string }>();
  const video = DEMO_YOUTUBE_VIDEOS.find((v) => v.id === videoId);
  const [metric, setMetric] = useState<'views' | 'watchHours' | 'engagement'>('views');

  const history = useMemo(() => (video ? video.dailyHistory : []), [video]);

  if (!video) {
    return (
      <div className="p-10 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] text-center space-y-4">
        <h1 className="font-display text-xl font-bold text-slate-900 dark:text-white">
          Video not found
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          This demo video record does not exist.
        </p>
        <Link
          to="/app/videos"
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-blue-700 hover:bg-blue-800 text-white"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          Back to YouTube Videos
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div className="space-y-4">
        <Link
          to="/app/videos"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
          Back to YouTube Videos
        </Link>

        <div className="flex flex-col md:flex-row gap-6 items-start">
          <MediaThumbnail
            src={video.thumbnailSrc}
            alt={video.title}
            variant="video"
            duration={video.duration}
            accentColor={video.thumbnailAccent}
            className="w-full md:w-72"
          />
          <div className="space-y-2 min-w-0 flex-1">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {video.format} · Uploaded {video.uploadLabel} · DEMO DATA
            </p>
            <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white leading-snug">
              {video.title}
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed max-w-2xl">
              {video.description}
            </p>
          </div>
        </div>
      </div>

      <DemoPreviewNotice
        title="DEMO DATA"
        description="Individual video metrics and daily history below are sample figures illustrating the video detail view."
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
        <KpiCard label="Total views" value={video.views.toLocaleString()} meta="DEMO DATA" />
        <KpiCard label="Likes" value={video.likes.toLocaleString()} meta="DEMO DATA" />
        <KpiCard label="Comments" value={video.comments.toLocaleString()} meta="DEMO DATA" />
        <KpiCard label="Watch time" value={`${video.watchHours.toLocaleString()} hrs`} meta="DEMO DATA" />
        <KpiCard label="Avg view %" value={`${video.avgViewPct.toFixed(1)}%`} meta="Retention" />
        <KpiCard label="CTR" value={`${video.ctrPct.toFixed(1)}%`} meta="Impressions" />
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
            aria-label="Video history metric"
            className="inline-flex items-center p-1 rounded-lg bg-slate-100 dark:bg-slate-800/80 self-start"
          >
            {(
              [
                { id: 'views', label: 'Views' },
                { id: 'watchHours', label: 'Watch time' },
                { id: 'engagement', label: 'Likes & comments' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={metric === t.id}
                onClick={() => setMetric(t.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  metric === t.id
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {metric === 'views' && (
          <MultiSeriesAreaChart
            data={history as unknown as Array<Record<string, unknown>>}
            xKey="label"
            series={[{ dataKey: 'views', label: 'Daily Views', color: '#dc2626' }]}
            height={290}
          />
        )}
        {metric === 'watchHours' && (
          <MultiSeriesAreaChart
            data={history as unknown as Array<Record<string, unknown>>}
            xKey="label"
            series={[{ dataKey: 'watchHours', label: 'Watch Hours', color: '#1d4ed8' }]}
            height={290}
          />
        )}
        {metric === 'engagement' && (
          <MultiSeriesAreaChart
            data={history as unknown as Array<Record<string, unknown>>}
            xKey="label"
            series={[
              { dataKey: 'likes', label: 'Likes', color: '#dc2626' },
              { dataKey: 'comments', label: 'Comments', color: '#0f766e' },
            ]}
            height={290}
          />
        )}
      </section>

      <section className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120]">
        <table className="w-full text-left text-sm min-w-[600px]">
          <thead className="bg-slate-50 dark:bg-slate-900/80 border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-600 dark:text-slate-400">
            <tr>
              <th className="py-3 px-4">Date</th>
              <th className="py-3 px-4 text-right">Views</th>
              <th className="py-3 px-4 text-right">Watch hrs</th>
              <th className="py-3 px-4 text-right">Likes</th>
              <th className="py-3 px-4 text-right">Comments</th>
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
                  {(row.watchHours ?? 0).toLocaleString()}
                </td>
                <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                  {row.likes.toLocaleString()}
                </td>
                <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                  {row.comments.toLocaleString()}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
