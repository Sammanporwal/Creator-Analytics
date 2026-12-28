import { useMemo, useState } from 'react';
import { DataModeBadge } from '../../components/dashboard/DataModeBadge';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Search } from 'lucide-react';
import { MediaThumbnail } from '../../components/dashboard/MediaThumbnail';
import { PaginationBar } from '../../components/dashboard/PaginationBar';
import { DemoPreviewNotice } from '../../components/ui/DemoPreviewNotice';
import { DEMO_INSTAGRAM_REELS } from '../../data/demoAnalytics';

type SortKey = 'uploadDate' | 'views' | 'reach' | 'saves' | 'shares' | 'likes';

export function DashboardReelsPage() {
  const [query, setQuery] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('views');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(5);

  const filteredRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return DEMO_INSTAGRAM_REELS.filter((row) => {
      if (q && !row.caption.toLowerCase().includes(q)) return false;
      return true;
    }).sort((a, b) => {
      if (sortKey === 'uploadDate') return a.uploadDate < b.uploadDate ? 1 : -1;
      return b[sortKey] - a[sortKey];
    });
  }, [query, sortKey]);

  const safePage = Math.min(page, Math.max(1, Math.ceil(filteredRows.length / pageSize)));
  const pagedRows = useMemo(
    () => filteredRows.slice((safePage - 1) * pageSize, safePage * pageSize),
    [filteredRows, safePage, pageSize]
  );

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Instagram Reel Tracking
          </h1>
          <DataModeBadge mode="demo" compact />
        </div>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Select any Reel to inspect its daily views, reach, shares, and saves history.
        </p>
      </div>

      <DemoPreviewNotice
        title="DEMO DATA"
        description="Reel thumbnails and engagement figures below are sample figures for previewing the Reels archive and detail view."
      />

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="relative">
          <Search
            className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(1);
            }}
            placeholder="Search Reels captions..."
            aria-label="Search Instagram Reels"
            className="pl-9 pr-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1120] text-slate-900 dark:text-white placeholder:text-slate-400 w-64 max-w-full"
          />
        </div>

        <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
          Sort by
          <select
            value={sortKey}
            onChange={(e) => {
              setSortKey(e.target.value as SortKey);
              setPage(1);
            }}
            className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1120] text-slate-900 dark:text-white"
          >
            <option value="views">Views</option>
            <option value="reach">Reach</option>
            <option value="likes">Likes</option>
            <option value="shares">Shares</option>
            <option value="saves">Saves</option>
            <option value="uploadDate">Upload date</option>
          </select>
        </label>
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm min-w-[960px]">
            <thead className="bg-slate-50 dark:bg-slate-900/80 border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-600 dark:text-slate-400">
              <tr>
                <th className="py-3 px-4">Reel (DEMO DATA)</th>
                <th className="py-3 px-4">Upload date</th>
                <th className="py-3 px-4 text-right">Views</th>
                <th className="py-3 px-4 text-right">Likes</th>
                <th className="py-3 px-4 text-right">Comments</th>
                <th className="py-3 px-4 text-right">Shares</th>
                <th className="py-3 px-4 text-right">Saves</th>
                <th className="py-3 px-4 text-right">Reach</th>
                <th className="py-3 px-4 text-right">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {pagedRows.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-12 text-center space-y-2">
                    <p className="text-sm font-medium text-slate-900 dark:text-white">
                      No matching Reels
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Try clearing your search query.
                    </p>
                  </td>
                </tr>
              ) : (
                pagedRows.map((reel) => (
                  <tr key={reel.id} className="hover:bg-slate-50 dark:hover:bg-slate-900/50 transition-colors">
                    <td className="py-3 px-4">
                      <Link
                        to={`/app/reels/${reel.id}`}
                        className="flex items-center gap-3.5 group max-w-[330px]"
                      >
                        <MediaThumbnail
                          src={reel.thumbnailSrc}
                          alt={reel.caption}
                          variant="reel"
                          duration={reel.duration}
                          accentColor={reel.thumbnailAccent}
                          className="w-11"
                        />
                        <div className="min-w-0">
                          <p className="font-medium text-slate-900 dark:text-slate-100 group-hover:text-blue-700 dark:group-hover:text-blue-400 transition-colors line-clamp-2">
                            {reel.caption}
                          </p>
                          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                            {reel.audioLabel}
                          </p>
                        </div>
                      </Link>
                    </td>
                    <td className="py-3 px-4 text-slate-600 dark:text-slate-400 whitespace-nowrap">
                      {reel.uploadLabel}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {reel.views.toLocaleString()}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {reel.likes.toLocaleString()}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {reel.comments.toLocaleString()}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {reel.shares.toLocaleString()}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {reel.saves.toLocaleString()}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {reel.reach.toLocaleString()}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <Link
                        to={`/app/reels/${reel.id}`}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                      >
                        Inspect
                        <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                      </Link>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <PaginationBar
          page={safePage}
          pageSize={pageSize}
          totalItems={filteredRows.length}
          onPageChange={setPage}
          pageSizeOptions={[5, 9]}
          onPageSizeChange={(next) => {
            setPageSize(next);
            setPage(1);
          }}
        />
      </div>
    </div>
  );
}
