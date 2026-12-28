import { Link } from 'react-router-dom';
import { SafeImage } from '../../components/ui/SafeImage';

const TEAM_IMAGE = '/src/assets/images/editorial_analytics_team_1798478686392.jpg';

const PRINCIPLES = [
  {
    index: '01',
    title: 'Own your historical record',
    body: 'Social platforms optimize for recent notifications. Independent creators and studios need durable daily archives that remain comparable year over year.',
  },
  {
    index: '02',
    title: 'No inflated metrics or black-box scores',
    body: 'We report native, auditable measures—views, watch hours, reach, saves, shares, retention, and subscriber deltas—without inventing arbitrary composite scores.',
  },
  {
    index: '03',
    title: 'Security & credential discipline',
    body: 'Database URIs, queue connections, and future OAuth secrets stay strictly in server-side environment variables and never enter client bundles.',
  },
];

export function AboutPage() {
  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 lg:py-20 space-y-16">
      <div className="max-w-3xl space-y-4">
        <p className="text-xs font-medium text-blue-700 dark:text-blue-400">About</p>
        <h1 className="font-display text-3xl sm:text-5xl font-bold tracking-tight text-slate-900 dark:text-white leading-[1.1]">
          Building calm, dependable analytics for modern creators
        </h1>
        <p className="text-base sm:text-lg text-slate-600 dark:text-slate-400 leading-relaxed">
          CreatorPulse exists to replace scattered CSV exports and disappearing platform snapshots with one clear daily archive for YouTube and Instagram.
        </p>
      </div>

      <div className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 aspect-[16/9] max-h-[480px]">
        <SafeImage
          src={TEAM_IMAGE}
          alt="Strategists reviewing printed creator analytics charts at a sunlit studio conference table"
          aspectClassName="aspect-[16/9]"
        />
      </div>

      <section className="grid grid-cols-1 md:grid-cols-3 gap-8 border-t border-slate-200 dark:border-slate-800 pt-12">
        {PRINCIPLES.map((item) => (
          <div key={item.index} className="space-y-3">
            <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {item.index}.
            </span>
            <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
              {item.title}
            </h2>
            <p className="text-sm sm:text-[15px] text-slate-600 dark:text-slate-400 leading-relaxed">
              {item.body}
            </p>
          </div>
        ))}
      </section>

      <section className="p-8 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6">
        <div className="space-y-1 max-w-xl">
          <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
            Following the build?
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Reach out with channel requirements or studio workflows you want supported once OAuth integrations open.
          </p>
        </div>
        <Link
          to="/contact"
          className="px-5 py-2.5 rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 text-sm font-medium text-white transition-colors whitespace-nowrap shrink-0"
        >
          Get in touch
        </Link>
      </section>
    </div>
  );
}
