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
  unlockRightClickCopy: true,
  httpsOnly: true,
  block3pCookies: false,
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
    const isGov = u.includes('.gov.in') || u.includes('.nic.in');
    if (isGov) return callback({});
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

const UNLOCK_RIGHT_CLICK_COPY_JS = "(function(){try{function u(doc,win){if(!doc)return;var id='shersha-unlock-copy-css';if(!doc.getElementById(id)){var s=doc.createElement('style');s.id=id;s.textContent='*,*::before,*::after{-webkit-user-select:text!important;-moz-user-select:text!important;-ms-user-select:text!important;user-select:text!important;-webkit-touch-callout:default!important;}';(doc.head||doc.documentElement).appendChild(s);}var evs=['oncontextmenu','onselectstart','oncopy','oncut','ondragstart','onmousedown'];function cl(el){if(!el)return;evs.forEach(function(k){try{el[k]=null;}catch(e){}try{if(el.removeAttribute)el.removeAttribute(k);}catch(e){}});}cl(win);cl(doc);cl(doc.documentElement);cl(doc.body);if(doc.querySelectorAll){doc.querySelectorAll('[oncontextmenu],[onselectstart],[oncopy],[oncut],[ondragstart]').forEach(cl);}if(win&&!win.__shershaUnlockActive){win.__shershaUnlockActive=true;['contextmenu','selectstart','copy','cut','dragstart'].forEach(function(t){win.addEventListener(t,function(e){e.stopPropagation();},true);});['mousedown','mouseup'].forEach(function(t){win.addEventListener(t,function(e){if(e.button===2)e.stopPropagation();},true);});win.addEventListener('keydown',function(e){if((e.ctrlKey||e.metaKey)&&['c','x','a','u'].indexOf((e.key||'').toLowerCase())!==-1){e.stopPropagation();}},true);try{if(doc.body){new MutationObserver(function(ms){ms.forEach(function(m){if(m.addedNodes){m.addedNodes.forEach(function(n){if(n&&n.nodeType===1){cl(n);if(n.querySelectorAll)n.querySelectorAll('[oncontextmenu],[onselectstart],[oncopy]').forEach(cl);}});}});}).observe(doc.body,{childList:true,subtree:true});}}catch(e){}}}u(document,window);document.querySelectorAll('iframe').forEach(function(f){try{u(f.contentDocument,f.contentWindow);}catch(e){}});}catch(e){}})();";

// Right-click context menu & Right-Click/Copy Unlocker for <webview>
app.on('web-contents-created', (_, contents) => {
  if (contents.getType() === 'webview') {
    const injectUnlock = () => {
      const curUrl = (contents.getURL() || '').toLowerCase();
      if (curUrl.includes('.gov.in') || curUrl.includes('.nic.in')) return;
      if (settings.unlockRightClickCopy !== false) {
        contents.executeJavaScript(UNLOCK_RIGHT_CLICK_COPY_JS).catch(() => {});
      }
    };
    contents.on('dom-ready', injectUnlock);
    contents.on('did-finish-load', injectUnlock);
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
            { label: 'Image Compressor (50 / 100 / 200 KB)', click: () => openImageCompressorWindow() }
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
          label: 'Inspect Element',
          click: () => {
            if (!contents.isDevToolsOpened()) {
              contents.openDevTools({ mode: 'right', activate: true });
            }
            contents.inspectElement(params.x, params.y);
          }
        },
        {
          label: 'DevTools (Dock Bottom)',
          click: () => contents.openDevTools({ mode: 'bottom', activate: true })
        },
        {
          label: 'DevTools (Detach Window)',
          click: () => contents.openDevTools({ mode: 'detach', activate: true })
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
        const isCtrlShiftI = input.control && input.shift && input.key.toLowerCase() === 'i';
        if (isF12 || isCtrlShiftI) {
          event.preventDefault();
          if (contents.isDevToolsOpened()) {
            contents.closeDevTools();
          } else {
            contents.openDevTools({ mode: 'right', activate: true });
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
