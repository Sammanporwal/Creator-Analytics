import { useState } from 'react';
import { AlertCircle, CheckCircle2, Instagram, Lock, RefreshCw, ShieldCheck, Unplug, Youtube } from 'lucide-react';
import { type OAuthFeedbackTone, type PlatformOAuthStatus, useYouTubeOAuth } from '../../hooks/useYouTubeOAuth';

function feedbackClasses(tone: OAuthFeedbackTone): string {
  if (tone === 'success') {
    return 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200';
  }
  if (tone === 'error') {
    return 'border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 text-red-900 dark:text-red-200';
  }
  return 'border-blue-200 dark:border-blue-900/60 bg-blue-50 dark:bg-blue-950/40 text-blue-900 dark:text-blue-200';
}

export type YouTubeOAuthState = ReturnType<typeof useYouTubeOAuth>;

export function OptionalOAuthCard({ oauth }: { oauth?: YouTubeOAuthState }) {
  if (oauth) {
    return <OptionalOAuthCardContent oauth={oauth} />;
  }
  return <StandaloneOptionalOAuthCard />;
}

function StandaloneOptionalOAuthCard() {
  const oauth = useYouTubeOAuth();
  return <OptionalOAuthCardContent oauth={oauth} />;
}

function OptionalOAuthCardContent({ oauth }: { oauth: YouTubeOAuthState }) {
  const {
    status,
    loading,
    loadError,
    feedback,
    feedbackTone,
    busyPlatform,
    refresh,
    authorize,
    disconnect,
  } = oauth;
  const [expandedScopes, setExpandedScopes] = useState<'youtube' | 'instagram' | null>('youtube');

  const platformEntries: Array<{ key: 'youtube' | 'instagram'; data: PlatformOAuthStatus }> = status
    ? [
        { key: 'youtube', data: status.platforms.youtube },
        { key: 'instagram', data: status.platforms.instagram },
      ]
    : [];

  return (
    <section
      aria-label="Connect Account for Advanced Analytics"
      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] overflow-hidden"
    >
      <div className="px-6 py-5 border-b border-slate-200 dark:border-slate-800 space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <Lock className="w-4 h-4 text-blue-700 dark:text-blue-400" aria-hidden="true" />
          <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
            Connect Account for Advanced Analytics
          </h2>
          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            · Completely Optional · No Account Required
          </span>
        </div>
        <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed max-w-3xl">
          Connect only if you want authorized private metrics (such as YouTube watch time, subscriber gains/losses, or Instagram professional insights). CreatorPulse uses official authorization pages, requests read-only permissions only, and never asks for your social media password.
        </p>
      </div>

      {feedback && (
        <div
          role="status"
          className={`mx-6 mt-4 px-4 py-3 rounded-lg border text-xs leading-relaxed flex items-start gap-2 ${feedbackClasses(feedbackTone)}`}
        >
          {feedbackTone === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          ) : feedbackTone === 'error' ? (
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          ) : null}
          <span>{feedback}</span>
        </div>
      )}

      <div className="divide-y divide-slate-200 dark:divide-slate-800">
        {loadError && !status ? (
          <div className="px-6 py-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2 text-xs text-red-700 dark:text-red-300">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{loadError}</span>
            </div>
            <button
              type="button"
              onClick={() => void refresh()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors self-start sm:self-auto whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              Retry
            </button>
          </div>
        ) : !status ? (
          <p className="px-6 py-5 text-xs text-slate-500 dark:text-slate-400">
            {loading ? 'Checking optional OAuth server readiness...' : 'Status unavailable.'}
          </p>
        ) : (
          platformEntries.map(({ key, data }) => {
            const isOpen = expandedScopes === key;
            return (
              <div key={key} className="px-6 py-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                  <div className="flex items-start gap-3">
                    <div className="w-9 h-9 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0 mt-0.5">
                      {key === 'youtube' ? (
                        <Youtube className="w-4 h-4 text-red-600 dark:text-red-400" aria-hidden="true" />
                      ) : (
                        <Instagram
                          className="w-4 h-4 text-fuchsia-700 dark:text-fuchsia-400"
                          aria-hidden="true"
                        />
                      )}
                    </div>
                    <div className="space-y-1">
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                        {data.providerName}
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {data.accountRequirement}
                      </p>
                      <p className="text-xs text-slate-600 dark:text-slate-300">
                        {data.connected
                          ? key === 'youtube' && data.activeConnection?.analyticsPermissionGranted === false
                            ? `Connected: ${data.activeConnection?.accountLabel} · Analytics permission not granted`
                            : `Connected: ${data.activeConnection?.accountLabel}`
                          : data.configured
                            ? key === 'youtube'
                              ? 'Ready to connect via official Google OAuth (read-only)'
                              : 'Ready to connect via official Meta Unified Login (read-only)'
                            : 'Not configured on this server yet · Continue using Public Analytics'}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setExpandedScopes(isOpen ? null : key)}
                      className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                    >
                      {isOpen ? 'Hide permissions' : 'View permissions'}
                    </button>

                    {data.connected ? (
                      <button
                        type="button"
                        disabled={busyPlatform === key}
                        onClick={() => void disconnect(key)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/40 disabled:opacity-60 transition-colors whitespace-nowrap"
                      >
                        <Unplug className="w-3.5 h-3.5" aria-hidden="true" />
                        Disconnect &amp; revoke
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={busyPlatform === key}
                        onClick={() => void authorize(key)}
                        className="px-3.5 py-1.5 text-xs font-medium rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 disabled:opacity-60 text-white transition-colors whitespace-nowrap"
                      >
                        {busyPlatform === key
                          ? 'Connecting...'
                          : `Connect ${key === 'youtube' ? 'YouTube' : 'Instagram'}`}
                      </button>
                    )}
                  </div>
                </div>

                {isOpen && (
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#080D1A] p-4 space-y-2.5">
                    <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
                      <ShieldCheck className="w-4 h-4 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
                      Read-only permissions requested before authorization
                    </div>
                    <ul className="space-y-1.5 text-xs text-slate-600 dark:text-slate-400">
                      {data.scopes.map((sc) => (
                        <li key={sc.scope} className="flex flex-col sm:flex-row sm:items-baseline gap-1 sm:gap-2">
                          <span className="font-mono text-[11px] text-slate-800 dark:text-slate-200 break-all">
                            {sc.scope}
                          </span>
                          <span className="hidden sm:inline text-slate-400">—</span>
                          <span>{sc.label}</span>
                        </li>
                      ))}
                    </ul>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 pt-1">
                      {key === 'youtube'
                        ? 'You can disconnect and revoke access at any time from Settings or directly in your Google account security controls.'
                        : 'Disconnecting deletes your encrypted token from CreatorPulse immediately; to remove access completely on Meta, revoke CreatorPulse under Meta Settings → Business Integrations.'}{' '}
                      Tokens are encrypted server-side with AES-256-GCM and never exposed to the browser.
                    </p>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}

interface YouTubeConnectBannerProps {
  onViewLive?: () => void;
  oauth: ReturnType<typeof useYouTubeOAuth>;
}

/**
 * Compact, non-intrusive optional YouTube connection bar shown directly on the
 * public Overview Dashboard and YouTube Analytics pages without requiring registration.
 */
export function YouTubeConnectBanner({ onViewLive, oauth }: YouTubeConnectBannerProps) {
  const { status, loadError, feedback, feedbackTone, busyPlatform, refresh, authorize, disconnect } = oauth;
  const youtube = status?.platforms.youtube;

  return (
    <section
      aria-label="Optional YouTube connection"
      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] p-4 sm:p-5 space-y-3"
    >
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-9 h-9 rounded-lg bg-red-50 dark:bg-red-950/40 flex items-center justify-center shrink-0 mt-0.5">
            <Youtube className="w-4 h-4 text-red-600 dark:text-red-400" aria-hidden="true" />
          </div>
          <div className="space-y-0.5 min-w-0">
            <p className="text-sm font-semibold text-slate-900 dark:text-white">
              {youtube?.connected
                ? `Connected: ${youtube.activeConnection?.accountLabel || 'YouTube Channel'}`
                : 'Connect YouTube for live channel analytics'}
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              {youtube?.connected
                ? youtube.activeConnection?.analyticsPermissionGranted === false
                  ? 'Connected with basic channel read access. Reconnect to grant YouTube Analytics permission for watch time and subscriber changes.'
                  : 'Authorized via read-only Google OAuth. No CreatorPulse password required — disconnect anytime.'
                : loadError
                  ? loadError
                  : 'Completely optional · No account or registration required. Continue using Guest Mode anytime, or connect read-only via official Google OAuth to view your real watch time, views, and subscriber changes.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {loadError && !status ? (
            <button
              type="button"
              onClick={() => void refresh()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              Retry status
            </button>
          ) : youtube?.connected ? (
            <>
              {onViewLive && (
                <button
                  type="button"
                  onClick={onViewLive}
                  className="px-3.5 py-2 text-xs font-medium rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white transition-colors whitespace-nowrap"
                >
                  View live analytics
                </button>
              )}
              <button
                type="button"
                disabled={busyPlatform === 'youtube'}
                onClick={() => void disconnect('youtube')}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/40 disabled:opacity-60 transition-colors whitespace-nowrap"
              >
                <Unplug className="w-3.5 h-3.5" aria-hidden="true" />
                Disconnect
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={busyPlatform === 'youtube'}
              onClick={() => void authorize('youtube')}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 disabled:opacity-60 text-white transition-colors whitespace-nowrap"
            >
              <Youtube className="w-3.5 h-3.5" aria-hidden="true" />
              {busyPlatform === 'youtube' ? 'Connecting...' : 'Connect YouTube'}
            </button>
          )}
        </div>
      </div>

      {feedback && (
        <div
          role="status"
          className={`px-3.5 py-2.5 rounded-lg border text-xs leading-relaxed flex items-start gap-2 ${feedbackClasses(feedbackTone)}`}
        >
          {feedbackTone === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          ) : feedbackTone === 'error' ? (
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          ) : null}
          <span>{feedback}</span>
        </div>
      )}
    </section>
  );
}

interface InstagramConnectBannerProps {
  onViewLive?: () => void;
  oauth: ReturnType<typeof useYouTubeOAuth>;
}

/**
 * Compact optional Instagram Professional connection bar via official Meta Instagram API with Unified Login.
 * Honestly displays Not Configured when META_APP_ID / META_APP_SECRET / META_LOGIN_CONFIG_ID are absent.
 */
export function InstagramConnectBanner({ onViewLive, oauth }: InstagramConnectBannerProps) {
  const { status, loadError, feedback, feedbackTone, busyPlatform, refresh, authorize, disconnect } = oauth;
  const instagram = status?.platforms.instagram;
  const isConfigured = Boolean(instagram?.configured);

  return (
    <section
      aria-label="Optional Instagram connection"
      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] p-4 sm:p-5 space-y-3"
    >
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-9 h-9 rounded-lg bg-fuchsia-50 dark:bg-fuchsia-950/40 flex items-center justify-center shrink-0 mt-0.5">
            <Instagram className="w-4 h-4 text-fuchsia-700 dark:text-fuchsia-400" aria-hidden="true" />
          </div>
          <div className="space-y-0.5 min-w-0">
            <p className="text-sm font-semibold text-slate-900 dark:text-white">
              {instagram?.connected
                ? `Connected: ${instagram.activeConnection?.accountLabel || 'Instagram Professional Account'}`
                : isConfigured
                  ? 'Connect Instagram Professional account for live insights'
                  : 'Instagram Unified Login · Not configured'}
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              {instagram?.connected
                ? instagram.activeConnection?.analyticsPermissionGranted === false
                  ? 'Connected with basic profile read access. Reconnect once instagram_manage_insights is granted for insights.'
                  : 'Authorized via Meta Instagram API with Unified Login (read-only). No Facebook Page required.'
                : loadError
                  ? loadError
                  : isConfigured
                    ? 'Authorize an Instagram Professional account through a Meta Business Portfolio (read-only, no Facebook Page required).'
                    : 'META_APP_ID, META_APP_SECRET, and META_LOGIN_CONFIG_ID are not configured on this server yet. No scraping or fake data is used. Add official Meta Unified Login credentials in Render to enable live insights.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {loadError && !status ? (
            <button
              type="button"
              onClick={() => void refresh()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              Retry status
            </button>
          ) : instagram?.connected ? (
            <>
              {onViewLive && (
                <button
                  type="button"
                  onClick={onViewLive}
                  className="px-3.5 py-2 text-xs font-medium rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white transition-colors whitespace-nowrap"
                >
                  View live insights
                </button>
              )}
              <button
                type="button"
                disabled={busyPlatform === 'instagram'}
                onClick={() => void disconnect('instagram')}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/40 disabled:opacity-60 transition-colors whitespace-nowrap"
              >
                <Unplug className="w-3.5 h-3.5" aria-hidden="true" />
                Disconnect
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={busyPlatform === 'instagram' || !isConfigured}
              onClick={() => void authorize('instagram')}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-fuchsia-700 hover:bg-fuchsia-800 dark:bg-fuchsia-600 dark:hover:bg-fuchsia-500 disabled:opacity-50 disabled:cursor-not-allowed text-white transition-colors whitespace-nowrap"
            >
              <Instagram className="w-3.5 h-3.5" aria-hidden="true" />
              {busyPlatform === 'instagram'
                ? 'Connecting...'
                : isConfigured
                  ? 'Connect Instagram'
                  : 'Not configured'}
            </button>
          )}
        </div>
      </div>

      {feedback && (
        <div
          role="status"
          className={`px-3.5 py-2.5 rounded-lg border text-xs leading-relaxed flex items-start gap-2 ${feedbackClasses(feedbackTone)}`}
        >
          {feedbackTone === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          ) : feedbackTone === 'error' ? (
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          ) : null}
          <span>{feedback}</span>
        </div>
      )}
    </section>
  );
}

