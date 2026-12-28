const { app, BrowserWindow, ipcMain, session, dialog, Menu, shell, Tray, clipboard, powerSaveBlocker, desktopCapturer, nativeImage, webContents } = require('electron');

// Stability switches: prevent mid-video YouTube stalls, QUIC drops on Jio/Airtel & background throttling
try {
  app.commandLine.appendSwitch('disable-quic');
  app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
  app.commandLine.appendSwitch('disable-background-timer-throttling');
  app.commandLine.appendSwitch('disable-renderer-backgrounding');
  app.commandLine.appendSwitch('ignore-gpu-blocklist');
  app.commandLine.appendSwitch('enable-tcp-fast-open');
  app.commandLine.appendSwitch('enable-parallel-downloading');
  app.commandLine.appendSwitch('disk-cache-size', '536870912'); // 512MB SSD cache for SmartPDS 2.0 / NIC SPA bundles
  app.commandLine.appendSwitch('enable-gpu-rasterization');
  app.commandLine.appendSwitch('enable-zero-copy');
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
  if (process.platform === 'win32') {
    app.setAppUserModelId('com.shersha.browser.desktop');
  }
} catch (_) {}
const path = require('path');
const fs = require('fs');
const { URL } = require('url');
const crypto = require('crypto');
const http = require('http');
const os = require('os');

const CHROME_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const YT_SAFE_HOSTS = ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be', 'googlevideo.com', 'ytimg.com', 'ggpht.com', 'accounts.google.com', 'apis.google.com', 'gstatic.com', 'googleusercontent.com', 'googleapis.com'];
let shareServer = null;
let shareFiles = [];
let sharePort = 8787;
const configuredPartitions = new Set();

let mainWindow;
let tray = null;
const downloadsMap = new Map();
const pauseFlags = new Map();
const activeRunTokens = new Map();
let tokenSeq = 0;
const detectedMediaByWc = new Map();
const hlsInspectedUrls = new Set();
let vaultUnlocked = false;
const vaultConfiguredSessions = new Set();

function nextRunToken(id) {
  tokenSeq += 1;
  const tok = tokenSeq;
  activeRunTokens.set(id, tok);
  return tok;
}

function isRunValid(id, tok) {
  return activeRunTokens.get(id) === tok && !pauseFlags.get(id);
}

function classifyDownloadCategory(nameOrUrl) {
  const s = String(nameOrUrl || '').toLowerCase();
  if (/\.(mp4|webm|mkv|mov|m4v|avi|flv|ts|m3u8)(\?|#|$)/.test(s)) return 'video';
  if (/\.(mp3|m4a|aac|ogg|opus|wav)(\?|#|$)/.test(s)) return 'audio';
  if (/\.(pdf|doc|docx|xls|xlsx|ppt|pptx|txt|csv)(\?|#|$)/.test(s)) return 'docs';
  if (/\.(jpg|jpeg|png|webp|gif|bmp|svg)(\?|#|$)/.test(s)) return 'images';
  if (/\.(zip|rar|7z|tar|gz|apk|exe|msi)(\?|#|$)/.test(s)) return 'zip';
  return 'video';
}

function vaultFilePath() {
  return path.join(app.getPath('userData'), 'vault.json');
}

function loadVaultData() {
  try {
    const fp = vaultFilePath();
    if (fs.existsSync(fp)) {
      return JSON.parse(fs.readFileSync(fp, 'utf8'));
    }
  } catch (_) {}
  return { pinHash: '', salt: '', history: [] };
}

function saveVaultData(data) {
  try {
    fs.writeFileSync(vaultFilePath(), JSON.stringify(data, null, 2), 'utf8');
  } catch (_) {}
}

function hashVaultPin(pin, salt) {
  return crypto.createHash('sha256').update(`${salt}:${String(pin || '')}`).digest('hex');
}

function compareSemver(a, b) {
  const pa = String(a || '0.0.0').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  const pb = String(b || '0.0.0').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const x = pa[i] || 0;
    const y = pb[i] || 0;
    if (x > y) return 1;
    if (x < y) return -1;
  }
  return 0;
}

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

const VIDEO_EXT_RE = /\.(mp4|webm|mkv|mov|m4v|avi|flv)(\?|$|#)/i;
const AUDIO_EXT_RE = /\.(mp3|m4a|aac|ogg|opus|wav)(\?|$|#)/i;
const HLS_EXT_RE = /\.(m3u8)(\?|$|#)/i;
const DASH_EXT_RE = /\.(mpd)(\?|$|#)/i;
const SKIP_SEG_RE = /\.(ts|m4s|cmfv|cmfa)(\?|$|#)/i;
const JUNK_MEDIA_RE = /(\/init\.mp4|\.(html|htm|json|xml|txt|js|css)(\?|#|$))/i;
const DRM_KEY_RE = /(SAMPLE-AES|cbcs|widevine|fairplay|playready|com\.apple\.streamingkeydelivery)/i;

let settings = {
  shieldsEnabled: true,
  unlockRightClickCopy: true,
  httpsOnly: true,
  block3pCookies: false,
  vpnProxyMode: false,
  smartClipboardDetect: true,
  parallelThreads: 16,
  autoResumeOnline: true,
  autoDownloadUpdates: true,
  restoreSession: true,
  autoCaptureForm: true,
  doNotTrack: true,
  accentColor: '#FF5500',
  themePreset: 'quantum_cyber',
  nightMode: false,
  nightWarmth: 28,
  nightDim: 18,
  nightDarkWebsites: true,
  captchaHelper: true,
  customDns: 'default',
  customDnsUrl: '',
  homePage: 'home',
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
    icon: path.join(__dirname, 'assets', process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
    backgroundColor: '#0F111A',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
      backgroundThrottling: false
    }
  });

  try {
    const ic = nativeImage.createFromPath(path.join(__dirname, 'assets', process.platform === 'win32' ? 'icon.ico' : 'icon.png'));
    if (!ic.isEmpty()) mainWindow.setIcon(ic);
  } catch (_) {}
  mainWindow.loadFile('index.html');
  setupPrivacyEngine(session.defaultSession);
  setupPrivacyEngine(session.fromPartition('persist:shersha_main'));
  setupPrivacyEngine(session.fromPartition('temp:vault'));
}

function getHeader(headers, name) {
  if (!headers) return '';
  const target = name.toLowerCase();
  for (const k of Object.keys(headers)) {
    if (k.toLowerCase() === target) {
      const v = headers[k];
      return Array.isArray(v) ? (v[0] || '') : String(v || '');
    }
  }
  return '';
}

function qualityFromHeight(h, fallback = '') {
  const n = Number(h) || 0;
  if (n >= 4320) return `8K UHD (${n}p)`;
  if (n >= 2160) return `4K UHD (${n}p)`;
  if (n >= 1440) return `2K QHD (${n}p)`;
  if (n >= 1080) return `Full HD (${n}p)`;
  if (n >= 720) return `HD (${n}p)`;
  if (n >= 480) return `SD (${n}p)`;
  if (n >= 360) return `${n}p`;
  if (n >= 240) return `${n}p`;
  if (n > 0) return `${n}p`;
  return fallback || 'Auto';
}

function inferQualityFromUrl(urlStr) {
  const m = String(urlStr || '').match(/(?:^|[^0-9])(4320|2160|1440|1080|720|540|480|360|240|144)p?(?:[^0-9]|$)/i);
  if (m && m[1]) return qualityFromHeight(Number(m[1]));
  if (/4k|uhd/i.test(urlStr)) return '4K UHD';
  if (/fhd|fullhd/i.test(urlStr)) return 'Full HD (1080p)';
  if (/hd/i.test(urlStr)) return 'HD';
  return 'Auto';
}

function heightScore(item) {
  const m = String(item.quality || '').match(/(\d{3,4})p/);
  if (m) return Number(m[1]);
  if (/8K/i.test(item.quality)) return 4320;
  if (/4K/i.test(item.quality)) return 2160;
  if (/2K/i.test(item.quality)) return 1440;
  return Number(item.sizeBytes || 0) > 0 ? 10 : 0;
}

function cleanMediaTitle(urlStr, pageTitle, ext, quality) {
  try {
    const parsed = new URL(urlStr);
    let base = path.basename(parsed.pathname || '').replace(/\.[^.]+$/, '');
    base = decodeURIComponent(base).replace(/[^a-zA-Z0-9._ -]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!base || base.length < 4 || /^(index|master|playlist|video|stream|media|chunklist|manifest|playback)$/i.test(base)) {
      base = (pageTitle || 'Shersha Video').replace(/[^a-zA-Z0-9._ -]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
    }
    if (!base) base = 'Shersha_Video';
    return base.slice(0, 64);
  } catch (_) {
    return (pageTitle || `Shersha_${quality || 'Media'}.${ext || 'mp4'}`).slice(0, 64);
  }
}

function addDetectedMedia(wcId, item) {
  if (!wcId || !item || !item.url) return;
  if (!/^https?:\/\//i.test(item.url)) return;
  if (item.url.includes('googlevideo.com/videoplayback')) return; // Handled cleanly by YouTube InnerTube extractor
  if (JUNK_MEDIA_RE.test(item.url)) return;

  let list = detectedMediaByWc.get(wcId) || [];
  const normUrl = item.url.split('#')[0];
  const existing = list.find(x => x.url === normUrl);
  if (existing) {
    if ((!existing.sizeBytes || existing.sizeBytes === 0) && item.sizeBytes > 0) existing.sizeBytes = item.sizeBytes;
    if ((existing.quality === 'Auto' || !existing.quality) && item.quality && item.quality !== 'Auto') existing.quality = item.quality;
    if (item.height && !existing.height) existing.height = item.height;
    if (item.bandwidth && !existing.bandwidth) existing.bandwidth = item.bandwidth;
  } else {
    item.url = normUrl;
    item.id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    item.detectedAt = Date.now();
    list.push(item);
    if (list.length > 60) {
      list = list.slice(list.length - 60);
    }
  }

  list.sort((a, b) => {
    const typeRank = (x) => (x.category === 'audio' ? 0 : x.isHls ? 2 : 1);
    if (typeRank(b) !== typeRank(a)) return typeRank(b) - typeRank(a);
    const hs = heightScore(b) - heightScore(a);
    if (hs !== 0) return hs;
    return (b.sizeBytes || 0) - (a.sizeBytes || 0);
  });

  detectedMediaByWc.set(wcId, list);
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('media-detected', { wcId, count: list.length, items: list });
  }
}

async function inspectHlsManifest(wcId, manifestUrl, meta) {
  const key = `${wcId}:${manifestUrl}`;
  if (hlsInspectedUrls.has(key)) return;
  hlsInspectedUrls.add(key);

  try {
    const headers = { 'User-Agent': meta.userAgent || 'Mozilla/5.0' };
    if (meta.referer) headers['Referer'] = meta.referer;
    const res = await fetch(manifestUrl, { headers, redirect: 'follow' });
    if (!res.ok) return;
    const text = await res.text();
    if (!text.includes('#EXTM3U')) return;

    // Skip DRM-encrypted playlists cleanly
    if (DRM_KEY_RE.test(text)) {
      return;
    }

    const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    const isMaster = lines.some(l => l.startsWith('#EXT-X-STREAM-INF:'));

    if (isMaster) {
      let foundVariants = 0;
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].startsWith('#EXT-X-STREAM-INF:')) {
          const info = lines[i];
          let nextUrl = '';
          for (let j = i + 1; j < lines.length; j++) {
            if (!lines[j].startsWith('#')) { nextUrl = lines[j]; break; }
          }
          if (!nextUrl) continue;
          const absUrl = new URL(nextUrl, manifestUrl).href;
          const resMatch = info.match(/RESOLUTION=(\d+)x(\d+)/i);
          const bwMatch = info.match(/BANDWIDTH=(\d+)/i);
          const audioGrp = info.match(/AUDIO="([^"]+)"/i);
          const hasSeparateAudio = !!(audioGrp && lines.some(l => l.startsWith('#EXT-X-MEDIA:') && l.includes('TYPE=AUDIO') && l.includes(`GROUP-ID="${audioGrp[1]}"`)));
          const w = resMatch ? Number(resMatch[1]) : 0;
          const h = resMatch ? Number(resMatch[2]) : 0;
          const bw = bwMatch ? Number(bwMatch[1]) : 0;
          const label = h > 0 ? qualityFromHeight(h) : (bw > 0 ? `${(bw / 1000000).toFixed(1)} Mbps` : 'HLS Stream');
          addDetectedMedia(wcId, {
            url: absUrl,
            title: meta.title || cleanMediaTitle(manifestUrl, meta.pageTitle, 'ts', label),
            quality: label,
            width: w,
            height: h,
            bandwidth: bw,
            ext: 'ts',
            category: 'hls',
            isHls: true,
            sizeBytes: 0,
            hasSeparateAudio,
            referer: meta.referer || '',
            userAgent: meta.userAgent || ''
          });
          foundVariants++;
        }
      }
      if (foundVariants > 0) {
        // Also keep master URL collapsed only if no variants found
        const cur = detectedMediaByWc.get(wcId) || [];
        const filtered = cur.filter(x => x.url !== manifestUrl);
        detectedMediaByWc.set(wcId, filtered);
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('media-detected', { wcId, count: filtered.length, items: filtered });
        }
      }
    } else {
      // Single media playlist
      const q = inferQualityFromUrl(manifestUrl);
      addDetectedMedia(wcId, {
        url: manifestUrl,
        title: meta.title || cleanMediaTitle(manifestUrl, meta.pageTitle, 'ts', q),
        quality: q === 'Auto' ? 'HLS Video' : q,
        ext: 'ts',
        category: 'hls',
        isHls: true,
        sizeBytes: 0,
        referer: meta.referer || '',
        userAgent: meta.userAgent || ''
      });
    }
  } catch (_) {}
}

function setupPrivacyEngine(sesRef) {
  const ses = sesRef || session.defaultSession;
  if (!ses || configuredPartitions.has(ses)) return;
  configuredPartitions.add(ses);

  // Set clean Chrome Desktop UA so YouTube & Google Login never drop/throttle
  try { ses.setUserAgent(CHROME_UA); } catch (_) {}
  // Pre-warm SmartPDS Bihar TCP/TLS socket pool for instant login & fast form submits
  try {
    if (typeof ses.preconnect === 'function') {
      ses.preconnect({ url: 'https://br.smartpds.nic.in', numSockets: 8 });
      ses.preconnect({ url: 'https://smartpds.nic.in', numSockets: 4 });
    }
  } catch (_) {}

  // Ad & Tracker Blocker + Safe HTTPS Upgrade (YouTube/Google-Safe)
  ses.webRequest.onBeforeRequest({ urls: ['*://*/*'] }, (details, callback) => {
    try {
      const rawUrl = details.url || '';
      const u = rawUrl.toLowerCase();
      let host = '';
      try { host = new URL(rawUrl).hostname.toLowerCase(); } catch (_) {}

      const isLocal = !host || host === 'localhost' || host === '127.0.0.1' ||
        host.startsWith('192.168.') || host.startsWith('10.') || host.endsWith('.local');
      if (isLocal) return callback({});

      let refHost = '';
      try { if (details.referrer) refHost = new URL(details.referrer).hostname.toLowerCase(); } catch (_) {}
      const isGov = host.endsWith('.gov.in') || host.endsWith('.nic.in') || refHost.endsWith('.gov.in') || refHost.endsWith('.nic.in');
      const isYtSafe = YT_SAFE_HOSTS.some(h => host === h || host.endsWith('.' + h) || refHost === h || refHost.endsWith('.' + h));
      if (isGov || isYtSafe) return callback({});

      if (settings.shieldsEnabled) {
        const blocked = BLOCKED_HOSTS.some(h => host === h || host.endsWith('.' + h)) ||
          /(\/pagead\/|\/ads\/banner|adsystem\.com)/i.test(u);
        if (blocked) {
          settings.adsBlocked++;
          if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('stats-update', settings);
          return callback({ cancel: true });
        }
      }
      if (settings.httpsOnly && u.startsWith('http://') && details.resourceType === 'mainFrame') {
        settings.httpsUpgrades++;
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('stats-update', settings);
        return callback({ redirectURL: rawUrl.replace(/^http:\/\//i, 'https://') });
      }
    } catch (_) {}
    callback({});
  });

  // 1DM-Style Universal Media Sniffer (All Websites)
  ses.webRequest.onHeadersReceived({ urls: ['*://*/*'] }, (details, callback) => {
    try {
      const wcId = details.webContentsId;
      if (!wcId || wcId <= 0 || details.statusCode < 200 || details.statusCode >= 300) {
        return callback({});
      }
      const rawUrl = details.url || '';
      const lowUrl = rawUrl.toLowerCase();
      if (lowUrl.includes('.nic.in') || lowUrl.includes('.gov.in')) return callback({});
      if (BLOCKED_HOSTS.some(h => lowUrl.includes(h))) return callback({});
      if (lowUrl.includes('googlevideo.com/videoplayback')) return callback({});
      if (SKIP_SEG_RE.test(lowUrl)) return callback({});
      if (JUNK_MEDIA_RE.test(lowUrl)) return callback({});

      const ctype = getHeader(details.responseHeaders, 'content-type').toLowerCase();
      const clenStr = getHeader(details.responseHeaders, 'content-length');
      const crange = getHeader(details.responseHeaders, 'content-range');
      let sizeBytes = 0;
      const crm = crange.match(/\/(\d+)/);
      if (crm && crm[1]) sizeBytes = Number(crm[1]);
      else if (clenStr) sizeBytes = Number(clenStr) || 0;

      const isHls = HLS_EXT_RE.test(lowUrl) || ctype.includes('mpegurl') || ctype.includes('x-mpegurl');
      const isDash = DASH_EXT_RE.test(lowUrl) || ctype.includes('dash+xml');
      const isVideoMime = ctype.startsWith('video/') || VIDEO_EXT_RE.test(lowUrl);
      const isAudioMime = (ctype.startsWith('audio/') || AUDIO_EXT_RE.test(lowUrl)) && !isVideoMime;

      if (!isHls && !isDash && !isVideoMime && !isAudioMime) {
        return callback({});
      }
      // Skip tiny tracking/beacon files
      if (isVideoMime && sizeBytes > 0 && sizeBytes < 100 * 1024 && !isHls) {
        return callback({});
      }
      if (isAudioMime && sizeBytes > 0 && sizeBytes < 40 * 1024) {
        return callback({});
      }

      const referer = details.referrer || '';
      const ua = mainWindow ? mainWindow.webContents.getUserAgent() : 'Mozilla/5.0';

      if (isHls) {
        inspectHlsManifest(wcId, rawUrl, { referer, userAgent: ua, pageTitle: '' });
      } else if (isDash) {
        addDetectedMedia(wcId, {
          url: rawUrl,
          title: cleanMediaTitle(rawUrl, 'DASH Stream', 'mpd', 'DASH'),
          quality: 'DASH Stream',
          ext: 'mpd',
          category: 'video',
          isHls: false,
          sizeBytes,
          referer,
          userAgent: ua
        });
      } else if (isVideoMime) {
        let ext = 'mp4';
        const em = lowUrl.match(VIDEO_EXT_RE);
        if (em && em[1]) ext = em[1].toLowerCase();
        else if (ctype.includes('webm')) ext = 'webm';
        else if (ctype.includes('x-matroska')) ext = 'mkv';
        else if (ctype.includes('quicktime')) ext = 'mov';
        const q = inferQualityFromUrl(rawUrl);
        addDetectedMedia(wcId, {
          url: rawUrl,
          title: cleanMediaTitle(rawUrl, 'Shersha Video', ext, q),
          quality: q,
          ext,
          category: 'video',
          isHls: false,
          sizeBytes,
          referer,
          userAgent: ua
        });
      } else if (isAudioMime) {
        let ext = 'mp3';
        const em = lowUrl.match(AUDIO_EXT_RE);
        if (em && em[1]) ext = em[1].toLowerCase();
        else if (ctype.includes('mp4') || ctype.includes('m4a')) ext = 'm4a';
        else if (ctype.includes('ogg')) ext = 'ogg';
        else if (ctype.includes('aac')) ext = 'aac';
        addDetectedMedia(wcId, {
          url: rawUrl,
          title: cleanMediaTitle(rawUrl, 'Shersha Audio', ext, 'Audio'),
          quality: 'Audio',
          ext,
          category: 'audio',
          isHls: false,
          sizeBytes,
          referer,
          userAgent: ua
        });
      }
    } catch (_) {}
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

const HIGHLIGHT_REQUIRED_JS = `(function(){
  try {
    document.querySelectorAll('.shersha-req-missing').forEach(function(el){
      el.classList.remove('shersha-req-missing');
      el.style.outline = '';
      el.style.boxShadow = '';
    });
    var nodes = Array.prototype.slice.call(document.querySelectorAll('[required],[aria-required="true"]'));
    var missing = [];
    nodes.forEach(function(el){
      if (!el || el.disabled) return;
      var r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0 && el.type !== 'file') return;
      var empty = false;
      var tag = (el.tagName || '').toLowerCase();
      var typ = (el.type || '').toLowerCase();
      if (typ === 'checkbox' || typ === 'radio') {
        empty = !el.checked;
      } else if (typ === 'file') {
        empty = !el.files || el.files.length === 0;
      } else if (tag === 'select') {
        empty = !el.value || el.value === '0' || /^select/i.test((el.options[el.selectedIndex]||{}).text || '');
      } else {
        empty = !(el.value || '').trim();
      }
      if (empty) missing.push(el);
    });
    missing.forEach(function(el){
      el.classList.add('shersha-req-missing');
      el.style.outline = '3px solid #f59e0b';
      el.style.boxShadow = '0 0 0 4px rgba(245,158,11,0.28)';
    });
    var old = document.getElementById('shersha-req-toast');
    if (old) old.remove();
    var bar = document.createElement('div');
    bar.id = 'shersha-req-toast';
    bar.style.cssText = 'position:fixed;top:16px;right:16px;z-index:2147483647;background:#0f172a;color:#fff;border:1px solid ' + (missing.length ? '#f59e0b' : '#10b981') + ';padding:12px 18px;border-radius:12px;font:600 13px system-ui,sans-serif;box-shadow:0 10px 28px rgba(0,0,0,.45);cursor:pointer;';
    bar.textContent = missing.length ? (missing.length + ' empty required field(s) highlighted (click to dismiss)') : 'All detected required fields look filled!';
    bar.onclick = function(){ bar.remove(); };
    document.body.appendChild(bar);
    if (missing.length > 0) {
      missing[0].scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    setTimeout(function(){ if (bar.parentNode) bar.remove(); }, 6000);
  } catch(e){}
})();`;

const CLEAR_HIGHLIGHT_JS = `(function(){
  document.querySelectorAll('.shersha-req-missing').forEach(function(el){
    el.classList.remove('shersha-req-missing');
    el.style.outline = '';
    el.style.boxShadow = '';
  });
  var old = document.getElementById('shersha-req-toast');
  if (old) old.remove();
})();`;

const SAVE_DRAFT_JS = `(function(){
  try {
    var key = 'shersha_draft_' + location.origin + location.pathname;
    var data = {};
    var count = 0;
    document.querySelectorAll('input,textarea,select').forEach(function(el, idx){
      var t = (el.type || '').toLowerCase();
      if (t === 'password' || t === 'file' || t === 'hidden' || t === 'submit' || t === 'button') return;
      var k = el.id || el.name || ('idx_' + idx);
      if (t === 'checkbox' || t === 'radio') {
        data[k] = { c: !!el.checked, t: t };
      } else {
        data[k] = { v: el.value || '', t: t };
      }
      count++;
    });
    localStorage.setItem(key, JSON.stringify(data));
    var b = document.createElement('div');
    b.style.cssText = 'position:fixed;top:16px;right:16px;z-index:2147483647;background:#064e3b;color:#fff;padding:10px 16px;border-radius:10px;font:600 13px system-ui,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.4);';
    b.textContent = 'Form draft saved (' + count + ' fields)';
    document.body.appendChild(b);
    setTimeout(function(){ b.remove(); }, 3000);
  } catch(e){}
})();`;

const RESTORE_DRAFT_JS = `(function(){
  try {
    var key = 'shersha_draft_' + location.origin + location.pathname;
    var raw = localStorage.getItem(key);
    if (!raw) { alert('No saved draft found for this page.'); return; }
    var data = JSON.parse(raw);
    var restored = 0;
    document.querySelectorAll('input,textarea,select').forEach(function(el, idx){
      var t = (el.type || '').toLowerCase();
      if (t === 'password' || t === 'file' || t === 'hidden' || t === 'submit' || t === 'button') return;
      var k = el.id || el.name || ('idx_' + idx);
      var item = data[k];
      if (!item) return;
      if (t === 'checkbox' || t === 'radio') {
        el.checked = !!item.c;
        el.dispatchEvent(new Event('change', { bubbles: true }));
      } else {
        el.value = item.v || '';
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }
      restored++;
    });
    var b = document.createElement('div');
    b.style.cssText = 'position:fixed;top:16px;right:16px;z-index:2147483647;background:#1e3a8a;color:#fff;padding:10px 16px;border-radius:10px;font:600 13px system-ui,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.4);';
    b.textContent = 'Draft restored (' + restored + ' fields)';
    document.body.appendChild(b);
    setTimeout(function(){ b.remove(); }, 3000);
  } catch(e){}
})();`;

function openImageCompressorWindow() {
  const win = new BrowserWindow({
    width: 560,
    height: 600,
    title: 'Shersha Image Compressor',
    backgroundColor: '#070914',
    autoHideMenuBar: true,
    webPreferences: { nodeIntegration: false, contextIsolation: true }
  });
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Shersha Image Compressor</title>
  <style>
    body{margin:0;padding:24px;font-family:system-ui,sans-serif;background:#070914;color:#e2e8f0;}
    .card{background:#0f172a;border:1px solid #334155;border-radius:16px;padding:20px;margin-bottom:14px;}
    h2{margin:0 0 6px;color:#38bdf8;font-size:20px;}
    p{margin:0 0 12px;color:#94a3b8;font-size:13px;}
    input[type=file]{width:100%;padding:10px;background:#1e293b;border-radius:10px;color:#e2e8f0;border:1px dashed #38bdf8;}
    .btns{display:flex;gap:8px;flex-wrap:wrap;margin:12px 0;}
    button{padding:9px 14px;border:0;border-radius:10px;font-weight:700;cursor:pointer;background:#1e293b;color:#fff;}
    button.active{background:#7c3aed;}
    button.primary{background:#10b981;width:100%;padding:12px;font-size:14px;margin-top:8px;}
    img{max-width:100%;max-height:200px;border-radius:10px;display:block;margin:10px auto;}
    .info{font-size:13px;color:#34d399;text-align:center;font-weight:600;}
  </style></head><body>
  <div class="card">
    <h2>Shersha Image Compressor</h2>
    <p>Resize & compress photos/documents to fit portal upload limits (JPG).</p>
    <input type="file" id="f" accept="image/*">
    <div class="btns">
      <button data-kb="50" class="active">50 KB</button>
      <button data-kb="100">100 KB</button>
      <button data-kb="200">200 KB</button>
      <button data-kb="500">500 KB</button>
    </div>
    <button class="primary" id="go">Compress &amp; Download JPG</button>
  </div>
  <div class="card" id="res" style="display:none;">
    <div class="info" id="info"></div>
    <img id="prev">
  </div>
  <script>
    let targetKb = 50;
    document.querySelectorAll('button[data-kb]').forEach(b => b.onclick = () => {
      document.querySelectorAll('button[data-kb]').forEach(x => x.classList.remove('active'));
      b.classList.add('active'); targetKb = Number(b.dataset.kb);
    });
    document.getElementById('go').onclick = () => {
      const file = document.getElementById('f').files[0];
      if (!file) return alert('Choose an image first.');
      const img = new Image();
      img.onload = () => {
        let scale = 1;
        const maxDim = targetKb <= 50 ? 900 : targetKb <= 100 ? 1200 : 1600;
        if (Math.max(img.width, img.height) > maxDim) scale = maxDim / Math.max(img.width, img.height);
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * scale);
        c.height = Math.round(img.height * scale);
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#fff'; ctx.fillRect(0,0,c.width,c.height);
        ctx.drawImage(img, 0, 0, c.width, c.height);
        let q = 0.9, dataUrl = c.toDataURL('image/jpeg', q);
        const maxBytes = targetKb * 1024;
        while (q > 0.12 && (dataUrl.length * 0.75) > maxBytes) {
          q -= 0.06;
          dataUrl = c.toDataURL('image/jpeg', q);
        }
        const outKb = ((dataUrl.length * 0.75) / 1024).toFixed(1);
        document.getElementById('res').style.display = 'block';
        document.getElementById('prev').src = dataUrl;
        document.getElementById('info').textContent = 'Original: ' + (file.size/1024).toFixed(1) + ' KB  ->  Compressed: ' + outKb + ' KB (' + c.width + 'x' + c.height + ')';
        const a = document.createElement('a');
        a.href = dataUrl;
        a.download = file.name.replace(/\.[^.]+$/, '') + '_' + targetKb + 'kb.jpg';
        a.click();
      };
      img.src = URL.createObjectURL(file);
    };
  </script></body></html>`;
  win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
}

const UNLOCK_RIGHT_CLICK_COPY_JS = "(function(){try{function u(doc,win){if(!doc)return;var id='shersha-unlock-copy-css';if(!doc.getElementById(id)){var s=doc.createElement('style');s.id=id;s.textContent='*,*::before,*::after{-webkit-user-select:text!important;-moz-user-select:text!important;-ms-user-select:text!important;user-select:text!important;-webkit-touch-callout:default!important;}';(doc.head||doc.documentElement).appendChild(s);}var evs=['oncontextmenu','onselectstart','oncopy','oncut','ondragstart','onmousedown'];function cl(el){if(!el)return;evs.forEach(function(k){try{el[k]=null;}catch(e){}try{if(el.removeAttribute)el.removeAttribute(k);}catch(e){}});}cl(win);cl(doc);cl(doc.documentElement);cl(doc.body);if(doc.querySelectorAll){doc.querySelectorAll('[oncontextmenu],[onselectstart],[oncopy],[oncut],[ondragstart]').forEach(cl);}if(win&&!win.__shershaUnlockActive){win.__shershaUnlockActive=true;['contextmenu','selectstart','copy','cut','dragstart'].forEach(function(t){win.addEventListener(t,function(e){e.stopPropagation();},true);});['mousedown','mouseup'].forEach(function(t){win.addEventListener(t,function(e){if(e.button===2)e.stopPropagation();},true);});win.addEventListener('keydown',function(e){var kl=(e.key||'').toLowerCase();if(e.key==='F12'||((e.ctrlKey||e.metaKey)&&e.shiftKey&&['i','j','c'].indexOf(kl)!==-1)||((e.ctrlKey||e.metaKey)&&['c','x','a','u'].indexOf(kl)!==-1)){e.stopPropagation();}},true);try{if(doc.body){new MutationObserver(function(ms){ms.forEach(function(m){if(m.addedNodes){m.addedNodes.forEach(function(n){if(n&&n.nodeType===1){cl(n);if(n.querySelectorAll)n.querySelectorAll('[oncontextmenu],[onselectstart],[oncopy]').forEach(cl);}});}});}).observe(doc.body,{childList:true,subtree:true});}}catch(e){}}}u(document,window);document.querySelectorAll('iframe').forEach(function(f){try{u(f.contentDocument,f.contentWindow);}catch(e){}});}catch(e){}})();";

// Right-click context menu, media tab reset & Right-Click/Copy Unlocker for <webview>
app.on('web-contents-created', (_, contents) => {
  if (contents.getType() === 'webview') {
    const wcId = contents.id;

    contents.on('did-start-navigation', (e, url, isInPlace, isMainFrame) => {
      if (isMainFrame && !isInPlace) {
        detectedMediaByWc.set(wcId, []);
        for (const k of Array.from(hlsInspectedUrls)) {
          if (k.startsWith(`${wcId}:`)) hlsInspectedUrls.delete(k);
        }
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('media-detected', { wcId, count: 0, items: [] });
        }
      }
    });

    contents.on('destroyed', () => {
      detectedMediaByWc.delete(wcId);
      for (const k of Array.from(hlsInspectedUrls)) {
        if (k.startsWith(`${wcId}:`)) hlsInspectedUrls.delete(k);
      }
    });

    const injectUnlock = () => {
      if (settings.unlockRightClickCopy !== false) {
        const curU = (contents.getURL() || '').toLowerCase();
        if (curU.includes('.nic.in') || curU.includes('.gov.in')) {
          contents.executeJavaScript(`(()=>{if(document.getElementById('shersha-gov-copy-css'))return;const s=document.createElement('style');s.id='shersha-gov-copy-css';s.textContent='*,*::before,*::after{-webkit-user-select:text!important;user-select:text!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important;}';(document.head||document.documentElement).appendChild(s);})()`).catch(() => {});
          return;
        }
        contents.executeJavaScript(UNLOCK_RIGHT_CLICK_COPY_JS).catch(() => {});
      }
    };
    const injectUserscripts = () => {
      try {
        const curUrl = contents.getURL() || '';
        if (!/^https?:\/\//i.test(curUrl)) return;
        const st = loadStore();
        const scripts = Array.isArray(st.userscripts) ? st.userscripts : [];
        scripts.forEach(sc => {
          if (!sc || !sc.enabled || !sc.code) return;
          const m = String(sc.match || '*').trim();
          if (m === '*' || curUrl.toLowerCase().includes(m.toLowerCase())) {
            contents.executeJavaScript(sc.code).catch(() => {});
          }
        });
      } catch (_) {}
    };
    contents.on('dom-ready', injectUnlock);
    const injectNightModeCss = () => {
      try {
        const curU = (contents.getURL() || '').toLowerCase();
        if (curU.includes('.nic.in') || curU.includes('.gov.in')) {
          contents.executeJavaScript(`(()=>{const el=document.getElementById('__shersha_dark_css');if(el)el.remove();})()`).catch(() => {});
          return;
        }
        if (settings.nightMode && settings.nightDarkWebsites !== false) {
          contents.executeJavaScript(`(()=>{if(document.getElementById('__shersha_dark_css'))return;const st=document.createElement('style');st.id='__shersha_dark_css';st.textContent='html{filter:invert(0.92) hue-rotate(180deg)!important;background:#111!important;}img,video,picture,canvas,svg,iframe,[style*="background-image"]{filter:invert(1) hue-rotate(180deg)!important;}';(document.head||document.documentElement).appendChild(st);})()`).catch(() => {});
        } else {
          contents.executeJavaScript(`(()=>{const el=document.getElementById('__shersha_dark_css');if(el)el.remove();})()`).catch(() => {});
        }
      } catch (_) {}
    };
    contents.on('did-finish-load', () => { injectUnlock(); injectUserscripts(); injectNightModeCss(); });
    contents.on('did-navigate-in-page', injectUnlock);
    contents.on('context-menu', (e, params) => {
      const template = [];
      if (params.selectionText) {
        const preview = params.selectionText.trim().replace(/\s+/g, ' ').slice(0, 24);
        template.push(
          { label: 'Copy Selected Text', role: 'copy' },
          {
            label: `Search "${preview}${params.selectionText.length > 24 ? '...' : ''}" in New Tab`,
            click: () => mainWindow.webContents.send('open-new-tab', `https://search.brave.com/search?q=${encodeURIComponent(params.selectionText.trim())}`)
          },
          { type: 'separator' }
        );
      }
      if (params.isEditable) {
        template.push(
          { role: 'cut' },
          { role: 'copy' },
          { role: 'paste' },
          { role: 'selectAll' },
          { type: 'separator' }
        );
      }
      if (params.linkURL) {
        template.push(
          { label: 'Open Link in New Tab', click: () => mainWindow.webContents.send('open-new-tab', params.linkURL) },
          { label: 'Copy Link Address', click: () => clipboard.writeText(params.linkURL) },
          { type: 'separator' }
        );
      }
      if (params.mediaType === 'video' && params.srcURL && /^https?:\/\//i.test(params.srcURL)) {
        template.push(
          {
            label: 'Download Video (8x Turbo)',
            click: () => {
              const fname = path.basename(new URL(params.srcURL).pathname) || `Shersha_Video_${Date.now()}.mp4`;
              startTurboDownload({ url: params.srcURL, filename: fname, referer: contents.getURL() || '', userAgent: contents.getUserAgent() });
            }
          },
          { label: 'Copy Video URL', click: () => clipboard.writeText(params.srcURL) },
          { type: 'separator' }
        );
      }
      if (params.mediaType === 'image' && params.srcURL) {
        template.push(
          {
            label: 'Save Picture to Downloads',
            click: () => {
              const fname = path.basename(new URL(params.srcURL).pathname) || `Shersha_Img_${Date.now()}.jpg`;
              startTurboDownload({ url: params.srcURL, filename: fname });
            }
          },
          { label: 'Copy Image URL', click: () => clipboard.writeText(params.srcURL) },
          { type: 'separator' }
        );
      }
      template.push(
        { label: 'Select All Text', role: 'selectAll' },
        { label: 'Copy Page URL', click: () => clipboard.writeText(contents.getURL() || '') },
        { type: 'separator' },
        { label: 'Back', enabled: contents.canGoBack(), click: () => contents.goBack() },
        { label: 'Forward', enabled: contents.canGoForward(), click: () => contents.goForward() },
        { label: 'Reload Page', click: () => contents.reload() },
        { type: 'separator' },
        {
          label: 'Shersha Form Tools',
          submenu: [
            { label: 'Highlight Missing Required Fields', click: () => contents.executeJavaScript(HIGHLIGHT_REQUIRED_JS).catch(() => {}) },
            { label: 'Clear Field Highlights', click: () => contents.executeJavaScript(CLEAR_HIGHLIGHT_JS).catch(() => {}) },
            { type: 'separator' },
            { label: 'Save Form Draft (This Page)', click: () => contents.executeJavaScript(SAVE_DRAFT_JS).catch(() => {}) },
            { label: 'Restore Form Draft (This Page)', click: () => contents.executeJavaScript(RESTORE_DRAFT_JS).catch(() => {}) },
            { type: 'separator' },
            { label: 'Image Compressor (50K–500K / Custom KB)', click: () => openImageCompressorWindow() }
          ]
        },
        {
          label: 'Unlock Right-Click & Copy',
          type: 'checkbox',
          checked: settings.unlockRightClickCopy !== false,
          click: (item) => {
            settings.unlockRightClickCopy = item.checked;
            if (item.checked) injectUnlock();
          }
        },
        {
          label: 'Inspect Element (Developer Tools)',
          click: () => {
            try {
              if (!contents.isDevToolsOpened()) {
                contents.openDevTools({ mode: 'detach', activate: true });
              }
              setTimeout(() => { try { contents.inspectElement(params.x, params.y); } catch (_) {} }, 180);
            } catch (_) {}
          }
        },
        {
          label: 'DevTools (Dock Right)',
          click: () => contents.openDevTools({ mode: 'right', activate: true })
        },
        {
          label: 'DevTools (Dock Bottom)',
          click: () => contents.openDevTools({ mode: 'bottom', activate: true })
        },
        {
          label: 'Close DevTools',
          visible: contents.isDevToolsOpened(),
          click: () => contents.closeDevTools()
        }
      );
      Menu.buildFromTemplate(template).popup({ window: mainWindow });
    });

    contents.on('before-input-event', (event, input) => {
      if (input.type === 'keyDown') {
        const isF12 = input.key === 'F12';
        const isCtrlShiftIJ = input.control && input.shift && ['i', 'j', 'c'].includes(String(input.key || '').toLowerCase());
        if (isF12 || isCtrlShiftIJ) {
          event.preventDefault();
          if (contents.isDevToolsOpened()) {
            contents.closeDevTools();
          } else {
            contents.openDevTools({ mode: 'detach', activate: true });
          }
        }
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
          out.push({ url: f.url, quality: `${f.qualityLabel || '360p'} (Video+Audio${mb})`, ext: 'mp4', userAgent: c.ua, category: 'video', sizeBytes: Number(f.contentLength || 0) });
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
            out.push({ url: f.url, quality: `${tag}${mb}`, ext, userAgent: c.ua, category: 'video', sizeBytes: Number(f.contentLength || 0) });
          }
        } else if (!addedAudio && mime.startsWith('audio/mp4')) {
          addedAudio = true;
          out.push({ url: f.url, quality: `Audio Only (M4A${mb})`, ext: 'm4a', userAgent: c.ua, category: 'audio', sizeBytes: Number(f.contentLength || 0) });
        }
      }
      if (out.length > 0) {
        out.sort((a, b) => {
          const rank = (s) => {
            if (s.category === 'audio') return -1;
            const m = String(s.quality || '').match(/(\d{3,4})p/);
            const p = m ? Number(m[1]) : 0;
            return p + (String(s.quality || '').includes('Video+Audio') ? 10 : 0);
          };
          return rank(b) - rank(a);
        });
        return out;
      }
    } catch (_) {}
  }
  return [];
}

function buildHeaders(rec, extra = {}) {
  const h = Object.assign({ 'User-Agent': rec.userAgent || 'Mozilla/5.0' }, extra);
  if (rec.referer) h['Referer'] = rec.referer;
  return h;
}

// 8x Parallel Segmented + HLS 4x Segment Downloader with Run-Token Duplicate/Pause Guard
function startTurboDownload({ url, filename, userAgent, referer, isHls, category, hasSeparateAudio }) {
  const id = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  pauseFlags.set(id, false);
  const tok = nextRunToken(id);
  const dlDir = app.getPath('downloads');
  const safeName = String(filename || `Shersha_${Date.now()}.mp4`).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
  const rec = {
    id, url, title: safeName, filePath: path.join(dlDir, safeName),
    status: isHls ? 'Parsing HLS Playlist…' : 'Connecting (8x Turbo)…',
    progress: 0, bytesDownloaded: 0, totalBytes: 0,
    isPaused: false, isDone: false,
    isHls: !!isHls || HLS_EXT_RE.test(String(url || '')),
    hasSeparateAudio: !!hasSeparateAudio,
    category: category || classifyDownloadCategory(safeName || url),
    hlsIndex: 0,
    userAgent: userAgent || 'Mozilla/5.0',
    referer: referer || ''
  };
  downloadsMap.set(id, rec);
  emitDownloads();
  if (rec.isHls) {
    runHlsDownload(rec, 0, tok);
  } else {
    runDownload(rec, 0, tok);
  }
  return rec;
}

function emitDownloads() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('downloads-update', Array.from(downloadsMap.values()));
  }
}

async function fetchWithRetry(url, opts, retries = 3) {
  let lastErr = null;
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, opts);
      if (res.ok) return res;
      lastErr = new Error(`HTTP ${res.status}`);
    } catch (err) {
      lastErr = err;
    }
    if (attempt < retries) await new Promise(r => setTimeout(r, 350 * attempt));
  }
  throw lastErr || new Error('Network error');
}

async function runHlsDownload(rec, startIdx, tok) {
  try {
    const res = await fetchWithRetry(rec.url, { headers: buildHeaders(rec), redirect: 'follow' }, 2);
    const text = await res.text();
    if (DRM_KEY_RE.test(text)) {
      throw new Error('DRM protected stream');
    }
    const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    const segments = [];
    for (const line of lines) {
      if (line.startsWith('#')) continue;
      segments.push(new URL(line, rec.url).href);
    }
    if (segments.length === 0) throw new Error('No playable segments found');

    const flags = startIdx > 0 ? 'a' : 'w';
    const ws = fs.createWriteStream(rec.filePath, { flags });
    let downloaded = rec.bytesDownloaded || 0;
    let lastBytes = downloaded;
    let lastTime = Date.now();
    const batchSize = 4;

    for (let i = startIdx; i < segments.length; i += batchSize) {
      if (!isRunValid(rec.id, tok)) {
        ws.end();
        if (activeRunTokens.get(rec.id) === tok) {
          rec.hlsIndex = i;
          rec.isPaused = true;
          rec.bytesDownloaded = downloaded;
          rec.progress = Math.floor((i * 100) / segments.length);
          rec.status = `Paused (Seg ${i}/${segments.length} • ${(downloaded / 1048576).toFixed(1)} MB)`;
          emitDownloads();
        }
        return;
      }

      const slice = segments.slice(i, i + batchSize);
      const buffers = await Promise.all(slice.map(async (segUrl) => {
        const sr = await fetchWithRetry(segUrl, { headers: buildHeaders(rec) }, 3);
        const ab = await sr.arrayBuffer();
        return Buffer.from(ab);
      }));

      if (!isRunValid(rec.id, tok)) {
        ws.end();
        return;
      }

      for (const buf of buffers) {
        ws.write(buf);
        downloaded += buf.length;
      }

      const doneCount = Math.min(segments.length, i + slice.length);
      rec.hlsIndex = doneCount;
      rec.bytesDownloaded = downloaded;
      rec.progress = Math.min(99, Math.floor((doneCount * 100) / segments.length));
      const now = Date.now();
      const sec = Math.max(0.2, (now - lastTime) / 1000);
      const spd = ((downloaded - lastBytes) / 1048576) / sec;
      if (now - lastTime >= 600 || doneCount === segments.length) {
        lastBytes = downloaded;
        lastTime = now;
        const audioWarn = rec.hasSeparateAudio ? ' • No Audio' : '';
        rec.status = `${rec.progress}% • Seg ${doneCount}/${segments.length} • ${(downloaded / 1048576).toFixed(1)} MB • ${spd.toFixed(1)} MB/s [HLS 4x]${audioWarn}`;
        emitDownloads();
      }
    }

    ws.end();
    if (activeRunTokens.get(rec.id) === tok) {
      rec.isDone = true;
      rec.isPaused = false;
      rec.progress = 100;
      rec.bytesDownloaded = downloaded;
      rec.totalBytes = downloaded;
      const audioWarn = rec.hasSeparateAudio ? ' • No Audio' : '';
      rec.status = `Saved in Downloads (${(downloaded / 1048576).toFixed(1)} MB)${audioWarn}`;
      emitDownloads();
    }
  } catch (err) {
    if (activeRunTokens.get(rec.id) === tok) {
      rec.isPaused = true;
      rec.status = `Paused/Error (${err.message})`;
      emitDownloads();
    }
  }
}

async function runDownload(rec, resumeFrom, tok) {
  try {
    const headers = buildHeaders(rec, { 'Range': resumeFrom > 0 ? `bytes=${resumeFrom}-` : 'bytes=0-0' });
    const probe = await fetch(rec.url, { headers, redirect: 'follow' });
    if (!probe.ok && probe.status !== 206) throw new Error(`HTTP ${probe.status}`);
    if (!isRunValid(rec.id, tok)) {
      if (probe.body) probe.body.cancel().catch(() => {});
      return;
    }

    if (resumeFrom === 0) {
      const disp = probe.headers.get('content-disposition') || '';
      const m = disp.match(/filename\*?=(?:UTF-8'')?["']?([^"';\r\n]+)/i);
      if (m && m[1]) {
        rec.title = decodeURIComponent(m[1].trim()).replace(/[^a-zA-Z0-9._ -]/g, '_');
        rec.filePath = path.join(app.getPath('downloads'), rec.title);
        rec.category = classifyDownloadCategory(rec.title);
      }
    }

    const cr = probe.headers.get('content-range') || '';
    const rm = cr.match(/\/(\d+)/);
    const total = rm ? Number(rm[1]) : Number(probe.headers.get('content-length') || 0);
    rec.totalBytes = total;
    const supportsRange = probe.status === 206 || (probe.headers.get('accept-ranges') || '').includes('bytes');
    if (probe.body) probe.body.cancel().catch(() => {});

    if (resumeFrom === 0 && supportsRange && total > 4 * 1024 * 1024) {
      await run8xParallel(rec, total, tok);
    } else {
      await runSingleStream(rec, resumeFrom, tok);
    }
  } catch (err) {
    if (activeRunTokens.get(rec.id) === tok) {
      rec.isPaused = true;
      rec.status = `Paused/Error (${err.message})`;
      emitDownloads();
    }
  }
}

async function run8xParallel(rec, total, tok) {
  const threads = Math.min(24, Math.max(4, Number(settings.parallelThreads || 16)));
  const partSize = Math.floor(total / threads);
  const fd = fs.openSync(rec.filePath, 'w');
  let downloaded = 0;
  let lastBytes = 0;
  let lastTime = Date.now();

  const timer = setInterval(() => {
    if (!isRunValid(rec.id, tok)) return;
    const now = Date.now();
    const sec = Math.max(0.1, (now - lastTime) / 1000);
    const spd = ((downloaded - lastBytes) / 1048576) / sec;
    lastBytes = downloaded;
    lastTime = now;
    rec.bytesDownloaded = downloaded;
    rec.progress = Math.min(99, Math.floor((downloaded * 100) / total));
    rec.status = `${rec.progress}% • ${(downloaded / 1048576).toFixed(1)} / ${(total / 1048576).toFixed(1)} MB • ${spd.toFixed(1)} MB/s [${threads}x Ultra]`;
    emitDownloads();
  }, 800);

  try {
    await Promise.all(Array.from({ length: threads }, async (_, i) => {
      const start = i * partSize;
      const end = i === threads - 1 ? total - 1 : start + partSize - 1;
      const res = await fetch(rec.url, { headers: buildHeaders(rec, { 'Range': `bytes=${start}-${end}` }) });
      const reader = res.body.getReader();
      let offset = start;
      while (true) {
        if (!isRunValid(rec.id, tok)) { reader.cancel(); return; }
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

  if (activeRunTokens.get(rec.id) !== tok) return;
  if (pauseFlags.get(rec.id)) {
    rec.isPaused = true;
    rec.status = `Paused (${rec.progress}% • ${(downloaded / 1048576).toFixed(1)} MB)`;
  } else {
    rec.isDone = true;
    rec.isPaused = false;
    rec.progress = 100;
    rec.bytesDownloaded = total;
    rec.status = `Saved in Downloads (${(total / 1048576).toFixed(1)} MB)`;
  }
  emitDownloads();
}

async function runSingleStream(rec, resumeFrom, tok) {
  const extra = resumeFrom > 0 ? { 'Range': `bytes=${resumeFrom}-` } : {};
  const res = await fetch(rec.url, { headers: buildHeaders(rec, extra) });
  const ws = fs.createWriteStream(rec.filePath, { flags: resumeFrom > 0 && res.status === 206 ? 'a' : 'w', highWaterMark: 4 * 1024 * 1024 });
  const reader = res.body.getReader();
  let downloaded = resumeFrom > 0 && res.status === 206 ? resumeFrom : 0;
  let lastTime = Date.now();
  let lastBytes = downloaded;

  while (true) {
    if (!isRunValid(rec.id, tok)) {
      reader.cancel();
      ws.end();
      if (activeRunTokens.get(rec.id) === tok) {
        rec.isPaused = true;
        rec.bytesDownloaded = downloaded;
        rec.status = `Paused (${(downloaded / 1048576).toFixed(1)} MB)`;
        emitDownloads();
      }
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
      rec.status = `${rec.progress}% • ${(downloaded / 1048576).toFixed(1)} MB • ${spd.toFixed(1)} MB/s [4MB Turbo]`;
      emitDownloads();
    }
  }
  ws.end();
  if (activeRunTokens.get(rec.id) === tok) {
    rec.isDone = true;
    rec.isPaused = false;
    rec.progress = 100;
    rec.bytesDownloaded = downloaded;
    rec.status = `Saved in Downloads (${(downloaded / 1048576).toFixed(1)} MB)`;
    emitDownloads();
  }
}

// IPC Handlers
ipcMain.handle('yt-streams', (_, videoId) => fetchYouTubeStreams(videoId));
ipcMain.handle('get-detected-media', (_, wcId) => detectedMediaByWc.get(wcId) || []);
ipcMain.handle('clear-detected-media', (_, wcId) => {
  detectedMediaByWc.set(wcId, []);
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('media-detected', { wcId, count: 0, items: [] });
  }
  return true;
});
ipcMain.handle('report-detected-media', (_, payload) => {
  if (!payload || !payload.wcId || !Array.isArray(payload.items)) return false;
  const ua = mainWindow ? mainWindow.webContents.getUserAgent() : 'Mozilla/5.0';
  for (const item of payload.items) {
    if (!item.url || !/^https?:\/\//i.test(item.url)) continue;
    if (JUNK_MEDIA_RE.test(item.url)) continue;
    const isHls = HLS_EXT_RE.test(item.url);
    if (isHls) {
      inspectHlsManifest(payload.wcId, item.url, { referer: payload.referer || '', userAgent: ua, pageTitle: payload.pageTitle || '' });
    } else {
      const extMatch = item.url.toLowerCase().match(VIDEO_EXT_RE) || item.url.toLowerCase().match(AUDIO_EXT_RE);
      const ext = extMatch ? extMatch[1].toLowerCase() : 'mp4';
      const q = item.height > 0 ? qualityFromHeight(item.height) : inferQualityFromUrl(item.url);
      addDetectedMedia(payload.wcId, {
        url: item.url,
        title: cleanMediaTitle(item.url, payload.pageTitle || 'Shersha Video', ext, q),
        quality: q,
        width: item.width || 0,
        height: item.height || 0,
        ext,
        category: AUDIO_EXT_RE.test(item.url) ? 'audio' : 'video',
        isHls: false,
        sizeBytes: 0,
        referer: payload.referer || '',
        userAgent: ua
      });
    }
  }
  return true;
});
ipcMain.handle('copy-text', (_, txt) => { clipboard.writeText(String(txt || '')); return true; });
ipcMain.handle('get-clipboard-url', () => {
  try {
    const t = String(clipboard.readText() || '').trim();
    if (/^https?:\/\/\S+/i.test(t) && t.length < 2048) return t;
  } catch (_) {}
  return '';
});
ipcMain.handle('start-download', (_, opts) => startTurboDownload(opts));
ipcMain.handle('list-downloads', () => Array.from(downloadsMap.values()));
ipcMain.handle('pause-download', (_, id) => {
  pauseFlags.set(id, true);
  nextRunToken(id); // invalidate any running worker immediately
  const r = downloadsMap.get(id);
  if (r && !r.isDone) { r.isPaused = true; emitDownloads(); }
});
ipcMain.handle('resume-download', (_, id) => {
  const r = downloadsMap.get(id);
  if (r && !r.isDone) {
    pauseFlags.set(id, false);
    const tok = nextRunToken(id);
    r.isPaused = false;
    r.status = r.isHls ? 'Resuming HLS…' : 'Resuming…';
    emitDownloads();
    if (r.isHls) runHlsDownload(r, r.hlsIndex || 0, tok);
    else runDownload(r, r.bytesDownloaded, tok);
  }
});
ipcMain.handle('pause-all-downloads', () => {
  for (const [id, r] of downloadsMap.entries()) {
    if (!r.isDone && !r.isPaused) {
      pauseFlags.set(id, true);
      nextRunToken(id);
      r.isPaused = true;
      r.status = `Paused (${r.progress || 0}%)`;
    }
  }
  emitDownloads();
  return true;
});
ipcMain.handle('resume-all-downloads', () => {
  for (const [id, r] of downloadsMap.entries()) {
    if (!r.isDone && r.isPaused) {
      pauseFlags.set(id, false);
      const tok = nextRunToken(id);
      r.isPaused = false;
      r.status = r.isHls ? 'Resuming HLS…' : 'Resuming…';
      if (r.isHls) runHlsDownload(r, r.hlsIndex || 0, tok);
      else runDownload(r, r.bytesDownloaded, tok);
    }
  }
  emitDownloads();
  return true;
});
ipcMain.handle('refresh-download-link', (_, { id, newUrl }) => {
  const r = downloadsMap.get(id);
  if (r && newUrl && /^https?:\/\//i.test(String(newUrl).trim())) {
    r.url = String(newUrl).trim();
    pauseFlags.set(id, false);
    const tok = nextRunToken(id);
    r.isPaused = false;
    r.status = 'Link refreshed • Resuming…';
    emitDownloads();
    if (r.isHls) runHlsDownload(r, r.hlsIndex || 0, tok);
    else runDownload(r, r.bytesDownloaded, tok);
    return true;
  }
  return false;
});
ipcMain.handle('clear-completed-downloads', () => {
  for (const [id, rec] of Array.from(downloadsMap.entries())) {
    if (rec.isDone) downloadsMap.delete(id);
  }
  emitDownloads();
  return true;
});
ipcMain.handle('open-file', (_, p) => shell.openPath(p));
ipcMain.handle('open-downloads-folder', () => shell.openPath(app.getPath('downloads')));
ipcMain.handle('open-external', (_, url) => {
  if (url && /^https?:\/\//i.test(String(url))) return shell.openExternal(String(url));
  return false;
});
ipcMain.handle('save-compressed-file', (_, { filename, base64 }) => {
  try {
    const outDir = path.join(app.getPath('downloads'), 'Shersha');
    fs.mkdirSync(outDir, { recursive: true });
    const safeName = String(filename || `Shersha_Compressed_${Date.now()}.jpg`).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
    const outPath = path.join(outDir, safeName);
    const buf = Buffer.from(String(base64 || ''), 'base64');
    fs.writeFileSync(outPath, buf);
    return { ok: true, filePath: outPath, sizeBytes: buf.length, filename: safeName };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});
ipcMain.handle('get-settings', () => settings);
ipcMain.handle('update-settings', (_, s) => { Object.assign(settings, s); return settings; });
ipcMain.handle('shred-data', async () => {
  await session.defaultSession.clearStorageData();
  await session.defaultSession.clearCache();
  const vaultSes = session.fromPartition('temp:vault');
  await vaultSes.clearStorageData();
  await vaultSes.clearCache();
  detectedMediaByWc.clear();
  vaultUnlocked = false;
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

// App Version & GitHub Releases Update Checker
ipcMain.handle('get-app-version', () => app.getVersion());
ipcMain.handle('check-for-updates', async () => {
  const currentVersion = app.getVersion();
  try {
    const res = await fetch('https://api.github.com/repos/taufiqueshersha/shersha-browser-desktop/releases/latest', {
      headers: { 'User-Agent': `ShershaBrowser/${currentVersion}`, 'Accept': 'application/vnd.github+json' }
    });
    if (res.status === 404) {
      return { currentVersion, latestVersion: currentVersion, hasUpdate: false, noReleaseYet: true };
    }
    if (!res.ok) {
      return { currentVersion, latestVersion: currentVersion, hasUpdate: false, error: `Server status ${res.status}` };
    }
    const data = await res.json();
    const latestVersion = String(data.tag_name || data.name || currentVersion).replace(/^v/i, '');
    const assets = Array.isArray(data.assets) ? data.assets : [];
    const setupAsset = assets.find(a => /setup.*\.exe$/i.test(a.name || '')) || assets.find(a => /\.exe$/i.test(a.name || '')) || null;
    return {
      currentVersion,
      latestVersion,
      hasUpdate: compareSemver(latestVersion, currentVersion) > 0,
      releaseName: data.name || `v${latestVersion}`,
      body: String(data.body || '').slice(0, 1200),
      downloadUrl: setupAsset ? setupAsset.browser_download_url : '',
      assetName: setupAsset ? setupAsset.name : '',
      assetSize: setupAsset ? (setupAsset.size || 0) : 0
    };
  } catch (err) {
    return { currentVersion, latestVersion: currentVersion, hasUpdate: false, error: err.message };
  }
});

// In-App Direct Update Download & Launch Installer (Zero Third-Party Browser Redirect)
ipcMain.handle('download-and-install-update', async (_, { downloadUrl, assetName }) => {
  if (!downloadUrl || !/^https:\/\//i.test(String(downloadUrl))) {
    return { ok: false, error: 'Direct installer URL not available in this release.' };
  }
  const emit = (payload) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('update-progress', payload);
  };
  try {
    const updDir = path.join(app.getPath('downloads'), 'Shersha_Updates');
    fs.mkdirSync(updDir, { recursive: true });
    const safeName = String(assetName || `Shersha_Browser_Update_${Date.now()}.exe`).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
    const outPath = path.join(updDir, safeName);

    emit({ stage: 'downloading', progress: 0, text: 'Connecting to update server…' });
    const res = await fetch(downloadUrl, {
      headers: { 'User-Agent': `ShershaBrowser/${app.getVersion()}` },
      redirect: 'follow'
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const total = Number(res.headers.get('content-length') || 0);
    const ws = fs.createWriteStream(outPath);
    const reader = res.body.getReader();
    let got = 0;
    let lastEmit = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      ws.write(Buffer.from(value));
      got += value.length;
      const now = Date.now();
      if (now - lastEmit >= 250) {
        lastEmit = now;
        const pct = total > 0 ? Math.min(99, Math.floor((got * 100) / total)) : 0;
        const mbGot = (got / 1048576).toFixed(1);
        const mbTot = total > 0 ? ` / ${(total / 1048576).toFixed(1)} MB` : ' MB';
        emit({ stage: 'downloading', progress: pct, text: `Downloading update… ${pct}% (${mbGot}${mbTot})` });
      }
    }
    await new Promise(resolve => ws.end(resolve));
    emit({ stage: 'installing', progress: 100, text: 'Launching installer & closing app to finish update…' });
    const openErr = await shell.openPath(outPath);
    if (openErr) {
      return { ok: false, error: openErr, filePath: outPath };
    }
    // Quit running instance so NSIS Setup Installer can replace EXE without file lock error
    setTimeout(() => {
      try { if (shareServer) shareServer.close(); } catch (_) {}
      try { app.exit(0); } catch (_) { app.quit(); }
    }, 800);
    return { ok: true, filePath: outPath };
  } catch (err) {
    emit({ stage: 'error', progress: 0, text: err.message });
    return { ok: false, error: err.message };
  }
});

// Locked Vault Tab IPCs (SHA-256 salted PIN + isolated history in userData/vault.json)
ipcMain.handle('vault-get-state', () => {
  const d = loadVaultData();
  return { hasPin: !!d.pinHash, unlocked: vaultUnlocked, historyCount: (d.history || []).length };
});
ipcMain.handle('vault-set-pin', (_, pin) => {
  const clean = String(pin || '').trim();
  if (clean.length < 4) return { ok: false, error: 'PIN must be at least 4 digits/characters.' };
  const d = loadVaultData();
  const salt = crypto.randomBytes(12).toString('hex');
  d.salt = salt;
  d.pinHash = hashVaultPin(clean, salt);
  saveVaultData(d);
  vaultUnlocked = true;
  return { ok: true, hasPin: true, unlocked: true };
});
ipcMain.handle('vault-verify-pin', (_, pin) => {
  const d = loadVaultData();
  if (!d.pinHash || !d.salt) return { ok: false, error: 'No PIN set yet.' };
  const match = hashVaultPin(String(pin || '').trim(), d.salt) === d.pinHash;
  if (match) vaultUnlocked = true;
  return { ok: match, unlocked: vaultUnlocked, error: match ? '' : 'Incorrect PIN.' };
});
ipcMain.handle('vault-lock', () => {
  vaultUnlocked = false;
  return { ok: true, unlocked: false };
});
ipcMain.handle('vault-add-history', (_, entry) => {
  if (!entry || !entry.url) return false;
  const d = loadVaultData();
  d.history = Array.isArray(d.history) ? d.history : [];
  d.history.unshift({
    url: String(entry.url),
    title: String(entry.title || entry.url).slice(0, 100),
    time: new Date().toLocaleString()
  });
  d.history = d.history.slice(0, 100);
  saveVaultData(d);
  return true;
});
ipcMain.handle('vault-get-history', () => {
  if (!vaultUnlocked) return [];
  const d = loadVaultData();
  return Array.isArray(d.history) ? d.history : [];
});
ipcMain.handle('vault-clear-history', () => {
  const d = loadVaultData();
  d.history = [];
  saveVaultData(d);
  return true;
});


// ===== PERSISTENT STORE (History, Bookmarks A-Z, Autofill Profile, Open Tabs Session) =====
function storeFilePath() {
  return path.join(app.getPath('userData'), 'shersha_store.json');
}
function loadStore() {
  try {
    const fp = storeFilePath();
    if (fs.existsSync(fp)) return JSON.parse(fs.readFileSync(fp, 'utf8'));
  } catch (_) {}
  return {
    history: [],
    bookmarks: [
      { title: 'Brave Search', url: 'https://search.brave.com' },
      { title: 'GitHub', url: 'https://github.com' },
      { title: 'Wikipedia', url: 'https://en.wikipedia.org' },
      { title: 'YouTube', url: 'https://www.youtube.com' }
    ],
    autofill: { fullName: '', email: '', phone: '', address: '', city: '', state: '', pincode: '' },
    sessionTabs: [],
    passwords: [],
    userscripts: [],
    torrents: []
  };
}
function saveStore(st) {
  try { fs.writeFileSync(storeFilePath(), JSON.stringify(st, null, 2), 'utf8'); } catch (_) {}
}

ipcMain.handle('store-get-all', () => loadStore());
ipcMain.handle('store-add-history', (_, entry) => {
  if (!entry || !entry.url || !/^https?:\/\//i.test(entry.url)) return false;
  const st = loadStore();
  st.history = Array.isArray(st.history) ? st.history : [];
  if (st.history[0] && st.history[0].url === entry.url) return true;
  st.history.unshift({
    url: String(entry.url),
    title: String(entry.title || entry.url).slice(0, 120),
    time: new Date().toLocaleString()
  });
  st.history = st.history.slice(0, 500);
  saveStore(st);
  return true;
});
ipcMain.handle('store-clear-history', () => {
  const st = loadStore();
  st.history = [];
  saveStore(st);
  return true;
});
ipcMain.handle('store-toggle-bookmark', (_, entry) => {
  if (!entry || !entry.url) return { saved: false, bookmarks: [] };
  const st = loadStore();
  st.bookmarks = Array.isArray(st.bookmarks) ? st.bookmarks : [];
  const idx = st.bookmarks.findIndex(b => b.url === entry.url);
  let saved = false;
  if (idx >= 0) {
    st.bookmarks.splice(idx, 1);
  } else {
    st.bookmarks.push({ title: String(entry.title || entry.url).slice(0, 80), url: String(entry.url) });
    st.bookmarks.sort((a, b) => a.title.localeCompare(b.title));
    saved = true;
  }
  saveStore(st);
  return { saved, bookmarks: st.bookmarks };
});
ipcMain.handle('store-save-autofill', (_, profile) => {
  const st = loadStore();
  st.autofill = Object.assign({ fullName: '', email: '', phone: '', address: '', city: '', state: '', pincode: '' }, profile || {});
  saveStore(st);
  return st.autofill;
});
ipcMain.handle('store-save-session-tabs', (_, tabsList) => {
  const st = loadStore();
  st.sessionTabs = Array.isArray(tabsList) ? tabsList.filter(t => !t.isVault).slice(0, 30) : [];
  saveStore(st);
  return true;
});

ipcMain.handle('ensure-partition', (_, part) => {
  if (part && typeof part === 'string') {
    setupPrivacyEngine(session.fromPartition(part));
    return true;
  }
  return false;
});

// ===== LOCAL VIDEO PICKER FOR SHERSHA PLAYER =====
ipcMain.handle('pick-local-media', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'Select Video or Audio for Shersha Player',
    properties: ['openFile'],
    filters: [{ name: 'Media Files', extensions: ['mp4', 'mkv', 'webm', 'mov', 'avi', 'ts', 'mp3', 'm4a', 'wav', 'ogg'] }]
  });
  if (res.canceled || !res.filePaths || !res.filePaths[0]) return null;
  const fp = res.filePaths[0];
  return { filePath: fp, title: path.basename(fp) };
});

// ===== SHERSHA SHARE (OFFLINE LAN / WI-FI FILE TRANSFER SERVER) =====
function getLocalLanIp() {
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) return net.address;
    }
  }
  return '127.0.0.1';
}

function getShareStatusObj() {
  const ip = getLocalLanIp();
  return {
    running: !!shareServer,
    url: shareServer ? `http://${ip}:${sharePort}` : '',
    ip,
    port: sharePort,
    files: shareFiles.map((f, i) => ({ index: i, name: f.name, size: f.size }))
  };
}

ipcMain.handle('share-status', () => getShareStatusObj());
ipcMain.handle('share-pick-file', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'Share File Over Wi-Fi / LAN',
    properties: ['openFile', 'multiSelections']
  });
  if (!res.canceled && res.filePaths) {
    for (const fp of res.filePaths) {
      try {
        const st = fs.statSync(fp);
        if (!shareFiles.some(x => x.path === fp)) {
          shareFiles.push({ path: fp, name: path.basename(fp), size: st.size });
        }
      } catch (_) {}
    }
  }
  return getShareStatusObj();
});

ipcMain.handle('share-start', async () => {
  if (shareServer) return getShareStatusObj();
  shareServer = http.createServer((req, res) => {
    try {
      const reqUrl = new URL(req.url || '/', `http://localhost:${sharePort}`);
      if (reqUrl.pathname.startsWith('/download/')) {
        const idx = parseInt(reqUrl.pathname.replace('/download/', ''), 10);
        const f = shareFiles[idx];
        if (!f || !fs.existsSync(f.path)) {
          res.writeHead(404); res.end('File not found'); return;
        }
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Disposition': `attachment; filename="${encodeURIComponent(f.name)}"`,
          'Content-Length': f.size
        });
        fs.createReadStream(f.path).pipe(res);
        return;
      }
      if (req.method === 'POST' && reqUrl.pathname === '/upload') {
        const fname = String(req.headers['x-filename'] || `Received_${Date.now()}.bin`).replace(/[^a-zA-Z0-9._ -]/g, '_');
        const outDir = path.join(app.getPath('downloads'), 'Shersha_Share');
        fs.mkdirSync(outDir, { recursive: true });
        const ws = fs.createWriteStream(path.join(outDir, fname));
        req.pipe(ws);
        req.on('end', () => {
          ws.end();
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, saved: fname }));
        });
        return;
      }
      // Mobile-friendly Shersha Share LAN UI
      const rows = shareFiles.map((f, i) => `<a class="btn" href="/download/${i}">⬇ ${f.name} (${(f.size / 1048576).toFixed(1)} MB)</a>`).join('') || '<p style="color:#94a3b8">PC par koi file add nahi ki gayi hai abhi.</p>';
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Shersha Share</title>
      <style>body{background:#0f111a;color:#f8fafc;font-family:system-ui;padding:20px;max-width:520px;margin:auto}h2{color:#ff5500}.card{background:#181b28;border:1px solid #2c3147;border-radius:14px;padding:16px;margin-bottom:14px}.btn{display:block;background:#ff5500;color:#fff;text-decoration:none;padding:12px;border-radius:10px;margin:8px 0;font-weight:700;text-align:center}input[type=file]{width:100%;margin:10px 0}</style></head>
      <body><h2>⚡ Shersha Share (Offline LAN)</h2>
      <div class="card"><h3>Download from PC</h3>${rows}</div>
      <div class="card"><h3>Send File to PC</h3><input type="file" id="f"><button class="btn" onclick="up()">⬆ Send to PC</button><p id="st" style="color:#10b981;font-size:13px"></p></div>
      <script>async function up(){const f=document.getElementById('f').files[0];if(!f)return;document.getElementById('st').textContent='Sending '+f.name+'…';const r=await fetch('/upload',{method:'POST',headers:{'X-Filename':f.name},body:f});document.getElementById('st').textContent=r.ok?'✅ Saved in PC Downloads/Shersha_Share/':'Error';}</script></body></html>`);
    } catch (err) {
      res.writeHead(500); res.end(err.message);
    }
  });
  await new Promise(resolve => shareServer.listen(sharePort, '0.0.0.0', resolve));
  return getShareStatusObj();
});

ipcMain.handle('share-stop', () => {
  if (shareServer) { try { shareServer.close(); } catch (_) {} shareServer = null; }
  return getShareStatusObj();
});


// ===== SHERSHA PLAYER PLAYLIST (PREV/NEXT) & PERSISTENT RESUME PLAYBACK =====
const PLAYER_MEDIA_EXT_RE = /\.(mp4|mkv|webm|mov|avi|ts|m4v|mp3|m4a|wav|ogg)$/i;

ipcMain.handle('list-sibling-media', (_, filePath) => {
  try {
    if (!filePath) return { list: [], index: -1 };
    const absTarget = path.resolve(String(filePath));
    const dir = path.dirname(absTarget);
    if (!fs.existsSync(dir)) return { list: [{ filePath: absTarget, title: path.basename(absTarget) }], index: 0 };
    const entries = fs.readdirSync(dir, { withFileTypes: true })
      .filter(d => d.isFile() && PLAYER_MEDIA_EXT_RE.test(d.name))
      .map(d => {
        const fp = path.join(dir, d.name);
        return { filePath: fp, title: d.name };
      })
      .sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' }));
    const idx = entries.findIndex(e => path.resolve(e.filePath).toLowerCase() === absTarget.toLowerCase());
    if (idx < 0) {
      entries.unshift({ filePath: absTarget, title: path.basename(absTarget) });
      return { list: entries, index: 0 };
    }
    return { list: entries, index: idx };
  } catch (_) {
    return { list: [], index: -1 };
  }
});

ipcMain.handle('store-save-playback', (_, { filePath, time, duration }) => {
  if (!filePath) return false;
  const st = loadStore();
  st.playbackPositions = st.playbackPositions || {};
  const key = path.resolve(String(filePath)).toLowerCase();
  const t = Number(time) || 0;
  const d = Number(duration) || 0;
  // Clear saved position once video is finished (within last 4 seconds)
  if (d > 10 && t >= d - 4) {
    delete st.playbackPositions[key];
  } else if (t > 2) {
    st.playbackPositions[key] = { time: Math.floor(t), duration: Math.floor(d), updatedAt: Date.now() };
  }
  saveStore(st);
  return true;
});

ipcMain.handle('store-get-playback', (_, filePath) => {
  if (!filePath) return null;
  const st = loadStore();
  const key = path.resolve(String(filePath)).toLowerCase();
  return (st.playbackPositions && st.playbackPositions[key]) ? st.playbackPositions[key] : null;
});

ipcMain.handle('store-get-all-playback', () => {
  const st = loadStore();
  return st.playbackPositions || {};
});

function applySecureDns(mode, customUrl) {
  try {
    const map = {
      cloudflare: 'https://cloudflare-dns.com/dns-query',
      google: 'https://dns.google/dns-query',
      quad9: 'https://dns.quad9.net/dns-query',
      adguard: 'https://dns.adguard-dns.com/dns-query'
    };
    const dohUrl = mode === 'custom' ? String(customUrl || '').trim() : (map[mode] || '');
    if (dohUrl && /^https:\/\//i.test(dohUrl)) {
      app.configureHostResolver({ secureDnsMode: 'secure', secureDnsServers: [dohUrl] });
      return { ok: true, mode, server: dohUrl };
    } else {
      app.configureHostResolver({ secureDnsMode: 'off' });
      return { ok: true, mode: 'default', server: '' };
    }
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

ipcMain.handle('store-save-passwords', (_, list) => {
  const st = loadStore();
  st.passwords = Array.isArray(list) ? list : [];
  saveStore(st);
  return st.passwords;
});

ipcMain.handle('store-save-userscripts', (_, list) => {
  const st = loadStore();
  st.userscripts = Array.isArray(list) ? list : [];
  saveStore(st);
  return st.userscripts;
});

ipcMain.handle('store-save-torrents', (_, list) => {
  const st = loadStore();
  st.torrents = Array.isArray(list) ? list : [];
  saveStore(st);
  return st.torrents;
});

ipcMain.handle('apply-dns-config', (_, cfg) => {
  const mode = (cfg && cfg.mode) || 'default';
  const customUrl = (cfg && cfg.customUrl) || '';
  settings.customDns = mode;
  settings.customDnsUrl = customUrl;
  return applySecureDns(mode, customUrl);
});

ipcMain.handle('export-backup', async (_, curSettings) => {
  const res = await dialog.showSaveDialog(mainWindow, {
    title: 'Export Shersha Backup (Save to Drive/Dropbox folder)',
    defaultPath: `shersha-backup-${new Date().toISOString().slice(0, 10)}.json`,
    filters: [{ name: 'Shersha Backup JSON', extensions: ['json'] }]
  });
  if (res.canceled || !res.filePath) return { ok: false, canceled: true };
  try {
    const payload = {
      app: 'shersha-browser-desktop',
      exportedAt: new Date().toISOString(),
      settings: Object.assign({}, settings, curSettings || {}),
      store: loadStore()
    };
    fs.writeFileSync(res.filePath, JSON.stringify(payload, null, 2), 'utf8');
    return { ok: true, filePath: res.filePath };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

ipcMain.handle('import-backup', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'Restore Shersha Backup JSON',
    properties: ['openFile'],
    filters: [{ name: 'Shersha Backup JSON', extensions: ['json'] }]
  });
  if (res.canceled || !res.filePaths || !res.filePaths[0]) return { ok: false, canceled: true };
  try {
    const raw = JSON.parse(fs.readFileSync(res.filePaths[0], 'utf8'));
    if (raw.settings && typeof raw.settings === 'object') {
      Object.assign(settings, raw.settings);
      applySecureDns(settings.customDns || 'default', settings.customDnsUrl || '');
    }
    if (raw.store && typeof raw.store === 'object') {
      const merged = Object.assign(loadStore(), raw.store);
      saveStore(merged);
    }
    return { ok: true, settings, store: loadStore(), filePath: res.filePaths[0] };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

// ===== SCREENSHOT & SCREEN RECORDER IPC (v1.5.3) =====
function stampFileName(prefix, ext) {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${prefix}-${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.${ext}`;
}

ipcMain.handle('capture-screenshot', async (_, payload) => {
  try {
    const mode = (payload && payload.mode) || 'page';
    const wcId = payload && payload.wcId;
    let img = null;
    if (mode === 'page' && wcId) {
      const wc = webContents.fromId(Number(wcId));
      if (wc && !wc.isDestroyed()) img = await wc.capturePage();
    }
    if (!img && mainWindow && !mainWindow.isDestroyed()) {
      img = await mainWindow.capturePage();
    }
    if (!img || img.isEmpty()) return { ok: false, error: 'Nothing to capture' };
    const size = img.getSize();
    return { ok: true, dataUrl: img.toDataURL(), width: size.width, height: size.height };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

ipcMain.handle('save-screenshot-data', async (_, dataUrl) => {
  if (!dataUrl || !dataUrl.startsWith('data:image/png;base64,')) return { ok: false, error: 'Invalid image data' };
  const res = await dialog.showSaveDialog(mainWindow, {
    title: 'Save Screenshot',
    defaultPath: path.join(app.getPath('pictures'), stampFileName('Shersha-Screenshot', 'png')),
    filters: [{ name: 'PNG Image', extensions: ['png'] }]
  });
  if (res.canceled || !res.filePath) return { ok: false, canceled: true };
  try {
    const b64 = dataUrl.replace(/^data:image\/png;base64,/, '');
    fs.writeFileSync(res.filePath, Buffer.from(b64, 'base64'));
    return { ok: true, filePath: res.filePath };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

ipcMain.handle('copy-screenshot-data', (_, dataUrl) => {
  try {
    const img = nativeImage.createFromDataURL(String(dataUrl || ''));
    if (img.isEmpty()) return { ok: false };
    clipboard.writeImage(img);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

ipcMain.handle('get-capture-sources', async () => {
  try {
    const sources = await desktopCapturer.getSources({
      types: ['window', 'screen'],
      thumbnailSize: { width: 220, height: 124 }
    });
    return {
      ok: true,
      sources: sources.map(s => ({
        id: s.id,
        name: s.name || 'Display',
        isScreen: String(s.id || '').startsWith('screen:'),
        thumb: s.thumbnail && !s.thumbnail.isEmpty() ? s.thumbnail.toDataURL() : ''
      }))
    };
  } catch (e) {
    return { ok: false, error: e.message, sources: [] };
  }
});

ipcMain.handle('save-recording-buffer', async (_, payload) => {
  try {
    const data = payload && payload.data;
    if (!data) return { ok: false, error: 'Empty recording' };
    const res = await dialog.showSaveDialog(mainWindow, {
      title: 'Save Screen Recording',
      defaultPath: path.join(app.getPath('videos'), stampFileName('Shersha-Recording', 'webm')),
      filters: [{ name: 'WebM Video', extensions: ['webm'] }]
    });
    if (res.canceled || !res.filePath) return { ok: false, canceled: true };
    fs.writeFileSync(res.filePath, Buffer.from(data));
    return { ok: true, filePath: res.filePath };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

// ===== PRO BACKGROUND AUTO-UPDATER (v1.6.0) =====
let bgUpdateState = { stage: 'idle', version: '', progress: 0, text: '', filePath: '' };
let bgUpdateInFlight = false;

function emitBgUpdate(patch) {
  bgUpdateState = Object.assign({}, bgUpdateState, patch);
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('bg-update-status', bgUpdateState);
  }
}

async function runBackgroundUpdateCheck() {
  if (bgUpdateInFlight || settings.autoDownloadUpdates === false) return;
  bgUpdateInFlight = true;
  const currentVersion = app.getVersion();
  try {
    const res = await fetch('https://api.github.com/repos/taufiqueshersha/shersha-browser-desktop/releases/latest', {
      headers: { 'User-Agent': `ShershaBrowser/${currentVersion}`, 'Accept': 'application/vnd.github+json' }
    });
    if (!res.ok) { bgUpdateInFlight = false; return; }
    const data = await res.json();
    const latestVersion = String(data.tag_name || data.name || currentVersion).replace(/^v/i, '');
    if (compareSemver(latestVersion, currentVersion) <= 0) {
      emitBgUpdate({ stage: 'up_to_date', version: currentVersion, progress: 0, text: '' });
      bgUpdateInFlight = false;
      return;
    }
    const assets = Array.isArray(data.assets) ? data.assets : [];
    const setupAsset = assets.find(a => /setup.*\.exe$/i.test(a.name || '')) || assets.find(a => /\.exe$/i.test(a.name || '')) || null;
    if (!setupAsset || !setupAsset.browser_download_url) { bgUpdateInFlight = false; return; }

    const updDir = path.join(app.getPath('downloads'), 'Shersha_Updates');
    fs.mkdirSync(updDir, { recursive: true });
    const safeName = String(setupAsset.name || `Shersha_Browser_${latestVersion}.exe`).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
    const outPath = path.join(updDir, safeName);

    // Already downloaded in background?
    if (fs.existsSync(outPath) && (!setupAsset.size || fs.statSync(outPath).size >= setupAsset.size * 0.95)) {
      emitBgUpdate({ stage: 'ready', version: latestVersion, progress: 100, text: `Update v${latestVersion} ready to install`, filePath: outPath });
      bgUpdateInFlight = false;
      return;
    }

    emitBgUpdate({ stage: 'downloading', version: latestVersion, progress: 0, text: `Downloading update v${latestVersion}… 0%`, filePath: '' });
    const dl = await fetch(setupAsset.browser_download_url, {
      headers: { 'User-Agent': `ShershaBrowser/${currentVersion}` },
      redirect: 'follow'
    });
    if (!dl.ok) throw new Error(`HTTP ${dl.status}`);
    const total = Number(dl.headers.get('content-length') || setupAsset.size || 0);
    const tmpPath = outPath + '.part';
    const ws = fs.createWriteStream(tmpPath);
    const reader = dl.body.getReader();
    let got = 0;
    let lastEmit = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      ws.write(Buffer.from(value));
      got += value.length;
      const now = Date.now();
      if (now - lastEmit >= 350) {
        lastEmit = now;
        const pct = total > 0 ? Math.min(99, Math.floor((got * 100) / total)) : 0;
        const mbGot = (got / 1048576).toFixed(1);
        const mbTot = total > 0 ? ` / ${(total / 1048576).toFixed(1)} MB` : ' MB';
        emitBgUpdate({ stage: 'downloading', version: latestVersion, progress: pct, text: `Updating v${latestVersion} (${pct}% • ${mbGot}${mbTot})` });
      }
    }
    await new Promise(resolve => ws.end(resolve));
    try { if (fs.existsSync(outPath)) fs.unlinkSync(outPath); } catch (_) {}
    fs.renameSync(tmpPath, outPath);
    emitBgUpdate({ stage: 'ready', version: latestVersion, progress: 100, text: `Update v${latestVersion} ready to install`, filePath: outPath });
  } catch (err) {
    emitBgUpdate({ stage: 'idle', progress: 0, text: '' });
  } finally {
    bgUpdateInFlight = false;
  }
}

ipcMain.handle('boost-site-cache', async (_, origin) => {
  try {
    const targetOrigin = origin || 'https://br.smartpds.nic.in';
    const pSes = session.fromPartition('persist:shersha_main');
    await pSes.clearStorageData({ origin: targetOrigin, storages: ['serviceworkers', 'cachestorage', 'shadercache'] });
    if (typeof pSes.preconnect === 'function') {
      pSes.preconnect({ url: targetOrigin, numSockets: 8 });
    }
    return { ok: true, origin: targetOrigin };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

ipcMain.handle('get-bg-update-state', () => bgUpdateState);
ipcMain.handle('trigger-bg-update-check', () => {
  runBackgroundUpdateCheck().catch(() => {});
  return { ok: true };
});
ipcMain.handle('install-downloaded-update', async (_, filePath) => {
  const fp = filePath || bgUpdateState.filePath;
  if (!fp || !fs.existsSync(fp)) return { ok: false, error: 'Installer file not found.' };
  const openErr = await shell.openPath(fp);
  if (openErr) return { ok: false, error: openErr };
  setTimeout(() => {
    try { if (shareServer) shareServer.close(); } catch (_) {}
    try { app.exit(0); } catch (_) { app.quit(); }
  }, 800);
  return { ok: true };
});

app.whenReady().then(() => {
  try { powerSaveBlocker.start('prevent-app-suspension'); } catch (_) {}
  createWindow();
  // Silent background check 5s after launch & every 30 min
  setTimeout(() => { runBackgroundUpdateCheck().catch(() => {}); }, 5000);
  setInterval(() => { runBackgroundUpdateCheck().catch(() => {}); }, 30 * 60 * 1000);
  // Keep SmartPDS Bihar TCP/TLS sockets warm every 4 minutes
  setInterval(() => {
    try {
      const pSes = session.fromPartition('persist:shersha_main');
      if (pSes && typeof pSes.preconnect === 'function') {
        pSes.preconnect({ url: 'https://br.smartpds.nic.in', numSockets: 4 });
      }
    } catch (_) {}
  }, 4 * 60 * 1000);
  if (settings.customDns && settings.customDns !== 'default') {
    applySecureDns(settings.customDns, settings.customDnsUrl);
  }
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
