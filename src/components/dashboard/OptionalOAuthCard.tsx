import { useCallback, useEffect, useRef, useState } from 'react';
import { Instagram, Lock, ShieldCheck, Unplug, Youtube } from 'lucide-react';

interface ScopeDescriptor {
  scope: string;
  label: string;
  readOnly: boolean;
}

interface PlatformOAuthStatus {
  providerName: string;
  accountRequirement: string;
  callbackPath: string;
  scopes: ScopeDescriptor[];
  configured: boolean;
  credentialsPresent: boolean;
  connected: boolean;
  activeConnection: {
    accountLabel: string;
    scopes: string[];
    status: string;
    analyticsPermissionGranted?: boolean;
    lastRefreshedAt?: string | null;
    lastSyncedAt?: string | null;
  } | null;
}

interface OAuthStatusPayload {
  ok: boolean;
  optional: boolean;
  authenticated?: boolean;
  tokenEncryptionConfigured: boolean;
  platforms: {
    youtube: PlatformOAuthStatus;
    instagram: PlatformOAuthStatus;
  };
}

export function OptionalOAuthCard() {
  const [status, setStatus] = useState<OAuthStatusPayload | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [busyPlatform, setBusyPlatform] = useState<'youtube' | 'instagram' | null>(null);
  const [expandedScopes, setExpandedScopes] = useState<'youtube' | 'instagram' | null>('youtube');
  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const stopPopupPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const refreshStatus = useCallback(async () => {
    try {
      const r = await fetch('/api/private/oauth/status', { credentials: 'same-origin' });
      if (!r.ok) throw new Error('status failed');
      const data = (await r.json()) as OAuthStatusPayload;
      if (data.ok) setStatus(data);
    } catch {
      setStatus(null);
    }
  }, []);

  useEffect(() => {
    void refreshStatus();

    const params = new URLSearchParams(window.location.search);
    const connected = params.get('connected');
    const oauthError = params.get('oauth_error');
    if (connected === 'youtube') {
      setFeedback('YouTube channel connected. Read-only access is now active.');
      params.delete('connected');
      const next = params.toString();
      window.history.replaceState({}, '', `${window.location.pathname}${next ? `?${next}` : ''}`);
    } else if (oauthError) {
      setFeedback(
        oauthError === 'access_denied'
          ? 'Google authorization was cancelled. You can continue using Public Analytics without connecting.'
          : 'Authorization could not be completed. Please try again.'
      );
      params.delete('oauth_error');
      const next = params.toString();
      window.history.replaceState({}, '', `${window.location.pathname}${next ? `?${next}` : ''}`);
    }

    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (!popupRef.current || event.source !== popupRef.current) return;
      const data = event.data as { type?: string; platform?: string; message?: string } | null;
      if (!data || (data.type !== 'OAUTH_AUTH_SUCCESS' && data.type !== 'OAUTH_AUTH_ERROR')) {
        return;
      }

      stopPopupPolling();
      popupRef.current = null;
      setBusyPlatform(null);

      if (data.type === 'OAUTH_AUTH_SUCCESS') {
        setFeedback('YouTube channel connected. Read-only access is now active.');
        void refreshStatus();
      } else {
        setFeedback(
          typeof data.message === 'string' && data.message.trim()
            ? data.message
            : 'Authorization could not be completed. Please try again.'
        );
      }
    };

    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
      stopPopupPolling();
    };
  }, [refreshStatus, stopPopupPolling]);

  async function handleAuthorize(platform: 'youtube' | 'instagram') {
    setBusyPlatform(platform);
    setFeedback(null);
    try {
      const res = await fetch(`/api/private/oauth/${platform}/authorize`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'X-Requested-With': 'CreatorPulse' },
      });
      const data = (await res.json()) as {
        ok: boolean;
        authorizationUrl?: string;
        error?: string;
      };

      if (res.ok && data.ok && data.authorizationUrl) {
        const popup = window.open(
          data.authorizationUrl,
          `creatorpulse_oauth_${platform}`,
          'width=560,height=680,menubar=no,toolbar=no,status=no,resizable=yes,scrollbars=yes'
        );
        if (!popup) {
          setFeedback('Popup window was blocked by your browser. Please allow popups for this site and try again.');
          setBusyPlatform(null);
          return;
        }
        popupRef.current = popup;
        stopPopupPolling();
        pollTimerRef.current = window.setInterval(() => {
          if (!popupRef.current || popupRef.current.closed) {
            stopPopupPolling();
            popupRef.current = null;
            setBusyPlatform(null);
            void refreshStatus();
          }
        }, 600);
        return;
      }

      setFeedback(
        data.error ||
          'Optional OAuth is not active on this server yet. You can continue using Public Analytics without connecting.'
      );
      setBusyPlatform(null);
    } catch {
      setFeedback('Unable to reach the authorization endpoint right now.');
      setBusyPlatform(null);
    }
  }

  async function handleDisconnect(platform: 'youtube' | 'instagram') {
    setBusyPlatform(platform);
    setFeedback(null);
    try {
      const res = await fetch(`/api/private/oauth/${platform}/disconnect`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'X-Requested-With': 'CreatorPulse' },
      });
      const data = (await res.json()) as { ok: boolean; note?: string; error?: string };
      setFeedback(data.note || data.error || 'Disconnected.');
      await refreshStatus();
    } catch {
      setFeedback('Unable to revoke authorization right now.');
    } finally {
      setBusyPlatform(null);
    }
  }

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
            · Completely Optional
          </span>
        </div>
        <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed max-w-3xl">
          Connect only if you want authorized private metrics (such as YouTube watch time, subscriber gains/losses, or Instagram professional insights). CreatorPulse uses official authorization pages, requests read-only permissions only, and never asks for your social media password.
        </p>
      </div>

      {feedback && (
        <div
          role="status"
          className="mx-6 mt-4 px-4 py-3 rounded-lg border border-blue-200 dark:border-blue-900/60 bg-blue-50 dark:bg-blue-950/40 text-xs text-blue-900 dark:text-blue-200 leading-relaxed"
        >
          {feedback}
        </div>
      )}

      <div className="divide-y divide-slate-200 dark:divide-slate-800">
        {!status ? (
          <p className="px-6 py-5 text-xs text-slate-500 dark:text-slate-400">
            Checking optional OAuth server readiness...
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
                              : 'Server credentials present · Live OAuth callback exchange not yet active'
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
                        onClick={() => void handleDisconnect(key)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors whitespace-nowrap"
                      >
                        <Unplug className="w-3.5 h-3.5" aria-hidden="true" />
                        Disconnect &amp; revoke
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={busyPlatform === key}
                        onClick={() => void handleAuthorize(key)}
                        className="px-3.5 py-1.5 text-xs font-medium rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 disabled:opacity-60 text-white transition-colors whitespace-nowrap"
                      >
                        {busyPlatform === key ? 'Checking...' : `Connect ${key === 'youtube' ? 'YouTube' : 'Instagram'}`}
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
                      You can disconnect and revoke access at any time from Settings or directly in your {key === 'youtube' ? 'Google' : 'Meta'} account security controls. Tokens are encrypted server-side with AES-256-GCM and never exposed to the browser.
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
