import { Link } from 'react-router-dom';

interface BrandMarkProps {
  to?: string;
  className?: string;
}

export function BrandMark({ to = '/', className = '' }: BrandMarkProps) {
  return (
    <Link
      to={to}
      className={`group inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 text-slate-900 dark:text-white transition-opacity hover:opacity-90 ${className}`}
    >
      <span className="relative inline-flex items-center justify-center w-8 h-8 rounded-lg bg-gradient-to-br from-blue-600 via-blue-700 to-indigo-700 shadow-sm shadow-blue-900/25 ring-1 ring-white/15 shrink-0 transition-transform duration-200 group-hover:scale-[1.03]">
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M5.5 16.5V12.5M12 16.5V7.5M18.5 16.5V10.5"
            stroke="white"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
          <circle cx="12" cy="5.5" r="1.4" fill="#67e8f9" />
        </svg>
      </span>
      <span className="font-display text-[17px] font-bold tracking-tight">
        CreatorPulse
      </span>
    </Link>
  );
}
