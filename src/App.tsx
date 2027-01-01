import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  FolderOpen,
  Grid2x2,
  Grid3x3,
  Heart,
  Layers,
  LayoutGrid,
  Loader2,
  Play,
  RefreshCw,
  Search,
  Server,
  Upload,
} from 'lucide-react';
import { GalleryGrid } from './components/GalleryGrid';
import { ServerConnectPanel } from './components/ServerConnectPanel';
import { TopBar } from './components/TopBar';
import { UnifiedMediaViewer } from './components/UnifiedMediaViewer';
import { DEMO_ALBUMS, DEMO_ITEMS } from './data/demoLibrary';
import {
  authenticateWithApiKey,
  authenticateWithPassword,
  fetchAllJellyfinMediaItems,
  fetchJellyfinLibraries,
  jellyfinCache,
  toggleJellyfinFavorite,
} from './services/jellyfinApi';
import type {
  ConnectionMode,
  FilterKind,
  GridDensity,
  JellyfinSession,
  MediaAlbum,
  MediaItem,
  NavSection,
  PlaybackOrderMode,
  PlaybackStreamMode,
  SortMode,
} from './types/media';
import {
  clearServerCredentials,
  loadServerCredentials,
  saveServerCredentials,
  type SavedServerCredentials,
} from './utils/credentialVault';
import { importLocalMediaFiles } from './utils/localFiles';
import {
  isBackKeyEvent,
  isEditableElement,
  isOkKeyEvent,
  isStandaloneDirectTVApp,
  moveSpatialFocus,
  triggerWebOSBack,
} from './utils/tvNavigation';

const PREFS_KEY = 'jellyflow_prefs_v1';

const SORT_OPTIONS: Array<{ value: SortMode; label: string }> = [
  { value: 'date-desc', label: 'Più recenti' },
  { value: 'date-asc', label: 'Meno recenti' },
  { value: 'name-asc', label: 'Nome A–Z' },
];

interface StoredPrefs {
  serverUrl: string;
  username: string;
  connectionMode: ConnectionMode;
  autoAdvance: boolean;
  photoDurationSec: number;
  density: GridDensity;
  preferredStreamMode: PlaybackStreamMode;
  showFilmstrip: boolean;
  playbackOrderMode: PlaybackOrderMode;
  rememberVideoPosition: boolean;
}

function loadPrefs(): StoredPrefs {
  const defaults: StoredPrefs = {
    serverUrl: '',
    username: '',
    connectionMode: 'direct',
    autoAdvance: true,
    photoDurationSec: 5,
    density: 'standard',
    preferredStreamMode: 'auto',
    showFilmstrip: true,
    playbackOrderMode: 'repeat-all',
    rememberVideoPosition: true,
  };
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<StoredPrefs>;
    const validOrder: PlaybackOrderMode =
      parsed.playbackOrderMode === 'repeat-all' ||
      parsed.playbackOrderMode === 'repeat-one' ||
      parsed.playbackOrderMode === 'shuffle'
        ? parsed.playbackOrderMode
        : defaults.playbackOrderMode;
    const rawPhotoDuration = Number(parsed.photoDurationSec);
    const validPhotoDuration =
      Number.isFinite(rawPhotoDuration) &&
      rawPhotoDuration >= 5 &&
      rawPhotoDuration <= 30 &&
      rawPhotoDuration % 5 === 0
        ? rawPhotoDuration
        : defaults.photoDurationSec;
    return {
      ...defaults,
      ...parsed,
      photoDurationSec: validPhotoDuration,
      playbackOrderMode: validOrder,
    };
  } catch {
    return defaults;
  }
}

export default function App() {
  const initialPrefs = useMemo(() => loadPrefs(), []);

  // Non-sensitive user preferences
  const [savedServerUrl, setSavedServerUrl] = useState(initialPrefs.serverUrl);
  const [savedUsername, setSavedUsername] = useState(initialPrefs.username);
  const [savedMode, setSavedMode] = useState<ConnectionMode>(
    isStandaloneDirectTVApp() ? 'direct' : initialPrefs.connectionMode
  );
  const [autoAdvance, setAutoAdvance] = useState(initialPrefs.autoAdvance);
  const [photoDurationSec, setPhotoDurationSec] = useState(initialPrefs.photoDurationSec);
  const [density, setDensity] = useState<GridDensity>(initialPrefs.density);
  const [preferredStreamMode, setPreferredStreamMode] = useState<PlaybackStreamMode>(
    initialPrefs.preferredStreamMode
  );
  const [showFilmstrip, setShowFilmstrip] = useState(initialPrefs.showFilmstrip);
  const [playbackOrderMode, setPlaybackOrderMode] = useState<PlaybackOrderMode>(
    initialPrefs.playbackOrderMode
  );
  const [rememberVideoPosition, setRememberVideoPosition] = useState<boolean>(
    initialPrefs.rememberVideoPosition
  );

  // Jellyfin active session (accessToken held strictly in memory) + encrypted saved credentials
  const [session, setSession] = useState<JellyfinSession | null>(null);
  const [savedCredentials, setSavedCredentials] = useState<SavedServerCredentials | null>(null);
  const manualSessionActionRef = useRef(false);

  // Navigation & gallery state
  const [activeSection, setActiveSection] = useState<NavSection>('library');
  const [filterKind, setFilterKind] = useState<FilterKind>('all');
  const [sortMode, setSortMode] = useState<SortMode>('date-desc');
  const [searchQuery, setSearchQuery] = useState('');
  const [recursiveMode, setRecursiveMode] = useState(false);

  // Demo + Local uploaded items state
  const [demoItems, setDemoItems] = useState<MediaItem[]>(DEMO_ITEMS);
  const [localItems, setLocalItems] = useState<MediaItem[]>([]);
  const [selectedDemoAlbumId, setSelectedDemoAlbumId] = useState<string>('demo-all');

  // Jellyfin live data state
  const [jfLibraries, setJfLibraries] = useState<MediaAlbum[]>([]);
  const [jfBreadcrumbs, setJfBreadcrumbs] = useState<Array<{ id: string; name: string }>>([]);
  const [jfItems, setJfItems] = useState<MediaItem[]>([]);
  const [jfFolders, setJfFolders] = useState<MediaAlbum[]>([]);
  const [loadingJf, setLoadingJf] = useState(false);
  const [loadingMoreJf, setLoadingMoreJf] = useState(false);
  const [jfError, setJfError] = useState<string | null>(null);
  const jfLoadSeqRef = useRef(0);

  // Unified Lightbox state
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // TV-friendly OK-to-enter states for Search input & Sort dropdown
  const [isSearchEditing, setIsSearchEditing] = useState(false);
  const [sortMenuOpen, setSortMenuOpen] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const sortBtnRef = useRef<HTMLButtonElement | null>(null);
  const sortMenuRef = useRef<HTMLDivElement | null>(null);
  const isSearchEditingRef = useRef(isSearchEditing);
  const sortMenuOpenRef = useRef(sortMenuOpen);
  isSearchEditingRef.current = isSearchEditing;
  sortMenuOpenRef.current = sortMenuOpen;

  // Persist non-sensitive UI preferences
  useEffect(() => {
    try {
      const payload: StoredPrefs = {
        serverUrl: savedServerUrl,
        username: savedUsername,
        connectionMode: savedMode,
        autoAdvance,
        photoDurationSec,
        density,
        preferredStreamMode,
        showFilmstrip,
        playbackOrderMode,
        rememberVideoPosition,
      };
      localStorage.setItem(PREFS_KEY, JSON.stringify(payload));
    } catch {
      // ignore storage quota errors
    }
  }, [
    savedServerUrl,
    savedUsername,
    savedMode,
    autoAdvance,
    photoDurationSec,
    density,
    preferredStreamMode,
    showFilmstrip,
    playbackOrderMode,
    rememberVideoPosition,
  ]);

  const localItemsRef = useRef<MediaItem[]>([]);
  localItemsRef.current = localItems;

  // Revoke local object URLs on unmount
  useEffect(() => {
    return () => {
      for (const item of localItemsRef.current) {
        if (item.fullUrl.startsWith('blob:')) URL.revokeObjectURL(item.fullUrl);
        if (item.videoDirectUrl?.startsWith('blob:')) URL.revokeObjectURL(item.videoDirectUrl);
      }
    };
  }, []);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => {
      setToastMsg((prev) => (prev === msg ? null : prev));
    }, 3200);
  }, []);

  // Load saved encrypted server credentials & auto-reconnect on app startup
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const creds = await loadServerCredentials();
      if (cancelled || !creds) return;
      setSavedCredentials(creds);
      if (creds.serverUrl) setSavedServerUrl(creds.serverUrl);
      if (creds.username) setSavedUsername(creds.username);
      if (!isStandaloneDirectTVApp() && creds.mode) {
        setSavedMode(creds.mode);
      }

      if (manualSessionActionRef.current) return;
      const effectiveMode: ConnectionMode = isStandaloneDirectTVApp()
        ? 'direct'
        : creds.mode || 'direct';

      try {
        let nextSession: JellyfinSession | null = null;
        if (creds.authTab === 'apikey' && creds.serverUrl && creds.apiKey) {
          nextSession = await authenticateWithApiKey(
            creds.serverUrl,
            creds.apiKey,
            creds.username,
            effectiveMode
          );
        } else if (creds.serverUrl && creds.username) {
          nextSession = await authenticateWithPassword(
            creds.serverUrl,
            creds.username,
            creds.password,
            effectiveMode
          );
        }
        if (!cancelled && nextSession && !manualSessionActionRef.current) {
          setSession(nextSession);
          showToast(`Connesso a ${nextSession.serverName}`);
        }
      } catch {
        // Keep credentials pre-filled in Server panel if server is temporarily unreachable
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [showToast]);

  // Focus active sort option when dropdown opens & close on outside click
  useEffect(() => {
    if (!sortMenuOpen) return;
    const rafId = window.requestAnimationFrame(() => {
      const selected =
        sortMenuRef.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]') ||
        sortMenuRef.current?.querySelector<HTMLButtonElement>('button');
      selected?.focus({ preventScroll: true });
    });
    const handleOutsidePointer = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (
        target &&
        !sortBtnRef.current?.contains(target) &&
        !sortMenuRef.current?.contains(target)
      ) {
        setSortMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', handleOutsidePointer);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('pointerdown', handleOutsidePointer);
    };
  }, [sortMenuOpen]);

  // Spatial D-Pad & TV Remote Back navigation when the viewer modal is closed
  useEffect(() => {
    if (viewerIndex !== null) return;

    const handleRemoteKeyDown = (e: KeyboardEvent) => {
      const target = e.target;

      // 1. Custom Sort dropdown menu open: trap arrows cleanly inside options until OK or Back
      if (sortMenuOpenRef.current) {
        if (isBackKeyEvent(e)) {
          e.preventDefault();
          setSortMenuOpen(false);
          sortBtnRef.current?.focus({ preventScroll: true });
          return;
        }
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          if (sortMenuRef.current) {
            moveSpatialFocus(e.key === 'ArrowDown' ? 'down' : 'up', sortMenuRef.current);
          }
          return;
        }
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault();
          return;
        }
        if (isOkKeyEvent(e) && e.keyCode === 23) {
          const activeBtn = document.activeElement;
          if (activeBtn instanceof HTMLButtonElement && sortMenuRef.current?.contains(activeBtn)) {
            e.preventDefault();
            activeBtn.click();
          }
        }
        return;
      }

      // 2. Library Search input: arrows pass freely over it; enter typing mode ONLY on OK (or click/tap)
      if (target === searchInputRef.current) {
        if (!isSearchEditingRef.current) {
          if (isOkKeyEvent(e)) {
            e.preventDefault();
            setIsSearchEditing(true);
            window.requestAnimationFrame(() => {
              const inp = searchInputRef.current;
              if (inp) {
                inp.focus({ preventScroll: true });
                const len = inp.value.length;
                try {
                  inp.setSelectionRange(len, len);
                } catch {
                  // ignore unsupported selection range
                }
              }
            });
            return;
          }
          if (
            e.key === 'ArrowUp' ||
            e.key === 'ArrowDown' ||
            e.key === 'ArrowLeft' ||
            e.key === 'ArrowRight'
          ) {
            e.preventDefault();
            const dir =
              e.key === 'ArrowUp'
                ? 'up'
                : e.key === 'ArrowDown'
                ? 'down'
                : e.key === 'ArrowLeft'
                ? 'left'
                : 'right';
            moveSpatialFocus(dir, document);
            return;
          }
        } else {
          if (isBackKeyEvent(e) || isOkKeyEvent(e)) {
            e.preventDefault();
            setIsSearchEditing(false);
            return;
          }
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
            return;
          }
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            setIsSearchEditing(false);
            moveSpatialFocus(e.key === 'ArrowUp' ? 'up' : 'down', document);
            return;
          }
        }
      }

      // 3. Sort dropdown trigger button: open menu ONLY when OK is pressed (arrows glide past)
      if (target === sortBtnRef.current && isOkKeyEvent(e)) {
        e.preventDefault();
        setSortMenuOpen(true);
        return;
      }

      const inEditable = isEditableElement(target);

      // Inside any other <select>, let native arrow keys choose options
      if (target instanceof HTMLSelectElement) {
        if (isBackKeyEvent(e)) {
          e.preventDefault();
          target.blur();
        }
        return;
      }

      if (isBackKeyEvent(e)) {
        if (inEditable && target instanceof HTMLElement) {
          e.preventDefault();
          target.blur();
          return;
        }
        e.preventDefault();
        if (session && activeSection === 'library' && jfBreadcrumbs.length > 1) {
          setJfBreadcrumbs((prev) => prev.slice(0, -1));
          return;
        }
        if (activeSection !== 'library') {
          setActiveSection('library');
          return;
        }
        triggerWebOSBack();
        return;
      }

      if (
        e.key === 'ArrowUp' ||
        e.key === 'ArrowDown' ||
        e.key === 'ArrowLeft' ||
        e.key === 'ArrowRight'
      ) {
        // Inside other text inputs (e.g. server login form), allow Left/Right cursor editing
        if (inEditable && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
          return;
        }
        e.preventDefault();
        const dir =
          e.key === 'ArrowUp'
            ? 'up'
            : e.key === 'ArrowDown'
            ? 'down'
            : e.key === 'ArrowLeft'
            ? 'left'
            : 'right';
        moveSpatialFocus(dir, document);
      }
    };

    const handleAndroidBack = () => {
      if (sortMenuOpenRef.current) {
        setSortMenuOpen(false);
        sortBtnRef.current?.focus({ preventScroll: true });
        return;
      }
      if (isSearchEditingRef.current) {
        setIsSearchEditing(false);
        searchInputRef.current?.blur();
        return;
      }
      const active = document.activeElement;
      if (
        active instanceof HTMLElement &&
        (isEditableElement(active) || active instanceof HTMLSelectElement)
      ) {
        active.blur();
        return;
      }
      if (session && activeSection === 'library' && jfBreadcrumbs.length > 1) {
        setJfBreadcrumbs((prev) => prev.slice(0, -1));
        return;
      }
      if (activeSection !== 'library') {
        setActiveSection('library');
        return;
      }
      // At root library screen on Android: stay in the app (exit only via Home button)
    };

    window.addEventListener('keydown', handleRemoteKeyDown);
    window.addEventListener('jellyflow-android-back', handleAndroidBack);
    return () => {
      window.removeEventListener('keydown', handleRemoteKeyDown);
      window.removeEventListener('jellyflow-android-back', handleAndroidBack);
    };
  }, [viewerIndex, session, activeSection, jfBreadcrumbs.length]);

  // Load Jellyfin libraries when connected
  useEffect(() => {
    if (!session) {
      setJfLibraries([]);
      setJfBreadcrumbs([]);
      setJfItems([]);
      setJfFolders([]);
      return;
    }

    let cancelled = false;
    setLoadingJf(true);
    setJfError(null);

    fetchJellyfinLibraries(session)
      .then((libs) => {
        if (cancelled) return;
        setJfLibraries(libs);
        // Prefer a photo/homevideos library first if present
        const photoLib =
          libs.find(
            (l) =>
              l.collectionType === 'homevideos' ||
              l.collectionType === 'photos' ||
              /foto|photo|video|ricordi/i.test(l.name)
          ) || libs[0];
        if (photoLib) {
          setJfBreadcrumbs([{ id: photoLib.id, name: photoLib.name }]);
        } else {
          setJfBreadcrumbs([{ id: 'all', name: 'Tutti i contenuti' }]);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setJfError(
          err instanceof Error ? err.message : 'Errore nel caricamento delle librerie Jellyfin.'
        );
      })
      .finally(() => {
        if (!cancelled) setLoadingJf(false);
      });

    return () => {
      cancelled = true;
    };
  }, [session]);

  const currentJfParent = jfBreadcrumbs[jfBreadcrumbs.length - 1];

  const loadJellyfinCurrentFolder = useCallback(async () => {
    if (!session) return;
    const reqId = ++jfLoadSeqRef.current;
    const isStale = () => jfLoadSeqRef.current !== reqId;
    setLoadingJf(true);
    setLoadingMoreJf(false);
    setJfError(null);
    let receivedFirstPage = false;

    try {
      const favoritesOnly = activeSection === 'favorites';
      const parentId = favoritesOnly ? undefined : currentJfParent?.id;
      await fetchAllJellyfinMediaItems(session, {
        parentId,
        albumName: currentJfParent?.name || session.serverName,
        recursive: favoritesOnly ? true : recursiveMode,
        sortMode,
        favoritesOnly,
        shouldCancel: isStale,
        onProgress: (progress) => {
          if (isStale()) return;
          setJfItems(progress.items);
          setJfFolders(favoritesOnly ? [] : progress.folders);
          if (!receivedFirstPage) {
            receivedFirstPage = true;
            setLoadingJf(false);
          }
          setLoadingMoreJf(!progress.isComplete);
        },
      });
    } catch (err) {
      if (isStale()) return;
      if (!receivedFirstPage) {
        setJfError(
          err instanceof Error ? err.message : 'Impossibile caricare gli elementi dal server.'
        );
      }
    } finally {
      if (!isStale()) {
        setLoadingJf(false);
        setLoadingMoreJf(false);
      }
    }
  }, [session, activeSection, currentJfParent, recursiveMode, sortMode]);

  useEffect(() => {
    if (!session) {
      jfLoadSeqRef.current += 1;
      setLoadingMoreJf(false);
      return;
    }
    if (activeSection === 'library' || activeSection === 'favorites') {
      void loadJellyfinCurrentFolder();
    }
    return () => {
      jfLoadSeqRef.current += 1;
    };
  }, [session, activeSection, loadJellyfinCurrentFolder]);

  // Combined base media list depending on active mode (Jellyfin vs Demo + Local)
  const rawItems: MediaItem[] = useMemo(() => {
    if (session) return jfItems;

    let base: MediaItem[];
    if (selectedDemoAlbumId === 'local-uploads') {
      base = localItems;
    } else if (selectedDemoAlbumId === 'demo-all') {
      base = [...localItems, ...demoItems];
    } else {
      base = demoItems.filter((item) => item.albumId === selectedDemoAlbumId);
    }

    if (activeSection === 'favorites') {
      base = [...localItems, ...demoItems].filter((i) => i.isFavorite);
    }

    return base;
  }, [session, jfItems, localItems, demoItems, selectedDemoAlbumId, activeSection]);

  // Filtered & sorted list displayed in grid and fed to the UnifiedMediaViewer
  const displayedItems = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    const filtered = rawItems.filter((item) => {
      if (filterKind !== 'all' && item.kind !== filterKind) return false;
      if (query) {
        const hay = `${item.title} ${item.location || ''} ${item.albumName} ${
          item.description || ''
        }`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });

    if (session) {
      // Jellyfin already sorted items server-side
      return filtered;
    }

    return [...filtered].sort((a, b) => {
      if (sortMode === 'name-asc') return a.title.localeCompare(b.title, 'it');
      const da = new Date(a.dateTaken).getTime();
      const db = new Date(b.dateTaken).getTime();
      return sortMode === 'date-desc' ? db - da : da - db;
    });
  }, [rawItems, filterKind, searchQuery, sortMode, session]);

  const counts = useMemo(() => {
    let photos = 0;
    let videos = 0;
    for (const item of rawItems) {
      if (item.kind === 'video') videos += 1;
      else photos += 1;
    }
    return { all: rawItems.length, photos, videos };
  }, [rawItems]);

  const albumsList: MediaAlbum[] = useMemo(() => {
    if (session) return jfLibraries;
    const list = [...DEMO_ALBUMS];
    if (localItems.length > 0) {
      list.unshift({
        id: 'local-uploads',
        name: 'File locali caricati',
        itemCount: localItems.length,
        coverUrl: localItems[0]?.thumbnailUrl,
        origin: 'local',
      });
    }
    return list;
  }, [session, jfLibraries, localItems]);

  const handleToggleFavorite = useCallback(
    async (item: MediaItem) => {
      const nextFav = !item.isFavorite;
      if (item.origin === 'jellyfin' && session) {
        // Optimistic update
        setJfItems((prev) =>
          prev.map((x) => (x.id === item.id ? { ...x, isFavorite: nextFav } : x))
        );
        try {
          await toggleJellyfinFavorite(session, item.id, nextFav);
        } catch {
          // Revert on failure
          setJfItems((prev) =>
            prev.map((x) => (x.id === item.id ? { ...x, isFavorite: !nextFav } : x))
          );
          showToast('Impossibile aggiornare il preferito su Jellyfin.');
        }
        return;
      }

      if (item.origin === 'local') {
        setLocalItems((prev) =>
          prev.map((x) => (x.id === item.id ? { ...x, isFavorite: nextFav } : x))
        );
      } else {
        setDemoItems((prev) =>
          prev.map((x) => (x.id === item.id ? { ...x, isFavorite: nextFav } : x))
        );
      }
    },
    [session, showToast]
  );

  const handleLocalFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const imported = await importLocalMediaFiles(files);
    e.target.value = '';
    if (imported.length === 0) {
      showToast('Seleziona almeno una foto o un video valido.');
      return;
    }
    setLocalItems((prev) => [...imported, ...prev]);
    if (session) {
      // Keep user informed if connected to Jellyfin
      showToast(`Caricati ${imported.length} file locali (visibili nella libreria demo/locale).`);
    } else {
      setSelectedDemoAlbumId('demo-all');
      setActiveSection('library');
      showToast(`Aggiunti ${imported.length} elementi locali pronti per la riproduzione continua.`);
    }
  };

  const handleStartSequence = () => {
    if (displayedItems.length === 0) {
      setActiveSection('library');
      return;
    }
    setAutoAdvance(true);
    setViewerIndex(0);
  };

  const activeAlbumTitle = session
    ? activeSection === 'favorites'
      ? 'Preferiti'
      : currentJfParent?.name || session.serverName
    : activeSection === 'favorites'
    ? 'Preferiti'
    : albumsList.find((a) => a.id === selectedDemoAlbumId)?.name || 'Tutta la raccolta';

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-clip bg-[#09090B] text-[#F4F4F5]">
      <TopBar
        activeSection={activeSection}
        onSelectSection={(sec) => {
          setActiveSection(sec);
          setViewerIndex(null);
        }}
        onStartSequence={handleStartSequence}
        canStartSequence={displayedItems.length > 0 && activeSection !== 'server'}
      />

      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="image/*,video/*"
        onChange={handleLocalFileUpload}
        className="hidden"
      />

      <main className="mx-auto w-full max-w-[1440px] px-3 pb-16 pt-5 sm:px-6 sm:pt-6 lg:px-8">
        {activeSection === 'server' ? (
          <ServerConnectPanel
            session={session}
            initialServerUrl={savedServerUrl}
            initialUsername={savedUsername}
            initialMode={savedMode}
            savedCredentials={savedCredentials}
            onConnected={(nextSession, creds) => {
              manualSessionActionRef.current = true;
              setSession(nextSession);
              setSavedCredentials(creds);
              setSavedServerUrl(creds.serverUrl);
              setSavedUsername(creds.username);
              setSavedMode(creds.mode);
              void saveServerCredentials(creds);
              setActiveSection('library');
              showToast(`Connesso a ${nextSession.serverName}`);
            }}
            onDisconnect={() => {
              manualSessionActionRef.current = true;
              jellyfinCache.clear();
              setSession(null);
              showToast('Disconnesso dal server Jellyfin.');
            }}
            onClearSavedCredentials={() => {
              manualSessionActionRef.current = true;
              setSavedCredentials(null);
              setSavedServerUrl('');
              setSavedUsername('');
              void clearServerCredentials();
              showToast('Credenziali salvate rimosse dal dispositivo.');
            }}
            onUseDemo={() => setActiveSection('library')}
          />
        ) : activeSection === 'albums' ? (
          /* Albums & Jellyfin Libraries Overview */
          <section className="space-y-6">
            <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/[0.08] pb-5">
              <div>
                <h1 className="font-display text-2xl font-semibold tracking-tight text-white sm:text-3xl">
                  {session ? `Librerie di ${session.serverName}` : 'Album e raccolte'}
                </h1>
                <p className="mt-1.5 text-sm text-zinc-400">
                  Apri una raccolta per sfogliare foto e video insieme in un unico flusso continuo.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                {!session && (
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-2 rounded-lg border border-white/12 bg-[#111114] px-3.5 py-2 text-xs font-medium text-zinc-200 transition-colors hover:border-white/25 hover:text-white whitespace-nowrap shrink-0"
                  >
                    <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Importa foto e video locali</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setActiveSection('server')}
                  className="inline-flex items-center gap-2 rounded-lg border border-white/12 bg-[#111114] px-3.5 py-2 text-xs font-medium text-zinc-200 transition-colors hover:border-white/25 hover:text-white whitespace-nowrap shrink-0"
                >
                  <Server className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{session ? 'Cambia server' : 'Connetti Jellyfin'}</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {albumsList.map((album) => (
                <button
                  key={album.id}
                  type="button"
                  onClick={() => {
                    if (session) {
                      setJfBreadcrumbs([{ id: album.id, name: album.name }]);
                    } else {
                      setSelectedDemoAlbumId(album.id);
                    }
                    setActiveSection('library');
                  }}
                  className="group overflow-hidden rounded-xl border border-white/[0.08] bg-[#111114] text-left transition-colors hover:border-white/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FACC15]"
                >
                  <div className="relative aspect-[16/10] w-full overflow-hidden bg-[#18181B]">
                    {album.coverUrl ? (
                      <img
                        src={album.coverUrl}
                        alt={album.name}
                        loading="lazy"
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-zinc-500">
                        <FolderOpen className="h-8 w-8" aria-hidden="true" />
                      </div>
                    )}
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent"
                    />
                    <div className="absolute inset-x-0 bottom-0 p-4">
                      <h2 className="font-display text-lg font-semibold text-white">
                        {album.name}
                      </h2>
                      <p className="mt-0.5 text-xs text-zinc-300/85">
                        {typeof album.itemCount === 'number'
                          ? `${album.itemCount} elementi`
                          : 'Libreria mista foto e video'}
                        {album.origin === 'demo' ? ' · Demo interattiva' : ''}
                      </p>
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </section>
        ) : (
          /* Library & Favorites Main Workspace */
          <section className="space-y-6">
            {/* Compact Editorial Heading & Source Controls */}
            <div className="flex flex-col gap-4 border-b border-white/[0.08] pb-5 lg:flex-row lg:items-end lg:justify-between">
              <div className="min-w-0">
                {/* Jellyfin Breadcrumb trail when navigating nested folders */}
                {session && activeSection === 'library' && jfBreadcrumbs.length > 1 && (
                  <nav aria-label="Percorso cartelle" className="mb-2 flex flex-wrap items-center gap-1.5 text-xs text-zinc-400">
                    {jfBreadcrumbs.map((crumb, idx) => (
                      <span key={crumb.id} className="inline-flex items-center gap-1.5">
                        {idx > 0 && <ChevronRight className="h-3.5 w-3.5 text-zinc-600" aria-hidden="true" />}
                        <button
                          type="button"
                          onClick={() => setJfBreadcrumbs((prev) => prev.slice(0, idx + 1))}
                          className="hover:text-white transition-colors"
                        >
                          {crumb.name}
                        </button>
                      </span>
                    ))}
                  </nav>
                )}

                <h1
                  className="font-display text-2xl font-semibold tracking-tight text-white sm:text-3xl"
                  style={{ textWrap: 'balance' }}
                >
                  {activeAlbumTitle}
                </h1>

                <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                  <span>
                    {session
                      ? `Server Jellyfin: ${session.serverName}`
                      : 'Raccolta dimostrativa mista'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums text-zinc-300">
                    {counts.photos} foto · {counts.videos} video
                  </span>
                  {loadingMoreJf && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1.5 text-zinc-300">
                        <Loader2 className="h-3 w-3 animate-spin text-[#60A5FA]" aria-hidden="true" />
                        <span>Caricamento completo della cartella...</span>
                      </span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <span>Clicca su qualsiasi elemento per lo scorrimento continuo con riproduzione video automatica</span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                {!session && (
                  <>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-2 rounded-lg border border-white/12 bg-[#111114] px-3.5 py-2 text-xs font-medium text-zinc-200 transition-colors hover:border-white/25 hover:text-white whitespace-nowrap shrink-0"
                    >
                      <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Prova con i tuoi file</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveSection('server')}
                      className="inline-flex items-center gap-2 rounded-lg border border-white/12 bg-[#111114] px-3.5 py-2 text-xs font-medium text-zinc-200 transition-colors hover:border-white/25 hover:text-white whitespace-nowrap shrink-0"
                    >
                      <Server className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Connetti Jellyfin</span>
                    </button>
                  </>
                )}

                {session && (
                  <button
                    type="button"
                    onClick={() => {
                      jellyfinCache.clear();
                      void loadJellyfinCurrentFolder();
                    }}
                    disabled={loadingJf}
                    className="inline-flex items-center gap-2 rounded-lg border border-white/12 bg-[#111114] px-3.5 py-2 text-xs font-medium text-zinc-200 transition-colors hover:border-white/25 hover:text-white disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${loadingJf ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    <span>Aggiorna</span>
                  </button>
                )}
              </div>
            </div>

            {/* Workspace Toolbar: Filters, Folder Flatten Toggle, Search, Sort, Density */}
            <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
              <div className="flex flex-wrap items-center gap-2.5">
                {/* Interactive Segmented Filter Tabs */}
                <div
                  role="tablist"
                  aria-label="Filtra per tipo media"
                  className="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] bg-[#111114] p-1"
                >
                  {(
                    [
                      { id: 'all', label: 'Tutti', count: counts.all },
                      { id: 'photo', label: 'Foto', count: counts.photos },
                      { id: 'video', label: 'Video', count: counts.videos },
                    ] as const
                  ).map((tab) => {
                    const active = filterKind === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setFilterKind(tab.id)}
                        className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                          active
                            ? 'bg-[#222228] text-white'
                            : 'text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        <span>{tab.label}</span>
                        <span className="font-mono text-[11px] tabular-nums text-zinc-500">
                          {tab.count}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Recursive vs Folder view toggle when browsing real Jellyfin */}
                {session && activeSection === 'library' && (
                  <button
                    type="button"
                    onClick={() => setRecursiveMode((prev) => !prev)}
                    className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      recursiveMode
                        ? 'border-white/[0.08] bg-[#111114] text-zinc-300 hover:text-white'
                        : 'border-[#2563EB]/60 bg-[#2563EB]/15 text-zinc-100'
                    }`}
                  >
                    {recursiveMode ? (
                      <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>{recursiveMode ? 'Flusso unico ricorsivo' : 'Vista per cartelle'}</span>
                  </button>
                )}

                {session && jfBreadcrumbs.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setJfBreadcrumbs((prev) => prev.slice(0, -1))}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#111114] px-3 py-2 text-xs font-medium text-zinc-300 hover:text-white whitespace-nowrap shrink-0"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Indietro</span>
                  </button>
                )}
              </div>

              <div className="flex flex-nowrap items-center gap-2 sm:flex-wrap sm:gap-2.5">
                {/* Search (OK to enter typing mode on TV; instant on click/tap) */}
                <div className="relative min-w-0 flex-1 sm:w-56 sm:flex-none">
                  <Search
                    className={`pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 transition-colors ${
                      isSearchEditing ? 'text-[#FACC15]' : 'text-zinc-500'
                    }`}
                    aria-hidden="true"
                  />
                  <input
                    ref={searchInputRef}
                    type="search"
                    value={searchQuery}
                    readOnly={!isSearchEditing}
                    inputMode={isSearchEditing ? 'search' : 'none'}
                    onPointerDown={() => setIsSearchEditing(true)}
                    onBlur={() => setIsSearchEditing(false)}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Cerca titolo o luogo..."
                    aria-label="Cerca nella libreria (premi OK per scrivere)"
                    className={`w-full rounded-lg border bg-[#111114] py-2 pl-8 pr-3 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FACC15] transition-all ${
                      isSearchEditing
                        ? 'border-[#FACC15] ring-2 ring-[#FACC15]/50'
                        : 'border-white/[0.08] focus:border-[#FACC15]'
                    }`}
                  />
                </div>

                {/* TV-Friendly Sort Dropdown (arrows glide over; OK or click opens options) */}
                <div className="relative shrink-0">
                  <button
                    ref={sortBtnRef}
                    type="button"
                    onClick={() => setSortMenuOpen((open) => !open)}
                    aria-haspopup="listbox"
                    aria-expanded={sortMenuOpen}
                    aria-label="Ordina contenuti (premi OK per aprire)"
                    className={`inline-flex items-center gap-2 rounded-lg border bg-[#111114] px-3 py-2 text-xs font-medium text-zinc-200 transition-colors hover:border-white/20 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FACC15] whitespace-nowrap ${
                      sortMenuOpen
                        ? 'border-[#FACC15] ring-2 ring-[#FACC15]/50 text-white'
                        : 'border-white/[0.08] focus:border-[#FACC15]'
                    }`}
                  >
                    <span>
                      {SORT_OPTIONS.find((opt) => opt.value === sortMode)?.label ?? 'Più recenti'}
                    </span>
                    <ChevronDown
                      className={`h-3.5 w-3.5 text-zinc-400 transition-transform duration-150 ${
                        sortMenuOpen ? 'rotate-180 text-white' : ''
                      }`}
                      aria-hidden="true"
                    />
                  </button>

                  {sortMenuOpen && (
                    <div
                      ref={sortMenuRef}
                      role="listbox"
                      aria-label="Scegli ordinamento"
                      className="absolute right-0 top-full z-30 mt-1.5 min-w-[164px] max-w-[calc(100vw-24px)] max-h-[calc(100dvh-120px)] overflow-y-auto rounded-xl border border-white/12 bg-[#141418] p-1 shadow-2xl"
                    >
                      {SORT_OPTIONS.map((opt) => {
                        const active = sortMode === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            role="option"
                            aria-checked={active}
                            aria-selected={active}
                            onClick={() => {
                              setSortMode(opt.value);
                              setSortMenuOpen(false);
                              sortBtnRef.current?.focus({ preventScroll: true });
                            }}
                            className={`flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-xs font-medium transition-colors ${
                              active
                                ? 'bg-[#2563EB]/20 text-white'
                                : 'text-zinc-300 hover:bg-white/[0.06] hover:text-white'
                            }`}
                          >
                            <span>{opt.label}</span>
                            {active && (
                              <Check className="h-3.5 w-3.5 text-[#60A5FA]" aria-hidden="true" />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Grid Density Control */}
                <div
                  role="group"
                  aria-label="Densità griglia"
                  className="hidden items-center gap-0.5 rounded-lg border border-white/[0.08] bg-[#111114] p-1 sm:inline-flex"
                >
                  {(
                    [
                      { id: 'compact', icon: Grid3x3, label: 'Griglia compatta' },
                      { id: 'standard', icon: LayoutGrid, label: 'Griglia standard' },
                      { id: 'large', icon: Grid2x2, label: 'Griglia ampia' },
                    ] as const
                  ).map(({ id, icon: Icon, label }) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setDensity(id)}
                      aria-label={label}
                      title={label}
                      className={`flex h-7 w-7 items-center justify-center rounded-md transition-colors ${
                        density === id
                          ? 'bg-[#222228] text-white'
                          : 'text-zinc-500 hover:text-zinc-200'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Loading / Error / Empty / Gallery States */}
            {loadingJf ? (
              <div className="flex flex-col items-center justify-center py-24 text-zinc-400">
                <Loader2 className="h-7 w-7 animate-spin text-[#2563EB]" aria-hidden="true" />
                <p className="mt-3 text-sm">Caricamento contenuti da Jellyfin...</p>
              </div>
            ) : jfError ? (
              <div className="rounded-xl border border-rose-500/30 bg-rose-950/20 p-6 text-center">
                <p className="text-sm text-rose-200">{jfError}</p>
                <div className="mt-4 flex justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => void loadJellyfinCurrentFolder()}
                    className="rounded-lg bg-[#2563EB] px-4 py-2 text-xs font-medium text-white hover:bg-[#1D4ED8]"
                  >
                    Riprova
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveSection('server')}
                    className="rounded-lg border border-white/15 px-4 py-2 text-xs font-medium text-zinc-200 hover:text-white"
                  >
                    Impostazioni server
                  </button>
                </div>
              </div>
            ) : displayedItems.length === 0 && jfFolders.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-2xl border border-white/[0.08] bg-[#111114] px-6 py-20 text-center">
                {activeSection === 'favorites' ? (
                  <Heart className="h-8 w-8 text-zinc-500" aria-hidden="true" />
                ) : (
                  <Play className="h-8 w-8 text-zinc-500" aria-hidden="true" />
                )}
                <h2 className="mt-4 font-display text-lg font-medium text-white">
                  {activeSection === 'favorites'
                    ? 'Nessun elemento nei preferiti'
                    : 'Nessuna foto o video trovato'}
                </h2>
                <p className="mt-1.5 max-w-md text-xs leading-relaxed text-zinc-400">
                  {searchQuery || filterKind !== 'all'
                    ? 'Prova a rimuovere i filtri o cambiare il testo di ricerca.'
                    : activeSection === 'favorites'
                    ? 'Tocca il cuore su qualsiasi foto o video per salvarlo qui.'
                    : 'Seleziona un’altra cartella o carica foto e video locali per iniziare.'}
                </p>
                {(searchQuery || filterKind !== 'all') && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setFilterKind('all');
                    }}
                    className="mt-5 rounded-lg bg-[#2563EB] px-4 py-2 text-xs font-medium text-white hover:bg-[#1D4ED8]"
                  >
                    Ripristina filtri
                  </button>
                )}
              </div>
            ) : (
              <GalleryGrid
                items={displayedItems}
                folders={session && !recursiveMode ? jfFolders : []}
                density={density}
                resetKey={`${session?.serverUrl || 'demo'}|${currentJfParent?.id || selectedDemoAlbumId}|${recursiveMode ? '1' : '0'}|${sortMode}|${filterKind}|${searchQuery}`}
                onOpenItem={(idx) => setViewerIndex(idx)}
                onOpenFolder={(folder) => {
                  setJfBreadcrumbs((prev) => [...prev, { id: folder.id, name: folder.name }]);
                }}
                onToggleFavorite={(item) => void handleToggleFavorite(item)}
              />
            )}
          </section>
        )}
      </main>

      {/* Unified Mixed Photo + Video Seamless Lightbox */}
      {viewerIndex !== null && displayedItems[viewerIndex] && (
        <UnifiedMediaViewer
          items={displayedItems}
          currentIndex={viewerIndex}
          session={session}
          autoAdvance={autoAdvance}
          photoDurationSec={photoDurationSec}
          preferredStreamMode={preferredStreamMode}
          showFilmstrip={showFilmstrip}
          playbackOrderMode={playbackOrderMode}
          rememberVideoPosition={rememberVideoPosition}
          onChangeIndex={(nextIdx) => setViewerIndex(nextIdx)}
          onClose={() => setViewerIndex(null)}
          onToggleAutoAdvance={() => setAutoAdvance((prev) => !prev)}
          onChangePhotoDuration={(sec) => setPhotoDurationSec(sec)}
          onChangePreferredStreamMode={(mode) => setPreferredStreamMode(mode)}
          onToggleFilmstrip={() => setShowFilmstrip((prev) => !prev)}
          onChangePlaybackOrderMode={(mode) => setPlaybackOrderMode(mode)}
          onToggleRememberVideoPosition={() =>
            setRememberVideoPosition((prev) => !prev)
          }
          onToggleFavorite={(item) => void handleToggleFavorite(item)}
        />
      )}

      {/* Quiet Toast Feedback */}
      {toastMsg && (
        <div
          role="status"
          className="fixed inset-x-4 bottom-5 z-40 rounded-lg border border-white/15 bg-[#18181B] px-4 py-2.5 text-xs font-medium text-zinc-100 shadow-xl sm:inset-x-auto sm:right-5 sm:max-w-md"
        >
          {toastMsg}
        </div>
      )}
    </div>
  );
}
