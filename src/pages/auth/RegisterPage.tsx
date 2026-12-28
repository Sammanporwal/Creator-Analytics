import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Info } from 'lucide-react';
import { AuthLayout } from '../../components/layouts/AuthLayout';

export function RegisterPage() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim() || !email.trim() || password.length < 8) {
      setFeedback('Enter your name, a valid email, and a password of at least 8 characters.');
      return;
    }
    setFeedback(
      'Account registration backend is not wired in this foundation phase. No user record was created. Use Contact for early access or preview the dashboard shell directly.'
    );
  }

  return (
    <AuthLayout
      title="Optional CreatorPulse Account"
      subtitle="Registration is never required. Track public channels immediately as a guest."
    >
      <div
        role="note"
        className="flex items-start gap-2.5 p-3.5 rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 text-xs text-emerald-900 dark:text-emerald-200 leading-relaxed"
      >
        <Info className="w-4 h-4 mt-0.5 shrink-0 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
        <span>
          CreatorPulse follows a privacy-first model: <strong>No Mandatory Login + Optional OAuth</strong>. You do not need an account, email, or password to open the dashboard and track public channels.
        </span>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-1.5">
          <label htmlFor="register-name" className="block text-sm font-medium text-slate-900 dark:text-slate-100">
            Full name
          </label>
          <input
            id="register-name"
            type="text"
            autoComplete="name"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Alex Rivera"
            className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1120] text-slate-900 dark:text-white placeholder:text-slate-400"
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor="register-email" className="block text-sm font-medium text-slate-900 dark:text-slate-100">
            Email address
          </label>
          <input
            id="register-email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@channel.example"
            className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1120] text-slate-900 dark:text-white placeholder:text-slate-400"
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor="register-password" className="block text-sm font-medium text-slate-900 dark:text-slate-100">
            Password
          </label>
          <input
            id="register-password"
            type="password"
            autoComplete="new-password"
            minLength={8}
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Minimum 8 characters"
            className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1120] text-slate-900 dark:text-white placeholder:text-slate-400"
          />
        </div>

        {feedback && (
          <p
            role="status"
            className="text-xs leading-relaxed text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-lg px-3.5 py-2.5"
          >
            {feedback}
          </p>
        )}

        <button
          type="submit"
          className="w-full px-4 py-2.5 text-sm font-medium rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 text-white transition-colors"
        >
          Create account
        </button>
      </form>

      <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-4">
        <Link
          to="/app"
          className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
        >
          Continue as Guest (Open Dashboard)
          <ArrowRight className="w-4 h-4" aria-hidden="true" />
        </Link>

        <p className="text-center text-sm text-slate-600 dark:text-slate-400">
          Already have an account?{' '}
          <Link to="/login" className="font-medium text-blue-700 dark:text-blue-400 hover:underline">
            Sign in
          </Link>
        </p>
      </div>
    </AuthLayout>
  );
}
