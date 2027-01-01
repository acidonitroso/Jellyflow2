import type { MediaAlbum, MediaItem } from '../types/media';

export interface JellyfinPageSlice {
  items: MediaItem[];
  folders: MediaAlbum[];
  totalCount: number;
  returnedCount: number;
}

export interface PaginatedMediaProgress {
  items: MediaItem[];
  folders: MediaAlbum[];
  totalCount: number;
  isComplete: boolean;
}

export interface PaginateJellyfinOptions {
  fetchPage: (startIndex: number, limit: number) => Promise<JellyfinPageSlice>;
  firstPageSize?: number;
  nextPageSize?: number;
  maxTotalRecords?: number;
  shouldCancel?: () => boolean;
  onProgress?: (progress: PaginatedMediaProgress) => void;
}

/**
 * Streams all pages of a Jellyfin folder/library in server sort order:
 * - Page 1 arrives quickly so the user can browse/play immediately.
 * - Subsequent pages fetch automatically in the background until every item
 *   up to `TotalRecordCount` is loaded (deduplicated by id, cancellable).
 */
export async function paginateJellyfinItems({
  fetchPage,
  firstPageSize = 250,
  nextPageSize = 500,
  maxTotalRecords = 25_000,
  shouldCancel = () => false,
  onProgress,
}: PaginateJellyfinOptions): Promise<PaginatedMediaProgress> {
  const seenItemIds = new Set<string>();
  const seenFolderIds = new Set<string>();
  const allItems: MediaItem[] = [];
  const allFolders: MediaAlbum[] = [];

  let startIndex = 0;
  let totalCount = 0;
  let pageIndex = 0;
  let isComplete = false;

  while (!shouldCancel()) {
    const limit = pageIndex === 0 ? firstPageSize : nextPageSize;
    const page = await fetchPage(startIndex, limit);

    if (shouldCancel()) {
      return {
        items: allItems,
        folders: allFolders,
        totalCount,
        isComplete: false,
      };
    }

    for (const item of page.items) {
      if (!seenItemIds.has(item.id)) {
        seenItemIds.add(item.id);
        allItems.push(item);
      }
    }

    for (const folder of page.folders) {
      if (!seenFolderIds.has(folder.id)) {
        seenFolderIds.add(folder.id);
        allFolders.push(folder);
      }
    }

    const rawReturned = Math.max(0, page.returnedCount);
    startIndex += rawReturned;
    totalCount = Math.max(totalCount, page.totalCount || 0, startIndex);
    pageIndex += 1;

    const reachedEnd =
      rawReturned === 0 ||
      startIndex >= totalCount ||
      startIndex >= maxTotalRecords;

    isComplete = reachedEnd;

    onProgress?.({
      items: allItems.slice(),
      folders: allFolders.slice(),
      totalCount,
      isComplete,
    });

    if (reachedEnd) {
      break;
    }
  }

  return {
    items: allItems,
    folders: allFolders,
    totalCount,
    isComplete,
  };
}
