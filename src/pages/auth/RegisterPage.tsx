import { Link } from 'react-router-dom';
import { AlertCircle, ArrowRight, CheckCircle2, Info, Youtube } from 'lucide-react';
import { AuthLayout } from '../../components/layouts/AuthLayout';
import { useYouTubeOAuth } from '../../hooks/useYouTubeOAuth';

export function RegisterPage() {
  const { status, feedback, feedbackTone, busyPlatform, authorize } = useYouTubeOAuth();
  const youtube = status?.platforms.youtube;

  return (
    <AuthLayout
      title="No Account Required"
      subtitle="CreatorPulse does not require account registration. Track public channels immediately as a guest or optionally connect YouTube."
    >
      <div
        role="note"
        className="flex items-start gap-2.5 p-3.5 rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 text-xs text-emerald-900 dark:text-emerald-200 leading-relaxed"
      >
        <Info className="w-4 h-4 mt-0.5 shrink-0 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
        <span>
          Traditional user registration is intentionally not used. Your privacy-first guest workspace works immediately with no email or password.
        </span>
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

      <div className="space-y-3">
        {youtube?.connected ? (
          <Link
            to="/app/youtube"
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white transition-colors"
          >
            Open Live YouTube Analytics
            <ArrowRight className="w-4 h-4" aria-hidden="true" />
          </Link>
        ) : (
          <button
            type="button"
            disabled={busyPlatform === 'youtube'}
            onClick={() => void authorize('youtube')}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 disabled:opacity-60 text-white transition-colors"
          >
            <Youtube className="w-4 h-4" aria-hidden="true" />
            {busyPlatform === 'youtube' ? 'Connecting...' : 'Connect YouTube (Optional)'}
          </button>
        )}

        <Link
          to="/app"
          className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
        >
          Continue as Guest (Open Dashboard)
          <ArrowRight className="w-4 h-4" aria-hidden="true" />
        </Link>
      </div>

      <p className="text-center text-xs text-slate-500 dark:text-slate-400">
        Need help or early access for studio teams?{' '}
        <Link to="/contact" className="font-medium text-blue-700 dark:text-blue-400 hover:underline">
          Contact us
        </Link>
      </p>
    </AuthLayout>
  );
}
