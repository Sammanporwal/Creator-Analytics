import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { FAQ_ITEMS } from '../../data/demoPreview';

export function FaqAccordion() {
  const [openIndex, setOpenIndex] = useState<number | null>(0);

  return (
    <div className="divide-y divide-slate-200 dark:divide-white/[0.08] border-t border-b border-slate-200 dark:border-white/[0.08]">
      {FAQ_ITEMS.map((item, idx) => {
        const isOpen = openIndex === idx;
        return (
          <div key={item.question}>
            <button
              type="button"
              onClick={() => setOpenIndex(isOpen ? null : idx)}
              aria-expanded={isOpen}
              className="w-full py-5 flex items-center justify-between gap-6 text-left group transition-colors"
            >
              <span className="font-display text-base font-semibold text-slate-900 dark:text-slate-100 group-hover:text-blue-700 dark:group-hover:text-cyan-400 transition-colors">
                {item.question}
              </span>
              <ChevronDown
                className={`w-4 h-4 shrink-0 text-slate-500 dark:text-slate-400 transition-transform duration-200 ${
                  isOpen ? 'rotate-180 text-blue-600 dark:text-cyan-400' : ''
                }`}
                aria-hidden="true"
              />
            </button>
            {isOpen && (
              <p className="pb-5 pr-8 text-sm sm:text-[15px] leading-relaxed text-slate-600 dark:text-slate-400 max-w-3xl">
                {item.answer}
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
}
