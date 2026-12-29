export function KpiGridSkeleton({ count = 4 }: { count?: number }) {
  return (
    <div
      className={`grid grid-cols-1 sm:grid-cols-2 ${count >= 4 ? 'lg:grid-cols-4' : 'lg:grid-cols-3'} gap-4`}
      aria-hidden="true"
    >
      {Array.from({ length: count }).map((_, idx) => (
        <div
          key={idx}
          className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] space-y-3"
        >
          <div className="h-3 w-24 rounded skeleton-shimmer" />
          <div className="h-7 w-32 rounded skeleton-shimmer" />
          <div className="h-2.5 w-40 rounded skeleton-shimmer" />
        </div>
      ))}
    </div>
  );
}

export function ChartCardSkeleton({ heightClass = 'h-64' }: { heightClass?: string }) {
  return (
    <div
      className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] space-y-4"
      aria-hidden="true"
    >
      <div className="space-y-1.5">
        <div className="h-4 w-44 rounded skeleton-shimmer" />
        <div className="h-3 w-64 rounded skeleton-shimmer" />
      </div>
      <div className={`${heightClass} w-full rounded-lg skeleton-shimmer`} />
    </div>
  );
}

const GRID_COLS_MAP: Record<number, string> = {
  3: 'grid-cols-3',
  4: 'grid-cols-4',
  5: 'grid-cols-5',
  6: 'grid-cols-6',
  7: 'grid-cols-7',
  8: 'grid-cols-8',
};

export function TableCardSkeleton({ rows = 5, columns = 5 }: { rows?: number; columns?: number }) {
  const colsClass = GRID_COLS_MAP[columns] ?? 'grid-cols-5';
  return (
    <div
      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] overflow-hidden"
      aria-hidden="true"
    >
      <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="h-4 w-48 rounded skeleton-shimmer" />
          <div className="h-3 w-72 rounded skeleton-shimmer" />
        </div>
        <div className="h-7 w-24 rounded-lg skeleton-shimmer shrink-0" />
      </div>
      <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
        {Array.from({ length: rows }).map((_, rIdx) => (
          <div key={rIdx} className={`px-5 py-3.5 grid gap-4 items-center ${colsClass}`}>
            {Array.from({ length: columns }).map((__, cIdx) => (
              <div
                key={cIdx}
                className={`h-3.5 rounded skeleton-shimmer ${cIdx === 0 ? 'w-3/4' : 'w-1/2 ml-auto'}`}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
