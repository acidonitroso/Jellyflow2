import { memo, useEffect, useMemo, type RefObject } from 'react';
import { Film, Play } from 'lucide-react';
import type { MediaItem } from '../types/media';
import { computeFilmstripWindow } from '../utils/filmstripWindow';
import { isTVPlatform } from '../utils/tvNavigation';

interface FilmstripBarProps {
  items: MediaItem[];
  currentIndex: number;
  visible: boolean;
  stripRef: RefObject<HTMLDivElement | null>;
  onSelectIndex: (idx: number) => void;
}

const FILMSTRIP_WINDOW_RADIUS = 15;

export const FilmstripBar = memo(function FilmstripBar({
  items,
  currentIndex,
  visible,
  stripRef,
  onSelectIndex,
}: FilmstripBarProps) {
  const { start, end } = useMemo(
    () => computeFilmstripWindow(items.length, currentIndex, FILMSTRIP_WINDOW_RADIUS),
    [items.length, currentIndex]
  );

  const windowedItems = useMemo(
    () => (items.length === 0 ? [] : items.slice(start, end + 1)),
    [items, start, end]
  );

  // Keep active thumbnail centered horizontally inside the bottom filmstrip
  // Uses strip.scrollTo (never scrollIntoView) so ancestor stage containers NEVER jump vertically
  useEffect(() => {
    if (!visible) return;
    const strip = stripRef.current;
    if (!strip) return;
    const activeEl = strip.querySelector<HTMLElement>(
      `[data-filmstrip-idx="${currentIndex}"]`
    );
    if (activeEl) {
      const targetLeft = Math.max(
        0,
        activeEl.offsetLeft - (strip.clientWidth - activeEl.offsetWidth) / 2
      );
      strip.scrollTo({
        left: targetLeft,
        behavior: isTVPlatform() ? 'auto' : 'smooth',
      });
    }
  }, [currentIndex, visible, stripRef]);

  return (
    <div
      ref={stripRef}
      data-tv-hscroll="true"
      className="relative mx-auto flex max-w-5xl items-center gap-2 overflow-x-auto pb-1 pt-0.5"
    >
      {windowedItems.map((entry, offset) => {
        const idx = start + offset;
        const active = idx === currentIndex;
        return (
          <button
            key={entry.id}
            type="button"
            data-filmstrip-idx={idx}
            onClick={() => onSelectIndex(idx)}
            aria-label={`Vai a ${entry.title}`}
            className={`relative h-12 w-16 shrink-0 overflow-hidden rounded-md transition-[transform,opacity] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FACC15] focus-visible:opacity-100 ${
              active
                ? 'ring-2 ring-[#2563EB] opacity-100 scale-105'
                : 'opacity-55 hover:opacity-90'
            }`}
          >
            {entry.thumbnailUrl ? (
              <img
                src={entry.thumbnailUrl}
                alt={entry.title}
                loading="lazy"
                decoding="async"
                referrerPolicy="no-referrer"
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center bg-[#18181B]">
                <Film className="h-4 w-4 text-zinc-500" aria-hidden="true" />
              </div>
            )}
            {entry.kind === 'video' && (
              <span
                aria-hidden="true"
                className="absolute bottom-1 right-1 flex h-4 w-4 items-center justify-center rounded-full bg-black/80 text-white"
              >
                <Play className="ml-0.5 h-2.5 w-2.5 fill-current" />
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
});
