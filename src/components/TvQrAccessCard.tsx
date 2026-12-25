import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Loader2,
  QrCode,
  RefreshCw,
  Smartphone,
  Zap,
} from 'lucide-react';
import {
  authenticateWithQuickConnect,
  initiateJellyfinQuickConnect,
  pollJellyfinQuickConnect,
  type QuickConnectInitResult,
} from '../services/jellyfinApi';
import type { ConnectionMode, JellyfinSession } from '../types/media';
import {
  buildQuickConnectQrUrl,
  cancelTvPairSession,
  createTvPairSession,
  isWebCryptoPairingSupported,
  pollTvPairSession,
  resolvePairingServerBaseUrl,
  type TvPairingPayload,
  type TvPairingSession,
} from '../utils/tvPairing';
import { QrCodeSvg } from './QrCodeSvg';

interface TvQrAccessCardProps {
  serverUrl: string;
  connectionMode: ConnectionMode;
  autoStartPhoneQr?: boolean;
  onPhonePayloadReceived: (payload: TvPairingPayload) => Promise<void>;
  onQuickConnectSuccess: (session: JellyfinSession) => void;
}

type QrMode = 'phone-qr' | 'quick-connect';

function formatCountdown(remainingMs: number): string {
  const totalSec = Math.max(0, Math.ceil(remainingMs / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function TvQrAccessCard({
  serverUrl,
  connectionMode,
  autoStartPhoneQr = false,
  onPhonePayloadReceived,
  onQuickConnectSuccess,
}: TvQrAccessCardProps) {
  const phoneQrAvailable = useMemo(
    () => isWebCryptoPairingSupported() && Boolean(resolvePairingServerBaseUrl()),
    []
  );

  const [mode, setMode] = useState<QrMode>(
    phoneQrAvailable ? 'phone-qr' : 'quick-connect'
  );

  // Phone-to-TV E2EE QR session state
  const [pairSession, setPairSession] = useState<TvPairingSession | null>(null);
  const [creatingPair, setCreatingPair] = useState(false);
  const [applyingPair, setApplyingPair] = useState(false);
  const [pairError, setPairError] = useState<string | null>(null);
  const [remainingMs, setRemainingMs] = useState(0);
  const pairSessionRef = useRef<TvPairingSession | null>(null);
  pairSessionRef.current = pairSession;

  // Native Jellyfin Quick Connect state
  const [qcSession, setQcSession] = useState<QuickConnectInitResult | null>(null);
  const [qcLoading, setQcLoading] = useState(false);
  const [qcAuthenticating, setQcAuthenticating] = useState(false);
  const [qcError, setQcError] = useState<string | null>(null);

  const onPhonePayloadRef = useRef(onPhonePayloadReceived);
  onPhonePayloadRef.current = onPhonePayloadReceived;
  const onQuickConnectRef = useRef(onQuickConnectSuccess);
  onQuickConnectRef.current = onQuickConnectSuccess;

  const startPhoneQrSession = useCallback(async () => {
    setPairError(null);
    setCreatingPair(true);
    const prev = pairSessionRef.current;
    if (prev) {
      void cancelTvPairSession(prev);
      setPairSession(null);
    }
    try {
      const created = await createTvPairSession();
      setPairSession(created);
      setRemainingMs(Math.max(0, created.expiresAt - Date.now()));
    } catch (err) {
      setPairError(
        err instanceof Error
          ? err.message
          : 'Impossibile generare il codice QR.'
      );
    } finally {
      setCreatingPair(false);
    }
  }, []);

  // Optional auto-start on TV platforms so the QR is ready immediately
  useEffect(() => {
    if (autoStartPhoneQr && phoneQrAvailable && mode === 'phone-qr' && !pairSession) {
      void startPhoneQrSession();
    }
  }, [autoStartPhoneQr, phoneQrAvailable, mode, pairSession, startPhoneQrSession]);

  // Cleanup active pairing session on unmount
  useEffect(() => {
    return () => {
      if (pairSessionRef.current) {
        void cancelTvPairSession(pairSessionRef.current);
      }
    };
  }, []);

  // Countdown + polling for Phone-to-TV E2EE QR session
  useEffect(() => {
    if (!pairSession || mode !== 'phone-qr') return;

    let cancelled = false;
    const tickTimer = window.setInterval(() => {
      const left = pairSession.expiresAt - Date.now();
      setRemainingMs(Math.max(0, left));
      if (left <= 0) {
        setPairSession(null);
        setPairError('Codice QR scaduto. Premi "Rigenera QR" per crearne uno nuovo.');
      }
    }, 1000);

    const pollTimer = window.setInterval(() => {
      if (cancelled) return;
      void (async () => {
        try {
          const result = await pollTvPairSession(pairSession);
          if (cancelled) return;
          if (result.status === 'expired') {
            setPairSession(null);
            setPairError('Codice QR scaduto. Genera un nuovo QR.');
            return;
          }
          if (result.status === 'ready') {
            window.clearInterval(pollTimer);
            window.clearInterval(tickTimer);
            setPairSession(null);
            setApplyingPair(true);
            try {
              await onPhonePayloadRef.current(result.payload);
            } catch (err) {
              setPairError(
                err instanceof Error
                  ? err.message
                  : 'Accesso non riuscito con le credenziali inviate dal telefono.'
              );
            } finally {
              if (!cancelled) setApplyingPair(false);
            }
          }
        } catch {
          // Transient polling errors are ignored until next interval
        }
      })();
    }, 2000);

    return () => {
      cancelled = true;
      window.clearInterval(tickTimer);
      window.clearInterval(pollTimer);
    };
  }, [pairSession, mode]);

  // Native Jellyfin Quick Connect start & polling
  const startQuickConnect = useCallback(async () => {
    const trimmed = serverUrl.trim();
    if (!trimmed) {
      setQcError(
        'Inserisci prima l’indirizzo del server Jellyfin nel campo a sinistra (es. http://192.168.1.50:8096).'
      );
      return;
    }
    setQcError(null);
    setQcSession(null);
    setQcLoading(true);
    try {
      const started = await initiateJellyfinQuickConnect(trimmed, connectionMode);
      setQcSession(started);
    } catch (err) {
      setQcError(
        err instanceof Error
          ? err.message
          : 'Impossibile avviare Quick Connect su questo server.'
      );
    } finally {
      setQcLoading(false);
    }
  }, [serverUrl, connectionMode]);

  useEffect(() => {
    if (!qcSession || mode !== 'quick-connect') return;
    let cancelled = false;

    const timer = window.setInterval(() => {
      if (cancelled) return;
      void (async () => {
        try {
          const status = await pollJellyfinQuickConnect(
            qcSession.serverUrl,
            qcSession.secret,
            qcSession.resolvedMode
          );
          if (cancelled || !status.authenticated) return;
          window.clearInterval(timer);
          setQcAuthenticating(true);
          try {
            const nextSession = await authenticateWithQuickConnect(
              qcSession.serverUrl,
              qcSession.secret,
              qcSession.resolvedMode
            );
            if (!cancelled) {
              setQcSession(null);
              onQuickConnectRef.current(nextSession);
            }
          } catch (err) {
            if (!cancelled) {
              setQcSession(null);
              setQcError(
                err instanceof Error
                  ? err.message
                  : 'Autorizzazione Quick Connect non completata.'
              );
            }
          } finally {
            if (!cancelled) setQcAuthenticating(false);
          }
        } catch {
          // Keep polling quietly on transient network hiccups
        }
      })();
    }, 2500);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [qcSession, mode]);

  const quickConnectQrUrl = useMemo(
    () => (qcSession ? buildQuickConnectQrUrl(qcSession.serverUrl) : null),
    [qcSession]
  );

  const formattedQcCode = qcSession
    ? qcSession.code.replace(/(\d{3})(\d{3})/, '$1 $2')
    : '';

  return (
    <div className="rounded-2xl border border-white/[0.08] bg-[#111114] p-5 sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-white">
            <QrCode className="h-5 w-5 text-[#60A5FA]" aria-hidden="true" />
            <span>Accesso rapido da TV (QR)</span>
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-zinc-400">
            Inquadra il codice con lo smartphone per accedere senza scrivere lettere col telecomando.
          </p>
        </div>
      </div>

      {/* Mode Switcher */}
      <div
        role="tablist"
        aria-label="Modalità accesso rapido QR"
        className="mt-4 grid grid-cols-2 gap-1 rounded-lg border border-white/[0.08] bg-[#09090B] p-1"
      >
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'phone-qr'}
          onClick={() => setMode('phone-qr')}
          className={`inline-flex items-center justify-center gap-1.5 rounded-md px-2.5 py-2 text-xs font-medium transition-colors ${
            mode === 'phone-qr'
              ? 'bg-[#1F1F24] text-white'
              : 'text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <Smartphone className="h-3.5 w-3.5" aria-hidden="true" />
          <span>QR da Telefono</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'quick-connect'}
          onClick={() => setMode('quick-connect')}
          className={`inline-flex items-center justify-center gap-1.5 rounded-md px-2.5 py-2 text-xs font-medium transition-colors ${
            mode === 'quick-connect'
              ? 'bg-[#1F1F24] text-white'
              : 'text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <Zap className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Quick Connect</span>
        </button>
      </div>

      {mode === 'phone-qr' ? (
        <div className="mt-4 space-y-4">
          {!phoneQrAvailable ? (
            <div className="rounded-xl border border-white/[0.08] bg-[#09090B] p-4 text-xs leading-relaxed text-zinc-400">
              <p className="font-medium text-zinc-200">
                App TV autonoma rilevata
              </p>
              <p className="mt-1">
                Per usare il QR da telefono senza server esterno passa alla scheda{' '}
                <strong className="text-zinc-100">Quick Connect</strong> (funziona 100% in rete locale sul tuo Jellyfin).
              </p>
              <button
                type="button"
                onClick={() => setMode('quick-connect')}
                className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#1D4ED8]"
              >
                <Zap className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Apri Quick Connect</span>
              </button>
            </div>
          ) : applyingPair ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-white/[0.08] bg-[#09090B] px-4 py-10 text-center">
              <Loader2 className="h-7 w-7 animate-spin text-[#2563EB]" aria-hidden="true" />
              <p className="mt-3 text-sm font-medium text-white">
                Credenziali ricevute dal telefono
              </p>
              <p className="mt-1 text-xs text-zinc-400">
                Connessione al server Jellyfin in corso...
              </p>
            </div>
          ) : pairSession ? (
            <div className="flex flex-col items-center rounded-xl border border-white/[0.08] bg-[#09090B] p-4 text-center">
              <QrCodeSvg
                value={pairSession.qrUrl}
                size={184}
                label="Codice QR per configurare la TV dal telefono"
              />
              <p className="mt-3 text-xs leading-relaxed text-zinc-300">
                Inquadra il QR con la fotocamera del telefono, inserisci server e credenziali e premi <strong>Invia alla TV</strong>.
              </p>
              <div className="mt-3 flex flex-wrap items-center justify-center gap-3 text-xs text-zinc-400">
                <span className="inline-flex items-center gap-1.5 font-mono tabular-nums text-zinc-300">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#60A5FA]" aria-hidden="true" />
                  <span>Scade tra {formatCountdown(remainingMs)}</span>
                </span>
                <button
                  type="button"
                  onClick={() => void startPhoneQrSession()}
                  className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#18181B] px-2.5 py-1 text-xs font-medium text-zinc-200 hover:border-white/25 hover:text-white"
                >
                  <RefreshCw className="h-3 w-3" aria-hidden="true" />
                  <span>Nuovo QR</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-white/[0.08] bg-[#09090B] p-4">
              <p className="text-xs leading-relaxed text-zinc-400">
                Genera un codice QR monouso cifrato end-to-end: compili indirizzo del server, utente e password comodamente dalla tastiera del telefono.
              </p>
              <button
                type="button"
                disabled={creatingPair}
                onClick={() => void startPhoneQrSession()}
                className="mt-3.5 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#2563EB] px-4 py-2.5 text-xs font-medium text-white transition-colors hover:bg-[#1D4ED8] disabled:opacity-50"
              >
                {creatingPair ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <QrCode className="h-4 w-4" aria-hidden="true" />
                )}
                <span>{creatingPair ? 'Generazione QR...' : 'Mostra QR Code'}</span>
              </button>
            </div>
          )}

          {pairError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-950/30 px-3 py-2.5 text-xs text-rose-200"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
              <span>{pairError}</span>
            </div>
          )}
        </div>
      ) : (
        <div className="mt-4 space-y-4">
          {qcAuthenticating ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-white/[0.08] bg-[#09090B] px-4 py-10 text-center">
              <Loader2 className="h-7 w-7 animate-spin text-[#2563EB]" aria-hidden="true" />
              <p className="mt-3 text-sm font-medium text-white">
                Codice approvato!
              </p>
              <p className="mt-1 text-xs text-zinc-400">
                Accesso al server Jellyfin in corso...
              </p>
            </div>
          ) : qcSession ? (
            <div className="flex flex-col items-center rounded-xl border border-white/[0.08] bg-[#09090B] p-4 text-center">
              <p className="text-[11px] font-medium uppercase tracking-wider text-zinc-400">
                Codice Quick Connect
              </p>
              <p className="mt-1 font-mono text-3xl font-bold tracking-[0.22em] text-white tabular-nums">
                {formattedQcCode}
              </p>

              {quickConnectQrUrl && (
                <div className="mt-3">
                  <QrCodeSvg
                    value={quickConnectQrUrl}
                    size={168}
                    label="Codice QR per aprire Jellyfin Quick Connect"
                  />
                </div>
              )}

              <p className="mt-3 text-xs leading-relaxed text-zinc-300">
                Inquadra il QR oppure apri <strong>Jellyfin → Quick Connect</strong> dal telefono e inserisci il codice sopra.
              </p>

              <div className="mt-3 flex items-center gap-3 text-xs text-zinc-400">
                <span className="inline-flex items-center gap-1.5">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#60A5FA]" aria-hidden="true" />
                  <span>In attesa di autorizzazione...</span>
                </span>
                <button
                  type="button"
                  onClick={() => void startQuickConnect()}
                  className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#18181B] px-2.5 py-1 text-xs font-medium text-zinc-200 hover:border-white/25 hover:text-white"
                >
                  <RefreshCw className="h-3 w-3" aria-hidden="true" />
                  <span>Nuovo codice</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-white/[0.08] bg-[#09090B] p-4">
              <p className="text-xs leading-relaxed text-zinc-400">
                Usa <strong>Quick Connect</strong> nativo di Jellyfin sulla rete locale: nessun server esterno e nessuna password da scrivere sulla TV.
              </p>
              <button
                type="button"
                disabled={qcLoading}
                onClick={() => void startQuickConnect()}
                className="mt-3.5 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#2563EB] px-4 py-2.5 text-xs font-medium text-white transition-colors hover:bg-[#1D4ED8] disabled:opacity-50"
              >
                {qcLoading ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Zap className="h-4 w-4" aria-hidden="true" />
                )}
                <span>{qcLoading ? 'Avvio Quick Connect...' : 'Genera codice Quick Connect'}</span>
              </button>
            </div>
          )}

          {qcError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-950/30 px-3 py-2.5 text-xs text-rose-200"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
              <span>{qcError}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
