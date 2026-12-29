import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';

export function TermsOfServicePage() {
  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-16 lg:py-20 space-y-10">
      <header className="space-y-3 border-b border-slate-200 dark:border-white/[0.08] pb-8">
        <p className="text-xs font-semibold tracking-wide text-blue-600 dark:text-cyan-400">
          Terms of Service
        </p>
        <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white">
          Terms for using CreatorPulse
        </h1>
        <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400 leading-relaxed">
          Clear, plain-language terms for using CreatorPulse as a guest or with optional connected analytics.
        </p>
      </header>

      <div className="space-y-8 text-sm sm:text-[15px] leading-relaxed text-slate-600 dark:text-slate-400">
        <section className="space-y-2.5">
          <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
            1. Platform scope and demo previews
          </h2>
          <p>
            CreatorPulse organizes YouTube and Instagram performance insights into daily snapshots and historical comparisons. Any sample charts, uploads, or reports labeled DEMO DATA are provided purely to illustrate interface layouts and workflows.
          </p>
        </section>

        <section className="space-y-2.5">
          <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
            2. Public data and optional OAuth permissions
          </h2>
          <p>
            Public channel URLs and handles submitted for tracking must comply with YouTube and Instagram terms and policies. Advanced private metrics are only accessible when the account owner explicitly grants read-only permission through official Google or Meta OAuth flows.
          </p>
        </section>

        <section className="space-y-2.5">
          <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
            3. Acceptable use
          </h2>
          <p>
            You agree not to submit malicious URLs, attempt unauthorized access to private analytics endpoints, abuse rate limits, or attempt to circumvent official API restrictions.
          </p>
        </section>

        <section className="space-y-2.5">
          <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
            4. Availability and metric accuracy
          </h2>
          <p>
            Metrics retrieved from third-party platforms depend on official API availability, quotas, and account eligibility (for example, Instagram professional account requirements). Unavailable metrics are shown as unavailable rather than estimated as live figures.
          </p>
        </section>

        <section className="space-y-2.5">
          <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
            5. Questions and contact
          </h2>
          <p>
            If you have questions about these terms or how CreatorPulse handles optional authorizations, reach out through the Contact page.
          </p>
        </section>
      </div>

      <div className="pt-8 border-t border-slate-200 dark:border-white/[0.08] flex flex-wrap items-center gap-4">
        <Link
          to="/contact"
          className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium rounded-lg bg-gradient-to-r from-blue-600 to-indigo-600 text-white hover:from-blue-500 hover:to-indigo-500 transition-colors"
        >
          Contact team
          <ArrowRight className="w-4 h-4" aria-hidden="true" />
        </Link>
        <Link
          to="/privacy"
          className="text-sm font-medium text-slate-700 dark:text-slate-300 hover:text-blue-600 dark:hover:text-cyan-400 transition-colors"
        >
          Read Privacy Policy
        </Link>
      </div>
    </div>
  );
}
