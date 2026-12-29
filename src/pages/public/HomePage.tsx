import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  ArrowUpRight,
  Instagram,
  Play,
  ShieldCheck,
  Youtube,
} from 'lucide-react';
import { ChannelPerformanceChart, type ChartMode } from '../../components/charts/ChannelPerformanceChart';
import { FaqAccordion } from '../../components/marketing/FaqAccordion';
import { FeatureBentoSection } from '../../components/marketing/FeatureBentoSection';
import { HowItWorksSection } from '../../components/marketing/HowItWorksSection';
import { PrivacySecuritySection } from '../../components/marketing/PrivacySecuritySection';
import { DEMO_DAILY_SERIES_30D, DEMO_VIDEOS } from '../../data/demoPreview';

const PREVIEW_TABS: Array<{ id: ChartMode; label: string }> = [
  { id: 'combined', label: 'Combined' },
  { id: 'youtube', label: 'YouTube' },
  { id: 'instagram', label: 'Instagram' },
  { id: 'engagement', label: 'Audience growth' },
];

export function HomePage() {
  const [previewMode, setPreviewMode] = useState<ChartMode>('combined');

  const totals = useMemo(() => {
    const youtubeViews = DEMO_DAILY_SERIES_30D.reduce((sum, p) => sum + p.youtubeViews, 0);
    const watchHours = DEMO_DAILY_SERIES_30D.reduce((sum, p) => sum + p.youtubeWatchHours, 0);
    const ytSubsNet = DEMO_DAILY_SERIES_30D.reduce((sum, p) => sum + p.youtubeSubscribersNet, 0);
    const igReach = DEMO_DAILY_SERIES_30D.reduce((sum, p) => sum + p.instagramReach, 0);
    const igFollowersNet = DEMO_DAILY_SERIES_30D.reduce((sum, p) => sum + p.instagramFollowersNet, 0);
    const videoLikes = DEMO_VIDEOS.reduce((sum, v) => sum + v.likes, 0);
    const videoComments = DEMO_VIDEOS.reduce((sum, v) => sum + v.comments, 0);
    return {
      youtubeViews,
      watchHours,
      ytSubsNet,
      igReach,
      igFollowersNet,
      videoLikes,
      videoComments,
    };
  }, []);

  const heroSlice = useMemo(() => DEMO_DAILY_SERIES_30D.slice(-14), []);
  const heroTotals = useMemo(
    () => ({
      youtubeViews: heroSlice.reduce((sum, p) => sum + p.youtubeViews, 0),
      igReach: heroSlice.reduce((sum, p) => sum + p.instagramReach, 0),
      watchHours: heroSlice.reduce((sum, p) => sum + p.youtubeWatchHours, 0),
      netAudience: heroSlice.reduce(
        (sum, p) => sum + p.youtubeSubscribersNet + p.instagramFollowersNet,
        0
      ),
    }),
    [heroSlice]
  );
  const previewVideos = useMemo(() => DEMO_VIDEOS.slice(0, 4), []);

  return (
    <div className="bg-white dark:bg-[#050811]">
      {/* HERO SECTION */}
      <section className="relative overflow-hidden border-b border-slate-200/80 dark:border-white/[0.06]">
        {/* Architectural grid + subtle blue/cyan/violet ambient glow */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-grid-subtle [mask-image:radial-gradient(ellipse_75%_65%_at_50%_0%,#000_35%,transparent_100%)]"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-32 left-1/2 -translate-x-1/2 w-[920px] h-[420px] rounded-full bg-gradient-to-r from-blue-600/15 via-cyan-500/10 to-violet-600/15 blur-3xl dark:from-blue-600/22 dark:via-cyan-500/14 dark:to-violet-600/18"
        />

        <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-16 pb-20 lg:pt-24 lg:pb-28">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-10 items-center">
            {/* Left Copy Column */}
            <div className="lg:col-span-6 space-y-6 animate-fade-up">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-medium text-blue-700 dark:text-cyan-400">
                <span>Privacy-first YouTube &amp; Instagram analytics</span>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                <span className="text-slate-600 dark:text-slate-400">No mandatory login</span>
              </div>

              <h1 className="font-display text-[clamp(2.45rem,4.5vw,3.85rem)] leading-[1.06] font-bold tracking-tight text-slate-900 dark:text-white">
                Understand Every View.{' '}
                <span className="bg-gradient-to-r from-blue-600 via-cyan-500 to-indigo-500 dark:from-sky-400 dark:via-cyan-300 dark:to-violet-400 bg-clip-text text-transparent">
                  Track Every Growth.
                </span>
              </h1>

              <p className="text-base sm:text-lg leading-relaxed text-slate-600 dark:text-slate-400 max-w-xl">
                Your YouTube and Instagram performance, organized into meaningful daily insights. No mandatory account. No complicated setup.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-2">
                <Link
                  to="/app"
                  className="inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-medium rounded-lg bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white shadow-lg shadow-blue-950/25 ring-1 ring-white/10 transition-all duration-150 whitespace-nowrap"
                >
                  Explore Dashboard
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </Link>
                <a
                  href="#how-it-works"
                  className="inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-medium rounded-lg border border-slate-300 dark:border-white/15 bg-white/70 dark:bg-white/[0.03] text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-white/[0.07] transition-colors whitespace-nowrap"
                >
                  <Play className="w-3.5 h-3.5" aria-hidden="true" />
                  See How It Works
                </a>
              </div>

              <div className="flex flex-wrap items-center gap-x-6 gap-y-2 pt-3 text-xs text-slate-500 dark:text-slate-400">
                <span className="inline-flex items-center gap-1.5">
                  <Youtube className="w-4 h-4 text-sky-600 dark:text-sky-400" aria-hidden="true" />
                  YouTube channels &amp; videos
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Instagram className="w-4 h-4 text-violet-600 dark:text-violet-400" aria-hidden="true" />
                  Instagram accounts &amp; Reels
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                  Optional OAuth only
                </span>
              </div>
            </div>

            {/* Right Hero Dashboard Preview Frame */}
            <div className="lg:col-span-6 animate-fade-up">
              <div className="rounded-2xl border border-slate-200 dark:border-white/[0.1] bg-white/95 dark:bg-[#0B1222]/95 shadow-2xl shadow-slate-900/10 dark:shadow-black/60 overflow-hidden">
                {/* Preview chrome header */}
                <div className="px-4 py-3 border-b border-slate-200/80 dark:border-white/[0.07] flex items-center justify-between gap-3 bg-slate-50/90 dark:bg-[#080E1B]">
                  <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 min-w-0">
                    <span className="font-semibold text-slate-900 dark:text-white truncate">
                      CreatorPulse Overview
                    </span>
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                    <span className="truncate">Last 14 days</span>
                  </div>
                  <span className="font-mono text-[10px] font-medium tracking-wide text-amber-800 dark:text-amber-300 whitespace-nowrap shrink-0">
                    DEMO DATA
                  </span>
                </div>

                <div className="p-5 space-y-5">
                  {/* Compact platform indicators & sample totals */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                    <div className="space-y-1">
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                        <Youtube className="w-3 h-3 text-sky-500" aria-hidden="true" />
                        YT views
                      </p>
                      <p className="font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-white">
                        {heroTotals.youtubeViews.toLocaleString()}
                      </p>
                    </div>
                    <div className="space-y-1">
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                        <Instagram className="w-3 h-3 text-violet-500" aria-hidden="true" />
                        IG reach
                      </p>
                      <p className="font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-white">
                        {heroTotals.igReach.toLocaleString()}
                      </p>
                    </div>
                    <div className="space-y-1">
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Watch hrs
                      </p>
                      <p className="font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-white">
                        {heroTotals.watchHours.toLocaleString()}
                      </p>
                    </div>
                    <div className="space-y-1">
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Net audience
                      </p>
                      <p className="font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-white">
                        +{heroTotals.netAudience.toLocaleString()}
                      </p>
                    </div>
                  </div>

                  {/* Subtle animated chart visualization */}
                  <div className="pt-2 border-t border-slate-100 dark:border-white/[0.06]">
                    <ChannelPerformanceChart
                      data={heroSlice}
                      mode="combined"
                      height={220}
                      compact
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    <div className="flex items-center gap-4">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-2.5 h-0.5 bg-sky-400 inline-block rounded-full" aria-hidden="true" />
                        YouTube views
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-2.5 h-0.5 bg-violet-400 inline-block rounded-full" aria-hidden="true" />
                        Instagram reach
                      </span>
                    </div>
                    <Link
                      to="/app"
                      className="inline-flex items-center gap-1 font-medium text-blue-700 dark:text-cyan-400 hover:underline whitespace-nowrap"
                    >
                      Open live shell
                      <ArrowUpRight className="w-3 h-3" aria-hidden="true" />
                    </Link>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* PRODUCT PREVIEW SHOWCASE */}
      <section className="border-b border-slate-200/80 dark:border-white/[0.06] bg-slate-50 dark:bg-[#070B16]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-20 lg:py-24 space-y-10">
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
            <div className="space-y-3 max-w-2xl">
              <p className="text-xs font-semibold tracking-wide text-blue-600 dark:text-cyan-400">
                Product Preview · DEMO DATA
              </p>
              <h2 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white">
                One timeline for daily channel and content performance
              </h2>
              <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400">
                Switch between YouTube, Instagram, combined reach, and net audience growth. All sample values shown here are clearly labeled demo data.
              </p>
            </div>

            <div
              role="tablist"
              aria-label="Preview chart mode"
              className="inline-flex flex-wrap items-center p-1 rounded-lg bg-white dark:bg-[#0B1120] border border-slate-200 dark:border-white/[0.09] self-start"
            >
              {PREVIEW_TABS.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={previewMode === tab.id}
                  onClick={() => setPreviewMode(tab.id)}
                  className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    previewMode === tab.id
                      ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-white/[0.09] bg-white dark:bg-[#0B1120] shadow-xl shadow-slate-900/5 dark:shadow-black/40 overflow-hidden">
            {/* 6 Core Metric Strip */}
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 divide-y md:divide-y-0 md:divide-x divide-slate-100 dark:divide-white/[0.06] border-b border-slate-200 dark:border-white/[0.07]">
              {[
                { label: 'Views (30d)', value: totals.youtubeViews.toLocaleString(), note: 'YouTube demo' },
                { label: 'Likes', value: totals.videoLikes.toLocaleString(), note: 'Top 6 videos' },
                { label: 'Comments', value: totals.videoComments.toLocaleString(), note: 'Top 6 videos' },
                { label: 'Watch time', value: `${totals.watchHours.toLocaleString()} h`, note: 'YouTube demo' },
                { label: 'Subscribers', value: `+${totals.ytSubsNet.toLocaleString()}`, note: 'Net 30d demo' },
                { label: 'Followers', value: `+${totals.igFollowersNet.toLocaleString()}`, note: 'IG net demo' },
              ].map((stat) => (
                <div key={stat.label} className="p-5 space-y-1">
                  <p className="text-xs text-slate-500 dark:text-slate-400">{stat.label}</p>
                  <p className="font-mono text-xl font-semibold tabular-nums text-slate-900 dark:text-white">
                    {stat.value}
                  </p>
                  <p className="text-[11px] text-slate-400 dark:text-slate-500">{stat.note}</p>
                </div>
              ))}
            </div>

            {/* Interactive Chart */}
            <div className="p-5 sm:p-7 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                <span className="font-medium text-slate-800 dark:text-slate-200">
                  Daily performance trend · 30-day sample archive
                </span>
                <span className="font-mono text-[11px] text-amber-800 dark:text-amber-300">
                  DEMO DATA
                </span>
              </div>

              <ChannelPerformanceChart data={DEMO_DAILY_SERIES_30D} mode={previewMode} height={310} />
            </div>

            {/* Individual Video Performance Preview Table */}
            <div className="border-t border-slate-200 dark:border-white/[0.07]">
              <div className="px-5 sm:px-7 py-3.5 bg-slate-50/70 dark:bg-[#080E1B] flex flex-wrap items-center justify-between gap-3">
                <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                  Individual video performance (DEMO DATA)
                </h3>
                <Link
                  to="/app/videos"
                  className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 dark:text-cyan-400 hover:underline whitespace-nowrap"
                >
                  Open full video table
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </Link>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="border-b border-slate-200 dark:border-white/[0.07] text-xs text-slate-500 dark:text-slate-400">
                    <tr>
                      <th className="px-5 sm:px-7 py-3 font-medium">Title</th>
                      <th className="px-4 py-3 font-medium whitespace-nowrap">Format</th>
                      <th className="px-4 py-3 font-medium text-right whitespace-nowrap">Views</th>
                      <th className="px-4 py-3 font-medium text-right whitespace-nowrap">Likes</th>
                      <th className="px-4 py-3 font-medium text-right whitespace-nowrap hidden sm:table-cell">Comments</th>
                      <th className="px-5 sm:px-7 py-3 font-medium text-right whitespace-nowrap hidden md:table-cell">Avg. view</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-white/[0.05]">
                    {previewVideos.map((v) => (
                      <tr
                        key={v.id}
                        className="hover:bg-slate-50/70 dark:hover:bg-white/[0.02] transition-colors"
                      >
                        <td className="px-5 sm:px-7 py-3.5 font-medium text-slate-900 dark:text-slate-100 max-w-xs truncate">
                          {v.title}
                        </td>
                        <td className="px-4 py-3.5 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                          {v.format} · {v.duration}
                        </td>
                        <td className="px-4 py-3.5 text-right font-mono text-xs tabular-nums text-slate-900 dark:text-slate-100">
                          {v.views.toLocaleString()}
                        </td>
                        <td className="px-4 py-3.5 text-right font-mono text-xs tabular-nums text-slate-600 dark:text-slate-300">
                          {v.likes.toLocaleString()}
                        </td>
                        <td className="px-4 py-3.5 text-right font-mono text-xs tabular-nums text-slate-600 dark:text-slate-300 hidden sm:table-cell">
                          {v.comments.toLocaleString()}
                        </td>
                        <td className="px-5 sm:px-7 py-3.5 text-right font-mono text-xs tabular-nums text-slate-600 dark:text-slate-300 hidden md:table-cell">
                          {v.avgViewPct}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* FEATURE BENTO SECTION (7 feature cards) */}
      <FeatureBentoSection />

      {/* HOW IT WORKS */}
      <section className="border-t border-slate-200/80 dark:border-white/[0.06] bg-slate-50 dark:bg-[#070B16]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-20 lg:py-24">
          <HowItWorksSection />
        </div>
      </section>

      {/* PRIVACY AND SECURITY */}
      <PrivacySecuritySection />

      {/* FAQ SECTION */}
      <section className="border-t border-slate-200/80 dark:border-white/[0.06] bg-slate-50 dark:bg-[#070B16]">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-20 space-y-10">
          <div className="space-y-2">
            <p className="text-xs font-semibold tracking-wide text-blue-600 dark:text-cyan-400">
              FAQ
            </p>
            <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
              Common questions about CreatorPulse
            </h2>
          </div>
          <FaqAccordion />
        </div>
      </section>

      {/* FINAL CTA */}
      <section className="relative overflow-hidden border-t border-slate-200/80 dark:border-white/[0.06] bg-white dark:bg-[#050811]">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-56 bg-gradient-to-t from-blue-600/10 via-indigo-600/5 to-transparent dark:from-blue-600/18 dark:via-indigo-600/6 dark:to-transparent"
        />
        <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-20 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-8">
          <div className="space-y-3 max-w-xl">
            <h2 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white">
              Know Your Growth. Every Single Day.
            </h2>
            <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400 leading-relaxed">
              Open the CreatorPulse dashboard immediately as a guest. Explore YouTube, Instagram, videos, Reels, growth trends, and daily reports with no mandatory registration.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <Link
              to="/app"
              className="inline-flex items-center gap-2 px-5 py-3 text-sm font-medium rounded-lg bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white shadow-lg shadow-blue-950/25 ring-1 ring-white/10 transition-all duration-150 whitespace-nowrap"
            >
              Explore Dashboard
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </Link>
            <Link
              to="/contact"
              className="px-5 py-3 text-sm font-medium rounded-lg border border-slate-300 dark:border-white/15 bg-white/70 dark:bg-white/[0.03] text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-white/[0.07] transition-colors whitespace-nowrap"
            >
              Contact team
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
