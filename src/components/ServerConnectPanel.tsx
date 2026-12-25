import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Globe,
  KeyRound,
  Loader2,
  LogOut,
  Server,
  ShieldCheck,
  Trash2,
  User,
} from 'lucide-react';
import {
  authenticateWithApiKey,
  authenticateWithPassword,
  isMixedContentUrl,
  isPrivateOrLocalServerUrl,
  normalizeServerUrl,
  pingJellyfinServer,
} from '../services/jellyfinApi';
import type { ConnectionMode, JellyfinSession } from '../types/media';
import type { SavedServerCredentials } from '../utils/credentialVault';
import { isStandaloneDirectTVApp, isTVPlatform } from '../utils/tvNavigation';
import type { TvPairingPayload } from '../utils/tvPairing';
import { TvQrAccessCard } from './TvQrAccessCard';

interface ServerConnectPanelProps {
  session: JellyfinSession | null;
  initialServerUrl: string;
  initialUsername: string;
  initialMode: ConnectionMode;
  savedCredentials: SavedServerCredentials | null;
  onConnected: (session: JellyfinSession, saved: SavedServerCredentials) => void;
  onDisconnect: () => void;
  onClearSavedCredentials: () => void;
  onUseDemo: () => void;
}

export function ServerConnectPanel({
  session,
  initialServerUrl,
  initialUsername,
  initialMode,
  savedCredentials,
  onConnected,
  onDisconnect,
  onClearSavedCredentials,
  onUseDemo,
}: ServerConnectPanelProps) {
  const isDirectOnlyTv = isStandaloneDirectTVApp();
  const isOnTV = isTVPlatform();
  const userEditedRef = useRef(false);
  const [serverUrl, setServerUrl] = useState(savedCredentials?.serverUrl || initialServerUrl);
  const [connectionMode, setConnectionMode] = useState<ConnectionMode>(
    isDirectOnlyTv ? 'direct' : savedCredentials?.mode || initialMode
  );
  const [authTab, setAuthTab] = useState<'password' | 'apikey'>(
    savedCredentials?.authTab || 'password'
  );
  const [username, setUsername] = useState(savedCredentials?.username || initialUsername);
  const [password, setPassword] = useState(savedCredentials?.password || '');
  const [apiKey, setApiKey] = useState(savedCredentials?.apiKey || '');

  // Hydrate fields when encrypted vault finishes loading asynchronously
  useEffect(() => {
    if (!savedCredentials || userEditedRef.current) return;
    if (savedCredentials.serverUrl) setServerUrl(savedCredentials.serverUrl);
    if (savedCredentials.username) setUsername(savedCredentials.username);
    if (savedCredentials.password) setPassword(savedCredentials.password);
    if (savedCredentials.apiKey) setApiKey(savedCredentials.apiKey);
    if (savedCredentials.authTab) setAuthTab(savedCredentials.authTab);
    if (!isDirectOnlyTv && savedCredentials.mode) setConnectionMode(savedCredentials.mode);
  }, [savedCredentials, isDirectOnlyTv]);

  const [testing, setTesting] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [serverPingInfo, setServerPingInfo] = useState<{
    name: string;
    version: string;
    viaProxy: boolean;
  } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const isLocalMixedWarning =
    serverUrl.trim().length > 4 &&
    isPrivateOrLocalServerUrl(serverUrl) &&
    isMixedContentUrl(serverUrl);

  const handleTestServer = async () => {
    const clean = normalizeServerUrl(serverUrl);
    if (!clean) {
      setErrorMsg('Inserisci l’indirizzo del server Jellyfin (es. https://media.tuodominio.it).');
      return;
    }
    setErrorMsg(null);
    setServerPingInfo(null);
    setTesting(true);
    try {
      const info = await pingJellyfinServer(clean, connectionMode);
      const effectiveMode = info.resolvedMode || connectionMode;
      if (effectiveMode !== connectionMode) {
        setConnectionMode(effectiveMode);
      }
      setServerUrl(clean);
      setServerPingInfo({
        name: info.ServerName,
        version: info.Version,
        viaProxy: effectiveMode === 'proxy',
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Server non raggiungibile.');
    } finally {
      setTesting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = normalizeServerUrl(serverUrl);
    if (!clean) {
      setErrorMsg('Inserisci l’URL del server Jellyfin.');
      return;
    }
    setErrorMsg(null);
    setConnecting(true);
    try {
      const nextSession =
        authTab === 'password'
          ? await authenticateWithPassword(clean, username.trim(), password, connectionMode)
          : await authenticateWithApiKey(clean, apiKey.trim(), username.trim(), connectionMode);

      if (nextSession.connectionMode !== connectionMode) {
        setConnectionMode(nextSession.connectionMode);
      }
      onConnected(nextSession, {
        serverUrl: clean,
        username: authTab === 'password' ? username.trim() || nextSession.username : nextSession.username,
        password: authTab === 'password' ? password : '',
        apiKey: authTab === 'apikey' ? apiKey.trim() : '',
        authTab,
        mode: nextSession.connectionMode,
      });
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Autenticazione non riuscita.'
      );
    } finally {
      setConnecting(false);
    }
  };

  const handlePhoneQrPayload = async (payload: TvPairingPayload) => {
    const clean = normalizeServerUrl(payload.serverUrl);
    if (!clean) {
      throw new Error('Indirizzo server non valido.');
    }
    userEditedRef.current = true;
    setServerUrl(clean);
    setAuthTab(payload.authTab);
    setUsername(payload.username);
    setPassword(payload.password);
    setApiKey(payload.apiKey);
    setErrorMsg(null);
    setConnecting(true);

    try {
      const targetMode: ConnectionMode = isDirectOnlyTv ? 'direct' : connectionMode;
      const nextSession =
        payload.authTab === 'password'
          ? await authenticateWithPassword(
              clean,
              payload.username.trim(),
              payload.password,
              targetMode
            )
          : await authenticateWithApiKey(
              clean,
              payload.apiKey.trim(),
              payload.username.trim(),
              targetMode
            );

      if (nextSession.connectionMode !== connectionMode && !isDirectOnlyTv) {
        setConnectionMode(nextSession.connectionMode);
      }

      onConnected(nextSession, {
        serverUrl: clean,
        username:
          payload.authTab === 'password'
            ? payload.username.trim() || nextSession.username
            : nextSession.username,
        password: payload.authTab === 'password' ? payload.password : '',
        apiKey: payload.authTab === 'apikey' ? payload.apiKey.trim() : '',
        authTab: payload.authTab,
        mode: nextSession.connectionMode,
      });
    } finally {
      setConnecting(false);
    }
  };

  const handleQuickConnectSuccess = (nextSession: JellyfinSession) => {
    userEditedRef.current = true;
    setServerUrl(nextSession.serverUrl);
    setUsername(nextSession.username);
    setErrorMsg(null);
    onConnected(nextSession, {
      serverUrl: nextSession.serverUrl,
      username: nextSession.username,
      password: '',
      apiKey: nextSession.accessToken,
      authTab: 'apikey',
      mode: nextSession.connectionMode,
    });
  };

  return (
    <div className="mx-auto w-full max-w-5xl py-4 sm:py-8">
      <div className="grid grid-cols-1 gap-6 sm:gap-8 lg:grid-cols-12 lg:items-start">
        {/* Left Column: Connection Form */}
        <div className="min-w-0 lg:col-span-7">
          <div className="rounded-2xl border border-white/[0.08] bg-[#111114] p-4 sm:p-8">
            <h1 className="font-display text-2xl font-semibold tracking-tight text-white">
              {session ? 'Connessione Jellyfin attiva' : 'Connetti il tuo server Jellyfin'}
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-zinc-400">
              Collega il tuo server per navigare librerie, cartelle e riprodurre foto e video in sequenza continua senza blocchi sulle copertine.
            </p>

            {session && (
              <div className="mt-6 rounded-xl border border-white/[0.08] bg-[#18181B] p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-sm font-medium text-emerald-400">
                      <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span className="truncate">Connesso a {session.serverName}</span>
                    </div>
                    <p className="mt-1.5 break-all font-mono text-xs text-zinc-400">
                      {session.serverUrl} · Utente: {session.username}
                      {session.serverVersion ? ` · Jellyfin ${session.serverVersion}` : ''}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={onDisconnect}
                    className="inline-flex items-center gap-2 rounded-lg border border-white/15 px-3.5 py-2 text-xs font-medium text-zinc-200 transition-colors hover:border-rose-400/50 hover:text-rose-300"
                  >
                    <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Disconnetti</span>
                  </button>
                </div>
              </div>
            )}

            <form onSubmit={handleSubmit} className="mt-6 space-y-5">
              {/* Server URL + Ping */}
              <div>
                <label
                  htmlFor="jf-server-url"
                  className="block text-xs font-medium text-zinc-300"
                >
                  Indirizzo server Jellyfin
                </label>
                <div className="mt-1.5 flex gap-2">
                  <div className="relative min-w-0 flex-1">
                    <Server
                      className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500"
                      aria-hidden="true"
                    />
                    <input
                      id="jf-server-url"
                      type="text"
                      value={serverUrl}
                      onChange={(e) => {
                        userEditedRef.current = true;
                        setServerUrl(e.target.value);
                      }}
                      placeholder="https://jellyfin.tuodominio.it oppure http://192.168.1.50:8096"
                      className="w-full rounded-lg border border-white/10 bg-[#09090B] py-2.5 pl-9 pr-3 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-[#2563EB] focus:outline-none"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleTestServer}
                    disabled={testing}
                    className="rounded-lg border border-white/10 bg-[#18181B] px-3.5 py-2.5 text-xs font-medium text-zinc-200 transition-colors hover:border-white/25 hover:text-white disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    {testing ? 'Verifica...' : 'Verifica'}
                  </button>
                </div>

                {serverPingInfo && (
                  <p className="mt-2 flex items-center gap-1.5 text-xs text-emerald-400">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>
                      Rilevato: {serverPingInfo.name} (v{serverPingInfo.version})
                      {serverPingInfo.viaProxy ? ' · Proxy attivo automaticamente' : ''}
                    </span>
                  </p>
                )}

                {isLocalMixedWarning && (
                  <div className="mt-2.5 rounded-lg border border-amber-500/30 bg-amber-950/25 px-3 py-2.5 text-xs leading-relaxed text-amber-200/90">
                    Stai aprendo JellyFlow in HTTPS: i browser bloccano per sicurezza le chiamate verso indirizzi HTTP locali (es. <span className="font-mono">192.168.x.x:8096</span>). Usa un indirizzo <strong>HTTPS pubblico</strong> del tuo Jellyfin (es. Cloudflare Tunnel, Tailscale Funnel o reverse proxy HTTPS) oppure esegui l’app in locale sulla tua rete.
                  </div>
                )}
              </div>

              {/* Connection Mode Segmented Control (hidden on standalone TV apps which always use Direct LAN) */}
              {isDirectOnlyTv ? (
                <div className="rounded-lg border border-white/[0.08] bg-[#09090B] px-3.5 py-2.5 text-xs text-zinc-400">
                  Modalità TV attiva: connessione diretta sulla rete locale (es.{' '}
                  <span className="font-mono text-zinc-200">http://192.168.1.50:8096</span>) senza blocchi CORS.
                </div>
              ) : (
                <div>
                  <span className="block text-xs font-medium text-zinc-300">
                    Modalità di connessione
                  </span>
                  <div className="mt-1.5 grid grid-cols-1 gap-1 rounded-lg border border-white/[0.08] bg-[#09090B] p-1 sm:grid-cols-2">
                    <button
                      type="button"
                      onClick={() => setConnectionMode('direct')}
                      className={`flex items-center justify-center gap-2 rounded-md px-3 py-2 text-xs font-medium transition-colors ${
                        connectionMode === 'direct'
                          ? 'bg-[#1F1F24] text-white'
                          : 'text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      <Globe className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Diretta (NAS / LAN / HTTPS)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setConnectionMode('proxy')}
                      className={`flex items-center justify-center gap-2 rounded-md px-3 py-2 text-xs font-medium transition-colors ${
                        connectionMode === 'proxy'
                          ? 'bg-[#1F1F24] text-white'
                          : 'text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Proxy (HTTPS pubblico)</span>
                    </button>
                  </div>
                  <p className="mt-1.5 text-xs text-zinc-500">
                    {connectionMode === 'direct'
                      ? 'Collega il browser direttamente al server Jellyfin: massima velocità e supporto per reti locali o Tailscale.'
                      : 'Instrada le richieste tramite il server locale per aggirare eventuali restrizioni CORS su domini HTTPS pubblici.'}
                  </p>
                </div>
              )}

              {/* Auth Method Tabs */}
              <div>
                <div className="flex items-center gap-1 rounded-lg bg-[#09090B] p-1 border border-white/[0.08]">
                  <button
                    type="button"
                    onClick={() => setAuthTab('password')}
                    className={`flex-1 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                      authTab === 'password'
                        ? 'bg-[#1F1F24] text-white'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    Utente e Password
                  </button>
                  <button
                    type="button"
                    onClick={() => setAuthTab('apikey')}
                    className={`flex-1 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                      authTab === 'apikey'
                        ? 'bg-[#1F1F24] text-white'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    Chiave API Jellyfin
                  </button>
                </div>
              </div>

              {authTab === 'password' ? (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="jf-username"
                      className="block text-xs font-medium text-zinc-300"
                    >
                      Nome utente
                    </label>
                    <div className="relative mt-1.5">
                      <User
                        className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500"
                        aria-hidden="true"
                      />
                      <input
                        id="jf-username"
                        type="text"
                        required
                        value={username}
                        onChange={(e) => {
                          userEditedRef.current = true;
                          setUsername(e.target.value);
                        }}
                        placeholder="es. marco"
                        className="w-full rounded-lg border border-white/10 bg-[#09090B] py-2.5 pl-9 pr-3 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-[#2563EB] focus:outline-none"
                      />
                    </div>
                  </div>
                  <div>
                    <label
                      htmlFor="jf-password"
                      className="block text-xs font-medium text-zinc-300"
                    >
                      Password
                    </label>
                    <div className="relative mt-1.5">
                      <KeyRound
                        className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500"
                        aria-hidden="true"
                      />
                      <input
                        id="jf-password"
                        type="password"
                        value={password}
                        onChange={(e) => {
                          userEditedRef.current = true;
                          setPassword(e.target.value);
                        }}
                        placeholder="Password utente"
                        className="w-full rounded-lg border border-white/10 bg-[#09090B] py-2.5 pl-9 pr-3 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-[#2563EB] focus:outline-none"
                      />
                    </div>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="jf-apikey"
                      className="block text-xs font-medium text-zinc-300"
                    >
                      Chiave API
                    </label>
                    <input
                      id="jf-apikey"
                      type="password"
                      required
                      value={apiKey}
                      onChange={(e) => {
                        userEditedRef.current = true;
                        setApiKey(e.target.value);
                      }}
                      placeholder="Dashboard → Chiavi API"
                      className="mt-1.5 w-full rounded-lg border border-white/10 bg-[#09090B] px-3 py-2.5 font-mono text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-[#2563EB] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="jf-api-user"
                      className="block text-xs font-medium text-zinc-300"
                    >
                      Nome utente (opzionale)
                    </label>
                    <input
                      id="jf-api-user"
                      type="text"
                      value={username}
                      onChange={(e) => {
                        userEditedRef.current = true;
                        setUsername(e.target.value);
                      }}
                      placeholder="Primo utente se vuoto"
                      className="mt-1.5 w-full rounded-lg border border-white/10 bg-[#09090B] px-3 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-[#2563EB] focus:outline-none"
                    />
                  </div>
                </div>
              )}

              {errorMsg && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-lg border border-rose-500/30 bg-rose-950/30 px-3.5 py-3 text-xs text-rose-200"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
                  <span>{errorMsg}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="submit"
                  disabled={connecting}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#2563EB] px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#1D4ED8] disabled:opacity-50"
                >
                  {connecting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                  <span>{connecting ? 'Accesso in corso...' : 'Accedi al server'}</span>
                </button>
                <button
                  type="button"
                  onClick={onUseDemo}
                  className="rounded-lg border border-white/10 px-4 py-2.5 text-sm font-medium text-zinc-300 transition-colors hover:border-white/25 hover:text-white"
                >
                  Esplora la libreria demo
                </button>
                {savedCredentials && (
                  <button
                    type="button"
                    onClick={() => {
                      userEditedRef.current = true;
                      setServerUrl('');
                      setUsername('');
                      setPassword('');
                      setApiKey('');
                      onClearSavedCredentials();
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3.5 py-2.5 text-xs font-medium text-zinc-400 transition-colors hover:border-rose-400/40 hover:text-rose-300"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Dimentica credenziali</span>
                  </button>
                )}
              </div>
            </form>
          </div>
        </div>

        {/* Right Column: TV QR Quick Access + Performance Highlights */}
        <div className="space-y-6 lg:col-span-5">
          {!session && (
            <TvQrAccessCard
              serverUrl={serverUrl}
              connectionMode={connectionMode}
              autoStartPhoneQr={isOnTV}
              onPhonePayloadReceived={handlePhoneQrPayload}
              onQuickConnectSuccess={handleQuickConnectSuccess}
            />
          )}

          <div className="rounded-2xl border border-white/[0.08] bg-[#111114] p-6">
            <h2 className="font-display text-lg font-semibold text-white">
              Cosa migliora rispetto all’app Jellyfin
            </h2>
            <dl className="mt-5 space-y-5 text-sm">
              <div>
                <dt className="font-medium text-zinc-100">
                  Flusso unificato Foto + Video
                </dt>
                <dd className="mt-1 text-xs leading-relaxed text-zinc-400">
                  Scorrendo una cartella mista, i video partono automaticamente invece di restare fermi sulla copertina. Al termine della clip, il player passa in automatico alla foto o al video successivo.
                </dd>
              </div>
              <div className="border-t border-white/[0.06] pt-4">
                <dt className="font-medium text-zinc-100">
                  Rilevamento codec automatico + HLS adattivo
                </dt>
                <dd className="mt-1 text-xs leading-relaxed text-zinc-400">
                  Verifica i codec video e audio (AC3, E-AC3, DTS, TrueHD, HEVC 10-bit, MKV) rispetto al browser: usa Direct Play quando compatibile oppure attiva subito lo streaming adattivo HLS in H.264/AAC con selettore manuale e scelta traccia audio.
                </dd>
              </div>
              <div className="border-t border-white/[0.06] pt-4">
                <dt className="font-medium text-zinc-100">
                  Precaricamento predittivo e miniature WebP
                </dt>
                <dd className="mt-1 text-xs leading-relaxed text-zinc-400">
                  Le griglie richiedono miniature WebP leggere invece dei file RAW originali e il viewer precarica in anticipo i 2 elementi successivi per cambi istantanei.
                </dd>
              </div>
              <div className="border-t border-white/[0.06] pt-4">
                <dt className="font-medium text-zinc-100">
                  Accesso ricordato e protetto sul dispositivo
                </dt>
                <dd className="mt-1 text-xs leading-relaxed text-zinc-400">
                  Indirizzo del server, nome utente e password vengono salvati cifrati sul dispositivo (Portachiavi Windows, Android Keystore o archivio cifrato AES-GCM) per riconnettersi automaticamente ad ogni avvio, eliminabili in qualsiasi momento.
                </dd>
              </div>
            </dl>
          </div>
        </div>
      </div>
    </div>
  );
}
