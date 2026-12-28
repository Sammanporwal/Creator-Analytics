import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  isValidTrackingIdFormat,
  parseChannelInput,
  type SupportedPlatform,
} from '../shared/channelInput';

export type DashboardDataMode = 'demo' | 'public' | 'connected';

export interface TrackedChannelItem {
  id: string;
  platform: SupportedPlatform;
  normalizedHandle: string;
  canonicalUrl: string;
  displayName: string;
  accessMode: 'public' | 'connected';
  syncStatus: 'pending' | 'active' | 'paused' | 'error';
  trackingStartedAt: string;
  lastSyncedAt: string | null;
}

interface TrackingContextValue {
  trackingId: string | null;
  storageBackend: 'mongodb' | 'browser_only';
  channels: TrackedChannelItem[];
  dataMode: DashboardDataMode;
  setDataMode: (mode: DashboardDataMode) => void;
  selectedChannelId: string | null;
  setSelectedChannelId: (id: string | null) => void;
  loading: boolean;
  error: string | null;
  clearError: () => void;
  addChannel: (
    platform: SupportedPlatform,
    rawInput: string
  ) => Promise<{ ok: boolean; message: string; channel?: TrackedChannelItem }>;
  removeChannel: (channelId: string) => Promise<{ ok: boolean; message: string }>;
  ensureTrackingId: () => Promise<string | null>;
  buildRestoreLink: () => string | null;
  clearLocalTracking: () => void;
  refreshChannels: () => Promise<void>;
}

const TRACKING_ID_STORAGE_KEY = 'cp_tracking_id_v1';
const CHANNELS_STORAGE_KEY = 'cp_guest_channels_v1';
const DATA_MODE_STORAGE_KEY = 'cp_data_mode_v1';

const TrackingContext = createContext<TrackingContextValue | null>(null);

function generateClientFallbackId(): string {
  const bytes = new Uint8Array(32);
  window.crypto.getRandomValues(bytes);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  const b64 = window
    .btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  return `cp_${b64}`;
}

function readStoredChannels(): TrackedChannelItem[] {
  try {
    const raw = window.localStorage.getItem(CHANNELS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeStoredChannels(items: TrackedChannelItem[]) {
  try {
    window.localStorage.setItem(CHANNELS_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota or privacy-mode errors.
  }
}

function readStoredTrackingId(): string | null {
  try {
    const raw = window.localStorage.getItem(TRACKING_ID_STORAGE_KEY);
    return isValidTrackingIdFormat(raw) ? raw : null;
  } catch {
    return null;
  }
}

function writeStoredTrackingId(id: string | null) {
  try {
    if (id) window.localStorage.setItem(TRACKING_ID_STORAGE_KEY, id);
    else window.localStorage.removeItem(TRACKING_ID_STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
}

export function TrackingProvider({ children }: { children: ReactNode }) {
  const [trackingId, setTrackingId] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    // Support private hash-fragment restore link (#track=cp_...) without sending it in HTTP URLs.
    const hash = window.location.hash || '';
    if (hash.startsWith('#track=')) {
      const candidate = decodeURIComponent(hash.slice('#track='.length).trim());
      if (isValidTrackingIdFormat(candidate)) {
        writeStoredTrackingId(candidate);
        // Strip tracking key from address bar immediately to avoid shoulder-surfing / history leaks.
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
        return candidate;
      }
    }
    return readStoredTrackingId();
  });

  const [channels, setChannels] = useState<TrackedChannelItem[]>(() =>
    typeof window !== 'undefined' ? readStoredChannels() : []
  );
  const [storageBackend, setStorageBackend] = useState<'mongodb' | 'browser_only'>('browser_only');
  const [dataMode, setDataModeState] = useState<DashboardDataMode>(() => {
    if (typeof window === 'undefined') return 'demo';
    try {
      const saved = window.localStorage.getItem(DATA_MODE_STORAGE_KEY);
      if (saved === 'public' || saved === 'connected' || saved === 'demo') return saved;
    } catch {
      // Ignore storage errors.
    }
    return 'demo';
  });
  const [selectedChannelId, setSelectedChannelId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const setDataMode = useCallback((mode: DashboardDataMode) => {
    setDataModeState(mode);
    try {
      window.localStorage.setItem(DATA_MODE_STORAGE_KEY, mode);
    } catch {
      // Ignore storage errors.
    }
  }, []);

  const refreshChannels = useCallback(async () => {
    if (!trackingId) return;
    setLoading(true);
    try {
      const res = await fetch('/api/public/channels', {
        headers: { 'X-Tracking-Id': trackingId },
      });
      if (!res.ok) return;
      const data = (await res.json()) as {
        ok: boolean;
        storedIn?: 'mongodb' | 'browser_only';
        channels?: TrackedChannelItem[];
      };
      if (data.storedIn === 'mongodb' && Array.isArray(data.channels)) {
        setStorageBackend('mongodb');
        setChannels(data.channels);
        writeStoredChannels(data.channels);
      } else {
        setStorageBackend('browser_only');
      }
    } catch {
      // Keep local browser copy when offline.
    } finally {
      setLoading(false);
    }
  }, [trackingId]);

  useEffect(() => {
    if (trackingId) {
      void refreshChannels();
    }
  }, [trackingId, refreshChannels]);

  const ensureTrackingId = useCallback(async (): Promise<string | null> => {
    if (trackingId) return trackingId;
    try {
      const res = await fetch('/api/public/tracking/session', { method: 'POST' });
      if (res.ok) {
        const data = (await res.json()) as { ok: boolean; trackingId?: string };
        if (data.ok && isValidTrackingIdFormat(data.trackingId)) {
          setTrackingId(data.trackingId);
          writeStoredTrackingId(data.trackingId);
          return data.trackingId;
        }
      }
    } catch {
      // Fall back to CSPRNG client generation if API unreachable.
    }
    const generated = generateClientFallbackId();
    setTrackingId(generated);
    writeStoredTrackingId(generated);
    return generated;
  }, [trackingId]);

  const addChannel = useCallback(
    async (
      platform: SupportedPlatform,
      rawInput: string
    ): Promise<{ ok: boolean; message: string; channel?: TrackedChannelItem }> => {
      setError(null);
      const parsed = parseChannelInput(platform, rawInput);
      if (!parsed.ok) {
        setError(parsed.error);
        return { ok: false, message: parsed.error };
      }

      const activeId = await ensureTrackingId();
      if (!activeId) {
        const msg = 'Unable to create a guest tracking identifier.';
        setError(msg);
        return { ok: false, message: msg };
      }

      setLoading(true);
      try {
        const res = await fetch('/api/public/channels/track', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Tracking-Id': activeId,
          },
          body: JSON.stringify({ platform, input: rawInput.trim() }),
        });

        const data = (await res.json()) as {
          ok: boolean;
          error?: string;
          storedIn?: 'mongodb' | 'browser_only';
          issuedTrackingId?: string;
          channel?: TrackedChannelItem;
          note?: string;
        };

        if (!res.ok || !data.ok || !data.channel) {
          const msg = data.error || 'Could not add this channel right now.';
          setError(msg);
          return { ok: false, message: msg };
        }

        if (isValidTrackingIdFormat(data.issuedTrackingId)) {
          setTrackingId(data.issuedTrackingId);
          writeStoredTrackingId(data.issuedTrackingId);
        }

        if (data.storedIn === 'mongodb') {
          setStorageBackend('mongodb');
        } else {
          setStorageBackend('browser_only');
        }

        const newChannel = data.channel;
        setChannels((prev) => {
          const exists = prev.some(
            (c) =>
              c.platform === newChannel.platform &&
              c.normalizedHandle === newChannel.normalizedHandle
          );
          const next = exists ? prev : [newChannel, ...prev];
          writeStoredChannels(next);
          return next;
        });
        setSelectedChannelId(newChannel.id);

        return {
          ok: true,
          channel: newChannel,
          message:
            data.note ||
            `${newChannel.displayName} added for Public Analytics tracking. Daily snapshots begin after official API sync is configured.`,
        };
      } catch {
        const msg = 'Network error while adding channel. Please try again.';
        setError(msg);
        return { ok: false, message: msg };
      } finally {
        setLoading(false);
      }
    },
    [ensureTrackingId]
  );

  const removeChannel = useCallback(
    async (channelId: string): Promise<{ ok: boolean; message: string }> => {
      setError(null);
      setLoading(true);
      try {
        if (trackingId) {
          await fetch(`/api/public/channels/${encodeURIComponent(channelId)}`, {
            method: 'DELETE',
            headers: { 'X-Tracking-Id': trackingId },
          });
        }
        setChannels((prev) => {
          const next = prev.filter((c) => c.id !== channelId);
          writeStoredChannels(next);
          return next;
        });
        setSelectedChannelId((curr) => (curr === channelId ? null : curr));
        return { ok: true, message: 'Tracked channel removed.' };
      } catch {
        const msg = 'Unable to remove tracked channel right now.';
        setError(msg);
        return { ok: false, message: msg };
      } finally {
        setLoading(false);
      }
    },
    [trackingId]
  );

  const buildRestoreLink = useCallback((): string | null => {
    if (!trackingId || typeof window === 'undefined') return null;
    // Hash fragment keeps the tracking identifier out of server HTTP URLs and Referer headers.
    return `${window.location.origin}/app#track=${encodeURIComponent(trackingId)}`;
  }, [trackingId]);

  const clearLocalTracking = useCallback(() => {
    setTrackingId(null);
    setChannels([]);
    setSelectedChannelId(null);
    writeStoredTrackingId(null);
    writeStoredChannels([]);
  }, []);

  const value = useMemo<TrackingContextValue>(
    () => ({
      trackingId,
      storageBackend,
      channels,
      dataMode,
      setDataMode,
      selectedChannelId,
      setSelectedChannelId,
      loading,
      error,
      clearError: () => setError(null),
      addChannel,
      removeChannel,
      ensureTrackingId,
      buildRestoreLink,
      clearLocalTracking,
      refreshChannels,
    }),
    [
      trackingId,
      storageBackend,
      channels,
      dataMode,
      setDataMode,
      selectedChannelId,
      loading,
      error,
      addChannel,
      removeChannel,
      ensureTrackingId,
      buildRestoreLink,
      clearLocalTracking,
      refreshChannels,
    ]
  );

  return <TrackingContext.Provider value={value}>{children}</TrackingContext.Provider>;
}

export function useTracking() {
  const ctx = useContext(TrackingContext);
  if (!ctx) {
    throw new Error('useTracking must be used within a TrackingProvider');
  }
  return ctx;
}
