// Abyss desktop app: shows the built game in its own window. It runs offline
// and draws with the computer's graphics card, not with a browser tab.
const { app, BrowserWindow, Menu, net, protocol, shell } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const SCHEME = 'abyss';
const DIST = path.join(__dirname, '..', 'dist');
const SMOKE = process.env.ABYSS_SMOKE === '1';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
};

// Give the game its own secure origin (abyss://game/) so settings and records
// have a stable home and module scripts load the same way as on the web.
protocol.registerSchemesAsPrivileged([
  {
    scheme: SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
  },
]);

let win = null;

async function serveGame(request) {
  const url = new URL(request.url);
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  const file = path.resolve(DIST, '.' + rel);
  const inside = path.relative(DIST, file);
  if (inside.startsWith('..') || path.isAbsolute(inside)) return new Response('Not found', { status: 404 });
  const res = await net.fetch(pathToFileURL(file).toString());
  if (!res.ok) return new Response('Not found', { status: 404 });
  const type = TYPES[path.extname(file).toLowerCase()];
  if (!type) return res;
  const headers = new Headers(res.headers);
  headers.set('Content-Type', type);
  return new Response(res.body, { status: res.status, headers });
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 880,
    minHeight: 560,
    show: false,
    backgroundColor: '#03101a',
    title: 'Abyss — a living sea',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      backgroundThrottling: false,
    },
  });

  win.once('ready-to-show', () => {
    if (!SMOKE) win.show();
  });

  // F11 switches between a window and full screen; F12 opens the tools in a dev build
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F11') {
      win.setFullScreen(!win.isFullScreen());
      event.preventDefault();
    } else if (input.key === 'F12' && !app.isPackaged) {
      win.webContents.toggleDevTools();
      event.preventDefault();
    }
  });

  // the game is the whole app; a web link opens in the normal browser instead
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (url.startsWith(`${SCHEME}://`)) return;
    event.preventDefault();
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
  });

  win.on('closed', () => {
    win = null;
  });

  if (SMOKE) {
    win.webContents.once('did-finish-load', async () => {
      let code = 0;
      try {
        const out = await win.webContents.executeJavaScript(`new Promise((resolve) => {
          const t0 = Date.now();
          const tick = () => {
            if (window.sim && sim.state === 'design') {
              const d = document.getElementById('downloadBtn');
              return resolve(JSON.stringify({
                desktop: !!(window.abyssDesktop && window.abyssDesktop.desktop),
                scheme: location.protocol,
                state: sim.state,
                downloadShown: !!d && getComputedStyle(d).display !== 'none',
                title: document.title,
              }));
            }
            if (Date.now() - t0 > 40000) return resolve('timeout state=' + (window.sim && sim.state));
            setTimeout(tick, 200);
          };
          tick();
        })`);
        console.log('ABYSS_SMOKE ' + out);
        if (!out.includes('"state":"design"')) code = 1;
      } catch (err) {
        console.error('ABYSS_SMOKE_FAIL', err);
        code = 1;
      }
      setTimeout(() => app.exit(code), 250);
    });
  }

  win.loadURL(`${SCHEME}://game/index.html`);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });

  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    protocol.handle(SCHEME, serveGame);
    createWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
