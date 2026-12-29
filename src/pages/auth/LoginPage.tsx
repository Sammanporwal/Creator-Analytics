import { Link } from 'react-router-dom';
import { AlertCircle, ArrowRight, CheckCircle2, Info, ShieldCheck, Unplug, Youtube } from 'lucide-react';
import { AuthLayout } from '../../components/layouts/AuthLayout';
import { useYouTubeOAuth } from '../../hooks/useYouTubeOAuth';

export function LoginPage() {
  const { status, feedback, feedbackTone, busyPlatform, authorize, disconnect } = useYouTubeOAuth();
  const youtube = status?.platforms.youtube;

  return (
    <AuthLayout
      title="Optional Access"
      subtitle="No CreatorPulse account or password is required. Use Guest Mode immediately or optionally connect your YouTube channel via Google OAuth."
    >
      <div
        role="note"
        className="flex items-start gap-2.5 p-3.5 rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 text-xs text-emerald-900 dark:text-emerald-200 leading-relaxed"
      >
        <Info className="w-4 h-4 mt-0.5 shrink-0 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
        <span>
          CreatorPulse uses <strong>No Mandatory Login + Optional OAuth</strong>. You do not need to register or create a password to track public channels or connect YouTube.
        </span>
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#080D1A] p-5 space-y-4">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-lg bg-red-50 dark:bg-red-950/40 flex items-center justify-center shrink-0 mt-0.5">
            <Youtube className="w-4 h-4 text-red-600 dark:text-red-400" aria-hidden="true" />
          </div>
          <div className="space-y-1">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              {youtube?.connected
                ? `Connected: ${youtube.activeConnection?.accountLabel || 'YouTube Channel'}`
                : 'Connect YouTube (Optional)'}
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              {youtube?.connected
                ? 'Your read-only YouTube session is active. Open the dashboard to view live channel analytics.'
                : 'Authorize read-only access via Google OAuth 2.0 to view your real channel statistics, watch time, and daily subscriber changes.'}
            </p>
          </div>
        </div>

        {feedback && (
          <div
            role="status"
            className={`px-3.5 py-2.5 rounded-lg border text-xs leading-relaxed flex items-start gap-2 ${
              feedbackTone === 'success'
                ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200'
                : feedbackTone === 'error'
                  ? 'border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 text-red-900 dark:text-red-200'
                  : 'border-blue-200 dark:border-blue-900/60 bg-blue-50 dark:bg-blue-950/40 text-blue-900 dark:text-blue-200'
            }`}
          >
            {feedbackTone === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            ) : feedbackTone === 'error' ? (
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            ) : null}
            <span>{feedback}</span>
          </div>
        )}

        {youtube?.connected ? (
          <div className="flex flex-col sm:flex-row gap-2.5">
            <Link
              to="/app/youtube"
              className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white transition-colors"
            >
              View YouTube Analytics
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </Link>
            <button
              type="button"
              disabled={busyPlatform === 'youtube'}
              onClick={() => void disconnect('youtube')}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-sm font-medium rounded-lg border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/40 disabled:opacity-60 transition-colors"
            >
              <Unplug className="w-4 h-4" aria-hidden="true" />
              Disconnect
            </button>
          </div>
        ) : (
          <button
            type="button"
            disabled={busyPlatform === 'youtube'}
            onClick={() => void authorize('youtube')}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 disabled:opacity-60 text-white transition-colors"
          >
            <Youtube className="w-4 h-4" aria-hidden="true" />
            {busyPlatform === 'youtube' ? 'Connecting...' : 'Connect YouTube'}
          </button>
        )}

        <div className="flex items-start gap-2 text-[11px] text-slate-500 dark:text-slate-400">
          <ShieldCheck className="w-3.5 h-3.5 shrink-0 mt-0.5 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
          <span>
            Read-only permissions only · Tokens are encrypted server-side and never exposed to your browser.
          </span>
        </div>
      </div>

      <div className="pt-4 border-t border-slate-200 dark:border-slate-800">
        <Link
          to="/app"
          className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
        >
          Continue as Guest (Open Dashboard)
          <ArrowRight className="w-4 h-4" aria-hidden="true" />
        </Link>
      </div>
    </AuthLayout>
  );
}
