import { FaqAccordion } from '../../components/marketing/FaqAccordion';
import { PricingSection } from '../../components/marketing/PricingSection';
import { PRICING_TIERS } from '../../data/demoPreview';

export function PricingPage() {
  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 lg:py-20 space-y-20">
      <div className="max-w-3xl space-y-4">
        <p className="text-xs font-medium text-blue-700 dark:text-blue-400">Pricing</p>
        <h1 className="font-display text-3xl sm:text-5xl font-bold tracking-tight text-slate-900 dark:text-white leading-[1.1]">
          Simple tier structure built to scale with your channels
        </h1>
        <p className="text-base sm:text-lg text-slate-600 dark:text-slate-400 leading-relaxed">
          These placeholder tiers establish our planned feature limits before live OAuth syncing and checkout launch.
        </p>
      </div>

      <PricingSection />

      <section className="space-y-6">
        <h2 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
          Plan limits comparison
        </h2>
        <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
          <table className="w-full text-left text-sm min-w-[640px]">
            <thead className="bg-slate-50 dark:bg-slate-900/80 border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-600 dark:text-slate-400">
              <tr>
                <th className="py-3.5 px-5">Limit</th>
                {PRICING_TIERS.map((tier) => (
                  <th key={tier.id} className="py-3.5 px-5 font-semibold text-slate-900 dark:text-white">
                    {tier.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 bg-white dark:bg-[#0B1120]">
              <tr>
                <td className="py-3.5 px-5 text-slate-600 dark:text-slate-400">Connected profiles</td>
                {PRICING_TIERS.map((tier) => (
                  <td key={tier.id} className="py-3.5 px-5 text-slate-900 dark:text-slate-100">
                    {tier.limits.channels}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="py-3.5 px-5 text-slate-600 dark:text-slate-400">Archive retention</td>
                {PRICING_TIERS.map((tier) => (
                  <td key={tier.id} className="py-3.5 px-5 text-slate-900 dark:text-slate-100">
                    {tier.limits.history}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="py-3.5 px-5 text-slate-600 dark:text-slate-400">Sync cadence</td>
                {PRICING_TIERS.map((tier) => (
                  <td key={tier.id} className="py-3.5 px-5 text-slate-900 dark:text-slate-100">
                    {tier.limits.syncCadence}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="py-3.5 px-5 text-slate-600 dark:text-slate-400">Exports</td>
                {PRICING_TIERS.map((tier) => (
                  <td key={tier.id} className="py-3.5 px-5 text-slate-900 dark:text-slate-100">
                    {tier.limits.exports}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="py-3.5 px-5 text-slate-600 dark:text-slate-400">Workspace seats</td>
                {PRICING_TIERS.map((tier) => (
                  <td key={tier.id} className="py-3.5 px-5 text-slate-900 dark:text-slate-100">
                    {tier.limits.seats}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section className="max-w-3xl space-y-8">
        <h2 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
          Billing &amp; roadmap questions
        </h2>
        <FaqAccordion />
      </section>
    </div>
  );
}
