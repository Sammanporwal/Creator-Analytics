import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';

const FEATURE_MODULES = [
  {
    index: '01',
    title: 'Daily metric snapshots',
    summary:
      'Capture subscriber totals, daily deltas, views, watch hours, reach, and engagement once per day keyed to your channel timezone.',
    details: [
      'Idempotent Mongoose compound indexes prevent duplicate daily entries.',
      'Stores both cumulative totals and daily change calculations.',
      'Preserves multi-year archives beyond native platform windows.',
    ],
  },
  {
    index: '02',
    title: 'YouTube long-form & Shorts tracking',
    summary:
      'View individual video performance separated by format so Shorts loops never skew long-form retention benchmarks.',
    details: [
      'Duration, click-through rate, average percentage viewed, likes, and comments.',
      'Filter and sort recent uploads directly inside the workspace table.',
      'Ready to pair with YouTube Data API v3 and YouTube Analytics API.',
    ],
  },
  {
    index: '03',
    title: 'Instagram Reels & reach archives',
    summary:
      'Analyze vertical posts using reach, plays, saves, shares, and completion rates instead of raw view counts alone.',
    details: [
      'Compare save-to-reach ratios across content themes and durations.',
      'Track account-level daily reach alongside follower growth.',
      'Structured for Meta Instagram Graph API syncing.',
    ],
  },
  {
    index: '04',
    title: 'Reports & structured exports',
    summary:
      'Prepare repeatable weekly and monthly summaries for brand partners, editors, or internal studio reviews.',
    details: [
      'Dedicated report queue architecture for CSV and PDF export generation.',
      'Clear separation between public marketing pages and private reports.',
      'Consistent tabular numerals for fast scanning across spreadsheets.',
    ],
  },
  {
    index: '05',
    title: 'Background job readiness (Redis & BullMQ)',
    summary:
      'Keep page loads instant by pushing scheduled channel syncs and backfills into dedicated worker queues.',
    details: [
      'Typed queue names for channel sync, video sync, Reels sync, and rollups.',
      'Rate-limit isolation per social platform when OAuth credentials are added.',
      'Safe inactive mode until REDIS_URL is provided.',
    ],
  },
  {
    index: '06',
    title: 'SEO & privacy separation',
    summary:
      'Public marketing routes ship with unique server-injected metadata while private workspace routes remain unindexed.',
    details: [
      'Dynamic canonical URLs, OpenGraph cards, Twitter cards, and JSON-LD.',
      'Automated /sitemap.xml and /robots.txt generation.',
      'X-Robots-Tag: noindex, nofollow enforced on /app, /login, and /register.',
    ],
  },
];

export function FeaturesPage() {
  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 lg:py-20 space-y-16">
      <div className="max-w-3xl space-y-4">
        <p className="text-xs font-medium text-blue-700 dark:text-blue-400">Platform features</p>
        <h1 className="font-display text-3xl sm:text-5xl font-bold tracking-tight text-slate-900 dark:text-white leading-[1.1]">
          Designed for durable cross-platform measurement
        </h1>
        <p className="text-base sm:text-lg text-slate-600 dark:text-slate-400 leading-relaxed">
          CreatorPulse starts with clean data models, transparent UI surfaces, and reliable SEO separation so future API integrations drop into a proven structure.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-x-8 gap-y-12 border-t border-slate-200 dark:border-slate-800 pt-12">
        {FEATURE_MODULES.map((item) => (
          <article key={item.index} className="space-y-4">
            <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {item.index}.
            </span>
            <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
              {item.title}
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              {item.summary}
            </p>
            <ul className="space-y-2 pt-2 text-sm text-slate-700 dark:text-slate-300 border-t border-slate-100 dark:border-slate-800/80">
              {item.details.map((line) => (
                <li key={line} className="leading-relaxed">
                  {line}
                </li>
              ))}
            </ul>
          </article>
        ))}
      </div>

      <div className="p-8 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6">
        <div className="space-y-1">
          <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
            Explore the interactive workspace layout
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Browse all dashboard sections with clearly labeled demo preview data.
          </p>
        </div>
        <Link
          to="/app"
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 text-sm font-medium text-white transition-colors whitespace-nowrap shrink-0"
        >
          Open preview
          <ArrowRight className="w-4 h-4" aria-hidden="true" />
        </Link>
      </div>
    </div>
  );
}
