import { useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { GuestChannelTracker } from '../../components/dashboard/GuestChannelTracker';
import { IntegrationsConfigPanel } from '../../components/dashboard/IntegrationsConfigPanel';
import { LiveInstagramAnalyticsPanel } from '../../components/dashboard/LiveInstagramAnalyticsPanel';
import { LiveYouTubeAnalyticsPanel } from '../../components/dashboard/LiveYouTubeAnalyticsPanel';
import { OptionalOAuthCard } from '../../components/dashboard/OptionalOAuthCard';
import { useTheme } from '../../context/ThemeContext';
import { useTracking } from '../../context/TrackingContext';
import { useYouTubeOAuth } from '../../hooks/useYouTubeOAuth';

interface WorkspacePrefs {
  displayName: string;
  workspaceName: string;
  timezone: string;
  syncHourUtc: string;
  dailyAutoSync: boolean;
  backfillDays: string;
}

const PREFS_KEY = 'ca_workspace_prefs_v2';

const DEFAULT_PREFS: WorkspacePrefs = {
  displayName: 'Guest Workspace',
  workspaceName: 'CreatorPulse Studio',
  timezone: 'UTC',
  syncHourUtc: '02:00',
  dailyAutoSync: true,
  backfillDays: '90',
};

export function DashboardSettingsPage() {
  const { theme, setTheme } = useTheme();
  const { clearLocalTracking, trackingId, channels } = useTracking();
  const oauth = useYouTubeOAuth();
  const [prefs, setPrefs] = useState<WorkspacePrefs>(DEFAULT_PREFS);
  const [savedSection, setSavedSection] = useState<string | null>(null);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(PREFS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<WorkspacePrefs>;
        setPrefs((prev) => ({
          ...prev,
          displayName: parsed.displayName || prev.displayName,
          workspaceName: parsed.workspaceName || prev.workspaceName,
          timezone: parsed.timezone || prev.timezone,
          syncHourUtc: parsed.syncHourUtc || prev.syncHourUtc,
          dailyAutoSync:
            typeof parsed.dailyAutoSync === 'boolean' ? parsed.dailyAutoSync : prev.dailyAutoSync,
          backfillDays: parsed.backfillDays || prev.backfillDays,
        }));
      }
    } catch {
      // Ignore storage access errors.
    }
  }, []);

  function persist(sectionLabel: string) {
    try {
      window.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch {
      // Ignore storage errors.
    }
    setSavedSection(sectionLabel);
    window.setTimeout(() => setSavedSection(null), 2600);
  }

  return (
    <div className="space-y-8 max-w-4xl">
      <div className="space-y-1">
        <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
          Settings &amp; Privacy
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Manage guest channel tracking, optional OAuth connections, backend readiness, sync preferences, timezone, and theme. No account or password is required.
        </p>
      </div>

      {/* Guest Tracking (No Login Required) */}
      <GuestChannelTracker />

      {/* Optional OAuth Connections */}
      <OptionalOAuthCard oauth={oauth} />

      {oauth.youtubeConnected && (
        <LiveYouTubeAnalyticsPanel
          onReconnect={() => void oauth.authorize('youtube')}
          onDisconnect={() => void oauth.disconnect('youtube')}
          disconnectBusy={oauth.busyPlatform === 'youtube'}
        />
      )}

      {oauth.instagramConnected && (
        <LiveInstagramAnalyticsPanel
          onReconnect={() => void oauth.authorize('instagram')}
          onDisconnect={() => void oauth.disconnect('instagram')}
          disconnectBusy={oauth.busyPlatform === 'instagram'}
        />
      )}

      {/* Integrations & API Configuration Diagnostics */}
      <IntegrationsConfigPanel oauthStatus={oauth.status} />

      {/* Optional Local Workspace Label */}
      <section className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] space-y-5">
        <div className="space-y-1">
          <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
            Local workspace label (optional)
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Stored only in this browser. No email, password, or mandatory account is required.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <label className="space-y-1.5 text-sm">
            <span className="font-medium text-slate-900 dark:text-slate-100">Display label</span>
            <input
              type="text"
              value={prefs.displayName}
              onChange={(e) => setPrefs((p) => ({ ...p, displayName: e.target.value }))}
              className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1120] text-slate-900 dark:text-white"
            />
          </label>
          <label className="space-y-1.5 text-sm">
            <span className="font-medium text-slate-900 dark:text-slate-100">Workspace name</span>
            <input
              type="text"
              value={prefs.workspaceName}
              onChange={(e) => setPrefs((p) => ({ ...p, workspaceName: e.target.value }))}
              className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1120] text-slate-900 dark:text-white"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => persist('workspace')}
              className="px-4 py-2 text-sm font-medium rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 text-white transition-colors"
            >
              Save local label
            </button>
            {savedSection === 'workspace' && (
              <span role="status" className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                Saved in this browser
              </span>
            )}
          </div>

          {(trackingId || channels.length > 0) && (
            <button
              type="button"
              onClick={() => {
                clearLocalTracking();
                setSavedSection('cleared');
                window.setTimeout(() => setSavedSection(null), 2600);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              Clear browser tracking data
            </button>
          )}
        </div>
        {savedSection === 'cleared' && (
          <p role="status" className="text-xs text-slate-600 dark:text-slate-400">
            Local tracking key and saved channel preferences cleared from this browser.
          </p>
        )}
      </section>

      {/* Sync Settings */}
      <section className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] space-y-5">
        <div className="space-y-1">
          <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
            Sync settings
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Planned BullMQ worker schedule once Redis and official API credentials are active.
          </p>
        </div>

        <label className="flex items-center gap-3 text-sm text-slate-800 dark:text-slate-200 cursor-pointer">
          <input
            type="checkbox"
            checked={prefs.dailyAutoSync}
            onChange={(e) => setPrefs((p) => ({ ...p, dailyAutoSync: e.target.checked }))}
            className="w-4 h-4 accent-blue-700"
          />
          <span>Enable daily snapshot schedule (when backend workers are connected)</span>
        </label>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <label className="space-y-1.5 text-sm">
            <span className="font-medium text-slate-900 dark:text-slate-100">Daily sync time (UTC)</span>
            <select
              value={prefs.syncHourUtc}
              onChange={(e) => setPrefs((p) => ({ ...p, syncHourUtc: e.target.value }))}
              className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1120] text-slate-900 dark:text-white"
            >
              <option value="00:00">00:00 UTC</option>
              <option value="02:00">02:00 UTC</option>
              <option value="06:00">06:00 UTC</option>
              <option value="12:00">12:00 UTC</option>
            </select>
          </label>
          <label className="space-y-1.5 text-sm">
            <span className="font-medium text-slate-900 dark:text-slate-100">Initial backfill window</span>
            <select
              value={prefs.backfillDays}
              onChange={(e) => setPrefs((p) => ({ ...p, backfillDays: e.target.value }))}
              className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1120] text-slate-900 dark:text-white"
            >
              <option value="30">Last 30 days</option>
              <option value="90">Last 90 days</option>
              <option value="180">Last 180 days</option>
              <option value="365">Last 365 days</option>
            </select>
          </label>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => persist('sync')}
            className="px-4 py-2 text-sm font-medium rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 text-white transition-colors"
          >
            Save sync preferences
          </button>
          {savedSection === 'sync' && (
            <span role="status" className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
              Saved locally
            </span>
          )}
        </div>
      </section>

      {/* Timezone */}
      <section className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] space-y-4">
        <div className="space-y-1">
          <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
            Timezone
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Daily report boundaries align to this reporting timezone.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <select
            value={prefs.timezone}
            onChange={(e) => setPrefs((p) => ({ ...p, timezone: e.target.value }))}
            aria-label="Reporting timezone"
            className="px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1120] text-slate-900 dark:text-white"
          >
            <option value="UTC">UTC</option>
            <option value="America/New_York">America/New_York (ET)</option>
            <option value="America/Chicago">America/Chicago (CT)</option>
            <option value="America/Los_Angeles">America/Los_Angeles (PT)</option>
            <option value="Europe/London">Europe/London (GMT/BST)</option>
            <option value="Asia/Kolkata">Asia/Kolkata (IST)</option>
          </select>
          <button
            type="button"
            onClick={() => persist('timezone')}
            className="px-4 py-2 text-sm font-medium rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 text-white transition-colors"
          >
            Save timezone
          </button>
          {savedSection === 'timezone' && (
            <span role="status" className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
              Saved locally
            </span>
          )}
        </div>
      </section>

      {/* Theme Preferences */}
      <section className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] space-y-4">
        <div className="space-y-1">
          <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
            Theme preferences
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Applies immediately across public pages and dashboard views.
          </p>
        </div>

        <div
          role="group"
          aria-label="Theme preference"
          className="inline-flex items-center p-1 rounded-lg bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700"
        >
          <button
            type="button"
            onClick={() => setTheme('light')}
            className={`px-4 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              theme === 'light'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Light theme
          </button>
          <button
            type="button"
            onClick={() => setTheme('dark')}
            className={`px-4 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              theme === 'dark'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Dark theme
          </button>
        </div>
      </section>
    </div>
  );
}
