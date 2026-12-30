import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { motion } from 'framer-motion';
import { EASE_OUT_EXPO } from '../motion/MotionPrimitives';

interface KpiCardProps {
  label: string;
  value: string;
  meta?: string;
  delta?: string | null;
  deltaTone?: 'positive' | 'negative' | 'neutral';
  icon?: ReactNode;
  animateCountUp?: boolean;
}

interface ParsedDisplayNumber {
  prefix: string;
  target: number;
  decimals: number;
  useGrouping: boolean;
  suffix: string;
}

function parseFormattedNumber(raw: string): ParsedDisplayNumber | null {
  const trimmed = raw.trim();
  const match = trimmed.match(/^([+-]?)\s*([0-9][0-9,]*(?:\.[0-9]+)?)(.*)$/);
  if (!match) return null;
  const [, prefix, numPart, suffix] = match;
  // Skip durations like "2m 15s" or dates like "2026-12-01" or ratios like "7 / 7".
  if (/^[-:/]|\d/.test(suffix.trim()) && !/^\s*(?:min|hrs?|s|%|K|M|B)\b/i.test(suffix)) {
    return null;
  }
  const normalized = numPart.replace(/,/g, '');
  const target = Number(normalized);
  if (!Number.isFinite(target) || target > 1e15) return null;
  const decimalIdx = normalized.indexOf('.');
  return {
    prefix: prefix || '',
    target,
    decimals: decimalIdx >= 0 ? normalized.length - decimalIdx - 1 : 0,
    useGrouping: numPart.includes(',') || Math.abs(target) >= 1000,
    suffix: suffix || '',
  };
}

function formatAnimated(parsed: ParsedDisplayNumber, current: number): string {
  const formatted = current.toLocaleString(undefined, {
    minimumFractionDigits: parsed.decimals,
    maximumFractionDigits: parsed.decimals,
    useGrouping: parsed.useGrouping,
  });
  return `${parsed.prefix}${formatted}${parsed.suffix}`;
}

export function KpiCard({
  label,
  value,
  meta,
  delta,
  deltaTone = 'neutral',
  icon,
  animateCountUp = true,
}: KpiCardProps) {
  const parsed = useMemo(() => parseFormattedNumber(value), [value]);
  const [displayValue, setDisplayValue] = useState(value);
  const previousTargetRef = useRef<number | null>(null);

  useEffect(() => {
    if (!animateCountUp || !parsed) {
      setDisplayValue(value);
      previousTargetRef.current = null;
      return;
    }

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReducedMotion || parsed.target === 0) {
      setDisplayValue(value);
      previousTargetRef.current = parsed.target;
      return;
    }

    const startVal = previousTargetRef.current ?? 0;
    const targetVal = parsed.target;
    if (startVal === targetVal) {
      setDisplayValue(value);
      return;
    }

    const durationMs = 520;
    const startTime = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / durationMs);
      // Cubic ease-out for crisp deceleration without bounce.
      const eased = 1 - Math.pow(1 - progress, 3);
      const next = startVal + (targetVal - startVal) * eased;
      setDisplayValue(progress >= 1 ? value : formatAnimated(parsed, next));
      if (progress < 1) {
        rafId = requestAnimationFrame(tick);
      } else {
        previousTargetRef.current = targetVal;
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [value, parsed, animateCountUp]);

  const deltaColor =
    deltaTone === 'positive'
      ? 'text-emerald-600 dark:text-emerald-400'
      : deltaTone === 'negative'
        ? 'text-rose-600 dark:text-rose-400'
        : 'text-slate-500 dark:text-slate-400';

  return (
    <motion.div
      whileHover={{ y: -2 }}
      transition={{ duration: 0.2, ease: EASE_OUT_EXPO }}
      className="group p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] space-y-2 transition-colors duration-200 hover:border-slate-300 dark:hover:border-slate-700"
    >
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium text-slate-500 dark:text-slate-400 truncate">{label}</p>
        {icon && (
          <span className="text-slate-400 dark:text-slate-500 transition-colors duration-200 group-hover:text-blue-600 dark:group-hover:text-blue-400 shrink-0">
            {icon}
          </span>
        )}
      </div>
      <div className="flex items-baseline justify-between gap-2 flex-wrap">
        <p className="font-mono text-2xl font-semibold tabular-nums tracking-tight text-slate-900 dark:text-white">
          {displayValue}
        </p>
        {delta && (
          <span className={`font-mono text-[11px] font-medium tabular-nums ${deltaColor}`}>
            {delta}
          </span>
        )}
      </div>
      {meta && (
        <p className="text-[11px] leading-snug text-slate-500 dark:text-slate-400 truncate">
          {meta}
        </p>
      )}
    </motion.div>
  );
}
