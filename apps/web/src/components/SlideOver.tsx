import type { ReactNode } from 'react';
import { X } from 'lucide-react';

interface SlideOverProps {
  title: string;
  subtitle?: string;
  accent?: 'purple' | 'yellow' | 'lime' | 'coral';
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}

const HEADER_ACCENTS = {
  purple: 'bg-[#8050F6] text-white',
  yellow: 'bg-[#FFC928] text-[#171717]',
  lime: 'bg-[#C8FF3D] text-[#171717]',
  coral: 'bg-[#FF6B5E] text-[#171717]',
};

export function SlideOver({
  title,
  subtitle,
  accent = 'yellow',
  onClose,
  children,
  wide = false,
}: SlideOverProps) {
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-[#171717]/55 backdrop-blur-[2px]">
      <div
        className={`h-full w-full ${
          wide ? 'max-w-4xl' : 'max-w-2xl'
        } border-l-0 sm:border-l-[3px] border-[#171717] bg-[#FFF5E8] flex flex-col shadow-none sm:shadow-[-8px_0px_0px_#171717]`}
      >
        <div
          className={`flex items-start justify-between gap-3 sm:gap-4 border-b-[3px] border-[#171717] px-4 py-4 sm:px-6 sm:py-5 ${HEADER_ACCENTS[accent]}`}
        >
          <div className="min-w-0">
            <h2 className="text-lg sm:text-xl font-bold tracking-tight truncate">{title}</h2>
            {subtitle && (
              <p className="text-xs font-medium opacity-90 mt-0.5 line-clamp-2">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close panel"
            className="nb-btn shrink-0 rounded-xl bg-white p-2.5 sm:p-2 text-[#171717]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-4 sm:p-6">{children}</div>
      </div>
    </div>
  );
}
