/**
 * Platform detection & 2D spatial D-Pad navigation utilities
 * for Android TV (Capacitor) and LG webOS Smart TVs.
 * Completely unobtrusive for mouse/desktop users.
 */

export type SpatialDirection = 'up' | 'down' | 'left' | 'right';

interface CapacitorWindow {
  Capacitor?: {
    isNativePlatform?: () => boolean;
    getPlatform?: () => string;
  };
  webOSSystem?: {
    platformBack?: () => void;
    close?: () => void;
  };
  PalmSystem?: unknown;
}

export function isCapacitorNative(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as unknown as CapacitorWindow;
  return Boolean(w.Capacitor?.isNativePlatform?.());
}

export function isWebOSTV(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as unknown as CapacitorWindow;
  if (w.webOSSystem || w.PalmSystem) return true;
  return /web0s|webos/i.test(navigator.userAgent);
}

export function isAndroidTV(): boolean {
  if (typeof window === 'undefined') return false;
  if (isCapacitorNative()) return true;
  return /android tv|googletv|bravia|mibox|shield|aft[a-z0-9]|smarttv/i.test(
    navigator.userAgent
  );
}

export function isTVPlatform(): boolean {
  return isWebOSTV() || isAndroidTV();
}

export function isStandaloneDirectTVApp(): boolean {
  return isCapacitorNative() || isWebOSTV();
}

export function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'TEXTAREA') {
    return !(target as HTMLTextAreaElement).readOnly;
  }
  if (target.isContentEditable) return true;
  if (tag === 'INPUT') {
    const input = target as HTMLInputElement;
    if (input.readOnly) return false;
    const type = input.type;
    return type !== 'range' && type !== 'button' && type !== 'checkbox' && type !== 'radio';
  }
  return false;
}

/**
 * Detects standard Escape, Android TV Back, and LG webOS Back (keyCode 461).
 */
export function isBackKeyEvent(e: KeyboardEvent): boolean {
  if (
    e.key === 'Escape' ||
    e.key === 'BrowserBack' ||
    e.key === 'GoBack' ||
    e.key === 'XF86Back' ||
    e.keyCode === 461 ||
    e.keyCode === 10009
  ) {
    return true;
  }
  if (e.key === 'Backspace' && !isEditableElement(e.target)) {
    return true;
  }
  return false;
}

/**
 * Detects Enter / OK / Android TV DPAD_CENTER (keyCode 23).
 */
export function isOkKeyEvent(e: KeyboardEvent): boolean {
  return (
    e.key === 'Enter' ||
    e.key === 'Select' ||
    e.key === 'Accept' ||
    e.keyCode === 13 ||
    e.keyCode === 23
  );
}

/**
 * Maps Android TV & LG webOS hardware media remote keys.
 */
export function getMediaRemoteAction(
  e: KeyboardEvent
): 'playPause' | 'play' | 'pause' | 'fastForward' | 'rewind' | 'next' | 'prev' | 'stop' | null {
  const key = e.key;
  const code = e.keyCode;

  if (key === 'MediaPlayPause' || code === 179) return 'playPause';
  if (key === 'MediaPlay' || code === 415) return 'play';
  if (key === 'MediaPause' || code === 19) return 'pause';
  if (key === 'MediaFastForward' || code === 417) return 'fastForward';
  if (key === 'MediaRewind' || code === 412) return 'rewind';
  if (key === 'MediaTrackNext') return 'next';
  if (key === 'MediaTrackPrevious') return 'prev';
  if (key === 'MediaStop' || code === 413) return 'stop';
  return null;
}

const FOCUSABLE_SELECTOR = [
  'button:not([disabled])',
  'a[href]',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex="0"]',
].join(',');

interface FocusCandidate {
  el: HTMLElement;
  rect: DOMRect;
}

function getVisibleFocusables(root: ParentNode): FocusCandidate[] {
  const nodes = root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
  const visible: FocusCandidate[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const el = nodes[i];
    if (el.dataset.tvSkip === 'true') continue;
    if (el.getAttribute('aria-hidden') === 'true') continue;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    const style = window.getComputedStyle(el);
    if (
      style.visibility === 'hidden' ||
      style.pointerEvents === 'none' ||
      style.opacity === '0'
    ) {
      continue;
    }
    visible.push({ el, rect });
  }
  return visible;
}

function findBestCandidate(
  active: HTMLElement,
  activeRect: DOMRect,
  candidates: FocusCandidate[],
  direction: SpatialDirection
): HTMLElement | null {
  const from = activeRect;
  const fromCx = from.left + from.width / 2;
  const fromCy = from.top + from.height / 2;

  let bestAlignedEl: HTMLElement | null = null;
  let bestAlignedScore = Number.POSITIVE_INFINITY;
  let bestFallbackEl: HTMLElement | null = null;
  let bestFallbackScore = Number.POSITIVE_INFINITY;

  for (let i = 0; i < candidates.length; i++) {
    const { el, rect: r } = candidates[i];
    if (el === active) continue;
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;

    const dx = cx - fromCx;
    const dy = cy - fromCy;

    let primaryDist = 0;
    let secondaryDist = 0;
    let overlaps = false;

    if (direction === 'right') {
      if (dx <= 4) continue;
      primaryDist = Math.max(0, r.left - from.right) + dx * 0.35;
      secondaryDist = Math.abs(dy);
      overlaps = r.bottom > from.top + 4 && r.top < from.bottom - 4;
    } else if (direction === 'left') {
      if (dx >= -4) continue;
      primaryDist = Math.max(0, from.left - r.right) + Math.abs(dx) * 0.35;
      secondaryDist = Math.abs(dy);
      overlaps = r.bottom > from.top + 4 && r.top < from.bottom - 4;
    } else if (direction === 'down') {
      if (dy <= 4) continue;
      primaryDist = Math.max(0, r.top - from.bottom) + dy * 0.35;
      secondaryDist = Math.abs(dx);
      overlaps = r.right > from.left + 4 && r.left < from.right - 4;
    } else {
      if (dy >= -4) continue;
      primaryDist = Math.max(0, from.top - r.bottom) + Math.abs(dy) * 0.35;
      secondaryDist = Math.abs(dx);
      overlaps = r.right > from.left + 4 && r.left < from.right - 4;
    }

    // For horizontal movement (left/right), strictly prefer targets on the SAME horizontal row
    // so wide elements on adjacent rows (like a full-width video scrubber) never hijack Left/Right navigation.
    if (direction === 'left' || direction === 'right') {
      if (overlaps) {
        const score = primaryDist + secondaryDist * 0.8;
        if (score < bestAlignedScore) {
          bestAlignedScore = score;
          bestAlignedEl = el;
        }
      } else {
        const score = primaryDist + secondaryDist * 2.8;
        if (score < bestFallbackScore) {
          bestFallbackScore = score;
          bestFallbackEl = el;
        }
      }
    } else {
      const lateralWeight = overlaps ? 0.8 : 2.6;
      const score = primaryDist + secondaryDist * lateralWeight;
      if (score < bestFallbackScore) {
        bestFallbackScore = score;
        bestFallbackEl = el;
      }
    }
  }

  return bestAlignedEl ?? bestFallbackEl;
}

/**
 * Spatial 2D focus navigation for TV D-Pad remotes.
 * Properly ignores sticky headers while climbing back up through scrolled grids.
 * Returns true if focus moved to a target element.
 */
export function moveSpatialFocus(
  direction: SpatialDirection,
  scopeRoot: ParentNode = document
): boolean {
  const candidates = getVisibleFocusables(scopeRoot);
  if (candidates.length === 0) return false;

  const scrollBehavior: ScrollBehavior = isTVPlatform() ? 'auto' : 'smooth';
  const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const activeEntry = active ? candidates.find((c) => c.el === active) : undefined;
  if (!active || !activeEntry) {
    const first =
      candidates.find((c) => c.el.dataset.tvPrimary === 'true')?.el || candidates[0].el;
    first.focus({ preventScroll: true });
    if (
      !first.closest('[data-tv-sticky-header="true"]') &&
      !first.closest('[data-tv-no-scroll="true"]')
    ) {
      first.scrollIntoView({ behavior: scrollBehavior, block: 'center', inline: 'nearest' });
    }
    return true;
  }

  const activeInStickyHeader = Boolean(active.closest('[data-tv-sticky-header="true"]'));
  let bestEl: HTMLElement | null = null;

  if (direction === 'up' && !activeInStickyHeader) {
    // Climb all regular page elements (gallery rows, toolbar, breadcrumbs) FIRST;
    // only enter the sticky TopBar once there is nothing left above in the document.
    const nonHeaderCandidates = candidates.filter(
      (c) => !c.el.closest('[data-tv-sticky-header="true"]')
    );
    bestEl = findBestCandidate(active, activeEntry.rect, nonHeaderCandidates, 'up');
    if (!bestEl) {
      const headerCandidates = candidates.filter((c) =>
        Boolean(c.el.closest('[data-tv-sticky-header="true"]'))
      );
      bestEl = findBestCandidate(active, activeEntry.rect, headerCandidates, 'up');
    }
  } else if (direction === 'down' && activeInStickyHeader) {
    // Moving down from the sticky TopBar should target visible elements below the header
    const headerRect = active
      .closest('[data-tv-sticky-header="true"]')
      ?.getBoundingClientRect();
    const headerBottom = headerRect ? headerRect.bottom - 4 : 60;
    const belowHeaderCandidates = candidates.filter(
      (c) =>
        !c.el.closest('[data-tv-sticky-header="true"]') &&
        c.rect.bottom > headerBottom
    );
    bestEl = findBestCandidate(active, activeEntry.rect, belowHeaderCandidates, 'down');
  } else if ((direction === 'left' || direction === 'right') && activeInStickyHeader) {
    const headerCandidates = candidates.filter((c) =>
      Boolean(c.el.closest('[data-tv-sticky-header="true"]'))
    );
    bestEl = findBestCandidate(active, activeEntry.rect, headerCandidates, direction);
  } else if ((direction === 'left' || direction === 'right') && !activeInStickyHeader) {
    const nonHeaderCandidates = candidates.filter(
      (c) => !c.el.closest('[data-tv-sticky-header="true"]')
    );
    bestEl = findBestCandidate(active, activeEntry.rect, nonHeaderCandidates, direction);
  } else {
    bestEl = findBestCandidate(active, activeEntry.rect, candidates, direction);
  }

  if (!bestEl) return false;

  bestEl.focus({ preventScroll: true });
  const hScrollContainer = bestEl.closest<HTMLElement>('[data-tv-hscroll="true"]');
  if (hScrollContainer) {
    const targetLeft = Math.max(
      0,
      bestEl.offsetLeft - (hScrollContainer.clientWidth - bestEl.offsetWidth) / 2
    );
    hScrollContainer.scrollTo({ left: targetLeft, behavior: scrollBehavior });
  } else if (
    !bestEl.closest('[data-tv-sticky-header="true"]') &&
    !bestEl.closest('[data-tv-no-scroll="true"]')
  ) {
    const blockMode = direction === 'up' || direction === 'down' ? 'center' : 'nearest';
    bestEl.scrollIntoView({ behavior: scrollBehavior, block: blockMode, inline: 'nearest' });
  }
  return true;
}

export function triggerWebOSBack(): void {
  if (typeof window === 'undefined') return;
  const w = window as unknown as CapacitorWindow;
  w.webOSSystem?.platformBack?.();
}
