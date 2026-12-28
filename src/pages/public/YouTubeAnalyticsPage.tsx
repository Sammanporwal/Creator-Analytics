import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { ChannelPerformanceChart } from '../../components/charts/ChannelPerformanceChart';
import { DemoPreviewNotice } from '../../components/ui/DemoPreviewNotice';
import { SafeImage } from '../../components/ui/SafeImage';
import { DEMO_DAILY_SERIES_30D, DEMO_VIDEOS } from '../../data/demoPreview';

const YOUTUBE_IMAGE = '/src/assets/images/youtube_production_desk_1798478684884.jpg';

export function YouTubeAnalyticsPage() {
  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 lg:py-20 space-y-16">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
        <div className="lg:col-span-6 flex flex-col justify-center space-y-5">
          <p className="text-xs font-medium text-red-700 dark:text-red-400">YouTube Analytics</p>
          <h1 className="font-display text-3xl sm:text-5xl font-bold tracking-tight text-slate-900 dark:text-white leading-[1.08]">
            Monitor every YouTube channel, video, and Short over time
          </h1>
          <p className="text-base text-slate-600 dark:text-slate-400 leading-relaxed">
            Keep a clean daily history of views, watch hours, and subscriber changes alongside per-video click-through rate and retention data. Built to isolate Shorts from long-form uploads.
          </p>
          <div className="flex flex-wrap gap-3 pt-2">
            <Link
              to="/app/youtube"
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 text-sm font-medium text-white transition-colors whitespace-nowrap"
            >
              Preview YouTube view
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </Link>
            <Link
              to="/app/videos"
              className="px-5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-sm font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
            >
              Videos table preview
            </Link>
          </div>
        </div>
        <div className="lg:col-span-6">
          <div className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 aspect-[4/3] lg:h-full">
            <SafeImage
              src={YOUTUBE_IMAGE}
              alt="YouTube video creator desk setup with mirrorless camera and studio mic"
              aspectClassName="aspect-[4/3]"
            />
          </div>
        </div>
      </div>

      <section className="space-y-6">
        <div className="space-y-1">
          <h2 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            Daily channel views layout (demo preview)
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Example 30-day series showing how archived YouTube Data API snapshots render in the workspace.
          </p>
        </div>

        <div className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60">
          <ChannelPerformanceChart data={DEMO_DAILY_SERIES_30D} mode="youtube" height={280} />
        </div>

        <DemoPreviewNotice />
      </section>

      <section className="space-y-4">
        <h2 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
          Sample video performance archive
        </h2>
        <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
          <table className="w-full text-left text-sm min-w-[680px]">
            <thead className="bg-slate-50 dark:bg-slate-900/80 border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-600 dark:text-slate-400">
              <tr>
                <th className="py-3 px-4">Title (sample)</th>
                <th className="py-3 px-4">Format</th>
                <th className="py-3 px-4 text-right">Views</th>
                <th className="py-3 px-4 text-right">Avg view %</th>
                <th className="py-3 px-4 text-right">CTR</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 bg-white dark:bg-[#0B1120]">
              {DEMO_VIDEOS.slice(0, 4).map((video) => (
                <tr key={video.id} className="hover:bg-slate-50 dark:hover:bg-slate-900/50">
                  <td className="py-3 px-4 font-medium text-slate-900 dark:text-slate-100">
                    {video.title}
                  </td>
                  <td className="py-3 px-4 text-slate-600 dark:text-slate-400">{video.format}</td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {video.views.toLocaleString()}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                    {video.avgViewPct.toFixed(1)}%
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                    {video.ctrPct.toFixed(1)}%
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
