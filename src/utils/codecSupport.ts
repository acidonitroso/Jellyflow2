import type { MediaItem, PlaybackStreamMode } from '../types/media';

export interface BrowserCodecCapabilities {
  h264: boolean;
  hevc8: boolean;
  hevc10: boolean;
  vp9: boolean;
  av1: boolean;
  aac: boolean;
  mp3: boolean;
  opus: boolean;
  flac: boolean;
  ac3: boolean;
  eac3: boolean;
  nativeHls: boolean;
}

let cachedCaps: BrowserCodecCapabilities | null = null;

function canPlay(video: HTMLVideoElement, mime: string): boolean {
  try {
    const res = video.canPlayType(mime);
    return res === 'probably' || res === 'maybe';
  } catch {
    return false;
  }
}

export function getBrowserCodecCapabilities(): BrowserCodecCapabilities {
  if (cachedCaps) return cachedCaps;
  if (typeof document === 'undefined') {
    return {
      h264: true,
      hevc8: false,
      hevc10: false,
      vp9: true,
      av1: false,
      aac: true,
      mp3: true,
      opus: true,
      flac: true,
      ac3: false,
      eac3: false,
      nativeHls: false,
    };
  }

  const v = document.createElement('video');
  cachedCaps = {
    h264: canPlay(v, 'video/mp4; codecs="avc1.640028"'),
    hevc8:
      canPlay(v, 'video/mp4; codecs="hvc1.1.6.L93.B0"') ||
      canPlay(v, 'video/mp4; codecs="hev1.1.6.L93.B0"'),
    hevc10:
      canPlay(v, 'video/mp4; codecs="hvc1.2.4.L120.B0"') ||
      canPlay(v, 'video/mp4; codecs="hev1.2.4.L120.B0"'),
    vp9: canPlay(v, 'video/webm; codecs="vp9"'),
    av1: canPlay(v, 'video/mp4; codecs="av01.0.08M.08"'),
    aac: canPlay(v, 'audio/mp4; codecs="mp4a.40.2"'),
    mp3: canPlay(v, 'audio/mpeg'),
    opus: canPlay(v, 'audio/webm; codecs="opus"'),
    flac: canPlay(v, 'audio/flac'),
    ac3: canPlay(v, 'audio/mp4; codecs="ac-3"'),
    eac3: canPlay(v, 'audio/mp4; codecs="ec-3"'),
    nativeHls: canPlay(v, 'application/vnd.apple.mpegurl'),
  };
  return cachedCaps;
}

export interface StreamDecision {
  recommendedMode: Exclude<PlaybackStreamMode, 'auto'>;
  reason: string;
  needsTranscode: boolean;
  /** When true, Jellyfin HLS/MP4 must re-encode the video stream instead of copying it (e.g. 10-bit, 4:2:2, HDR/Dolby Vision, ProRes, MJPEG) */
  forceVideoTranscode: boolean;
}

// Note: QuickTime .MOV is intentionally EXCLUDED from Direct Play because browsers & Android WebView
// frequently reject video/quicktime, stall on EOF moov atoms, or fail on Apple/camera PCM/ALAC/HDR/ProRes tracks.
const DIRECT_SAFE_CONTAINERS = new Set(['mp4', 'm4v', 'webm']);
const UNSUPPORTED_AUDIO_EXACT = new Set([
  'dts',
  'dca',
  'truehd',
  'mlp',
  'alac',
  'apac',
  'wmav2',
  'wmapro',
  'wmav1',
  'mp1',
  'mp2',
  'sowt',
  'twos',
  'in24',
  'in32',
  'raw',
  'ulaw',
  'alaw',
]);
const UNSUPPORTED_AUDIO_PREFIXES = ['pcm', 'adpcm', 'amr', 'qdm', 'wma'];

function isUnsupportedAudioCodec(audioCodec: string): boolean {
  if (!audioCodec) return false;
  if (UNSUPPORTED_AUDIO_EXACT.has(audioCodec)) return true;
  return UNSUPPORTED_AUDIO_PREFIXES.some((prefix) => audioCodec.startsWith(prefix));
}

function needsForcedVideoReencode(
  videoCodec: string,
  bitDepth: number,
  videoProfile: string,
  pixelFormat: string,
  videoRange: string,
  videoRangeType: string
): { force: boolean; reason?: string } {
  if (
    pixelFormat &&
    /(422|444|gbr|rgb|p210|p410|yuyv|uyvy)/i.test(pixelFormat)
  ) {
    return {
      force: true,
      reason: `Profilo colore ${pixelFormat} convertito in H.264 4:2:0 8-bit`,
    };
  }

  if (
    videoProfile &&
    /(4:2:2|4:4:4|high 10|high10|hi10|prores|rext)/i.test(videoProfile)
  ) {
    return {
      force: true,
      reason: `Profilo video ${videoProfile} convertito in H.264 8-bit compatibile`,
    };
  }

  if (
    videoRangeType &&
    /(dovi|dolby)/i.test(videoRangeType)
  ) {
    return {
      force: true,
      reason: 'Video Dolby Vision adattato automaticamente in H.264 SDR compatibile',
    };
  }

  if ((videoCodec === 'h264' || videoCodec === 'avc' || videoCodec === 'avc1') && bitDepth >= 10) {
    return {
      force: true,
      reason: 'Video H.264 10-bit convertito automaticamente in H.264 8-bit via HLS',
    };
  }

  if (
    videoCodec &&
    !['h264', 'avc', 'avc1', 'hevc', 'h265', 'vp9', 'vp8', 'av1'].includes(videoCodec)
  ) {
    return {
      force: true,
      reason: `Codec video ${videoCodec.toUpperCase()} convertito automaticamente in H.264 via HLS`,
    };
  }

  if (
    (videoRange === 'hdr' || /(hlg|hdr)/i.test(videoRangeType)) &&
    (videoCodec === 'hevc' || videoCodec === 'h265')
  ) {
    // HDR/HLG HEVC (such as iPhone MOV HDR) often renders black or washed-out in WebView/browsers without tonemapping
    return {
      force: true,
      reason: 'Video HDR/HLG convertito automaticamente in H.264 8-bit via HLS',
    };
  }

  return { force: false };
}

/**
 * Inspects Jellyfin container, file extension, video codec, profile, pixel format, HDR range,
 * bit depth, and audio codec against the current browser's real decoders so MOV/HEVC/HDR/ProRes/
 * PCM/AC3/DTS/TrueHD/MKV videos never freeze, hang on loading, or start muted.
 */
export function analyzeCodecCompatibility(
  item: MediaItem,
  selectedAudioCodec?: string
): StreamDecision {
  if (item.origin !== 'jellyfin') {
    return {
      recommendedMode: 'direct',
      reason: 'Riproduzione locale nativa nel browser',
      needsTranscode: false,
      forceVideoTranscode: false,
    };
  }

  const caps = getBrowserCodecCapabilities();
  const fileExt = (item.exif?.fileExtension || '').toLowerCase().trim();
  const rawContainer = (item.exif?.container || '').toLowerCase().trim();
  const containerTokens = rawContainer
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
  // Prefer actual file extension when available; otherwise fall back to Jellyfin's container token
  const effectiveContainer = fileExt || containerTokens[0] || '';
  const isQuickTimeMov =
    fileExt === 'mov' ||
    fileExt === 'qt' ||
    rawContainer === 'mov' ||
    rawContainer === 'quicktime' ||
    (containerTokens.length === 1 && containerTokens[0] === 'mov');

  const videoCodec = (item.exif?.videoCodec || '').toLowerCase();
  const videoProfile = (item.exif?.videoProfile || '').toLowerCase();
  const pixelFormat = (item.exif?.pixelFormat || '').toLowerCase();
  const videoRange = (item.exif?.videoRange || '').toLowerCase();
  const videoRangeType = (item.exif?.videoRangeType || '').toLowerCase();
  const audioCodec = (selectedAudioCodec || item.exif?.audioCodec || '').toLowerCase();
  const bitDepth = item.exif?.videoBitDepth || 8;

  const forcedCheck = needsForcedVideoReencode(
    videoCodec,
    bitDepth,
    videoProfile,
    pixelFormat,
    videoRange,
    videoRangeType
  );
  const hlsOrTranscode: Exclude<PlaybackStreamMode, 'auto'> = item.videoHlsUrl
    ? 'hls'
    : 'transcode';

  // 1. Check hard video profile/HDR/4:2:2/non-standard codec constraints first
  if (forcedCheck.force) {
    return {
      recommendedMode: hlsOrTranscode,
      reason:
        forcedCheck.reason ||
        'Video adattato automaticamente in H.264 8-bit compatibile via HLS',
      needsTranscode: true,
      forceVideoTranscode: true,
    };
  }

  // 2. QuickTime .MOV files: always route via HLS (remuxes 8-bit H.264 or transcodes HEVC/audio cleanly)
  if (isQuickTimeMov) {
    const isIncompatibleVideoForHlsCopy =
      videoCodec === 'hevc' ||
      videoCodec === 'h265' ||
      videoCodec === 'av1' ||
      videoCodec === 'vp9' ||
      videoCodec === 'vp8' ||
      bitDepth >= 10;
    return {
      recommendedMode: hlsOrTranscode,
      reason: isIncompatibleVideoForHlsCopy
        ? 'File QuickTime MOV convertito automaticamente in H.264/AAC via HLS'
        : 'File QuickTime MOV adattato automaticamente via HLS per piena compatibilità',
      needsTranscode: true,
      forceVideoTranscode: isIncompatibleVideoForHlsCopy,
    };
  }

  // 3. Check container compatibility (MKV, AVI, TS, M2TS, WMV, FLV, etc.)
  if (effectiveContainer && !DIRECT_SAFE_CONTAINERS.has(effectiveContainer)) {
    const isIncompatibleVideoForHlsCopy =
      videoCodec === 'hevc' ||
      videoCodec === 'h265' ||
      videoCodec === 'av1' ||
      videoCodec === 'vp9' ||
      videoCodec === 'vp8' ||
      bitDepth >= 10;
    return {
      recommendedMode: hlsOrTranscode,
      reason: `Contenitore ${effectiveContainer.toUpperCase()} adattato automaticamente via HLS per piena compatibilità`,
      needsTranscode: true,
      forceVideoTranscode: isIncompatibleVideoForHlsCopy,
    };
  }

  // 4. Check audio codec compatibility (prevents silent video on PCM/ALAC/AC3/EAC3/DTS/TrueHD)
  if (audioCodec) {
    if (isUnsupportedAudioCodec(audioCodec)) {
      return {
        recommendedMode: hlsOrTranscode,
        reason: `Audio ${audioCodec.toUpperCase()} convertito automaticamente in AAC per evitare video muti`,
        needsTranscode: true,
        forceVideoTranscode: false,
      };
    }
    if (audioCodec === 'ac3' && !caps.ac3) {
      return {
        recommendedMode: hlsOrTranscode,
        reason: 'Audio AC3 convertito automaticamente in AAC per questo dispositivo',
        needsTranscode: true,
        forceVideoTranscode: false,
      };
    }
    if (audioCodec === 'eac3' && !caps.eac3) {
      return {
        recommendedMode: hlsOrTranscode,
        reason: 'Audio E-AC3 (Dolby Digital Plus) convertito automaticamente in AAC',
        needsTranscode: true,
        forceVideoTranscode: false,
      };
    }
    if (audioCodec === 'opus' && effectiveContainer !== 'webm' && !caps.opus) {
      return {
        recommendedMode: hlsOrTranscode,
        reason: 'Audio Opus adattato automaticamente via HLS',
        needsTranscode: true,
        forceVideoTranscode: false,
      };
    }
  }

  // 5. Check video codec & 10-bit profile compatibility against device decoders
  if (videoCodec === 'hevc' || videoCodec === 'h265') {
    const supported = bitDepth >= 10 ? caps.hevc10 : caps.hevc8;
    if (!supported) {
      return {
        recommendedMode: hlsOrTranscode,
        reason: `Video HEVC ${bitDepth}-bit transcodificato automaticamente in H.264/AAC via HLS`,
        needsTranscode: true,
        forceVideoTranscode: true,
      };
    }
  } else if (videoCodec === 'av1' && !caps.av1) {
    return {
      recommendedMode: hlsOrTranscode,
      reason: 'Video AV1 adattato automaticamente in H.264 via HLS',
      needsTranscode: true,
      forceVideoTranscode: true,
    };
  } else if (videoCodec === 'vp9' && !caps.vp9) {
    return {
      recommendedMode: hlsOrTranscode,
      reason: 'Video VP9 adattato automaticamente in H.264 via HLS',
      needsTranscode: true,
      forceVideoTranscode: true,
    };
  }

  return {
    recommendedMode: 'direct',
    reason: 'Formato audio e video compatibile nativamente (Direct Play a carico CPU zero)',
    needsTranscode: false,
    forceVideoTranscode: false,
  };
}
