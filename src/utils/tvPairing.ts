import { normalizeServerUrl } from '../services/jellyfinApi';
import { isStandaloneDirectTVApp } from './tvNavigation';

export interface TvPairingPayload {
  serverUrl: string;
  username: string;
  password: string;
  apiKey: string;
  authTab: 'password' | 'apikey';
}

export interface TvPairingSession {
  pairId: string;
  readToken: string;
  writeToken: string;
  expiresAt: number;
  keyBase64Url: string;
  qrUrl: string;
}

export interface ParsedTvPairLink {
  pairId: string;
  writeToken: string;
  keyBase64Url: string;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(b64url: string): Uint8Array {
  const padded = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const binary = atob(padded + '='.repeat(padLen));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function isWebCryptoPairingSupported(): boolean {
  return typeof crypto !== 'undefined' && Boolean(crypto.subtle) && typeof crypto.getRandomValues === 'function';
}

export function generatePairingKeyBase64Url(): string {
  const raw = new Uint8Array(32);
  crypto.getRandomValues(raw);
  return bytesToBase64Url(raw);
}

async function importAesGcmKey(keyBase64Url: string): Promise<CryptoKey> {
  const raw = base64UrlToBytes(keyBase64Url);
  if (raw.byteLength !== 32) {
    throw new Error('Chiave di abbinamento non valida.');
  }
  const keyBuffer = new ArrayBuffer(32);
  new Uint8Array(keyBuffer).set(raw);
  return crypto.subtle.importKey('raw', keyBuffer, { name: 'AES-GCM' }, false, [
    'encrypt',
    'decrypt',
  ]);
}

export function sanitizeTvPairingPayload(raw: unknown): TvPairingPayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const rawServer = typeof obj.serverUrl === 'string' ? obj.serverUrl.trim().slice(0, 512) : '';
  const serverUrl = normalizeServerUrl(rawServer);
  if (!serverUrl || !/^https?:\/\//i.test(serverUrl)) return null;

  const authTab: 'password' | 'apikey' = obj.authTab === 'apikey' ? 'apikey' : 'password';
  const username = typeof obj.username === 'string' ? obj.username.trim().slice(0, 256) : '';
  const password = typeof obj.password === 'string' ? obj.password.slice(0, 512) : '';
  const apiKey = typeof obj.apiKey === 'string' ? obj.apiKey.trim().slice(0, 512) : '';

  if (authTab === 'password' && !username) return null;
  if (authTab === 'apikey' && !apiKey) return null;

  return {
    serverUrl,
    username,
    password: authTab === 'password' ? password : '',
    apiKey: authTab === 'apikey' ? apiKey : '',
    authTab,
  };
}

export async function encryptPairingPayload(
  payload: TvPairingPayload,
  keyBase64Url: string
): Promise<{ iv: string; ciphertext: string }> {
  const clean = sanitizeTvPairingPayload(payload);
  if (!clean) {
    throw new Error('Compila correttamente indirizzo server e credenziali.');
  }
  const key = await importAesGcmKey(keyBase64Url);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const encoded = new TextEncoder().encode(JSON.stringify(clean));
  const encryptedBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    encoded
  );
  return {
    iv: bytesToBase64Url(iv),
    ciphertext: bytesToBase64Url(new Uint8Array(encryptedBuf)),
  };
}

export async function decryptPairingPayload(
  ivBase64Url: string,
  ciphertextBase64Url: string,
  keyBase64Url: string
): Promise<TvPairingPayload> {
  const key = await importAesGcmKey(keyBase64Url);
  const ivBytes = base64UrlToBytes(ivBase64Url);
  const cipherBytes = base64UrlToBytes(ciphertextBase64Url);
  if (ivBytes.byteLength !== 12 || cipherBytes.byteLength < 16) {
    throw new Error('Pacchetto cifrato non valido.');
  }
  const ivBuf = new ArrayBuffer(ivBytes.byteLength);
  new Uint8Array(ivBuf).set(ivBytes);
  const cipherBuf = new ArrayBuffer(cipherBytes.byteLength);
  new Uint8Array(cipherBuf).set(cipherBytes);

  const plainBuf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: new Uint8Array(ivBuf) },
    key,
    cipherBuf
  );
  const parsed = JSON.parse(new TextDecoder().decode(plainBuf)) as unknown;
  const clean = sanitizeTvPairingPayload(parsed);
  if (!clean) {
    throw new Error('Credenziali ricevute non valide.');
  }
  return clean;
}

/**
 * Builds the smartphone pairing URL with the 256-bit AES-GCM key placed strictly in the URL #fragment
 * so the relay server never receives the decryption key.
 */
export function buildTvPairUrl(
  baseOrigin: string,
  pairId: string,
  writeToken: string,
  keyBase64Url: string
): string {
  const cleanOrigin = baseOrigin.replace(/\/+$/, '');
  return `${cleanOrigin}/?tvPair=${encodeURIComponent(pairId)}&wt=${encodeURIComponent(
    writeToken
  )}#k=${encodeURIComponent(keyBase64Url)}`;
}

export function parseTvPairFromLocation(
  search: string,
  hash: string
): ParsedTvPairLink | null {
  try {
    const params = new URLSearchParams(search);
    const pairId = (params.get('tvPair') || '').trim();
    const writeToken = (params.get('wt') || '').trim();
    const hashRaw = hash.startsWith('#') ? hash.slice(1) : hash;
    const hashParams = new URLSearchParams(hashRaw);
    const keyBase64Url = (hashParams.get('k') || '').trim();

    if (
      !/^[a-f0-9]{24}$/i.test(pairId) ||
      !/^[a-f0-9]{32}$/i.test(writeToken) ||
      !/^[A-Za-z0-9_-]{42,44}$/.test(keyBase64Url)
    ) {
      return null;
    }

    return { pairId, writeToken, keyBase64Url };
  } catch {
    return null;
  }
}

export function buildQuickConnectQrUrl(rawServerUrl: string): string | null {
  const clean = normalizeServerUrl(rawServerUrl);
  if (!clean || !/^https?:\/\//i.test(clean)) return null;
  try {
    const parsed = new URL(clean);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    const basePath = parsed.pathname.replace(/\/+$/, '');
    return `${parsed.origin}${basePath}/web/#/quickconnect`;
  } catch {
    return null;
  }
}

/**
 * Resolves the reachable HTTP(S) origin hosting /api/tv-pair/session for phone QR pairing.
 * Returns null if the TV app is running standalone offline without a configured pairing server URL.
 */
export function resolvePairingServerBaseUrl(): string | null {
  const configured =
    typeof import.meta !== 'undefined' &&
    typeof import.meta.env?.VITE_PAIRING_SERVER_URL === 'string'
      ? import.meta.env.VITE_PAIRING_SERVER_URL.trim().replace(/\/+$/, '')
      : '';
  if (configured && /^https?:\/\//i.test(configured)) {
    return configured;
  }

  if (typeof window === 'undefined') return null;
  if (isStandaloneDirectTVApp()) return null;

  const { protocol, hostname, origin } = window.location;
  if (protocol !== 'http:' && protocol !== 'https:') return null;
  // Loopback 127.0.0.1 (Electron desktop) isn't reachable from a phone on Wi-Fi unless hosted
  if (hostname === '127.0.0.1') return null;
  return origin.replace(/\/+$/, '');
}

export async function createTvPairSession(): Promise<TvPairingSession> {
  if (!isWebCryptoPairingSupported()) {
    throw new Error(
      'Crittografia Web Crypto non disponibile in questo contesto: usa Quick Connect per accedere senza scrivere la password.'
    );
  }
  const baseUrl = resolvePairingServerBaseUrl();
  if (!baseUrl) {
    throw new Error(
      'QR da telefono disponibile aprendo JellyFlow via web o configurando VITE_PAIRING_SERVER_URL. Su app TV autonoma usa Quick Connect.'
    );
  }

  const resp = await fetch(`${baseUrl}/api/tv-pair/session`, {
    method: 'POST',
    headers: { Accept: 'application/json' },
  });
  if (!resp.ok) {
    const body = (await resp.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error || 'Impossibile creare la sessione QR di abbinamento.');
  }

  const data = (await resp.json()) as {
    pairId: string;
    readToken: string;
    writeToken: string;
    expiresAt: number;
  };
  const keyBase64Url = generatePairingKeyBase64Url();
  const qrUrl = buildTvPairUrl(baseUrl, data.pairId, data.writeToken, keyBase64Url);

  return {
    pairId: data.pairId,
    readToken: data.readToken,
    writeToken: data.writeToken,
    expiresAt: data.expiresAt,
    keyBase64Url,
    qrUrl,
  };
}

export async function pollTvPairSession(
  session: TvPairingSession
): Promise<{ status: 'pending' | 'expired' } | { status: 'ready'; payload: TvPairingPayload }> {
  const baseUrl = resolvePairingServerBaseUrl();
  if (!baseUrl) return { status: 'expired' };

  const resp = await fetch(
    `${baseUrl}/api/tv-pair/session/${encodeURIComponent(session.pairId)}`,
    {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${session.readToken}`,
      },
    }
  );

  if (resp.status === 404 || resp.status === 410) {
    return { status: 'expired' };
  }
  if (!resp.ok) {
    throw new Error('Errore temporaneo nel controllo della sessione QR.');
  }

  const data = (await resp.json()) as {
    status: 'pending' | 'ready';
    iv?: string;
    ciphertext?: string;
  };
  if (data.status === 'ready' && data.iv && data.ciphertext) {
    const payload = await decryptPairingPayload(
      data.iv,
      data.ciphertext,
      session.keyBase64Url
    );
    return { status: 'ready', payload };
  }
  return { status: 'pending' };
}

export async function submitTvPairPayload(
  link: ParsedTvPairLink,
  payload: TvPairingPayload
): Promise<void> {
  if (!isWebCryptoPairingSupported()) {
    throw new Error('Il browser del telefono non supporta la cifratura Web Crypto.');
  }
  const encrypted = await encryptPairingPayload(payload, link.keyBase64Url);
  const resp = await fetch(
    `/api/tv-pair/session/${encodeURIComponent(link.pairId)}`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        writeToken: link.writeToken,
        iv: encrypted.iv,
        ciphertext: encrypted.ciphertext,
      }),
    }
  );

  if (!resp.ok) {
    const err = (await resp.json().catch(() => ({}))) as { error?: string };
    throw new Error(
      err.error || 'Codice QR scaduto o già utilizzato. Genera un nuovo QR sulla TV.'
    );
  }
}

export async function cancelTvPairSession(session: TvPairingSession): Promise<void> {
  const baseUrl = resolvePairingServerBaseUrl();
  if (!baseUrl) return;
  try {
    await fetch(
      `${baseUrl}/api/tv-pair/session/${encodeURIComponent(session.pairId)}`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${session.readToken}` },
      }
    );
  } catch {
    // ignore cleanup failures
  }
}
