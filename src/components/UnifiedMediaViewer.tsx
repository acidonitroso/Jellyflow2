import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Film,
  Heart,
  Images,
  Info,
  ListVideo,
  Loader2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  RotateCcw,
  Shuffle,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { buildJellyfinVideoStreamUrls } from '../services/jellyfinApi';
import type {
  JellyfinSession,
  MediaItem,
  PlaybackOrderMode,
  PlaybackStreamMode,
} from '../types/media';
import {
  analyzeCodecCompatibility,
  getBrowserCodecCapabilities,
} from '../utils/codecSupport';
import {
  formatDuration,
  formatItalianDate,
  formatResolutionLabel,
} from '../utils/formatters';
import {
  getMediaRemoteAction,
  isBackKeyEvent,
  isOkKeyEvent,
  moveSpatialFocus,
} from '../utils/tvNavigation';
import {
  buildVideoResumeKey,
  clearSavedVideoPosition,
  getSavedVideoPosition,
  saveVideoPosition,
} from '../utils/videoResumeStore';
import {
  resolveHorizontalArrowAction,
  resolveMediaRemoteKeyAction,
  type ViewerFocusZone,
} from '../utils/viewerRemoteControl';
import { DemoCinemaPlayer } from './DemoCinemaPlayer';
import { FilmstripBar } from './FilmstripBar';

interface UnifiedMediaViewerProps {
  items: MediaItem[];
  currentIndex: number;
  session: JellyfinSession | null;
  autoAdvance: boolean;
  photoDurationSec: number;
  preferredStreamMode: PlaybackStreamMode;
  showFilmstrip: boolean;
  playbackOrderMode: PlaybackOrderMode;
  rememberVideoPosition: boolean;
  onChangeIndex: (nextIndex: number) => void;
  onClose: () => void;
  onToggleAutoAdvance: () => void;
  onChangePhotoDuration: (sec: number) => void;
  onChangePreferredStreamMode: (mode: PlaybackStreamMode) => void;
  onToggleFilmstrip: () => void;
  onChangePlaybackOrderMode: (mode: PlaybackOrderMode) => void;
  onToggleRememberVideoPosition: () => void;
  onToggleFavorite: (item: MediaItem) => void;
}

type ActiveEngine = 'direct' | 'hls' | 'transcode';

const SPEED_OPTIONS = [0.5, 1, 1.5, 2];
const PHOTO_DURATION_OPTIONS = [5, 10, 15, 20, 25, 30];
const PLAYBACK_ORDER_CYCLE: PlaybackOrderMode[] = [
  'repeat-all',
  'repeat-one',
  'shuffle',
];
const PLAYBACK_ORDER_META: Record<
  PlaybackOrderMode,
  { label: string; title: string }
> = {
  'repeat-all': {
    label: 'Ripeti album',
    title: 'Ripetizione di tutto l’album (R)',
  },
  'repeat-one': {
    label: 'Ripeti singolo',
    title: 'Ripetizione del singolo contenuto (R)',
  },
  shuffle: {
    label: 'Casuale',
    title: 'Riproduzione casuale dell’album (R)',
  },
};
const STREAM_MODE_OPTIONS: Array<{ id: PlaybackStreamMode; label: string }> = [
  { id: 'auto', label: 'Auto' },
  { id: 'direct', label: 'Direct' },
  { id: 'hls', label: 'HLS' },
  { id: 'transcode', label: 'MP4' },
];

function buildShuffledBag(total: number, excludeIdx: number): number[] {
  const pool: number[] = [];
  for (let i = 0; i < total; i++) {
    if (i !== excludeIdx) pool.push(i);
  }
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = pool[i];
    pool[i] = pool[j];
    pool[j] = tmp;
  }
  return pool;
}

export function UnifiedMediaViewer({
  items,
  currentIndex,
  session,
  autoAdvance,
  photoDurationSec,
  preferredStreamMode,
  showFilmstrip,
  playbackOrderMode,
  rememberVideoPosition,
  onChangeIndex,
  onClose,
  onToggleAutoAdvance,
  onChangePhotoDuration,
  onChangePreferredStreamMode,
  onToggleFilmstrip,
  onChangePlaybackOrderMode,
  onToggleRememberVideoPosition,
  onToggleFavorite,
}: UnifiedMediaViewerProps) {
  const item = items[currentIndex];
  const containerRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const topToolbarRef = useRef<HTMLDivElement | null>(null);
  const bottomDockRef = useRef<HTMLDivElement | null>(null);
  const streamMenuRef = useRef<HTMLDivElement | null>(null);
  const playToggleBtnRef = useRef<HTMLButtonElement | null>(null);
  const prevArrowBtnRef = useRef<HTMLButtonElement | null>(null);
  const nextArrowBtnRef = useRef<HTMLButtonElement | null>(null);
  const scrubberRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const filmstripRef = useRef<HTMLDivElement | null>(null);
  const currentResumeKey =
    item && item.kind === 'video'
      ? buildVideoResumeKey(item.origin, item.id, session?.serverUrl)
      : '';
  const rememberVideoPositionRef = useRef(rememberVideoPosition);
  rememberVideoPositionRef.current = rememberVideoPosition;

  const activeVideoMetaRef = useRef<{
    key: string;
    durationSec: number;
    isVideo: boolean;
  }>({
    key: currentResumeKey,
    durationSec: item?.durationSec || 0,
    isVideo: item?.kind === 'video',
  });

  // Monotonic per-visit counter & snapshot of saved resume point so child players mount/switch directly at savedSec
  const visitTrackerRef = useRef<{ key: string; seq: number; savedSec: number }>({
    key: '',
    seq: 0,
    savedSec: 0,
  });
  const resumeTimeRef = useRef<number>(0);
  const lastKnownPlaybackTimeRef = useRef<number>(0);
  const forceStartZeroRef = useRef<boolean>(true);
  const lastSavedTickRef = useRef<number>(Date.now());

  const currentVisitKey = `${currentIndex}:${item?.id ?? ''}`;
  if (visitTrackerRef.current.key !== currentVisitKey) {
    // Persist outgoing video's exact position before resetting refs for the next item
    if (
      visitTrackerRef.current.key !== '' &&
      rememberVideoPositionRef.current &&
      activeVideoMetaRef.current.isVideo &&
      activeVideoMetaRef.current.key
    ) {
      saveVideoPosition(
        activeVideoMetaRef.current.key,
        lastKnownPlaybackTimeRef.current,
        activeVideoMetaRef.current.durationSec || undefined
      );
    }
    const nextSavedSec =
      rememberVideoPosition && item && item.kind === 'video'
        ? getSavedVideoPosition(currentResumeKey, item.durationSec)
        : 0;
    visitTrackerRef.current = {
      key: currentVisitKey,
      seq: visitTrackerRef.current.seq + 1,
      savedSec: nextSavedSec,
    };
    resumeTimeRef.current =
      preferredStreamMode === 'transcode' ? 0 : nextSavedSec;
    lastKnownPlaybackTimeRef.current = nextSavedSec;
    forceStartZeroRef.current = nextSavedSec < 0.5;
    lastSavedTickRef.current = Date.now();
  }
  const initialSavedSec = visitTrackerRef.current.savedSec;

  const bottomPeekTimerRef = useRef<number | null>(null);
  const seekingUntilRef = useRef<number>(0);
  const pendingSeekRef = useRef<{ target: number; ts: number } | null>(null);
  const transcodeSeekTimerRef = useRef<number | null>(null);
  const seekBadgeTimerRef = useRef<number | null>(null);
  const seekVerifyTimerRef = useRef<number | null>(null);
  const startupWatchdogRef = useRef<number | null>(null);
  const triggerPlaybackFallbackRef = useRef<(reason: string) => void>(() => {});
  const fsHideTimerRef = useRef<number | null>(null);
  const fsJustEnteredUntilRef = useRef<number>(0);
  const lastPointerPosRef = useRef<{ x: number; y: number } | null>(null);
  const shuffleHistoryRef = useRef<number[]>([]);
  const shuffleBagRef = useRef<number[]>([]);

  const [manualRestartSeq, setManualRestartSeq] = useState(0);
  const visitNonce = visitTrackerRef.current.seq + manualRestartSeq * 10000;

  const [isPlaying, setIsPlaying] = useState(true);
  const [muted, setMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [currentTime, setCurrentTime] = useState(initialSavedSec);
  const [duration, setDuration] = useState(item?.durationSec || 0);
  const [isBuffering, setIsBuffering] = useState(false);
  const [nextShuffleIndex, setNextShuffleIndex] = useState<number | null>(null);

  // Scoped strictly to item.id so previous item state never bleeds into Render #1 of next item
  const [fallbackState, setFallbackState] = useState<{
    itemId: string;
    engine: ActiveEngine;
    reason: string;
  } | null>(null);
  const [transcodeOffsetState, setTranscodeOffsetState] = useState<{
    itemId: string;
    offsetSec: number;
  } | null>(() =>
    preferredStreamMode === 'transcode' && item && initialSavedSec >= 1
      ? { itemId: item.id, offsetSec: Math.floor(initialSavedSec) }
      : null
  );
  const [seekBadge, setSeekBadge] = useState<string | null>(null);
  const [audioOverrides, setAudioOverrides] = useState<Record<string, number>>({});
  const [videoError, setVideoError] = useState<string | null>(null);
  const [autoplayMutedNotice, setAutoplayMutedNotice] = useState(false);
  const [demoSeekRequest, setDemoSeekRequest] = useState<{
    itemId: string;
    time: number;
    seq: number;
  } | null>(null);

  // Live refs so async video events (MANIFEST_PARSED / canplay) never read stale closures
  const isPlayingRef = useRef(isPlaying);
  const mutedRef = useRef(muted);
  const playbackRateRef = useRef(playbackRate);
  isPlayingRef.current = isPlaying;
  mutedRef.current = muted;
  playbackRateRef.current = playbackRate;

  // Photo-specific state (progress bar driven via GPU scaleX ref; integer countdown updates at 1Hz)
  const [photoRemainingSec, setPhotoRemainingSec] = useState(photoDurationSec);
  const photoProgressRef = useRef(0);
  const progressBarFillRef = useRef<HTMLDivElement | null>(null);
  const preloadedImagesCacheRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const [zoom, setZoom] = useState(1);

  const setProgressBarRatio = useCallback((ratio: number) => {
    const fill = progressBarFillRef.current;
    if (fill) {
      const clamped = Math.max(0, Math.min(1, ratio));
      fill.style.transform = `scaleX(${clamped})`;
    }
  }, []);

  // Chrome, always-fullscreen & inspector state
  const [showInfo, setShowInfo] = useState(false);
  const [showStreamMenu, setShowStreamMenu] = useState(false);
  const isFullscreen = true;
  const [fsChromeVisible, setFsChromeVisible] = useState(false);
  const [isPointerInBottomZone, setIsPointerInBottomZone] = useState(false);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [isBottomPeeking, setIsBottomPeeking] = useState(false);
  const [isRemoteSeekArmed, setIsRemoteSeekArmed] = useState(false);

  const showInfoRef = useRef(showInfo);
  const showStreamMenuRef = useRef(showStreamMenu);
  const isScrubbingRef = useRef(isScrubbing);
  const isFullscreenRef = useRef(isFullscreen);
  const isRemoteSeekArmedRef = useRef(isRemoteSeekArmed);
  showInfoRef.current = showInfo;
  showStreamMenuRef.current = showStreamMenu;
  isScrubbingRef.current = isScrubbing;
  isFullscreenRef.current = isFullscreen;
  isRemoteSeekArmedRef.current = isRemoteSeekArmed;

  const chromeVisible = !isFullscreen || fsChromeVisible;
  const hideCursor = isFullscreen && !fsChromeVisible;
  const bottomDockVisible = isFullscreen
    ? fsChromeVisible
    : isPointerInBottomZone ||
      showStreamMenu ||
      isScrubbing ||
      isBottomPeeking ||
      isRemoteSeekArmed;

  const fsChromeVisibleRef = useRef(fsChromeVisible);
  const bottomDockVisibleRef = useRef(bottomDockVisible);
  fsChromeVisibleRef.current = fsChromeVisible;
  bottomDockVisibleRef.current = bottomDockVisible;

  const clearFsHideTimer = useCallback(() => {
    if (fsHideTimerRef.current !== null) {
      window.clearTimeout(fsHideTimerRef.current);
      fsHideTimerRef.current = null;
    }
  }, []);

  const scheduleFsHide = useCallback(
    (delayMs = 2800) => {
      clearFsHideTimer();
      if (!isFullscreenRef.current) return;
      if (showInfoRef.current || showStreamMenuRef.current || isScrubbingRef.current) {
        return;
      }
      fsHideTimerRef.current = window.setTimeout(() => {
        fsHideTimerRef.current = null;
        if (
          !isFullscreenRef.current ||
          showInfoRef.current ||
          showStreamMenuRef.current ||
          isScrubbingRef.current
        ) {
          return;
        }
        setFsChromeVisible(false);
        setIsPointerInBottomZone(false);
        setIsBottomPeeking(false);
        const activeEl =
          document.activeElement instanceof HTMLElement ? document.activeElement : null;
        if (
          activeEl &&
          (topToolbarRef.current?.contains(activeEl) ||
            bottomDockRef.current?.contains(activeEl) ||
            activeEl === prevArrowBtnRef.current ||
            activeEl === nextArrowBtnRef.current)
        ) {
          activeEl.blur();
        }
      }, delayMs);
    },
    [clearFsHideTimer]
  );

  const wakeFsChrome = useCallback(
    (delayMs = 2800) => {
      if (!isFullscreenRef.current) return;
      setFsChromeVisible(true);
      scheduleFsHide(delayMs);
    },
    [scheduleFsHide]
  );

  const peekBottomDock = useCallback(
    (durationMs = 2000) => {
      if (isFullscreenRef.current) {
        wakeFsChrome(Math.max(durationMs, 2800));
        return;
      }
      setIsBottomPeeking(true);
      if (bottomPeekTimerRef.current !== null) {
        window.clearTimeout(bottomPeekTimerRef.current);
      }
      bottomPeekTimerRef.current = window.setTimeout(() => {
        setIsBottomPeeking(false);
        bottomPeekTimerRef.current = null;
      }, durationMs);
    },
    [wakeFsChrome]
  );

  useEffect(() => {
    return () => {
      if (bottomPeekTimerRef.current !== null) {
        window.clearTimeout(bottomPeekTimerRef.current);
      }
      if (transcodeSeekTimerRef.current !== null) {
        window.clearTimeout(transcodeSeekTimerRef.current);
      }
      if (seekBadgeTimerRef.current !== null) {
        window.clearTimeout(seekBadgeTimerRef.current);
      }
      if (seekVerifyTimerRef.current !== null) {
        window.clearTimeout(seekVerifyTimerRef.current);
      }
      clearFsHideTimer();
    };
  }, [clearFsHideTimer]);

  // Enter native browser fullscreen automatically on open (falling back gracefully to edge-to-edge immersive fullscreen) and exit on close
  useEffect(() => {
    clearFsHideTimer();
    fsJustEnteredUntilRef.current = Date.now() + 450;
    lastPointerPosRef.current = null;
    setFsChromeVisible(false);
    setIsPointerInBottomZone(false);
    setIsBottomPeeking(false);
    setIsRemoteSeekArmed(false);
    setShowStreamMenu(false);
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    try {
      if (containerRef.current?.requestFullscreen && !document.fullscreenElement) {
        void containerRef.current.requestFullscreen().catch(() => {});
      }
    } catch {
      // Ignore fullscreen permission errors (e.g. restricted iframes / TV webviews)
    }
    return () => {
      try {
        if (document.fullscreenElement) {
          void document.exitFullscreen().catch(() => {});
        }
      } catch {
        // Ignore exit errors
      }
    };
  }, [clearFsHideTimer]);

  // Keep fullscreen chrome visible while inspector, stream popover, scrubbing, or remote seek is active
  useEffect(() => {
    if (!isFullscreen) return;
    if (showInfo || showStreamMenu || isScrubbing || isRemoteSeekArmed) {
      clearFsHideTimer();
      setFsChromeVisible(true);
    } else if (fsChromeVisible) {
      scheduleFsHide(2800);
    }
  }, [
    isFullscreen,
    showInfo,
    showStreamMenu,
    isScrubbing,
    isRemoteSeekArmed,
    fsChromeVisible,
    clearFsHideTimer,
    scheduleFsHide,
  ]);

  useEffect(() => {
    if (!isScrubbing) return;
    const stopScrubbing = () => setIsScrubbing(false);
    window.addEventListener('pointerup', stopScrubbing);
    window.addEventListener('pointercancel', stopScrubbing);
    return () => {
      window.removeEventListener('pointerup', stopScrubbing);
      window.removeEventListener('pointercancel', stopScrubbing);
    };
  }, [isScrubbing]);

  // Touch swipe & center-tap tracking
  const touchStartRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const lastTouchEndAtRef = useRef<number>(0);

  const handleStageMouseMove = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (isFullscreenRef.current) return;
      if (Date.now() - lastTouchEndAtRef.current < 650) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const distanceFromBottom = rect.bottom - e.clientY;
      const threshold = bottomDockVisible
        ? showFilmstrip
          ? 200
          : 124
        : 92;
      const inZone = distanceFromBottom >= 0 && distanceFromBottom <= threshold;
      setIsPointerInBottomZone((prev) => (prev === inZone ? prev : inZone));
    },
    [bottomDockVisible, showFilmstrip]
  );

  const handleStageMouseLeave = useCallback(() => {
    setIsPointerInBottomZone(false);
  }, []);

  const handleContainerMouseMove = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (!isFullscreenRef.current) return;
      if (Date.now() - lastTouchEndAtRef.current < 650) return;
      const pos = { x: e.clientX, y: e.clientY };
      if (Date.now() < fsJustEnteredUntilRef.current) {
        lastPointerPosRef.current = pos;
        return;
      }
      const prev = lastPointerPosRef.current;
      lastPointerPosRef.current = pos;
      if (!prev) {
        wakeFsChrome(2800);
        return;
      }
      if (Math.hypot(pos.x - prev.x, pos.y - prev.y) >= 4) {
        wakeFsChrome(2800);
      }
    },
    [wakeFsChrome]
  );

  const toggleCenterToolbars = useCallback(() => {
    if (showStreamMenuRef.current) {
      setShowStreamMenu(false);
      return;
    }
    if (isFullscreenRef.current) {
      if (fsChromeVisibleRef.current) {
        clearFsHideTimer();
        fsJustEnteredUntilRef.current = Date.now() + 500;
        lastPointerPosRef.current = null;
        setFsChromeVisible(false);
        setIsPointerInBottomZone(false);
        setIsBottomPeeking(false);
        setIsRemoteSeekArmed(false);
      } else {
        wakeFsChrome(4500);
      }
      return;
    }
    if (bottomDockVisibleRef.current && !isScrubbingRef.current) {
      if (bottomPeekTimerRef.current !== null) {
        window.clearTimeout(bottomPeekTimerRef.current);
        bottomPeekTimerRef.current = null;
      }
      setIsBottomPeeking(false);
      setIsPointerInBottomZone(false);
      setIsRemoteSeekArmed(false);
    } else {
      peekBottomDock(4500);
    }
  }, [clearFsHideTimer, peekBottomDock, wakeFsChrome]);

  const handleStageClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (Date.now() - lastTouchEndAtRef.current < 550) return;
      const target = e.target as HTMLElement | null;
      if (
        !target ||
        bottomDockRef.current?.contains(target) ||
        topToolbarRef.current?.contains(target) ||
        streamMenuRef.current?.contains(target) ||
        target.closest('button, input, select, a, [role="button"]')
      ) {
        return;
      }
      toggleCenterToolbars();
    },
    [toggleCenterToolbars]
  );

  const handleMediaVideoClick = useCallback(
    (e?: React.MouseEvent) => {
      if (Date.now() - lastTouchEndAtRef.current < 550) return;
      e?.stopPropagation();
      toggleCenterToolbars();
    },
    [toggleCenterToolbars]
  );

  const isVideo = item?.kind === 'video';
  const isDemoVideo = isVideo && item.origin === 'demo' && !item.videoDirectUrl;
  const isJellyfinVideo = isVideo && item.origin === 'jellyfin';

  const fallbackEngine =
    fallbackState && item && fallbackState.itemId === item.id
      ? fallbackState.engine
      : null;
  const fallbackReason =
    fallbackState && item && fallbackState.itemId === item.id
      ? fallbackState.reason
      : null;

  const selectedAudioIndex = item ? audioOverrides[item.id] : undefined;

  // Compute active audio track metadata (immediately accurate on Render #1!)
  const activeAudioTrack = useMemo(() => {
    if (!item?.audioTracks?.length) return undefined;
    if (typeof selectedAudioIndex === 'number') {
      return (
        item.audioTracks.find((t) => t.index === selectedAudioIndex) ||
        item.audioTracks[0]
      );
    }
    return item.audioTracks.find((t) => t.isDefault) || item.audioTracks[0];
  }, [item?.audioTracks, selectedAudioIndex]);

  // Proactive codec compatibility decision
  const codecDecision = useMemo(() => {
    if (!item || !isVideo) {
      return {
        recommendedMode: 'direct' as ActiveEngine,
        reason: '',
        needsTranscode: false,
        forceVideoTranscode: false,
      };
    }
    return analyzeCodecCompatibility(item, activeAudioTrack?.codec);
  }, [item, isVideo, activeAudioTrack?.codec]);

  // Determine the effective playback engine: always try Direct Play first in Auto mode, escalating to HLS/Transcode only on failure
  const effectiveEngine: ActiveEngine = useMemo(() => {
    if (!isJellyfinVideo) return 'direct';
    if (fallbackEngine) return fallbackEngine;
    if (preferredStreamMode !== 'auto') return preferredStreamMode;
    // If user explicitly switched away from the default audio track, route via HLS
    if (
      typeof selectedAudioIndex === 'number' &&
      item?.audioTracks?.length &&
      selectedAudioIndex !==
        (item.audioTracks.find((t) => t.isDefault)?.index ??
          item.audioTracks[0].index)
    ) {
      return 'hls';
    }
    return 'direct';
  }, [
    isJellyfinVideo,
    fallbackEngine,
    preferredStreamMode,
    selectedAudioIndex,
    item?.audioTracks,
  ]);

  const transcodeOffsetSec =
    effectiveEngine === 'transcode' &&
    transcodeOffsetState &&
    item &&
    transcodeOffsetState.itemId === item.id
      ? transcodeOffsetState.offsetSec
      : 0;

  // Build resolved stream URLs (uses unique visitNonce so Jellyfin never reuses an ended session)
  const resolvedStreamUrls = useMemo(() => {
    if (!item || !isVideo || isDemoVideo) return null;
    if (isJellyfinVideo && session) {
      return buildJellyfinVideoStreamUrls(
        session,
        item.id,
        item.mediaSourceId,
        activeAudioTrack?.index,
        transcodeOffsetSec,
        visitNonce,
        codecDecision.forceVideoTranscode
      );
    }
    return {
      directUrl: item.videoDirectUrl || '',
      hlsUrl: item.videoHlsUrl || '',
      transcodeUrl: item.videoTranscodeUrl || '',
    };
  }, [
    item,
    isVideo,
    isDemoVideo,
    isJellyfinVideo,
    session,
    activeAudioTrack?.index,
    transcodeOffsetSec,
    visitNonce,
    codecDecision.forceVideoTranscode,
  ]);

  const activeStreamUrl = useMemo(() => {
    if (!resolvedStreamUrls) return undefined;
    if (effectiveEngine === 'hls' && resolvedStreamUrls.hlsUrl) {
      return resolvedStreamUrls.hlsUrl;
    }
    if (effectiveEngine === 'transcode' && resolvedStreamUrls.transcodeUrl) {
      return resolvedStreamUrls.transcodeUrl;
    }
    return resolvedStreamUrls.directUrl || resolvedStreamUrls.transcodeUrl;
  }, [resolvedStreamUrls, effectiveEngine]);

  // Keep shuffle bag synchronized with album items and current index
  useEffect(() => {
    if (playbackOrderMode !== 'shuffle' || items.length <= 1) {
      setNextShuffleIndex(null);
      return;
    }
    shuffleBagRef.current = shuffleBagRef.current.filter(
      (idx) => idx >= 0 && idx < items.length && idx !== currentIndex
    );
    if (shuffleBagRef.current.length === 0) {
      shuffleBagRef.current = buildShuffledBag(items.length, currentIndex);
    }
    setNextShuffleIndex(shuffleBagRef.current[0] ?? null);
  }, [playbackOrderMode, items.length, currentIndex]);

  // Reset shuffle history if album list length changes significantly
  useEffect(() => {
    shuffleHistoryRef.current = [];
    shuffleBagRef.current = [];
  }, [items]);

  // Helper that safely starts playback from 0:00 (or explicit resume point) without mistaking AbortError for pause
  const safePlayVideo = useCallback((video: HTMLVideoElement) => {
    if (!isPlayingRef.current) return;
    video.playbackRate = playbackRateRef.current;
    video.muted = mutedRef.current;

    if (resumeTimeRef.current > 0.5 && video.readyState >= 1) {
      const target = resumeTimeRef.current;
      if (Math.abs(video.currentTime - target) > 0.6) {
        try {
          video.currentTime = target;
        } catch {
          // ignore if not seekable yet
        }
      }
      if (Math.abs(video.currentTime - target) <= 0.9) {
        resumeTimeRef.current = 0;
      }
      forceStartZeroRef.current = false;
    } else if (forceStartZeroRef.current && video.readyState >= 1) {
      if (video.currentTime > 0.25) {
        try {
          video.currentTime = 0;
        } catch {
          // ignore if not seekable yet
        }
      }
      forceStartZeroRef.current = false;
    }

    const playPromise = video.play();
    if (playPromise !== undefined) {
      playPromise.catch((err: unknown) => {
        const name = err instanceof Error ? err.name : '';
        // AbortError happens transiently when a new load supersedes an earlier play(); never pause for it
        if (name === 'AbortError') return;
        if (name === 'NotSupportedError') {
          triggerPlaybackFallbackRef.current(
            'Formato non supportato nativamente: passaggio automatico a flusso compatibile'
          );
          return;
        }
        if (name === 'NotAllowedError' && !video.muted) {
          video.muted = true;
          mutedRef.current = true;
          setMuted(true);
          setAutoplayMutedNotice(true);
          void video.play().catch((retryErr: unknown) => {
            const retryName = retryErr instanceof Error ? retryErr.name : '';
            if (retryName === 'NotSupportedError') {
              triggerPlaybackFallbackRef.current(
                'Formato non supportato nativamente: passaggio automatico a flusso compatibile'
              );
              return;
            }
            if (retryName !== 'AbortError') {
              setIsPlaying(false);
            }
          });
        }
      });
    }
  }, []);

  const restartCurrentItem = useCallback(() => {
    if (currentResumeKey) {
      clearSavedVideoPosition(currentResumeKey);
    }
    visitTrackerRef.current.savedSec = 0;
    resumeTimeRef.current = 0;
    lastKnownPlaybackTimeRef.current = 0;
    lastSavedTickRef.current = Date.now();
    forceStartZeroRef.current = true;
    pendingSeekRef.current = null;
    seekingUntilRef.current = 0;
    setCurrentTime(0);
    photoProgressRef.current = 0;
    setPhotoRemainingSec(photoDurationSec);
    setProgressBarRatio(0);
    isPlayingRef.current = true;
    setIsPlaying(true);

    if (!isVideo) return;

    if (isDemoVideo && item) {
      setDemoSeekRequest((prev) => ({
        itemId: item.id,
        time: 0,
        seq: (prev?.seq || 0) + 1,
      }));
      return;
    }

    if (effectiveEngine === 'transcode' && transcodeOffsetSec > 0) {
      setTranscodeOffsetState(null);
      setManualRestartSeq((s) => s + 1);
      return;
    }

    const video = videoRef.current;
    if (video && !video.error && video.readyState >= 1) {
      try {
        video.currentTime = 0;
      } catch {
        // fallback to full reload below if direct seek fails
        setManualRestartSeq((s) => s + 1);
        return;
      }
      safePlayVideo(video);
      return;
    }

    setManualRestartSeq((s) => s + 1);
  }, [currentResumeKey, item, isVideo, isDemoVideo, effectiveEngine, transcodeOffsetSec, safePlayVideo]);

  const goNext = useCallback(() => {
    if (items.length <= 1) {
      restartCurrentItem();
      return;
    }
    if (playbackOrderMode === 'shuffle') {
      shuffleHistoryRef.current.push(currentIndex);
      if (shuffleHistoryRef.current.length > 200) {
        shuffleHistoryRef.current.shift();
      }
      shuffleBagRef.current = shuffleBagRef.current.filter(
        (idx) => idx >= 0 && idx < items.length && idx !== currentIndex
      );
      if (shuffleBagRef.current.length === 0) {
        shuffleBagRef.current = buildShuffledBag(items.length, currentIndex);
      }
      const nextIdx = shuffleBagRef.current.shift();
      if (typeof nextIdx === 'number') {
        onChangeIndex(nextIdx);
        return;
      }
    }
    onChangeIndex((currentIndex + 1) % items.length);
  }, [currentIndex, items.length, onChangeIndex, playbackOrderMode, restartCurrentItem]);

  const goPrev = useCallback(() => {
    if (items.length <= 1) {
      restartCurrentItem();
      return;
    }
    if (playbackOrderMode === 'shuffle') {
      while (shuffleHistoryRef.current.length > 0) {
        const prevIdx = shuffleHistoryRef.current.pop();
        if (
          typeof prevIdx === 'number' &&
          prevIdx >= 0 &&
          prevIdx < items.length &&
          prevIdx !== currentIndex
        ) {
          shuffleBagRef.current.unshift(currentIndex);
          onChangeIndex(prevIdx);
          return;
        }
      }
    }
    onChangeIndex((currentIndex - 1 + items.length) % items.length);
  }, [currentIndex, items.length, onChangeIndex, playbackOrderMode, restartCurrentItem]);

  // Keep live metadata ref synchronized for safe persistence on close/navigation/pagehide
  activeVideoMetaRef.current = {
    key: currentResumeKey,
    durationSec: duration || item?.durationSec || 0,
    isVideo,
  };

  // Persist current video position immediately when pausing, closing the viewer, or leaving/hiding the app
  useEffect(() => {
    const persistNow = () => {
      const meta = activeVideoMetaRef.current;
      if (!rememberVideoPositionRef.current || !meta.isVideo || !meta.key) return;
      saveVideoPosition(
        meta.key,
        lastKnownPlaybackTimeRef.current,
        meta.durationSec || undefined
      );
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        persistNow();
      }
    };

    window.addEventListener('pagehide', persistNow);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      persistNow();
      window.removeEventListener('pagehide', persistNow);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, []);

  // Also save immediately whenever the user pauses playback
  useEffect(() => {
    if (isPlaying || !isVideo || !rememberVideoPosition || !currentResumeKey) return;
    saveVideoPosition(
      currentResumeKey,
      lastKnownPlaybackTimeRef.current,
      duration || item?.durationSec || undefined
    );
  }, [isPlaying, isVideo, rememberVideoPosition, currentResumeKey, duration, item?.durationSec]);

  // Reset per-item states cleanly when switching item (restoring saved position when Remember Position is enabled)
  useEffect(() => {
    const savedSec =
      rememberVideoPositionRef.current && item && item.kind === 'video'
        ? Math.max(
            visitTrackerRef.current.savedSec,
            getSavedVideoPosition(currentResumeKey, item.durationSec)
          )
        : 0;

    if (preferredStreamMode === 'transcode' && item && savedSec >= 1) {
      resumeTimeRef.current = 0;
      setTranscodeOffsetState({
        itemId: item.id,
        offsetSec: Math.floor(savedSec),
      });
    } else {
      resumeTimeRef.current = savedSec;
      setTranscodeOffsetState(null);
    }
    lastKnownPlaybackTimeRef.current = savedSec;
    forceStartZeroRef.current = savedSec < 0.5;
    lastSavedTickRef.current = Date.now();
    pendingSeekRef.current = null;
    seekingUntilRef.current = 0;
    setDemoSeekRequest(null);
    if (transcodeSeekTimerRef.current !== null) {
      window.clearTimeout(transcodeSeekTimerRef.current);
      transcodeSeekTimerRef.current = null;
    }
    if (seekVerifyTimerRef.current !== null) {
      window.clearTimeout(seekVerifyTimerRef.current);
      seekVerifyTimerRef.current = null;
    }
    if (savedSec >= 1 && item?.kind === 'video') {
      setSeekBadge(`Ripreso da ${formatDuration(savedSec)}`);
      if (seekBadgeTimerRef.current !== null) {
        window.clearTimeout(seekBadgeTimerRef.current);
      }
      seekBadgeTimerRef.current = window.setTimeout(() => {
        setSeekBadge(null);
        seekBadgeTimerRef.current = null;
      }, 1800);
    } else {
      setSeekBadge(null);
    }
    setCurrentTime(savedSec);
    setDuration(item?.durationSec || 0);
    setVideoError(null);
    setAutoplayMutedNotice(false);
    photoProgressRef.current = 0;
    setPhotoRemainingSec(photoDurationSec);
    setProgressBarRatio(0);
    setZoom(1);
    isPlayingRef.current = true;
    setIsPlaying(true);
    setIsBuffering(Boolean(item?.kind === 'video' && item?.origin !== 'demo'));
    setShowStreamMenu(false);
    setIsRemoteSeekArmed(false);
    if (item?.kind !== 'video') {
      const activeEl =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      if (
        activeEl &&
        (activeEl === prevArrowBtnRef.current || activeEl === nextArrowBtnRef.current)
      ) {
        activeEl.blur();
      }
    }
  }, [currentIndex, item?.id, item?.durationSec, item?.kind, item?.origin, currentResumeKey, photoDurationSec, setProgressBarRatio]);

  useEffect(() => {
    if (!isVideo) {
      setPhotoRemainingSec(
        Math.max(1, Math.ceil(photoDurationSec * (1 - photoProgressRef.current)))
      );
    }
  }, [isVideo, photoDurationSec]);

  // Capture exact playback position across Direct, HLS, and Transcode MP4 (survives double-fallback or errored video elements)
  const getExactPlaybackPosition = useCallback(() => {
    const v = videoRef.current;
    const liveSec =
      v && Number.isFinite(v.currentTime) && v.currentTime > 0
        ? effectiveEngine === 'transcode'
          ? transcodeOffsetSec + v.currentTime
          : v.currentTime
        : 0;
    return Math.max(liveSec, lastKnownPlaybackTimeRef.current, resumeTimeRef.current);
  }, [effectiveEngine, transcodeOffsetSec]);

  const prepareResumeForEngine = useCallback(
    (targetEngine: ActiveEngine, explicitSec?: number) => {
      const resumeSec = Math.max(
        0,
        typeof explicitSec === 'number' ? explicitSec : getExactPlaybackPosition()
      );
      lastKnownPlaybackTimeRef.current = resumeSec;
      forceStartZeroRef.current = resumeSec < 0.5;
      if (resumeSec >= 0.5) {
        setCurrentTime(resumeSec);
      }
      if (targetEngine === 'transcode') {
        resumeTimeRef.current = 0;
        if (item && resumeSec >= 1) {
          setTranscodeOffsetState({
            itemId: item.id,
            offsetSec: Math.floor(resumeSec),
          });
        } else {
          setTranscodeOffsetState(null);
        }
      } else {
        resumeTimeRef.current = resumeSec >= 0.5 ? resumeSec : 0;
        setTranscodeOffsetState(null);
      }
    },
    [getExactPlaybackPosition, item]
  );

  const handleSelectStreamMode = useCallback(
    (nextMode: PlaybackStreamMode) => {
      const defaultTrackIdx =
        item?.audioTracks?.find((t) => t.isDefault)?.index ??
        item?.audioTracks?.[0]?.index;
      const isNonDefaultAudio =
        typeof selectedAudioIndex === 'number' &&
        typeof defaultTrackIdx === 'number' &&
        selectedAudioIndex !== defaultTrackIdx;
      const targetEngine: ActiveEngine =
        nextMode === 'auto'
          ? isNonDefaultAudio
            ? 'hls'
            : 'direct'
          : nextMode;
      prepareResumeForEngine(targetEngine);
      setFallbackState(null);
      setVideoError(null);
      onChangePreferredStreamMode(nextMode);
    },
    [item?.audioTracks, selectedAudioIndex, prepareResumeForEngine, onChangePreferredStreamMode]
  );

  const handleSelectAudioTrack = useCallback(
    (nextAudioIdx: number) => {
      if (!item) return;
      const defaultTrackIdx =
        item.audioTracks?.find((t) => t.isDefault)?.index ??
        item.audioTracks?.[0]?.index;
      const targetEngine: ActiveEngine =
        preferredStreamMode !== 'auto'
          ? preferredStreamMode
          : typeof defaultTrackIdx === 'number' && nextAudioIdx !== defaultTrackIdx
          ? 'hls'
          : 'direct';
      prepareResumeForEngine(targetEngine);
      setFallbackState(null);
      setVideoError(null);
      setAudioOverrides((prev) => ({
        ...prev,
        [item.id]: nextAudioIdx,
      }));
    },
    [item, preferredStreamMode, prepareResumeForEngine]
  );

  // Predictive Lookahead Preloader with bounded LRU decoded image cache (instant photo switches on TV)
  useEffect(() => {
    if (!items.length) return;
    const candidateIndices =
      playbackOrderMode === 'shuffle' && nextShuffleIndex !== null
        ? [nextShuffleIndex, (currentIndex + 1) % items.length]
        : [
            (currentIndex + 1) % items.length,
            (currentIndex + 2) % items.length,
            (currentIndex - 1 + items.length) % items.length,
          ];
    const uniqueIndices = Array.from(new Set(candidateIndices)).filter(
      (idx) => idx !== currentIndex
    );
    const cache = preloadedImagesCacheRef.current;

    for (const idx of uniqueIndices) {
      const target = items[idx];
      if (!target) continue;
      const url = target.kind === 'photo' ? target.fullUrl : target.thumbnailUrl;
      if (!url) continue;

      const existing = cache.get(url);
      if (existing) {
        cache.delete(url);
        cache.set(url, existing);
      } else {
        const img = new Image();
        img.decoding = 'async';
        img.referrerPolicy = 'no-referrer';
        img.src = url;
        if (typeof img.decode === 'function') {
          img.decode().catch(() => {});
        }
        cache.set(url, img);
      }
    }

    while (cache.size > 6) {
      const oldestKey = cache.keys().next().value;
      if (!oldestKey) break;
      cache.delete(oldestKey);
    }
  }, [currentIndex, items, playbackOrderMode, nextShuffleIndex]);

  useEffect(() => {
    const cache = preloadedImagesCacheRef.current;
    return () => {
      cache.clear();
    };
  }, []);

  const handleFilmstripSelect = useCallback(
    (idx: number) => {
      if (playbackOrderMode === 'shuffle' && idx !== currentIndex) {
        shuffleHistoryRef.current.push(currentIndex);
        if (shuffleHistoryRef.current.length > 200) {
          shuffleHistoryRef.current.shift();
        }
      }
      onChangeIndex(idx);
    },
    [playbackOrderMode, currentIndex, onChangeIndex]
  );

  // Runtime automatic fallback escalation: Direct -> HLS -> Transcode MP4 (always preserving playback position)
  const triggerPlaybackFallback = useCallback(
    (reason: string) => {
      if (!item || !isJellyfinVideo) {
        setIsBuffering(false);
        setVideoError(
          'Questo formato video locale non è supportato dai decoder nativi del browser.'
        );
        return;
      }

      const resumeSec = getExactPlaybackPosition();

      if (effectiveEngine === 'direct' && resolvedStreamUrls?.hlsUrl) {
        prepareResumeForEngine('hls', resumeSec);
        setFallbackState({ itemId: item.id, engine: 'hls', reason });
        setVideoError(null);
        return;
      }

      if (effectiveEngine !== 'transcode' && resolvedStreamUrls?.transcodeUrl) {
        prepareResumeForEngine('transcode', resumeSec);
        setFallbackState({ itemId: item.id, engine: 'transcode', reason });
        setVideoError(null);
        return;
      }

      setIsBuffering(false);
      setVideoError(
        'Impossibile riprodurre questo video. Verifica che FFmpeg/transcodifica sia attiva sul server Jellyfin.'
      );
    },
    [
      item,
      isJellyfinVideo,
      effectiveEngine,
      resolvedStreamUrls,
      getExactPlaybackPosition,
      prepareResumeForEngine,
    ]
  );
  triggerPlaybackFallbackRef.current = triggerPlaybackFallback;

  const clearStartupWatchdog = useCallback(() => {
    if (startupWatchdogRef.current !== null) {
      window.clearTimeout(startupWatchdogRef.current);
      startupWatchdogRef.current = null;
    }
  }, []);

  // Attach HLS.js or direct/transcode source to the <video> element
  useEffect(() => {
    if (!isVideo || isDemoVideo || !activeStreamUrl) return;
    const video = videoRef.current;
    if (!video) return;

    setIsBuffering(true);
    clearStartupWatchdog();

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    const caps = getBrowserCodecCapabilities();
    const initialStartPos = resumeTimeRef.current > 0.5 ? resumeTimeRef.current : 0;

    // Watchdog: if Direct Play (e.g. MOV with EOF moov atom) or HLS hangs without decoding a frame, escalate automatically
    if (isJellyfinVideo && effectiveEngine !== 'transcode') {
      const timeoutMs = 15000;
      startupWatchdogRef.current = window.setTimeout(() => {
        startupWatchdogRef.current = null;
        if (!isPlayingRef.current) return;
        const v = videoRef.current;
        if (!v) return;
        const hasDecodedVideoFrame = v.readyState >= 2 && v.videoWidth > 0;
        if (!hasDecodedVideoFrame) {
          triggerPlaybackFallbackRef.current(
            effectiveEngine === 'direct'
              ? 'Avvio Direct Play troppo lento o incompatibile: passaggio automatico a HLS'
              : 'Avvio HLS non riuscito in tempo utile: passaggio automatico a transcode MP4'
          );
        }
      }, timeoutMs);
    }

    if (effectiveEngine === 'hls') {
      if (Hls.isSupported()) {
        let mediaErrorRecoveries = 0;
        const hls = new Hls({
          enableWorker: true,
          lowLatencyMode: false,
          maxBufferLength: 30,
          backBufferLength: 20,
          // Explicit 0 prevents hls.js from jumping to the live/tail edge of finished Jellyfin HLS playlists
          startPosition: initialStartPos,
          xhrSetup: (xhr, url) => {
            // Ensure Jellyfin sub-playlists/segments in direct mode carry api_key without triggering CORS preflight
            if (
              session &&
              session.connectionMode === 'direct' &&
              session.accessToken &&
              url.startsWith(session.serverUrl) &&
              !/[?&]api_key=/i.test(url)
            ) {
              const sep = url.includes('?') ? '&' : '?';
              xhr.open(
                'GET',
                `${url}${sep}api_key=${encodeURIComponent(session.accessToken)}`,
                true
              );
            }
          },
        });
        hlsRef.current = hls;
        hls.loadSource(activeStreamUrl);
        hls.attachMedia(video);

        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (initialStartPos > 0.5) {
            if (Math.abs(video.currentTime - initialStartPos) > 0.6) {
              try {
                video.currentTime = initialStartPos;
              } catch {
                // ignore if not seekable yet; onLoadedMetadata/safePlayVideo will retry
              }
            }
          } else {
            try {
              video.currentTime = 0;
            } catch {
              // ignore if not seekable yet
            }
            resumeTimeRef.current = 0;
          }
          safePlayVideo(video);
        });

        hls.on(Hls.Events.ERROR, (_evt, data) => {
          if (!data.fatal) return;
          if (
            data.type === Hls.ErrorTypes.MEDIA_ERROR &&
            mediaErrorRecoveries < 1
          ) {
            mediaErrorRecoveries += 1;
            hls.recoverMediaError();
            return;
          }
          clearStartupWatchdog();
          hls.destroy();
          hlsRef.current = null;
          triggerPlaybackFallback(
            'Stream HLS non riuscito: passaggio automatico a transcode MP4'
          );
        });

        return () => {
          clearStartupWatchdog();
          hls.destroy();
          hlsRef.current = null;
          video.pause();
          video.removeAttribute('src');
          video.load();
        };
      }

      if (caps.nativeHls) {
        video.src = activeStreamUrl;
        video.load();
        if (initialStartPos <= 0.5) {
          try {
            video.currentTime = 0;
          } catch {
            // ignore before metadata
          }
        }
        safePlayVideo(video);
        return () => {
          clearStartupWatchdog();
          video.pause();
          video.removeAttribute('src');
          video.load();
        };
      }

      clearStartupWatchdog();
      triggerPlaybackFallback(
        'HLS non supportato dal browser: passaggio automatico a MP4'
      );
      return;
    }

    // Direct Play or Progressive Transcode MP4
    video.src = activeStreamUrl;
    video.load();
    if (initialStartPos <= 0.5) {
      try {
        video.currentTime = 0;
      } catch {
        // ignore before metadata
      }
    }
    safePlayVideo(video);

    return () => {
      clearStartupWatchdog();
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      video.pause();
      video.removeAttribute('src');
      video.load();
    };
  }, [
    item?.id,
    visitNonce,
    isVideo,
    isDemoVideo,
    isJellyfinVideo,
    session,
    activeStreamUrl,
    effectiveEngine,
    clearStartupWatchdog,
    safePlayVideo,
    triggerPlaybackFallback,
  ]);

  // Sync play/pause, mute, and playbackRate without reloading the stream
  useEffect(() => {
    if (!isVideo || isDemoVideo) return;
    const video = videoRef.current;
    if (!video) return;

    video.playbackRate = playbackRate;
    video.muted = muted;

    if (isPlaying) {
      if (video.paused && video.readyState >= 1) {
        safePlayVideo(video);
      }
    } else if (!video.paused) {
      video.pause();
    }
  }, [isVideo, isDemoVideo, isPlaying, muted, playbackRate, safePlayVideo]);

  // Continuous photo auto-advance timer (paused when repeating a single item)
  useEffect(() => {
    if (
      !item ||
      isVideo ||
      !autoAdvance ||
      !isPlaying ||
      zoom > 1 ||
      showInfo ||
      playbackOrderMode === 'repeat-one'
    ) {
      return;
    }

    const totalMs = photoDurationSec * 1000;
    let startTimestamp: number | null = null;
    let rafId = 0;

    const tick = (ts: number) => {
      if (startTimestamp === null) {
        startTimestamp = ts - photoProgressRef.current * totalMs;
      }
      const elapsed = ts - startTimestamp;
      const ratio = Math.min(1, elapsed / totalMs);
      photoProgressRef.current = ratio;
      setProgressBarRatio(ratio);

      const nextRemaining = Math.max(1, Math.ceil((totalMs - elapsed) / 1000));
      setPhotoRemainingSec((prev) => (prev === nextRemaining ? prev : nextRemaining));

      if (ratio >= 1) {
        photoProgressRef.current = 0;
        setProgressBarRatio(0);
        goNext();
        return;
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [
    item,
    isVideo,
    autoAdvance,
    isPlaying,
    zoom,
    showInfo,
    photoDurationSec,
    playbackOrderMode,
    goNext,
    setProgressBarRatio,
  ]);

  const showSeekBadge = useCallback((label: string) => {
    setSeekBadge(label);
    if (seekBadgeTimerRef.current !== null) {
      window.clearTimeout(seekBadgeTimerRef.current);
    }
    seekBadgeTimerRef.current = window.setTimeout(() => {
      setSeekBadge(null);
      seekBadgeTimerRef.current = null;
    }, 1100);
  }, []);

  const handleSeek = useCallback(
    (
      rawNextSec: number,
      fromRemote = false,
      pauseVideo = fromRemote,
      deltaPrefix?: string
    ) => {
      if (!item) return;
      const effectiveDur =
        duration > 0
          ? duration
          : Number.isFinite(videoRef.current?.duration) &&
            (videoRef.current?.duration || 0) > 0
          ? videoRef.current!.duration
          : item.durationSec || 0;
      const maxTarget = effectiveDur > 1 ? effectiveDur - 0.5 : Math.max(0, effectiveDur);
      const nextSec = Math.max(0, Math.min(maxTarget || rawNextSec, rawNextSec));

      setCurrentTime(nextSec);
      lastKnownPlaybackTimeRef.current = nextSec;
      if (rememberVideoPositionRef.current && currentResumeKey) {
        saveVideoPosition(currentResumeKey, nextSec, effectiveDur || undefined);
        lastSavedTickRef.current = Date.now();
      }
      seekingUntilRef.current = Date.now() + 750;
      if (pauseVideo) {
        if (isPlayingRef.current) {
          isPlayingRef.current = false;
          setIsPlaying(false);
        }
        if (videoRef.current && !videoRef.current.paused) {
          videoRef.current.pause();
        }
      }
      if (fromRemote) {
        const timeText =
          effectiveDur > 0
            ? `${formatDuration(nextSec)} / ${formatDuration(effectiveDur)}`
            : formatDuration(nextSec);
        showSeekBadge(deltaPrefix ? `${deltaPrefix} · ${timeText}` : timeText);
      }

      if (isDemoVideo) {
        setDemoSeekRequest((prev) => ({
          itemId: item.id,
          time: nextSec,
          seq: (prev?.seq || 0) + 1,
        }));
        return;
      }

      // Progressive Jellyfin MP4 transcode cannot byte-range seek locally; use StartTimeTicks
      if (isJellyfinVideo && effectiveEngine === 'transcode') {
        const targetInt = Math.floor(nextSec);
        if (transcodeSeekTimerRef.current !== null) {
          window.clearTimeout(transcodeSeekTimerRef.current);
        }
        setIsBuffering(true);
        transcodeSeekTimerRef.current = window.setTimeout(() => {
          transcodeSeekTimerRef.current = null;
          setTranscodeOffsetState({ itemId: item.id, offsetSec: targetInt });
        }, fromRemote ? 320 : 120);
        return;
      }

      const video = videoRef.current;
      if (!video) return;

      // If Direct Play container is not seekable on this TV/browser, transparently upgrade to seekable HLS
      if (
        isJellyfinVideo &&
        effectiveEngine === 'direct' &&
        nextSec >= 2 &&
        resolvedStreamUrls?.hlsUrl
      ) {
        const seekableEnd =
          video.seekable.length > 0
            ? video.seekable.end(video.seekable.length - 1)
            : 0;
        if (seekableEnd < 1) {
          prepareResumeForEngine('hls', nextSec);
          setFallbackState({
            itemId: item.id,
            engine: 'hls',
            reason: 'Passaggio automatico a HLS per supportare lo scorrimento della barra video',
          });
          return;
        }
      }

      try {
        video.currentTime = nextSec;
      } catch {
        // Ignore transient invalid state while media initializes
      }

      // Verify Direct Play actually honored the seek; if server/WebView silently snapped back to 0:00, switch to HLS at nextSec
      if (
        isJellyfinVideo &&
        effectiveEngine === 'direct' &&
        nextSec >= 4 &&
        resolvedStreamUrls?.hlsUrl
      ) {
        if (seekVerifyTimerRef.current !== null) {
          window.clearTimeout(seekVerifyTimerRef.current);
        }
        const targetItemId = item.id;
        seekVerifyTimerRef.current = window.setTimeout(() => {
          seekVerifyTimerRef.current = null;
          const v = videoRef.current;
          if (!v) return;
          if (v.currentTime < 1.5) {
            prepareResumeForEngine('hls', nextSec);
            setFallbackState({
              itemId: targetItemId,
              engine: 'hls',
              reason: 'Direct Play ha azzerato lo spostamento: passaggio automatico a HLS',
            });
          }
        }, 550);
      }
    },
    [
      item,
      currentResumeKey,
      duration,
      isDemoVideo,
      isJellyfinVideo,
      effectiveEngine,
      resolvedStreamUrls?.hlsUrl,
      prepareResumeForEngine,
      showSeekBadge,
    ]
  );

  const stepSeekByDelta = useCallback(
    (deltaSec: number, pauseVideo = true) => {
      const now = Date.now();
      const baseTime =
        pendingSeekRef.current && now - pendingSeekRef.current.ts < 1200
          ? pendingSeekRef.current.target
          : currentTime;
      const effectiveDur = duration || item?.durationSec || 0;
      const maxTarget = effectiveDur > 1 ? effectiveDur - 0.5 : Math.max(0, baseTime + deltaSec);
      const target = Math.max(0, Math.min(maxTarget, baseTime + deltaSec));
      pendingSeekRef.current = { target, ts: now };
      const deltaLabel = deltaSec > 0 ? `+${deltaSec}s` : `${deltaSec}s`;
      handleSeek(target, true, pauseVideo, deltaLabel);
    },
    [currentTime, duration, item?.durationSec, handleSeek]
  );

  const cyclePlaybackOrderMode = useCallback(() => {
    const idx = PLAYBACK_ORDER_CYCLE.indexOf(playbackOrderMode);
    const nextMode = PLAYBACK_ORDER_CYCLE[(idx + 1) % PLAYBACK_ORDER_CYCLE.length];
    onChangePlaybackOrderMode(nextMode);
    showSeekBadge(PLAYBACK_ORDER_META[nextMode].label);
  }, [playbackOrderMode, onChangePlaybackOrderMode, showSeekBadge]);

  const handleCloseViewer = useCallback(() => {
    try {
      if (document.fullscreenElement) {
        void document.exitFullscreen().catch(() => {});
      }
    } catch {
      // ignore exit errors
    }
    onClose();
  }, [onClose]);

  // Keyboard & TV Remote shortcuts (Android TV + LG webOS)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement ||
        (e.target instanceof HTMLInputElement && e.target.type !== 'range')
      ) {
        if (isBackKeyEvent(e) && e.target instanceof HTMLElement) {
          e.preventDefault();
          e.target.blur();
        }
        return;
      }

      // Any keyboard or TV remote press reveals hidden fullscreen chrome temporarily
      const wakeMs =
        e.key === 'ArrowDown' || e.key === 'ArrowUp' ? 5500 : 3000;
      wakeFsChrome(wakeMs);

      const activeEl =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const inBottomDock = Boolean(activeEl && bottomDockRef.current?.contains(activeEl));
      const inFilmstrip = Boolean(activeEl && filmstripRef.current?.contains(activeEl));
      const inTopToolbar = Boolean(activeEl && topToolbarRef.current?.contains(activeEl));
      const inSidePrev = Boolean(activeEl && activeEl === prevArrowBtnRef.current);
      const inSideNext = Boolean(activeEl && activeEl === nextArrowBtnRef.current);
      const inSideArrow = inSidePrev || inSideNext;
      const inRangeSlider =
        activeEl instanceof HTMLInputElement && activeEl.type === 'range';

      const focusZone: ViewerFocusZone = inRangeSlider
        ? 'scrubber'
        : inSidePrev
        ? 'side-prev'
        : inSideNext
        ? 'side-next'
        : inBottomDock
        ? 'bottom-dock'
        : inTopToolbar
        ? 'top-toolbar'
        : 'stage';

      const effectiveDurationSec = duration || item?.durationSec || 0;

      // Hardware TV remote media buttons (Play, Pause, FastForward, Rewind, Next, Prev, Stop)
      const mediaAction = getMediaRemoteAction(e);
      if (mediaAction) {
        e.preventDefault();
        const resolved = resolveMediaRemoteKeyAction(
          mediaAction,
          isVideo,
          effectiveDurationSec
        );
        if (resolved.type === 'seek') {
          stepSeekByDelta(resolved.deltaSec, resolved.pauseVideo);
          wakeFsChrome(3500);
        } else if (resolved.type === 'navigate') {
          if (resolved.direction === 'next') goNext();
          else goPrev();
        } else if (resolved.command === 'playPause') {
          setIsPlaying((prev) => !prev);
        } else if (resolved.command === 'play') {
          setIsPlaying(true);
        } else if (resolved.command === 'pause') {
          setIsPlaying(false);
        } else if (resolved.command === 'stop') {
          handleCloseViewer();
        }
        return;
      }

      const performViewerBack = () => {
        const curActive =
          document.activeElement instanceof HTMLElement ? document.activeElement : null;
        const curInBottomDock = Boolean(curActive && bottomDockRef.current?.contains(curActive));
        const curInTopToolbar = Boolean(curActive && topToolbarRef.current?.contains(curActive));
        const curInSideArrow = Boolean(
          curActive &&
            (curActive === prevArrowBtnRef.current || curActive === nextArrowBtnRef.current)
        );

        if (isRemoteSeekArmedRef.current) {
          setIsRemoteSeekArmed(false);
          showSeekBadge('Spostamento terminato');
          return;
        }
        if (showStreamMenu) {
          setShowStreamMenu(false);
          return;
        }
        if (showInfo) {
          setShowInfo(false);
          return;
        }
        if (curInBottomDock || isBottomPeeking) {
          setIsBottomPeeking(false);
          setIsPointerInBottomZone(false);
          curActive?.blur();
          return;
        }
        if (curInSideArrow || curInTopToolbar) {
          curActive?.blur();
          return;
        }
        handleCloseViewer();
      };

      // Back button (Escape / Backspace / Android Back / LG webOS 461)
      if (isBackKeyEvent(e)) {
        e.preventDefault();
        performViewerBack();
        return;
      }

      // TV D-Pad Down: Top Toolbar -> Side Arrows (on video) / Stage -> Bottom Dock (Play/Pause)
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (isRemoteSeekArmedRef.current) {
          setIsRemoteSeekArmed(false);
        }
        if (inTopToolbar) {
          if (isVideo && items.length > 1 && nextArrowBtnRef.current) {
            wakeFsChrome(5500);
            nextArrowBtnRef.current.focus({ preventScroll: true });
          } else {
            activeEl?.blur();
          }
          return;
        }
        if (inSideArrow) {
          activeEl?.blur();
          return;
        }
        peekBottomDock(6500);
        if (!inBottomDock) {
          window.setTimeout(() => {
            playToggleBtnRef.current?.focus({ preventScroll: true });
          }, 40);
        } else if (inRangeSlider && playToggleBtnRef.current) {
          playToggleBtnRef.current.focus({ preventScroll: true });
        } else if (bottomDockRef.current) {
          moveSpatialFocus('down', bottomDockRef.current);
        }
        return;
      }

      // TV D-Pad Up: Filmstrip -> Play/Pause -> Stage -> Side Arrows (on video) -> Top Toolbar
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (isRemoteSeekArmedRef.current) {
          setIsRemoteSeekArmed(false);
        }
        if (inFilmstrip && playToggleBtnRef.current) {
          peekBottomDock(6500);
          playToggleBtnRef.current.focus({ preventScroll: true });
          return;
        }
        if (inBottomDock && bottomDockRef.current) {
          const movedUp = moveSpatialFocus('up', bottomDockRef.current);
          if (!movedUp) {
            setIsBottomPeeking(false);
            setIsPointerInBottomZone(false);
            activeEl?.blur();
          } else {
            peekBottomDock(6500);
          }
          return;
        }
        if (inSideArrow && topToolbarRef.current) {
          moveSpatialFocus('down', topToolbarRef.current);
          return;
        }
        if (!inTopToolbar && isVideo && items.length > 1 && nextArrowBtnRef.current) {
          wakeFsChrome(5500);
          window.setTimeout(() => {
            nextArrowBtnRef.current?.focus({ preventScroll: true });
          }, 40);
          return;
        }
        if (!inTopToolbar && topToolbarRef.current) {
          if (isFullscreenRef.current) {
            window.setTimeout(() => {
              if (topToolbarRef.current) {
                moveSpatialFocus('down', topToolbarRef.current);
              }
            }, 50);
          } else {
            moveSpatialFocus('down', topToolbarRef.current);
          }
        }
        return;
      }

      // Left / Right: on video stage seek forward/backward; on photo stage change item;
      // on side arrows toggle between left/right side arrow; on bars move spatial focus.
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        const direction = e.key === 'ArrowRight' ? 'right' : 'left';
        const resolved = resolveHorizontalArrowAction({
          direction,
          isVideo,
          durationSec: effectiveDurationSec,
          focusZone,
          isRemoteSeekArmed: isRemoteSeekArmedRef.current,
        });
        e.preventDefault();

        if (resolved.type === 'seek') {
          if (focusZone === 'scrubber') {
            peekBottomDock(6500);
          } else {
            wakeFsChrome(3500);
          }
          stepSeekByDelta(resolved.deltaSec, resolved.pauseVideo);
        } else if (resolved.type === 'navigate') {
          if (resolved.direction === 'next') goNext();
          else goPrev();
        } else if (resolved.type === 'focus-side') {
          wakeFsChrome(5500);
          if (resolved.side === 'prev') {
            prevArrowBtnRef.current?.focus({ preventScroll: true });
          } else {
            nextArrowBtnRef.current?.focus({ preventScroll: true });
          }
        } else if (resolved.type === 'spatial-focus') {
          if (resolved.zone === 'bottom-dock' && bottomDockRef.current) {
            peekBottomDock(6500);
            moveSpatialFocus(resolved.direction, bottomDockRef.current);
          } else if (resolved.zone === 'top-toolbar' && topToolbarRef.current) {
            moveSpatialFocus(resolved.direction, topToolbarRef.current);
          }
        } else if (resolved.type === 'hint') {
          peekBottomDock(6500);
          showSeekBadge(resolved.message);
        }
        return;
      } else if (isOkKeyEvent(e) && inSideArrow) {
        e.preventDefault();
        wakeFsChrome(4500);
        if (inSidePrev) goPrev();
        else goNext();
      } else if (isOkKeyEvent(e) && inRangeSlider) {
        // TV Remote OK/Center button pauses video to seek with ← / →, then resumes playback on second OK
        e.preventDefault();
        peekBottomDock(7000);
        if (isRemoteSeekArmedRef.current) {
          setIsRemoteSeekArmed(false);
          isPlayingRef.current = true;
          setIsPlaying(true);
          if (
            isJellyfinVideo &&
            effectiveEngine === 'transcode' &&
            transcodeSeekTimerRef.current !== null &&
            item &&
            pendingSeekRef.current
          ) {
            window.clearTimeout(transcodeSeekTimerRef.current);
            transcodeSeekTimerRef.current = null;
            setTranscodeOffsetState({
              itemId: item.id,
              offsetSec: Math.floor(pendingSeekRef.current.target),
            });
          } else if (
            videoRef.current &&
            videoRef.current.paused &&
            videoRef.current.readyState >= 1
          ) {
            safePlayVideo(videoRef.current);
          }
          showSeekBadge('Riproduzione ripresa');
        } else {
          isPlayingRef.current = false;
          setIsPlaying(false);
          if (videoRef.current && !videoRef.current.paused) {
            videoRef.current.pause();
          }
          setIsRemoteSeekArmed(true);
          showSeekBadge('In pausa · ← / → per spostarti · OK per riprendere');
        }
      } else if (isOkKeyEvent(e) && focusZone === 'stage') {
        // TV Remote OK/Center button toggles Play/Pause when focused on stage
        e.preventDefault();
        setIsPlaying((prev) => !prev);
        peekBottomDock(2400);
      } else if (e.key === ' ') {
        e.preventDefault();
        setIsPlaying((prev) => !prev);
      } else if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        setMuted((prev) => !prev);
        setAutoplayMutedNotice(false);
      } else if (e.key === 'i' || e.key === 'I') {
        e.preventDefault();
        setShowInfo((prev) => !prev);
      } else if (e.key === 'h' || e.key === 'H') {
        e.preventDefault();
        if (item) onToggleFavorite(item);
      } else if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        cyclePlaybackOrderMode();
      } else if (e.key === 't' || e.key === 'T') {
        e.preventDefault();
        onToggleFilmstrip();
        peekBottomDock(2400);
      }
    };

    const handleAndroidBack = () => {
      if (isRemoteSeekArmedRef.current) {
        setIsRemoteSeekArmed(false);
        showSeekBadge('Spostamento terminato');
        return;
      }
      if (showStreamMenu) {
        setShowStreamMenu(false);
        return;
      }
      if (showInfo) {
        setShowInfo(false);
        return;
      }
      handleCloseViewer();
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('jellyflow-android-back', handleAndroidBack);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('jellyflow-android-back', handleAndroidBack);
    };
  }, [
    goNext,
    goPrev,
    item,
    items.length,
    isVideo,
    duration,
    handleCloseViewer,
    onToggleFavorite,
    onToggleFilmstrip,
    peekBottomDock,
    stepSeekByDelta,
    showInfo,
    showStreamMenu,
    isBottomPeeking,
    isJellyfinVideo,
    effectiveEngine,
    safePlayVideo,
    wakeFsChrome,
    cyclePlaybackOrderMode,
    showSeekBadge,
  ]);

  const handleVideoEnded = useCallback(() => {
    // Video completed naturally: clear saved resume position so re-opening starts at 0:00
    lastKnownPlaybackTimeRef.current = 0;
    if (currentResumeKey) {
      clearSavedVideoPosition(currentResumeKey);
    }
    if (playbackOrderMode === 'repeat-one') {
      restartCurrentItem();
      return;
    }
    if (autoAdvance) {
      if (items.length > 1) {
        goNext();
      } else {
        restartCurrentItem();
      }
    } else {
      setIsPlaying(false);
    }
  }, [
    currentResumeKey,
    playbackOrderMode,
    autoAdvance,
    goNext,
    items.length,
    restartCurrentItem,
  ]);

  const cyclePlaybackRate = () => {
    const idx = SPEED_OPTIONS.indexOf(playbackRate);
    setPlaybackRate(SPEED_OPTIONS[(idx + 1) % SPEED_OPTIONS.length]);
  };

  const cyclePhotoDuration = () => {
    const idx = PHOTO_DURATION_OPTIONS.indexOf(photoDurationSec);
    onChangePhotoDuration(
      PHOTO_DURATION_OPTIONS[(idx + 1) % PHOTO_DURATION_OPTIONS.length]
    );
  };

  if (!item) return null;

  const nextItem =
    playbackOrderMode === 'repeat-one'
      ? null
      : items.length > 1
      ? playbackOrderMode === 'shuffle' && nextShuffleIndex !== null
        ? items[nextShuffleIndex] ?? null
        : items[(currentIndex + 1) % items.length]
      : null;
  const nextVideoPreloadUrl =
    nextItem &&
    nextItem.kind === 'video' &&
    nextItem.videoDirectUrl &&
    (preferredStreamMode === 'auto' || preferredStreamMode === 'direct')
      ? nextItem.videoDirectUrl
      : null;

  const videoProgressRatio =
    isVideo && duration > 0 ? Math.min(1, currentTime / duration) : 0;

  const engineLabel = isDemoVideo
    ? 'Demo Cinema 60fps'
    : effectiveEngine === 'hls'
    ? 'HLS Adattivo (H.264/AAC)'
    : effectiveEngine === 'transcode'
    ? 'Transcode MP4 (H.264/AAC)'
    : 'Direct Play originale';

  const engineShortLabel =
    effectiveEngine === 'hls'
      ? 'HLS'
      : effectiveEngine === 'transcode'
      ? 'MP4'
      : 'Direct';

  const engineExplanation =
    fallbackReason ||
    (preferredStreamMode !== 'auto'
      ? `Modalità impostata manualmente (${engineShortLabel})`
      : 'Direct Play predefinito (passa automaticamente alla transcodifica se il video non si avvia)');

  return (
    <div
      ref={containerRef}
      role="dialog"
      aria-modal="true"
      aria-label={`Visualizzatore multimediale: ${item.title}`}
      className={`fixed inset-0 z-50 flex h-[100dvh] w-full flex-col overflow-hidden bg-[#050507] text-zinc-100 select-none ${
        hideCursor ? 'cursor-none' : ''
      }`}
      onMouseMove={handleContainerMouseMove}
      onMouseDown={(e) => {
        const target = e.target as HTMLElement | null;
        if (
          isFullscreenRef.current &&
          target &&
          (topToolbarRef.current?.contains(target) ||
            bottomDockRef.current?.contains(target) ||
            streamMenuRef.current?.contains(target))
        ) {
          wakeFsChrome(4500);
        }
      }}
      onTouchStart={(e) => {
        const target = e.target as HTMLElement | null;
        if (
          target &&
          (topToolbarRef.current?.contains(target) ||
            bottomDockRef.current?.contains(target) ||
            streamMenuRef.current?.contains(target))
        ) {
          if (isFullscreenRef.current) {
            wakeFsChrome(4500);
          } else if (bottomDockVisibleRef.current) {
            peekBottomDock(4500);
          }
          touchStartRef.current = null;
          return;
        }
        if (
          target &&
          target.closest('aside, button, input, select, a, [role="button"]')
        ) {
          touchStartRef.current = null;
          return;
        }
        const t = e.touches[0];
        if (t) {
          touchStartRef.current = {
            x: t.clientX,
            y: t.clientY,
            time: Date.now(),
          };
        }
      }}
      onTouchEnd={(e) => {
        lastTouchEndAtRef.current = Date.now();
        const start = touchStartRef.current;
        touchStartRef.current = null;
        if (!start) return;
        const t = e.changedTouches[0];
        if (!t) return;
        const dx = t.clientX - start.x;
        const dy = t.clientY - start.y;
        const dist = Math.hypot(dx, dy);
        if (zoom <= 1 && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.2) {
          if (dx < 0) goNext();
          else goPrev();
          return;
        }
        if (dist < 18 && Date.now() - start.time < 450) {
          toggleCenterToolbars();
        }
      }}
    >
      {/* Top continuous progress hairline (GPU-composited scaleX, opaque track so media never bleeds through) */}
      <div
        className={`h-[2px] w-full bg-[#1C1C21] transition-opacity duration-150 ${
          isFullscreen
            ? chromeVisible
              ? 'absolute inset-x-0 top-0 z-40 opacity-100'
              : 'absolute inset-x-0 top-0 z-40 opacity-0 pointer-events-none'
            : ''
        }`}
      >
        <div
          ref={progressBarFillRef}
          className="h-full w-full origin-left bg-[#2563EB] will-change-transform"
          style={{
            transform: `scaleX(${isVideo ? videoProgressRatio : photoProgressRef.current})`,
          }}
        />
      </div>

      {/* Top Viewer Toolbar */}
      <div
        ref={topToolbarRef}
        data-tv-no-scroll="true"
        className={`flex items-center justify-between gap-2 border-b border-white/[0.08] bg-[#09090B] px-3 pb-2 pt-2.5 transition-[transform,opacity] duration-150 ease-out will-change-transform sm:gap-4 sm:px-6 sm:pb-3 sm:pt-3.5 ${
          isFullscreen
            ? chromeVisible
              ? 'absolute inset-x-0 top-0 z-30 translate-y-0 opacity-100 pointer-events-auto'
              : 'absolute inset-x-0 top-0 z-30 -translate-y-full opacity-0 pointer-events-none'
            : ''
        }`}
      >
        <div className="min-w-0 flex-1">
          <h2 className="truncate font-display text-sm font-semibold text-white sm:text-base">
            {item.title}
          </h2>
          <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-zinc-400 sm:gap-2 sm:text-xs">
            <span className="font-mono tabular-nums text-zinc-300 shrink-0">
              {currentIndex + 1} / {items.length}
            </span>
            <span aria-hidden="true">·</span>
            <span className="truncate">
              {isVideo
                ? isJellyfinVideo
                  ? `Video · ${engineShortLabel}`
                  : 'Video'
                : 'Foto'}
            </span>
            {formatResolutionLabel(item.width, item.height) && (
              <>
                <span className="hidden sm:inline" aria-hidden="true">·</span>
                <span className="hidden sm:inline font-mono tabular-nums">
                  {formatResolutionLabel(item.width, item.height)}
                </span>
              </>
            )}
            <span className="hidden sm:inline" aria-hidden="true">
              ·
            </span>
            <span className="hidden sm:inline truncate">
              {formatItalianDate(item.dateTaken)}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1 sm:gap-2 shrink-0">
          {!isVideo && (
            <div className="hidden items-center gap-1 sm:flex">
              <button
                type="button"
                onClick={() =>
                  setZoom((z) => (z >= 3 ? 1 : Number((z + 0.75).toFixed(2))))
                }
                aria-label="Ingrandisci foto"
                className="flex h-10 w-10 items-center justify-center rounded-lg text-zinc-300 transition-colors hover:bg-white/10 hover:text-white"
              >
                {zoom > 1 ? (
                  <ZoomOut className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <ZoomIn className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => onToggleFavorite(item)}
            aria-label={
              item.isFavorite ? 'Rimuovi dai preferiti' : 'Aggiungi ai preferiti'
            }
            className={`flex h-9 w-9 items-center justify-center rounded-lg transition-colors hover:bg-white/10 sm:h-10 sm:w-10 ${
              item.isFavorite ? 'text-rose-400' : 'text-zinc-300 hover:text-white'
            }`}
          >
            <Heart
              className={`h-4 w-4 ${item.isFavorite ? 'fill-current' : ''}`}
              aria-hidden="true"
            />
          </button>

          <button
            type="button"
            onClick={() => setShowInfo((prev) => !prev)}
            aria-label="Dettagli e metadati"
            className={`flex h-9 w-9 items-center justify-center rounded-lg transition-colors sm:h-10 sm:w-10 ${
              showInfo
                ? 'bg-white/15 text-white'
                : 'text-zinc-300 hover:bg-white/10 hover:text-white'
            }`}
          >
            <Info className="h-4 w-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={handleCloseViewer}
            aria-label="Chiudi visualizzatore (ESC)"
            className="flex h-9 w-9 items-center justify-center rounded-lg bg-white/10 text-zinc-100 transition-colors hover:bg-white/20 sm:h-10 sm:w-10"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Main Stage + Optional Inspector Drawer */}
      <div className="relative flex min-h-0 flex-1 overflow-clip">
        <div
          ref={stageRef}
          onMouseMove={handleStageMouseMove}
          onMouseLeave={handleStageMouseLeave}
          onClick={handleStageClick}
          className={`relative flex flex-1 items-center justify-center overflow-clip ${
            isFullscreen ? 'p-0' : 'p-3 sm:p-5'
          }`}
        >
          {items.length > 1 && (
            <button
              ref={prevArrowBtnRef}
              type="button"
              onClick={(e) => {
                if (e.detail > 0) e.currentTarget.blur();
                wakeFsChrome(3500);
                goPrev();
              }}
              aria-label="Elemento precedente"
              className={`absolute left-3 top-1/2 z-30 flex h-16 w-16 -translate-y-1/2 items-center justify-center rounded-full border-2 border-white/25 bg-black/75 text-white shadow-2xl transition-[opacity,background-color,transform,border-color] duration-150 hover:scale-105 hover:border-white/50 hover:bg-black/90 focus-visible:outline-none focus-visible:border-[#FACC15] focus-visible:ring-4 focus-visible:ring-[#FACC15]/75 sm:left-5 sm:h-20 sm:w-20 ${
                chromeVisible
                  ? 'opacity-100 pointer-events-auto'
                  : 'opacity-0 pointer-events-none'
              }`}
            >
              <ChevronLeft className="h-9 w-9 sm:h-11 sm:w-11" strokeWidth={2.25} aria-hidden="true" />
            </button>
          )}

          {items.length > 1 && (
            <button
              ref={nextArrowBtnRef}
              type="button"
              onClick={(e) => {
                if (e.detail > 0) e.currentTarget.blur();
                wakeFsChrome(3500);
                goNext();
              }}
              aria-label="Elemento successivo"
              className={`absolute right-3 top-1/2 z-30 flex h-16 w-16 -translate-y-1/2 items-center justify-center rounded-full border-2 border-white/25 bg-black/75 text-white shadow-2xl transition-[opacity,background-color,transform,border-color] duration-150 hover:scale-105 hover:border-white/50 hover:bg-black/90 focus-visible:outline-none focus-visible:border-[#FACC15] focus-visible:ring-4 focus-visible:ring-[#FACC15]/75 sm:right-5 sm:h-20 sm:w-20 ${
                chromeVisible
                  ? 'opacity-100 pointer-events-auto'
                  : 'opacity-0 pointer-events-none'
              }`}
            >
              <ChevronRight className="h-9 w-9 sm:h-11 sm:w-11" strokeWidth={2.25} aria-hidden="true" />
            </button>
          )}

          {isVideo ? (
            isDemoVideo ? (
              <DemoCinemaPlayer
                item={item}
                isPlaying={isPlaying}
                muted={muted}
                playbackRate={playbackRate}
                initialTime={initialSavedSec}
                seekRequest={demoSeekRequest}
                onTimeUpdate={(t, dur) => {
                  if (Date.now() < seekingUntilRef.current) return;
                  if (
                    resumeTimeRef.current > 0.5 &&
                    Math.abs(t - resumeTimeRef.current) > 0.9
                  ) {
                    return;
                  }
                  if (resumeTimeRef.current > 0.5) {
                    resumeTimeRef.current = 0;
                  }
                  lastKnownPlaybackTimeRef.current = t;
                  setCurrentTime(t);
                  setDuration(dur);
                  if (
                    rememberVideoPositionRef.current &&
                    currentResumeKey &&
                    Date.now() - lastSavedTickRef.current >= 3000
                  ) {
                    lastSavedTickRef.current = Date.now();
                    saveVideoPosition(currentResumeKey, t, dur || undefined);
                  }
                }}
                onEnded={handleVideoEnded}
                onTogglePlay={handleMediaVideoClick}
                expanded
                immersive={isFullscreen}
                hideCursor={hideCursor}
                restartSeq={visitNonce}
              />
            ) : (
              <div
                className={`relative flex items-center justify-center ${
                  isFullscreen ? 'h-[100dvh] w-full' : 'h-full w-full sm:h-auto sm:w-auto max-h-full max-w-full'
                }`}
              >
                {videoError ? (
                  <div className="max-w-md rounded-xl border border-white/10 bg-[#111114] p-6 text-center">
                    <Film className="mx-auto h-8 w-8 text-zinc-400" aria-hidden="true" />
                    <p className="mt-3 text-sm text-zinc-200">{videoError}</p>
                    <div className="mt-4 flex flex-wrap justify-center gap-2.5">
                      {isJellyfinVideo && (
                        <button
                          type="button"
                          onClick={() => {
                            prepareResumeForEngine('transcode');
                            setVideoError(null);
                            setFallbackState({
                              itemId: item.id,
                              engine: 'transcode',
                              reason: 'Transcode MP4 forzato manualmente',
                            });
                          }}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-4 py-2 text-xs font-medium text-white hover:bg-[#1D4ED8]"
                        >
                          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Forza Transcode MP4</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={goNext}
                        className="rounded-lg border border-white/15 px-4 py-2 text-xs font-medium text-zinc-200 hover:text-white"
                      >
                        Vai al successivo
                      </button>
                    </div>
                  </div>
                ) : (
                  <video
                    key={`${item.id}-${visitNonce}-${effectiveEngine}-${activeAudioTrack?.index ?? 'default'}-${transcodeOffsetSec}`}
                    ref={videoRef}
                    poster={item.thumbnailUrl || undefined}
                    playsInline
                    autoPlay={isPlaying}
                    muted={muted}
                    onClick={handleMediaVideoClick}
                    onPlay={(e) => {
                      if (!isPlayingRef.current) {
                        e.currentTarget.pause();
                      }
                    }}
                    onLoadedMetadata={(e) => {
                      const v = e.currentTarget;
                      if (resumeTimeRef.current > 0.5) {
                        const target = resumeTimeRef.current;
                        if (Math.abs(v.currentTime - target) > 0.6) {
                          try {
                            v.currentTime = target;
                          } catch {
                            // ignore if not seekable yet
                          }
                        }
                        if (!isPlayingRef.current && Math.abs(v.currentTime - target) <= 0.9) {
                          resumeTimeRef.current = 0;
                        }
                      } else if (forceStartZeroRef.current && v.currentTime > 0.25) {
                        try {
                          v.currentTime = 0;
                        } catch {
                          // ignore if not seekable yet
                        }
                      }
                      if (Number.isFinite(v.duration) && v.duration > 0) {
                        const reportedTotal =
                          effectiveEngine === 'transcode'
                            ? Math.max(item.durationSec || 0, transcodeOffsetSec + v.duration)
                            : v.duration;
                        setDuration(reportedTotal);
                      }
                      // If Direct Play opened container without decoding video track (e.g. HEVC on Windows without extension), escalate automatically
                      if (
                        isJellyfinVideo &&
                        effectiveEngine === 'direct' &&
                        v.videoWidth === 0 &&
                        v.readyState >= 1
                      ) {
                        triggerPlaybackFallback(
                          'Traccia video non decodificata in Direct Play: passaggio automatico a HLS H.264'
                        );
                        return;
                      }
                      if (v.readyState >= 2) {
                        safePlayVideo(v);
                      }
                    }}
                    onCanPlay={(e) => {
                      const v = e.currentTarget;
                      if (
                        isJellyfinVideo &&
                        effectiveEngine !== 'transcode' &&
                        v.videoWidth === 0
                      ) {
                        clearStartupWatchdog();
                        triggerPlaybackFallback(
                          effectiveEngine === 'direct'
                            ? 'Traccia video non decodificata in Direct Play: passaggio automatico a HLS H.264'
                            : 'Traccia video non decodificata in HLS: passaggio automatico a transcode MP4'
                        );
                        return;
                      }
                      clearStartupWatchdog();
                      setIsBuffering(false);
                      safePlayVideo(v);
                    }}
                    onPlaying={(e) => {
                      const v = e.currentTarget;
                      if (
                        isJellyfinVideo &&
                        effectiveEngine !== 'transcode' &&
                        v.videoWidth === 0
                      ) {
                        clearStartupWatchdog();
                        triggerPlaybackFallback(
                          effectiveEngine === 'direct'
                            ? 'Solo audio decodificato in Direct Play: passaggio automatico a HLS H.264'
                            : 'Solo audio decodificato in HLS: passaggio automatico a transcode MP4'
                        );
                        return;
                      }
                      clearStartupWatchdog();
                      setIsBuffering(false);
                    }}
                    onWaiting={() => setIsBuffering(true)}
                    onTimeUpdate={(e) => {
                      if (Date.now() < seekingUntilRef.current) return;
                      const v = e.currentTarget;
                      const nextTime =
                        effectiveEngine === 'transcode'
                          ? transcodeOffsetSec + v.currentTime
                          : v.currentTime;
                      // Do not let an initial 0:00 frame overwrite the pending resume position before seek completes
                      if (
                        resumeTimeRef.current > 0.5 &&
                        Math.abs(nextTime - resumeTimeRef.current) > 0.9
                      ) {
                        return;
                      }
                      if (resumeTimeRef.current > 0.5) {
                        resumeTimeRef.current = 0;
                      }
                      lastKnownPlaybackTimeRef.current = nextTime;
                      setCurrentTime(nextTime);
                      let reportedTotal = duration || item.durationSec || 0;
                      if (Number.isFinite(v.duration) && v.duration > 0) {
                        reportedTotal =
                          effectiveEngine === 'transcode'
                            ? Math.max(item.durationSec || 0, transcodeOffsetSec + v.duration)
                            : v.duration;
                        setDuration(reportedTotal);
                      }
                      if (
                        rememberVideoPositionRef.current &&
                        currentResumeKey &&
                        Date.now() - lastSavedTickRef.current >= 3000
                      ) {
                        lastSavedTickRef.current = Date.now();
                        saveVideoPosition(
                          currentResumeKey,
                          nextTime,
                          reportedTotal || undefined
                        );
                      }
                    }}
                    onEnded={handleVideoEnded}
                    onError={() => {
                      // Escalate Direct, Transcode, and native HLS errors (hls.js handles its own fatal errors)
                      if (effectiveEngine !== 'hls' || !hlsRef.current) {
                        clearStartupWatchdog();
                        triggerPlaybackFallback(
                          effectiveEngine === 'hls'
                            ? 'Errore stream HLS nativo: passaggio automatico a transcode MP4'
                            : 'Errore di decodifica diretta: passaggio automatico a flusso compatibile'
                        );
                      }
                    }}
                    className={`${
                      isFullscreen
                        ? 'h-[100dvh] w-full max-h-[100dvh] max-w-full rounded-none'
                        : 'max-h-full max-w-full sm:max-h-[calc(100vh-104px)] sm:max-w-[94vw] rounded-lg shadow-2xl'
                    } ${hideCursor ? 'cursor-none' : 'cursor-pointer'} bg-black object-contain`}
                  />
                )}

                {isBuffering && !videoError && (
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    <div className="inline-flex items-center gap-2 rounded-lg bg-[#09090B]/92 px-3.5 py-2 text-xs font-medium text-zinc-100 ring-1 ring-white/15">
                      <Loader2 className="h-4 w-4 animate-spin text-[#2563EB]" aria-hidden="true" />
                      <span>Avvio video ({engineShortLabel})...</span>
                    </div>
                  </div>
                )}

                {autoplayMutedNotice && !videoError && chromeVisible && (
                  <button
                    type="button"
                    onClick={() => {
                      setMuted(false);
                      setAutoplayMutedNotice(false);
                      if (videoRef.current) videoRef.current.muted = false;
                    }}
                    className={`absolute right-4 inline-flex items-center gap-2 rounded-lg bg-[#09090B]/92 px-3 py-2 text-xs font-medium text-white ring-1 ring-white/20 hover:bg-black ${
                      isFullscreen ? 'top-20' : 'top-4'
                    }`}
                  >
                    <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Attiva audio</span>
                  </button>
                )}
              </div>
            )
          ) : (
            <div
              onDoubleClick={() => setZoom((z) => (z > 1 ? 1 : 2))}
              className={`relative flex items-center justify-center overflow-hidden ${
                isFullscreen ? 'h-[100dvh] w-full' : 'h-full w-full sm:h-auto sm:w-auto max-h-full max-w-full'
              }`}
            >
              <img
                key={item.id}
                src={item.fullUrl}
                alt={item.title}
                decoding="async"
                referrerPolicy="no-referrer"
                style={zoom !== 1 ? { transform: `scale(${zoom})` } : undefined}
                className={`${
                  isFullscreen
                    ? 'h-[100dvh] w-full max-h-[100dvh] max-w-full rounded-none'
                    : 'max-h-full max-w-full sm:max-h-[calc(100vh-104px)] sm:max-w-[94vw] rounded-lg shadow-2xl'
                } object-contain opacity-100 transition-transform duration-150 ease-out ${
                  hideCursor
                    ? 'cursor-none'
                    : zoom > 1
                    ? 'cursor-zoom-out'
                    : 'cursor-zoom-in'
                }`}
              />
            </div>
          )}

          {/* Hidden metadata pre-warmer for upcoming Direct Play video */}
          {nextVideoPreloadUrl && (
            <video
              key={`preload-${nextItem?.id}`}
              src={nextVideoPreloadUrl}
              preload="metadata"
              muted
              className="hidden"
              aria-hidden="true"
            />
          )}

          {/* Seek / playback mode overlay badge */}
          {seekBadge && !videoError && (
            <div
              className={`pointer-events-none absolute inset-x-0 z-20 flex justify-center px-3 ${
                isFullscreen && chromeVisible ? 'top-20' : 'top-6'
              }`}
            >
              <div className="max-w-[calc(100vw-24px)] rounded-lg bg-[#09090B]/95 px-4 py-2 text-center font-mono text-sm font-medium tabular-nums text-white ring-1 ring-white/20 shadow-xl">
                {seekBadge}
              </div>
            </div>
          )}

          {/* Auto-Hiding Bottom Transport Controls + Toggleable Mixed Filmstrip */}
          <div
            ref={bottomDockRef}
            data-tv-no-scroll="true"
            onMouseEnter={() => {
              if (!isFullscreenRef.current) setIsPointerInBottomZone(true);
            }}
            className={`absolute inset-x-0 bottom-0 z-20 border-t border-white/[0.08] bg-[#09090B]/95 px-3 pb-2.5 pt-2 transition-[transform,opacity] duration-150 ease-out will-change-transform sm:px-6 sm:pb-3 sm:pt-2.5 ${
              bottomDockVisible
                ? 'translate-y-0 opacity-100 pointer-events-auto'
                : 'translate-y-full opacity-0 pointer-events-none'
            }`}
          >
            {/* Dedicated Full-Width Video Scrubber Row (requires OK press on TV remote to unlock Left/Right seek) */}
            {isVideo && (
              <div className="mx-auto mb-2.5 flex max-w-5xl items-center gap-3">
                <span className="w-11 shrink-0 font-mono text-xs tabular-nums text-zinc-300">
                  {formatDuration(currentTime)}
                </span>

                <div
                  className={`relative flex flex-1 items-center rounded-md py-1 transition-all ${
                    isRemoteSeekArmed
                      ? 'bg-[#FACC15]/15 px-2 ring-2 ring-[#FACC15]'
                      : ''
                  }`}
                >
                  <div
                    className={`pointer-events-none absolute inset-x-0 rounded-full bg-white/15 transition-all ${
                      isRemoteSeekArmed ? 'mx-2 h-2' : 'h-1.5'
                    }`}
                  >
                    <div
                      className={`h-full rounded-full ${
                        isRemoteSeekArmed ? 'bg-[#FACC15]' : 'bg-[#2563EB]'
                      }`}
                      style={{
                        width: `${
                          duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0
                        }%`,
                      }}
                    />
                  </div>
                  <input
                    ref={scrubberRef}
                    type="range"
                    min={0}
                    max={Math.max(0.1, duration)}
                    step={0.5}
                    value={Math.min(currentTime, duration || 0)}
                    onPointerDown={() => setIsScrubbing(true)}
                    onBlur={() => setIsRemoteSeekArmed(false)}
                    onChange={(e) => handleSeek(Number(e.target.value), false)}
                    aria-label={
                      isRemoteSeekArmed
                        ? 'Spostamento video attivo: usa sinistra o destra, poi OK per confermare'
                        : 'Posizione video: premi OK per attivare lo spostamento con le frecce'
                    }
                    className="cinema-range relative z-10 w-full"
                  />
                </div>

                <span className="w-11 shrink-0 text-right font-mono text-xs tabular-nums text-zinc-400">
                  {formatDuration(duration)}
                </span>
              </div>
            )}

            <div
              className={`relative mx-auto flex max-w-5xl flex-wrap items-center gap-1.5 sm:flex-nowrap sm:gap-2 ${
                showFilmstrip ? 'mb-2.5' : 'mb-0'
              }`}
            >
              {isVideo && (
                <button
                  type="button"
                  onClick={() => {
                    stepSeekByDelta(-5, false);
                    peekBottomDock(4500);
                  }}
                  aria-label="-5s"
                  className="flex h-9 w-9 shrink-0 flex-col items-center justify-center rounded-lg text-zinc-200 transition-colors hover:bg-white/10 hover:text-white"
                >
                  <span className="font-mono text-[10px] font-semibold leading-none tabular-nums">
                    5
                  </span>
                  <ArrowLeft className="-mt-0.5 h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}

              <button
                ref={playToggleBtnRef}
                type="button"
                onClick={() => setIsPlaying((p) => !p)}
                aria-label={isPlaying ? 'Pausa' : 'Riproduci'}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white text-[#09090B] transition-transform hover:scale-105"
              >
                {isPlaying ? (
                  <Pause className="h-4 w-4 fill-current" aria-hidden="true" />
                ) : (
                  <Play className="ml-0.5 h-4 w-4 fill-current" aria-hidden="true" />
                )}
              </button>

              {isVideo && (
                <button
                  type="button"
                  onClick={() => {
                    stepSeekByDelta(5, false);
                    peekBottomDock(4500);
                  }}
                  aria-label="+5s"
                  className="flex h-9 w-9 shrink-0 flex-col items-center justify-center rounded-lg text-zinc-200 transition-colors hover:bg-white/10 hover:text-white"
                >
                  <span className="font-mono text-[10px] font-semibold leading-none tabular-nums">
                    5
                  </span>
                  <ArrowRight className="-mt-0.5 h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}

              {isVideo ? (
                <>
                  <div className="flex flex-1 items-center gap-2 text-xs text-zinc-400 min-w-0">
                    <span className="hidden xl:inline truncate text-zinc-400">
                      {isPlaying ? 'In riproduzione' : 'In pausa'}
                    </span>
                    {playbackOrderMode === 'repeat-one' ? (
                      <span className="hidden xl:inline truncate text-zinc-500">
                        · Ripetizione singolo attiva
                      </span>
                    ) : (
                      nextItem && (
                        <span className="hidden xl:inline truncate text-zinc-500">
                          · Prossimo{playbackOrderMode === 'shuffle' ? ' (casuale)' : ''}:{' '}
                          {nextItem.kind === 'video' ? 'Video' : 'Foto'} — {nextItem.title}
                        </span>
                      )
                    )}
                  </div>

                  {/* Quick Stream Mode & Audio Switcher Trigger for Jellyfin videos */}
                  {isJellyfinVideo && (
                    <div className="relative shrink-0">
                      <button
                        type="button"
                        onClick={() => setShowStreamMenu((v) => !v)}
                        title="Seleziona modalità flusso (Auto / Direct / HLS / MP4) e traccia audio"
                        className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-2 font-mono text-xs transition-colors whitespace-nowrap sm:px-2.5 ${
                          showStreamMenu
                            ? 'border-[#2563EB] bg-[#2563EB]/20 text-white'
                            : 'border-white/10 text-zinc-300 hover:border-white/25 hover:text-white'
                        }`}
                      >
                        <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>
                          {preferredStreamMode === 'auto' ? (
                            <>
                              <span className="hidden sm:inline">Auto (</span>
                              {engineShortLabel}
                              <span className="hidden sm:inline">)</span>
                            </>
                          ) : (
                            engineShortLabel
                          )}
                        </span>
                      </button>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={cyclePlaybackRate}
                    title="Velocità di riproduzione"
                    className="inline-flex h-9 items-center rounded-lg border border-white/10 px-2 font-mono text-xs tabular-nums text-zinc-300 transition-colors hover:border-white/25 hover:text-white shrink-0"
                  >
                    {playbackRate}x
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setMuted((m) => !m);
                      setAutoplayMutedNotice(false);
                    }}
                    aria-label={muted ? 'Riattiva audio' : 'Disattiva audio'}
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-zinc-300 transition-colors hover:bg-white/10 hover:text-white"
                  >
                    {muted ? (
                      <VolumeX className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Volume2 className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>
                </>
              ) : (
                <div className="flex min-w-0 flex-1 items-center gap-2 text-xs text-zinc-400">
                  <span className="hidden lg:inline truncate">
                    {playbackOrderMode === 'repeat-one'
                      ? 'Ripetizione singolo attiva'
                      : autoAdvance
                      ? isPlaying
                        ? `Prossimo tra ${photoRemainingSec}s`
                        : 'Sequenza in pausa'
                      : 'Navigazione manuale'}
                  </span>
                </div>
              )}

              {/* Remember Video Position Toggle */}
              <button
                type="button"
                onClick={() => {
                  const nextEnabled = !rememberVideoPosition;
                  onToggleRememberVideoPosition();
                  if (nextEnabled && isVideo && currentResumeKey) {
                    saveVideoPosition(
                      currentResumeKey,
                      getExactPlaybackPosition(),
                      duration || item.durationSec || undefined
                    );
                  }
                  showSeekBadge(
                    nextEnabled
                      ? 'Ricorda punto video: ON'
                      : 'Ricorda punto video: OFF'
                  );
                }}
                aria-pressed={rememberVideoPosition}
                title={
                  rememberVideoPosition
                    ? 'Ricorda il punto in cui interrompi i video (attivo)'
                    : 'Ricorda il punto in cui interrompi i video (disattivo)'
                }
                aria-label={
                  rememberVideoPosition
                    ? 'Ricorda punto video attivo'
                    : 'Ricorda punto video disattivo'
                }
                className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border px-2 text-xs font-medium transition-colors whitespace-nowrap sm:px-2.5 ${
                  rememberVideoPosition
                    ? 'border-[#2563EB] bg-[#2563EB]/20 text-white'
                    : 'border-white/10 bg-[#141418] text-zinc-400 hover:text-zinc-100'
                }`}
              >
                <Bookmark
                  className={`h-3.5 w-3.5 ${rememberVideoPosition ? 'fill-current' : ''}`}
                  aria-hidden="true"
                />
                <span className="hidden md:inline">
                  {rememberVideoPosition ? 'Ricorda punto' : 'Ricorda off'}
                </span>
              </button>

              {/* Playback Sequence Controls inline with Filmstrip Toggle */}
              <button
                type="button"
                onClick={onToggleAutoAdvance}
                title="Avanzamento automatico tra foto e video"
                aria-label={autoAdvance ? 'Sequenza attiva' : 'Sequenza off'}
                className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border px-2 text-xs font-medium transition-colors whitespace-nowrap sm:px-2.5 ${
                  autoAdvance
                    ? 'border-[#2563EB] bg-[#2563EB]/20 text-white'
                    : 'border-white/10 bg-[#141418] text-zinc-400 hover:text-zinc-100'
                }`}
              >
                <ListVideo className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden md:inline">
                  {autoAdvance ? 'Sequenza attiva' : 'Sequenza off'}
                </span>
              </button>

              <button
                type="button"
                onClick={cyclePlaybackOrderMode}
                title={PLAYBACK_ORDER_META[playbackOrderMode].title}
                aria-label={PLAYBACK_ORDER_META[playbackOrderMode].title}
                className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border px-2 text-xs font-medium transition-colors whitespace-nowrap sm:px-2.5 ${
                  playbackOrderMode !== 'repeat-all'
                    ? 'border-[#2563EB] bg-[#2563EB]/20 text-white'
                    : 'border-white/10 bg-[#141418] text-zinc-200 hover:border-white/25 hover:text-white'
                }`}
              >
                {playbackOrderMode === 'shuffle' ? (
                  <Shuffle className="h-3.5 w-3.5" aria-hidden="true" />
                ) : playbackOrderMode === 'repeat-one' ? (
                  <Repeat1 className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Repeat className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span className="hidden md:inline">
                  {PLAYBACK_ORDER_META[playbackOrderMode].label}
                </span>
              </button>

              <button
                type="button"
                onClick={cyclePhotoDuration}
                title={
                  autoAdvance && playbackOrderMode !== 'repeat-one'
                    ? 'Durata foto: 5s–30s (step 5s)'
                    : 'Durata foto: 5s–30s (attiva con sequenza automatica)'
                }
                aria-label={`Durata foto ${photoDurationSec} secondi`}
                className={`inline-flex h-9 shrink-0 items-center rounded-lg border px-2 font-mono text-xs tabular-nums transition-colors whitespace-nowrap sm:px-2.5 ${
                  autoAdvance && playbackOrderMode !== 'repeat-one'
                    ? 'border-white/15 bg-[#141418] text-zinc-200 hover:border-white/30 hover:text-white'
                    : 'border-white/10 bg-[#141418]/60 text-zinc-500 hover:border-white/20 hover:text-zinc-300'
                }`}
              >
                Foto {photoDurationSec}s
              </button>

              {/* Toggle Bottom Filmstrip Visibility */}
              <button
                type="button"
                onClick={onToggleFilmstrip}
                aria-expanded={showFilmstrip}
                aria-label={
                  showFilmstrip
                    ? 'Nascondi barra miniature (T)'
                    : 'Mostra barra miniature (T)'
                }
                title={
                  showFilmstrip
                    ? 'Nascondi barra miniature (T)'
                    : 'Mostra barra miniature (T)'
                }
                className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  showFilmstrip
                    ? 'border-white/15 bg-white/10 text-white hover:bg-white/15'
                    : 'border-white/10 bg-[#141418] text-zinc-400 hover:border-white/25 hover:text-zinc-100'
                }`}
              >
                <Images className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden lg:inline">
                  {showFilmstrip ? 'Nascondi miniature' : 'Mostra miniature'}
                </span>
                {showFilmstrip ? (
                  <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                )}
              </button>
            </div>

            {/* Continuous Mixed Filmstrip (windowed & memoized for TV performance) */}
            {showFilmstrip && (
              <FilmstripBar
                items={items}
                currentIndex={currentIndex}
                visible={bottomDockVisible}
                stripRef={filmstripRef}
                onSelectIndex={handleFilmstripSelect}
              />
            )}
          </div>
        </div>

        {/* Viewport-Clamped Stream Engine & Audio Panel (always stays inside screen in portrait & landscape) */}
        {showStreamMenu && isJellyfinVideo && (
          <div
            ref={streamMenuRef}
            role="dialog"
            aria-label="Motore di streaming e traccia audio"
            className="fixed inset-x-3 bottom-24 z-40 mx-auto w-auto max-w-[min(320px,calc(100vw-24px))] max-h-[calc(100dvh-112px)] overflow-y-auto rounded-xl border border-white/15 bg-[#141418]/98 p-3.5 shadow-2xl sm:bottom-28"
          >
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-zinc-200">
                Motore di streaming
              </p>
              <button
                type="button"
                onClick={() => setShowStreamMenu(false)}
                aria-label="Chiudi menu motore di streaming"
                className="flex h-7 w-7 items-center justify-center rounded-lg bg-white/10 text-zinc-300 hover:bg-white/20 hover:text-white"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            <div className="mt-2.5 grid grid-cols-2 gap-1.5">
              {STREAM_MODE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    handleSelectStreamMode(opt.id);
                    setShowStreamMenu(false);
                  }}
                  className={`rounded-lg px-2.5 py-2 text-xs font-medium transition-colors ${
                    preferredStreamMode === opt.id
                      ? 'bg-[#2563EB] text-white'
                      : 'bg-[#09090B] text-zinc-300 hover:text-white'
                  }`}
                >
                  {opt.id === 'auto'
                    ? 'Auto (Consigliato)'
                    : opt.id === 'direct'
                    ? 'Direct Play'
                    : opt.id === 'hls'
                    ? 'HLS Adattivo'
                    : 'Transcode MP4'}
                </button>
              ))}
            </div>

            {item.audioTracks && item.audioTracks.length > 1 && (
              <div className="mt-3 border-t border-white/[0.08] pt-3">
                <label
                  htmlFor="jf-quick-audio"
                  className="block text-[11px] font-medium text-zinc-400"
                >
                  Traccia audio
                </label>
                <select
                  id="jf-quick-audio"
                  value={activeAudioTrack?.index ?? ''}
                  onChange={(e) => {
                    handleSelectAudioTrack(Number(e.target.value));
                    setShowStreamMenu(false);
                  }}
                  className="mt-1.5 w-full rounded-lg border border-white/10 bg-[#09090B] px-2.5 py-1.5 text-xs text-zinc-100 focus:border-[#FACC15] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FACC15]"
                >
                  {item.audioTracks.map((track) => (
                    <option key={track.index} value={track.index}>
                      {track.title}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {engineExplanation && (
              <p className="mt-2.5 text-[11px] leading-snug text-zinc-400">
                {engineExplanation}
              </p>
            )}
          </div>
        )}

        {/* Slide-out EXIF, Codec & Stream Diagnostics Inspector (floating overlay on <640px phones, docked on TV/desktop) */}
        {showInfo && (
          <aside
            className={`fixed inset-y-0 right-0 z-40 w-[min(86vw,320px)] max-w-[calc(100vw-16px)] max-h-[100dvh] overflow-y-auto border-l border-white/[0.08] bg-[#0D0D10] p-5 shadow-2xl sm:static sm:z-auto sm:w-80 sm:shrink-0 sm:shadow-none ${
              isFullscreen ? 'pt-20' : ''
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-base font-semibold text-white">
                Informazioni file
              </h3>
              <button
                type="button"
                onClick={() => setShowInfo(false)}
                aria-label="Chiudi informazioni"
                className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/10 text-zinc-200 hover:bg-white/20 lg:hidden"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            {item.description && (
              <p className="mt-2 text-xs leading-relaxed text-zinc-400">
                {item.description}
              </p>
            )}

            {/* Stream & Audio Selector Controls for Jellyfin Videos */}
            {isJellyfinVideo && (
              <div className="mt-4 space-y-3 rounded-xl border border-white/[0.08] bg-[#141418] p-3.5">
                <div>
                  <span className="block text-[11px] font-medium text-zinc-400">
                    Modalità riproduzione
                  </span>
                  <div className="mt-1.5 grid grid-cols-4 gap-1 rounded-lg bg-[#09090B] p-1">
                    {STREAM_MODE_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          handleSelectStreamMode(opt.id);
                        }}
                        className={`rounded-md py-1.5 text-[11px] font-medium transition-colors ${
                          preferredStreamMode === opt.id
                            ? 'bg-[#2563EB] text-white'
                            : 'text-zinc-400 hover:text-zinc-100'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {item.audioTracks && item.audioTracks.length > 1 && (
                  <div>
                    <label
                      htmlFor="jf-audio-track"
                      className="block text-[11px] font-medium text-zinc-400"
                    >
                      Traccia audio
                    </label>
                    <select
                      id="jf-audio-track"
                      value={activeAudioTrack?.index ?? ''}
                      onChange={(e) => {
                        handleSelectAudioTrack(Number(e.target.value));
                      }}
                      className="mt-1.5 w-full rounded-lg border border-white/10 bg-[#09090B] px-2.5 py-1.5 text-xs text-zinc-100 focus:border-[#FACC15] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FACC15]"
                    >
                      {item.audioTracks.map((track) => (
                        <option key={track.index} value={track.index}>
                          {track.title}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {engineExplanation && (
                  <p className="text-[11px] leading-relaxed text-zinc-400">
                    {engineExplanation}
                  </p>
                )}
              </div>
            )}

            <dl className="mt-5 space-y-3.5 text-xs">
              <div className="flex justify-between gap-4 border-b border-white/[0.06] pb-2.5">
                <dt className="text-zinc-500">Tipo</dt>
                <dd className="font-medium text-zinc-200">
                  {isVideo ? 'Video' : 'Fotografia'}
                </dd>
              </div>
              <div className="flex justify-between gap-4 border-b border-white/[0.06] pb-2.5">
                <dt className="text-zinc-500">Data</dt>
                <dd className="text-zinc-200">{formatItalianDate(item.dateTaken)}</dd>
              </div>
              <div className="flex justify-between gap-4 border-b border-white/[0.06] pb-2.5">
                <dt className="text-zinc-500">Risoluzione</dt>
                <dd className="font-mono tabular-nums text-zinc-200">
                  {item.width} × {item.height}
                </dd>
              </div>
              {item.location && (
                <div className="flex justify-between gap-4 border-b border-white/[0.06] pb-2.5">
                  <dt className="text-zinc-500">Luogo</dt>
                  <dd className="text-right text-zinc-200">{item.location}</dd>
                </div>
              )}
              {isVideo && (
                <div className="flex justify-between gap-4 border-b border-white/[0.06] pb-2.5">
                  <dt className="text-zinc-500">Motore attivo</dt>
                  <dd className="text-right text-zinc-200">{engineLabel}</dd>
                </div>
              )}
              {item.exif?.cameraMake && (
                <div className="flex justify-between gap-4 border-b border-white/[0.06] pb-2.5">
                  <dt className="text-zinc-500">Fotocamera</dt>
                  <dd className="text-right text-zinc-200">
                    {[item.exif.cameraMake, item.exif.cameraModel]
                      .filter(Boolean)
                      .join(' ')}
                  </dd>
                </div>
              )}
              {item.exif?.focalLength && (
                <div className="flex justify-between gap-4 border-b border-white/[0.06] pb-2.5">
                  <dt className="text-zinc-500">Esposizione</dt>
                  <dd className="font-mono tabular-nums text-zinc-200">
                    {[
                      item.exif.focalLength,
                      item.exif.aperture,
                      item.exif.shutterSpeed,
                      item.exif.iso ? `ISO ${item.exif.iso}` : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </dd>
                </div>
              )}
              {item.exif?.videoCodec && (
                <div className="flex justify-between gap-4 border-b border-white/[0.06] pb-2.5">
                  <dt className="text-zinc-500">Codec Video</dt>
                  <dd className="font-mono text-zinc-200">
                    {item.exif.videoCodec}
                    {item.exif.videoBitDepth ? ` ${item.exif.videoBitDepth}-bit` : ''}
                    {item.exif.fps ? ` · ${item.exif.fps} fps` : ''}
                  </dd>
                </div>
              )}
              {(activeAudioTrack?.codec || item.exif?.audioCodec) && (
                <div className="flex justify-between gap-4 border-b border-white/[0.06] pb-2.5">
                  <dt className="text-zinc-500">Audio</dt>
                  <dd className="font-mono text-zinc-200">
                    {activeAudioTrack?.codec || item.exif?.audioCodec}
                    {activeAudioTrack?.channels || item.exif?.audioChannels
                      ? ` · ${activeAudioTrack?.channels || item.exif?.audioChannels}ch`
                      : ''}
                  </dd>
                </div>
              )}
              {item.exif?.bitrateMbps && (
                <div className="flex justify-between gap-4 border-b border-white/[0.06] pb-2.5">
                  <dt className="text-zinc-500">Bitrate</dt>
                  <dd className="font-mono tabular-nums text-zinc-200">
                    {item.exif.bitrateMbps}
                  </dd>
                </div>
              )}
              {item.exif?.fileSizeMb && (
                <div className="flex justify-between gap-4 border-b border-white/[0.06] pb-2.5">
                  <dt className="text-zinc-500">Dimensione</dt>
                  <dd className="font-mono tabular-nums text-zinc-200">
                    {item.exif.fileSizeMb}
                    {item.exif.container ? ` (${item.exif.container})` : ''}
                  </dd>
                </div>
              )}
            </dl>

            <div className="mt-6 border-t border-white/[0.06] pt-4 text-[11px] text-zinc-500">
              <p className="font-medium text-zinc-400">Tastiera e telecomando TV</p>
              <p className="mt-1.5 leading-relaxed">
                ← / → Cambia foto (o avanza/arretra nei video) · ↑ Frecce laterali · ↓ Controlli · OK / Spazio Pausa/Play · M Audio · T Miniature · I Dettagli · Indietro / ESC Chiudi
              </p>
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
