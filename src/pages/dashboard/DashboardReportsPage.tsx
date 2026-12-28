import { useMemo, useState } from 'react';
import { DataModeBadge } from '../../components/dashboard/DataModeBadge';
import { FileDown, Search } from 'lucide-react';
import { DateRangeBar } from '../../components/dashboard/DateRangeBar';
import { KpiCard } from '../../components/dashboard/KpiCard';
import { PaginationBar } from '../../components/dashboard/PaginationBar';
import { DemoPreviewNotice } from '../../components/ui/DemoPreviewNotice';
import {
  DEMO_DATE_BOUNDS,
  downloadCsv,
  filterSeriesByDateRange,
  summarizeSeries,
  type DatePreset,
} from '../../data/demoAnalytics';

type PlatformFilter = 'all' | 'youtube' | 'instagram';

export function DashboardReportsPage() {
  const [platform, setPlatform] = useState<PlatformFilter>('all');
  const [preset, setPreset] = useState<DatePreset>('30d');
  const [customStart, setCustomStart] = useState('2026-11-29');
  const [customEnd, setCustomEnd] = useState(DEMO_DATE_BOUNDS.max);
  const [dateSearch, setDateSearch] = useState('');
  const [sortOrder, setSortOrder] = useState<'desc' | 'asc'>('desc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [exportFeedback, setExportFeedback] = useState<string | null>(null);

  const filteredRows = useMemo(() => {
    const base = filterSeriesByDateRange(preset, customStart, customEnd);
    const q = dateSearch.trim().toLowerCase();
    const matched = q
      ? base.filter((row) => row.date.toLowerCase().includes(q) || row.label.toLowerCase().includes(q))
      : base;
    return [...matched].sort((a, b) =>
      sortOrder === 'desc' ? (a.date < b.date ? 1 : -1) : a.date > b.date ? 1 : -1
    );
  }, [preset, customStart, customEnd, dateSearch, sortOrder]);

  const safePage = Math.min(page, Math.max(1, Math.ceil(filteredRows.length / pageSize)));
  const pagedRows = useMemo(
    () => filteredRows.slice((safePage - 1) * pageSize, safePage * pageSize),
    [filteredRows, safePage, pageSize]
  );

  const summary = useMemo(() => summarizeSeries(filteredRows), [filteredRows]);

  function handleExportCsv() {
    if (filteredRows.length === 0) {
      setExportFeedback('No rows available to export for the selected date range.');
      return;
    }
    const headers = [
      'Date',
      'YouTube Views (DEMO)',
      'YouTube Likes (DEMO)',
      'YouTube Comments (DEMO)',
      'YouTube Watch Hours (DEMO)',
      'YouTube Subs Gained (DEMO)',
      'YouTube Subs Lost (DEMO)',
      'Instagram Views (DEMO)',
      'Instagram Reach (DEMO)',
      'Instagram Likes (DEMO)',
      'Instagram Comments (DEMO)',
      'Instagram Shares (DEMO)',
      'Instagram Saves (DEMO)',
      'Instagram Followers Gained (DEMO)',
      'Instagram Followers Lost (DEMO)',
    ];
    const csvRows = filteredRows.map((r) => [
      r.date,
      r.youtubeViews,
      r.youtubeLikes,
      r.youtubeComments,
      r.youtubeWatchHours,
      r.youtubeSubsGained,
      r.youtubeSubsLost,
      r.instagramViews,
      r.instagramReach,
      r.instagramLikes,
      r.instagramComments,
      r.instagramShares,
      r.instagramSaves,
      r.instagramFollowersGained,
      r.instagramFollowersLost,
    ]);
    const filename = `creatorpulse-demo-report-${preset}.csv`;
    downloadCsv(filename, headers, csvRows);
    setExportFeedback(`Downloaded ${filename} (${filteredRows.length} DEMO DATA rows).`);
    window.setTimeout(() => setExportFeedback(null), 4000);
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              Daily Reports
            </h1>
            <DataModeBadge mode="demo" compact />
          </div>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Filter daily snapshots across presets or custom dates and export the table to CSV.
          </p>
        </div>

        <button
          type="button"
          onClick={handleExportCsv}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 text-white transition-colors self-start lg:self-auto whitespace-nowrap shrink-0"
        >
          <FileDown className="w-4 h-4" aria-hidden="true" />
          Export CSV (DEMO DATA)
        </button>
      </div>

      <DemoPreviewNotice
        title="DEMO DATA"
        description="Daily report rows and CSV exports contain sample demo data only. Automated scheduled exports will activate once backend integrations are configured."
      />

      {exportFeedback && (
        <div
          role="status"
          className="px-4 py-3 rounded-lg border border-blue-200 dark:border-blue-900/60 bg-blue-50 dark:bg-blue-950/40 text-sm text-blue-900 dark:text-blue-200"
        >
          {exportFeedback}
        </div>
      )}

      <div className="flex flex-col gap-4">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          <DateRangeBar
            preset={preset}
            onPresetChange={(p) => {
              setPreset(p);
              setPage(1);
            }}
            presets={['today', 'yesterday', '7d', '30d', '90d', '365d', 'custom']}
            customStart={customStart}
            customEnd={customEnd}
            onCustomChange={(s, e) => {
              setCustomStart(s);
              setCustomEnd(e);
              setPage(1);
            }}
          />

          <div
            role="tablist"
            aria-label="Report platform filter"
            className="inline-flex items-center p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/80 self-start xl:self-auto"
          >
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'youtube', label: 'YouTube' },
                { id: 'instagram', label: 'Instagram' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={platform === item.id}
                onClick={() => setPlatform(item.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  platform === item.id
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative">
            <Search
              className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={dateSearch}
              onChange={(e) => {
                setDateSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Filter by date (e.g. 2026-12)..."
              aria-label="Filter report table by date"
              className="pl-9 pr-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1120] text-slate-900 dark:text-white placeholder:text-slate-400 w-64 max-w-full"
            />
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
            Order
            <select
              value={sortOrder}
              onChange={(e) => {
                setSortOrder(e.target.value as 'asc' | 'desc');
                setPage(1);
              }}
              className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1120] text-slate-900 dark:text-white"
            >
              <option value="desc">Newest first</option>
              <option value="asc">Oldest first</option>
            </select>
          </label>
        </div>
      </div>

      {/* Period Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard label="YouTube views" value={summary.youtubeViews.toLocaleString()} meta="DEMO DATA" />
        <KpiCard label="Watch time" value={`${summary.youtubeWatchHours.toLocaleString()} hrs`} meta="DEMO DATA" />
        <KpiCard label="Instagram views" value={summary.instagramViews.toLocaleString()} meta="DEMO DATA" />
        <KpiCard label="Instagram reach" value={summary.instagramReach.toLocaleString()} meta="DEMO DATA" />
      </div>

      {/* Daily Performance Table with Pagination */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm min-w-[780px]">
            <thead className="bg-slate-50 dark:bg-slate-900/80 border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-600 dark:text-slate-400">
              <tr>
                <th className="py-3 px-4">Date</th>
                {(platform === 'all' || platform === 'youtube') && (
                  <>
                    <th className="py-3 px-4 text-right">YT Views</th>
                    <th className="py-3 px-4 text-right">YT Watch hrs</th>
                    <th className="py-3 px-4 text-right">YT Subs +/-</th>
                  </>
                )}
                {(platform === 'all' || platform === 'instagram') && (
                  <>
                    <th className="py-3 px-4 text-right">IG Views</th>
                    <th className="py-3 px-4 text-right">IG Reach</th>
                    <th className="py-3 px-4 text-right">IG Saves</th>
                    <th className="py-3 px-4 text-right">IG Shares</th>
                    <th className="py-3 px-4 text-right">IG Followers +/-</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {pagedRows.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-12 text-center space-y-2">
                    <p className="text-sm font-medium text-slate-900 dark:text-white">
                      No daily records match this filter
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Choose a wider date range or clear the date search input.
                    </p>
                  </td>
                </tr>
              ) : (
                pagedRows.map((row) => {
                  const ytNet = row.youtubeSubsGained - row.youtubeSubsLost;
                  const igNet = row.instagramFollowersGained - row.instagramFollowersLost;
                  return (
                    <tr key={row.date} className="hover:bg-slate-50 dark:hover:bg-slate-900/50">
                      <td className="py-2.5 px-4 font-mono text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {row.date}
                      </td>
                      {(platform === 'all' || platform === 'youtube') && (
                        <>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                            {row.youtubeViews.toLocaleString()}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                            {row.youtubeWatchHours.toLocaleString()}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                            {ytNet >= 0 ? `+${ytNet}` : ytNet}
                          </td>
                        </>
                      )}
                      {(platform === 'all' || platform === 'instagram') && (
                        <>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                            {row.instagramViews.toLocaleString()}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                            {row.instagramReach.toLocaleString()}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                            {row.instagramSaves.toLocaleString()}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                            {row.instagramShares.toLocaleString()}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                            {igNet >= 0 ? `+${igNet}` : igNet}
                          </td>
                        </>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <PaginationBar
          page={safePage}
          pageSize={pageSize}
          totalItems={filteredRows.length}
          onPageChange={setPage}
          pageSizeOptions={[10, 20, 30, 50]}
          onPageSizeChange={(next) => {
            setPageSize(next);
            setPage(1);
          }}
        />
      </div>
    </div>
  );
}
