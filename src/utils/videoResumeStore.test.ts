import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildVideoResumeKey,
  clearSavedVideoPosition,
  getSavedVideoPosition,
  saveVideoPosition,
} from './videoResumeStore';

function installMemoryStorage(): void {
  const store = new Map<string, string>();
  (globalThis as unknown as { localStorage: Storage }).localStorage = {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

test('buildVideoResumeKey formats demo, local, and jellyfin keys cleanly', () => {
  assert.equal(buildVideoResumeKey('demo', 'demo-item-2'), 'demo:demo-item-2');
  assert.equal(buildVideoResumeKey('local', 'abc'), 'local:abc');
  assert.equal(
    buildVideoResumeKey('jellyfin', 'item-9', '  https://Media.Local:8096 '),
    'jf:https://media.local:8096:item-9'
  );
});

test('saves and restores demo video positions from 1s onwards', () => {
  installMemoryStorage();
  const key = buildVideoResumeKey('demo', 'demo-item-2');

  saveVideoPosition(key, 0.4, 12);
  assert.equal(getSavedVideoPosition(key, 12), 0);

  saveVideoPosition(key, 1.6, 12);
  assert.equal(getSavedVideoPosition(key, 12), 1);

  saveVideoPosition(key, 5.8, 12);
  assert.equal(getSavedVideoPosition(key, 12), 5);

  saveVideoPosition(key, 9.4, 12);
  assert.equal(getSavedVideoPosition(key, 12), 9);

  // Within last 2 seconds of a 12s clip clears saved position
  saveVideoPosition(key, 10.1, 12);
  assert.equal(getSavedVideoPosition(key, 12), 0);
});

test('supports short clips (<= 5s) without dropping mid-clip positions', () => {
  installMemoryStorage();
  const key = buildVideoResumeKey('local', 'short-clip');

  saveVideoPosition(key, 2.2, 4);
  assert.equal(getSavedVideoPosition(key, 4), 2);

  saveVideoPosition(key, 3.5, 4);
  assert.equal(getSavedVideoPosition(key, 4), 3);

  clearSavedVideoPosition(key);
  assert.equal(getSavedVideoPosition(key, 4), 0);
});

test('clears near-end positions on long videos (> 15s)', () => {
  installMemoryStorage();
  const key = buildVideoResumeKey('jellyfin', 'movie-1', 'http://jf.local');

  saveVideoPosition(key, 45, 120);
  assert.equal(getSavedVideoPosition(key, 120), 45);

  // >= 97% of 120s (116.4s -> 117s) clears the saved entry
  saveVideoPosition(key, 117, 120);
  assert.equal(getSavedVideoPosition(key, 120), 0);
});
