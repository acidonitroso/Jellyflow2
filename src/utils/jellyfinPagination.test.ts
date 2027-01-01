import assert from 'node:assert/strict';
import test from 'node:test';
import type { MediaAlbum, MediaItem } from '../types/media';
import { paginateJellyfinItems } from './jellyfinPagination';

function makeItem(id: string): MediaItem {
  return {
    id,
    title: `Foto ${id}`,
    kind: 'photo',
    origin: 'jellyfin',
    albumId: 'folder-1',
    albumName: 'Vacanze',
    dateTaken: '2026-08-01T10:00:00Z',
    width: 1920,
    height: 1080,
    aspectRatio: 16 / 9,
    thumbnailUrl: '',
    fullUrl: '',
    isFavorite: false,
  };
}

function makeFolder(id: string): MediaAlbum {
  return {
    id,
    name: `Cartella ${id}`,
    origin: 'jellyfin',
    isFolder: true,
  };
}

test('paginateJellyfinItems loads all pages beyond the first page limit and deduplicates', async () => {
  const allServerRecords: Array<{ type: 'item'; data: MediaItem } | { type: 'folder'; data: MediaAlbum }> = [
    { type: 'folder', data: makeFolder('f1') },
    { type: 'folder', data: makeFolder('f2') },
    ...Array.from({ length: 10 }, (_, idx) => ({
      type: 'item' as const,
      data: makeItem(`m-${idx + 1}`),
    })),
  ];

  const requests: Array<{ startIndex: number; limit: number }> = [];
  const snapshots: Array<{ count: number; isComplete: boolean }> = [];

  const result = await paginateJellyfinItems({
    firstPageSize: 4,
    nextPageSize: 5,
    fetchPage: async (startIndex, limit) => {
      requests.push({ startIndex, limit });
      const slice = allServerRecords.slice(startIndex, startIndex + limit);
      return {
        items: slice.filter((r) => r.type === 'item').map((r) => r.data),
        folders: slice.filter((r) => r.type === 'folder').map((r) => r.data),
        totalCount: allServerRecords.length,
        returnedCount: slice.length,
      };
    },
    onProgress: (progress) => {
      snapshots.push({ count: progress.items.length, isComplete: progress.isComplete });
    },
  });

  // 12 total records: page 1 (0..4), page 2 (4..9), page 3 (9..12)
  assert.deepEqual(requests, [
    { startIndex: 0, limit: 4 },
    { startIndex: 4, limit: 5 },
    { startIndex: 9, limit: 5 },
  ]);
  assert.equal(result.isComplete, true);
  assert.equal(result.folders.length, 2);
  assert.equal(result.items.length, 10);
  assert.equal(result.items[0].id, 'm-1');
  assert.equal(result.items[9].id, 'm-10');
  assert.deepEqual(snapshots, [
    { count: 2, isComplete: false },
    { count: 7, isComplete: false },
    { count: 10, isComplete: true },
  ]);
});

test('paginateJellyfinItems stops cleanly when cancelled mid-pagination', async () => {
  let cancelled = false;
  let calls = 0;

  const result = await paginateJellyfinItems({
    firstPageSize: 3,
    nextPageSize: 3,
    shouldCancel: () => cancelled,
    fetchPage: async (startIndex) => {
      calls += 1;
      if (calls === 1) {
        cancelled = false;
      }
      return {
        items: [makeItem(`a-${startIndex}`), makeItem(`b-${startIndex}`), makeItem(`c-${startIndex}`)],
        folders: [],
        totalCount: 30,
        returnedCount: 3,
      };
    },
    onProgress: () => {
      // Cancel right after page 1 is delivered
      cancelled = true;
    },
  });

  assert.equal(calls, 1);
  assert.equal(result.isComplete, false);
  assert.equal(result.items.length, 3);
});

test('paginateJellyfinItems stops safely if server returns empty page before TotalRecordCount', async () => {
  let calls = 0;
  const result = await paginateJellyfinItems({
    firstPageSize: 5,
    nextPageSize: 5,
    fetchPage: async (startIndex) => {
      calls += 1;
      if (startIndex === 0) {
        return {
          items: [makeItem('1'), makeItem('2')],
          folders: [],
          totalCount: 100, // Server misreports total count
          returnedCount: 2,
        };
      }
      return {
        items: [],
        folders: [],
        totalCount: 100,
        returnedCount: 0,
      };
    },
  });

  assert.equal(calls, 2);
  assert.equal(result.isComplete, true);
  assert.equal(result.items.length, 2);
});
