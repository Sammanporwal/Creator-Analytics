import { Link } from 'react-router-dom';
import { ArrowRight, BarChart3, LineChart, Link2, RefreshCw } from 'lucide-react';

interface HowItWorksStep {
  stepNumber: string;
  label: string;
  title: string;
  description: string;
  icon: typeof Link2;
}

const HOW_IT_WORKS_STEPS: HowItWorksStep[] = [
  {
    stepNumber: '01',
    label: 'Step 1',
    title: 'Connect Your Accounts',
    description: 'Connect your YouTube and Instagram accounts securely.',
    icon: Link2,
  },
  {
    stepNumber: '02',
    label: 'Step 2',
    title: 'Collect Your Analytics',
    description:
      'CreatorPulse retrieves available channel and individual content analytics through official APIs.',
    icon: RefreshCw,
  },
  {
    stepNumber: '03',
    label: 'Step 3',
    title: 'Track Daily Performance',
    description:
      'View daily views, likes, comments, watch time, subscribers, followers, and content performance.',
    icon: BarChart3,
  },
  {
    stepNumber: '04',
    label: 'Step 4',
    title: 'Analyze Historical Growth',
    description:
      'Compare historical performance and understand channel growth over time.',
    icon: LineChart,
  },
];

export function HowItWorksSection() {
  return (
    <div id="how-it-works" className="space-y-12 scroll-mt-20">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
        <div className="space-y-2 max-w-2xl">
          <p className="text-xs font-medium text-blue-700 dark:text-blue-400">
            How It Works
          </p>
          <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            From connected channels to durable daily insight
          </h2>
          <p className="text-sm sm:text-[15px] leading-relaxed text-slate-600 dark:text-slate-400">
            CreatorPulse turns daily YouTube and Instagram activity into a structured historical archive so you can evaluate every upload with clarity.
          </p>
        </div>

        <Link
          to="/app"
          className="inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-medium rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 text-white transition-colors whitespace-nowrap shrink-0 self-start lg:self-auto"
        >
          Explore Dashboard
          <ArrowRight className="w-4 h-4" aria-hidden="true" />
        </Link>
      </div>

      <ol className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
        {HOW_IT_WORKS_STEPS.map((step) => {
          const Icon = step.icon;
          return (
            <li
              key={step.stepNumber}
              className="flex flex-col h-full rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] p-6 transition-colors hover:border-slate-300 dark:hover:border-slate-700"
            >
              <div className="flex items-center justify-between gap-4 pb-5 border-b border-slate-100 dark:border-slate-800/80">
                <div className="w-10 h-10 rounded-lg bg-blue-50 dark:bg-blue-950/60 border border-blue-100 dark:border-blue-900/60 flex items-center justify-center text-blue-700 dark:text-blue-400 shrink-0">
                  <Icon className="w-5 h-5" aria-hidden="true" />
                </div>
                <span className="font-mono text-xs font-medium text-slate-500 dark:text-slate-400 tabular-nums">
                  {step.stepNumber}
                </span>
              </div>

              <div className="pt-5 flex flex-col flex-1 space-y-2">
                <p className="text-xs font-medium text-blue-700 dark:text-blue-400">
                  {step.label}
                </p>
                <h3 className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white">
                  {step.title}
                </h3>
                <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-400">
                  {step.description}
                </p>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
