import { useCallback, useEffect, useRef, useState } from 'react';

export interface OAuthScopeDescriptor {
  scope: string;
  label: string;
  readOnly: boolean;
}

export interface PlatformOAuthStatus {
  providerName: string;
  accountRequirement: string;
  callbackPath: string;
  scopes: OAuthScopeDescriptor[];
  configured: boolean;
  credentialsPresent: boolean;
  connected: boolean;
  reauthRequired?: boolean;
  status?: 'connected' | 'disconnected' | 'reauth_required';
  reauthReason?: string;
  activeConnection: {
    accountLabel: string;
    scopes: string[];
    status: string;
    analyticsPermissionGranted?: boolean;
    lastRefreshedAt?: string | null;
    lastSyncedAt?: string | null;
  } | null;
}

export interface OAuthStatusPayload {
  ok: boolean;
  optional: boolean;
  authenticated?: boolean;
  tokenEncryptionConfigured: boolean;
  platforms: {
    youtube: PlatformOAuthStatus;
    instagram: PlatformOAuthStatus;
  };
}

export type OAuthPlatformKey = 'youtube' | 'instagram';
export type OAuthFeedbackTone = 'info' | 'success' | 'error';

const OAUTH_ERROR_MESSAGES: Record<string, string> = {
  access_denied:
    'Google authorization was cancelled. You can continue using Public Analytics without connecting.',
  state_replayed_or_expired:
    'This authorization request expired or was already used. Please click Connect YouTube to try again.',
  invalid_state:
    'Authorization state check failed. Please restart the connection from the dashboard.',
  nonce_mismatch:
    'Your browser did not return the authorization binding cookie. Ensure cookies are enabled for this site and try again.',
  session_mismatch:
    'Your active session changed during authorization. Please restart the connection from this tab.',
  token_exchange_failed:
    'Google rejected the authorization code exchange. Please try again, and if this persists verify your Google OAuth credentials and redirect URI.',
  missing_required_scope:
    'Required read-only YouTube channel permission was not granted. Please try again and allow read-only YouTube access.',
  channel_not_found:
    'No YouTube channel was found on the selected Google account.',
  instagram_account_not_found:
    'No Instagram Professional account was assigned in your Meta Business Portfolio during Unified Login. Select a Business Portfolio and assign your Creator or Business Instagram account.',
  unsupported_account_type:
    'Only Instagram Creator and Business (Professional) accounts are supported by Meta for analytics. Switch your account to Professional in Instagram settings and try again.',
  reauth_required:
    'Your previous Instagram connection used an older token format that cannot be reused with Meta Unified Login. Please reconnect.',
  permission_denied:
    'The provider denied read-only API access for this account or project.',
  quota_exceeded:
    'API quota limit was reached. Please wait and try again later.',
  not_configured:
    'OAuth credentials are not configured on this server yet.',
  server_unavailable:
    'Unable to store your connection securely right now. Please try again shortly.',
  invalid_callback:
    'Invalid authorization callback parameters. Please restart the connection.',
  provider_error:
    'The authorization provider could not complete sign-in. Please try again.',
  auth_failed:
    'Unable to complete authorization right now. Please try again.',
};

export function mapOAuthErrorCodeToMessage(errorCode: string): string {
  return Object.prototype.hasOwnProperty.call(OAUTH_ERROR_MESSAGES, errorCode)
    ? OAUTH_ERROR_MESSAGES[errorCode]
    : 'Authorization could not be completed safely. Please try again.';
}

export function useYouTubeOAuth() {
  const [status, setStatus] = useState<OAuthStatusPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [feedbackTone, setFeedbackTone] = useState<OAuthFeedbackTone>('info');
  const [busyPlatform, setBusyPlatform] = useState<OAuthPlatformKey | null>(null);

  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const stopPopupPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch('/api/private/oauth/status', {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      if (!res.ok) {
        setLoadError(
          res.status === 503
            ? 'Connection status is temporarily unavailable. You can continue using Public Analytics and retry shortly.'
            : 'Unable to check OAuth connection readiness right now.'
        );
        return;
      }
      const data = (await res.json()) as OAuthStatusPayload;
      if (data.ok) {
        setStatus(data);
        setLoadError(null);
      } else {
        setLoadError('Unable to check OAuth connection readiness right now.');
      }
    } catch {
      setLoadError('Network error while checking OAuth connection readiness.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();

    const params = new URLSearchParams(window.location.search);
    const connected = params.get('connected');
    const oauthError = params.get('oauth_error');
    if (connected === 'youtube' || connected === 'instagram') {
      setFeedbackTone('success');
      setFeedback(
        connected === 'instagram'
          ? 'Instagram Professional account connected. Read-only access is now active.'
          : 'YouTube channel connected. Read-only access is now active.'
      );
      params.delete('connected');
      const next = params.toString();
      window.history.replaceState({}, '', `${window.location.pathname}${next ? `?${next}` : ''}`);
    } else if (oauthError) {
      setFeedbackTone('error');
      setFeedback(mapOAuthErrorCodeToMessage(oauthError));
      params.delete('oauth_error');
      const next = params.toString();
      window.history.replaceState({}, '', `${window.location.pathname}${next ? `?${next}` : ''}`);
    }

    const onMessage = (event: MessageEvent) => {
      // Strictly validate both origin and exact popup window reference.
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
        setFeedbackTone('success');
        setFeedback(
          data.platform === 'instagram'
            ? 'Instagram Professional account connected. Read-only access is now active.'
            : 'YouTube channel connected. Read-only access is now active.'
        );
        void refresh();
      } else {
        setFeedbackTone('error');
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
  }, [refresh, stopPopupPolling]);

  const authorize = useCallback(
    async (platform: OAuthPlatformKey) => {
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
            setFeedbackTone('error');
            setFeedback(
              'Popup window was blocked by your browser. Please allow popups for this site and try again.'
            );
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
              void refresh();
            }
          }, 600);
          return;
        }

        setFeedbackTone(res.status === 501 ? 'info' : 'error');
        setFeedback(
          data.error ||
            'Optional OAuth is not active on this server yet. You can continue using Public Analytics without connecting.'
        );
        setBusyPlatform(null);
      } catch {
        setFeedbackTone('error');
        setFeedback('Unable to reach the authorization endpoint right now.');
        setBusyPlatform(null);
      }
    },
    [refresh, stopPopupPolling]
  );

  const disconnect = useCallback(
    async (platform: OAuthPlatformKey) => {
      setBusyPlatform(platform);
      setFeedback(null);
      try {
        const res = await fetch(`/api/private/oauth/${platform}/disconnect`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'X-Requested-With': 'CreatorPulse' },
        });
        const data = (await res.json()) as { ok: boolean; note?: string; error?: string };
        setFeedbackTone(res.ok && data.ok ? 'info' : 'error');
        setFeedback(data.note || data.error || 'Disconnected.');
        await refresh();
      } catch {
        setFeedbackTone('error');
        setFeedback('Unable to revoke authorization right now.');
      } finally {
        setBusyPlatform(null);
      }
    },
    [refresh]
  );

  return {
    status,
    loading,
    loadError,
    feedback,
    feedbackTone,
    busyPlatform,
    refresh,
    authorize,
    disconnect,
    youtubeConnected: Boolean(status?.platforms.youtube.connected),
    youtubeConfigured: Boolean(status?.platforms.youtube.configured),
    instagramConnected: Boolean(status?.platforms.instagram.connected),
    instagramConfigured: Boolean(status?.platforms.instagram.configured),
  };
}
