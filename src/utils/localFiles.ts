import type { MediaItem } from '../types/media';

function extractVideoMetadata(
  objectUrl: string
): Promise<{ width: number; height: number; durationSec: number; thumbnailUrl: string }> {
  return new Promise((resolve) => {
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;
    video.src = objectUrl;

    const fallback = () => {
      resolve({ width: 1920, height: 1080, durationSec: 10, thumbnailUrl: '' });
    };

    const timer = window.setTimeout(fallback, 4000);

    video.onloadedmetadata = () => {
      const targetTime = Math.min(0.6, Math.max(0.05, (video.duration || 1) * 0.1));
      try {
        video.currentTime = targetTime;
      } catch {
        window.clearTimeout(timer);
        resolve({
          width: video.videoWidth || 1920,
          height: video.videoHeight || 1080,
          durationSec: Math.max(1, Math.round(video.duration || 1)),
          thumbnailUrl: '',
        });
      }
    };

    video.onseeked = () => {
      window.clearTimeout(timer);
      let thumb = '';
      try {
        const w = Math.min(640, video.videoWidth || 640);
        const h = Math.round(
          (w * (video.videoHeight || 360)) / Math.max(1, video.videoWidth || 640)
        );
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(video, 0, 0, w, h);
          thumb = canvas.toDataURL('image/jpeg', 0.8);
        }
      } catch {
        thumb = '';
      }
      resolve({
        width: video.videoWidth || 1920,
        height: video.videoHeight || 1080,
        durationSec: Math.max(1, Math.round(video.duration || 1)),
        thumbnailUrl: thumb,
      });
    };

    video.onerror = () => {
      window.clearTimeout(timer);
      fallback();
    };
  });
}

function extractImageDimensions(
  objectUrl: string
): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      resolve({
        width: img.naturalWidth || 1600,
        height: img.naturalHeight || 1200,
      });
    };
    img.onerror = () => resolve({ width: 1600, height: 1200 });
    img.src = objectUrl;
  });
}

export async function importLocalMediaFiles(fileList: FileList): Promise<MediaItem[]> {
  const files = Array.from(fileList).filter(
    (f) => f.type.startsWith('image/') || f.type.startsWith('video/')
  );

  const results = await Promise.all(
    files.map(async (file, index): Promise<MediaItem> => {
      const objectUrl = URL.createObjectURL(file);
      const isVideo = file.type.startsWith('video/');
      const title = file.name.replace(/\.[^.]+$/, '');
      const dateTaken = new Date(file.lastModified || Date.now()).toISOString();
      const sizeMb = `${(file.size / (1024 * 1024)).toFixed(1)} MB`;
      const ext = file.name.split('.').pop()?.toUpperCase() || (isVideo ? 'VIDEO' : 'IMG');

      if (isVideo) {
        const meta = await extractVideoMetadata(objectUrl);
        return {
          id: `local-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 7)}`,
          title,
          kind: 'video',
          origin: 'local',
          albumId: 'local-uploads',
          albumName: 'File locali caricati',
          dateTaken,
          width: meta.width,
          height: meta.height,
          aspectRatio: meta.width / Math.max(1, meta.height),
          durationSec: meta.durationSec,
          thumbnailUrl: meta.thumbnailUrl,
          fullUrl: meta.thumbnailUrl,
          videoDirectUrl: objectUrl,
          isFavorite: false,
          exif: {
            container: ext,
            fileSizeMb: sizeMb,
          },
        };
      }

      const dims = await extractImageDimensions(objectUrl);
      return {
        id: `local-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 7)}`,
        title,
        kind: 'photo',
        origin: 'local',
        albumId: 'local-uploads',
        albumName: 'File locali caricati',
        dateTaken,
        width: dims.width,
        height: dims.height,
        aspectRatio: dims.width / Math.max(1, dims.height),
        thumbnailUrl: objectUrl,
        fullUrl: objectUrl,
        isFavorite: false,
        exif: {
          container: ext,
          fileSizeMb: sizeMb,
        },
      };
    })
  );

  return results;
}
