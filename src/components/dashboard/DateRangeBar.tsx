import { DEMO_DATE_BOUNDS, type DatePreset } from '../../data/demoAnalytics';

interface DateRangeBarProps {
  preset: DatePreset;
  onPresetChange: (next: DatePreset) => void;
  presets?: DatePreset[];
  customStart?: string;
  customEnd?: string;
  onCustomChange?: (start: string, end: string) => void;
}

const PRESET_LABELS: Record<DatePreset, string> = {
  today: 'Today',
  yesterday: 'Yesterday',
  '7d': '7d',
  '30d': '30d',
  '90d': '90d',
  '365d': '365d',
  custom: 'Custom',
};

export function DateRangeBar({
  preset,
  onPresetChange,
  presets = ['7d', '30d', '90d', '365d'],
  customStart = DEMO_DATE_BOUNDS.min,
  customEnd = DEMO_DATE_BOUNDS.max,
  onCustomChange,
}: DateRangeBarProps) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div
        role="group"
        aria-label="Date range filter"
        className="inline-flex flex-wrap items-center gap-0.5 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/80"
      >
        {presets.map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => onPresetChange(p)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              preset === p
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            {PRESET_LABELS[p]}
          </button>
        ))}
      </div>

      {preset === 'custom' && onCustomChange && (
        <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
          <input
            type="date"
            aria-label="Start date"
            min={DEMO_DATE_BOUNDS.min}
            max={DEMO_DATE_BOUNDS.max}
            value={customStart}
            onChange={(e) => onCustomChange(e.target.value, customEnd)}
            className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1120] text-slate-900 dark:text-white font-mono"
          />
          <span aria-hidden="true">to</span>
          <input
            type="date"
            aria-label="End date"
            min={DEMO_DATE_BOUNDS.min}
            max={DEMO_DATE_BOUNDS.max}
            value={customEnd}
            onChange={(e) => onCustomChange(customStart, e.target.value)}
            className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1120] text-slate-900 dark:text-white font-mono"
          />
        </div>
      )}
    </div>
  );
}
