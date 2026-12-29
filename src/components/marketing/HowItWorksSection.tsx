import { Link } from 'react-router-dom';
import { ArrowRight, BarChart3, LineChart, Link2, Lock, Search } from 'lucide-react';

interface HowItWorksStep {
  stepNumber: string;
  label: string;
  title: string;
  description: string;
  icon: typeof Search;
  accent: string;
}

const HOW_IT_WORKS_STEPS: HowItWorksStep[] = [
  {
    stepNumber: '01',
    label: 'Step 1',
    title: 'Enter channel details',
    description:
      'Add a public YouTube channel URL, @handle, or Instagram username as a guest. No mandatory account or password.',
    icon: Search,
    accent: 'text-sky-600 dark:text-cyan-400 bg-sky-50 dark:bg-cyan-500/10 border-sky-200/80 dark:border-cyan-500/20',
  },
  {
    stepNumber: '02',
    label: 'Step 2',
    title: 'Retrieve available analytics',
    description:
      'CreatorPulse collects available public channel and content data through official platform APIs as integrations are enabled.',
    icon: Link2,
    accent: 'text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-500/10 border-blue-200/80 dark:border-blue-500/20',
  },
  {
    stepNumber: '03',
    label: 'Step 3',
    title: 'Track daily performance',
    description:
      'Review daily views, likes, comments, watch time, subscribers, followers, and individual video or Reel trends.',
    icon: BarChart3,
    accent: 'text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-500/10 border-indigo-200/80 dark:border-indigo-500/20',
  },
  {
    stepNumber: '04',
    label: 'Step 4',
    title: 'Understand historical growth',
    description:
      'Compare daily snapshots over time to recognize steady audience compounding and stronger content formats.',
    icon: LineChart,
    accent: 'text-violet-600 dark:text-violet-400 bg-violet-50 dark:bg-violet-500/10 border-violet-200/80 dark:border-violet-500/20',
  },
];

export function HowItWorksSection() {
  return (
    <div id="how-it-works" className="space-y-12 scroll-mt-24">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
        <div className="space-y-3 max-w-2xl">
          <p className="text-xs font-semibold tracking-wide text-blue-600 dark:text-cyan-400">
            How It Works
          </p>
          <h2 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white">
            Start tracking in minutes without creating an account
          </h2>
          <p className="text-sm sm:text-base leading-relaxed text-slate-600 dark:text-slate-400">
            Four straightforward steps turn daily YouTube and Instagram activity into a clean historical record.
          </p>
        </div>

        <Link
          to="/app"
          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-medium rounded-lg bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white shadow-sm shadow-blue-950/30 ring-1 ring-white/10 transition-all duration-150 whitespace-nowrap shrink-0 self-start lg:self-auto"
        >
          Explore Dashboard
          <ArrowRight className="w-4 h-4" aria-hidden="true" />
        </Link>
      </div>

      <ol className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
        {HOW_IT_WORKS_STEPS.map((step) => {
          const Icon = step.icon;
          return (
            <li
              key={step.stepNumber}
              className="group flex flex-col h-full rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#0B1120] p-6 transition-all duration-200 hover:-translate-y-0.5 hover:border-blue-300 dark:hover:border-blue-500/40"
            >
              <div className="flex items-center justify-between gap-4 pb-5 border-b border-slate-100 dark:border-white/[0.06]">
                <div className={`w-10 h-10 rounded-lg border flex items-center justify-center shrink-0 ${step.accent}`}>
                  <Icon className="w-5 h-5" aria-hidden="true" />
                </div>
                <span className="font-mono text-xs font-medium text-slate-400 dark:text-slate-500 tabular-nums">
                  {step.stepNumber}
                </span>
              </div>

              <div className="pt-5 flex flex-col flex-1 space-y-2">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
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

      <div className="rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#090F1E] p-6 sm:p-7 flex flex-col md:flex-row md:items-center justify-between gap-6">
        <div className="flex items-start gap-4 max-w-3xl">
          <div className="w-10 h-10 rounded-lg border border-blue-200 dark:border-blue-500/25 bg-blue-50 dark:bg-blue-500/10 flex items-center justify-center text-blue-600 dark:text-blue-400 shrink-0 mt-0.5">
            <Lock className="w-5 h-5" aria-hidden="true" />
          </div>
          <div className="space-y-1.5">
            <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
              Optional OAuth for private analytics
            </h3>
            <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-400">
              Public Analytics work without connecting any personal account. Only when you want private metrics—such as YouTube watch time, subscriber gains and losses, or eligible Instagram professional account insights—can you optionally authorize read-only access through official Google or Meta OAuth pages. Disconnect anytime.
            </p>
          </div>
        </div>
        <Link
          to="/app/settings"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-blue-700 dark:text-cyan-400 hover:text-blue-800 dark:hover:text-cyan-300 transition-colors whitespace-nowrap shrink-0 self-start md:self-auto"
        >
          Review OAuth options
          <ArrowRight className="w-4 h-4" aria-hidden="true" />
        </Link>
      </div>
    </div>
  );
}
