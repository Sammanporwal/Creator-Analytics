import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { ChannelPerformanceChart } from '../../components/charts/ChannelPerformanceChart';
import { DemoPreviewNotice } from '../../components/ui/DemoPreviewNotice';
import { SafeImage } from '../../components/ui/SafeImage';
import { DEMO_DAILY_SERIES_30D, DEMO_REELS } from '../../data/demoPreview';

const INSTAGRAM_IMAGE = '/src/assets/images/instagram_reels_shoot_1798478684788.jpg';

export function InstagramAnalyticsPage() {
  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 lg:py-20 space-y-16">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
        <div className="lg:col-span-6 flex flex-col justify-center space-y-5">
          <p className="text-xs font-medium text-fuchsia-700 dark:text-fuchsia-400">
            Instagram Analytics
          </p>
          <h1 className="font-display text-3xl sm:text-5xl font-bold tracking-tight text-slate-900 dark:text-white leading-[1.08]">
            Understand Reels reach, saves, and completion together
          </h1>
          <p className="text-base text-slate-600 dark:text-slate-400 leading-relaxed">
            Pair daily Instagram account growth with individual Reels metrics so you can tell which topics earn saves and shares instead of fleeting impressions.
          </p>
          <div className="flex flex-wrap gap-3 pt-2">
            <Link
              to="/app/instagram"
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 text-sm font-medium text-white transition-colors whitespace-nowrap"
            >
              Preview Instagram view
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </Link>
            <Link
              to="/app/reels"
              className="px-5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-sm font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
            >
              Reels table preview
            </Link>
          </div>
        </div>
        <div className="lg:col-span-6">
          <div className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 aspect-[4/3] lg:h-full">
            <SafeImage
              src={INSTAGRAM_IMAGE}
              alt="Minimalist vertical Reels filming setup with smartphone gimbal and diffused softbox"
              aspectClassName="aspect-[4/3]"
            />
          </div>
        </div>
      </div>

      <section className="space-y-6">
        <div className="space-y-1">
          <h2 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            Daily account reach layout (demo preview)
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Example 30-day series showing how archived Instagram Graph API reach snapshots will render.
          </p>
        </div>

        <div className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60">
          <ChannelPerformanceChart data={DEMO_DAILY_SERIES_30D} mode="instagram" height={280} />
        </div>

        <DemoPreviewNotice />
      </section>

      <section className="space-y-4">
        <h2 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
          Sample Reels archive
        </h2>
        <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
          <table className="w-full text-left text-sm min-w-[680px]">
            <thead className="bg-slate-50 dark:bg-slate-900/80 border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-600 dark:text-slate-400">
              <tr>
                <th className="py-3 px-4">Caption (sample)</th>
                <th className="py-3 px-4 text-right">Plays</th>
                <th className="py-3 px-4 text-right">Saves</th>
                <th className="py-3 px-4 text-right">Shares</th>
                <th className="py-3 px-4 text-right">Completion</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 bg-white dark:bg-[#0B1120]">
              {DEMO_REELS.slice(0, 4).map((reel) => (
                <tr key={reel.id} className="hover:bg-slate-50 dark:hover:bg-slate-900/50">
                  <td className="py-3 px-4 font-medium text-slate-900 dark:text-slate-100">
                    {reel.caption}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {reel.plays.toLocaleString()}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                    {reel.saves.toLocaleString()}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                    {reel.shares.toLocaleString()}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                    {reel.completionPct.toFixed(1)}%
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
