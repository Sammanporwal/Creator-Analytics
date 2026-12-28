interface KpiCardProps {
  label: string;
  value: string;
  meta?: string;
}

export function KpiCard({ label, value, meta }: KpiCardProps) {
  return (
    <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] space-y-1.5">
      <p className="text-xs text-slate-500 dark:text-slate-400 truncate">{label}</p>
      <p className="font-mono text-2xl font-semibold tabular-nums tracking-tight text-slate-900 dark:text-white">
        {value}
      </p>
      {meta && (
        <p className="text-xs text-slate-500 dark:text-slate-400 truncate">{meta}</p>
      )}
    </div>
  );
}
