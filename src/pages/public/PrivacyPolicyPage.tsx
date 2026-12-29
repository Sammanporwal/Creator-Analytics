import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';

export function PrivacyPolicyPage() {
  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-16 lg:py-20 space-y-10">
      <header className="space-y-3 border-b border-slate-200 dark:border-white/[0.08] pb-8">
        <p className="text-xs font-semibold tracking-wide text-blue-600 dark:text-cyan-400">
          Privacy Policy
        </p>
        <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white">
          Privacy-first by design
        </h1>
        <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400 leading-relaxed">
          CreatorPulse follows a permanent access model: No Mandatory Login and Optional OAuth. This policy explains what data is processed in guest mode versus optional connected mode.
        </p>
      </header>

      <div className="space-y-8 text-sm sm:text-[15px] leading-relaxed text-slate-600 dark:text-slate-400">
        <section className="space-y-2.5">
          <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
            1. Guest access without mandatory registration
          </h2>
          <p>
            You can open CreatorPulse, inspect sample dashboard views, and enter public YouTube channel URLs, handles, or Instagram usernames without creating an account or providing an email address or password.
          </p>
        </section>

        <section className="space-y-2.5">
          <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
            2. Tracking identifiers and browser preferences
          </h2>
          <p>
            When you track public channels as a guest, CreatorPulse generates a random tracking identifier. Only a SHA-256 cryptographic hash of that identifier is used on the server when database persistence is configured. Tracking links use URL hash fragments so identifiers are kept out of server request logs and public query parameters. Browser-based saved preferences remain local to your browser and may not transfer to other devices unless you reuse your private tracking link.
          </p>
        </section>

        <section className="space-y-2.5">
          <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
            3. Optional OAuth and zero password collection
          </h2>
          <p>
            CreatorPulse never asks for or collects social media passwords. If you voluntarily choose &ldquo;Connect Account for Advanced Analytics,&rdquo; authorization happens directly on official Google or Meta OAuth pages using read-only permissions explained before you approve. You may stay in Public Analytics mode indefinitely.
          </p>
        </section>

        <section className="space-y-2.5">
          <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
            4. Disconnection and data removal
          </h2>
          <p>
            You can remove tracked channels, clear local browser tracking data, and disconnect or revoke optional OAuth access directly from Settings &amp; Privacy. You can also revoke third-party access anytime in your Google or Meta account security settings.
          </p>
        </section>

        <section className="space-y-2.5">
          <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
            5. Sample demo data disclosure
          </h2>
          <p>
            Until official platform API credentials and backend database services are configured, charts and content tables displayed in Demo Data mode show clearly labeled sample preview data and do not represent live connected account metrics.
          </p>
        </section>
      </div>

      <div className="pt-8 border-t border-slate-200 dark:border-white/[0.08] flex flex-wrap items-center gap-4">
        <Link
          to="/app/settings"
          className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium rounded-lg bg-gradient-to-r from-blue-600 to-indigo-600 text-white hover:from-blue-500 hover:to-indigo-500 transition-colors"
        >
          Manage Settings &amp; Privacy
          <ArrowRight className="w-4 h-4" aria-hidden="true" />
        </Link>
        <Link
          to="/terms"
          className="text-sm font-medium text-slate-700 dark:text-slate-300 hover:text-blue-600 dark:hover:text-cyan-400 transition-colors"
        >
          Read Terms of Service
        </Link>
      </div>
    </div>
  );
}
