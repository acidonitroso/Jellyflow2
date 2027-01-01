/**
 * Pure TV remote & keyboard navigation decision logic for UnifiedMediaViewer.
 *
 * Behavior contract:
 * - On photos (stage focused): ArrowRight / ArrowLeft switch to next / previous item.
 * - On videos (stage focused): ArrowRight / ArrowLeft seek forward / backward within the video
 *   without changing item. Switching items from a video is done via the side arrow buttons
 *   (reachable by pointer/touch or TV D-pad Up -> Left/Right -> OK).
 * - On hardware TV remotes: MediaFastForward / MediaRewind seek on videos and change item on photos;
 *   MediaTrackNext / MediaTrackPrevious always change item.
 */

export type ViewerFocusZone =
  | 'stage'
  | 'side-prev'
  | 'side-next'
  | 'bottom-dock'
  | 'top-toolbar'
  | 'scrubber';

export type MediaRemoteKey =
  | 'playPause'
  | 'play'
  | 'pause'
  | 'fastForward'
  | 'rewind'
  | 'next'
  | 'prev'
  | 'stop';

export type ViewerArrowResolution =
  | { type: 'seek'; deltaSec: number; pauseVideo: boolean }
  | { type: 'navigate'; direction: 'prev' | 'next' }
  | { type: 'focus-side'; side: 'prev' | 'next' }
  | { type: 'spatial-focus'; zone: 'bottom-dock' | 'top-toolbar'; direction: 'left' | 'right' }
  | { type: 'hint'; message: string }
  | { type: 'noop' };

export type ViewerMediaKeyResolution =
  | { type: 'seek'; deltaSec: number; pauseVideo: boolean }
  | { type: 'navigate'; direction: 'prev' | 'next' }
  | { type: 'playback'; command: 'playPause' | 'play' | 'pause' | 'stop' };

export function getVideoSeekStepSec(durationSec: number): number {
  return Number.isFinite(durationSec) && durationSec > 60 ? 10 : 5;
}

export function resolveHorizontalArrowAction(params: {
  direction: 'left' | 'right';
  isVideo: boolean;
  durationSec: number;
  focusZone: ViewerFocusZone;
  isRemoteSeekArmed: boolean;
}): ViewerArrowResolution {
  const { direction, isVideo, durationSec, focusZone, isRemoteSeekArmed } = params;
  const stepSec = getVideoSeekStepSec(durationSec);
  const signedDelta = direction === 'right' ? stepSec : -stepSec;

  if (focusZone === 'scrubber') {
    if (isRemoteSeekArmed) {
      return { type: 'seek', deltaSec: signedDelta, pauseVideo: true };
    }
    return { type: 'hint', message: 'Premi OK per spostarti nel video' };
  }

  if (focusZone === 'side-prev') {
    return direction === 'right'
      ? { type: 'focus-side', side: 'next' }
      : { type: 'noop' };
  }

  if (focusZone === 'side-next') {
    return direction === 'left'
      ? { type: 'focus-side', side: 'prev' }
      : { type: 'noop' };
  }

  if (focusZone === 'bottom-dock' || focusZone === 'top-toolbar') {
    return { type: 'spatial-focus', zone: focusZone, direction };
  }

  // Stage focused: seek on video, change item on photo
  if (isVideo) {
    return { type: 'seek', deltaSec: signedDelta, pauseVideo: false };
  }

  return {
    type: 'navigate',
    direction: direction === 'right' ? 'next' : 'prev',
  };
}

export function resolveMediaRemoteKeyAction(
  action: MediaRemoteKey,
  isVideo: boolean,
  durationSec: number
): ViewerMediaKeyResolution {
  const stepSec = getVideoSeekStepSec(durationSec);

  if (action === 'fastForward') {
    return isVideo
      ? { type: 'seek', deltaSec: stepSec, pauseVideo: false }
      : { type: 'navigate', direction: 'next' };
  }

  if (action === 'rewind') {
    return isVideo
      ? { type: 'seek', deltaSec: -stepSec, pauseVideo: false }
      : { type: 'navigate', direction: 'prev' };
  }

  if (action === 'next') {
    return { type: 'navigate', direction: 'next' };
  }

  if (action === 'prev') {
    return { type: 'navigate', direction: 'prev' };
  }

  return { type: 'playback', command: action };
}
