import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Instagram,
  Lock,
  RefreshCw,
  Server,
  ShieldCheck,
  Youtube,
} from 'lucide-react';
import type { OAuthStatusPayload } from '../../hooks/useYouTubeOAuth';
import { InstagramSetupGuide } from './InstagramSetupGuide';

type DiagnosticStatus =
  | 'configured'
  | 'missing'
  | 'invalid'
  | 'connected'
  | 'disconnected'
  | 'error'
  | 'optional_unset';

interface DiagnosticSectionItem {
  id: string;
  label: string;
  status: DiagnosticStatus;
  summary: string;
  actionNeeded: string;
}

interface EnvVarAuditItem {
  name: string;
  group: 'youtube' | 'instagram' | 'infrastructure';
  configured: boolean;
  valid: boolean | null;
  status: DiagnosticStatus;
  message: string;
  actionNeeded: string;
}

interface ConfigDiagnosticsPayload {
  ok: true;
  generatedAt: string;
  youtube: {
    overallStatus: DiagnosticStatus;
    connected: boolean;
    channelLabel: string | null;
    lastSyncedAt: string | null;
    items: DiagnosticSectionItem[];
  };
  instagram: {
    overallStatus: DiagnosticStatus;
    connected: boolean;
    accountLabel: string | null;
    lastSyncedAt: string | null;
    items: DiagnosticSectionItem[];
  };
  infrastructure: {
    overallStatus: DiagnosticStatus;
    items: DiagnosticSectionItem[];
  };
  envVariables: EnvVarAuditItem[];
}

interface PublicCapabilities {
  ok: boolean;
  databaseConnected: boolean;
  integrations: {
    database: { provider: string; configured: boolean };
    queue: { provider: string; configured: boolean };
    tokenEncryption: { provider: string; configured: boolean };
    youtubePublicApi: { provider: string; configured: boolean };
    youtubeOAuth: { provider: string; configured: boolean };
    instagramOAuth: { provider: string; configured: boolean };
  };
}

const STATUS_META: Record<DiagnosticStatus, { label: string; className: string }> = {
  connected: {
    label: 'Connected',
    className:
      'text-emerald-700 dark:text-emerald-400 border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30',
  },
  configured: {
    label: 'Configured',
    className:
      'text-emerald-700 dark:text-emerald-400 border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30',
  },
  disconnected: {
    label: 'Disconnected',
    className:
      'text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60',
  },
  optional_unset: {
    label: 'Optional / Unset',
    className:
      'text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60',
  },
  missing: {
    label: 'Missing',
    className:
      'text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30',
  },
  invalid: {
    label: 'Invalid',
    className:
      'text-red-700 dark:text-red-300 border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40',
  },
  error: {
    label: 'Error',
    className:
      'text-red-700 dark:text-red-300 border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40',
  },
};

function StatusLabel({ status }: { status: DiagnosticStatus }) {
  const meta = STATUS_META[status] || STATUS_META.error;
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 text-[11px] font-medium rounded border whitespace-nowrap ${meta.className}`}
    >
      {meta.label}
    </span>
  );
}

interface IntegrationsConfigPanelProps {
  oauthStatus: OAuthStatusPayload | null;
}

export function IntegrationsConfigPanel({ oauthStatus }: IntegrationsConfigPanelProps) {
  const isAuthorizedSession = Boolean(oauthStatus?.authenticated);
  const [diag, setDiag] = useState<ConfigDiagnosticsPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [publicCaps, setPublicCaps] = useState<PublicCapabilities | null>(null);
  const [capsError, setCapsError] = useState(false);

  const fetchDiagnostics = useCallback(async (verifyLive: boolean) => {
    if (verifyLive) setVerifying(true);
    else setLoading(true);
    setError(null);

    try {
      const res = await fetch(
        verifyLive ? '/api/private/config/status?verify=true' : '/api/private/config/status',
        {
          credentials: 'same-origin',
          cache: 'no-store',
        }
      );
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        setError(
          res.status === 401
            ? 'Detailed server configuration diagnostics require an authorized OAuth session.'
            : body?.error || 'Unable to load configuration diagnostics.'
        );
        return;
      }
      const data = (await res.json()) as ConfigDiagnosticsPayload;
      if (data.ok) {
        setDiag(data);
      } else {
        setError('Unable to load configuration diagnostics.');
      }
    } catch {
      setError('Network error while checking server configuration diagnostics.');
    } finally {
      setLoading(false);
      setVerifying(false);
    }
  }, []);

  useEffect(() => {
    if (isAuthorizedSession) {
      void fetchDiagnostics(false);
      return;
    }

    let cancelled = false;
    setDiag(null);
    fetch('/api/public/analytics/capabilities', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('caps_failed'))))
      .then((data: PublicCapabilities) => {
        if (!cancelled) setPublicCaps(data);
      })
      .catch(() => {
        if (!cancelled) setCapsError(true);
      });

    return () => {
      cancelled = true;
    };
  }, [isAuthorizedSession, fetchDiagnostics]);

  const checkedAt = diag?.generatedAt
    ? new Date(diag.generatedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
    : null;

  return (
    <section
      aria-label="Integrations and API Configuration"
      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] overflow-hidden"
    >
      <div className="px-6 py-5 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-blue-700 dark:text-blue-400" aria-hidden="true" />
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
              Integrations &amp; API Configuration
            </h2>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Boolean and health diagnostics only — secret values, API keys, URIs, credentials, and hostnames are never exposed.
          </p>
        </div>

        {isAuthorizedSession && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={verifying || loading}
              onClick={() => void fetchDiagnostics(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 disabled:opacity-60 text-white transition-colors whitespace-nowrap"
            >
              <CheckCircle2 className={`w-3.5 h-3.5 ${verifying ? 'animate-pulse' : ''}`} aria-hidden="true" />
              {verifying ? 'Verifying APIs...' : 'Verify live APIs'}
            </button>
            <button
              type="button"
              disabled={loading || verifying}
              onClick={() => void fetchDiagnostics(false)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 transition-colors whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
              Refresh
            </button>
          </div>
        )}
      </div>

      {!isAuthorizedSession ? (
        <div className="p-6 space-y-5">
          <div className="flex items-start gap-2.5 p-4 rounded-lg border border-blue-200 dark:border-blue-900/60 bg-blue-50/60 dark:bg-blue-950/30 text-xs text-blue-950 dark:text-blue-100">
            <Lock className="w-4 h-4 shrink-0 mt-0.5 text-blue-700 dark:text-blue-400" aria-hidden="true" />
            <p className="leading-relaxed">
              Detailed environment variable audits and live API verification probes are protected and never exposed to guests. Connect YouTube or Instagram above to unlock your authorized session diagnostics.
            </p>
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 divide-y divide-slate-200 dark:divide-slate-800 text-xs">
            <div className="px-4 py-3 bg-slate-50 dark:bg-[#080D1A] font-semibold text-slate-900 dark:text-slate-100">
              Public service readiness overview
            </div>
            {capsError ? (
              <p className="px-4 py-3 text-slate-600 dark:text-slate-400">
                Unable to load public readiness summary right now.
              </p>
            ) : !publicCaps ? (
              <p className="px-4 py-3 text-slate-500 dark:text-slate-400">
                Checking public readiness...
              </p>
            ) : (
              [
                {
                  label: publicCaps.integrations.database.provider,
                  status: (publicCaps.databaseConnected
                    ? 'connected'
                    : publicCaps.integrations.database.configured
                      ? 'error'
                      : 'missing') as DiagnosticStatus,
                },
                {
                  label: publicCaps.integrations.queue.provider,
                  status: (publicCaps.integrations.queue.configured
                    ? 'configured'
                    : 'optional_unset') as DiagnosticStatus,
                },
                {
                  label: publicCaps.integrations.tokenEncryption.provider,
                  status: (publicCaps.integrations.tokenEncryption.configured
                    ? 'configured'
                    : 'missing') as DiagnosticStatus,
                },
                {
                  label: publicCaps.integrations.youtubeOAuth.provider,
                  status: (publicCaps.integrations.youtubeOAuth.configured
                    ? 'configured'
                    : 'missing') as DiagnosticStatus,
                },
                {
                  label: publicCaps.integrations.instagramOAuth.provider,
                  status: (publicCaps.integrations.instagramOAuth.configured
                    ? 'configured'
                    : 'missing') as DiagnosticStatus,
                },
              ].map((row) => (
                <div key={row.label} className="px-4 py-3 flex items-center justify-between gap-3">
                  <span className="font-medium text-slate-800 dark:text-slate-200">{row.label}</span>
                  <StatusLabel status={row.status} />
                </div>
              ))
            )}
          </div>

          <InstagramSetupGuide
            configured={Boolean(publicCaps?.integrations.instagramOAuth.configured || oauthStatus?.platforms.instagram.configured)}
            connected={Boolean(oauthStatus?.platforms.instagram.connected)}
          />
        </div>
      ) : loading && !diag ? (
        <p className="p-6 text-xs text-slate-500 dark:text-slate-400">
          Loading protected configuration diagnostics...
        </p>
      ) : error && !diag ? (
        <div className="p-6 flex items-start gap-2.5 text-xs text-red-700 dark:text-red-300">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{error}</span>
        </div>
      ) : diag ? (
        <div className="p-6 space-y-6">
          {error && (
            <div className="flex items-start gap-2 p-3 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-xs text-red-800 dark:text-red-200">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          {checkedAt && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Last checked: {checkedAt}
            </p>
          )}

          <div className="grid grid-cols-1 gap-6">
            <DiagnosticSectionCard
              icon={<Youtube className="w-4 h-4 text-red-600 dark:text-red-400" aria-hidden="true" />}
              title="YouTube Integration"
              overallStatus={diag.youtube.overallStatus}
              items={diag.youtube.items}
            />

            <DiagnosticSectionCard
              icon={<Instagram className="w-4 h-4 text-fuchsia-700 dark:text-fuchsia-400" aria-hidden="true" />}
              title="Instagram Integration (Meta Graph API v21.0)"
              overallStatus={diag.instagram.overallStatus}
              items={diag.instagram.items}
            />

            {!diag.instagram.connected && (
              <InstagramSetupGuide
                configured={diag.instagram.overallStatus !== 'missing' && diag.instagram.overallStatus !== 'error'}
                connected={diag.instagram.connected}
              />
            )}

            <DiagnosticSectionCard
              icon={<Server className="w-4 h-4 text-blue-700 dark:text-blue-400" aria-hidden="true" />}
              title="Backend Infrastructure"
              overallStatus={diag.infrastructure.overallStatus}
              items={diag.infrastructure.items}
            />
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#080D1A]">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Environment variable audit ({diag.envVariables.length})
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Presence and format validation only — no values, prefixes, lengths, URIs, or secrets are ever returned.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-900/60 text-slate-600 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-4 font-medium whitespace-nowrap">Variable</th>
                    <th className="py-2.5 px-4 font-medium whitespace-nowrap">Status</th>
                    <th className="py-2.5 px-4 font-medium">Explanation</th>
                    <th className="py-2.5 px-4 font-medium">Action needed</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {diag.envVariables.map((envItem) => (
                    <tr key={envItem.name} className="hover:bg-slate-50 dark:hover:bg-slate-900/40 align-top">
                      <td className="py-2.5 px-4 font-mono text-[11px] font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        {envItem.name}
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <StatusLabel status={envItem.status} />
                      </td>
                      <td className="py-2.5 px-4 text-slate-700 dark:text-slate-300 leading-relaxed">
                        {envItem.message}
                      </td>
                      <td className="py-2.5 px-4 text-slate-600 dark:text-slate-400 leading-relaxed">
                        {envItem.actionNeeded}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}

function DiagnosticSectionCard({
  icon,
  title,
  overallStatus,
  items,
}: {
  icon: React.ReactNode;
  title: string;
  overallStatus: DiagnosticStatus;
  items: DiagnosticSectionItem[];
}) {
  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
      <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#080D1A] flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          {icon}
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">{title}</h3>
        </div>
        <StatusLabel status={overallStatus} />
      </div>
      <div className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
        {items.map((item) => (
          <div
            key={item.id}
            className="px-5 py-3.5 flex flex-col md:flex-row md:items-start justify-between gap-3"
          >
            <div className="space-y-1 min-w-0">
              <p className="font-semibold text-slate-900 dark:text-slate-100">{item.label}</p>
              <p className="text-slate-600 dark:text-slate-300 leading-relaxed">{item.summary}</p>
              {item.actionNeeded !== 'No action needed.' && (
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Action: {item.actionNeeded}
                </p>
              )}
            </div>
            <div className="shrink-0">
              <StatusLabel status={item.status} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
