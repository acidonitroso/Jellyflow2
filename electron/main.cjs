const { app, BrowserWindow, ipcMain, safeStorage, shell } = require('electron');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

const ALLOWED_JELLYFIN_PATHS = [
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

function validateDesktopJellyfinBaseUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    throw new Error('URL del server Jellyfin non valido.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Sono consentiti solo protocolli http:// o https://.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Credenziali incorporate nell’URL non consentite.');
  }
  // Block link-local cloud metadata even on desktop
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === '169.254.169.254' || host.startsWith('169.254.')) {
    throw new Error('Indirizzo link-local non consentito.');
  }
  parsed.pathname = parsed.pathname.replace(/\/+$/, '');
  parsed.search = '';
  parsed.hash = '';
  return parsed;
}

function validateJellyfinPath(rawPath) {
  if (!rawPath || !rawPath.startsWith('/') || rawPath.startsWith('//') || rawPath.includes('..')) {
    throw new Error('Percorso API Jellyfin non valido.');
  }
  const fakeUrl = new URL(rawPath, 'https://jellyfin.invalid');
  const isAllowed = ALLOWED_JELLYFIN_PATHS.some((re) => re.test(fakeUrl.pathname));
  if (!isAllowed) {
    throw new Error('Endpoint Jellyfin non consentito.');
  }
  return { pathname: fakeUrl.pathname, search: fakeUrl.search };
}

function rewriteHlsPlaylist(playlistText, serverHeader, basePathname, currentPathname, currentSearch) {
  const dirPrefix = currentPathname.slice(0, currentPathname.lastIndexOf('/') + 1);
  const currentParams = new URLSearchParams(currentSearch);
  const apiKey = currentParams.get('api_key');

  const toProxiedUri = (rawUri) => {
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
        return line.replace(/URI="([^"]+)"/g, (_m, uri) => `URI="${toProxiedUri(uri)}"`);
      }
      return toProxiedUri(trimmed);
    })
    .join('\n');
}

function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > 1024 * 1024) {
        reject(new Error('Body troppo grande.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function handleDesktopProxy(req, res, parsedReqUrl) {
  try {
    const serverHeader =
      req.headers['x-jellyfin-server'] || parsedReqUrl.searchParams.get('server') || '';
    const targetPath = parsedReqUrl.searchParams.get('path') || '';

    if (!serverHeader || !targetPath) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Parametri server o path mancanti.' }));
      return;
    }

    const baseUrl = validateDesktopJellyfinBaseUrl(serverHeader);
    const { pathname, search } = validateJellyfinPath(targetPath);
    const upstreamUrl = `${baseUrl.origin}${baseUrl.pathname}${pathname}${search}`;

    const headers = {
      Accept: req.headers.accept || '*/*',
    };
    if (req.headers['x-jellyfin-auth']) {
      headers['Authorization'] = String(req.headers['x-jellyfin-auth']);
    }
    if (req.headers['x-jellyfin-token']) {
      headers['X-Emby-Token'] = String(req.headers['x-jellyfin-token']);
    }
    if (req.headers.range) {
      headers['Range'] = String(req.headers.range);
    }

    const fetchInit = {
      method: req.method || 'GET',
      headers,
      redirect: 'follow',
    };

    if (req.method === 'POST') {
      const bodyStr = await readRequestBody(req);
      if (bodyStr) {
        fetchInit.body = bodyStr;
        headers['Content-Type'] = 'application/json';
      }
    }

    const upstream = await fetch(upstreamUrl, fetchInit);
    const contentType = upstream.headers.get('content-type') || '';
    const isM3u8 =
      pathname.endsWith('.m3u8') || contentType.toLowerCase().includes('mpegurl');

    if (isM3u8 && upstream.ok) {
      const text = await upstream.text();
      const rewritten = rewriteHlsPlaylist(
        text,
        String(serverHeader),
        baseUrl.pathname,
        pathname,
        search
      );
      res.writeHead(upstream.status, {
        'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
        'Cache-Control': 'no-cache',
      });
      res.end(rewritten);
      return;
    }

    const outHeaders = {};
    for (const h of [
      'content-type',
      'content-length',
      'content-range',
      'content-disposition',
      'accept-ranges',
      'cache-control',
      'etag',
      'last-modified',
    ]) {
      const val = upstream.headers.get(h);
      if (val) outHeaders[h] = val;
    }

    res.writeHead(upstream.status, outHeaders);
    if (!upstream.body) {
      res.end();
      return;
    }

    const nodeStream = Readable.fromWeb(upstream.body);
    nodeStream.on('error', () => {
      if (!res.writableEnded) res.end();
    });
    nodeStream.pipe(res);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Errore di connessione al server Jellyfin.';
    if (!res.headersSent) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: message }));
    } else if (!res.writableEnded) {
      res.end();
    }
  }
}

function startLocalAppServer(distDir) {
  return new Promise((resolve, reject) => {
    const normalizedRoot = path.resolve(distDir);
    const server = http.createServer((req, res) => {
      const parsedUrl = new URL(req.url || '/', 'http://127.0.0.1');

      if (
        parsedUrl.pathname === '/api/jellyfin/proxy' ||
        parsedUrl.pathname === '/api/jellyfin/stream'
      ) {
        void handleDesktopProxy(req, res, parsedUrl);
        return;
      }

      if (parsedUrl.pathname === '/api/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, desktop: true }));
        return;
      }

      // Serve static built assets safely within distDir
      let relPath = decodeURIComponent(parsedUrl.pathname);
      if (relPath === '/') relPath = '/index.html';
      const candidate = path.resolve(normalizedRoot, `.${relPath}`);

      if (
        candidate !== normalizedRoot &&
        !candidate.startsWith(normalizedRoot + path.sep)
      ) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }

      let fileToServe = candidate;
      if (!fs.existsSync(fileToServe) || fs.statSync(fileToServe).isDirectory()) {
        fileToServe = path.join(normalizedRoot, 'index.html');
      }

      const ext = path.extname(fileToServe).toLowerCase();
      const mime = MIME_TYPES[ext] || 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': mime });
      fs.createReadStream(fileToServe).pipe(res);
    });

    server.on('error', reject);
    // Bind strictly to loopback 127.0.0.1 on an ephemeral port
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        reject(new Error('Impossibile avviare il server locale di JellyFlow.'));
        return;
      }
      resolve({ server, port: addr.port });
    });
  });
}

let localServer = null;
let mainWindow = null;
const pendingDownloadFilenames = new Map();

function sanitizeDesktopFilename(raw) {
  const cleaned = String(raw || '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '');
  return (cleaned || 'jellyflow-media').slice(0, 120);
}

async function createWindow() {
  const distDir = path.join(__dirname, '..', 'dist');
  const { server, port } = await startLocalAppServer(distDir);
  localServer = server;

  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 900,
    minHeight: 620,
    title: 'JellyFlow',
    backgroundColor: '#09090B',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        void shell.openExternal(url);
      }
    } catch {
      // ignore invalid URLs
    }
    return { action: 'deny' };
  });

  mainWindow.webContents.session.on('will-download', (_event, downloadItem) => {
    const url = downloadItem.getURL();
    const suggested = pendingDownloadFilenames.get(url);
    if (suggested) {
      pendingDownloadFilenames.delete(url);
      downloadItem.setSaveDialogOptions({
        defaultPath: suggested,
      });
    }
  });

  await mainWindow.loadURL(`http://127.0.0.1:${port}`);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function getCredentialsFilePath() {
  const userDataDir = path.resolve(app.getPath('userData'));
  const target = path.resolve(userDataDir, 'jellyflow-credentials.enc');
  if (!target.startsWith(userDataDir + path.sep)) {
    throw new Error('Percorso credenziali non valido.');
  }
  return target;
}

function isAllowedIpcSender(event) {
  const url = event?.senderFrame?.url || '';
  return url.startsWith('http://127.0.0.1:');
}

function registerCredentialIpc() {
  ipcMain.handle('jellyflow:credentials:load', (event) => {
    if (!isAllowedIpcSender(event)) return null;
    try {
      const filePath = getCredentialsFilePath();
      if (!fs.existsSync(filePath)) return null;
      const rawBuf = fs.readFileSync(filePath);
      if (!rawBuf.length) return null;
      if (rawBuf[0] === 0x01 && safeStorage.isEncryptionAvailable()) {
        const json = safeStorage.decryptString(rawBuf.subarray(1));
        return JSON.parse(json);
      }
      return null;
    } catch {
      return null;
    }
  });

  ipcMain.handle('jellyflow:credentials:save', (event, payload) => {
    if (!isAllowedIpcSender(event)) return false;
    if (!payload || typeof payload !== 'object') return false;
    if (!safeStorage.isEncryptionAvailable()) return false;
    try {
      const sanitized = {
        serverUrl: typeof payload.serverUrl === 'string' ? payload.serverUrl.trim().slice(0, 512) : '',
        username: typeof payload.username === 'string' ? payload.username.slice(0, 256) : '',
        password: typeof payload.password === 'string' ? payload.password.slice(0, 512) : '',
        apiKey: typeof payload.apiKey === 'string' ? payload.apiKey.slice(0, 512) : '',
        authTab: payload.authTab === 'apikey' ? 'apikey' : 'password',
        mode: payload.mode === 'proxy' ? 'proxy' : 'direct',
      };
      const json = JSON.stringify(sanitized);
      const filePath = getCredentialsFilePath();
      const encrypted = safeStorage.encryptString(json);
      fs.writeFileSync(filePath, Buffer.concat([Buffer.from([0x01]), encrypted]), { mode: 0o600 });
      return true;
    } catch {
      return false;
    }
  });

  ipcMain.handle('jellyflow:credentials:clear', (event) => {
    if (!isAllowedIpcSender(event)) return false;
    try {
      const filePath = getCredentialsFilePath();
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
      return true;
    } catch {
      return false;
    }
  });

  ipcMain.handle('jellyflow:download', (event, payload) => {
    if (!isAllowedIpcSender(event)) return false;
    if (process.platform !== 'win32') return false;
    if (!mainWindow || mainWindow.isDestroyed()) return false;
    if (!payload || typeof payload !== 'object') return false;
    try {
      const parsed = new URL(String(payload.url || '').trim());
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return false;
      }
      const targetUrl = parsed.toString();
      if (typeof payload.filename === 'string' && payload.filename.trim()) {
        pendingDownloadFilenames.set(
          targetUrl,
          sanitizeDesktopFilename(payload.filename)
        );
      }
      mainWindow.webContents.downloadURL(targetUrl);
      return true;
    } catch {
      return false;
    }
  });
}

app.whenReady().then(() => {
  registerCredentialIpc();
  void createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (localServer) {
    localServer.close();
    localServer = null;
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
