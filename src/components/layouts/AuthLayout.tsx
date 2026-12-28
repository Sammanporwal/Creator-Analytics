import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { BrandMark } from '../brand/BrandMark';
import { SafeImage } from '../ui/SafeImage';
import { ThemeToggle } from '../ui/ThemeToggle';

const AUTH_IMAGE = '/src/assets/images/hero_creator_studio_1798478684234.jpg';

interface AuthLayoutProps {
  title: string;
  subtitle: string;
  children: ReactNode;
}

export function AuthLayout({ title, subtitle, children }: AuthLayoutProps) {
  return (
    <div className="min-h-screen grid grid-cols-1 lg:grid-cols-12 bg-white dark:bg-[#0B1120] text-slate-900 dark:text-slate-100">
      <div className="lg:col-span-6 flex flex-col justify-between px-6 sm:px-10 lg:px-14 py-8">
        <div className="flex items-center justify-between gap-4">
          <BrandMark to="/" />
          <ThemeToggle />
        </div>

        <div className="w-full max-w-md mx-auto py-12 space-y-6">
          <div className="space-y-2">
            <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
              {title}
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              {subtitle}
            </p>
          </div>
          {children}
        </div>

        <div className="flex items-center justify-between gap-4 text-xs text-slate-500 dark:text-slate-400">
          <Link to="/" className="hover:text-slate-900 dark:hover:text-white transition-colors">
            Back to homepage
          </Link>
          <span>Private route · noindex</span>
        </div>
      </div>

      <div className="hidden lg:flex lg:col-span-6 relative border-l border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 overflow-hidden">
        <SafeImage
          src={AUTH_IMAGE}
          alt="CreatorPulse studio desk showing geometric trend lines"
          aspectClassName="h-full w-full"
          priority
        />
        <div className="absolute inset-0 bg-gradient-to-t from-slate-950/85 via-slate-950/35 to-transparent flex flex-col justify-end p-12 text-white">
          <blockquote className="space-y-3 max-w-md">
            <p className="font-display text-xl font-semibold leading-snug">
              Know Your Growth. Every Single Day.
            </p>
            <p className="text-sm text-slate-300">
              Daily YouTube and Instagram Analytics Platform.
            </p>
          </blockquote>
        </div>
      </div>
    </div>
  );
}
