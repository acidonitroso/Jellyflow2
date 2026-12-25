import { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  KeyRound,
  Loader2,
  Lock,
  Send,
  Server,
  Tv,
  User,
} from 'lucide-react';
import {
  submitTvPairPayload,
  type ParsedTvPairLink,
} from '../utils/tvPairing';

interface TvPairPhoneViewProps {
  link: ParsedTvPairLink;
  onExitToApp: () => void;
}

export function TvPairPhoneView({ link, onExitToApp }: TvPairPhoneViewProps) {
  const [serverUrl, setServerUrl] = useState('');
  const [authTab, setAuthTab] = useState<'password' | 'apikey'>('password');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!serverUrl.trim()) {
      setErrorMsg('Inserisci l’indirizzo del server Jellyfin.');
      return;
    }
    if (authTab === 'password' && !username.trim()) {
      setErrorMsg('Inserisci il nome utente Jellyfin.');
      return;
    }
    if (authTab === 'apikey' && !apiKey.trim()) {
      setErrorMsg('Inserisci la chiave API Jellyfin.');
      return;
    }

    setErrorMsg(null);
    setSending(true);
    try {
      await submitTvPairPayload(link, {
        serverUrl: serverUrl.trim(),
        username: username.trim(),
        password,
        apiKey: apiKey.trim(),
        authTab,
      });
      setSent(true);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Impossibile inviare i dati alla TV. Riprova con un nuovo QR.'
      );
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="min-h-screen w-full bg-[#09090B] px-4 py-8 text-[#F4F4F5] flex items-center justify-center">
      <div className="w-full max-w-md rounded-2xl border border-white/[0.08] bg-[#111114] p-5 sm:p-7 shadow-2xl">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#2563EB]/20 text-[#60A5FA] ring-1 ring-[#2563EB]/40">
            <Tv className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <p className="font-display text-lg font-semibold text-white">
              Configura la tua TV
            </p>
            <p className="text-xs text-zinc-400">
              Accesso rapido JellyFlow tramite QR Code
            </p>
          </div>
        </div>

        {sent ? (
          <div className="mt-6 space-y-5">
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/25 p-4">
              <div className="flex items-start gap-3">
                <CheckCircle2
                  className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400"
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <p className="text-sm font-medium text-emerald-200">
                    Credenziali inviate alla TV!
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-emerald-100/80">
                    La TV si sta connettendo al tuo server Jellyfin e salverà l’accesso per le prossime aperture. Puoi chiudere questa schermata.
                  </p>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={onExitToApp}
              className="w-full rounded-lg border border-white/15 bg-[#18181B] px-4 py-2.5 text-sm font-medium text-zinc-200 transition-colors hover:border-white/30 hover:text-white"
            >
              Apri JellyFlow su questo telefono
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            <p className="flex items-start gap-2 rounded-lg border border-white/[0.08] bg-[#09090B] px-3 py-2.5 text-xs leading-relaxed text-zinc-400">
              <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#60A5FA]" aria-hidden="true" />
              <span>
                I dati vengono cifrati sul telefono prima dell’invio e cancellati subito dopo la lettura sulla TV.
              </span>
            </p>

            <div>
              <label
                htmlFor="pair-server-url"
                className="block text-xs font-medium text-zinc-300"
              >
                Indirizzo server Jellyfin
              </label>
              <div className="relative mt-1.5">
                <Server
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500"
                  aria-hidden="true"
                />
                <input
                  id="pair-server-url"
                  type="url"
                  inputMode="url"
                  autoCapitalize="none"
                  autoCorrect="off"
                  required
                  value={serverUrl}
                  onChange={(e) => setServerUrl(e.target.value)}
                  placeholder="http://192.168.1.50:8096 oppure https://..."
                  className="w-full rounded-lg border border-white/10 bg-[#09090B] py-2.5 pl-9 pr-3 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-[#2563EB] focus:outline-none"
                />
              </div>
            </div>

            <div className="flex items-center gap-1 rounded-lg border border-white/[0.08] bg-[#09090B] p-1">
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
                Chiave API
              </button>
            </div>

            {authTab === 'password' ? (
              <div className="space-y-3.5">
                <div>
                  <label
                    htmlFor="pair-username"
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
                      id="pair-username"
                      type="text"
                      autoCapitalize="none"
                      autoCorrect="off"
                      required
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="es. marco"
                      className="w-full rounded-lg border border-white/10 bg-[#09090B] py-2.5 pl-9 pr-3 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-[#2563EB] focus:outline-none"
                    />
                  </div>
                </div>
                <div>
                  <label
                    htmlFor="pair-password"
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
                      id="pair-password"
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Password utente"
                      className="w-full rounded-lg border border-white/10 bg-[#09090B] py-2.5 pl-9 pr-3 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-[#2563EB] focus:outline-none"
                    />
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-3.5">
                <div>
                  <label
                    htmlFor="pair-apikey"
                    className="block text-xs font-medium text-zinc-300"
                  >
                    Chiave API Jellyfin
                  </label>
                  <input
                    id="pair-apikey"
                    type="password"
                    required
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder="Incolla la chiave API"
                    className="mt-1.5 w-full rounded-lg border border-white/10 bg-[#09090B] px-3 py-2.5 font-mono text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-[#2563EB] focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="pair-api-user"
                    className="block text-xs font-medium text-zinc-300"
                  >
                    Nome utente (opzionale)
                  </label>
                  <input
                    id="pair-api-user"
                    type="text"
                    autoCapitalize="none"
                    autoCorrect="off"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="Primo utente se vuoto"
                    className="mt-1.5 w-full rounded-lg border border-white/10 bg-[#09090B] px-3 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-[#2563EB] focus:outline-none"
                  />
                </div>
              </div>
            )}

            {errorMsg && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-950/30 px-3 py-2.5 text-xs text-rose-200"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
                <span>{errorMsg}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={sending}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#2563EB] px-4 py-3 text-sm font-medium text-white transition-colors hover:bg-[#1D4ED8] disabled:opacity-50"
            >
              {sending ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Send className="h-4 w-4" aria-hidden="true" />
              )}
              <span>{sending ? 'Invio cifrato in corso...' : 'Invia alla TV'}</span>
            </button>

            <button
              type="button"
              onClick={onExitToApp}
              className="w-full py-1.5 text-center text-xs text-zinc-400 hover:text-zinc-200"
            >
              Annulla e torna a JellyFlow
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
