import { memo } from 'react';
import { Play } from 'lucide-react';
import type { NavSection } from '../types/media';

interface TopBarProps {
  activeSection: NavSection;
  onSelectSection: (section: NavSection) => void;
  onStartSequence: () => void;
  canStartSequence: boolean;
}

const NAV_ITEMS: Array<{ id: NavSection; label: string }> = [
  { id: 'library', label: 'Libreria' },
  { id: 'albums', label: 'Album' },
  { id: 'favorites', label: 'Preferiti' },
  { id: 'server', label: 'Server' },
];

export const TopBar = memo(function TopBar({
  activeSection,
  onSelectSection,
  onStartSequence,
  canStartSequence,
}: TopBarProps) {
  return (
    <header
      data-tv-sticky-header="true"
      className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#09090B]/96"
    >
      <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between px-3 sm:h-16 sm:flex-nowrap sm:gap-8 sm:px-6 lg:px-8">
        {/* Zone 1: Single-element Brand wordmark */}
        <button
          type="button"
          onClick={() => onSelectSection('library')}
          className="order-1 flex h-12 items-center font-display text-lg font-bold tracking-tight text-zinc-100 whitespace-nowrap shrink-0 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] rounded-sm sm:h-auto"
        >
          JellyFlow
        </button>

        {/* Zone 2: Clean single-line text navigation links (dedicated full-width row on <640px phones, centered single row on TV/desktop) */}
        <nav
          aria-label="Navigazione principale"
          className="order-3 flex h-11 w-full items-center justify-between border-t border-white/[0.06] sm:order-2 sm:h-full sm:w-auto sm:justify-start sm:gap-7 sm:border-t-0"
        >
          {NAV_ITEMS.map((item) => {
            const isActive = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectSection(item.id)}
                className={`relative flex h-full items-center px-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] rounded-sm sm:px-0 sm:text-sm ${
                  isActive
                    ? 'text-white'
                    : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                {item.label}
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 bottom-0 h-[2px] bg-[#2563EB]"
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Single primary action */}
        <div className="order-2 shrink-0 sm:order-3">
          <button
            type="button"
            onClick={onStartSequence}
            disabled={!canStartSequence}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-3 py-1.5 text-xs font-medium text-white transition-colors duration-150 hover:bg-[#1D4ED8] disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 sm:gap-2 sm:px-4 sm:py-2 sm:text-sm"
          >
            <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
            <span>Avvia sequenza</span>
          </button>
        </div>
      </div>
    </header>
  );
});
