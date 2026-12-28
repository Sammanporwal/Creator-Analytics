import { Info } from 'lucide-react';

interface DemoPreviewNoticeProps {
  title?: string;
  description?: string;
  className?: string;
}

export function DemoPreviewNotice({
  title = 'Demo preview data',
  description = 'Charts and table rows shown below use sample figures to preview layout and controls. Live YouTube and Instagram OAuth integrations are not connected yet.',
  className = '',
}: DemoPreviewNoticeProps) {
  return (
    <div
      role="note"
      className={`flex items-start gap-3 px-4 py-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 text-sm text-slate-600 dark:text-slate-300 ${className}`}
    >
      <Info className="w-4 h-4 mt-0.5 shrink-0 text-blue-700 dark:text-blue-400" aria-hidden="true" />
      <p className="leading-relaxed">
        <span className="font-medium text-slate-900 dark:text-slate-100">{title}:</span>{' '}
        {description}
      </p>
    </div>
  );
}
