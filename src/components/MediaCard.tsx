import { memo, useState } from 'react';
import { Download, Film, Heart, Image as ImageIcon, Play } from 'lucide-react';
import type { MediaItem } from '../types/media';
import { formatDuration, formatItalianDate, formatResolutionLabel } from '../utils/formatters';

interface MediaCardProps {
  item: MediaItem;
  index: number;
  onOpen: (index: number) => void;
  onToggleFavorite: (item: MediaItem) => void;
  onDownload?: (item: MediaItem) => void;
}

export const MediaCard = memo(function MediaCard({
  item,
  index,
  onOpen,
  onToggleFavorite,
  onDownload,
}: MediaCardProps) {
  const [imgError, setImgError] = useState(false);
  const [imgLoaded, setImgLoaded] = useState(false);
  const [isHovered, setIsHovered] = useState(false);

  const isVideo = item.kind === 'video';
  const resLabel = formatResolutionLabel(item.width, item.height);
  const dateLabel = formatItalianDate(item.dateTaken);

  return (
    <article
      className="gallery-card group relative overflow-hidden rounded-xl border border-white/[0.08] bg-[#111114] transition-[transform,border-color] duration-150 ease-out hover:border-white/20"
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
    >
      <button
        type="button"
        onClick={() => onOpen(index)}
        data-tv-primary={index === 0 ? 'true' : undefined}
        className="block w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#2563EB] focus-visible:bg-white/[0.03]"
        aria-label={`Apri ${isVideo ? 'video' : 'foto'}: ${item.title}`}
      >
        <div className="relative aspect-[4/3] w-full overflow-hidden bg-[#18181B]">
          {/* Fallback container when thumbnail is missing or failed */}
          {(!item.thumbnailUrl || imgError) && (
            <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-gradient-to-br from-[#18181B] to-[#0E0E11] px-4 text-center">
              {isVideo ? (
                <Film className="h-7 w-7 text-zinc-500" aria-hidden="true" />
              ) : (
                <ImageIcon className="h-7 w-7 text-zinc-500" aria-hidden="true" />
              )}
              <span className="max-w-full truncate text-xs text-zinc-400">
                {item.title}
              </span>
            </div>
          )}

          {item.thumbnailUrl && !imgError && (
            <img
              src={item.thumbnailUrl}
              alt={item.title}
              loading="lazy"
              decoding="async"
              referrerPolicy="no-referrer"
              onLoad={() => setImgLoaded(true)}
              onError={() => setImgError(true)}
              className={`h-full w-full object-cover transition-[transform,opacity] duration-200 ease-out ${
                imgLoaded ? 'opacity-100' : 'opacity-0'
              } ${
                isHovered && isVideo && item.origin === 'demo'
                  ? 'scale-110 translate-x-1'
                  : 'group-hover:scale-[1.03]'
              }`}
            />
          )}

          {/* Live muted video hover preview for real Jellyfin & local videos */}
          {isVideo && isHovered && item.videoDirectUrl && (
            <video
              src={item.videoDirectUrl}
              muted
              autoPlay
              loop
              playsInline
              preload="metadata"
              className="pointer-events-none absolute inset-0 h-full w-full object-cover"
            />
          )}

          {/* Measured contrast scrim for bottom metadata legibility */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/85 via-black/25 to-transparent opacity-90 transition-opacity duration-200 group-hover:opacity-100"
          />

          {/* Center play affordance strictly for video items */}
          {isVideo && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="flex h-11 w-11 items-center justify-center rounded-full bg-black/75 text-white ring-1 ring-white/25 transition-transform duration-150 group-hover:scale-110 group-hover:bg-[#2563EB]">
                <Play className="ml-0.5 h-5 w-5 fill-current" aria-hidden="true" />
              </div>
            </div>
          )}

          {/* Compact bottom-right timecode for videos */}
          {isVideo && item.durationSec ? (
            <span className="pointer-events-none absolute right-2.5 top-2.5 rounded bg-black/85 px-1.5 py-0.5 font-mono text-[11px] font-medium tabular-nums text-zinc-100">
              {formatDuration(item.durationSec)}
            </span>
          ) : null}

          {/* Clean unboxed title + separator metadata */}
          <div className="absolute inset-x-0 bottom-0 p-3.5">
            <h3 className="truncate text-sm font-medium tracking-[0.01em] text-zinc-100">
              {item.title}
            </h3>
            <div className="mt-1 flex items-center gap-1.5 text-xs text-zinc-300/85">
              <span>{isVideo ? 'Video' : 'Foto'}</span>
              {resLabel && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-[11px] tabular-nums">{resLabel}</span>
                </>
              )}
              {dateLabel && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="truncate">{dateLabel}</span>
                </>
              )}
            </div>
          </div>
        </div>
      </button>

      {/* Card quick actions: Favorite + Windows-only Download (skipped by TV D-Pad so arrows jump cleanly between media cards) */}
      <div className="absolute left-2 top-2 flex items-center gap-1.5">
        <button
          type="button"
          data-tv-skip="true"
          onClick={(e) => {
            e.stopPropagation();
            onToggleFavorite(item);
          }}
          aria-label={
            item.isFavorite
              ? `Rimuovi ${item.title} dai preferiti`
              : `Aggiungi ${item.title} ai preferiti`
          }
          className={`flex h-10 w-10 items-center justify-center rounded-full transition-[opacity,background-color,color] duration-150 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] ${
            item.isFavorite
              ? 'bg-black/75 text-rose-400 opacity-100'
              : 'bg-black/60 text-zinc-200 opacity-0 group-hover:opacity-100 hover:bg-black/80 hover:text-white'
          }`}
        >
          <Heart
            className={`h-4 w-4 ${item.isFavorite ? 'fill-current' : ''}`}
            aria-hidden="true"
          />
        </button>

        {onDownload && (
          <button
            type="button"
            data-tv-skip="true"
            onClick={(e) => {
              e.stopPropagation();
              onDownload(item);
            }}
            title={`Scarica ${isVideo ? 'video' : 'foto'}`}
            aria-label={`Scarica ${isVideo ? 'video' : 'foto'}: ${item.title}`}
            className="flex h-10 w-10 items-center justify-center rounded-full bg-black/65 text-zinc-200 opacity-0 transition-[opacity,background-color,color] duration-150 group-hover:opacity-100 hover:bg-[#2563EB] hover:text-white focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </div>
    </article>
  );
});
