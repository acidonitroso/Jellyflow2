const STORAGE_KEY = 'jellyflow_video_resume_v1';
const MAX_ENTRIES = 250;
const MIN_SAVE_SEC = 1;

function getEndMarginSec(durationSec?: number): number {
  if (typeof durationSec !== 'number' || !Number.isFinite(durationSec) || durationSec <= 5) {
    return 0;
  }
  if (durationSec > 15) {
    return 3;
  }
  return 2;
}

function isPositionNearEnd(posSec: number, durationSec?: number): boolean {
  if (typeof durationSec !== 'number' || !Number.isFinite(durationSec) || durationSec <= 5) {
    return false;
  }
  const margin = getEndMarginSec(durationSec);
  if (posSec >= durationSec - margin) {
    return true;
  }
  return durationSec > 15 && posSec / durationSec >= 0.97;
}

interface SavedResumeEntry {
  t: number;
  updatedAt: number;
}

type SavedResumeMap = Record<string, SavedResumeEntry>;

function readMap(): SavedResumeMap {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    return parsed as SavedResumeMap;
  } catch {
    return {};
  }
}

function writeMap(map: SavedResumeMap): void {
  try {
    const entries = Object.entries(map);
    if (entries.length > MAX_ENTRIES) {
      entries.sort((a, b) => (b[1]?.updatedAt || 0) - (a[1]?.updatedAt || 0));
      const trimmed: SavedResumeMap = {};
      for (const [k, v] of entries.slice(0, MAX_ENTRIES)) {
        trimmed[k] = v;
      }
      localStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed));
      return;
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function buildVideoResumeKey(
  origin: string,
  itemId: string,
  serverUrl?: string
): string {
  if (origin === 'jellyfin') {
    return `jf:${(serverUrl || '').trim().toLowerCase()}:${itemId}`;
  }
  return `${origin}:${itemId}`;
}

export function getSavedVideoPosition(
  key: string,
  durationSec?: number
): number {
  if (!key) return 0;
  const map = readMap();
  const entry = map[key];
  if (!entry || typeof entry.t !== 'number' || !Number.isFinite(entry.t)) {
    return 0;
  }
  const pos = Math.floor(entry.t);
  if (pos < MIN_SAVE_SEC) return 0;
  if (isPositionNearEnd(pos, durationSec)) {
    return 0;
  }
  return pos;
}

export function saveVideoPosition(
  key: string,
  positionSec: number,
  durationSec?: number
): void {
  if (!key || !Number.isFinite(positionSec)) return;
  const map = readMap();
  const pos = Math.floor(positionSec);

  if (pos < MIN_SAVE_SEC || isPositionNearEnd(pos, durationSec)) {
    if (key in map) {
      delete map[key];
      writeMap(map);
    }
    return;
  }

  map[key] = { t: pos, updatedAt: Date.now() };
  writeMap(map);
}

export function clearSavedVideoPosition(key: string): void {
  if (!key) return;
  const map = readMap();
  if (key in map) {
    delete map[key];
    writeMap(map);
  }
}
