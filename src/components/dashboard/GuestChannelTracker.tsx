import { useState, type FormEvent } from 'react';
import { Check, Copy, ExternalLink, Instagram, Plus, Trash2, Youtube } from 'lucide-react';
import { useTracking } from '../../context/TrackingContext';
import type { SupportedPlatform } from '../../shared/channelInput';

interface GuestChannelTrackerProps {
  compact?: boolean;
  onChannelAdded?: () => void;
}

export function GuestChannelTracker({ compact = false, onChannelAdded }: GuestChannelTrackerProps) {
  const {
    channels,
    trackingId,
    storageBackend,
    loading,
    error,
    clearError,
    addChannel,
    removeChannel,
    buildRestoreLink,
  } = useTracking();

  const [platform, setPlatform] = useState<SupportedPlatform>('youtube');
  const [input, setInput] = useState('');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setStatusMessage(null);
    const result = await addChannel(platform, input);
    if (result.ok) {
      setInput('');
      setStatusMessage(result.message);
      onChannelAdded?.();
    }
  }

  async function handleCopyRestoreLink() {
    const link = buildRestoreLink();
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2400);
    } catch {
      setStatusMessage('Copy failed. Save your browser bookmark after opening the link manually.');
    }
  }

  return (
    <section
      aria-label="Guest channel tracking"
      className={`rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] ${
        compact ? 'p-5 space-y-4' : 'p-6 space-y-5'
      }`}
    >
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div className="space-y-1">
          <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
            Public Analytics · Guest Tracking
          </p>
          <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
            Track a YouTube channel or Instagram profile without an account
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed max-w-2xl">
            No registration, email, or social password required. Enter a public channel URL or handle to start tracking public analytics.
          </p>
        </div>

        {trackingId && (
          <button
            type="button"
            onClick={() => void handleCopyRestoreLink()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 self-start"
          >
            {copiedLink ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                Copied restore link
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                Copy private tracking link
              </>
            )}
          </button>
        )}
      </div>

      <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col sm:flex-row gap-2.5">
        <div
          role="group"
          aria-label="Platform to track"
          className="inline-flex items-center p-1 rounded-lg bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 shrink-0 self-start"
        >
          <button
            type="button"
            onClick={() => {
              setPlatform('youtube');
              clearError();
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              platform === 'youtube'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Youtube className="w-3.5 h-3.5 text-red-600 dark:text-red-400" aria-hidden="true" />
            YouTube
          </button>
          <button
            type="button"
            onClick={() => {
              setPlatform('instagram');
              clearError();
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              platform === 'instagram'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Instagram className="w-3.5 h-3.5 text-fuchsia-700 dark:text-fuchsia-400" aria-hidden="true" />
            Instagram
          </button>
        </div>

        <input
          type="text"
          value={input}
          onChange={(e) => {
            setInput(e.target.value);
            if (error) clearError();
          }}
          placeholder={
            platform === 'youtube'
              ? 'Enter YouTube URL or @handle (e.g. @creatorpulse)'
              : 'Enter Instagram username (e.g. creatorpulse)'
          }
          aria-label={
            platform === 'youtube' ? 'YouTube channel URL or handle' : 'Instagram username'
          }
          className="flex-1 min-w-0 px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1120] text-slate-900 dark:text-white placeholder:text-slate-400"
        />

        <button
          type="submit"
          disabled={loading || !input.trim()}
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 disabled:opacity-60 text-white transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" aria-hidden="true" />
          Track channel
        </button>
      </form>

      {error && (
        <p
          role="alert"
          className="text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 rounded-lg px-3.5 py-2.5"
        >
          {error}
        </p>
      )}

      {statusMessage && !error && (
        <p
          role="status"
          className="text-xs text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 rounded-lg px-3.5 py-2.5 leading-relaxed"
        >
          {statusMessage}
        </p>
      )}

      {channels.length > 0 && (
        <div className="divide-y divide-slate-200 dark:divide-slate-800 border-t border-slate-200 dark:border-slate-800">
          {channels.map((ch) => (
            <div
              key={ch.id}
              className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0">
                  {ch.platform === 'youtube' ? (
                    <Youtube className="w-4 h-4 text-red-600 dark:text-red-400" aria-hidden="true" />
                  ) : (
                    <Instagram
                      className="w-4 h-4 text-fuchsia-700 dark:text-fuchsia-400"
                      aria-hidden="true"
                    />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-sm font-medium text-slate-900 dark:text-white truncate">
                      {ch.displayName}
                    </span>
                    <a
                      href={ch.canonicalUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`Open ${ch.displayName} on ${ch.platform}`}
                      className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 shrink-0"
                    >
                      <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                    </a>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {ch.platform === 'youtube' ? 'YouTube' : 'Instagram'} · Public Analytics ·
                    Snapshot status: awaiting live API sync
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => void removeChannel(ch.id)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-red-700 dark:hover:text-red-400 hover:border-red-200 dark:hover:border-red-900/60 transition-colors self-start sm:self-auto whitespace-nowrap shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                Remove
              </button>
            </div>
          ))}
        </div>
      )}

      <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
        {storageBackend === 'mongodb'
          ? 'Your private tracking key is stored as a secure SHA-256 hash on the server and never placed in public URLs. Use the private tracking link (#track fragment) to reopen your tracked channels.'
          : 'Browser-based saved preferences are stored locally in this browser and may not transfer to another device unless you copy your private tracking link or configure server persistence.'}
      </p>
    </section>
  );
}
