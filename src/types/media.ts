export type MediaKind = 'photo' | 'video';

export type SourceOrigin = 'demo' | 'jellyfin' | 'local';

export type ConnectionMode = 'direct' | 'proxy';

export type PlaybackStreamMode = 'auto' | 'direct' | 'hls' | 'transcode';

export type PlaybackOrderMode = 'repeat-all' | 'repeat-one' | 'shuffle';

export interface AudioTrackInfo {
  index: number;
  title: string;
  language?: string;
  codec: string;
  channels?: number;
  isDefault?: boolean;
}

export interface MediaExif {
  cameraMake?: string;
  cameraModel?: string;
  aperture?: string;
  shutterSpeed?: string;
  iso?: number;
  focalLength?: string;
  videoCodec?: string;
  videoBitDepth?: number;
  videoProfile?: string;
  pixelFormat?: string;
  videoRange?: string;
  videoRangeType?: string;
  audioCodec?: string;
  audioChannels?: number;
  container?: string;
  fileExtension?: string;
  bitrateMbps?: string;
  fps?: number;
  fileSizeMb?: string;
}

export interface MediaItem {
  id: string;
  title: string;
  kind: MediaKind;
  origin: SourceOrigin;
  albumId: string;
  albumName: string;
  dateTaken: string; // ISO date string
  width: number;
  height: number;
  aspectRatio: number;
  durationSec?: number; // present for video
  thumbnailUrl: string;
  fullUrl: string;
  /** Original file download URL (Jellyfin /Items/{id}/Download) */
  downloadUrl?: string;
  /** Jellyfin media source identifier for multi-track & HLS streaming */
  mediaSourceId?: string;
  /** Primary playable stream URL (Direct Play for Jellyfin or blob URL for local) */
  videoDirectUrl?: string;
  /** Adaptive HLS master playlist URL (/Videos/{id}/master.m3u8) */
  videoHlsUrl?: string;
  /** Transcoded H.264/AAC progressive MP4 fallback URL */
  videoTranscodeUrl?: string;
  /** Available audio streams reported by Jellyfin */
  audioTracks?: AudioTrackInfo[];
  /** Motion profile for interactive demo video synthesis */
  demoMotion?: 'alpine-pan' | 'drone-orbit' | 'night-glide';
  isFavorite: boolean;
  location?: string;
  description?: string;
  exif?: MediaExif;
}

export interface MediaAlbum {
  id: string;
  name: string;
  collectionType?: string;
  itemCount?: number;
  coverUrl?: string;
  origin: SourceOrigin;
  isFolder?: boolean;
}

export interface JellyfinSession {
  serverUrl: string;
  serverName: string;
  serverVersion: string;
  userId: string;
  username: string;
  accessToken: string; // Held strictly in React memory
  connectionMode: ConnectionMode;
}

export type FilterKind = 'all' | 'photo' | 'video';
export type SortMode = 'date-desc' | 'date-asc' | 'name-asc';
export type GridDensity = 'compact' | 'standard' | 'large';
export type NavSection = 'library' | 'albums' | 'favorites' | 'server';
