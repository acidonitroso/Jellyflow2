import test from 'node:test';
import assert from 'node:assert/strict';
import type { MediaItem } from '../types/media';
import {
  isWindowsPlatform,
  resolveMediaDownloadTarget,
  sanitizeWindowsFilename,
} from './mediaDownload';

test('isWindowsPlatform returns true only for Windows desktop/browser and false for TV/macOS/Linux/mobile', () => {
  assert.equal(isWindowsPlatform({ electronPlatform: 'win32', isTV: false }), true);
  assert.equal(isWindowsPlatform({ electronPlatform: 'darwin', isTV: false }), false);
  assert.equal(isWindowsPlatform({ electronPlatform: 'linux', isTV: false }), false);
  assert.equal(
    isWindowsPlatform({
      platform: 'Win32',
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0.0.0',
      isTV: false,
    }),
    true
  );
  assert.equal(
    isWindowsPlatform({
      platform: 'MacIntel',
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
      isTV: false,
    }),
    false
  );
  assert.equal(
    isWindowsPlatform({
      platform: 'Linux x86_64',
      userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36',
      isTV: false,
    }),
    false
  );
  assert.equal(
    isWindowsPlatform({
      platform: 'Win32',
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
      isTV: true,
    }),
    false
  );
  assert.equal(
    isWindowsPlatform({
      platform: '',
      userAgent: 'Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36',
      isTV: false,
    }),
    false
  );
});

test('sanitizeWindowsFilename removes illegal Windows characters and trailing dots', () => {
  assert.equal(
    sanitizeWindowsFilename('Vacanza: Mare/Sole? <2026>.. '),
    'Vacanza Mare Sole 2026'
  );
  assert.equal(sanitizeWindowsFilename('   ...  '), 'jellyflow-media');
});

test('resolveMediaDownloadTarget prioritizes Jellyfin original downloadUrl and preserves extensions', () => {
  const jfVideo: MediaItem = {
    id: 'jf-1',
    title: 'Tramonto 4K',
    kind: 'video',
    origin: 'jellyfin',
    albumId: 'a1',
    albumName: 'Viaggi',
    dateTaken: '2026-08-01T12:00:00Z',
    width: 3840,
    height: 2160,
    aspectRatio: 16 / 9,
    thumbnailUrl: 'https://jf.example/thumb.webp',
    fullUrl: 'https://jf.example/full.webp',
    downloadUrl: 'https://jf.example/Items/jf-1/Download?api_key=abc',
    videoDirectUrl: 'https://jf.example/Videos/jf-1/stream?static=true',
    isFavorite: false,
    exif: { container: 'mkv' },
  };
  const target = resolveMediaDownloadTarget(jfVideo);
  assert.deepEqual(target, {
    url: 'https://jf.example/Items/jf-1/Download?api_key=abc',
    filename: 'Tramonto 4K.mkv',
    isDemoPosterFallback: false,
  });
});

test('resolveMediaDownloadTarget handles demo photos and synthetic demo videos cleanly', () => {
  const demoPhoto: MediaItem = {
    id: 'd-1',
    title: 'Costiera Amalfitana',
    kind: 'photo',
    origin: 'demo',
    albumId: 'demo',
    albumName: 'Demo',
    dateTaken: '2026-08-01T12:00:00Z',
    width: 4000,
    height: 3000,
    aspectRatio: 4 / 3,
    thumbnailUrl: '/assets/amalfi.jpg',
    fullUrl: '/assets/amalfi.jpg',
    isFavorite: false,
    exif: { container: 'JPEG' },
  };
  assert.deepEqual(resolveMediaDownloadTarget(demoPhoto), {
    url: '/assets/amalfi.jpg',
    filename: 'Costiera Amalfitana.jpg',
    isDemoPosterFallback: false,
  });

  const demoVideo: MediaItem = {
    ...demoPhoto,
    id: 'd-2',
    title: 'Alba Dolomiti',
    kind: 'video',
    demoMotion: 'alpine-pan',
    exif: { container: 'MP4' },
  };
  assert.deepEqual(resolveMediaDownloadTarget(demoVideo), {
    url: '/assets/amalfi.jpg',
    filename: 'Alba Dolomiti.jpg',
    isDemoPosterFallback: true,
  });
});
