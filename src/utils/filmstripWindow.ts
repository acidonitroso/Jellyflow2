export interface FilmstripWindow {
  start: number;
  end: number;
}

/**
 * Computes an inclusive sliding index window [start, end] centered around currentIndex
 * so large libraries never mount hundreds of off-screen filmstrip thumbnails in the DOM.
 */
export function computeFilmstripWindow(
  totalItems: number,
  currentIndex: number,
  radius = 15
): FilmstripWindow {
  if (totalItems <= 0) {
    return { start: 0, end: -1 };
  }
  const safeRadius = Math.max(0, Math.floor(radius));
  const maxVisible = safeRadius * 2 + 1;
  if (totalItems <= maxVisible) {
    return { start: 0, end: totalItems - 1 };
  }
  const clampedCurrent = Math.max(0, Math.min(totalItems - 1, currentIndex));
  let start = clampedCurrent - safeRadius;
  let end = clampedCurrent + safeRadius;

  if (start < 0) {
    end = Math.min(totalItems - 1, end + -start);
    start = 0;
  } else if (end >= totalItems) {
    start = Math.max(0, start - (end - (totalItems - 1)));
    end = totalItems - 1;
  }

  return { start, end };
}
