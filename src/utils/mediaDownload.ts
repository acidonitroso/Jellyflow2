import type { MediaItem } from '../types/media';
import { isTVPlatform } from './tvNavigation';

export interface PlatformEnv {
  electronPlatform?: string;
  userAgent?: string;
  platform?: string;
  isTV?: boolean;
}

interface DesktopDownloadBridge {
  isElectron?: boolean;
  platform?: string;
  download?: (url: string, filename: string) => Promise<boolean>;
}

function getDesktopBridge(): DesktopDownloadBridge | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as unknown as { jellyflowDesktop?: DesktopDownloadBridge })
    .jellyflowDesktop;
}

/**
 * Returns true strictly on Windows desktop (Windows Electron app or Windows web browser),
 * and false on TV platforms (LG webOS, Android TV), macOS, Linux, iOS, and Android.
 */
export function isWindowsPlatform(env?: PlatformEnv): boolean {
  const isTV = env?.isTV ?? isTVPlatform();
  if (isTV) return false;

  const electronPlatform =
    env !== undefined ? env.electronPlatform : getDesktopBridge()?.platform;
  if (electronPlatform) {
    return electronPlatform.toLowerCase() === 'win32';
  }

  const navPlatform =
    env !== undefined
      ? env.platform ?? ''
      : typeof navigator !== 'undefined'
      ? navigator.platform || ''
      : '';
  const ua =
    env !== undefined
      ? env.userAgent ?? ''
      : typeof navigator !== 'undefined'
      ? navigator.userAgent || ''
      : '';

  if (/android|web0s|webos|iphone|ipad|ipod|smarttv|googletv|bravia/i.test(ua)) {
    return false;
  }

  return (
    /^win/i.test(navPlatform) ||
    /windows|win32|win64|wow64/i.test(ua)
  );
}

const VALID_EXTENSIONS = new Set([
  'jpg',
  'jpeg',
  'png',
  'webp',
  'gif',
  'heic',
  'heif',
  'avif',
  'bmp',
  'tif',
  'tiff',
  'mp4',
  'mkv',
  'mov',
  'webm',
  'avi',
  'm4v',
  'ts',
  'mts',
  'm2ts',
  'wmv',
  '3gp',
]);

function normalizeExtension(raw?: string): string | null {
  if (!raw) return null;
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/^\.+/, '')
    .split(/[,/\s;]+/)[0];
  if (!cleaned) return null;
  if (cleaned === 'jpeg') return 'jpg';
  return VALID_EXTENSIONS.has(cleaned) ? cleaned : null;
}

function extractExtensionFromUrl(url?: string): string | null {
  if (!url || url.startsWith('blob:') || url.startsWith('data:')) return null;
  try {
    const parsed = new URL(url, 'https://jellyflow.local');
    const lastSeg = parsed.pathname.split('/').pop() || '';
    const dotIdx = lastSeg.lastIndexOf('.');
    if (dotIdx <= 0) return null;
    return normalizeExtension(lastSeg.slice(dotIdx + 1));
  } catch {
    return null;
  }
}

export function sanitizeWindowsFilename(rawTitle: string): string {
  const cleaned = rawTitle
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '');
  return (cleaned || 'jellyflow-media').slice(0, 120);
}

export function resolveMediaDownloadTarget(item: MediaItem): {
  url: string;
  filename: string;
  isDemoPosterFallback: boolean;
} | null {
  const isDemoVideoFallback =
    item.origin === 'demo' && item.kind === 'video' && !item.videoDirectUrl;

  const url =
    item.origin === 'jellyfin'
      ? item.downloadUrl ||
        (item.kind === 'video'
          ? item.videoDirectUrl || item.videoTranscodeUrl || item.fullUrl
          : item.fullUrl)
      : item.kind === 'video'
      ? item.videoDirectUrl || item.fullUrl
      : item.fullUrl;

  if (!url) return null;

  const ext = isDemoVideoFallback
    ? 'jpg'
    : normalizeExtension(item.exif?.fileExtension) ||
      normalizeExtension(item.exif?.container) ||
      extractExtensionFromUrl(url) ||
      (item.kind === 'video' ? 'mp4' : 'jpg');

  const safeBase = sanitizeWindowsFilename(item.title);
  const alreadyHasExt = new RegExp(`\\.${ext}$`, 'i').test(safeBase);
  const filename = alreadyHasExt ? safeBase : `${safeBase}.${ext}`;

  return {
    url,
    filename,
    isDemoPosterFallback: isDemoVideoFallback,
  };
}

export interface DownloadResult {
  ok: boolean;
  filename?: string;
  isDemoPosterFallback?: boolean;
  error?: string;
}

/**
 * Triggers a native file download on Windows (Electron Save dialog when inside the Windows desktop app,
 * or browser download anchor on Windows web browsers).
 */
export async function downloadMediaItem(item: MediaItem): Promise<DownloadResult> {
  if (!isWindowsPlatform()) {
    return { ok: false, error: 'Download disponibile solo su Windows.' };
  }

  const target = resolveMediaDownloadTarget(item);
  if (!target) {
    return { ok: false, error: 'File sorgente non disponibile per il download.' };
  }

  const desktop = getDesktopBridge();
  if (
    desktop?.isElectron &&
    desktop.platform === 'win32' &&
    typeof desktop.download === 'function' &&
    !target.url.startsWith('blob:') &&
    !target.url.startsWith('data:')
  ) {
    try {
      const absoluteUrl = new URL(target.url, window.location.href).toString();
      const started = await desktop.download(absoluteUrl, target.filename);
      if (started) {
        return {
          ok: true,
          filename: target.filename,
          isDemoPosterFallback: target.isDemoPosterFallback,
        };
      }
    } catch {
      // Fall through to standard anchor download
    }
  }

  try {
    const anchor = document.createElement('a');
    anchor.href = target.url;
    anchor.download = target.filename;
    anchor.rel = 'noopener noreferrer';
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    window.setTimeout(() => {
      anchor.remove();
    }, 100);
    return {
      ok: true,
      filename: target.filename,
      isDemoPosterFallback: target.isDemoPosterFallback,
    };
  } catch {
    return { ok: false, error: 'Impossibile avviare il download del file.' };
  }
}
