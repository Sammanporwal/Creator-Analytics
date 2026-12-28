import { useState } from 'react';
import { Film, PlaySquare } from 'lucide-react';

interface MediaThumbnailProps {
  src: string;
  alt: string;
  variant: 'video' | 'reel';
  duration?: string;
  accentColor?: string;
  className?: string;
}

export function MediaThumbnail({
  src,
  alt,
  variant,
  duration,
  accentColor = '#1d4ed8',
  className = '',
}: MediaThumbnailProps) {
  const [failed, setFailed] = useState(false);
  const aspect = variant === 'video' ? 'aspect-video' : 'aspect-[9/16]';

  return (
    <div
      className={`relative overflow-hidden rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 shrink-0 ${aspect} ${className}`}
    >
      {failed ? (
        <div
          role="img"
          aria-label={alt}
          style={{ background: `linear-gradient(135deg, ${accentColor}22, transparent)` }}
          className="w-full h-full flex items-center justify-center text-slate-500 dark:text-slate-400"
        >
          {variant === 'video' ? (
            <PlaySquare className="w-5 h-5" aria-hidden="true" />
          ) : (
            <Film className="w-5 h-5" aria-hidden="true" />
          )}
        </div>
      ) : (
        <img
          src={src}
          alt={alt}
          referrerPolicy="no-referrer"
          loading="lazy"
          onError={() => setFailed(true)}
          className="w-full h-full object-cover block"
        />
      )}

      {duration && (
        <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded text-[10px] font-mono font-medium tabular-nums bg-slate-950/80 text-white">
          {duration}
        </span>
      )}
    </div>
  );
}
