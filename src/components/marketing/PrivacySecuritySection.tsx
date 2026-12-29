import { Link } from 'react-router-dom';
import {
  ArrowRight,
  KeyRound,
  Lock,
  Shield,
  SlidersHorizontal,
  Unplug,
  UserX,
} from 'lucide-react';

const PRIVACY_PRINCIPLES = [
  {
    icon: UserX,
    title: 'No mandatory CreatorPulse registration',
    description:
      'Open the dashboard and start tracking public channels immediately as a guest—no required email, password, or profile creation.',
  },
  {
    icon: KeyRound,
    title: 'No social media password collection',
    description:
      'CreatorPulse never asks for, stores, or transmits your YouTube, Google, Instagram, or Meta account passwords.',
  },
  {
    icon: Shield,
    title: 'Official OAuth for advanced metrics',
    description:
      'Authorized private metrics use official Google and Meta authorization screens with read-only permissions explained upfront.',
  },
  {
    icon: SlidersHorizontal,
    title: 'Optional account connection',
    description:
      'Connecting an account is strictly optional. Stay in Public Analytics mode indefinitely if you prefer not to link OAuth.',
  },
  {
    icon: Unplug,
    title: 'User-controlled disconnection',
    description:
      'Remove tracked channels, clear browser-saved tracking data, or revoke optional OAuth grants whenever you choose.',
  },
  {
    icon: Lock,
    title: 'Secure data handling',
    description:
      'API keys stay on the backend, inputs are validated, public and private endpoints are separated, and tokens are designed for encrypted server-side storage.',
  },
];

export function PrivacySecuritySection() {
  return (
    <section
      id="privacy-security"
      className="relative border-t border-slate-200/80 dark:border-white/[0.07] bg-white dark:bg-[#050811] overflow-hidden"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 w-[780px] h-[260px] rounded-full bg-gradient-to-r from-blue-600/10 via-cyan-500/10 to-violet-600/10 blur-3xl dark:from-blue-600/15 dark:via-cyan-500/10 dark:to-violet-600/12"
      />
      <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-20 lg:py-24 space-y-12">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
          <div className="space-y-3 max-w-2xl">
            <p className="text-xs font-semibold tracking-wide text-blue-600 dark:text-cyan-400">
              Privacy &amp; Security
            </p>
            <h2 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white">
              Built for creators who value control over their data
            </h2>
            <p className="text-sm sm:text-base leading-relaxed text-slate-600 dark:text-slate-400">
              CreatorPulse separates public channel tracking from optional private authorizations so you decide exactly what is shared.
            </p>
          </div>
          <Link
            to="/privacy"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-blue-700 dark:text-cyan-400 hover:text-blue-800 dark:hover:text-cyan-300 transition-colors whitespace-nowrap shrink-0 self-start lg:self-auto"
          >
            Read Privacy Policy
            <ArrowRight className="w-4 h-4" aria-hidden="true" />
          </Link>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {PRIVACY_PRINCIPLES.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.title}
                className="rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50/70 dark:bg-[#0B1120] p-6 space-y-3 transition-colors hover:border-slate-300 dark:hover:border-white/[0.15]"
              >
                <div className="w-9 h-9 rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-white/[0.04] flex items-center justify-center text-blue-700 dark:text-cyan-400">
                  <Icon className="w-4 h-4" aria-hidden="true" />
                </div>
                <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                  {item.title}
                </h3>
                <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-400">
                  {item.description}
                </p>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
