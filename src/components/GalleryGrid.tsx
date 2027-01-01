import { useEffect, useRef, useState } from 'react';
import { Folder } from 'lucide-react';
import type { GridDensity, MediaAlbum, MediaItem } from '../types/media';
import { MediaCard } from './MediaCard';

interface GalleryGridProps {
  items: MediaItem[];
  folders?: MediaAlbum[];
  density: GridDensity;
  resetKey?: string;
  onOpenItem: (index: number) => void;
  onOpenFolder?: (folder: MediaAlbum) => void;
  onToggleFavorite: (item: MediaItem) => void;
}

const GRID_CLASSES: Record<GridDensity, string> = {
  compact: 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3',
  standard: 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4',
  large: 'grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5',
};

const PAGE_CHUNK = 48;

export function GalleryGrid({
  items,
  folders = [],
  density,
  resetKey,
  onOpenItem,
  onOpenFolder,
  onToggleFavorite,
}: GalleryGridProps) {
  const [visibleCount, setVisibleCount] = useState(PAGE_CHUNK);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  // Reset rendered window ONLY when folder/sort/filter identity changes (never when background pagination appends items)
  const effectiveResetKey = resetKey ?? (items[0]?.id || 'empty');
  useEffect(() => {
    setVisibleCount(PAGE_CHUNK);
  }, [effectiveResetKey]);

  // Progressive IntersectionObserver windowing for smooth 60fps scrolling on large Jellyfin libraries
  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || visibleCount >= items.length) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setVisibleCount((prev) => Math.min(items.length, prev + PAGE_CHUNK));
        }
      },
      { rootMargin: '600px' }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [visibleCount, items.length]);

  const visibleItems = items.slice(0, visibleCount);

  return (
    <div className="space-y-8">
      {folders.length > 0 && onOpenFolder && (
        <section aria-label="Cartelle e sotto-album">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-medium text-zinc-400">
              Cartelle ({folders.length})
            </h2>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {folders.map((folder) => (
              <button
                key={folder.id}
                type="button"
                onClick={() => onOpenFolder(folder)}
                className="group flex items-center gap-3.5 rounded-xl border border-white/[0.08] bg-[#111114] p-3 text-left transition-colors duration-150 hover:border-white/20 hover:bg-[#16161B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FACC15]"
              >
                <div className="relative h-14 w-16 shrink-0 overflow-hidden rounded-lg bg-[#18181B]">
                  {folder.coverUrl ? (
                    <img
                      src={folder.coverUrl}
                      alt={folder.name}
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-zinc-500">
                      <Folder className="h-5 w-5" aria-hidden="true" />
                    </div>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-zinc-100 group-hover:text-white">
                    {folder.name}
                  </p>
                  {typeof folder.itemCount === 'number' && (
                    <p className="mt-0.5 font-mono text-xs tabular-nums text-zinc-400">
                      {folder.itemCount} elementi
                    </p>
                  )}
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      <div className={`grid ${GRID_CLASSES[density]}`}>
        {visibleItems.map((item, idx) => (
          <MediaCard
            key={item.id}
            item={item}
            index={idx}
            onOpen={onOpenItem}
            onToggleFavorite={onToggleFavorite}
          />
        ))}
      </div>

      {visibleCount < items.length && (
        <div ref={sentinelRef} className="flex justify-center py-6">
          <button
            type="button"
            onClick={() => setVisibleCount((prev) => Math.min(items.length, prev + PAGE_CHUNK))}
            className="rounded-lg border border-white/10 bg-[#111114] px-5 py-2.5 text-sm font-medium text-zinc-200 transition-colors hover:border-white/25 hover:text-white"
          >
            Carica altri elementi ({items.length - visibleCount} rimanenti)
          </button>
        </div>
      )}
    </div>
  );
}
