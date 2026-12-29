import { Link } from 'react-router-dom';
import {
  ArrowUpRight,
  CalendarClock,
  Clapperboard,
  FileDown,
  Film,
  GitCompareArrows,
  Instagram,
  Youtube,
} from 'lucide-react';

interface FeatureCardItem {
  title: string;
  description: string;
  to: string;
  linkLabel: string;
  icon: typeof Youtube;
  spanClass: string;
  accentClass: string;
  iconClass: string;
  highlights?: string[];
}

const FEATURE_CARDS: FeatureCardItem[] = [
  {
    title: 'Daily YouTube tracking',
    description:
      'Follow channel views, likes, comments, watch time, and net subscriber changes day by day in one consistent timeline.',
    to: '/youtube-analytics',
    linkLabel: 'YouTube overview',
    icon: Youtube,
    spanClass: 'lg:col-span-2',
    accentClass: 'dark:from-blue-600/12 dark:via-cyan-500/5 dark:to-transparent',
    iconClass: 'text-sky-600 dark:text-cyan-400 bg-sky-50 dark:bg-cyan-500/10 border-sky-200 dark:border-cyan-500/20',
    highlights: ['Daily channel snapshots', 'Watch hours & subscriber trends', 'Long-form vs Shorts separation'],
  },
  {
    title: 'Instagram account insights',
    description:
      'Organize follower growth, account reach, plays, and engagement alongside daily performance charts.',
    to: '/instagram-analytics',
    linkLabel: 'Instagram overview',
    icon: Instagram,
    spanClass: 'lg:col-span-1',
    accentClass: 'dark:from-violet-600/12 dark:via-transparent dark:to-transparent',
    iconClass: 'text-violet-600 dark:text-violet-400 bg-violet-50 dark:bg-violet-500/10 border-violet-200 dark:border-violet-500/20',
  },
  {
    title: 'Individual video tracking',
    description:
      'Search, sort, and drill into any YouTube video to inspect its full daily performance curve.',
    to: '/app/videos',
    linkLabel: 'Open Videos view',
    icon: Clapperboard,
    spanClass: 'lg:col-span-1',
    accentClass: 'dark:from-blue-600/10 dark:to-transparent',
    iconClass: 'text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-500/10 border-blue-200 dark:border-blue-500/20',
  },
  {
    title: 'Individual Reel tracking',
    description:
      'Compare Reel captions, plays, reach, saves, shares, and daily trajectory across your short-form archive.',
    to: '/app/reels',
    linkLabel: 'Open Reels view',
    icon: Film,
    spanClass: 'lg:col-span-1',
    accentClass: 'dark:from-fuchsia-600/10 dark:to-transparent',
    iconClass: 'text-fuchsia-700 dark:text-fuchsia-400 bg-fuchsia-50 dark:bg-fuchsia-500/10 border-fuchsia-200 dark:border-fuchsia-500/20',
  },
  {
    title: 'Historical daily snapshots',
    description:
      'Keep a structured log of channel and content snapshots collected from the moment tracking begins.',
    to: '/app/reports',
    linkLabel: 'Inspect snapshots',
    icon: CalendarClock,
    spanClass: 'lg:col-span-1',
    accentClass: 'dark:from-cyan-600/10 dark:to-transparent',
    iconClass: 'text-cyan-700 dark:text-cyan-400 bg-cyan-50 dark:bg-cyan-500/10 border-cyan-200 dark:border-cyan-500/20',
  },
  {
    title: 'Growth comparison',
    description:
      'Compare YouTube vs Instagram, video vs video, and Reel vs Reel across daily, weekly, and monthly windows.',
    to: '/app/compare',
    linkLabel: 'Compare content',
    icon: GitCompareArrows,
    spanClass: 'lg:col-span-2',
    accentClass: 'dark:from-indigo-600/12 dark:via-blue-600/5 dark:to-transparent',
    iconClass: 'text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-500/10 border-indigo-200 dark:border-indigo-500/20',
    highlights: ['Side-by-side platform totals', 'Video & Reel head-to-head', 'Daily / weekly / monthly rollups'],
  },
  {
    title: 'Exportable reports',
    description:
      'Filter presets from today through 365 days or custom dates and export clean CSV tables anytime.',
    to: '/app/reports',
    linkLabel: 'Open Daily Reports',
    icon: FileDown,
    spanClass: 'lg:col-span-1',
    accentClass: 'dark:from-sky-600/10 dark:to-transparent',
    iconClass: 'text-sky-700 dark:text-sky-400 bg-sky-50 dark:bg-sky-500/10 border-sky-200 dark:border-sky-500/20',
  },
];

export function FeatureBentoSection() {
  return (
    <section
      id="features"
      className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-20 lg:py-24 space-y-12"
    >
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
        <div className="space-y-3 max-w-2xl">
          <p className="text-xs font-semibold tracking-wide text-blue-600 dark:text-cyan-400">
            Platform Capabilities
          </p>
          <h2 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white">
            Every core metric organized into one clear workspace
          </h2>
          <p className="text-sm sm:text-base leading-relaxed text-slate-600 dark:text-slate-400">
            Built for daily clarity across both long-form YouTube channels and short-form Instagram Reels—without forcing clutter or unnecessary setup.
          </p>
        </div>

        <Link
          to="/features"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-blue-700 dark:text-cyan-400 hover:text-blue-800 dark:hover:text-cyan-300 transition-colors whitespace-nowrap shrink-0 self-start lg:self-auto"
        >
          View full feature list
          <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
        </Link>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {FEATURE_CARDS.map((card) => {
          const Icon = card.icon;
          return (
            <Link
              key={card.title}
              to={card.to}
              className={`group relative flex flex-col justify-between overflow-hidden rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#0B1120] p-6 sm:p-7 transition-all duration-200 hover:-translate-y-0.5 hover:border-blue-300 dark:hover:border-blue-500/40 bg-gradient-to-br from-transparent to-transparent ${card.accentClass} ${card.spanClass}`}
            >
              <div className="space-y-4">
                <div className={`w-10 h-10 rounded-lg border flex items-center justify-center ${card.iconClass}`}>
                  <Icon className="w-5 h-5" aria-hidden="true" />
                </div>
                <div className="space-y-2">
                  <h3 className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white group-hover:text-blue-700 dark:group-hover:text-cyan-300 transition-colors">
                    {card.title}
                  </h3>
                  <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-400 max-w-xl">
                    {card.description}
                  </p>
                </div>

                {card.highlights && (
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-2 text-xs text-slate-500 dark:text-slate-400">
                    {card.highlights.map((h, i) => (
                      <span key={h} className="inline-flex items-center gap-4">
                        {i > 0 && <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>}
                        <span>{h}</span>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div className="pt-6 mt-6 border-t border-slate-100 dark:border-white/[0.06] flex items-center justify-between text-xs font-medium text-slate-700 dark:text-slate-300 group-hover:text-blue-700 dark:group-hover:text-cyan-400 transition-colors">
                <span>{card.linkLabel}</span>
                <ArrowUpRight className="w-4 h-4 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" aria-hidden="true" />
              </div>
            </Link>
          );
        })}
      </div>
    </section>
  );
}
