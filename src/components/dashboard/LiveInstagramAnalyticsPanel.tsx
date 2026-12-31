import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  ExternalLink,
  Info,
  Instagram,
  RefreshCw,
  ShieldCheck,
  Unplug,
} from 'lucide-react';
import { MultiSeriesAreaChart } from '../charts/AnalyticsCharts';
import { AnimatedBanner, SPRING_CRISP } from '../motion/MotionPrimitives';
import {
  ChartCardSkeleton,
  KpiGridSkeleton,
  TableCardSkeleton,
} from './DashboardSkeletons';
import { KpiCard } from './KpiCard';

interface LiveInstagramAccount {
  igUserId: string;
  username: string;
  name: string;
  accountType: 'creator' | 'business' | 'professional';
  profilePictureUrl: string | null;
  followersCount: number | null;
  followsCount: number | null;
  mediaCount: number | null;
}

interface InstagramDailyRow {
  date: string;
  reach: number | null;
  followerCount: number | null;
  views: number | null;
  accountsEngaged: number | null;
  profileViews: number | null;
}

interface InstagramSummaryTotals {
  views: number | null;
  reach: number | null;
  accountsEngaged: number | null;
  totalInteractions: number | null;
  profileViews: number | null;
  profileLinksTaps: number | null;
}

interface InstagramMediaItem {
  id: string;
  caption: string;
  mediaType: string;
  mediaProductType: string | null;
  permalink: string | null;
  timestamp: string | null;
  thumbnailUrl: string | null;
  likeCount: number | null;
  commentsCount: number | null;
  insights: {
    views: number | null;
    reach: number | null;
    saved: number | null;
    shares: number | null;
    totalInteractions: number | null;
  };
}

interface LiveInstagramAnalyticsPanelProps {
  onReconnect?: () => void;
  onDisconnect?: () => void;
  disconnectBusy?: boolean;
}

type IgRangeDays = 7 | 14 | 28;

function buildIgDateRange(days: IgRangeDays): { startDate: string; endDate: string } {
  const today = new Date();
  const end = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
  const start = new Date(end.getTime() - (days - 1) * 24 * 60 * 60 * 1000);
  return {
    startDate: start.toISOString().slice(0, 10),
    endDate: end.toISOString().slice(0, 10),
  };
}

function fmtOpt(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'Unavailable';
  return value.toLocaleString();
}

function formatTimestamp(iso: string | null): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

export function LiveInstagramAnalyticsPanel({
  onReconnect,
  onDisconnect,
  disconnectBusy = false,
}: LiveInstagramAnalyticsPanelProps) {
  const [rangeDays, setRangeDays] = useState<IgRangeDays>(28);
  const [accountLoading, setAccountLoading] = useState(true);
  const [dailyLoading, setDailyLoading] = useState(true);
  const [mediaLoading, setMediaLoading] = useState(true);

  const [account, setAccount] = useState<LiveInstagramAccount | null>(null);
  const [insightsPermissionGranted, setInsightsPermissionGranted] = useState(true);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [apiVersion, setApiVersion] = useState<string | null>(null);
  const [summaryTotals, setSummaryTotals] = useState<InstagramSummaryTotals | null>(null);
  const [dailyRows, setDailyRows] = useState<InstagramDailyRow[]>([]);
  const [dailyNote, setDailyNote] = useState<string | null>(null);
  const [mediaItems, setMediaItems] = useState<InstagramMediaItem[]>([]);
  const [accountError, setAccountError] = useState<{ code?: string; message: string } | null>(null);
  const [dailyError, setDailyError] = useState<{ code?: string; message: string } | null>(null);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [dateWindow, setDateWindow] = useState(() => buildIgDateRange(28));
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    overallOk: boolean;
    summary: string;
    apiHost?: string;
    graphApiVersion: string;
    checks: Array<{ id: string; label: string; ok: boolean; message: string }>;
  } | null>(null);

  const requestIdRef = useRef(0);
  const accountRef = useRef<LiveInstagramAccount | null>(null);
  accountRef.current = account;

  const fetchLive = useCallback(
    async (days: IgRangeDays, forceRefreshAccount = false) => {
      const reqId = ++requestIdRef.current;
      const range = buildIgDateRange(days);
      setDateWindow(range);
      setDailyLoading(true);
      setDailyError(null);

      const shouldFetchAccount = forceRefreshAccount || !accountRef.current;
      if (shouldFetchAccount) {
        setAccountLoading(true);
        setAccountError(null);
        setMediaLoading(true);
        setMediaError(null);
      }

      try {
        let canQueryInsights = insightsPermissionGranted;

        if (shouldFetchAccount) {
          const accRes = await fetch('/api/private/analytics/instagram/account', {
            credentials: 'same-origin',
            cache: 'no-store',
          });
          if (reqId !== requestIdRef.current) return;

          const accData = (await accRes.json()) as {
            ok: boolean;
            account?: LiveInstagramAccount;
            insightsPermissionGranted?: boolean;
            lastSyncedAt?: string | null;
            error?: string;
            errorCode?: string;
          };

          if (!accRes.ok || !accData.ok || !accData.account) {
            setAccount(null);
            setDailyRows([]);
            setMediaItems([]);
            setAccountError({
              code: accData.errorCode,
              message:
                accData.error ||
                'Unable to retrieve your connected Instagram Professional account right now.',
            });
            setAccountLoading(false);
            setDailyLoading(false);
            setMediaLoading(false);
            return;
          }

          setAccount(accData.account);
          canQueryInsights = accData.insightsPermissionGranted !== false;
          setInsightsPermissionGranted(canQueryInsights);
          if (accData.lastSyncedAt) setLastSyncedAt(accData.lastSyncedAt);
          setAccountLoading(false);

          // Fetch recent media/Reels in parallel with daily insights below.
          void fetch('/api/private/analytics/instagram/media?limit=10', {
            credentials: 'same-origin',
            cache: 'no-store',
          })
            .then(async (mRes) => {
              if (reqId !== requestIdRef.current) return;
              const mData = (await mRes.json()) as {
                ok: boolean;
                items?: InstagramMediaItem[];
                error?: string;
              };
              if (!mRes.ok || !mData.ok) {
                setMediaItems([]);
                setMediaError(mData.error || 'Recent Instagram posts/Reels are unavailable right now.');
              } else {
                setMediaItems(Array.isArray(mData.items) ? mData.items : []);
              }
            })
            .catch(() => {
              if (reqId === requestIdRef.current) {
                setMediaError('Network error while loading recent Instagram posts/Reels.');
              }
            })
            .finally(() => {
              if (reqId === requestIdRef.current) setMediaLoading(false);
            });
        }

        if (!canQueryInsights) {
          setSummaryTotals(null);
          setDailyRows([]);
          setDailyError({
            code: 'missing_permission',
            message:
              'Instagram insights permission (instagram_manage_insights) was not granted. Reconnect via Meta Unified Login to authorize insights access.',
          });
          setDailyLoading(false);
          return;
        }

        const query = new URLSearchParams({
          startDate: range.startDate,
          endDate: range.endDate,
        });
        const repRes = await fetch(`/api/private/analytics/instagram/daily?${query.toString()}`, {
          credentials: 'same-origin',
          cache: 'no-store',
        });
        if (reqId !== requestIdRef.current) return;

        const repData = (await repRes.json()) as {
          ok: boolean;
          apiVersion?: string;
          summaryTotals?: InstagramSummaryTotals;
          rows?: InstagramDailyRow[];
          note?: string;
          fetchedAt?: string;
          error?: string;
          errorCode?: string;
        };

        if (!repRes.ok || !repData.ok) {
          setSummaryTotals(null);
          setDailyRows([]);
          setDailyError({
            code: repData.errorCode,
            message:
              repData.error || 'Instagram daily insights are unavailable from Instagram Graph API right now.',
          });
        } else {
          if (repData.apiVersion) setApiVersion(repData.apiVersion);
          setSummaryTotals(repData.summaryTotals ?? null);
          setDailyRows(Array.isArray(repData.rows) ? repData.rows : []);
          setDailyNote(repData.note || null);
          if (repData.fetchedAt) setLastSyncedAt(repData.fetchedAt);
        }
      } catch {
        if (reqId !== requestIdRef.current) return;
        if (!accountRef.current) {
          setAccountError({ message: 'Network error while loading live Instagram data.' });
        } else {
          setDailyError({ message: 'Network error while loading Instagram daily insights.' });
        }
      } finally {
        if (reqId === requestIdRef.current) {
          setAccountLoading(false);
          setDailyLoading(false);
        }
      }
    },
    [insightsPermissionGranted]
  );

  useEffect(() => {
    void fetchLive(rangeDays, false);
  }, [fetchLive, rangeDays]);

  const handleTestConnection = useCallback(async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await fetch('/api/private/analytics/instagram/test', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'X-Requested-With': 'CreatorPulse' },
      });
      const data = (await res.json()) as {
        ok: boolean;
        overallOk?: boolean;
        summary?: string;
        apiHost?: string;
        graphApiVersion?: string;
        checks?: Array<{ id: string; label: string; ok: boolean; message: string }>;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        setTestResult({
          overallOk: false,
          summary: data.error || 'Connection test could not be completed.',
          apiHost: 'graph.facebook.com',
          graphApiVersion: apiVersion || 'latest',
          checks: [],
        });
        return;
      }
      if (data.graphApiVersion) setApiVersion(data.graphApiVersion);
      setTestResult({
        overallOk: Boolean(data.overallOk),
        summary: data.summary || 'Connection test completed.',
        apiHost: data.apiHost || 'graph.facebook.com',
        graphApiVersion: data.graphApiVersion || apiVersion || 'latest',
        checks: Array.isArray(data.checks) ? data.checks : [],
      });
    } catch {
      setTestResult({
        overallOk: false,
        summary: 'Network error while testing Meta Graph API connection.',
        apiHost: 'graph.facebook.com',
        graphApiVersion: apiVersion || 'latest',
        checks: [],
      });
    } finally {
      setTesting(false);
    }
  }, [apiVersion]);

  const reachChartData = useMemo(
    () =>
      dailyRows
        .filter((r) => typeof r.reach === 'number')
        .map((r) => ({
          label: r.date.slice(5),
          reach: r.reach as number,
          accountsEngaged: typeof r.accountsEngaged === 'number' ? r.accountsEngaged : 0,
        })),
    [dailyRows]
  );

  const tableRows = useMemo(
    () => [...dailyRows].sort((a, b) => b.date.localeCompare(a.date)),
    [dailyRows]
  );

  const busy = accountLoading || dailyLoading || mediaLoading;
  const needsReconnect =
    accountError?.code === 'token_expired' ||
    accountError?.code === 'reauth_required' ||
    accountError?.code === 'unsupported_account_type' ||
    dailyError?.code === 'token_expired' ||
    dailyError?.code === 'reauth_required' ||
    dailyError?.code === 'missing_permission';
  const lastSyncLabel = formatTimestamp(lastSyncedAt);
  const apiSourceLabel = apiVersion ? `graph.facebook.com · ${apiVersion}` : 'graph.facebook.com';
  const accountTypeLabel =
    account?.accountType === 'creator'
      ? 'Creator'
      : account?.accountType === 'business'
        ? 'Business'
        : account?.accountType === 'professional'
          ? 'Professional'
          : null;

  return (
    <section
      aria-label="Live connected Instagram Professional analytics"
      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] overflow-hidden"
    >
      <div className="px-6 py-5 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          {account?.profilePictureUrl ? (
            <img
              src={account.profilePictureUrl}
              alt={account.username}
              referrerPolicy="no-referrer"
              className="w-10 h-10 rounded-full object-cover border border-slate-200 dark:border-slate-700 shrink-0"
            />
          ) : (
            <div className="w-10 h-10 rounded-full bg-fuchsia-50 dark:bg-fuchsia-950/40 flex items-center justify-center shrink-0">
              <Instagram className="w-5 h-5 text-fuchsia-700 dark:text-fuchsia-400" aria-hidden="true" />
            </div>
          )}
          <div className="min-w-0">
            <p className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
              Live Connected Data · Meta Unified Login ({apiSourceLabel})
            </p>
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-white truncate">
              {account ? `@${account.username}` : 'Connected Instagram Account'}
            </h2>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
              {accountTypeLabel && <span>Account type: {accountTypeLabel}</span>}
              {lastSyncLabel && (
                <span className="inline-flex items-center gap-1">
                  <Clock className="w-3 h-3" aria-hidden="true" />
                  Last synced: {lastSyncLabel}
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div
            role="group"
            aria-label="Instagram daily insights date range"
            className="inline-flex items-center p-1 rounded-lg bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700"
          >
            {([7, 14, 28] as IgRangeDays[]).map((d) => {
              const isActive = rangeDays === d;
              return (
                <button
                  key={d}
                  type="button"
                  onClick={() => setRangeDays(d)}
                  className={`relative px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    isActive
                      ? 'text-slate-900 dark:text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {isActive && (
                    <motion.span
                      layoutId="ig-range-pill"
                      transition={SPRING_CRISP}
                      className="absolute inset-0 rounded-md bg-white dark:bg-slate-900 shadow-sm"
                      aria-hidden="true"
                    />
                  )}
                  <span className="relative z-10">{d}d</span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            disabled={testing}
            onClick={() => void handleTestConnection()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 transition-colors whitespace-nowrap"
          >
            <ShieldCheck className={`w-3.5 h-3.5 ${testing ? 'animate-pulse' : ''}`} aria-hidden="true" />
            {testing ? 'Testing...' : 'Test Connection'}
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => void fetchLive(rangeDays, true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 transition-colors whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} aria-hidden="true" />
            Refresh
          </button>

          {onDisconnect && (
            <button
              type="button"
              disabled={disconnectBusy}
              onClick={onDisconnect}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/40 disabled:opacity-60 transition-colors whitespace-nowrap"
            >
              <Unplug className="w-3.5 h-3.5" aria-hidden="true" />
              Disconnect
            </button>
          )}
        </div>
      </div>

      <div className="p-6 space-y-6">
        <AnimatedBanner show={Boolean(testResult)} bannerKey={testResult?.summary || 'ig-test'}>
          {testResult && (
            <div
              role="status"
              className={`rounded-lg border p-4 text-xs space-y-2 ${
                testResult.overallOk
                  ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-950 dark:text-emerald-100'
                  : 'border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 text-amber-950 dark:text-amber-100'
              }`}
            >
              <div className="flex items-center gap-2 font-semibold">
                {testResult.overallOk ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
                )}
                <span>
                  {testResult.summary} ({testResult.apiHost || 'graph.facebook.com'} {testResult.graphApiVersion})
                </span>
              </div>
              {testResult.checks.length > 0 && (
                <ul className="space-y-1 pl-6 list-disc text-[11px] opacity-90">
                  {testResult.checks.map((chk) => (
                    <li key={chk.id}>
                      <strong>{chk.label}:</strong> {chk.message}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </AnimatedBanner>

        {accountLoading && !account ? (
          <div className="space-y-6">
            <KpiGridSkeleton count={3} />
            <ChartCardSkeleton heightClass="h-52" />
            <TableCardSkeleton rows={5} columns={5} />
          </div>
        ) : accountError ? (
          <div
            role="alert"
            className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 text-xs text-red-800 dark:text-red-200"
          >
            <div className="flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{accountError.message}</span>
            </div>
            {needsReconnect && onReconnect && (
              <button
                type="button"
                onClick={onReconnect}
                className="px-3 py-1.5 rounded-lg bg-red-700 hover:bg-red-800 text-white font-medium whitespace-nowrap"
              >
                Reconnect Instagram
              </button>
            )}
          </div>
        ) : account ? (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <KpiCard
                label="Followers"
                value={fmtOpt(account.followersCount)}
                meta={apiSourceLabel}
              />
              <KpiCard
                label="Following"
                value={fmtOpt(account.followsCount)}
                meta={apiSourceLabel}
              />
              <KpiCard
                label="Posts & Reels"
                value={fmtOpt(account.mediaCount)}
                meta={apiSourceLabel}
              />
            </div>

            {summaryTotals && (
              <div className="space-y-2.5">
                <p className="text-xs font-medium text-slate-600 dark:text-slate-400">
                  {rangeDays}-day account summary ({dateWindow.startDate} to {dateWindow.endDate} · UTC)
                </p>
                <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
                  <KpiCard label="Views" value={fmtOpt(summaryTotals.views)} meta={`${rangeDays}d total`} />
                  <KpiCard label="Reach" value={fmtOpt(summaryTotals.reach)} meta={`${rangeDays}d total`} />
                  <KpiCard
                    label="Accounts engaged"
                    value={fmtOpt(summaryTotals.accountsEngaged)}
                    meta={`${rangeDays}d total`}
                  />
                  <KpiCard
                    label="Total interactions"
                    value={fmtOpt(summaryTotals.totalInteractions)}
                    meta={`${rangeDays}d total`}
                  />
                  <KpiCard
                    label="Profile views"
                    value={fmtOpt(summaryTotals.profileViews)}
                    meta={`${rangeDays}d total`}
                  />
                  <KpiCard
                    label="Profile link taps"
                    value={fmtOpt(summaryTotals.profileLinksTaps)}
                    meta={`${rangeDays}d total`}
                  />
                </div>
              </div>
            )}

            {dailyLoading ? (
              <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#080D1A] text-xs text-slate-600 dark:text-slate-400">
                Fetching {rangeDays}-day Instagram daily insights from {apiSourceLabel}...
              </div>
            ) : dailyError ? (
              <div
                role="status"
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 text-xs text-amber-900 dark:text-amber-200"
              >
                <div className="flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{dailyError.message}</span>
                </div>
                {needsReconnect && onReconnect && (
                  <button
                    type="button"
                    onClick={onReconnect}
                    className="px-3 py-1.5 rounded-lg bg-fuchsia-700 hover:bg-fuchsia-800 text-white font-medium whitespace-nowrap"
                  >
                    Reconnect Instagram
                  </button>
                )}
              </div>
            ) : dailyRows.length === 0 ? (
              <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#080D1A] text-xs text-slate-600 dark:text-slate-400">
                No daily Instagram time-series rows were returned for {dateWindow.startDate} to {dateWindow.endDate}. Meta only returns daily insights for eligible Creator/Business accounts (some metrics require 100+ followers).
              </div>
            ) : (
              <div className="space-y-5">
                {dailyNote && (
                  <div className="flex items-start gap-2.5 p-3.5 rounded-lg border border-blue-200/80 dark:border-blue-900/50 bg-blue-50/60 dark:bg-blue-950/25 text-xs text-blue-950 dark:text-blue-100">
                    <Info className="w-4 h-4 shrink-0 mt-0.5 text-blue-700 dark:text-blue-400" aria-hidden="true" />
                    <span>{dailyNote}</span>
                  </div>
                )}

                {reachChartData.length > 0 && (
                  <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-[#080D1A] space-y-3">
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                        Daily reach &amp; engaged accounts ({rangeDays}d)
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {dateWindow.startDate} to {dateWindow.endDate} · {apiSourceLabel} (UTC)
                      </p>
                    </div>
                    <MultiSeriesAreaChart
                      data={reachChartData as unknown as Array<Record<string, unknown>>}
                      xKey="label"
                      series={[
                        { dataKey: 'reach', label: 'Reach', color: '#a21caf' },
                        { dataKey: 'accountsEngaged', label: 'Accounts Engaged', color: '#1d4ed8' },
                      ]}
                      height={240}
                      ariaLabel="Live Instagram daily reach and engagement chart"
                      tooltipSuffix=""
                    />
                  </div>
                )}

                <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#080D1A]">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                      Daily account insights ({tableRows.length})
                    </h3>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 dark:bg-slate-900/60 text-slate-600 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                        <tr>
                          <th className="py-2.5 px-4 font-medium whitespace-nowrap">Date (UTC)</th>
                          <th className="py-2.5 px-4 font-medium text-right whitespace-nowrap">Views</th>
                          <th className="py-2.5 px-4 font-medium text-right whitespace-nowrap">Reach</th>
                          <th className="py-2.5 px-4 font-medium text-right whitespace-nowrap">Follower delta</th>
                          <th className="py-2.5 px-4 font-medium text-right whitespace-nowrap">Accounts engaged</th>
                          <th className="py-2.5 px-4 font-medium text-right whitespace-nowrap">Profile views</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800 font-mono tabular-nums">
                        {tableRows.map((row) => (
                          <tr key={row.date} className="hover:bg-slate-50 dark:hover:bg-slate-900/40">
                            <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                              {row.date}
                            </td>
                            <td className="py-2.5 px-4 text-right text-slate-800 dark:text-slate-200">
                              {fmtOpt(row.views)}
                            </td>
                            <td className="py-2.5 px-4 text-right text-slate-800 dark:text-slate-200">
                              {fmtOpt(row.reach)}
                            </td>
                            <td className="py-2.5 px-4 text-right text-slate-800 dark:text-slate-200">
                              {fmtOpt(row.followerCount)}
                            </td>
                            <td className="py-2.5 px-4 text-right text-slate-800 dark:text-slate-200">
                              {fmtOpt(row.accountsEngaged)}
                            </td>
                            <td className="py-2.5 px-4 text-right text-slate-800 dark:text-slate-200">
                              {fmtOpt(row.profileViews)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#080D1A]">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Recent posts &amp; Reels ({mediaItems.length})
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Per-media metrics returned directly by Meta Graph API. Unavailable insights are shown honestly.
                </p>
              </div>
              {mediaLoading ? (
                <p className="p-4 text-xs text-slate-500 dark:text-slate-400">Loading recent media...</p>
              ) : mediaError ? (
                <p className="p-4 text-xs text-amber-800 dark:text-amber-200">{mediaError}</p>
              ) : mediaItems.length === 0 ? (
                <p className="p-4 text-xs text-slate-500 dark:text-slate-400">
                  No posts or Reels were returned for this account.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-900/60 text-slate-600 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                      <tr>
                        <th className="py-2.5 px-4 font-medium">Post / Reel</th>
                        <th className="py-2.5 px-4 font-medium whitespace-nowrap">Type</th>
                        <th className="py-2.5 px-4 font-medium text-right whitespace-nowrap">Views</th>
                        <th className="py-2.5 px-4 font-medium text-right whitespace-nowrap">Reach</th>
                        <th className="py-2.5 px-4 font-medium text-right whitespace-nowrap">Likes</th>
                        <th className="py-2.5 px-4 font-medium text-right whitespace-nowrap">Comments</th>
                        <th className="py-2.5 px-4 font-medium text-right whitespace-nowrap">Saves</th>
                        <th className="py-2.5 px-4 font-medium text-right whitespace-nowrap">Shares</th>
                        <th className="py-2.5 px-4 font-medium text-right whitespace-nowrap">Interactions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {mediaItems.map((item) => (
                        <tr key={item.id} className="hover:bg-slate-50 dark:hover:bg-slate-900/40">
                          <td className="py-2.5 px-4 max-w-[260px]">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="truncate text-slate-900 dark:text-slate-100 font-medium">
                                {item.caption}
                              </span>
                              {item.permalink && (
                                <a
                                  href={item.permalink}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-blue-700 dark:text-blue-400 shrink-0"
                                  aria-label="Open on Instagram"
                                >
                                  <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                                </a>
                              )}
                            </div>
                            {item.timestamp && (
                              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                                {item.timestamp.slice(0, 10)}
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-4 text-slate-600 dark:text-slate-400 whitespace-nowrap">
                            {item.mediaProductType || item.mediaType}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                            {fmtOpt(item.insights.views)}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                            {fmtOpt(item.insights.reach)}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                            {fmtOpt(item.likeCount)}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                            {fmtOpt(item.commentsCount)}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                            {fmtOpt(item.insights.saved)}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                            {fmtOpt(item.insights.shares)}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                            {fmtOpt(item.insights.totalInteractions)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        ) : null}
      </div>
    </section>
  );
}
