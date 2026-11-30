const { app, BrowserWindow, ipcMain, session, dialog, Menu, shell, Tray } = require('electron');
const path = require('path');
const fs = require('fs');
const http = require('http');
const https = require('https');
const { URL } = require('url');

let mainWindow;
let tray = null;
const downloadsMap = new Map();
const pauseFlags = new Map();

const BLOCKED_HOSTS = [
  'doubleclick.net', 'adservice.google.com', 'googlesyndication.com',
  'googleadservices.com', 'google-analytics.com', 'googletagmanager.com',
  'googletagservices.com', 'taboola.com', 'outbrain.com', 'criteo.com',
  'scorecardresearch.com', 'quantserve.com', 'pubmatic.com', 'rubiconproject.com',
  'openx.net', 'amazon-adsystem.com', 'media.net', 'moatads.com',
  'connect.facebook.net', 'pixel.facebook.com', 'ads-twitter.com',
  'hotjar.com', 'mixpanel.com', 'appsflyer.com', 'propellerads.com',
  'popads.net', 'adsterra.com', '2mdn.net', 'doubleverify.com'
];

let settings = {
  shieldsEnabled: true,
  httpsOnly: true,
  block3pCookies: true,
  vpnProxyMode: false,
  searchEngine: 'brave',
  adsBlocked: 0,
  httpsUpgrades: 0
};

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 620,
    title: 'Shersha Browser',
    icon: path.join(__dirname, 'assets', 'icon.png'),
    backgroundColor: '#0F111A',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true
    }
  });

  mainWindow.loadFile('index.html');
  setupPrivacyEngine();
}

function setupPrivacyEngine() {
  const ses = session.defaultSession;

  // Ad & Tracker Blocker + HTTPS Upgrade
  ses.webRequest.onBeforeRequest({ urls: ['*://*/*'] }, (details, callback) => {
    const u = details.url.toLowerCase();
    if (settings.shieldsEnabled) {
      const blocked = BLOCKED_HOSTS.some(h => u.includes(h)) ||
        u.includes('/ads/') || u.includes('/pagead/') || u.includes('adsystem');
      if (blocked) {
        settings.adsBlocked++;
        if (mainWindow) mainWindow.webContents.send('stats-update', settings);
        return callback({ cancel: true });
      }
    }
    if (settings.httpsOnly && u.startsWith('http://') && !u.includes('localhost') && !u.includes('127.0.0.1')) {
      settings.httpsUpgrades++;
      if (mainWindow) mainWindow.webContents.send('stats-update', settings);
      return callback({ redirectURL: details.url.replace('http://', 'https://') });
    }
    callback({});
  });

  // Camera, Mic & Notification permissions for Online Classes & Portals
  ses.setPermissionRequestHandler((webContents, permission, callback) => {
    const allowed = ['media', 'mediaKeySystem', 'notifications', 'fullscreen', 'clipboard-read'];
    callback(allowed.includes(permission));
  });

  // Intercept browser downloads into our 8x Parallel Turbo Downloader
  ses.on('will-download', (event, item) => {
    event.preventDefault();
    const url = item.getURL();
    const filename = item.getFilename() || `Shersha_${Date.now()}`;
    startTurboDownload({ url, filename, userAgent: mainWindow.webContents.getUserAgent() });
  });
}

// Right-click context menu for <webview> (Save Picture, Open in New Tab, Copy Link)
app.on('web-contents-created', (_, contents) => {
  if (contents.getType() === 'webview') {
    contents.on('context-menu', (e, params) => {
      const template = [];
      if (params.mediaType === 'image' && params.srcURL) {
        template.push({
          label: 'Save Picture to Downloads',
          click: () => {
            const fname = path.basename(new URL(params.srcURL).pathname) || `Shersha_Img_${Date.now()}.jpg`;
            startTurboDownload({ url: params.srcURL, filename: fname });
          }
        });
      }
      if (params.linkURL) {
        template.push({
          label: 'Open Link in New Tab',
          click: () => mainWindow.webContents.send('open-new-tab', params.linkURL)
        });
      }
      if (params.isEditable || params.selectionText) {
        template.push({ role: 'copy' }, { role: 'paste' });
      }
      if (template.length > 0) {
        Menu.buildFromTemplate(template).popup({ window: mainWindow });
      }
    });
  }
});

// YouTube InnerTube 4K/8K/1080p/720p/Audio Extractor
async function fetchYouTubeStreams(videoId) {
  const clients = [
    {
      id: '5', ver: '19.29.1',
      ua: 'com.google.ios.youtube/19.29.1 (iPhone16,2; U; CPU iOS 17_5_1 like Mac OS X)',
      payload: { context: { client: { clientName: 'IOS', clientVersion: '19.29.1', deviceMake: 'Apple', deviceModel: 'iPhone16,2', osName: 'iPhone', osVersion: '17.5.1.21F90', hl: 'en', gl: 'IN' } }, videoId }
    },
    {
      id: '28', ver: '1.56.21',
      ua: 'com.google.android.apps.youtube.vr.oculus/1.56.21 (Linux; U; Android 12; en_IN; Quest 3; Build/SQ3A.220605.009.A1)',
      payload: { context: { client: { clientName: 'ANDROID_VR', clientVersion: '1.56.21', deviceMake: 'Oculus', deviceModel: 'Quest 3', osName: 'Android', osVersion: '12', hl: 'en', gl: 'IN' } }, videoId }
    }
  ];

  for (const c of clients) {
    try {
      const res = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': c.ua,
          'X-YouTube-Client-Name': c.id,
          'X-YouTube-Client-Version': c.ver,
          'Origin': 'https://www.youtube.com'
        },
        body: JSON.stringify(c.payload)
      });
      if (!res.ok) continue;
      const json = await res.json();
      const streaming = json.streamingData;
      if (!streaming) continue;

      const out = [];
      for (const f of (streaming.formats || [])) {
        if (f.url) {
          const mb = f.contentLength ? ` • ${(Number(f.contentLength) / 1048576).toFixed(1)} MB` : '';
          out.push({ url: f.url, quality: `${f.qualityLabel || '360p'} (Video+Audio${mb})`, ext: 'mp4', userAgent: c.ua });
        }
      }
      let addedAudio = false;
      const seen = new Set();
      for (const f of (streaming.adaptiveFormats || [])) {
        if (!f.url) continue;
        const mime = f.mimeType || '';
        const mb = f.contentLength ? ` • ${(Number(f.contentLength) / 1048576).toFixed(1)} MB` : '';
        if (mime.startsWith('video/mp4') || mime.startsWith('video/webm')) {
          const ext = mime.startsWith('video/webm') ? 'webm' : 'mp4';
          const q = f.qualityLabel || '';
          const h = f.height || 0;
          const tag = h >= 4320 ? `8K UHD (${q})` : h >= 2160 ? `4K UHD (${q})` : h >= 1440 ? `2K QHD (${q})` : h >= 1080 ? `Full HD (${q})` : q;
          if (q && !seen.has(`${q}-${ext}`)) {
            seen.add(`${q}-${ext}`);
            out.push({ url: f.url, quality: `${tag}${mb}`, ext, userAgent: c.ua });
          }
        } else if (!addedAudio && mime.startsWith('audio/mp4')) {
          addedAudio = true;
          out.push({ url: f.url, quality: `Audio Only (M4A${mb})`, ext: 'm4a', userAgent: c.ua });
        }
      }
      if (out.length > 0) return out;
    } catch (_) {}
  }
  return [];
}

// 8x Parallel Segmented + Direct-to-Disk Downloader with Pause/Resume
function startTurboDownload({ url, filename, userAgent }) {
  const id = String(Date.now());
  pauseFlags.set(id, false);
  const dlDir = app.getPath('downloads');
  const rec = {
    id, url, title: filename, filePath: path.join(dlDir, filename),
    status: 'Connecting (8x Turbo)…', progress: 0, bytesDownloaded: 0, totalBytes: 0,
    isPaused: false, isDone: false, userAgent: userAgent || 'Mozilla/5.0'
  };
  downloadsMap.set(id, rec);
  emitDownloads();
  runDownload(rec, 0);
}

function emitDownloads() {
  if (mainWindow) mainWindow.webContents.send('downloads-update', Array.from(downloadsMap.values()));
}

async function runDownload(rec, resumeFrom) {
  try {
    const headers = { 'User-Agent': rec.userAgent, 'Range': resumeFrom > 0 ? `bytes=${resumeFrom}-` : 'bytes=0-0' };
    const probe = await fetch(rec.url, { headers, redirect: 'follow' });
    if (!probe.ok && probe.status !== 206) throw new Error(`HTTP ${probe.status}`);

    if (resumeFrom === 0) {
      const disp = probe.headers.get('content-disposition') || '';
      const m = disp.match(/filename\*?=(?:UTF-8'')?["']?([^"';\r\n]+)/i);
      if (m && m[1]) {
        rec.title = decodeURIComponent(m[1].trim()).replace(/[^a-zA-Z0-9._ -]/g, '_');
        rec.filePath = path.join(app.getPath('downloads'), rec.title);
      }
    }

    const cr = probe.headers.get('content-range') || '';
    const rm = cr.match(/\/(\d+)/);
    const total = rm ? Number(rm[1]) : Number(probe.headers.get('content-length') || 0);
    rec.totalBytes = total;
    const supportsRange = probe.status === 206 || (probe.headers.get('accept-ranges') || '').includes('bytes');
    if (probe.body) probe.body.cancel().catch(() => {});

    if (resumeFrom === 0 && supportsRange && total > 4 * 1024 * 1024) {
      await run8xParallel(rec, total);
    } else {
      await runSingleStream(rec, resumeFrom);
    }
  } catch (err) {
    rec.isPaused = true;
    rec.status = `Paused/Error (${err.message})`;
    emitDownloads();
  }
}

async function run8xParallel(rec, total) {
  const threads = 8;
  const partSize = Math.floor(total / threads);
  const fd = fs.openSync(rec.filePath, 'w');
  let downloaded = 0;
  let lastBytes = 0;
  let lastTime = Date.now();

  const timer = setInterval(() => {
    const now = Date.now();
    const sec = Math.max(0.1, (now - lastTime) / 1000);
    const spd = ((downloaded - lastBytes) / 1048576) / sec;
    lastBytes = downloaded;
    lastTime = now;
    rec.bytesDownloaded = downloaded;
    rec.progress = Math.min(99, Math.floor((downloaded * 100) / total));
    rec.status = `${rec.progress}% • ${(downloaded / 1048576).toFixed(1)} / ${(total / 1048576).toFixed(1)} MB • ${spd.toFixed(1)} MB/s [8x Parallel]`;
    emitDownloads();
  }, 800);

  try {
    await Promise.all(Array.from({ length: threads }, async (_, i) => {
      const start = i * partSize;
      const end = i === threads - 1 ? total - 1 : start + partSize - 1;
      const res = await fetch(rec.url, { headers: { 'User-Agent': rec.userAgent, 'Range': `bytes=${start}-${end}` } });
      const reader = res.body.getReader();
      let offset = start;
      while (true) {
        if (pauseFlags.get(rec.id)) { reader.cancel(); return; }
        const { done, value } = await reader.read();
        if (done) break;
        fs.writeSync(fd, value, 0, value.length, offset);
        offset += value.length;
        downloaded += value.length;
      }
    }));
  } finally {
    clearInterval(timer);
    fs.closeSync(fd);
  }

  if (pauseFlags.get(rec.id)) {
    rec.isPaused = true;
    rec.status = `Paused (${rec.progress}% • ${(downloaded / 1048576).toFixed(1)} MB)`;
  } else {
    rec.isDone = true;
    rec.progress = 100;
    rec.bytesDownloaded = total;
    rec.status = `Saved in Downloads (${(total / 1048576).toFixed(1)} MB)`;
  }
  emitDownloads();
}

async function runSingleStream(rec, resumeFrom) {
  const headers = { 'User-Agent': rec.userAgent };
  if (resumeFrom > 0) headers['Range'] = `bytes=${resumeFrom}-`;
  const res = await fetch(rec.url, { headers });
  const ws = fs.createWriteStream(rec.filePath, { flags: resumeFrom > 0 && res.status === 206 ? 'a' : 'w', highWaterMark: 2 * 1024 * 1024 });
  const reader = res.body.getReader();
  let downloaded = resumeFrom > 0 && res.status === 206 ? resumeFrom : 0;
  let lastTime = Date.now();
  let lastBytes = downloaded;

  while (true) {
    if (pauseFlags.get(rec.id)) {
      reader.cancel();
      ws.end();
      rec.isPaused = true;
      rec.bytesDownloaded = downloaded;
      rec.status = `Paused (${(downloaded / 1048576).toFixed(1)} MB)`;
      emitDownloads();
      return;
    }
    const { done, value } = await reader.read();
    if (done) break;
    ws.write(Buffer.from(value));
    downloaded += value.length;
    const now = Date.now();
    if (now - lastTime >= 800) {
      const spd = ((downloaded - lastBytes) / 1048576) / ((now - lastTime) / 1000);
      lastTime = now; lastBytes = downloaded;
      rec.bytesDownloaded = downloaded;
      rec.progress = rec.totalBytes > 0 ? Math.min(99, Math.floor((downloaded * 100) / rec.totalBytes)) : 0;
      rec.status = `${rec.progress}% • ${(downloaded / 1048576).toFixed(1)} MB • ${spd.toFixed(1)} MB/s [2MB Stream]`;
      emitDownloads();
    }
  }
  ws.end();
  rec.isDone = true;
  rec.progress = 100;
  rec.bytesDownloaded = downloaded;
  rec.status = `Saved in Downloads (${(downloaded / 1048576).toFixed(1)} MB)`;
  emitDownloads();
}

// IPC Handlers
ipcMain.handle('yt-streams', (_, videoId) => fetchYouTubeStreams(videoId));
ipcMain.handle('start-download', (_, opts) => startTurboDownload(opts));
ipcMain.handle('pause-download', (_, id) => {
  pauseFlags.set(id, true);
  const r = downloadsMap.get(id);
  if (r) { r.isPaused = true; emitDownloads(); }
});
ipcMain.handle('resume-download', (_, id) => {
  const r = downloadsMap.get(id);
  if (r) { pauseFlags.set(id, false); r.isPaused = false; emitDownloads(); runDownload(r, r.bytesDownloaded); }
});
ipcMain.handle('open-file', (_, p) => shell.openPath(p));
ipcMain.handle('open-downloads-folder', () => shell.openPath(app.getPath('downloads')));
ipcMain.handle('get-settings', () => settings);
ipcMain.handle('update-settings', (_, s) => { Object.assign(settings, s); return settings; });
ipcMain.handle('shred-data', async () => {
  await session.defaultSession.clearStorageData();
  await session.defaultSession.clearCache();
  return true;
});
ipcMain.handle('print-pdf', async (_, title) => {
  const { filePath } = await dialog.showSaveDialog(mainWindow, {
    defaultPath: path.join(app.getPath('downloads'), `${title || 'Shersha_Page'}.pdf`),
    filters: [{ name: 'PDF', extensions: ['pdf'] }]
  });
  if (filePath) {
    const pdf = await mainWindow.webContents.printToPDF({});
    fs.writeFileSync(filePath, pdf);
    return filePath;
  }
  return null;
});

app.whenReady().then(createWindow);
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
