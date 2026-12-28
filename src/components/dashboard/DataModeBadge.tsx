import { Eye, Lock, FlaskConical } from 'lucide-react';
import type { DashboardDataMode } from '../../context/TrackingContext';

interface DataModeBadgeProps {
  mode: DashboardDataMode;
  compact?: boolean;
}

const MODE_CONFIG: Record<
  DashboardDataMode,
  {
    label: string;
    detail: string;
    className: string;
    icon: typeof Eye;
  }
> = {
  public: {
    label: 'Public Analytics',
    detail: 'No login or OAuth required',
    className:
      'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900/60',
    icon: Eye,
  },
  connected: {
    label: 'Connected Analytics',
    detail: 'Requires optional OAuth authorization',
    className:
      'bg-blue-50 text-blue-800 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-900/60',
    icon: Lock,
  },
  demo: {
    label: 'Demo Data',
    detail: 'Sample preview records only',
    className:
      'bg-amber-50 text-amber-900 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900/60',
    icon: FlaskConical,
  },
};

export function DataModeBadge({ mode, compact = false }: DataModeBadgeProps) {
  const cfg = MODE_CONFIG[mode];
  const Icon = cfg.icon;
  return (
    <span
      title={cfg.detail}
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] font-medium whitespace-nowrap shrink-0 ${cfg.className}`}
    >
      <Icon className="w-3 h-3 shrink-0" aria-hidden="true" />
      <span>{cfg.label}</span>
      {!compact && <span className="hidden sm:inline font-normal opacity-80">· {cfg.detail}</span>}
    </span>
  );
}
