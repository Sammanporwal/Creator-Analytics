import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { ChannelPerformanceChart, type ChartMode } from '../../components/charts/ChannelPerformanceChart';
import { FaqAccordion } from '../../components/marketing/FaqAccordion';
import { PricingSection } from '../../components/marketing/PricingSection';
import { DemoPreviewNotice } from '../../components/ui/DemoPreviewNotice';
import { SafeImage } from '../../components/ui/SafeImage';
import { DEMO_DAILY_SERIES_30D } from '../../data/demoPreview';

const HERO_IMAGE = '/src/assets/images/hero_creator_studio_1798478684234.jpg';
const YOUTUBE_IMAGE = '/src/assets/images/youtube_production_desk_1798478684884.jpg';
const INSTAGRAM_IMAGE = '/src/assets/images/instagram_reels_shoot_1798478684788.jpg';

const WORKSPACE_PILLARS = [
  {
    index: '01',
    title: 'Daily historical snapshots',
    description:
      'Store subscriber counts, channel views, watch hours, and Instagram reach every day in MongoDB so you keep permanent history beyond native platform retention windows.',
  },
  {
    index: '02',
    title: 'Video and Reel level archives',
    description:
      'Inspect long-form YouTube videos, Shorts, and Instagram Reels in dedicated tables separated by format so short loops never distort long-form averages.',
  },
  {
    index: '03',
    title: 'Queue-backed sync architecture',
    description:
      'Built to run platform syncs asynchronously via Redis and BullMQ workers with idempotent daily indexes, keeping dashboard reads fast and reliable.',
  },
];

export function HomePage() {
  const [previewMode, setPreviewMode] = useState<ChartMode>('combined');

  return (
    <div className="bg-white dark:bg-[#0B1120]">
      {/* Hero Section */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-14 pb-20 lg:pt-20 lg:pb-24">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-center space-y-6">
            <p className="text-sm font-medium text-blue-700 dark:text-blue-400">
              Daily YouTube and Instagram Analytics Platform
            </p>
            <h1 className="font-display text-[clamp(2.25rem,4.1vw,3.5rem)] leading-[1.08] font-bold tracking-tight text-slate-900 dark:text-white">
              Historical analytics built for creators who track every upload
            </h1>
            <p className="text-base sm:text-lg leading-relaxed text-slate-600 dark:text-slate-400 max-w-xl">
              CreatorPulse organizes daily YouTube channel metrics, Instagram account reach, individual videos, and Reels into one durable workspace. Know Your Growth. Every Single Day.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-2">
              <Link
                to="/app"
                className="inline-flex items-center gap-2 px-5 py-3 text-sm font-medium rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 text-white transition-colors whitespace-nowrap"
              >
                Preview dashboard
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </Link>
              <Link
                to="/features"
                className="inline-flex items-center px-5 py-3 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors whitespace-nowrap"
              >
                Explore features
              </Link>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 pt-1">
              Initial platform foundation · Live OAuth connections coming in a later phase
            </p>
          </div>

          <div className="lg:col-span-6">
            <div className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 h-full min-h-[280px] aspect-[16/10] lg:aspect-auto">
              <SafeImage
                src={HERO_IMAGE}
                alt="Modern creator studio workstation with camera rig, microphone, and trend line display"
                priority
                aspectClassName="aspect-[16/10]"
              />
            </div>
          </div>
        </div>
      </section>

      {/* Product Feature Preview */}
      <section className="border-t border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#080D1A]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-20 space-y-8">
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
            <div className="space-y-2 max-w-2xl">
              <p className="text-xs font-medium text-blue-700 dark:text-blue-400">
                Product preview
              </p>
              <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
                Compare daily YouTube views and Instagram reach on one timeline
              </h2>
              <p className="text-sm sm:text-[15px] text-slate-600 dark:text-slate-400">
                Switch chart views below to inspect the planned workspace layout. Figures shown are sample demo preview data.
              </p>
            </div>

            <div
              role="tablist"
              aria-label="Preview chart mode"
              className="inline-flex items-center p-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 self-start"
            >
              {(
                [
                  { id: 'combined', label: 'Combined' },
                  { id: 'youtube', label: 'YouTube' },
                  { id: 'instagram', label: 'Instagram' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={previewMode === tab.id}
                  onClick={() => setPreviewMode(tab.id)}
                  className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    previewMode === tab.id
                      ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] p-5 sm:p-7 space-y-6">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-6 pb-6 border-b border-slate-200 dark:border-slate-800">
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  YouTube views (30d demo)
                </p>
                <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-white">
                  651,420
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Watch hours (30d demo)
                </p>
                <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-white">
                  44,296
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Instagram reach (30d demo)
                </p>
                <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-white">
                  871,840
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Engagements (30d demo)
                </p>
                <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-white">
                  48,823
                </p>
              </div>
            </div>

            <ChannelPerformanceChart data={DEMO_DAILY_SERIES_30D} mode={previewMode} height={310} />

            <div className="flex flex-wrap items-center justify-between gap-4 text-xs text-slate-500 dark:text-slate-400">
              <div className="flex items-center gap-5">
                <span className="inline-flex items-center gap-2">
                  <span className="w-2.5 h-0.5 bg-red-600 inline-block" aria-hidden="true" />
                  YouTube daily views (sample)
                </span>
                <span className="inline-flex items-center gap-2">
                  <span className="w-2.5 h-0.5 bg-fuchsia-700 inline-block" aria-hidden="true" />
                  Instagram daily reach (sample)
                </span>
              </div>
              <Link
                to="/app"
                className="font-medium text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap"
              >
                Open interactive workspace preview
              </Link>
            </div>
          </div>

          <DemoPreviewNotice />
        </div>
      </section>

      {/* Core Capabilities */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-20">
        <div className="max-w-2xl space-y-2 mb-12">
          <p className="text-xs font-medium text-blue-700 dark:text-blue-400">Foundation design</p>
          <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            Structured around long-term creator reporting
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-8 border-t border-slate-200 dark:border-slate-800 pt-10">
          {WORKSPACE_PILLARS.map((pillar) => (
            <div key={pillar.index} className="space-y-3">
              <span className="font-mono text-xs font-medium text-slate-500 dark:text-slate-400 tabular-nums">
                {pillar.index}.
              </span>
              <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                {pillar.title}
              </h3>
              <p className="text-sm sm:text-[15px] leading-relaxed text-slate-600 dark:text-slate-400">
                {pillar.description}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* YouTube Feature Section */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 lg:py-20">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-14 items-stretch">
          <div className="lg:col-span-6">
            <div className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 aspect-[4/3] lg:h-full">
              <SafeImage
                src={YOUTUBE_IMAGE}
                alt="YouTube video creator desk with mirrorless camera, studio microphone, and editing monitor"
                aspectClassName="aspect-[4/3]"
              />
            </div>
          </div>

          <div className="lg:col-span-6 flex flex-col justify-center space-y-5">
            <p className="text-xs font-medium text-red-700 dark:text-red-400">YouTube Analytics</p>
            <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
              Separate long-form retention from Shorts velocity
            </h2>
            <p className="text-sm sm:text-base leading-relaxed text-slate-600 dark:text-slate-400">
              Archive every YouTube video alongside its format, duration, views, average percentage viewed, click-through rate, and comment activity. Spot which packaging styles drive sustained watch hours instead of single-day spikes.
            </p>
            <dl className="grid grid-cols-2 gap-6 pt-3 border-t border-slate-200 dark:border-slate-800 text-sm">
              <div>
                <dt className="font-semibold text-slate-900 dark:text-white">Daily channel logs</dt>
                <dd className="mt-1 text-slate-600 dark:text-slate-400">
                  Net subscribers, total views, and watch hours by date.
                </dd>
              </div>
              <div>
                <dt className="font-semibold text-slate-900 dark:text-white">Per-video cohorts</dt>
                <dd className="mt-1 text-slate-600 dark:text-slate-400">
                  Cleanly filter Long-form videos and Shorts tables.
                </dd>
              </div>
            </dl>
            <div className="pt-2">
              <Link
                to="/youtube-analytics"
                className="inline-flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white hover:text-blue-700 dark:hover:text-blue-400 transition-colors"
              >
                Explore YouTube analytics
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* Instagram Feature Section */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 lg:py-20">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-14 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-center space-y-5 order-2 lg:order-1">
            <p className="text-xs font-medium text-fuchsia-700 dark:text-fuchsia-400">
              Instagram Analytics
            </p>
            <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
              Track Reels saves, shares, and completion rate clearly
            </h2>
            <p className="text-sm sm:text-base leading-relaxed text-slate-600 dark:text-slate-400">
              Plays alone rarely tell you what builds loyal followers. CreatorPulse structures Instagram account reach alongside individual Reels saves, shares, duration, and completion percentage so every short-form post is easy to evaluate.
            </p>
            <dl className="grid grid-cols-2 gap-6 pt-3 border-t border-slate-200 dark:border-slate-800 text-sm">
              <div>
                <dt className="font-semibold text-slate-900 dark:text-white">Account reach archive</dt>
                <dd className="mt-1 text-slate-600 dark:text-slate-400">
                  Daily follower deltas and engagement totals.
                </dd>
              </div>
              <div>
                <dt className="font-semibold text-slate-900 dark:text-white">Reels performance</dt>
                <dd className="mt-1 text-slate-600 dark:text-slate-400">
                  Compare saves, shares, and completion by length.
                </dd>
              </div>
            </dl>
            <div className="pt-2">
              <Link
                to="/instagram-analytics"
                className="inline-flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white hover:text-blue-700 dark:hover:text-blue-400 transition-colors"
              >
                Explore Instagram analytics
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </Link>
            </div>
          </div>

          <div className="lg:col-span-6 order-1 lg:order-2">
            <div className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 aspect-[4/3] lg:h-full">
              <SafeImage
                src={INSTAGRAM_IMAGE}
                alt="Vertical short-form video shoot setup with smartphone gimbal and diffused softbox light"
                aspectClassName="aspect-[4/3]"
              />
            </div>
          </div>
        </div>
      </section>

      {/* Pricing Preview */}
      <section className="border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#080D1A]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-20">
          <PricingSection compact />
        </div>
      </section>

      {/* FAQ Section */}
      <section className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-20 space-y-10">
        <div className="space-y-2">
          <p className="text-xs font-medium text-blue-700 dark:text-blue-400">FAQ</p>
          <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            Questions about this foundation
          </h2>
        </div>
        <FaqAccordion />
      </section>

      {/* Final CTA */}
      <section className="border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#080D1A]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
          <div className="space-y-2 max-w-xl">
            <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
              Inspect the dashboard shell right away
            </h2>
            <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400">
              Navigate YouTube, Instagram, Videos, Reels, Reports, and Settings in both light and dark themes using sample demo preview data.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <Link
              to="/app"
              className="px-5 py-3 text-sm font-medium rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 text-white transition-colors whitespace-nowrap"
            >
              Open dashboard preview
            </Link>
            <Link
              to="/contact"
              className="px-5 py-3 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
            >
              Contact team
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
