import express, { type Request, type Response } from 'express';
import { createServer as createViteServer } from 'vite';
import dns from 'node:dns/promises';
import net from 'node:net';
import path from 'node:path';
import { Readable } from 'node:stream';

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

// Strict allowlist of Jellyfin API endpoints permitted through the server proxy
const ALLOWED_JELLYFIN_PATHS: RegExp[] = [
  /^\/System\/Info\/Public$/,
  /^\/Users$/,
  /^\/Users\/AuthenticateByName$/,
  /^\/Users\/[a-zA-Z0-9-]{1,64}\/Views$/,
  /^\/Users\/[a-zA-Z0-9-]{1,64}\/Items$/,
  /^\/Users\/[a-zA-Z0-9-]{1,64}\/Items\/[a-zA-Z0-9-]{1,64}$/,
  /^\/Users\/[a-zA-Z0-9-]{1,64}\/FavoriteItems\/[a-zA-Z0-9-]{1,64}$/,
  /^\/Items\/[a-zA-Z0-9-]{1,64}\/Images\/(Primary|Backdrop|Thumb)$/,
  /^\/Items\/[a-zA-Z0-9-]{1,64}\/Download$/,
  /^\/Videos\/[a-zA-Z0-9-]{1,64}\/stream(\.mp4|\.webm)?$/,
  /^\/Videos\/[a-zA-Z0-9-]{1,64}\/[a-zA-Z0-9/_-]{1,128}\.(m3u8|ts|mp4|m4s)$/,
];

function isPrivateOrReservedIPv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a >= 224) return true; // multicast / reserved
  return false;
}

function isPrivateOrReservedIPv6(ip: string): boolean {
  const lower = ip.toLowerCase();
  if (lower === '::1' || lower === '::') return true;
  if (lower.startsWith('::ffff:')) {
    const v4 = lower.slice(7);
    if (net.isIPv4(v4)) return isPrivateOrReservedIPv4(v4);
  }
  if (lower.startsWith('fc') || lower.startsWith('fd')) return true; // fc00::/7 unique local
  if (lower.startsWith('fe8') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb')) {
    return true; // fe80::/10 link-local
  }
  if (lower.startsWith('ff')) return true; // multicast
  return false;
}

function isBlockedIP(ip: string): boolean {
  if (net.isIPv4(ip)) return isPrivateOrReservedIPv4(ip);
  if (net.isIPv6(ip)) return isPrivateOrReservedIPv6(ip);
  return true;
}

async function validatePublicJellyfinBaseUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('URL del server Jellyfin non valido.');
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Sono consentiti solo protocolli http:// o https://.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Credenziali incorporate nell’URL non consentite.');
  }

  const rawHostname = parsed.hostname.toLowerCase();
  const hostname =
    rawHostname.startsWith('[') && rawHostname.endsWith(']')
      ? rawHostname.slice(1, -1)
      : rawHostname;
  if (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    throw new Error(
      'Per server nella rete locale usa la modalità Connessione Diretta dal browser.'
    );
  }

  if (net.isIP(hostname)) {
    if (isBlockedIP(hostname)) {
      throw new Error(
        'Gli indirizzi IP locali o privati richiedono la modalità Connessione Diretta dal browser.'
      );
    }
  } else {
    const records = await dns.lookup(hostname, { all: true }).catch(() => []);
    if (records.length === 0) {
      throw new Error('Impossibile risolvere il dominio del server Jellyfin.');
    }
    for (const rec of records) {
      if (isBlockedIP(rec.address)) {
        throw new Error(
          'Il dominio punta a una rete privata: usa la modalità Connessione Diretta dal browser.'
        );
      }
    }
  }

  // Strip trailing slash from base path
  parsed.pathname = parsed.pathname.replace(/\/+$/, '');
  parsed.search = '';
  parsed.hash = '';
  return parsed;
}

function validateJellyfinPath(rawPath: string): { pathname: string; search: string } {
  if (!rawPath || !rawPath.startsWith('/') || rawPath.startsWith('//') || rawPath.includes('..')) {
    throw new Error('Percorso API Jellyfin non valido.');
  }
  const fakeUrl = new URL(rawPath, 'https://jellyfin.invalid');
  const pathname = fakeUrl.pathname;
  const isAllowed = ALLOWED_JELLYFIN_PATHS.some((re) => re.test(pathname));
  if (!isAllowed) {
    throw new Error('Endpoint Jellyfin non consentito dal proxy.');
  }
  return { pathname, search: fakeUrl.search };
}

function rewriteHlsPlaylistForProxy(
  playlistText: string,
  serverHeader: string,
  basePathname: string,
  currentPathname: string,
  currentSearch: string
): string {
  const dirPrefix = currentPathname.slice(0, currentPathname.lastIndexOf('/') + 1);
  const currentParams = new URLSearchParams(currentSearch);
  const apiKey = currentParams.get('api_key');

  const toProxiedUri = (rawUri: string): string => {
    const trimmed = rawUri.trim();
    if (!trimmed || /^https?:\/\//i.test(trimmed)) return trimmed;
    let resolved = trimmed.startsWith('/') ? trimmed : `${dirPrefix}${trimmed}`;
    if (basePathname && resolved.startsWith(`${basePathname}/`)) {
      resolved = resolved.slice(basePathname.length);
    }
    try {
      const parsed = new URL(resolved, 'https://jellyfin.invalid');
      if (apiKey && !parsed.searchParams.has('api_key')) {
        parsed.searchParams.set('api_key', apiKey);
      }
      const normalized = `${parsed.pathname}${parsed.search}`;
      return `/api/jellyfin/stream?server=${encodeURIComponent(
        serverHeader
      )}&path=${encodeURIComponent(normalized)}`;
    } catch {
      return trimmed;
    }
  };

  return playlistText
    .split('\n')
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith('#')) {
        // Rewrite URI="..." attributes inside #EXT-X-MAP or #EXT-X-MEDIA tags
        return line.replace(/URI="([^"]+)"/g, (_match, uri: string) => {
          return `URI="${toProxiedUri(uri)}"`;
        });
      }
      return toProxiedUri(trimmed);
    })
    .join('\n');
}

async function fetchWithSafeRedirects(
  initialUrl: string,
  init: RequestInit,
  maxRedirects = 2
): Promise<globalThis.Response> {
  let currentUrl = initialUrl;
  for (let i = 0; i <= maxRedirects; i++) {
    const response = await fetch(currentUrl, { ...init, redirect: 'manual' });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) return response;
      const nextUrl = new URL(location, currentUrl);
      // Re-run full SSRF validation on redirect target before following
      await validatePublicJellyfinBaseUrl(nextUrl.origin);
      currentUrl = nextUrl.toString();
      continue;
    }
    return response;
  }
  throw new Error('Troppi reindirizzamenti dal server Jellyfin.');
}

async function handleProxyRequest(req: Request, res: Response) {
  try {
    const serverHeader =
      (req.headers['x-jellyfin-server'] as string | undefined) ||
      (typeof req.query.server === 'string' ? req.query.server : '');
    const targetPath = typeof req.query.path === 'string' ? req.query.path : '';

    if (!serverHeader || !targetPath) {
      res.status(400).json({ error: 'Parametri server o path mancanti.' });
      return;
    }

    const baseUrl = await validatePublicJellyfinBaseUrl(serverHeader);
    const { pathname, search } = validateJellyfinPath(targetPath);

    const upstreamUrl = `${baseUrl.origin}${baseUrl.pathname}${pathname}${search}`;
    const headers: Record<string, string> = {
      Accept: req.headers.accept || '*/*',
    };

    const jfAuth = req.headers['x-jellyfin-auth'] as string | undefined;
    if (jfAuth) {
      headers['Authorization'] = jfAuth;
    }
    const jfToken = req.headers['x-jellyfin-token'] as string | undefined;
    if (jfToken) {
      headers['X-Emby-Token'] = jfToken;
    }
    if (req.headers.range) {
      headers['Range'] = req.headers.range;
    }
    if (req.headers['content-type'] && req.method !== 'GET' && req.method !== 'HEAD') {
      headers['Content-Type'] = req.headers['content-type'];
    }

    const fetchInit: RequestInit = {
      method: req.method,
      headers,
      redirect: 'manual',
    };

    if (req.method === 'POST' && req.body && Object.keys(req.body).length > 0) {
      fetchInit.body = JSON.stringify(req.body);
      headers['Content-Type'] = 'application/json';
    }

    const upstream = await fetchWithSafeRedirects(upstreamUrl, fetchInit, 2);

    res.status(upstream.status);

    const contentType = upstream.headers.get('content-type') || '';
    const isM3u8 =
      pathname.endsWith('.m3u8') ||
      contentType.toLowerCase().includes('mpegurl');

    if (isM3u8 && upstream.ok) {
      const playlistText = await upstream.text();
      const rewritten = rewriteHlsPlaylistForProxy(
        playlistText,
        serverHeader,
        baseUrl.pathname,
        pathname,
        search
      );
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      res.send(rewritten);
      return;
    }

    const forwardHeaders = [
      'content-type',
      'content-length',
      'content-range',
      'content-disposition',
      'accept-ranges',
      'cache-control',
      'etag',
      'last-modified',
    ];
    for (const h of forwardHeaders) {
      const value = upstream.headers.get(h);
      if (value) res.setHeader(h, value);
    }

    if (!upstream.body) {
      res.end();
      return;
    }

    const nodeStream = Readable.fromWeb(upstream.body as Parameters<typeof Readable.fromWeb>[0]);
    nodeStream.on('error', () => {
      if (!res.headersSent) {
        res.status(502).end();
      } else {
        res.end();
      }
    });
    nodeStream.pipe(res);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Errore di connessione al server Jellyfin.';
    res.status(400).json({ error: message });
  }
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  // Secure Jellyfin proxy endpoints (JSON API + range-capable media streams)
  app.all('/api/jellyfin/proxy', handleProxyRequest);
  app.get('/api/jellyfin/stream', handleProxyRequest);

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`JellyFlow server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
