import type {
  AudioTrackInfo,
  ConnectionMode,
  JellyfinSession,
  MediaAlbum,
  MediaItem,
  SortMode,
} from '../types/media';
import {
  isAndroidTV,
  isStandaloneDirectTVApp,
  isTVPlatform,
  isWebOSTV,
} from '../utils/tvNavigation';

const CLIENT_NAME = 'JellyFlow';
const CLIENT_VERSION = '1.0.0';

function getOrCreateDeviceId(): string {
  const key = 'jellyflow_device_id';
  try {
    const existing = localStorage.getItem(key);
    if (existing) return existing;
    const generated =
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `jf-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(key, generated);
    return generated;
  } catch {
    return 'jellyflow-web-session';
  }
}

export function normalizeServerUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (!/^https?:\/\//i.test(trimmed)) {
    // Port 8096 is Jellyfin's default plain HTTP port; default others to HTTPS
    if (/:8096(\/|$)/.test(trimmed)) {
      return `http://${trimmed}`;
    }
    return `https://${trimmed}`;
  }
  return trimmed;
}

export function isPrivateOrLocalServerUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(normalizeServerUrl(rawUrl));
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (
      host === 'localhost' ||
      host === '::1' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal')
    ) {
      return true;
    }
    if (/^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host)) {
      return true;
    }
    const m172 = host.match(/^172\.(\d+)\./);
    if (m172) {
      const second = Number(m172[1]);
      if (second >= 16 && second <= 31) return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function isElectronDesktop(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(
    (window as unknown as { jellyflowDesktop?: { isElectron?: boolean } })
      .jellyflowDesktop?.isElectron
  );
}

export function isMixedContentUrl(rawUrl: string): boolean {
  if (typeof window === 'undefined') return false;
  if (isElectronDesktop() || isStandaloneDirectTVApp()) return false;
  const clean = normalizeServerUrl(rawUrl);
  return window.location.protocol === 'https:' && clean.startsWith('http://');
}

function getDeviceLabel(): string {
  if (isWebOSTV()) return 'LG webOS TV';
  if (isAndroidTV()) return 'Android TV';
  if (isElectronDesktop()) return 'Desktop Windows';
  return 'Web Browser';
}

export function buildMediaBrowserAuthHeader(token?: string): string {
  const deviceId = getOrCreateDeviceId();
  const device = getDeviceLabel();
  const base = `MediaBrowser Client="${CLIENT_NAME}", Device="${device}", DeviceId="${deviceId}", Version="${CLIENT_VERSION}"`;
  return token ? `${base}, Token="${token}"` : base;
}

// Simple LRU cache for blazing-fast back/forward navigation across albums & folders
interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

class QueryLruCache {
  private map = new Map<string, CacheEntry<unknown>>();
  private maxEntries = 48;

  get<T>(key: string): T | null {
    const entry = this.map.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.map.delete(key);
      return null;
    }
    // refresh recency
    this.map.delete(key);
    this.map.set(key, entry);
    return entry.value as T;
  }

  set<T>(key: string, value: T, ttlMs = 120_000): void {
    if (this.map.size >= this.maxEntries) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey) this.map.delete(oldestKey);
    }
    this.map.set(key, { value, expiresAt: Date.now() + ttlMs });
  }

  clear(): void {
    this.map.clear();
  }
}

export const jellyfinCache = new QueryLruCache();

class DirectNetworkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DirectNetworkError';
  }
}

function canUseProxyFallback(cleanUrl: string): boolean {
  if (isStandaloneDirectTVApp()) return false;
  return isElectronDesktop() || !isPrivateOrLocalServerUrl(cleanUrl);
}

function buildDirectFailureMessage(cleanServer: string): string {
  const isPrivate = isPrivateOrLocalServerUrl(cleanServer);
  const isMixed = isMixedContentUrl(cleanServer);

  if (isPrivate && isMixed) {
    return 'Il browser blocca la connessione da questa pagina HTTPS verso un indirizzo HTTP locale (es. 192.168.x.x:8096) per protezione Mixed Content. Usa l’app desktop Windows (.exe) oppure un dominio HTTPS pubblico per il tuo Jellyfin.';
  }
  if (isPrivate) {
    return 'Impossibile raggiungere il server Jellyfin locale. Verifica che il server sia acceso, sulla stessa rete e raggiungibile all’indirizzo indicato.';
  }
  if (isMixed) {
    return 'Il browser blocca le richieste dirette verso server HTTP da una pagina HTTPS. Prova con https:// oppure usa la modalità Proxy Server.';
  }
  return 'Connessione diretta bloccata dal browser (CORS, certificato SSL o server irraggiungibile). Passa alla modalità Proxy Server oppure verifica l’indirizzo del server.';
}

async function jellyfinFetch<T>(
  serverUrl: string,
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'DELETE';
    token?: string;
    body?: Record<string, unknown>;
    mode: ConnectionMode;
    skipAuthHeader?: boolean;
  }
): Promise<T> {
  const cleanServer = normalizeServerUrl(serverUrl);
  const authHeader = buildMediaBrowserAuthHeader(options.token);
  const method = options.method || 'GET';

  if (options.mode === 'proxy') {
    const proxyUrl = `/api/jellyfin/proxy?path=${encodeURIComponent(path)}`;
    const headers: Record<string, string> = {
      'x-jellyfin-server': cleanServer,
      Accept: 'application/json',
    };
    if (!options.skipAuthHeader) {
      headers['x-jellyfin-auth'] = authHeader;
    }
    if (options.token) {
      headers['x-jellyfin-token'] = options.token;
    }
    if (options.body) {
      headers['Content-Type'] = 'application/json';
    }
    const resp = await fetch(proxyUrl, {
      method,
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
    if (!resp.ok) {
      const errBody = await resp.json().catch(() => ({}));
      throw new Error(
        (errBody as { error?: string }).error ||
          `Errore proxy (${resp.status}): impossibile comunicare con Jellyfin.`
      );
    }
    if (resp.status === 204) return {} as T;
    return (await resp.json()) as T;
  }

  // Direct browser-to-Jellyfin mode (best for LAN / Tailscale / CORS-enabled HTTPS servers)
  const targetUrl = `${cleanServer}${path}`;
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (!options.skipAuthHeader) {
    headers['Authorization'] = authHeader;
  }
  if (options.body) {
    headers['Content-Type'] = 'application/json';
  }

  let resp: Response;
  try {
    resp = await fetch(targetUrl, {
      method,
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
  } catch {
    throw new DirectNetworkError(buildDirectFailureMessage(cleanServer));
  }

  if (!resp.ok) {
    if (resp.status === 401) {
      throw new Error('Credenziali non valide o token scaduto.');
    }
    throw new Error(`Il server Jellyfin ha risposto con errore HTTP ${resp.status}.`);
  }
  if (resp.status === 204) return {} as T;
  return (await resp.json()) as T;
}

export interface PublicSystemInfo {
  ServerName: string;
  Version: string;
  Id: string;
  resolvedMode?: ConnectionMode;
}

export async function pingJellyfinServer(
  serverUrl: string,
  mode: ConnectionMode
): Promise<PublicSystemInfo> {
  const cleanUrl = normalizeServerUrl(serverUrl);
  try {
    const info = await jellyfinFetch<PublicSystemInfo>(
      cleanUrl,
      '/System/Info/Public',
      { mode, skipAuthHeader: true }
    );
    return { ...info, resolvedMode: mode };
  } catch (err) {
    // Automatically fall back to Proxy Mode for public servers (or LAN servers inside Electron desktop)
    if (
      mode === 'direct' &&
      err instanceof DirectNetworkError &&
      canUseProxyFallback(cleanUrl)
    ) {
      const info = await jellyfinFetch<PublicSystemInfo>(
        cleanUrl,
        '/System/Info/Public',
        { mode: 'proxy', skipAuthHeader: true }
      );
      return { ...info, resolvedMode: 'proxy' };
    }
    throw err;
  }
}

interface AuthResponse {
  AccessToken: string;
  User: {
    Id: string;
    Name: string;
  };
}

export async function authenticateWithPassword(
  serverUrl: string,
  username: string,
  password: string,
  mode: ConnectionMode
): Promise<JellyfinSession> {
  const cleanUrl = normalizeServerUrl(serverUrl);
  const info = await pingJellyfinServer(cleanUrl, mode);
  let activeMode: ConnectionMode = info.resolvedMode || mode;

  let auth: AuthResponse;
  try {
    auth = await jellyfinFetch<AuthResponse>(
      cleanUrl,
      '/Users/AuthenticateByName',
      {
        method: 'POST',
        mode: activeMode,
        body: { Username: username, Pw: password },
      }
    );
  } catch (err) {
    if (
      activeMode === 'direct' &&
      err instanceof DirectNetworkError &&
      canUseProxyFallback(cleanUrl)
    ) {
      activeMode = 'proxy';
      auth = await jellyfinFetch<AuthResponse>(
        cleanUrl,
        '/Users/AuthenticateByName',
        {
          method: 'POST',
          mode: 'proxy',
          body: { Username: username, Pw: password },
        }
      );
    } else {
      throw err;
    }
  }

  jellyfinCache.clear();
  return {
    serverUrl: cleanUrl,
    serverName: info.ServerName || 'Server Jellyfin',
    serverVersion: info.Version || '',
    userId: auth.User.Id,
    username: auth.User.Name,
    accessToken: auth.AccessToken,
    connectionMode: activeMode,
  };
}

interface JellyfinUserDto {
  Id: string;
  Name: string;
}

export async function authenticateWithApiKey(
  serverUrl: string,
  apiKey: string,
  preferredUsername: string,
  mode: ConnectionMode
): Promise<JellyfinSession> {
  const cleanUrl = normalizeServerUrl(serverUrl);
  const info = await pingJellyfinServer(cleanUrl, mode);
  let activeMode: ConnectionMode = info.resolvedMode || mode;

  let users: JellyfinUserDto[];
  try {
    users = await jellyfinFetch<JellyfinUserDto[]>(cleanUrl, '/Users', {
      mode: activeMode,
      token: apiKey,
    });
  } catch (err) {
    if (
      activeMode === 'direct' &&
      err instanceof DirectNetworkError &&
      canUseProxyFallback(cleanUrl)
    ) {
      activeMode = 'proxy';
      users = await jellyfinFetch<JellyfinUserDto[]>(cleanUrl, '/Users', {
        mode: 'proxy',
        token: apiKey,
      });
    } else {
      throw err;
    }
  }

  if (!Array.isArray(users) || users.length === 0) {
    throw new Error('Nessun utente trovato su questo server Jellyfin.');
  }
  const matched =
    (preferredUsername &&
      users.find(
        (u) => u.Name.toLowerCase() === preferredUsername.trim().toLowerCase()
      )) ||
    users[0];

  jellyfinCache.clear();
  return {
    serverUrl: cleanUrl,
    serverName: info.ServerName || 'Server Jellyfin',
    serverVersion: info.Version || '',
    userId: matched.Id,
    username: matched.Name,
    accessToken: apiKey,
    connectionMode: activeMode,
  };
}

function buildMediaEndpointUrl(
  session: JellyfinSession,
  jellyfinPath: string
): string {
  if (session.connectionMode === 'proxy') {
    const sep = jellyfinPath.includes('?') ? '&' : '?';
    const pathWithKey = `${jellyfinPath}${sep}api_key=${encodeURIComponent(
      session.accessToken
    )}`;
    return `/api/jellyfin/stream?server=${encodeURIComponent(
      session.serverUrl
    )}&path=${encodeURIComponent(pathWithKey)}`;
  }
  const sep = jellyfinPath.includes('?') ? '&' : '?';
  return `${session.serverUrl}${jellyfinPath}${sep}api_key=${encodeURIComponent(
    session.accessToken
  )}`;
}

export interface VideoStreamUrlSet {
  directUrl: string;
  hlsUrl: string;
  transcodeUrl: string;
}

export function buildJellyfinVideoStreamUrls(
  session: JellyfinSession,
  itemId: string,
  mediaSourceId?: string,
  audioStreamIndex?: number,
  transcodeStartSec = 0,
  sessionNonce = 0,
  forceVideoTranscode = false
): VideoStreamUrlSet {
  const deviceId = getOrCreateDeviceId();
  const safeStartSec = Math.max(0, Math.floor(transcodeStartSec));
  const playSessionId = `jf-${itemId.slice(0, 8)}-${audioStreamIndex ?? 'def'}-${safeStartSec}-${sessionNonce}`;
  const sourceParam = mediaSourceId
    ? `&MediaSourceId=${encodeURIComponent(mediaSourceId)}`
    : `&MediaSourceId=${encodeURIComponent(itemId)}`;
  const audioParam =
    typeof audioStreamIndex === 'number'
      ? `&AudioStreamIndex=${encodeURIComponent(String(audioStreamIndex))}`
      : '';
  const startTicksParam =
    safeStartSec > 0 ? `&StartTimeTicks=${safeStartSec * 10_000_000}` : '';
  const videoCopyParam = forceVideoTranscode
    ? '&AllowVideoStreamCopy=false'
    : '';

  const directUrl = buildMediaEndpointUrl(
    session,
    `/Videos/${encodeURIComponent(itemId)}/stream?static=true${sourceParam}`
  );

  // Jellyfin adaptive HLS playlist (remuxes compatible 8-bit H.264 or transcodes MOV/HEVC/10-bit/HDR/ProRes to 8-bit H.264 + AAC stereo)
  const hlsUrl = buildMediaEndpointUrl(
    session,
    `/Videos/${encodeURIComponent(
      itemId
    )}/master.m3u8?DeviceId=${encodeURIComponent(
      deviceId
    )}&PlaySessionId=${encodeURIComponent(
      playSessionId
    )}&VideoCodec=h264&AudioCodec=aac&VideoBitrate=16000000&AudioBitrate=256000&MaxWidth=3840&MaxVideoBitDepth=8&Profile=high&Level=51&RequireAvc=true&TranscodingMaxAudioChannels=2&SegmentContainer=ts&BreakOnNonKeyFrames=true${videoCopyParam}${sourceParam}${audioParam}`
  );

  // Progressive MP4 universal safety-net fallback (forces full 8-bit H.264/AAC re-encode, never copies broken MOV/codec streams)
  const transcodeUrl = buildMediaEndpointUrl(
    session,
    `/Videos/${encodeURIComponent(
      itemId
    )}/stream.mp4?DeviceId=${encodeURIComponent(
      deviceId
    )}&PlaySessionId=${encodeURIComponent(
      playSessionId
    )}&VideoCodec=h264&AudioCodec=aac&MaxWidth=1920&MaxVideoBitDepth=8&Profile=high&Level=41&VideoBitrate=12000000&AudioBitrate=192000&TranscodingMaxAudioChannels=2&AllowVideoStreamCopy=false&AllowAudioStreamCopy=false&EnableAutoStreamCopy=false${sourceParam}${audioParam}${startTicksParam}`
  );

  return { directUrl, hlsUrl, transcodeUrl };
}

interface JellyfinItemDto {
  Id: string;
  Name: string;
  Type: string;
  MediaType?: string;
  CollectionType?: string;
  ChildCount?: number;
  PremiereDate?: string;
  DateCreated?: string;
  Width?: number;
  Height?: number;
  RunTimeTicks?: number;
  Overview?: string;
  ImageTags?: { Primary?: string };
  UserData?: { IsFavorite?: boolean };
  CameraMake?: string;
  CameraModel?: string;
  Aperture?: number;
  ExposureTime?: number;
  IsoSpeedRating?: number;
  FocalLength?: number;
  Path?: string;
  MediaSources?: Array<{
    Id?: string;
    Path?: string;
    Container?: string;
    Size?: number;
    Bitrate?: number;
    DefaultAudioStreamIndex?: number | null;
    MediaStreams?: Array<{
      Index?: number;
      Type?: string;
      Codec?: string;
      Profile?: string;
      PixelFormat?: string;
      VideoRange?: string;
      VideoRangeType?: string;
      Language?: string;
      DisplayTitle?: string;
      Title?: string;
      Channels?: number;
      SampleRate?: number;
      BitDepth?: number;
      IsDefault?: boolean;
      IsExternal?: boolean;
      Width?: number;
      Height?: number;
      AverageFrameRate?: number;
      RealFrameRate?: number;
    }>;
  }>;
}

interface JellyfinItemsResult {
  Items: JellyfinItemDto[];
  TotalRecordCount: number;
}

export async function fetchJellyfinLibraries(
  session: JellyfinSession
): Promise<MediaAlbum[]> {
  const cacheKey = `views:${session.serverUrl}:${session.userId}`;
  const cached = jellyfinCache.get<MediaAlbum[]>(cacheKey);
  if (cached) return cached;

  const data = await jellyfinFetch<JellyfinItemsResult>(
    session.serverUrl,
    `/Users/${encodeURIComponent(session.userId)}/Views`,
    { mode: session.connectionMode, token: session.accessToken }
  );

  const albums: MediaAlbum[] = (data.Items || []).map((item) => {
    const tag = item.ImageTags?.Primary
      ? `&tag=${encodeURIComponent(item.ImageTags.Primary)}`
      : '';
    return {
      id: item.Id,
      name: item.Name,
      collectionType: item.CollectionType,
      itemCount: item.ChildCount,
      coverUrl: item.ImageTags?.Primary
        ? buildMediaEndpointUrl(
            session,
            `/Items/${item.Id}/Images/Primary?maxWidth=640&quality=82&format=webp${tag}`
          )
        : undefined,
      origin: 'jellyfin',
    };
  });

  jellyfinCache.set(cacheKey, albums, 180_000);
  return albums;
}

function formatShutterSpeed(exposure?: number): string | undefined {
  if (!exposure || exposure <= 0) return undefined;
  if (exposure >= 1) return `${exposure.toFixed(1)}s`;
  const denom = Math.round(1 / exposure);
  return `1/${denom}s`;
}

export interface FetchItemsResult {
  items: MediaItem[];
  folders: MediaAlbum[];
  totalCount: number;
}

export async function fetchJellyfinMediaItems(
  session: JellyfinSession,
  params: {
    parentId?: string;
    albumName?: string;
    recursive: boolean;
    sortMode: SortMode;
    favoritesOnly?: boolean;
    startIndex?: number;
    limit?: number;
  }
): Promise<FetchItemsResult> {
  const sortMap: Record<SortMode, { sortBy: string; sortOrder: string }> = {
    'date-desc': { sortBy: 'PremiereDate,DateCreated,SortName', sortOrder: 'Descending' },
    'date-asc': { sortBy: 'PremiereDate,DateCreated,SortName', sortOrder: 'Ascending' },
    'name-asc': { sortBy: 'SortName', sortOrder: 'Ascending' },
  };

  const { sortBy, sortOrder } = sortMap[params.sortMode];
  const qs = new URLSearchParams({
    Recursive: params.recursive ? 'true' : 'false',
    IncludeItemTypes: params.recursive
      ? 'Photo,Video,Movie,Episode'
      : 'Photo,Video,Movie,Episode,Folder,PhotoAlbum',
    SortBy: sortBy,
    SortOrder: sortOrder,
    Fields:
      'Path,MediaSources,MediaStreams,Width,Height,DateCreated,PremiereDate,Overview,UserData,CameraMake,CameraModel,ExposureTime,FocalLength,Aperture,IsoSpeedRating',
    StartIndex: String(params.startIndex ?? 0),
    Limit: String(params.limit ?? 150),
    EnableImageTypes: 'Primary',
  });

  if (params.parentId && params.parentId !== 'all') {
    qs.set('ParentId', params.parentId);
  }
  if (params.favoritesOnly) {
    qs.set('Filters', 'IsFavorite');
  }

  const cacheKey = `items:${session.serverUrl}:${session.userId}:${qs.toString()}`;
  const cached = jellyfinCache.get<FetchItemsResult>(cacheKey);
  if (cached) return cached;

  const data = await jellyfinFetch<JellyfinItemsResult>(
    session.serverUrl,
    `/Users/${encodeURIComponent(session.userId)}/Items?${qs.toString()}`,
    { mode: session.connectionMode, token: session.accessToken }
  );

  const folders: MediaAlbum[] = [];
  const items: MediaItem[] = [];

  for (const dto of data.Items || []) {
    const tagParam = dto.ImageTags?.Primary
      ? `&tag=${encodeURIComponent(dto.ImageTags.Primary)}`
      : '';

    if (dto.Type === 'Folder' || dto.Type === 'PhotoAlbum') {
      folders.push({
        id: dto.Id,
        name: dto.Name,
        itemCount: dto.ChildCount,
        coverUrl: dto.ImageTags?.Primary
          ? buildMediaEndpointUrl(
              session,
              `/Items/${dto.Id}/Images/Primary?maxWidth=640&quality=82&format=webp${tagParam}`
            )
          : undefined,
        origin: 'jellyfin',
        isFolder: true,
      });
      continue;
    }

    const isVideo =
      dto.MediaType === 'Video' ||
      dto.Type === 'Video' ||
      dto.Type === 'Movie' ||
      dto.Type === 'Episode';

    const source = dto.MediaSources?.[0];
    const streams = source?.MediaStreams || [];
    const videoStreamsList = streams.filter(
      (s) => s.Type === 'Video' && !s.IsExternal
    );
    const validVideoStreams = videoStreamsList.filter(
      (s) =>
        (typeof s.Width !== 'number' || s.Width > 0) &&
        (typeof s.Height !== 'number' || s.Height > 0)
    );
    const videoPool =
      validVideoStreams.length > 0 ? validVideoStreams : videoStreamsList;
    const videoStream =
      videoPool.find((s) => (s.Codec || '').toLowerCase() !== 'mjpeg') ||
      videoPool[0] ||
      streams.find((s) => s.Type === 'Video');

    // Ignore ghost/corrupted audio streams with 0 channels or 0 Hz sample rate (common in old camera MPG/MOV/AVI files)
    const validAudioStreams = streams.filter(
      (s) =>
        s.Type === 'Audio' &&
        (typeof s.Channels !== 'number' || s.Channels > 0) &&
        (typeof s.SampleRate !== 'number' || s.SampleRate > 0)
    );
    const isExternalAudioStream = (s: (typeof validAudioStreams)[number]) =>
      Boolean(s.IsExternal) ||
      /\b(esterno|external)\b/i.test(s.DisplayTitle || '');
    const isDefaultTaggedAudio = (s: (typeof validAudioStreams)[number]) =>
      Boolean(s.IsDefault) ||
      /\b(predefinito|default)\b/i.test(s.DisplayTitle || '');

    // Always prefer embedded (internal) audio tracks over external sidecar tracks ("Esterno")
    const internalAudioStreams = validAudioStreams.filter(
      (s) => !isExternalAudioStream(s)
    );
    const externalAudioStreams = validAudioStreams.filter((s) =>
      isExternalAudioStream(s)
    );
    const preferredAudioPool =
      internalAudioStreams.length > 0
        ? internalAudioStreams
        : externalAudioStreams;

    const defaultFromSource =
      typeof source?.DefaultAudioStreamIndex === 'number'
        ? preferredAudioPool.find(
            (s) => s.Index === source.DefaultAudioStreamIndex
          )
        : undefined;
    const primaryAudio =
      preferredAudioPool.find((s) => isDefaultTaggedAudio(s)) ||
      defaultFromSource ||
      preferredAudioPool[0];

    // Keep internal embedded tracks first (with primaryAudio at the top) and external tracks last
    const orderedAudioStreams = [
      ...(primaryAudio ? [primaryAudio] : []),
      ...internalAudioStreams.filter((s) => s !== primaryAudio),
      ...externalAudioStreams.filter((s) => s !== primaryAudio),
    ];

    const rawPath = source?.Path || dto.Path || '';
    const extMatch = rawPath.match(/\.([a-zA-Z0-9]{2,6})(?:$|[?#])/);
    const fileExtension = extMatch ? extMatch[1].toUpperCase() : undefined;
    const rawContainer = source?.Container?.toUpperCase();
    // FFprobe often reports "MOV,MP4,M4A,3GP,3G2,MJ2" for both .mp4 and .mov; prefer the real file extension when available
    const resolvedContainer =
      fileExtension &&
      (!rawContainer ||
        rawContainer.includes(',') ||
        rawContainer === 'QUICKTIME')
        ? fileExtension
        : rawContainer || fileExtension;

    const audioTracks: AudioTrackInfo[] = orderedAudioStreams.map((s, idx) => ({
      index: typeof s.Index === 'number' ? s.Index : idx + 1,
      title:
        s.DisplayTitle ||
        [
          s.Language ? s.Language.toUpperCase() : `Traccia ${idx + 1}`,
          s.Codec ? s.Codec.toUpperCase() : null,
          s.Channels ? `${s.Channels}ch` : null,
        ]
          .filter(Boolean)
          .join(' · '),
      language: s.Language,
      codec: (s.Codec || 'unknown').toUpperCase(),
      channels: s.Channels,
      isDefault: Boolean(primaryAudio && s.Index === primaryAudio.Index),
    }));

    const width = videoStream?.Width || dto.Width || (isVideo ? 1920 : 1600);
    const height = videoStream?.Height || dto.Height || (isVideo ? 1080 : 1200);
    const durationSec = dto.RunTimeTicks
      ? Math.max(1, Math.round(dto.RunTimeTicks / 10_000_000))
      : undefined;

    const onTV = isTVPlatform();
    const thumbnailUrl = buildMediaEndpointUrl(
      session,
      `/Items/${dto.Id}/Images/Primary?maxWidth=${onTV ? 480 : 640}&quality=${onTV ? 78 : 82}&format=webp${tagParam}`
    );
    const fullUrl = buildMediaEndpointUrl(
      session,
      `/Items/${dto.Id}/Images/Primary?maxWidth=${onTV ? 1920 : 2560}&quality=${onTV ? 88 : 90}&format=webp${tagParam}`
    );

    const videoStreams = isVideo
      ? buildJellyfinVideoStreamUrls(
          session,
          dto.Id,
          source?.Id,
          primaryAudio?.Index
        )
      : undefined;

    items.push({
      id: dto.Id,
      title: dto.Name,
      kind: isVideo ? 'video' : 'photo',
      origin: 'jellyfin',
      albumId: params.parentId || 'all',
      albumName: params.albumName || 'Libreria Jellyfin',
      dateTaken: dto.PremiereDate || dto.DateCreated || new Date().toISOString(),
      width,
      height,
      aspectRatio: width / Math.max(1, height),
      durationSec,
      thumbnailUrl,
      fullUrl,
      mediaSourceId: source?.Id,
      videoDirectUrl: videoStreams?.directUrl,
      videoHlsUrl: videoStreams?.hlsUrl,
      videoTranscodeUrl: videoStreams?.transcodeUrl,
      audioTracks: audioTracks.length > 0 ? audioTracks : undefined,
      isFavorite: Boolean(dto.UserData?.IsFavorite),
      description: dto.Overview,
      exif: {
        cameraMake: dto.CameraMake,
        cameraModel: dto.CameraModel,
        aperture: dto.Aperture ? `f/${dto.Aperture}` : undefined,
        shutterSpeed: formatShutterSpeed(dto.ExposureTime),
        iso: dto.IsoSpeedRating,
        focalLength: dto.FocalLength ? `${Math.round(dto.FocalLength)} mm` : undefined,
        videoCodec: videoStream?.Codec?.toUpperCase(),
        videoBitDepth: videoStream?.BitDepth,
        videoProfile: videoStream?.Profile,
        pixelFormat: videoStream?.PixelFormat,
        videoRange: videoStream?.VideoRange,
        videoRangeType: videoStream?.VideoRangeType,
        audioCodec: primaryAudio?.Codec?.toUpperCase(),
        audioChannels: primaryAudio?.Channels,
        container: resolvedContainer,
        fileExtension,
        bitrateMbps: source?.Bitrate
          ? `${(source.Bitrate / 1_000_000).toFixed(1)} Mbps`
          : undefined,
        fps: videoStream?.RealFrameRate
          ? Math.round(videoStream.RealFrameRate)
          : videoStream?.AverageFrameRate
          ? Math.round(videoStream.AverageFrameRate)
          : undefined,
        fileSizeMb: source?.Size
          ? `${(source.Size / (1024 * 1024)).toFixed(1)} MB`
          : undefined,
      },
    });
  }

  const result: FetchItemsResult = {
    items,
    folders,
    totalCount: data.TotalRecordCount ?? items.length,
  };

  jellyfinCache.set(cacheKey, result, 90_000);
  return result;
}

export async function toggleJellyfinFavorite(
  session: JellyfinSession,
  itemId: string,
  nextFavorite: boolean
): Promise<void> {
  await jellyfinFetch(
    session.serverUrl,
    `/Users/${encodeURIComponent(session.userId)}/FavoriteItems/${encodeURIComponent(
      itemId
    )}`,
    {
      method: nextFavorite ? 'POST' : 'DELETE',
      mode: session.connectionMode,
      token: session.accessToken,
    }
  );
  jellyfinCache.clear();
}

export interface QuickConnectInitResult {
  secret: string;
  code: string;
  resolvedMode: ConnectionMode;
  serverUrl: string;
  serverName: string;
  serverVersion: string;
}

interface JellyfinQuickConnectDto {
  Secret: string;
  Code: string;
  Authenticated?: boolean;
}

export async function initiateJellyfinQuickConnect(
  serverUrl: string,
  mode: ConnectionMode
): Promise<QuickConnectInitResult> {
  const cleanUrl = normalizeServerUrl(serverUrl);
  const info = await pingJellyfinServer(cleanUrl, mode);
  let activeMode: ConnectionMode = info.resolvedMode || mode;

  let data: JellyfinQuickConnectDto;
  try {
    data = await jellyfinFetch<JellyfinQuickConnectDto>(
      cleanUrl,
      '/QuickConnect/Initiate',
      { method: 'POST', mode: activeMode }
    );
  } catch (err) {
    if (
      activeMode === 'direct' &&
      err instanceof DirectNetworkError &&
      canUseProxyFallback(cleanUrl)
    ) {
      activeMode = 'proxy';
      data = await jellyfinFetch<JellyfinQuickConnectDto>(
        cleanUrl,
        '/QuickConnect/Initiate',
        { method: 'POST', mode: 'proxy' }
      );
    } else if (err instanceof Error && /401|403|404|405/i.test(err.message)) {
      throw new Error(
        'Quick Connect non è attivo su questo server Jellyfin. Attivalo in Dashboard Jellyfin → Generali → Quick Connect.'
      );
    } else {
      throw err;
    }
  }

  if (!data?.Secret || !data?.Code) {
    throw new Error(
      'Quick Connect non ha restituito un codice valido. Verifica che sia abilitato sul server Jellyfin.'
    );
  }

  return {
    secret: data.Secret,
    code: data.Code,
    resolvedMode: activeMode,
    serverUrl: cleanUrl,
    serverName: info.ServerName || 'Server Jellyfin',
    serverVersion: info.Version || '',
  };
}

export async function pollJellyfinQuickConnect(
  serverUrl: string,
  secret: string,
  mode: ConnectionMode
): Promise<{ authenticated: boolean }> {
  const cleanUrl = normalizeServerUrl(serverUrl);
  const data = await jellyfinFetch<JellyfinQuickConnectDto>(
    cleanUrl,
    `/QuickConnect/Connect?secret=${encodeURIComponent(secret)}`,
    { method: 'GET', mode }
  );
  return { authenticated: Boolean(data?.Authenticated) };
}

export async function authenticateWithQuickConnect(
  serverUrl: string,
  secret: string,
  mode: ConnectionMode
): Promise<JellyfinSession> {
  const cleanUrl = normalizeServerUrl(serverUrl);
  const info = await pingJellyfinServer(cleanUrl, mode);
  const activeMode: ConnectionMode = info.resolvedMode || mode;

  const auth = await jellyfinFetch<AuthResponse>(
    cleanUrl,
    '/Users/AuthenticateWithQuickConnect',
    {
      method: 'POST',
      mode: activeMode,
      body: { Secret: secret },
    }
  );

  jellyfinCache.clear();
  return {
    serverUrl: cleanUrl,
    serverName: info.ServerName || 'Server Jellyfin',
    serverVersion: info.Version || '',
    userId: auth.User.Id,
    username: auth.User.Name,
    accessToken: auth.AccessToken,
    connectionMode: activeMode,
  };
}
