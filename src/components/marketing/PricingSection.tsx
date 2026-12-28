import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Check } from 'lucide-react';
import { PRICING_TIERS } from '../../data/demoPreview';

interface PricingSectionProps {
  compact?: boolean;
}

export function PricingSection({ compact = false }: PricingSectionProps) {
  const [billing, setBilling] = useState<'monthly' | 'annual'>('annual');

  return (
    <div className="space-y-10">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-6">
        <div className="space-y-2 max-w-xl">
          <p className="text-xs font-medium text-blue-700 dark:text-blue-400">
            Pricing preview · Placeholder tiers
          </p>
          <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            Straightforward plans shaped around channel count
          </h2>
          <p className="text-sm sm:text-[15px] text-slate-600 dark:text-slate-400">
            Final billing opens after YouTube and Instagram OAuth integrations ship. Prices below illustrate planned tier boundaries.
          </p>
        </div>

        <div
          role="group"
          aria-label="Billing interval"
          className="inline-flex items-center p-1 rounded-lg bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700/80 self-start sm:self-auto"
        >
          <button
            type="button"
            onClick={() => setBilling('monthly')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              billing === 'monthly'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Monthly
          </button>
          <button
            type="button"
            onClick={() => setBilling('annual')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              billing === 'annual'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Annual (save ~20%)
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {PRICING_TIERS.map((tier) => {
          const price = billing === 'annual' ? tier.annualPrice : tier.monthlyPrice;
          return (
            <div
              key={tier.id}
              className={`flex flex-col justify-between p-6 sm:p-7 rounded-xl border ${
                tier.highlighted
                  ? 'border-blue-700 dark:border-blue-500 bg-white dark:bg-slate-900'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60'
              }`}
            >
              <div className="space-y-5">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                      {tier.name}
                    </h3>
                    {tier.highlighted && (
                      <span className="text-xs font-medium text-blue-700 dark:text-blue-400">
                        Recommended
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">{tier.audience}</p>
                </div>

                <div className="flex items-baseline gap-1.5">
                  <span className="font-mono text-3xl sm:text-4xl font-semibold tabular-nums text-slate-900 dark:text-white">
                    ${price}
                  </span>
                  <span className="text-sm text-slate-500 dark:text-slate-400">
                    / month{billing === 'annual' && price !== 0 ? ' billed yearly' : ''}
                  </span>
                </div>

                <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                  {tier.description}
                </p>

                <dl className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2 text-sm">
                  <div className="flex justify-between gap-4">
                    <dt className="text-slate-500 dark:text-slate-400">Profiles</dt>
                    <dd className="text-right font-medium text-slate-900 dark:text-slate-100">
                      {tier.limits.channels}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-4">
                    <dt className="text-slate-500 dark:text-slate-400">History</dt>
                    <dd className="text-right font-medium text-slate-900 dark:text-slate-100">
                      {tier.limits.history}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-4">
                    <dt className="text-slate-500 dark:text-slate-400">Sync</dt>
                    <dd className="text-right font-medium text-slate-900 dark:text-slate-100">
                      {tier.limits.syncCadence}
                    </dd>
                  </div>
                </dl>

                {!compact && (
                  <ul className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5 text-sm text-slate-600 dark:text-slate-300">
                    {tier.features.map((feat) => (
                      <li key={feat} className="flex items-start gap-2.5">
                        <Check
                          className="w-4 h-4 mt-0.5 shrink-0 text-blue-700 dark:text-blue-400"
                          aria-hidden="true"
                        />
                        <span>{feat}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="pt-7">
                <Link
                  to={tier.id === 'studio' ? '/contact' : '/register'}
                  className={`block w-full text-center px-4 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                    tier.highlighted
                      ? 'bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 text-white'
                      : 'border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  {tier.id === 'studio' ? 'Contact for studio access' : 'Join early access'}
                </Link>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
