// Electron main process — one program, six station builds (admin / stock / reception / doctor / pharmacy / lab).
// The Admin build also runs the clinic server (database + API + live events) for the local network.
'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, Menu, session } = require('electron');
const path = require('path');
const fs = require('fs');
const dgram = require('dgram');
const http = require('http');
const https = require('https');
const os = require('os');
const pkg = require('./package.json');

const STATIONS = { admin: 'مدیریت (Admin)', stock: 'انبار و حسابات', reception: 'پذیرش و نوبت', doctor: 'داکتر', pharmacy: 'دواخانه', lab: 'لابراتوار' };
const argStation = (process.argv.find(a => a.startsWith('--station=')) || '').split('=')[1];
const STATION = STATIONS[argStation] ? argStation : STATIONS[process.env.ACDB_STATION] ? process.env.ACDB_STATION : STATIONS[pkg.station] ? pkg.station : 'admin';
const DEFAULT_PORT = 8750, DISCOVERY_PORT = 41234;
// developer tools only when running from source (npm start) or with ACDB_DEVTOOLS=1
const DEVTOOLS = !app.isPackaged || process.env.ACDB_DEVTOOLS === '1';

// v1.11: computers with little memory (≤ 3 GB, e.g. 2 GB station PCs). The screens are simple, so the GPU process
// is not worth its memory there; the page's JavaScript memory gets a ceiling, and Chromium's extra helper
// processes and features this program never uses are switched off. ACDB_LOW_MEMORY=1 / 0 forces it on / off.
const LOW_MEMORY = process.env.ACDB_LOW_MEMORY ? process.env.ACDB_LOW_MEMORY === '1' : os.totalmem() <= 3.2 * 1024 ** 3;
if (LOW_MEMORY) {
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch('js-flags', '--max-old-space-size=384');
  app.commandLine.appendSwitch('disable-features', 'SpareRendererForSitePerProcess,CalculateNativeWinOcclusion,MediaRouter,Translate,AutofillServerCommunication');
  app.commandLine.appendSwitch('renderer-process-limit', '3');
  app.commandLine.appendSwitch('disk-cache-size', String(32 * 1024 * 1024));
}

app.setName(`Clinic ${STATION[0].toUpperCase() + STATION.slice(1)}`);
let win = null, server = null, cfg = {};
const cfgFile = () => path.join(app.getPath('userData'), 'config.json');
const dataDir = () => process.env.ACDB_DATA || cfg.dataDir || path.join(app.getPath('userData'), 'data');
function loadCfg() { try { cfg = JSON.parse(fs.readFileSync(cfgFile(), 'utf8')); } catch (_) { cfg = {}; } }
function saveCfg() { fs.mkdirSync(path.dirname(cfgFile()), { recursive: true }); fs.writeFileSync(cfgFile(), JSON.stringify(cfg, null, 2)); }
function wasmPath() { return path.join(__dirname, 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm').replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep); }

let quitting = false;
const alive = () => !!win && !win.isDestroyed();
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) { quitting = true; app.quit(); }
// a second double-click on the shortcut: show the existing window (or re-create it if it was closed)
app.on('second-instance', () => {
  if (quitting) return;
  if (alive()) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); return; }
  if (app.isReady()) { createWindow(); openStation().catch(logError); }
});
// never show the "JavaScript error in the main process" box for a non-fatal error — log it instead
function logError(e) { try { fs.appendFileSync(path.join(app.getPath('userData'), 'error.log'), `[${new Date().toISOString()}] ${e && e.stack || e}\n`); } catch (_) { } }
process.on('uncaughtException', logError);
process.on('unhandledRejection', logError);

// ---------------- server discovery (stations) ----------------
const found = new Map();
let udp = null;
function startDiscovery() {
  if (udp) return;
  try {
    udp = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    udp.on('message', (m, rinfo) => {
      try { const j = JSON.parse(String(m)); if (j.app === 'ACDB') found.set(rinfo.address + ':' + j.port, { url: `${j.tls ? 'https' : 'http'}://${rinfo.address}:${j.port}`, name: j.name, host: j.host, version: j.version, fp: j.fp || null, seen: Date.now() }); } catch (_) { }
    });
    udp.on('error', () => { });
    udp.bind(DISCOVERY_PORT + 1, () => { try { udp.setBroadcast(true); } catch (_) { } query(); });
  } catch (_) { }
}
function query() { try { udp && udp.send(Buffer.from('ACDB?'), DISCOVERY_PORT, '255.255.255.255'); } catch (_) { } }
// v1.9: the server is reached over HTTPS with its own certificate; the station remembers ("pins") that
// certificate the first time and afterwards refuses any other server that answers on the network.
const fpHex = (f) => { f = String(f || ''); if (f.startsWith('sha256/')) return Buffer.from(f.slice(7), 'base64').toString('hex').toUpperCase(); return f.replace(/[^0-9a-f]/gi, '').toUpperCase(); };
const shortFp = (hex) => (String(hex || '').slice(0, 16).match(/.{1,4}/g) || []).join('-');
function ping(url, timeout = 2500) {
  return new Promise((resolve) => {
    try {
      const u = new URL(url.replace(/\/+$/, '') + '/api/ping');
      const lib = u.protocol === 'https:' ? https : http;
      const req = lib.get(u, { timeout, rejectUnauthorized: false, agent: false }, (res) => {
        const fp = u.protocol === 'https:' ? fpHex(res.socket.getPeerCertificate().fingerprint256) : null;
        let d = ''; res.on('data', c => d += c); res.on('end', () => {
          try { const j = JSON.parse(d); if (!(j.ok && j.data.app === 'ACDB')) return resolve(null); resolve({ ...j.data, cert: fp, mismatch: !!(fp && cfg.pin && fp !== cfg.pin) }); } catch (_) { resolve(null); }
        });
      });
      req.on('timeout', () => { req.destroy(); resolve(null); }); req.on('error', () => resolve(null));
    } catch (_) { resolve(null); }
  });
}
// an old address (http://…) is moved to HTTPS on the same computer and port
const toHttps = (url) => String(url || '').replace(/^http:\/\//, 'https://');
const serverOrigin = () => { try { return new URL(cfg.server).origin; } catch (_) { return null; } };
const isAllowedUrl = (url) => {
  try { const u = new URL(url); if (u.protocol === 'file:') return /\/renderer\/connect\.html$/.test(u.pathname.replace(/\\/g, '/'));
    if (STATION === 'admin') return u.origin === `http://127.0.0.1:${server ? server.port : DEFAULT_PORT}`;
    return u.origin === serverOrigin(); } catch (_) { return false; }
};

// ---------------- window ----------------
function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 920, minWidth: 1100, minHeight: 680, show: false, autoHideMenuBar: true, backgroundColor: '#f4f6f9',
    title: `${STATIONS[STATION]} — سیستم جامع کلینیک`, icon: path.join(__dirname, 'assets', `icon-${STATION}.png`),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false, spellcheck: false, devTools: DEVTOOLS, webSecurity: true, backgroundThrottling: true, v8CacheOptions: 'code', additionalArguments: ['--station=' + STATION] }
  });
  Menu.setApplicationMenu(null);
  const w = win;
  w.once('ready-to-show', () => { if (!w.isDestroyed()) { w.maximize(); w.show(); } });
  w.on('closed', () => { if (win === w) win = null; });
  w.webContents.on('render-process-gone', () => { if (!w.isDestroyed() && !quitting) w.webContents.reload(); });
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown' || w.isDestroyed()) return;
    if (input.key === 'F12' && DEVTOOLS) w.webContents.toggleDevTools();
    if (input.key === 'F5') w.webContents.reload();
    if (input.key === 'F11') w.setFullScreen(!w.isFullScreen());
  });
  // the window only ever shows the clinic server (and the local connect page); everything else is refused
  w.webContents.on('will-navigate', (e, url) => { if (!isAllowedUrl(url)) e.preventDefault(); });
  w.webContents.on('will-redirect', (e, url) => { if (!isAllowedUrl(url)) e.preventDefault(); });
  w.webContents.on('will-attach-webview', (e) => e.preventDefault());
  w.webContents.setWindowOpenHandler(({ url }) => {
    // the queue display (TV) opens in its own window; other links in the browser
    if (/\/display\.html/.test(url) && isAllowedUrl(url)) return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, backgroundColor: '#0b1220', icon: path.join(__dirname, 'assets', `icon-${STATION}.png`), webPreferences: { devTools: DEVTOOLS, nodeIntegration: false, contextIsolation: true } } };
    if (/^https:\/\//.test(url) || /^http:\/\/(wa\.me|api\.whatsapp\.com)\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  w.webContents.on('did-fail-load', (_e, code, desc, url, isMain) => {
    if (!isMain || w.isDestroyed() || STATION === 'admin' || String(url).startsWith('file:') || code === -3) return;
    showConnect(code <= -200 && code > -300 ? 'شناسه امنیتی سرور با سروری که این کمپیوتر می‌شناسد فرق دارد. اگر کمپیوتر مدیر دوباره نصب شده، «اعتماد به سرور جدید» را بزنید؛ در غیر آن به مدیر خبر دهید.' : 'اتصال به سرور ممکن نشد: ' + desc, true);
  });
  win.on('page-title-updated', (e) => e.preventDefault());
  if (process.env.ACDB_SHOT) {   // automated smoke test: save a screenshot after the page loads, then quit
    win.webContents.on('did-finish-load', () => setTimeout(async () => {
      try { fs.writeFileSync(process.env.ACDB_SHOT, (await w.webContents.capturePage()).toPNG()); } catch (e) { console.error(e); }
      w.__closing = true; app.quit();
    }, Number(process.env.ACDB_SHOT_DELAY || 3000)));
  }
  w.on('close', async (e) => {
    if (STATION !== 'admin' || w.__closing || quitting) return;
    e.preventDefault();
    const r = await dialog.showMessageBox(w, { type: 'warning', buttons: ['بستن برنامه', 'انصراف'], defaultId: 1, cancelId: 1, title: 'بستن سرور',
      message: 'این کمپیوتر سرور کلینیک است.', detail: 'با بستن این برنامه، همه ایستگاه‌ها (پذیرش، داکتر، دواخانه، لابراتوار، انبار) قطع می‌شوند. ادامه می‌دهید؟' });
    if (r.response === 0 && !w.isDestroyed()) { w.__closing = true; w.close(); }
  });
}
function showConnect(msg, changed) {
  if (!alive()) return;
  startDiscovery(); query();
  win.loadFile(path.join(__dirname, 'renderer', 'connect.html'), { query: { station: STATION, msg: msg || '', server: cfg.server || '', changed: changed ? '1' : '', pin: cfg.pin ? shortFp(cfg.pin) : '' } });
}
async function openStation() {
  if (!alive()) return;
  if (STATION === 'admin') return win.loadURL(`http://127.0.0.1:${server.port}/?station=admin`);
  if (cfg.server) {
    // stations of v1.8 and older saved an http:// address
    let p = await ping(toHttps(cfg.server)); if (p && toHttps(cfg.server) !== cfg.server) { cfg.server = toHttps(cfg.server); saveCfg(); }
    if (p && p.mismatch) return showConnect('شناسه امنیتی سرور (' + shortFp(p.cert) + ') با سروری که این کمپیوتر می‌شناسد (' + shortFp(cfg.pin) + ') فرق دارد. اگر کمپیوتر مدیر دوباره نصب شده، «اعتماد به سرور جدید» را بزنید؛ در غیر آن به مدیر خبر دهید.', true);
    if (p) { if (!cfg.pin && p.cert) { cfg.pin = p.cert; saveCfg(); } return alive() && win.loadURL(`${cfg.server.replace(/\/+$/, '')}/?station=${STATION}`); }
  }
  // try to find the server automatically for a few seconds (only a server with the remembered certificate, if any)
  startDiscovery();
  for (let i = 0; i < 8; i++) {
    query(); await new Promise(r => setTimeout(r, 500));
    for (const s of found.values()) {
      const p = await ping(s.url); if (!p || p.mismatch) continue;
      if (!cfg.pin) continue;   // a first connection is chosen by a person on the connect screen, never automatically
      cfg.server = s.url; saveCfg(); return alive() && win.loadURL(`${s.url}/?station=${STATION}`);
    }
  }
  showConnect(cfg.server ? 'سرور قبلی (' + cfg.server + ') پاسخ نمی‌دهد. کمپیوتر مدیر روشن است؟' : '');
}

// ---------------- IPC for the page ----------------
function registerIpc() {
  const fromApp = (e) => isAllowedUrl((e.senderFrame && e.senderFrame.url) || '');
  const fromConnect = (e) => { try { return new URL((e.senderFrame && e.senderFrame.url) || '').protocol === 'file:'; } catch (_) { return false; } };
  const guard = (check, fn) => (e, ...a) => { if (!check(e)) throw new Error('not allowed'); return fn(e, ...a); };
  const H = (name, check, fn) => ipcMain.handle(name, guard(check, fn));
  H('native:info', fromApp, () => ({ station: STATION, version: app.getVersion(), server: cfg.server || null, isServer: STATION === 'admin', hostname: os.hostname(), server_fp: cfg.pin ? shortFp(cfg.pin) : null }));
  H('native:printers', fromApp, async (e) => { try { return await e.sender.getPrintersAsync(); } catch (_) { return []; } });
  H('native:print', fromApp, (e, o = {}) => new Promise((resolve) => {
    const opts = { silent: !!o.silent, printBackground: true, margins: { marginType: 'none' } };
    if (o.deviceName) opts.deviceName = o.deviceName;
    if (o.pageSize) opts.pageSize = o.pageSize;
    e.sender.print(opts, (success, reason) => resolve({ success, reason }));
  }));
  H('native:pdf', fromApp, async (e, o = {}) => {
    const r = await dialog.showSaveDialog(BrowserWindow.fromWebContents(e.sender) || undefined, { defaultPath: String(o.name || 'document').replace(/[\\/:*?"<>|]+/g, ' ') + '.pdf', filters: [{ name: 'PDF', extensions: ['pdf'] }] });
    if (r.canceled || !r.filePath) return null;
    const pdf = await e.sender.printToPDF({ pageSize: o.pageSize || 'A4', printBackground: true, margins: { marginType: 'none' }, preferCSSPageSize: true });
    fs.writeFileSync(r.filePath, pdf); shell.openPath(r.filePath); return r.filePath;
  });
  H('native:changeServer', fromApp, () => { showConnect(''); return true; });
  H('native:openData', fromApp, () => { if (STATION === 'admin') shell.openPath(dataDir()); return STATION === 'admin' ? dataDir() : null; });
  H('native:discover', fromConnect, async () => { startDiscovery(); query(); await new Promise(r => setTimeout(r, 1200)); return [...found.values()].filter(s => Date.now() - s.seen < 15000); });
  // connect is allowed only from the local connect screen, where a person typed or picked the server
  H('native:connect', fromConnect, async (_e, url, opts = {}) => {
    let u = String(url || '').trim(); if (!u) throw new Error('آدرس سرور را وارد کنید');
    if (!/^https?:\/\//.test(u)) u = 'https://' + u;
    if (!/:\d+/.test(u.replace(/^https?:\/\//, ''))) u = u.replace(/\/+$/, '') + ':' + DEFAULT_PORT;
    u = toHttps(u);
    const p = await ping(u, 4000);
    if (!p) throw new Error('سرور در این آدرس پیدا نشد: ' + u);
    if (p.mismatch && !opts.trustNew) { const e = new Error('شناسه امنیتی این سرور (' + shortFp(p.cert) + ') با سرور قبلی (' + shortFp(cfg.pin) + ') فرق دارد.'); throw e; }
    if (!p.cert) throw new Error('این سرور اتصال امن (HTTPS) ندارد. برنامه مدیر را به نسخه 1.9 به‌روز کنید.');
    cfg.server = u.replace(/\/+$/, ''); cfg.pin = p.cert; saveCfg();
    if (alive()) win.loadURL(`${cfg.server}/?station=${STATION}`);
    return { ...p, fp: shortFp(p.cert) };
  });
}

app.whenReady().then(async () => {
  if (!gotLock) return;
  loadCfg();
  registerIpc();
  session.defaultSession.setCertificateVerifyProc((req, cb) => {
    let host = null; try { host = new URL(cfg.server).hostname; } catch (_) { }
    if (!host || req.hostname !== host) return cb(-3);              // not the clinic server: the normal checks
    const fp = fpHex(req.certificate && req.certificate.fingerprint);
    cb(cfg.pin && fp === cfg.pin ? 0 : -2);                          // the clinic server: only the remembered certificate
  });
  session.defaultSession.setPermissionRequestHandler((wc, permission, cb) => cb(['notifications', 'fullscreen', 'clipboard-sanitized-write'].includes(permission)));
  createWindow();
  if (STATION === 'admin') {
    try {
      const { createServer } = require('./server');
      server = await createServer({ dataDir: dataDir(), port: Number(cfg.port || process.env.ACDB_PORT || DEFAULT_PORT), wasmPath: wasmPath(), staticDir: path.join(__dirname, 'renderer'), version: app.getVersion() });
    } catch (e) {
      dialog.showErrorBox('خطای سرور کلینیک', (e.code === 'EADDRINUSE' ? `پورت ${cfg.port || DEFAULT_PORT} مشغول است. احتمالاً برنامه مدیر دو بار باز شده.\n\n` : '') + String(e && e.stack || e));
      quitting = true; app.exit(1); return;
    }
  }
  await openStation();
});
// closing the last window ends the program completely (the server is stopped and the database saved) —
// nothing is left running in the background, so the next start is always clean
async function shutdown() {
  if (quitting && shutdown.done) return; quitting = true; shutdown.done = true;
  try { server && server.db && server.db.saveNow(); } catch (e) { logError(e); }
  try { if (server) await Promise.race([server.close(), new Promise(r => setTimeout(r, 1500))]); } catch (e) { logError(e); }
  try { udp && udp.close(); } catch (_) { }
  app.exit(0);
}
app.on('window-all-closed', () => { shutdown(); });
app.on('before-quit', () => { quitting = true; try { server && server.db && server.db.saveNow(); } catch (_) { } });
