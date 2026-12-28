import { Link } from 'react-router-dom';

interface BrandMarkProps {
  to?: string;
  className?: string;
}

export function BrandMark({ to = '/', className = '' }: BrandMarkProps) {
  return (
    <Link
      to={to}
      className={`inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 text-slate-900 dark:text-slate-100 hover:opacity-85 transition-opacity ${className}`}
    >
      <svg
        width="22"
        height="22"
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect
          x="2"
          y="2"
          width="20"
          height="20"
          rx="5"
          className="fill-blue-700 dark:fill-blue-600"
        />
        <path
          d="M7 15.5V11.5M12 15.5V8.5M17 15.5V10.5"
          stroke="white"
          strokeWidth="2.2"
          strokeLinecap="round"
        />
      </svg>
      <span className="font-display text-[17px] font-bold tracking-tight">
        CreatorPulse
      </span>
    </Link>
  );
}
