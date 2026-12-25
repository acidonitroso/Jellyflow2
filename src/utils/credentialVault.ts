import type { ConnectionMode } from '../types/media';

export interface SavedServerCredentials {
  serverUrl: string;
  username: string;
  password: string;
  apiKey: string;
  authTab: 'password' | 'apikey';
  mode: ConnectionMode;
}

interface ElectronDesktopBridge {
  isElectron?: boolean;
  platform?: string;
  credentials?: {
    load: () => Promise<Partial<SavedServerCredentials> | null>;
    save: (creds: SavedServerCredentials) => Promise<boolean>;
    clear: () => Promise<boolean>;
  };
}

interface AndroidVaultBridge {
  load?: () => string;
  save?: (jsonPayload: string) => void;
  clear?: () => void;
}

interface VaultWindow extends Window {
  jellyflowDesktop?: ElectronDesktopBridge;
  JellyflowAndroidVault?: AndroidVaultBridge;
}

const IDB_NAME = 'jellyflow_secure_vault_v1';
const IDB_STORE = 'vault';
const IDB_KEY_RECORD = 'aes_gcm_key';
const IDB_DATA_RECORD = 'server_credentials';

function sanitizeCredentials(raw: unknown): SavedServerCredentials | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const serverUrl = typeof obj.serverUrl === 'string' ? obj.serverUrl.trim().slice(0, 512) : '';
  const username = typeof obj.username === 'string' ? obj.username.slice(0, 256) : '';
  const password = typeof obj.password === 'string' ? obj.password.slice(0, 512) : '';
  const apiKey = typeof obj.apiKey === 'string' ? obj.apiKey.slice(0, 512) : '';
  const authTab: 'password' | 'apikey' = obj.authTab === 'apikey' ? 'apikey' : 'password';
  const mode: ConnectionMode = obj.mode === 'proxy' ? 'proxy' : 'direct';
  if (!serverUrl && !username && !password && !apiKey) return null;
  return { serverUrl, username, password, apiKey, authTab, mode };
}

function openVaultDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB non disponibile'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Errore apertura vault'));
  });
}

async function idbGet<T>(db: IDBDatabase, key: string): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readonly');
    const req = tx.objectStore(IDB_STORE).get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error);
  });
}

async function idbSet(db: IDBDatabase, key: string, value: unknown): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function idbDelete(db: IDBDatabase, key: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function getOrCreateWebCryptoKey(db: IDBDatabase): Promise<CryptoKey | null> {
  if (typeof crypto === 'undefined' || !crypto.subtle) return null;
  const existing = await idbGet<CryptoKey>(db, IDB_KEY_RECORD);
  if (existing) return existing;
  // Non-extractable AES-256-GCM key bound to this app origin's IndexedDB
  const key = await crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
  await idbSet(db, IDB_KEY_RECORD, key);
  return key;
}

/**
 * Saves server credentials securely on the current platform:
 * - Windows/macOS/Linux Electron: OS keychain encryption via Electron safeStorage
 * - Android TV / Smartphone APK: Hardware-backed AndroidKeyStore AES-GCM + private SharedPreferences
 * - Web / LG webOS: Web Crypto AES-256-GCM (non-extractable key) in IndexedDB
 */
export async function saveServerCredentials(creds: SavedServerCredentials): Promise<void> {
  const clean = sanitizeCredentials(creds);
  if (!clean) return;
  const w = typeof window !== 'undefined' ? (window as VaultWindow) : undefined;

  // 1. Electron Desktop native OS keychain vault
  if (w?.jellyflowDesktop?.credentials?.save) {
    try {
      const ok = await w.jellyflowDesktop.credentials.save(clean);
      if (ok) return;
    } catch {
      // Fall through to browser vault
    }
  }

  // 2. Android Capacitor native AndroidKeyStore vault
  if (w?.JellyflowAndroidVault?.save) {
    try {
      w.JellyflowAndroidVault.save(JSON.stringify(clean));
      return;
    } catch {
      // Fall through to IndexedDB vault
    }
  }

  // 3. Web & LG webOS: AES-GCM encrypted IndexedDB vault (never stored in localStorage)
  try {
    const db = await openVaultDb();
    try {
      const key = await getOrCreateWebCryptoKey(db);
      if (key && typeof crypto !== 'undefined' && crypto.subtle) {
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const encoded = new TextEncoder().encode(JSON.stringify(clean));
        const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded);
        await idbSet(db, IDB_DATA_RECORD, {
          encrypted: true,
          iv: Array.from(iv),
          data: Array.from(new Uint8Array(cipher)),
        });
      } else {
        // Fallback for non-HTTPS Smart TV webOS file/local contexts where crypto.subtle is unavailable
        await idbSet(db, IDB_DATA_RECORD, {
          encrypted: false,
          payload: clean,
        });
      }
    } finally {
      db.close();
    }
  } catch {
    // Ignore storage unavailability
  }
}

export async function loadServerCredentials(): Promise<SavedServerCredentials | null> {
  const w = typeof window !== 'undefined' ? (window as VaultWindow) : undefined;

  // 1. Electron Desktop native OS keychain vault
  if (w?.jellyflowDesktop?.credentials?.load) {
    try {
      const data = await w.jellyflowDesktop.credentials.load();
      const clean = sanitizeCredentials(data);
      if (clean) return clean;
    } catch {
      // Fall through
    }
  }

  // 2. Android Capacitor native AndroidKeyStore vault
  if (w?.JellyflowAndroidVault?.load) {
    try {
      const rawJson = w.JellyflowAndroidVault.load();
      if (rawJson) {
        const parsed = JSON.parse(rawJson) as unknown;
        const clean = sanitizeCredentials(parsed);
        if (clean) return clean;
      }
    } catch {
      // Fall through
    }
  }

  // 3. Web & LG webOS IndexedDB vault
  try {
    const db = await openVaultDb();
    try {
      const record = await idbGet<{
        encrypted?: boolean;
        iv?: number[];
        data?: number[];
        payload?: unknown;
      }>(db, IDB_DATA_RECORD);
      if (!record) return null;

      if (record.encrypted && Array.isArray(record.iv) && Array.isArray(record.data)) {
        const key = await idbGet<CryptoKey>(db, IDB_KEY_RECORD);
        if (!key || typeof crypto === 'undefined' || !crypto.subtle) return null;
        const plainBuf = await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: new Uint8Array(record.iv) },
          key,
          new Uint8Array(record.data)
        );
        const json = new TextDecoder().decode(plainBuf);
        return sanitizeCredentials(JSON.parse(json));
      }

      if (record.payload) {
        return sanitizeCredentials(record.payload);
      }
      return null;
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}

export async function clearServerCredentials(): Promise<void> {
  const w = typeof window !== 'undefined' ? (window as VaultWindow) : undefined;

  if (w?.jellyflowDesktop?.credentials?.clear) {
    try {
      await w.jellyflowDesktop.credentials.clear();
    } catch {
      // ignore
    }
  }

  if (w?.JellyflowAndroidVault?.clear) {
    try {
      w.JellyflowAndroidVault.clear();
    } catch {
      // ignore
    }
  }

  try {
    const db = await openVaultDb();
    try {
      await idbDelete(db, IDB_DATA_RECORD);
    } finally {
      db.close();
    }
  } catch {
    // ignore
  }
}
