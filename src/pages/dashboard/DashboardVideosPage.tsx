import { useMemo, useState } from 'react';
import { DataModeBadge } from '../../components/dashboard/DataModeBadge';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Search } from 'lucide-react';
import { MediaThumbnail } from '../../components/dashboard/MediaThumbnail';
import { PaginationBar } from '../../components/dashboard/PaginationBar';
import { DemoPreviewNotice } from '../../components/ui/DemoPreviewNotice';
import { DEMO_YOUTUBE_VIDEOS } from '../../data/demoAnalytics';

type FormatFilter = 'All' | 'Long-form' | 'Short';
type SortKey = 'uploadDate' | 'views' | 'likes' | 'comments' | 'watchHours';

export function DashboardVideosPage() {
  const [query, setQuery] = useState('');
  const [format, setFormat] = useState<FormatFilter>('All');
  const [sortKey, setSortKey] = useState<SortKey>('views');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(5);

  const filteredRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return DEMO_YOUTUBE_VIDEOS.filter((row) => {
      if (format !== 'All' && row.format !== format) return false;
      if (q && !row.title.toLowerCase().includes(q)) return false;
      return true;
    }).sort((a, b) => {
      if (sortKey === 'uploadDate') return a.uploadDate < b.uploadDate ? 1 : -1;
      return b[sortKey] - a[sortKey];
    });
  }, [query, format, sortKey]);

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
            YouTube Video Tracking
          </h1>
          <DataModeBadge mode="demo" compact />
        </div>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Select any video to inspect its daily performance history.
        </p>
      </div>

      <DemoPreviewNotice
        title="DEMO DATA"
        description="Video thumbnails, counts, and watch times below are sample figures for previewing the video library and detail workflow."
      />

      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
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
              placeholder="Search videos..."
              aria-label="Search YouTube videos"
              className="pl-9 pr-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1120] text-slate-900 dark:text-white placeholder:text-slate-400 w-64 max-w-full"
            />
          </div>

          <div
            role="tablist"
            aria-label="Filter by format"
            className="inline-flex items-center p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800/80"
          >
            {(['All', 'Long-form', 'Short'] as const).map((item) => (
              <button
                key={item}
                type="button"
                role="tab"
                aria-selected={format === item}
                onClick={() => {
                  setFormat(item);
                  setPage(1);
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  format === item
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {item}
              </button>
            ))}
          </div>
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
            <option value="views">Total views</option>
            <option value="watchHours">Watch time</option>
            <option value="likes">Likes</option>
            <option value="comments">Comments</option>
            <option value="uploadDate">Upload date</option>
          </select>
        </label>
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm min-w-[860px]">
            <thead className="bg-slate-50 dark:bg-slate-900/80 border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-600 dark:text-slate-400">
              <tr>
                <th className="py-3 px-4">Video (DEMO DATA)</th>
                <th className="py-3 px-4">Upload date</th>
                <th className="py-3 px-4 text-right">Views</th>
                <th className="py-3 px-4 text-right">Likes</th>
                <th className="py-3 px-4 text-right">Comments</th>
                <th className="py-3 px-4 text-right">Watch time</th>
                <th className="py-3 px-4 text-right">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {pagedRows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center space-y-2">
                    <p className="text-sm font-medium text-slate-900 dark:text-white">
                      No matching videos
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Try clearing your search query or switching the format filter.
                    </p>
                  </td>
                </tr>
              ) : (
                pagedRows.map((video) => (
                  <tr key={video.id} className="hover:bg-slate-50 dark:hover:bg-slate-900/50 transition-colors">
                    <td className="py-3 px-4">
                      <Link
                        to={`/app/videos/${video.id}`}
                        className="flex items-center gap-3.5 group max-w-[380px]"
                      >
                        <MediaThumbnail
                          src={video.thumbnailSrc}
                          alt={video.title}
                          variant="video"
                          duration={video.duration}
                          accentColor={video.thumbnailAccent}
                          className="w-24"
                        />
                        <div className="min-w-0">
                          <p className="font-medium text-slate-900 dark:text-slate-100 group-hover:text-blue-700 dark:group-hover:text-blue-400 transition-colors line-clamp-2">
                            {video.title}
                          </p>
                          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                            {video.format}
                          </p>
                        </div>
                      </Link>
                    </td>
                    <td className="py-3 px-4 text-slate-600 dark:text-slate-400 whitespace-nowrap">
                      {video.uploadLabel}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {video.views.toLocaleString()}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {video.likes.toLocaleString()}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {video.comments.toLocaleString()}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {video.watchHours.toLocaleString()} hrs
                    </td>
                    <td className="py-3 px-4 text-right">
                      <Link
                        to={`/app/videos/${video.id}`}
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
          pageSizeOptions={[5, 8, 10]}
          onPageSizeChange={(next) => {
            setPageSize(next);
            setPage(1);
          }}
        />
      </div>
    </div>
  );
}
