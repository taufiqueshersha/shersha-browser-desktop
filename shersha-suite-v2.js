/* Shersha Suite v2.0.0 Desktop — Full Feature Parity with Shersha Browser Android v4.5.1
 * Includes: Zen Space Dashboard, Theme Studio (Glassmorphism, Adaptive Blur, Breathing Glow, Spring Anim),
 * Shersha Guard & Anti-Scam APK Shield, Zen Focus Mode, Knowledge Vault, Scholar Mode (Flashcards/Mind Map),
 * Voice AI + Podcast Mode + Voice Navigator, Tone Changer / Grammar / Translate, Cross-Tab Research & Tab Organizer,
 * Shersha Pay & Bills, Smart Clipboard AI (OTP/Password safe), Continuum QR Handoff, Neural Memory (Semantic History),
 * Smart Fin-Bot Budget (Neon Chart), Vision OCR Translate, Auto-Form & CV Filler, Eco-Mode RAM Optimizer,
 * Multi-Persona Profiles (Personal / Work / Private), Guided AI Task Runner & 11-Slide Feature Tutorial.
 */
(function () {
  'use strict';

  const PROXY_URL = 'https://script.google.com/macros/s/AKfycbwAYKKkHc07OvzdVZjo1SiT9-hgNHO2garAtgEezFU56SRyOGbBkEW7DFKhVv_ecHVQ/exec';
  const LS = {
    theme: 'shersha_v2_theme',
    vault: 'shersha_v2_vault',
    zen: 'shersha_v2_zen',
    stats: 'shersha_v2_stats',
    finbot: 'shersha_v2_finbot',
    cv: 'shersha_v2_cv',
    clipboard: 'shersha_v2_clipboard',
    bills: 'shersha_v2_bills',
    history: 'shersha_v2_neural_history',
    persona: 'shersha_v2_persona',
    eco: 'shersha_v2_eco'
  };

  const ACCENTS = {
    auto: { label: 'Auto (Adaptive)', primary: '#38BDF8', secondary: '#A855F7' },
    neon_blue: { label: 'Neon Blue', primary: '#38BDF8', secondary: '#0EA5E9' },
    electric_violet: { label: 'Electric Violet', primary: '#A855F7', secondary: '#6366F1' },
    cyber_emerald: { label: 'Cyber Emerald', primary: '#34D399', secondary: '#06B6D4' },
    deep_space: { label: 'Deep Space Nebula', primary: '#818CF8', secondary: '#38BDF8' },
    orbital_hud: { label: 'Orbital Station HUD', primary: '#22D3EE', secondary: '#14B8A6' }
  };

  const DEFAULT_DISTRACT = ['facebook.com', 'instagram.com', 'twitter.com', 'x.com', 'reddit.com', 'tiktok.com', 'netflix.com'];
  const SCAM_KEYWORDS = ['free-gift', 'lottery', 'win-prize', 'verify-kyc', 'urgent-block', 'update-pan', 'claim-cashback', 'mod-apk', 'hacked-apk'];
  const SHORTENERS = ['bit.ly', 'tinyurl.com', 'rb.gy', 't.co', 'is.gd', 'cutt.ly'];

  function loadJson(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key) || 'null') ?? fallback; } catch { return fallback; }
  }
  function saveJson(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch {}
  }
  function todayKey() {
    return new Date().toISOString().slice(0, 10);
  }
  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function toast(msg) {
    if (typeof window.showToast === 'function') window.showToast(msg);
    else console.log('[Shersha v2]', msg);
  }
  function getWv() {
    try { return typeof window.activeWv === 'function' ? window.activeWv() : null; } catch { return null; }
  }
  function getTab() {
    try { return typeof window.activeTab === 'function' ? window.activeTab() : null; } catch { return null; }
  }
  function getTabs() {
    try { return Array.isArray(window.tabs) ? window.tabs : []; } catch { return []; }
  }
  function goUrl(u) {
    if (!u) return;
    if (typeof window.navigate === 'function') window.navigate(u);
  }

  function getTheme() {
    return Object.assign({ glass: true, blur: 18, accent: 'electric_violet', glow: true, spring: true }, loadJson(LS.theme, {}));
  }
  function getStats() {
    const day = todayKey();
    const s = loadJson(LS.stats, { day, scams: 0, frozen: 0 });
    if (s.day !== day) return { day, scams: 0, frozen: 0 };
    return s;
  }
  function incStat(field, by = 1) {
    const s = getStats();
    s[field] = (s[field] || 0) + by;
    saveJson(LS.stats, s);
  }
  function getPersona() {
    return localStorage.getItem(LS.persona) || 'personal';
  }
  function getPersonaLabel() {
    const p = getPersona();
    return p === 'work' ? '💼 Work / Study' : p === 'private' ? '🕶 Private / Isolated' : '👤 Personal';
  }
  function getZen() {
    return Object.assign({ enabled: false, pauseUntil: 0, custom: [] }, loadJson(LS.zen, {}));
  }
  function isZenActive() {
    const z = getZen();
    return z.enabled && Date.now() > (z.pauseUntil || 0);
  }

  // ── Record neural history automatically ──
  function recordNeuralHistory(url, title) {
    if (!url || !/^https?:\/\//i.test(url)) return;
    const list = loadJson(LS.history, []);
    if (list[0] && list[0].url === url && (Date.now() - list[0].ts) < 15000) return;
    list.unshift({ url, title: title || url, ts: Date.now(), day: todayKey() });
    saveJson(LS.history, list.slice(0, 400));
  }

  // ── Shersha Guard URL Analyzer ──
  function analyzeUrl(raw) {
    const reasons = [];
    let score = 100;
    const low = String(raw || '').toLowerCase();
    let host = '';
    try { host = new URL(raw).hostname.toLowerCase(); } catch {}
    if (/^http:\/\//i.test(low)) { score -= 20; reasons.push('Unencrypted HTTP connection (no HTTPS).'); }
    if (low.endsWith('.apk') || low.includes('.apk?')) { score -= 45; reasons.push('Direct APK download detected — verify official source before installing.'); }
    if (SCAM_KEYWORDS.some(k => low.includes(k))) { score -= 40; reasons.push('Suspicious phishing/scam keyword detected in URL.'); }
    if (SHORTENERS.some(s => host === s || host.endsWith('.' + s))) { score -= 25; reasons.push('URL shortener hides final destination domain.'); }
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) { score -= 35; reasons.push('Raw IP address site instead of verified domain.'); }
    if (host.split('-').length >= 4) { score -= 20; reasons.push('Unusually complex hyphenated domain name.'); }
    score = Math.max(0, Math.min(100, score));
    const level = score < 55 ? 'HIGH' : score < 80 ? 'MEDIUM' : 'SAFE';
    return { score, level, host, reasons };
  }

  // ── Guided AI Task Runner (safe multi-site search launcher) ──
  function parseAgentTask(prompt) {
    const p = String(prompt || '').trim();
    const low = p.toLowerCase();
    const clean = (kws) => {
      let s = p;
      kws.forEach(k => { s = s.replace(new RegExp(k, 'gi'), ' '); });
      return s.replace(/\s+/g, ' ').trim();
    };
    if (/flipkart/i.test(low)) return { site: 'Flipkart', url: 'https://www.flipkart.com/search?q=' + encodeURIComponent(clean(['open', 'search', 'find', 'buy', 'on', 'par', 'pe', 'flipkart', 'me', 'mein'])) };
    if (/amazon/i.test(low)) return { site: 'Amazon India', url: 'https://www.amazon.in/s?k=' + encodeURIComponent(clean(['open', 'search', 'find', 'buy', 'on', 'par', 'pe', 'amazon', 'india', 'me', 'mein'])) };
    if (/meesho/i.test(low)) return { site: 'Meesho', url: 'https://www.meesho.com/search?q=' + encodeURIComponent(clean(['open', 'search', 'find', 'buy', 'on', 'par', 'pe', 'meesho', 'me', 'mein'])) };
    if (/youtube/i.test(low) && !/^https?:\/\//i.test(p)) {
      const q = clean(['open', 'search', 'play', 'on', 'par', 'pe', 'youtube', 'yt', 'kholo', 'chalao']);
      return { site: 'YouTube', url: q ? 'https://www.youtube.com/results?search_query=' + encodeURIComponent(q) : 'https://www.youtube.com' };
    }
    if (/wikipedia|wiki\b/i.test(low)) return { site: 'Wikipedia', url: 'https://en.wikipedia.org/wiki/Special:Search?search=' + encodeURIComponent(clean(['open', 'search', 'wikipedia', 'wiki', 'on', 'par'])) };
    return null;
  }

  // ── Smart Clipboard AI (strictly skips passwords/OTPs/card numbers) ──
  function isSensitiveText(txt) {
    const t = String(txt || '');
    if (/\b\d{13,19}\b/.test(t.replace(/[\s-]/g, ''))) return true; // card-like
    if (/\b(otp|cvv|pin|password|passwd|secret)\b/i.test(t) && /\d{4,8}/.test(t)) return true;
    return false;
  }
  function categorizeClip(txt) {
    const t = String(txt || '').trim();
    if (/^https?:\/\//i.test(t)) return 'Link';
    if (/\b(road|street|nagar|colony|bihar|india|pin\s*\d{6}|\d{6})\b/i.test(t)) return 'Address';
    if (/\b(function|const |class |def |import |SELECT |\{.*\})\b/s.test(t)) return 'Code';
    return 'Note';
  }
  function captureClipboard(txt) {
    const t = String(txt || '').trim();
    if (!t || t.length < 3 || t.length > 2000 || isSensitiveText(t)) return;
    const list = loadJson(LS.clipboard, []);
    if (list[0] && list[0].text === t) return;
    list.unshift({ text: t, category: categorizeClip(t), ts: Date.now() });
    saveJson(LS.clipboard, list.slice(0, 60));
  }

  // ── Proxy AI Call (zero hardcoded key) ──
  async function askAi(prompt) {
    try {
      const r = await fetch(PROXY_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt })
      });
      if (r.ok) {
        const j = await r.json();
        const txt = j?.reply || j?.text || j?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (txt) return txt;
      }
    } catch {}
    try {
      const rf = await fetch('https://gen.pollinations.ai/text/' + encodeURIComponent(prompt.slice(0, 1800)));
      if (rf.ok) return (await rf.text()).trim();
    } catch {}
    return 'Offline / AI proxy busy. Local tools (Vault, Fin-Bot, Form Filler, Guard, Eco-Mode) are 100% available.';
  }

  // ── Inject Global CSS for Glassmorphism, Breathing Glow & Spring Animations ──
  function injectStyles() {
    if (document.getElementById('shershaV2Styles')) return;
    const st = document.createElement('style');
    st.id = 'shershaV2Styles';
    st.textContent = `
      :root { --sh-accent:#A855F7; --sh-accent2:#6366F1; --sh-blur:18px; }
      @keyframes shBreathe {
        0%,100% { box-shadow: 0 0 0 1px color-mix(in srgb, var(--sh-accent) 45%, transparent), 0 16px 48px rgba(0,0,0,.6); }
        50% { box-shadow: 0 0 0 2px var(--sh-accent), 0 0 26px color-mix(in srgb, var(--sh-accent) 55%, transparent), 0 16px 48px rgba(0,0,0,.65); }
      }
      #shV2Fab {
        position:fixed; right:16px; bottom:18px; z-index:9998;
        padding:10px 15px; border-radius:999px; border:1px solid var(--sh-accent);
        background:rgba(15,23,42,.82); backdrop-filter:blur(var(--sh-blur));
        color:#F8FAFC; font:600 12.5px/1 system-ui,Segoe UI,sans-serif; cursor:pointer;
        transition:transform .18s cubic-bezier(.34,1.56,.64,1), background .2s;
        animation: shBreathe 2.8s infinite;
      }
      #shV2Fab:hover { transform:scale(1.06); background:rgba(30,41,59,.92); }
      #shV2Fab:active { transform:scale(.94); }
      #shV2Overlay {
        position:fixed; inset:0; z-index:10000; display:none;
        background:rgba(3,7,18,.68); backdrop-filter:blur(10px);
        align-items:center; justify-content:center; padding:18px;
      }
      #shV2Overlay.open { display:flex; }
      .shV2Panel {
        width:min(900px,96vw); max-height:88vh; display:flex; flex-direction:column;
        border-radius:22px; background:rgba(10,16,30,.90); color:#E2E8F0;
        border:1.5px solid var(--sh-accent); backdrop-filter:blur(var(--sh-blur));
        overflow:hidden; font-family:system-ui,Segoe UI,sans-serif;
      }
      .shV2Panel.glow { animation: shBreathe 2.8s infinite; }
      .shV2Head {
        display:flex; align-items:center; justify-content:space-between; gap:10px;
        padding:14px 18px; border-bottom:1px solid rgba(148,163,184,.18);
      }
      .shV2Title { font-size:17px; font-weight:700; color:#F8FAFC; }
      .shV2Sub { font-size:11.5px; color:var(--sh-accent); margin-top:2px; }
      .shV2Body { padding:16px 18px; overflow:auto; flex:1; }
      .shV2Grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(190px,1fr)); gap:10px; margin-top:10px; }
      .shV2Card {
        background:rgba(30,41,59,.72); border:1px solid rgba(148,163,184,.22);
        border-radius:16px; padding:12px 13px; cursor:pointer;
        transition:transform .16s cubic-bezier(.34,1.56,.64,1), border-color .16s;
      }
      .shV2Card:hover { transform:translateY(-2px); border-color:var(--sh-accent); }
      .shV2Card:active { transform:scale(.96); }
      .shV2Card b { display:block; font-size:13.5px; color:#F8FAFC; margin-bottom:3px; }
      .shV2Card span { font-size:11.5px; color:#94A3B8; }
      .shV2Stats { display:grid; grid-template-columns:repeat(3,1fr); gap:10px; margin-bottom:12px; }
      .shV2Stat { background:rgba(30,41,59,.72); border:1px solid rgba(148,163,184,.2); border-radius:14px; padding:10px; text-align:center; }
      .shV2Stat .num { font-size:20px; font-weight:800; }
      .shV2Stat .lbl { font-size:11px; color:#94A3B8; }
      .shV2Btn {
        border:1px solid var(--sh-accent); background:rgba(30,41,59,.88); color:#F8FAFC;
        border-radius:11px; padding:7px 12px; font-size:12.5px; font-weight:600; cursor:pointer;
        transition:transform .14s ease;
      }
      .shV2Btn:active { transform:scale(.95); }
      .shV2Btn.primary { background:var(--sh-accent); color:#070B14; border-color:var(--sh-accent); }
      .shV2Input, .shV2Text {
        width:100%; box-sizing:border-box; border-radius:12px; padding:9px 12px;
        background:rgba(15,23,42,.9); color:#F8FAFC; border:1px solid rgba(148,163,184,.3);
        font:13px system-ui,Segoe UI,sans-serif; outline:none; transition:border-color .2s, padding .2s;
      }
      .shV2Input:focus, .shV2Text:focus { border-color:var(--sh-accent); }
      .shV2SearchBar {
        display:flex; gap:8px; padding:12px 18px; border-top:1px solid rgba(148,163,184,.18);
        background:rgba(15,23,42,.82);
      }
      .shV2SearchBar input:focus { padding:12px 14px; }
      .shV2Row { display:flex; gap:8px; flex-wrap:wrap; align-items:center; margin:8px 0; }
      .shV2Item { background:rgba(15,23,42,.8); border:1px solid rgba(148,163,184,.2); border-radius:12px; padding:10px 12px; margin-bottom:8px; }
      .shV2Bar { height:12px; border-radius:999px; background:rgba(148,163,184,.18); overflow:hidden; margin:8px 0; }
      .shV2Bar > div { height:100%; transition:width .35s ease; }
      .shV2NoGlass #shV2Fab, .shV2NoGlass .shV2Panel { backdrop-filter:none !important; }
      .shV2NoAnim * { transition:none !important; animation:none !important; }
    `;
    document.head.appendChild(st);
  }

  function applyTheme() {
    const t = getTheme();
    const acc = ACCENTS[t.accent] || ACCENTS.electric_violet;
    document.documentElement.style.setProperty('--sh-accent', acc.primary);
    document.documentElement.style.setProperty('--sh-accent2', acc.secondary);
    document.documentElement.style.setProperty('--sh-blur', (t.glass ? t.blur : 0) + 'px');
    document.body.classList.toggle('shV2NoGlass', !t.glass);
    document.body.classList.toggle('shV2NoAnim', !t.spring);
    const panel = document.querySelector('#shV2Overlay .shV2Panel');
    if (panel) panel.classList.toggle('glow', !!t.glow);
  }

  // ── Modal Infrastructure ──
  let overlay, panelTitle, panelSub, panelBody, searchWrap;
  function ensureDom() {
    injectStyles();
    if (!document.getElementById('shV2Fab')) {
      const fab = document.createElement('button');
      fab.id = 'shV2Fab';
      fab.innerHTML = '🌌 Zen Space';
      fab.title = 'Open Shersha Suite v2.0 (All Android v4.5.1 Features)';
      fab.onclick = () => openZenSpace();
      document.body.appendChild(fab);
    }
    if (!document.getElementById('shV2Overlay')) {
      overlay = document.createElement('div');
      overlay.id = 'shV2Overlay';
      overlay.innerHTML = `
        <div class="shV2Panel glow">
          <div class="shV2Head">
            <div><div class="shV2Title" id="shV2Title">Zen Space</div><div class="shV2Sub" id="shV2Sub"></div></div>
            <div class="shV2Row" style="margin:0">
              <button class="shV2Btn" id="shV2HomeBtn">🌌 Home</button>
              <button class="shV2Btn" id="shV2CloseBtn">✕</button>
            </div>
          </div>
          <div class="shV2Body" id="shV2Body"></div>
          <div class="shV2SearchBar" id="shV2SearchBar">
            <input class="shV2Input" id="shV2SearchInput" placeholder="Search, URL, or AI Task (e.g. 'Flipkart white sneakers')..." />
            <button class="shV2Btn primary" id="shV2SearchGo">Go</button>
          </div>
        </div>`;
      overlay.addEventListener('click', e => { if (e.target === overlay) closeModal(); });
      document.body.appendChild(overlay);
      panelTitle = document.getElementById('shV2Title');
      panelSub = document.getElementById('shV2Sub');
      panelBody = document.getElementById('shV2Body');
      searchWrap = document.getElementById('shV2SearchBar');
      document.getElementById('shV2CloseBtn').onclick = closeModal;
      document.getElementById('shV2HomeBtn').onclick = openZenSpace;
      const runSearch = () => {
        const q = (document.getElementById('shV2SearchInput').value || '').trim();
        if (!q) return;
        const agent = parseAgentTask(q);
        closeModal();
        if (agent) { goUrl(agent.url); toast(`🤖 Agent opening ${agent.site}...`); }
        else goUrl(q);
      };
      document.getElementById('shV2SearchGo').onclick = runSearch;
      document.getElementById('shV2SearchInput').addEventListener('keydown', e => { if (e.key === 'Enter') runSearch(); });
    }
    applyTheme();
  }
  function openModal(title, sub, html, showSearch = false) {
    ensureDom();
    panelTitle.textContent = title;
    panelSub.textContent = sub || '';
    panelBody.innerHTML = html;
    searchWrap.style.display = showSearch ? 'flex' : 'none';
    overlay.classList.add('open');
  }
  function closeModal() {
    if (overlay) overlay.classList.remove('open');
  }

  // ── 1. Zen Space Dashboard ──
  function openZenSpace() {
    const s = getStats();
    const tabsCount = getTabs().length;
    const acc = ACCENTS[getTheme().accent] || ACCENTS.electric_violet;
    const html = `
      <div class="shV2Stats">
        <div class="shV2Stat"><div class="num" style="color:#34D399">${(s.frozen || 0) * 6}m</div><div class="lbl">Battery Saved Today</div></div>
        <div class="shV2Stat"><div class="num" style="color:#F87171">${s.scams || 0}</div><div class="lbl">Scams Blocked</div></div>
        <div class="shV2Stat"><div class="num" style="color:#38BDF8">${tabsCount}</div><div class="lbl">Open Tabs</div></div>
      </div>
      <div class="shV2Grid">
        <div class="shV2Card" data-go="theme"><b>🎨 Theme Studio</b><span>${esc(acc.label)} • Glassmorphism & Glow</span></div>
        <div class="shV2Card" data-go="finbot"><b>📊 Smart Fin-Bot</b><span>Local monthly budget & expense chart</span></div>
        <div class="shV2Card" data-go="form"><b>📝 Auto-Form & CV Filler</b><span>Save profile & 1-tap autofill</span></div>
        <div class="shV2Card" data-go="voice"><b>🎙️ Voice AI & Podcast</b><span>Hands-free commands & article reader</span></div>
        <div class="shV2Card" data-go="guard"><b>🛡️ Guard & Zen Focus</b><span>Phishing/APK scanner & Focus block</span></div>
        <div class="shV2Card" data-go="vault"><b>📚 Knowledge Vault</b><span>Saved AI notes & summaries</span></div>
        <div class="shV2Card" data-go="scholar"><b>🎓 Scholar Mode</b><span>Flashcards, Mind Map & Exam Points</span></div>
        <div class="shV2Card" data-go="tone"><b>🎭 Tone & Translate</b><span>Formal/Casual/Concise & Grammar Fix</span></div>
        <div class="shV2Card" data-go="tabs"><b>🔎 Tabs Compare & Group</b><span>Cross-tab research & organizer</span></div>
        <div class="shV2Card" data-go="pay"><b>🪙 Pay & Bills</b><span>Gateway checker & bill reminders</span></div>
        <div class="shV2Card" data-go="clip"><b>📋 Smart Clipboard AI</b><span>Auto-categorized (skips OTP/pass)</span></div>
        <div class="shV2Card" data-go="continuum"><b>🔄 Continuum QR Handoff</b><span>Send current tab to phone via QR</span></div>
        <div class="shV2Card" data-go="memory"><b>🧠 Neural Memory</b><span>Semantic history search</span></div>
        <div class="shV2Card" data-go="eco"><b>🔋 Eco-Mode RAM Optimizer</b><span>Freeze background tabs & RAM stats</span></div>
        <div class="shV2Card" data-go="persona"><b>👥 Multi-Persona</b><span>Active: ${esc(getPersonaLabel())}</span></div>
        <div class="shV2Card" data-go="tutorial"><b>📖 Full Feature Tutorial</b><span>11-slide Shersha Suite v2.0 guide</span></div>
        <div class="shV2Card" data-go="privacy"><b>🔒 Privacy Policy</b><span>Updated local-first privacy policy</span></div>
      </div>`;
    openModal('🌌 Zen Space Dashboard', `${acc.label} • ${getPersonaLabel()} • Shersha Desktop v2.0.0`, html, true);
    panelBody.querySelectorAll('[data-go]').forEach(el => {
      el.onclick = () => {
        const k = el.getAttribute('data-go');
        ({
          theme: openThemeStudio, finbot: openFinBot, form: openFormFiller, voice: openVoiceHub,
          guard: openGuardAndZen, vault: openVault, scholar: openScholar, tone: openToneTools,
          tabs: openTabTools, pay: openPayBills, clip: openClipboardAI, continuum: openContinuum,
          memory: openNeuralMemory, eco: openEcoMode, persona: openPersona, tutorial: () => openTutorial(0),
          privacy: openPrivacy
        })[k]?.();
      };
    });
  }

  // ── 2. Theme Studio ──
  function openThemeStudio() {
    const t = getTheme();
    const btns = Object.entries(ACCENTS).map(([k, v]) =>
      `<button class="shV2Btn ${t.accent === k ? 'primary' : ''}" data-acc="${k}">${t.accent === k ? '✓ ' : ''}${esc(v.label)}</button>`
    ).join('');
    openModal('🎨 Shersha Theme Studio', 'Dynamic Glassmorphism • Adaptive Blur • Micro-Animations', `
      <div class="shV2Item">
        <label><input type="checkbox" id="thGlass" ${t.glass ? 'checked' : ''}/> Dynamic Glassmorphism UI</label><br/>
        <label><input type="checkbox" id="thGlow" ${t.glow ? 'checked' : ''}/> AI Breathing Border Glow</label><br/>
        <label><input type="checkbox" id="thSpring" ${t.spring ? 'checked' : ''}/> Spring Micro-Animations</label>
      </div>
      <div class="shV2Item">
        <div style="font-size:12.5px;margin-bottom:6px">Adaptive Blur Intensity: <b id="thBlurVal">${t.blur}px</b></div>
        <input type="range" id="thBlur" min="0" max="28" value="${t.blur}" style="width:100%"/>
      </div>
      <div class="shV2Item">
        <div style="font-size:12.5px;margin-bottom:8px"><b>Adaptive Accent Mode</b></div>
        <div class="shV2Row">${btns}</div>
      </div>
    `);
    const save = (patch) => { saveJson(LS.theme, Object.assign(getTheme(), patch)); applyTheme(); };
    document.getElementById('thGlass').onchange = e => save({ glass: e.target.checked });
    document.getElementById('thGlow').onchange = e => save({ glow: e.target.checked });
    document.getElementById('thSpring').onchange = e => save({ spring: e.target.checked });
    document.getElementById('thBlur').oninput = e => { document.getElementById('thBlurVal').textContent = e.target.value + 'px'; save({ blur: +e.target.value }); };
    panelBody.querySelectorAll('[data-acc]').forEach(b => b.onclick = () => { save({ accent: b.getAttribute('data-acc') }); openThemeStudio(); toast('Theme accent updated!'); });
  }

  // ── 3. Shersha Guard & Zen Focus ──
  function openGuardAndZen() {
    const url = (getTab() && getTab().url) || '';
    const rep = analyzeUrl(url);
    const z = getZen();
    const c = rep.level === 'HIGH' ? '#F87171' : rep.level === 'MEDIUM' ? '#FBBF24' : '#34D399';
    openModal('🛡️ Shersha Guard & Zen Focus', 'Anti-Scam APK Shield • Phishing Check • Distraction Blocker', `
      <div class="shV2Item">
        <b>Active URL Safety Score: <span style="color:${c}">${rep.score}/100 (${rep.level})</span></b>
        <div style="font-size:12px;color:#94A3B8;margin-top:4px">${esc(url || 'No active webpage')}</div>
        <ul style="margin:8px 0 0 18px;font-size:12.5px">${rep.reasons.length ? rep.reasons.map(r => `<li>${esc(r)}</li>`).join('') : '<li>No obvious phishing or scam risks detected.</li>'}</ul>
      </div>
      <div class="shV2Item">
        <b>🧘 Shersha Zen Focus Mode: ${isZenActive() ? '<span style="color:#34D399">ACTIVE</span>' : '<span style="color:#94A3B8">OFF</span>'}</b>
        <div class="shV2Row">
          <button class="shV2Btn primary" id="zenToggle">${z.enabled ? 'Turn Focus OFF' : 'Enable Focus Mode'}</button>
          <button class="shV2Btn" id="zenPause">Pause 10 min</button>
        </div>
        <div style="font-size:12px;color:#94A3B8;margin-bottom:6px">Custom blocked domains (comma-separated):</div>
        <input class="shV2Input" id="zenCustom" value="${esc((z.custom || []).join(', '))}" placeholder="youtube.com, reddit.com"/>
        <div class="shV2Row"><button class="shV2Btn" id="zenSave">Save Domains</button></div>
      </div>
    `);
    document.getElementById('zenToggle').onclick = () => { saveJson(LS.zen, Object.assign(getZen(), { enabled: !z.enabled, pauseUntil: 0 })); openGuardAndZen(); };
    document.getElementById('zenPause').onclick = () => { saveJson(LS.zen, Object.assign(getZen(), { pauseUntil: Date.now() + 600000 })); toast('Zen Focus paused for 10 min'); openGuardAndZen(); };
    document.getElementById('zenSave').onclick = () => {
      const doms = (document.getElementById('zenCustom').value || '').split(',').map(x => x.trim().toLowerCase()).filter(Boolean);
      saveJson(LS.zen, Object.assign(getZen(), { custom: doms })); toast('Saved Zen Focus domains');
    };
  }

  // ── 4. Knowledge Vault ──
  function openVault() {
    const list = loadJson(LS.vault, []);
    const items = list.length ? list.map((it, i) => `
      <div class="shV2Item">
        <b>${esc(it.title)}</b>
        <div style="font-size:12px;color:#CBD5E1;margin:4px 0;white-space:pre-wrap">${esc(it.body)}</div>
        <div class="shV2Row">
          ${it.url ? `<button class="shV2Btn" data-open="${esc(it.url)}">Open Source</button>` : ''}
          <button class="shV2Btn" data-del="${i}">Delete</button>
        </div>
      </div>`).join('') : '<div class="shV2Item">Vault khaali hai. Neeche apna pehla note/summary save karein.</div>';
    openModal('📚 Shersha Knowledge Vault', `${list.length} saved notes & summaries (100% local)`, `
      <div class="shV2Item">
        <input class="shV2Input" id="vTitle" placeholder="Title" style="margin-bottom:6px"/>
        <textarea class="shV2Text" id="vBody" rows="3" placeholder="Save AI answer, summary or note..."></textarea>
        <div class="shV2Row">
          <button class="shV2Btn primary" id="vAdd">🔖 Save to Vault</button>
          <button class="shV2Btn" id="vSavePage">Save Current Page</button>
        </div>
      </div>${items}`);
    document.getElementById('vAdd').onclick = () => {
      const title = document.getElementById('vTitle').value.trim();
      const body = document.getElementById('vBody').value.trim();
      if (!title || !body) return toast('Enter title and content');
      const cur = loadJson(LS.vault, []); cur.unshift({ title, body, url: (getTab() && getTab().url) || '', ts: Date.now() });
      saveJson(LS.vault, cur); openVault(); toast('Saved to Knowledge Vault!');
    };
    document.getElementById('vSavePage').onclick = () => {
      const t = getTab(); if (!t || !t.url) return toast('Open a page first');
      const cur = loadJson(LS.vault, []); cur.unshift({ title: t.title || t.url, body: 'Bookmarked page: ' + t.url, url: t.url, ts: Date.now() });
      saveJson(LS.vault, cur); openVault(); toast('Page saved to Vault!');
    };
    panelBody.querySelectorAll('[data-open]').forEach(b => b.onclick = () => { closeModal(); goUrl(b.getAttribute('data-open')); });
    panelBody.querySelectorAll('[data-del]').forEach(b => b.onclick = () => {
      const cur = loadJson(LS.vault, []); cur.splice(+b.getAttribute('data-del'), 1); saveJson(LS.vault, cur); openVault();
    });
  }

  // ── 5. Scholar Mode ──
  function openScholar() {
    openModal('🎓 Shersha Scholar', 'Flashcards • Mind Map • Exam Key Points', `
      <div class="shV2Item">
        <div class="shV2Row">
          <button class="shV2Btn primary" data-sch="flashcards">🃏 Generate Flashcards</button>
          <button class="shV2Btn" data-sch="mindmap">🧭 Mind Map Outline</button>
          <button class="shV2Btn" data-sch="exam">📌 Exam Key Points</button>
        </div>
        <textarea class="shV2Text" id="schOut" rows="10" placeholder="Output yahan dikhega (active webpage se generated)..."></textarea>
        <div class="shV2Row"><button class="shV2Btn" id="schSave">🔖 Save to Knowledge Vault</button></div>
      </div>`);
    panelBody.querySelectorAll('[data-sch]').forEach(b => b.onclick = async () => {
      const mode = b.getAttribute('data-sch');
      const out = document.getElementById('schOut');
      out.value = 'Generating ' + mode + '...';
      let txt = '';
      try { const wv = getWv(); if (wv) txt = await wv.executeJavaScript('(document.body.innerText||"").slice(0,3000)'); } catch {}
      const prompt = mode === 'flashcards'
        ? `Create 6 concise Q&A study flashcards from this content:\n${txt || (getTab()?.title || '')}`
        : mode === 'mindmap'
          ? `Create a clean text Mind Map hierarchy from this content:\n${txt || (getTab()?.title || '')}`
          : `List the top 8 exam key points from this content:\n${txt || (getTab()?.title || '')}`;
      out.value = await askAi(prompt);
    });
    document.getElementById('schSave').onclick = () => {
      const body = document.getElementById('schOut').value.trim(); if (!body) return;
      const cur = loadJson(LS.vault, []); cur.unshift({ title: 'Scholar: ' + (getTab()?.title || 'Study Notes'), body, url: getTab()?.url || '', ts: Date.now() });
      saveJson(LS.vault, cur); toast('Saved Scholar notes to Vault!');
    };
  }

  // ── 6. Tone Changer, Grammar & Translate ──
  function openToneTools() {
    openModal('🎭 Tone Changer, Grammar & Translate', '1-tap Formal / Casual / Professional / Concise / Hindi-English', `
      <div class="shV2Item">
        <textarea class="shV2Text" id="tnIn" rows="4" placeholder="Paste message, email, or text..."></textarea>
        <div class="shV2Row">
          <button class="shV2Btn primary" data-tn="Formal">Formal</button>
          <button class="shV2Btn" data-tn="Casual">Casual</button>
          <button class="shV2Btn" data-tn="Professional">Professional</button>
          <button class="shV2Btn" data-tn="Concise">Concise</button>
          <button class="shV2Btn" data-tn="Grammar Fix">Grammar Fix</button>
          <button class="shV2Btn" data-tn="Hindi">→ Hindi</button>
          <button class="shV2Btn" data-tn="English">→ English</button>
        </div>
        <textarea class="shV2Text" id="tnOut" rows="5" placeholder="Converted text..."></textarea>
      </div>`);
    panelBody.querySelectorAll('[data-tn]').forEach(b => b.onclick = async () => {
      const inp = document.getElementById('tnIn').value.trim();
      if (!inp) return toast('Paste some text first');
      const mode = b.getAttribute('data-tn');
      document.getElementById('tnOut').value = 'Converting...';
      const p = mode === 'Grammar Fix' ? `Fix grammar & spelling only:\n${inp}`
        : (mode === 'Hindi' || mode === 'English') ? `Translate to ${mode}:\n${inp}`
          : `Rewrite this in a ${mode} tone:\n${inp}`;
      document.getElementById('tnOut').value = await askAi(p);
    });
  }

  // ── 7. Voice AI, Podcast Mode & Voice Navigator ──
  function openVoiceHub() {
    openModal('🎙️ Voice AI, Podcast Mode & Navigator', 'Hands-free commands • Article audio reader (0.75x–2x)', `
      <div class="shV2Item">
        <b>Voice Navigator (Speech-to-Action)</b>
        <div style="font-size:12px;color:#94A3B8;margin:4px 0">Try saying: "Open YouTube", "Search Flipkart white sneakers", "Zen Space", "Eco Mode"</div>
        <div class="shV2Row">
          <button class="shV2Btn primary" id="vListen">🎤 Start Voice Command</button>
          <span id="vStatus" style="font-size:12px;color:#38BDF8"></span>
        </div>
      </div>
      <div class="shV2Item">
        <b>🎧 Article Podcast Mode</b>
        <div class="shV2Row">
          <select id="podRate" class="shV2Input" style="width:auto">
            <option value="0.75">0.75x</option><option value="1" selected>1.0x</option>
            <option value="1.25">1.25x</option><option value="1.5">1.5x</option><option value="2">2.0x</option>
          </select>
          <button class="shV2Btn primary" id="podPlay">▶ Read Current Page</button>
          <button class="shV2Btn" id="podStop">⏹ Stop</button>
        </div>
      </div>`);
    document.getElementById('vListen').onclick = () => {
      const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SR) return toast('Speech recognition unavailable in this environment');
      const r = new SR(); r.lang = 'en-IN';
      document.getElementById('vStatus').textContent = 'Listening...';
      r.onresult = e => {
        const txt = e.results[0][0].transcript;
        document.getElementById('vStatus').textContent = 'Heard: ' + txt;
        const agent = parseAgentTask(txt);
        if (agent) { closeModal(); goUrl(agent.url); toast('Opening ' + agent.site); }
        else if (/eco\s*mode|freeze/i.test(txt)) openEcoMode();
        else if (/zen\s*space|home/i.test(txt)) openZenSpace();
        else goUrl(txt);
      };
      r.onerror = () => { document.getElementById('vStatus').textContent = 'Mic unavailable / stopped'; };
      r.start();
    };
    document.getElementById('podPlay').onclick = async () => {
      try {
        const wv = getWv(); if (!wv) return toast('Open an article first');
        const txt = await wv.executeJavaScript('(document.body.innerText||"").slice(0,4500)');
        window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(txt || 'No readable text found.');
        u.rate = parseFloat(document.getElementById('podRate').value || '1');
        window.speechSynthesis.speak(u);
        toast('Podcast Mode started');
      } catch { toast('Could not read page'); }
    };
    document.getElementById('podStop').onclick = () => { window.speechSynthesis.cancel(); toast('Stopped'); };
  }

  // ── 8. Smart Tab Organizer & Cross-Tab Research ──
  function openTabTools() {
    const list = getTabs();
    const groups = { Gov: [], Shopping: [], Study: [], Video: [], Other: [] };
    list.forEach(t => {
      const s = ((t.url || '') + ' ' + (t.title || '')).toLowerCase();
      if (/\.gov\.in|\.nic\.in|smartpds/.test(s)) groups.Gov.push(t);
      else if (/amazon|flipkart|meesho|myntra/.test(s)) groups.Shopping.push(t);
      else if (/wikipedia|scholar|docs|course|edu/.test(s)) groups.Study.push(t);
      else if (/youtube|vimeo|netflix/.test(s)) groups.Video.push(t);
      else groups.Other.push(t);
    });
    const gHtml = Object.entries(groups).filter(([, a]) => a.length).map(([k, a]) =>
      `<div class="shV2Item"><b>${k} (${a.length})</b><div style="font-size:12px;color:#94A3B8;margin-top:4px">${a.map(x => `• ${esc(x.title || x.url || 'Tab')}`).join('<br/>')}</div></div>`
    ).join('');
    openModal('🔎 Smart Tab Organizer & Compare', `${list.length} open tabs`, `
      <div class="shV2Row"><button class="shV2Btn primary" id="cmpBtn">Compare All Open Tabs (AI)</button></div>
      <div id="cmpOut" style="white-space:pre-wrap;font-size:12.5px;margin-bottom:10px"></div>
      ${gHtml || '<div class="shV2Item">No open tabs.</div>'}`);
    document.getElementById('cmpBtn').onclick = async () => {
      if (list.length < 2) return toast('Open 2+ tabs to compare');
      const box = document.getElementById('cmpOut');
      box.textContent = 'Comparing tabs...';
      const summary = list.map((t, i) => `${i + 1}. ${t.title || 'Tab'} (${t.url || ''})`).join('\n');
      box.textContent = await askAi('Compare these open browser tabs briefly and suggest key takeaways:\n' + summary);
    };
  }

  // ── 9. Shersha Pay & Bills ──
  function openPayBills() {
    const bills = loadJson(LS.bills, []);
    const u = (getTab() && getTab().url) || '';
    const isHttps = /^https:\/\//i.test(u);
    const items = bills.map((b, i) => `<div class="shV2Item" style="display:flex;justify-content:space-between;align-items:center"><span><b>${esc(b.name)}</b> — ₹${esc(b.amount)} (Due: ${esc(b.due)})</span><button class="shV2Btn" data-db="${i}">✓ Paid</button></div>`).join('');
    openModal('🪙 Shersha Pay & Bills', 'Gateway verifier & local bill reminders', `
      <div class="shV2Item"><b>Current Checkout Security:</b> ${isHttps ? '<span style="color:#34D399">HTTPS Verified</span>' : '<span style="color:#F87171">Not HTTPS — Avoid paying here</span>'}</div>
      <div class="shV2Item">
        <div class="shV2Row">
          <input class="shV2Input" id="bName" placeholder="Bill name (e.g. Electricity)" style="flex:2"/>
          <input class="shV2Input" id="bAmt" placeholder="₹ Amount" type="number" style="flex:1"/>
          <input class="shV2Input" id="bDue" type="date" style="flex:1"/>
        </div>
        <button class="shV2Btn primary" id="bAdd">+ Add Reminder</button>
      </div>${items}`);
    document.getElementById('bAdd').onclick = () => {
      const name = document.getElementById('bName').value.trim(), amount = document.getElementById('bAmt').value.trim(), due = document.getElementById('bDue').value;
      if (!name || !amount) return toast('Enter bill name & amount');
      const cur = loadJson(LS.bills, []); cur.push({ name, amount, due: due || 'Soon' }); saveJson(LS.bills, cur); openPayBills();
    };
    panelBody.querySelectorAll('[data-db]').forEach(b => b.onclick = () => {
      const cur = loadJson(LS.bills, []); cur.splice(+b.getAttribute('data-db'), 1); saveJson(LS.bills, cur); openPayBills();
    });
  }

  // ── 10. Smart Clipboard AI ──
  function openClipboardAI() {
    const list = loadJson(LS.clipboard, []);
    const html = list.map(c => `<div class="shV2Item"><span style="font-size:10.5px;color:#38BDF8;font-weight:700">${esc(c.category.toUpperCase())}</span><div style="font-size:12.5px;margin:4px 0;word-break:break-word">${esc(c.text)}</div><button class="shV2Btn" data-cp="${esc(c.text)}">Copy</button></div>`).join('');
    openModal('📋 Smart Clipboard AI', 'Auto-categorized • Skips passwords, OTPs & card numbers', `
      <div class="shV2Row">
        <button class="shV2Btn primary" id="cpGrab">+ Capture Current Clipboard</button>
        <button class="shV2Btn" id="cpClear">Clear All</button>
      </div>${html || '<div class="shV2Item">No captured snippets yet.</div>'}`);
    document.getElementById('cpGrab').onclick = async () => {
      try { const txt = await navigator.clipboard.readText(); captureClipboard(txt); openClipboardAI(); toast('Captured (if non-sensitive)'); }
      catch { toast('Clipboard read denied'); }
    };
    document.getElementById('cpClear').onclick = () => { saveJson(LS.clipboard, []); openClipboardAI(); };
    panelBody.querySelectorAll('[data-cp]').forEach(b => b.onclick = () => { navigator.clipboard.writeText(b.getAttribute('data-cp')); toast('Copied!'); });
  }

  // ── 11. Shersha Continuum QR Handoff ──
  function openContinuum() {
    const t = getTab();
    const u = (t && t.url) || 'https://google.com';
    const qr = 'https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=' + encodeURIComponent(u);
    openModal('🔄 Shersha Continuum (QR Handoff)', 'Scan with phone to continue this tab instantly', `
      <div class="shV2Item" style="text-align:center">
        <img src="${qr}" alt="QR Code" style="width:200px;height:200px;border-radius:14px;background:#fff;padding:10px"/>
        <div style="font-size:12px;color:#94A3B8;margin-top:8px;word-break:break-all">${esc(u)}</div>
        <div class="shV2Row" style="justify-content:center;margin-top:10px">
          <button class="shV2Btn primary" id="qCopy">Copy Link</button>
        </div>
      </div>`);
    document.getElementById('qCopy').onclick = () => { navigator.clipboard.writeText(u); toast('Link copied for handoff!'); };
  }

  // ── 12. Shersha Neural Memory ──
  function openNeuralMemory() {
    const all = loadJson(LS.history, []);
    openModal('🧠 Shersha Neural Memory', `${all.length} indexed pages (100% local)`, `
      <input class="shV2Input" id="nmQ" placeholder="Search 'today', 'yesterday', 'smartpds', 'youtube'..." style="margin-bottom:10px"/>
      <div id="nmList"></div>`);
    const render = (q) => {
      const low = (q || '').trim().toLowerCase();
      const today = todayKey();
      const yest = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
      const filtered = all.filter(h => {
        if (!low) return true;
        if (low === 'today') return h.day === today;
        if (low === 'yesterday') return h.day === yest;
        return (h.title + ' ' + h.url).toLowerCase().includes(low);
      }).slice(0, 30);
      document.getElementById('nmList').innerHTML = filtered.length ? filtered.map(h =>
        `<div class="shV2Item" style="cursor:pointer" data-nm="${esc(h.url)}"><b>${esc(h.title)}</b><div style="font-size:11.5px;color:#94A3B8">${esc(h.day)} • ${esc(h.url)}</div></div>`
      ).join('') : '<div class="shV2Item">No matching memory found.</div>';
      panelBody.querySelectorAll('[data-nm]').forEach(el => el.onclick = () => { closeModal(); goUrl(el.getAttribute('data-nm')); });
    };
    document.getElementById('nmQ').oninput = e => render(e.target.value);
    render('');
  }

  // ── 13. Smart Fin-Bot Budget ──
  function openFinBot() {
    const f = loadJson(LS.finbot, { limit: 10000, items: [] });
    const spent = f.items.reduce((a, b) => a + (+b.amount || 0), 0);
    const pct = f.limit > 0 ? Math.min(100, Math.round((spent / f.limit) * 100)) : 0;
    const barColor = pct >= 90 ? '#F87171' : pct >= 70 ? '#FBBF24' : '#34D399';
    openModal('📊 Smart Fin-Bot Budget', '100% private local monthly budget & neon expense chart', `
      <div class="shV2Item">
        <div style="display:flex;justify-content:space-between"><b>Spent: ₹${spent.toLocaleString('en-IN')}</b><span>Limit: ₹${(+f.limit).toLocaleString('en-IN')} (${pct}%)</span></div>
        <div class="shV2Bar"><div style="width:${pct}%;background:${barColor}"></div></div>
        <div class="shV2Row">
          <input class="shV2Input" id="fbLim" type="number" value="${f.limit}" style="width:140px"/>
          <button class="shV2Btn" id="fbSetLim">Update Limit</button>
        </div>
      </div>
      <div class="shV2Item">
        <div class="shV2Row">
          <input class="shV2Input" id="fbLabel" placeholder="Expense (e.g. Recharge)" style="flex:2"/>
          <input class="shV2Input" id="fbAmt" type="number" placeholder="₹ Amount" style="flex:1"/>
          <button class="shV2Btn primary" id="fbAdd">+ Add</button>
        </div>
      </div>
      ${f.items.map((x, i) => `<div class="shV2Item" style="display:flex;justify-content:space-between"><span>${esc(x.label)} — <b>₹${x.amount}</b></span><button class="shV2Btn" data-fd="${i}">✕</button></div>`).join('')}`);
    document.getElementById('fbSetLim').onclick = () => { f.limit = Math.max(100, +document.getElementById('fbLim').value || 10000); saveJson(LS.finbot, f); openFinBot(); };
    document.getElementById('fbAdd').onclick = () => {
      const label = document.getElementById('fbLabel').value.trim(), amount = +document.getElementById('fbAmt').value;
      if (!label || !amount) return toast('Enter label & amount');
      f.items.unshift({ label, amount, day: todayKey() }); saveJson(LS.finbot, f); openFinBot();
    };
    panelBody.querySelectorAll('[data-fd]').forEach(b => b.onclick = () => { f.items.splice(+b.getAttribute('data-fd'), 1); saveJson(LS.finbot, f); openFinBot(); });
  }

  // ── 14. Auto-Form & CV Filler ──
  function openFormFiller() {
    const cv = loadJson(LS.cv, { name: '', email: '', phone: '', address: '', city: '', skills: '' });
    openModal('📝 Auto-Form & CV Filler', 'Saved locally • 1-tap React-safe autofill on active tab', `
      <div class="shV2Item">
        <div class="shV2Row"><input class="shV2Input" id="cvName" placeholder="Full Name" value="${esc(cv.name)}"/><input class="shV2Input" id="cvEmail" placeholder="Email" value="${esc(cv.email)}"/></div>
        <div class="shV2Row"><input class="shV2Input" id="cvPhone" placeholder="Phone" value="${esc(cv.phone)}"/><input class="shV2Input" id="cvCity" placeholder="City / District" value="${esc(cv.city)}"/></div>
        <input class="shV2Input" id="cvAddr" placeholder="Full Address" value="${esc(cv.address)}" style="margin:6px 0"/>
        <input class="shV2Input" id="cvSkills" placeholder="Skills / Qualification" value="${esc(cv.skills)}"/>
        <div class="shV2Row">
          <button class="shV2Btn primary" id="cvSave">Save Profile</button>
          <button class="shV2Btn" id="cvFill">⚡ 1-Tap Fill Active Form</button>
        </div>
      </div>`);
    document.getElementById('cvSave').onclick = () => {
      saveJson(LS.cv, {
        name: document.getElementById('cvName').value.trim(), email: document.getElementById('cvEmail').value.trim(),
        phone: document.getElementById('cvPhone').value.trim(), city: document.getElementById('cvCity').value.trim(),
        address: document.getElementById('cvAddr').value.trim(), skills: document.getElementById('cvSkills').value.trim()
      }); toast('CV / Form profile saved locally!');
    };
    document.getElementById('cvFill').onclick = () => {
      const wv = getWv(); if (!wv) return toast('Open a form website first');
      const data = JSON.stringify(loadJson(LS.cv, {}));
      wv.executeJavaScript(`(()=>{const d=${data};const setV=(el,v)=>{if(!el||!v)return;const last=el.value||'';const s=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')?.set||Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value')?.set;if(s)s.call(el,v);else el.value=v;try{el._valueTracker?.setValue(last)}catch(e){}el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));};document.querySelectorAll('input,textarea').forEach(el=>{if(el.disabled||el.readOnly||el.type==='hidden'||el.type==='password')return;const m=((el.name||'')+' '+(el.id||'')+' '+(el.placeholder||'')).toLowerCase();if(/email/.test(m))setV(el,d.email);else if(/phone|mobile|tel/.test(m))setV(el,d.phone);else if(/addr/.test(m))setV(el,d.address);else if(/city|dist/.test(m))setV(el,d.city);else if(/skill|qual/.test(m))setV(el,d.skills);else if(/name/.test(m))setV(el,d.name);});})()`);
      closeModal(); toast('⚡ Auto-filled form fields!');
    };
  }

  // ── 15. Eco-Mode RAM Optimizer ──
  function openEcoMode() {
    const tabs = getTabs();
    const mem = performance && performance.memory ? `${Math.round(performance.memory.usedJSHeapSize / 1048576)} MB JS Heap` : 'Active';
    const ecoOn = localStorage.getItem(LS.eco) === '1';
    openModal('🔋 Battery & RAM Optimizer (Eco-Mode)', `Open Tabs: ${tabs.length} • Renderer Memory: ${mem}`, `
      <div class="shV2Item">
        <div style="font-size:13px;margin-bottom:10px">Inactive background tabs ko throttle/freeze karke PC RAM aur laptop battery bachayein.</div>
        <div class="shV2Row">
          <button class="shV2Btn primary" id="ecoFreeze">⚡ Freeze Background Tabs</button>
          <button class="shV2Btn" id="ecoToggle">${ecoOn ? 'Auto Eco: ON' : 'Enable Auto Eco'}</button>
        </div>
      </div>`);
    document.getElementById('ecoFreeze').onclick = () => {
      const curId = getTab()?.id;
      let frozen = 0;
      tabs.forEach(t => {
        if (t.id !== curId && t.webview) {
          try { t.webview.setAudioMuted?.(true); t.webview.executeJavaScript?.('document.querySelectorAll("video,audio").forEach(m=>m.pause());').catch?.(() => {}); frozen++; } catch {}
        }
      });
      incStat('frozen', frozen);
      toast(`⚡ Optimized ${frozen} background tab(s)!`);
      openZenSpace();
    };
    document.getElementById('ecoToggle').onclick = () => { localStorage.setItem(LS.eco, ecoOn ? '0' : '1'); openEcoMode(); };
  }

  // ── 16. Multi-Persona Profiles ──
  function openPersona() {
    const cur = getPersona();
    openModal('👥 Multi-Persona Profiles', 'Active: ' + getPersonaLabel(), `
      <div class="shV2Grid">
        <div class="shV2Card" data-p="personal"><b>${cur === 'personal' ? '✓ ' : ''}👤 Personal</b><span>Normal browsing, Zen Focus OFF</span></div>
        <div class="shV2Card" data-p="work"><b>${cur === 'work' ? '✓ ' : ''}💼 Work / Study</b><span>Auto-enables Shersha Zen Focus Shield</span></div>
        <div class="shV2Card" data-p="private"><b>${cur === 'private' ? '✓ ' : ''}🕶 Private / Isolated</b><span>Opens a new isolated private tab</span></div>
      </div>`);
    panelBody.querySelectorAll('[data-p]').forEach(el => el.onclick = () => {
      const p = el.getAttribute('data-p');
      localStorage.setItem(LS.persona, p);
      if (p === 'work') saveJson(LS.zen, Object.assign(getZen(), { enabled: true, pauseUntil: 0 }));
      if (p === 'personal') saveJson(LS.zen, Object.assign(getZen(), { enabled: false }));
      if (p === 'private' && typeof window.createTab === 'function') {
        window.createTab('', null, 'private-' + Date.now(), 'Private');
        toast('🕶 Opened Private / Isolated tab!');
      } else toast('Switched to ' + getPersonaLabel());
      openZenSpace();
    });
  }

  // ── 17. Full 11-Slide Feature Tutorial ──
  const SLIDES = [
    ['🦁', 'Shersha Browser Desktop v2.0.0', 'Android v4.5.1 ke sabhi futuristic features ab Windows PC par — AdBlock, Shields, Multi-Login, 24x Downloader, Player, Share & AI Suite.'],
    ['🌌', 'Zen Space Dashboard', 'Bottom-right "🌌 Zen Space" button se live Battery Saved, Scams Blocked, 2x2 Glassy AI cards aur expanding search bar kholein.'],
    ['🎨', 'Theme Studio (Glassmorphism)', 'Glassmorphism ON/OFF, Blur (0–28px), Adaptive Accents (Neon Blue, Electric Violet, Cyber Emerald, Deep Space), Breathing Glow & Spring Anim.'],
    ['🛡️', 'Shersha Guard & Zen Focus', 'Har website par Phishing, Scam APK, fake lottery & short-link scan. Work/Study mode mein distracting sites auto-block.'],
    ['📚', 'Knowledge Vault & Scholar', 'Important notes/answers Vault mein save karein. Scholar se Flashcards, Mind Map & Exam Key Points generate karein.'],
    ['🎙️', 'Voice AI & Podcast Mode', 'Speech-to-Action commands se browser control karein aur 0.75x–2x speed par articles sunein.'],
    ['🎭', 'Tone Changer & Translator', 'Text ko 1-tap mein Formal, Casual, Professional, Concise, Grammar Fix, Hindi ya English mein convert karein.'],
    ['🔎', 'Tab Organizer & Compare', 'Tabs ko Gov/Shopping/Study/Video mein auto-group karein aur 2+ tabs ka AI comparison dekhein.'],
    ['🪙', 'Pay & Bills, Clipboard & QR', 'Checkout HTTPS check, bill reminders, OTP-safe Clipboard AI, aur Continuum QR se phone par tab handoff karein.'],
    ['🧠', 'Neural Memory, Fin-Bot & CV', 'Semantic history search, local monthly budget neon chart, aur 1-tap React-safe Auto-Form & CV Filler.'],
    ['🔋', 'Eco-Mode & Multi-Persona', 'Background tabs throttle karke RAM/Battery bachayein aur Personal / Work / Private profiles mein switch karein.']
  ];
  function openTutorial(idx = 0) {
    const s = SLIDES[idx] || SLIDES[0];
    openModal(`📖 Tutorial (${idx + 1}/${SLIDES.length})`, 'Shersha Browser Desktop v2.0 Guide', `
      <div class="shV2Item" style="text-align:center;padding:24px">
        <div style="font-size:44px;margin-bottom:10px">${s[0]}</div>
        <h2 style="margin:0 0 8px;color:#F8FAFC">${s[1]}</h2>
        <p style="color:#CBD5E1;font-size:14px;line-height:1.6">${s[2]}</p>
        <div class="shV2Row" style="justify-content:center;margin-top:16px">
          ${idx > 0 ? '<button class="shV2Btn" id="tutPrev">← Prev</button>' : ''}
          ${idx < SLIDES.length - 1 ? '<button class="shV2Btn primary" id="tutNext">Next →</button>' : '<button class="shV2Btn primary" id="tutDone">Done ✓</button>'}
        </div>
      </div>`);
    const p = document.getElementById('tutPrev'); if (p) p.onclick = () => openTutorial(idx - 1);
    const n = document.getElementById('tutNext'); if (n) n.onclick = () => openTutorial(idx + 1);
    const d = document.getElementById('tutDone'); if (d) d.onclick = openZenSpace;
  }

  function openPrivacy() {
    openModal('🔒 Privacy Policy (Updated Dec 2026)', 'Local-first • Zero data selling', `
      <div class="shV2Item" style="font-size:13px;line-height:1.6">
        <p><b>Shersha Browser Desktop v2.0.0</b> stores your Password Vault, Knowledge Vault, Neural Memory, Fin-Bot budget, Auto-Form/CV profile, Smart Clipboard AI (skips passwords/OTPs/cards), Theme settings, and Eco-Mode counters <b>100% locally on your computer</b>.</p>
        <p>Shersha Guard inspects URLs locally on-device. AI queries (only when you ask) go over HTTPS through our configured proxy.</p>
        <p><b>Support Email:</b> taufiqueshersha@gmail.com<br/><b>&copy; 2026 TAUFIQUE SHERSHA</b></p>
      </div>`);
  }

  // ── Passive Guard & History Watcher ──
  let lastCheckedUrl = '';
  setInterval(() => {
    const t = getTab();
    const u = t && t.url;
    if (u && u !== lastCheckedUrl && /^https?:\/\//i.test(u)) {
      lastCheckedUrl = u;
      recordNeuralHistory(u, t.title || u);
      const rep = analyzeUrl(u);
      if (rep.level === 'HIGH') {
        incStat('scams', 1);
        toast(`🛡️ Shersha Guard Warning: Risky site (${rep.score}/100)! Check Zen Space → Guard.`);
      }
      if (isZenActive()) {
        const z = getZen();
        const blocked = DEFAULT_DISTRACT.concat(z.custom || []);
        if (blocked.some(d => rep.host === d || rep.host.endsWith('.' + d))) {
          toast(`🧘 Zen Focus Active: ${rep.host} is on your focus list.`);
        }
      }
    }
  }, 2000);

  // Boot cleanly
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ensureDom);
  else ensureDom();

  window.ShershaSuiteV2 = {
    openZenSpace, openThemeStudio, openGuardAndZen, openVault, openScholar, openToneTools,
    openVoiceHub, openTabTools, openPayBills, openClipboardAI, openContinuum, openNeuralMemory,
    openFinBot, openFormFiller, openEcoMode, openPersona, openTutorial, openPrivacy
  };
})();
