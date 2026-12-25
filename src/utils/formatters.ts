export function formatDuration(seconds?: number): string {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return '0:00';
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function formatItalianDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('it-IT', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(date);
}

export function formatResolutionLabel(width?: number, height?: number): string {
  if (!width || !height) return '';
  const maxDim = Math.max(width, height);
  if (maxDim >= 3800) return '4K';
  if (maxDim >= 2500) return '2.5K';
  if (maxDim >= 1900) return '1080p';
  if (maxDim >= 1200) return '720p';
  return `${width}×${height}`;
}
