// FLEAM — музыкальное приложение (Electron): SoundCloud + свои mp3.
// Интерфейс крутится на маленьком сервере только для этого компьютера (127.0.0.1) —
// так плеер SoundCloud работает как на обычном сайте. Наружу ничего не открывается.
const { app, BrowserWindow, ipcMain, shell, safeStorage, Menu, net, session, Tray, dialog, nativeImage, screen, WebContentsView } = require('electron');
// После переименования RYTHM → FLEAM данные остаются в старой папке (библиотека, настройки, вход в SoundCloud)
try { const oldData = require('path').join(app.getPath('appData'), 'RYTHM'); if (require('fs').existsSync(oldData)) app.setPath('userData', oldData); } catch {}
const netSock = require('net');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, 'renderer');
let MAINWIN = null, PORT = 0; const mainWin = () => (MAINWIN && !MAINWIN.isDestroyed() ? MAINWIN : null);
// свои аудиофайлы: программа отдаёт только те, что ты сам выбрал (по номеру, а не по пути)
const LOCALF = new Map(); const LOCALF_FILE = () => path.join(app.getPath('userData'), 'local-files.json');
function localLoad() { try { for (const [k, v] of Object.entries(JSON.parse(fs.readFileSync(LOCALF_FILE(), 'utf8')))) LOCALF.set(k, v); } catch {} }
function localSave() { try { fs.writeFileSync(LOCALF_FILE(), JSON.stringify(Object.fromEntries(LOCALF))); } catch {} }
const CONFIG = (() => { try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8')); } catch { return {}; } })();
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml',
  '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.flac': 'audio/flac', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.json': 'application/json', '.ico': 'image/x-icon',
  '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.bmp': 'image/bmp', '.avif': 'image/avif', '.mp4': 'video/mp4', '.webm': 'video/webm' };

// что разрешено странице программы: свои файлы + плеер SoundCloud + GitHub. Больше ничего.
const CSP = [
  "default-src 'self'",
  "script-src 'self' https://w.soundcloud.com",
  "frame-src https://w.soundcloud.com https://www.youtube-nocookie.com",   // 3.6.9: клип трека в большом плеере
  "img-src 'self' data: blob: https:",
  "media-src 'self' blob: https: http:",   // + интернет-радио (звук не может запускать код)
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "connect-src 'self' https://soundcloud.com https://api.github.com",
  "object-src 'none'", "base-uri 'none'", "form-action 'none'",
].join('; ');
function startLocalServer() {
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://x');
      let f;
      const bm = /^\/bgf\/([0-3])$/.exec(u.pathname);
      if (bm) { f = bgFile(+bm[1]); if (!f) { res.writeHead(404); return res.end(); } }
      else if (u.pathname === '/local') { f = LOCALF.get(String(u.searchParams.get('id') || '')); if (!f) { res.writeHead(404); return res.end(); } }
      else {
        f = path.normalize(path.join(ROOT, decodeURIComponent(u.pathname === '/' ? '/index.html' : u.pathname)));
        if (!f.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
      }
      fs.stat(f, (err, st) => {
        if (err || !st.isFile()) { res.writeHead(404); return res.end(); }
        const type = MIME[path.extname(f).toLowerCase()] || 'application/octet-stream';
        const m = req.headers.range && /bytes=(\d*)-(\d*)/.exec(req.headers.range);
        if (m) {
          const a = m[1] ? +m[1] : 0, b = m[2] ? Math.min(+m[2], st.size - 1) : st.size - 1;
          res.writeHead(206, { 'Cache-Control': 'no-store', 'Content-Type': type, 'Content-Length': b - a + 1, 'Content-Range': `bytes ${a}-${b}/${st.size}`, 'Accept-Ranges': 'bytes' });
          return fs.createReadStream(f, { start: a, end: b }).pipe(res);
        }
        const extra = type.startsWith('text/html') ? { 'Content-Security-Policy': CSP, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin' } : { 'X-Content-Type-Options': 'nosniff' };
        res.writeHead(200, { ...extra, 'Cache-Control': 'no-store', 'Content-Type': type, 'Content-Length': st.size, 'Accept-Ranges': 'bytes' });
        fs.createReadStream(f).pipe(res);
      });
    });
    // фиксированный порт — чтобы сохранённые настройки (они привязаны к адресу) не терялись
    const tryPort = p => srv.once('error', () => tryPort(p + 1)).listen(p, '127.0.0.1', () => resolve(p));
    tryPort(47821);
  });
}

/* ---------- токен GitHub храним зашифрованным (средствами Windows) ---------- */
const TOKEN_FILE = () => path.join(app.getPath('userData'), 'github-token.bin');
function saveToken(t) {
  if (!t) { try { fs.unlinkSync(TOKEN_FILE()); } catch {} return; }
  const data = safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(t) : Buffer.from('plain:' + t);
  fs.writeFileSync(TOKEN_FILE(), data);
}
function loadToken() {
  try {
    const b = fs.readFileSync(TOKEN_FILE());
    if (b.slice(0, 6).toString() === 'plain:') return b.slice(6).toString();
    return safeStorage.decryptString(b);
  } catch { return null; }
}

const GH_HEADERS = { Accept: 'application/json', 'User-Agent': 'FLEAM-App' };
async function ghForm(url, body) {
  const r = await fetch(url, { method: 'POST', headers: { ...GH_HEADERS, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body) });
  return r.json();
}

ipcMain.handle('config', () => ({ githubClientId: CONFIG.githubClientId || '', discordAppId: CONFIG.discordAppId || '', version: app.getVersion() }));
ipcMain.handle('clip:write', (_, t) => { require('electron').clipboard.writeText(String(t || '').slice(0, 200000)); return true; });
ipcMain.handle('open', (_, url) => { url = String(url || ''); if (/^https:\/\//.test(url) || /^mailto:[^\s]{3,}$/.test(url)) shell.openExternal(url); });
// вход через GitHub без сервера: «Device Flow» — показываем код, человек вводит его на github.com/login/device
ipcMain.handle('gh:start', (_, clientId) => ghForm('https://github.com/login/device/code', { client_id: clientId, scope: 'gist read:user' }));
ipcMain.handle('gh:poll', async (_, clientId, deviceCode) => {
  const j = await ghForm('https://github.com/login/oauth/access_token', { client_id: clientId, device_code: deviceCode, grant_type: 'urn:ietf:params:oauth:grant-type:device_code' });
  if (j.access_token) { saveToken(j.access_token); return { ok: true }; }
  return j;
});
ipcMain.handle('gh:logout', () => { saveToken(null); return true; });
// вход по личному токену GitHub (без своего OAuth-приложения): проверяем токен и сохраняем зашифрованным
ipcMain.handle('gh:token', async (_, token) => {
  token = String(token || '').trim();
  if (!/^(gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,}|[0-9a-f]{40})$/.test(token)) return { error: 'format' };
  try {
    const r = await fetch('https://api.github.com/user', { headers: { ...GH_HEADERS, Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + token } });
    if (r.status !== 200) return { error: r.status };
    const scopes = r.headers.get('x-oauth-scopes');
    if (scopes !== null && scopes !== '' && !scopes.split(',').map(x => x.trim()).includes('gist')) return { error: 'scope' };
    if (!scopes) {
      // токен нового типа (fine-grained): галочек нет, поэтому пробуем записать в Gist пустой запрос.
      // Без права «Gists: запись» GitHub отвечает 403, с правом — 422 (пустой gist не создаётся).
      const w = await fetch('https://api.github.com/gists', { method: 'POST', headers: { ...GH_HEADERS, Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify({ files: {} }) });
      if (w.status === 403 || w.status === 404) return { error: 'scope' };
    }
    saveToken(token); return { ok: true };
  } catch (e) { return { error: String(e.message || e) }; }
});
ipcMain.handle('gh:has', () => !!loadToken());
ipcMain.handle('gh:api', async (_, method, apiPath, body) => {
  const token = loadToken(); if (!token) return { status: 401, data: { message: 'not logged in' } };
  const r = await fetch('https://api.github.com' + apiPath, {
    method, headers: { ...GH_HEADERS, Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null; try { data = await r.json(); } catch {}
  if (r.status === 401) saveToken(null);
  return { status: r.status, data, date: r.headers.get('date') || '' };
});
// SoundCloud: название и обложка по ссылке. Запросы идут через сеть Chromium (как из браузера) —
// обычный node-fetch SoundCloud часто отбивает. Короткие ссылки on.soundcloud.com сначала разворачиваем.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';
async function scNormalize(link) {
  let u = String(link || '').trim();
  if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
  if (/^https?:\/\/(on|api)\.soundcloud\.com\//i.test(u) || /^https?:\/\/snd\.sc\//i.test(u)) {
    try { const r = await net.fetch(u, { redirect: 'follow', headers: { 'User-Agent': UA } }); if (r.url) u = r.url; } catch {}
  }
  u = u.replace(/^https?:\/\/(m\.|www\.)?soundcloud\.com/i, 'https://soundcloud.com').split('#')[0];
  u = u.replace(/\?.*$/, '');               // ?si=…&utm_source=… из кнопки «Поделиться»
  return u;
}
ipcMain.handle('sc:oembed', async (_, link) => {
  const url = await scNormalize(link);
  try {
    const r = await net.fetch('https://soundcloud.com/oembed?' + new URLSearchParams({ format: 'json', url }), { headers: { 'User-Agent': UA, Accept: 'application/json' } });
    if (!r.ok) return { url, error: r.status };
    return { url, ...(await r.json()) };
  } catch (e) { return { url, error: String(e.message || e) }; }
});
// Spotify: название и обложка по ссылке (публичный oEmbed Spotify, без ключей и входа)
async function spNormalize(link) {
  let u = String(link || '').trim();
  const m = u.match(/^spotify:(track|album|playlist|artist|episode|show):([A-Za-z0-9]+)/); if (m) return `https://open.spotify.com/${m[1]}/${m[2]}`;
  if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
  if (/^https?:\/\/spotify\.link\//i.test(u)) { try { const r = await net.fetch(u, { redirect: 'follow', headers: { 'User-Agent': UA } }); if (r.url) u = r.url; } catch {} }
  return u.replace(/\/intl-[a-z-]+\//i, '/').replace(/[?#].*$/, '');
}
ipcMain.handle('sp:oembed', async (_, link) => {
  const url = await spNormalize(link);
  try { const r = await net.fetch('https://open.spotify.com/oembed?' + new URLSearchParams({ url }), { headers: { 'User-Agent': UA } }); if (!r.ok) return { url, error: r.status }; return { url, ...(await r.json()) }; }
  catch (e) { return { url, error: String(e.message || e) }; }
});
// открыть в приложении Spotify (профиль, где ты вошёл); нет приложения — веб-плеер в браузере
ipcMain.handle('sp:open', async (_, uri, web) => {
  const okUri = /^spotify:(track|album|playlist|artist|episode|show|search):[\w%.-]+$/i.test(uri || '');
  const okWeb = /^https:\/\/open\.spotify\.com\//.test(web || '');
  try { if (okUri) { await shell.openExternal(uri); return { ok: true }; } } catch {}
  if (okWeb) await shell.openExternal(web);
  return { ok: okWeb };
});
// окно SoundCloud внутри программы: там можно войти в свой аккаунт, а кнопка «＋ В FLEAM» добавляет трек
const SITES = {
  sc: { home: 'https://soundcloud.com/discover', search: q => 'https://soundcloud.com/search?q=' + encodeURIComponent(q), title: 'SoundCloud — FLEAM', part: 'persist:soundcloud', host: /^https:\/\/([a-z0-9-]+\.)*soundcloud\.com\//,
    test: `(() => { const p = location.pathname.split('/').filter(Boolean); const skip = /^(discover|search|stream|feed|you|upload|charts|messages|notifications|settings|pages|terms-of-use|mobile|pro|people|tags|stations|signin|logout|imprint|jobs|creators)$/;
      return (p.length === 2 && !skip.test(p[0]) && !/^(sets|tracks|likes|reposts|albums|popular-tracks|followers|following|comments|spotlight|toptracks)$/.test(p[1])) || (p.length === 3 && p[1] === 'sets') || (p.length === 3 && /^s-/.test(p[2])); })()` },
};
SITES.sp = { home: 'https://open.spotify.com/', search: q => 'https://open.spotify.com/search/' + encodeURIComponent(q), title: 'Spotify — FLEAM', part: 'persist:spotify', host: /^https:\/\/([a-z0-9-]+\.)*(spotify\.com|scdn\.co)\//,
  test: `/^\\/(intl-[a-z-]+\\/)?(track|album|playlist)\\/[A-Za-z0-9]+/.test(location.pathname)` };
const siteWin = {};
const btnScript = test => `(() => {
  if (window.__fleamInj) return; window.__fleamInj = 1;
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;right:22px;bottom:96px;z-index:2147483647;display:none;gap:10px';
  const mk = (txt, mode, done) => { const b = document.createElement('button'); b.textContent = txt;
    b.style.cssText = 'padding:14px 22px;border-radius:14px;font:800 15px Segoe UI,sans-serif;color:#fff;cursor:pointer;background:rgba(20,20,22,.7);border:1px solid rgba(255,255,255,.6);backdrop-filter:blur(14px);box-shadow:inset 0 1px 0 rgba(255,255,255,.4),0 10px 30px rgba(0,0,0,.45)';
    b.onclick = () => { window.rythm.add(location.href, mode, document.title); b.textContent = done; setTimeout(() => b.textContent = txt, 1500); }; box.appendChild(b); };
  mk('♥ В любимое FLEAM', 'like', '✔ В любимом'); mk('＋ В FLEAM', '', '✔ Добавлено');
  document.documentElement.appendChild(box);
  setInterval(() => { box.style.display = (${test}) ? 'flex' : 'none'; }, 500);
})();`;
/* Вход через Google в окнах FLEAM: Google не пускает «встроенные браузеры», а обычный Firefox пускает.
   Только для страниц входа Google: запросы уходят с подписью Firefox и без «подсказок» Chromium. */
const FF_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0';
const gDone = new WeakSet();
function googleSignin(ses) {
  if (gDone.has(ses)) return; gDone.add(ses);
  ses.webRequest.onBeforeSendHeaders({ urls: ['https://accounts.google.com/*', 'https://accounts.youtube.com/*', 'https://*.accounts.google.com/*'] }, (d, cb) => {
    const h = d.requestHeaders; h['User-Agent'] = FF_UA; for (const k of Object.keys(h)) if (/^sec-ch-ua/i.test(k)) delete h[k]; cb({ requestHeaders: h }); });
}
function openSite(parent, key, q) {
  if (key === 'yt') ytSes();
  googleSignin(session.fromPartition(SITES[key].part));
  const S = SITES[key]; const url = q === '@likes' ? 'https://soundcloud.com/you/likes' : q ? S.search(q) : S.home;
  let w = siteWin[key];
  if (w && !w.isDestroyed()) { w.loadURL(url); w.show(); w.focus(); return; }
  w = siteWin[key] = new BrowserWindow({ width: 1180, height: 780, parent, title: S.title, backgroundColor: '#111', autoHideMenuBar: true,
    icon: path.join(ROOT, 'img', 'icon.png'), webPreferences: { preload: path.join(__dirname, 'sc-preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, webviewTag: false, partition: S.part } });
  w.webContents.setUserAgent(UA);
  w.webContents.on('did-finish-load', () => w.webContents.executeJavaScript(btnScript(S.test)).catch(() => {}));
  // вход через Google/Apple/Facebook открывается тут же, в этом окне
  w.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) return { action: 'allow', overrideBrowserWindowOptions: { parent: w, autoHideMenuBar: true, webPreferences: { preload: path.join(__dirname, 'sc-preload.js'), partition: S.part, sandbox: true, contextIsolation: true, nodeIntegration: false } } }; return { action: 'deny' }; });
  w.on('closed', () => { siteWin[key] = null; const main = mainWin(); if (main && !main.isDestroyed()) main.webContents.send('site:closed', key); });
  w.loadURL(url);
}
ipcMain.handle('sc:browse', (e, q) => openSite(BrowserWindow.fromWebContents(e.sender), 'sc', q));
ipcMain.handle('site:open', (e, key, q) => SITES[key] && openSite(BrowserWindow.fromWebContents(e.sender), key, q));
ipcMain.handle('site:logout', async (_, key) => { if (!SITES[key]) return; await session.fromPartition(SITES[key].part).clearStorageData(); for (const w of [siteWin[key], key === 'sp' ? SPP.win : null, key === 'yt' ? YTP.win : null]) if (w && !w.isDestroyed()) w.destroy(); if (key === 'sp') SPP.win = null; return true; });
ipcMain.on('sc:add', (e, url, mode, title) => {
  const w = BrowserWindow.fromWebContents(e.sender); const parent = w && (w.getParentWindow() || w);
  const main = mainWin();
  if (main && typeof url === 'string' && /^https:\/\/([a-z0-9-]+\.)*(soundcloud\.com|open\.spotify\.com)\//.test(url)) main.webContents.send('sc:add', url, mode === 'like' ? 'like' : '', String(title || '').slice(0, 300));
});

/* ---------- SoundCloud: синхронизация своего аккаунта (лайки и плейлисты) ----------
   Работает в твоей же сессии из окна SoundCloud: скрытое окно открывает твои страницы «Лайки» и «Плейлисты»
   и собирает ссылки на треки — как если бы ты сам их копировал. Пароли и токены программа не видит. */
const SC_COLLECT = `(async (maxScroll, mode) => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  if (!/^\\/(you|[^/]+\\/sets)\\b/.test(location.pathname) && mode !== 'set' && mode !== 'search') return { login: false };
  if (mode === 'search') { for (let i = 0; i < 40 && !document.querySelector('.searchList__item, .soundList__item, .sc-type-h2, .searchList__emptyText'); i++) await sleep(250); }
  let lastH = -1, same = 0;
  for (let i = 0; i < maxScroll; i++) { window.scrollTo(0, document.body.scrollHeight); await sleep(850);
    const h = document.body.scrollHeight; if (h === lastH) { if (++same >= 3) break; } else same = 0; lastH = h; }
  const art = el => { if (!el) return ''; const sp = el.querySelector('span[style*="background-image"]'); const m = sp && /url\\("?([^")]+)"?\\)/.exec(sp.style.backgroundImage);
    return m ? m[1].replace(/-(t\\d+x\\d+|large|badge|small|tiny|crop)\\./, '-t500x500.') : ''; };
  const txt = el => (el && el.textContent || '').replace(/\\s+/g, ' ').trim();
  if (mode === 'sets') {
    const out = [], seen = new Set();
    for (const a of document.querySelectorAll('a[href*="/sets/"]')) {
      const href = (a.getAttribute('href') || '').split('?')[0]; if (!/^\\/[^/]+\\/sets\\/[^/]+$/.test(href) || seen.has(href)) continue;
      const tile = a.closest('li, .playableTile, .soundList__item, .badgeList__item') || a.parentElement;
      const title = txt(a) || txt(tile && tile.querySelector('[class*="Heading"], [class*="title"]')); if (!title) continue;
      seen.add(href); out.push({ url: 'https://soundcloud.com' + href, title, cover: art(tile) });
    }
    return { login: true, items: out };
  }
  const out = [], seen = new Set();
  const rows = document.querySelectorAll('.searchList__item, .soundList__item, .trackList__item, li.trackItem, .systemPlaylistTrackList__item, .lazyLoadingList__list > li, .badgeList__item');
  for (const it of rows) {
    let a = null; for (const q of ['a.soundTitle__title', 'a.trackItem__trackTitle', 'a.playableTile__mainHeading', 'a[class*="trackTitle"]', 'a[class*="itle"]:not([class*="sername"])']) { a = it.querySelector(q); if (a) break; }
    if (!a) continue;
    const href = (a.getAttribute('href') || '').split('?')[0]; if (!/^\\/[^/]+\\/[^/]+$/.test(href) || /\\/(sets|likes|reposts|tracks|albums|followers|following)$/.test(href) || seen.has(href)) continue;
    seen.add(href);
    const u = it.querySelector('.soundTitle__username, a.trackItem__username, [class*="usernameHeading"], [class*="username"]');
    out.push({ url: 'https://soundcloud.com' + href, title: txt(a), artist: txt(u), cover: art(it) });
  }
  // обложка плейлиста (на странице сета)
  let setCover = ''; if (mode === 'set') setCover = art(document.querySelector('.fullHero, .listenHero, .sound__artwork') || document.body);
  return { login: true, items: out, cover: setCover };
})`;
let scSyncing = false;
// поиск по SoundCloud прямо в FLEAM: скрытое окно открывает страницу поиска SoundCloud и забирает треки
let scSearchWin = null, scSearchIdle = null; const scSearchCache = new Map();
// быстрый поиск SoundCloud через его же JSON (как делает сайт): без загрузки тяжёлой страницы — без лагов звука
const SCAPI = { cid: '', when: 0, getting: null, seen: '' };
// скрытые окна-сборщики не грузят картинки, видео и шрифты — им нужен только текст страницы (меньше нагрузка, не лагает звук)
const LIGHT = new Set(), lightSes = new WeakSet();
function lightWin(w) {
  const id = w.webContents.id; LIGHT.add(id); w.on('closed', () => LIGHT.delete(id));
  const ses = w.webContents.session; if (lightSes.has(ses)) return w; lightSes.add(ses);
  ses.webRequest.onBeforeRequest((d, cb) => {
    if (/^https:\/\/api-v2\.soundcloud\.com\//.test(d.url)) { const m = /[?&]client_id=([A-Za-z0-9]{32})/.exec(d.url); if (m) SCAPI.seen = m[1]; }
    cb({ cancel: LIGHT.has(d.webContentsId) && /^(image|media|font)$/.test(d.resourceType) });
  });
  return w;
}
async function scClientId(force) {
  if (SCAPI.cid && !force) return SCAPI.cid;
  if (SCAPI.getting) return SCAPI.getting;
  return (SCAPI.getting = (async () => {
    const ses = session.fromPartition('persist:soundcloud');
    if (SCAPI.failAt && Date.now() - SCAPI.failAt < 60e3) return '';
    try {
      const html = await (await ses.fetch('https://soundcloud.com/', { headers: { 'User-Agent': UA } })).text();
      const srcs = [...html.matchAll(/<script[^>]+src="(https:\/\/a-v2\.sndcdn\.com\/assets\/[^"]+\.js)"/g)].map(m => m[1]).reverse();
      for (const u of srcs.slice(0, 10)) {
        const js = await (await ses.fetch(u, { headers: { 'User-Agent': UA } })).text();
        const m = js.match(/client_id\s*[:=]\s*"([A-Za-z0-9]{32})"/) || js.match(/client_id=([A-Za-z0-9]{32})/);
        if (m) { SCAPI.cid = m[1]; SCAPI.when = Date.now(); return SCAPI.cid; }
      }
    } catch { SCAPI.failAt = Date.now(); return ''; }   // нет сети — не ждём зря
    // запасной путь: открыть SoundCloud в памяти и подсмотреть ключ в его же запросах
    const w = new BrowserWindow({ show: false, width: 800, height: 600, webPreferences: { offscreen: true, partition: 'persist:soundcloud', contextIsolation: true, nodeIntegration: false, sandbox: true } });
    w.webContents.setAudioMuted(true); w.webContents.setUserAgent(UA); lightWin(w);
    try {
      SCAPI.seen = '';
      w.loadURL('https://soundcloud.com/discover').catch(() => {});
      for (let i = 0; i < 48 && !SCAPI.seen; i++) await wait(250);
      if (SCAPI.seen) { SCAPI.cid = SCAPI.seen; SCAPI.when = Date.now(); } else SCAPI.failAt = Date.now();
      return SCAPI.cid;
    } finally { if (!w.isDestroyed()) w.destroy(); }
  })().finally(() => { SCAPI.getting = null; }));
}

// Нейросетевая музыка (Suno, Udio и т.п.) — не подсовываем в подборки. Смотрим название, жанр, теги, автора и описание.
const AI_RE = /\b(suno|udio|riffusion|mubert|boomy|soundraw|aiva|ai[\s_-]?(music|song|cover|covers|generated|version|remix|vocals?|voice|track|beat|rap|singer|artist|made|edit)|made\s+(with|by)\s+ai|generated\s+(with|by)\s+ai|ии[\s-]?(кавер|песня|музыка|версия|трек|голос)|нейро(сет|нк|-?кавер|песн|трек)|сгенерирован)/i;
const isAI = t => { const tags = String(t.tag_list || ''); const u = (t.user && (t.user.username + ' ' + (t.user.full_name || ''))) || '';
  return AI_RE.test(t.title || '') || AI_RE.test(t.genre || '') || AI_RE.test(tags) || /(^|\s|")ai("|\s|$)/i.test(tags) || /(^|\s)(ai|ии)$/i.test(String(t.genre || '').trim()) || AI_RE.test(u) || AI_RE.test(String(t.description || '').slice(0, 300)); };
async function scApiSearch(q, limit = 30, extra = {}) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const cid = await scClientId(attempt > 0); if (!cid) throw new Error('no client id');
    const r = await net.fetch('https://api-v2.soundcloud.com/search/tracks?' + new URLSearchParams({ q, client_id: cid, limit: String(limit), offset: '0', app_locale: 'en', ...extra }), { headers: { 'User-Agent': UA, Accept: 'application/json' } });
    if (r.status === 401 || r.status === 403) { SCAPI.cid = ''; continue; }
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json();
    return (j.collection || [])
      // без «превью на 30 секунд» (Go+) и заблокированных: такие треки сами обрываются
      .filter(t => t && t.permalink_url && t.streamable !== false && !/^(SNIP|BLOCK)$/.test(t.policy || ''))
      .map(t => ({ url: t.permalink_url.split('?')[0], title: t.title || '', artist: (t.user && t.user.username) || '', cover: (t.artwork_url || (t.user && t.user.avatar_url) || '').replace('-large', '-t500x500'), dur: Math.round((t.full_duration || t.duration || 0) / 1000), genre: String(t.genre || '').slice(0, 40), plays: t.playback_count || 0, likes: t.likes_count || 0, ai: isAI(t) ? 1 : 0, made: t.created_at || '' }));
  }
  throw new Error('auth');
}
// свой плеер SoundCloud: берём поток трека (как сам сайт SoundCloud) и отдаём программе кусочки звука.
// Никаких чужих библиотек: список кусочков (HLS) разбираем сами, звук играет обычный <audio> программы.
const SC_HOSTS = /(^|\.)(sndcdn\.com|soundcloud\.com|soundcloud\.cloud)$/;
const scStreamCache = new Map();
async function scApiGet(url, params) {
  let auth = 0, last = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    const cid = await scClientId(auth > 0); if (!cid) throw new Error('no client id');
    const u = new URL(url); for (const [k, v] of Object.entries({ ...params, client_id: cid })) if (v != null) u.searchParams.set(k, v);
    let r; try { r = await Promise.race([net.fetch(u.toString(), { headers: { 'User-Agent': UA, Accept: 'application/json' } }), wait(15000).then(() => { throw new Error('timeout'); })]); }
    catch (e) { last = e; await wait(600 * (attempt + 1)); continue; }          // сеть моргнула — ещё раз
    if ((r.status === 401 || r.status === 403) && auth === 0) { auth = 1; SCAPI.cid = ''; continue; }
    if (r.status === 429 || r.status >= 500) { last = new Error('HTTP ' + r.status); await wait(900 * (attempt + 1)); continue; }   // SoundCloud занят — подождать
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }
  throw last || new Error('net');
}
function parseM3u8(text, base) {
  const lines = text.split(/\r?\n/), segs = []; let init = '', dur = 0, t = 0;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].trim();
    if (l.startsWith('#EXT-X-MAP:')) { const m = /URI="([^"]+)"/.exec(l); if (m) init = new URL(m[1], base).toString(); }
    else if (l.startsWith('#EXT-X-KEY:') && !/METHOD=NONE/.test(l)) return { encrypted: true };
    else if (l.startsWith('#EXTINF:')) dur = parseFloat(l.slice(8)) || 0;
    else if (l && !l.startsWith('#')) { segs.push({ url: new URL(l, base).toString(), start: t, dur }); t += dur; dur = 0; }
  }
  return { init, segs, total: t };
}
ipcMain.handle('sc:stream', async (_, permalink) => {
  permalink = String(permalink || '').split('?')[0];
  if (!/^https:\/\/(m\.)?soundcloud\.com\/[^/]+\/[^/]+/.test(permalink)) return { error: 'url' };
  const hit = scStreamCache.get(permalink); if (hit && Date.now() - hit.t < 4 * 60e3) return hit.v;
  try {
    let tr; try { tr = await scApiGet('https://api-v2.soundcloud.com/resolve', { url: permalink }); }
    catch (e) { if (/HTTP (404|410)/.test(String(e.message))) return { error: 'gone' }; throw e; }
    if (!tr || tr.kind !== 'track') return { error: 'gone' };
    if (tr.policy === 'BLOCK') return { error: 'blocked' };
    const all = ((tr.media && tr.media.transcodings) || []).filter(x => x && x.url && x.format);
    const ok = all.filter(x => !x.snipped && !/encrypted/.test(x.format.protocol || '') && !/\/preview\//.test(x.url));
    if (!ok.length) return { error: all.some(x => x.snipped) || tr.policy === 'SNIP' ? 'snip' : 'none' };
    // порядок: AAC HLS (основной у SoundCloud) → MP3 HLS → обычный MP3. Opus пропускаем — его не проиграть кусочками
    const rank = x => { const m = x.format.mime_type || '', p = x.format.protocol;
      return p === 'hls' && /mp4a|aac|audio\/mp4/.test(m) ? 0 : p === 'hls' && /mpeg/.test(m) ? 1 : p === 'progressive' && /mpeg/.test(m) ? 2 : 9; };
    const list = ok.filter(x => rank(x) < 9).sort((a, b) => rank(a) - rank(b));
    for (const x of list) {
      try {
        const j = await scApiGet(x.url, { track_authorization: tr.track_authorization });
        if (!j || !j.url) continue;
        const info = { title: tr.title, artist: tr.user && tr.user.username, dur: (tr.full_duration || tr.duration || 0) / 1000, isrc: tr.publisher_metadata && tr.publisher_metadata.isrc || '' };
        if (x.format.protocol === 'progressive') { const v = { kind: 'file', url: j.url, mime: 'audio/mpeg', ...info }; scStreamCache.set(permalink, { t: Date.now(), v }); return v; }
        const r = await net.fetch(j.url, { headers: { 'User-Agent': UA } }); if (!r.ok) continue;
        const pl = parseM3u8(await r.text(), j.url); if (pl.encrypted || !pl.segs.length) continue;
        const first = pl.segs[0].url.split('?')[0].toLowerCase();
        const mime = pl.init || /\.(m4s|mp4|m4a)$/.test(first) ? 'audio/mp4; codecs="mp4a.40.2"' : /\.mp3$/.test(first) || /mpeg/.test(x.format.mime_type) ? 'audio/mpeg' : /\.aac$/.test(first) ? 'audio/aac' : '';
        if (!mime) continue;                          // .ts и прочее — пусть играет запасной плеер
        const v = { kind: 'hls', mime, init: pl.init, segs: pl.segs, total: pl.total, ...info };
        scStreamCache.set(permalink, { t: Date.now(), v }); if (scStreamCache.size > 50) scStreamCache.delete(scStreamCache.keys().next().value);
        return v;
      } catch {}
    }
    return { error: 'none' };
  } catch (e) { return { error: String(e.message || e) }; }
});
// плейлисты SoundCloud в поиске программы (подборки, которые делают люди)
const mapTr = t => ({ url: String(t.permalink_url || '').split('?')[0], title: t.title || '', artist: (t.user && t.user.username) || '', cover: (t.artwork_url || (t.user && t.user.avatar_url) || '').replace('-large', '-t500x500'), dur: Math.round((t.full_duration || t.duration || 0) / 1000), genre: String(t.genre || '').slice(0, 40), plays: t.playback_count || 0, likes: t.likes_count || 0, ai: isAI(t) ? 1 : 0 });
const playable = t => t && t.permalink_url && t.streamable !== false && !/^(SNIP|BLOCK)$/.test(t.policy || '');
ipcMain.handle('sc:searchPl', async (_, q) => {
  q = String(q || '').trim().slice(0, 200); if (!q) return { items: [] };
  try {
    const j = await scApiGet('https://api-v2.soundcloud.com/search/playlists_without_albums', { q, limit: '12', offset: '0', app_locale: 'en' });
    return { items: (j.collection || []).filter(p => p && p.permalink_url && p.track_count > 1).map(p => ({ url: p.permalink_url.split('?')[0], title: p.title || '', artist: (p.user && p.user.username) || '', cover: (p.artwork_url || (p.tracks && p.tracks[0] && p.tracks[0].artwork_url) || (p.user && p.user.avatar_url) || '').replace('-large', '-t500x500'), count: p.track_count || 0, likes: p.likes_count || 0 })) };
  } catch (e) { return { error: String(e.message || e), items: [] }; }
});
ipcMain.handle('sc:playlist', async (_, url) => {
  url = String(url || '').split('?')[0];
  if (!/^https:\/\/(m\.)?soundcloud\.com\/[^/]+\/sets\/[^/]+/.test(url)) return { error: 'url' };
  try {
    let p = await scApiGet('https://api-v2.soundcloud.com/resolve', { url: url.replace('://m.', '://') });
    if (p && p.kind === 'playlist' && p.id && (!Array.isArray(p.tracks) || !p.tracks.length) && p.track_count) p = await scApiGet('https://api-v2.soundcloud.com/playlists/' + p.id, { representation: 'full' }).catch(() => p);
    if (!p || !Array.isArray(p.tracks)) return { error: 'noplaylist' };
    const full = new Map(p.tracks.filter(t => t.title).map(t => [t.id, t]));
    const need = p.tracks.filter(t => !t.title).map(t => t.id).slice(0, 500);
    for (let i = 0; i < need.length; i += 50) {
      let part = null;
      for (let k = 0; k < 2 && !part; k++) part = await scApiGet('https://api-v2.soundcloud.com/tracks', { ids: need.slice(i, i + (k ? 25 : 50)).join(',') }).catch(() => null);
      if (part && need.length > i + 25 && part.length <= 25) { const rest = await scApiGet('https://api-v2.soundcloud.com/tracks', { ids: need.slice(i + 25, i + 50).join(',') }).catch(() => null); if (rest) part = part.concat(rest); }
      for (const t of part || []) if (t && t.id) full.set(t.id, t);
    }
    const tracks = p.tracks.map(t => full.get(t.id)).filter(playable).map(mapTr);
    if (!tracks.length) return { error: p.tracks.length ? 'hidden' : 'empty' };
    return { title: p.title || '', artist: (p.user && p.user.username) || '', cover: (p.artwork_url || '').replace('-large', '-t500x500'), url, tracks, hidden: p.tracks.length - tracks.length };
  } catch (e) { return { error: String(e.message || e) }; }
});
// похожие треки (для миксов и рекомендаций) — как «Похожие» на самом SoundCloud
const scIdCache = new Map();
ipcMain.handle('sc:related', async (_, url, limit) => {
  url = String(url || '').split('?')[0];
  if (!/^https:\/\/(m\.)?soundcloud\.com\/[^/]+\/[^/]+/.test(url)) return { error: 'url', items: [] };
  try {
    let id = scIdCache.get(url);
    if (!id) { const t = await scApiGet('https://api-v2.soundcloud.com/resolve', { url }); if (!t || t.kind !== 'track') return { error: 'notrack', items: [] }; id = t.id; scIdCache.set(url, id); }
    const j = await scApiGet(`https://api-v2.soundcloud.com/tracks/${encodeURIComponent(id)}/related`, { limit: String(Math.min(50, +limit || 20)), offset: '0' });
    return { items: (j.collection || []).filter(playable).map(mapTr) };
  } catch (e) { return { error: String(e.message || e), items: [] }; }
});
// быстрая проверка трека (жив ли на SoundCloud) — только запрос сведений, без звука
ipcMain.handle('sc:check', async (_, url) => {
  url = String(url || '').split('?')[0];
  if (!/^https:\/\/(m\.)?soundcloud\.com\/[^/]+\/[^/]+/.test(url)) return { status: 'skip' };
  try {
    const t = await scApiGet('https://api-v2.soundcloud.com/resolve', { url });
    if (!t || t.kind !== 'track') return { status: 'gone' };
    if (t.policy === 'BLOCK' || t.streamable === false) return { status: 'blocked' };
    if (t.policy === 'SNIP') return { status: 'snip' };
    return { status: 'ok', genre: String(t.genre || '').slice(0, 40) };
  } catch (e) { return { status: /HTTP (404|410)/.test(String(e.message)) ? 'gone' : 'net' }; }
});
// подборки по жанру / настроению: поиск SoundCloud с фильтром по жанру или тегу
const genreCache = new Map();
ipcMain.handle('sc:genre', async (_, tag, q, limit) => {
  tag = String(tag || '').trim().slice(0, 60); q = String(q || tag).trim().slice(0, 120); if (!tag && !q) return { items: [] };
  const key = tag + '|' + q, hit = genreCache.get(key); if (hit && Date.now() - hit.t < 60 * 60e3) return hit.v;
  try {
    let items = tag ? await scApiSearch(q || '*', Math.min(+limit || 50, 80), { 'filter.genre_or_tag': tag }) : [];
    if (items.length < 10) items = items.concat(await scApiSearch(q, Math.min(+limit || 50, 80)));
    const v = { items }; genreCache.set(key, { t: Date.now(), v }); if (genreCache.size > 100) genreCache.delete(genreCache.keys().next().value);
    return v;
  } catch (e) { return { error: String(e.message || e), items: [] }; }
});
// кусочек звука (или весь mp3) — только с серверов SoundCloud, не больше 25 МБ
ipcMain.handle('sc:seg', async (_, url) => {
  let u; try { u = new URL(String(url)); } catch { return { error: 'url' }; }
  if (u.protocol !== 'https:' || !SC_HOSTS.test(u.hostname)) return { error: 'host' };
  try {
    const r = await net.fetch(u.toString(), { headers: { 'User-Agent': UA } });
    if (!r.ok) return { error: 'HTTP ' + r.status, status: r.status };
    const b = new Uint8Array(await r.arrayBuffer()); if (b.length > 25e6) return { error: 'big' };
    return { data: b };
  } catch (e) { return { error: String(e.message || e) }; }
});
ipcMain.handle('sc:dropStream', (_, permalink) => { scStreamCache.delete(String(permalink || '').split('?')[0]); return true; });
let scSearchQ = Promise.resolve();
ipcMain.handle('sc:search', (_, q, more) => {
  q = String(q || '').trim().slice(0, 200); if (!q) return { items: [] };
  const key = q.toLowerCase() + '|' + (more ? 1 : 0), hit = scSearchCache.get(key);
  if (hit && Date.now() - hit.t < 10 * 60e3) return hit.v;
  // по одному запросу за раз: одно скрытое окно не грузит две страницы одновременно
  const job = scSearchQ.then(() => scSearchDo(q, more, key)); scSearchQ = job.catch(() => {}); return job;
});
async function scSearchDo(q, more, key) {
  const hit = scSearchCache.get(key); if (hit && Date.now() - hit.t < 10 * 60e3) return hit.v;
  try {
    const items = await scApiSearch(q, more ? 80 : 30);
    const v = { items, fast: true }; scSearchCache.set(key, { t: Date.now(), v }); if (scSearchCache.size > 200) scSearchCache.delete(scSearchCache.keys().next().value);
    return v;
  } catch {}
  clearTimeout(scSearchIdle);
  if (!scSearchWin || scSearchWin.isDestroyed()) {
    scSearchWin = new BrowserWindow({ show: false, width: 1280, height: 1000, webPreferences: { offscreen: true, partition: 'persist:soundcloud', contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
    scSearchWin.webContents.setUserAgent(UA); scSearchWin.webContents.setAudioMuted(true); lightWin(scSearchWin);
  }
  try {
    const r = await scPage(scSearchWin, 'https://soundcloud.com/search/sounds?q=' + encodeURIComponent(q), 'search', more ? 4 : 1);
    const v = { items: ((r && r.items) || []).slice(0, more ? 80 : 30) };
    scSearchCache.set(key, { t: Date.now(), v }); if (scSearchCache.size > 60) scSearchCache.delete(scSearchCache.keys().next().value);
    return v;
  } catch (e) { return { error: String(e.message || e), items: [] }; }
  finally { scSearchIdle = setTimeout(() => { if (scSearchWin && !scSearchWin.isDestroyed()) scSearchWin.destroy(); scSearchWin = null; }, 45e3); }
}
async function scPage(w, url, mode, maxScroll) {
  await w.loadURL(url);
  await new Promise(r => setTimeout(r, 1800));
  return w.webContents.executeJavaScript(SC_COLLECT + `(${maxScroll}, ${JSON.stringify(mode)})`, true);
}
ipcMain.handle('sc:sync', async e => {
  if (scSyncing) return { error: 'busy' };
  scSyncing = true;
  const send = (k, t) => { try { e.sender.send('sc:syncProgress', k, t); } catch {} };
  const w = new BrowserWindow({ show: false, width: 1280, height: 900, webPreferences: { offscreen: true, partition: 'persist:soundcloud', contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
  w.webContents.setUserAgent(UA); w.webContents.setAudioMuted(true);
  try {
    send(.05, 'likes');
    const likes = await scPage(w, 'https://soundcloud.com/you/likes', 'likes', 40);
    if (!likes || !likes.login) return { error: 'login' };
    send(.35, 'sets');
    const sets = await scPage(w, 'https://soundcloud.com/you/sets', 'sets', 12);
    const out = [];
    const list = ((sets && sets.items) || []).slice(0, 40);
    for (let i = 0; i < list.length; i++) {
      send(.4 + .55 * i / Math.max(1, list.length), list[i].title);
      try { const r = await scPage(w, list[i].url, 'set', 15); out.push({ ...list[i], cover: list[i].cover || (r && r.cover) || '', tracks: (r && r.items) || [] }); } catch { out.push({ ...list[i], tracks: [] }); }
    }
    send(1, 'done');
    return { ok: true, likes: likes.items || [], sets: out };
  } catch (err) { return { error: String(err.message || err) }; }
  finally { scSyncing = false; if (!w.isDestroyed()) w.destroy(); }
});

/* ---------- Spotify внутри FLEAM: твой аккаунт, звук в плеере FLEAM ----------
   Скрытое окно с веб-плеером Spotify (в твоей сессии). FLEAM говорит ему «включи этот трек / пауза / перемотай»
   и читает, что играет. Нужен модуль Widevine (есть в этой сборке Electron от castLabs). */
const SPP = { win: null, drm: null, tok: 0 };
const SP_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36';
function spWin() {
  if (SPP.win && !SPP.win.isDestroyed()) return SPP.win;
  SPP.win = new BrowserWindow({ show: false, width: 1280, height: 860, webPreferences: { partition: 'persist:spotify', contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required' } });
  SPP.win.webContents.setUserAgent(SP_UA);
  SPP.win.on('closed', () => { SPP.win = null; });
  return SPP.win;
}
const SP_STATE = `(() => {
  const q = s => document.querySelector(s), txt = s => (q(s) && q(s).textContent || '').trim();
  const t2s = v => { const p = String(v || '').split(':').map(Number); return p.some(isNaN) ? 0 : p.reduce((a, b) => a * 60 + b, 0); };
  const login = !q('[data-testid="login-button"]') && !/accounts\\.spotify\\.com/.test(location.host);
  const drm = /protected content|защищ[её]нн?ого контента|захищен/i.test(document.body ? document.body.innerText.slice(0, 20000) : '');
  const ms = navigator.mediaSession || {}, md = ms.metadata || {};
  const w = q('[data-testid="now-playing-widget"]');
  let href = ''; if (w) for (const a of w.querySelectorAll('a[href]')) { const h = a.getAttribute('href'); const m = h.match(/\\/track\\/([A-Za-z0-9]+)/) || h.match(/spotify:track:([A-Za-z0-9]+)/) || h.match(/highlight=spotify(?::|%3A)track(?::|%3A)([A-Za-z0-9]+)/); if (m) { href = m[1]; break; } }
  const pp = q('[data-testid="control-button-playpause"]');
  const btn = !!(pp && /pause|пауз/i.test(pp.getAttribute('aria-label') || ''));
  const playing = ms.playbackState === 'playing' || (ms.playbackState !== 'paused' && btn);
  const art = (md.artwork && md.artwork.length) ? md.artwork[md.artwork.length - 1].src : '';
  return { login, drm, playing, track: href, title: md.title || '', artist: md.artist || '', cover: art,
    media: (() => { const m = [...document.querySelectorAll('video, audio')].find(x => x.currentTime > 0 || !x.paused); return m ? { t: m.currentTime, muted: m.muted, err: m.error ? m.error.code : 0 } : null; })(),
    pos: t2s(txt('[data-testid="playback-position"]')), dur: t2s(txt('[data-testid="playback-duration"]')), ad: !!w && !href && /advert|реклам/i.test((w.innerText || '') + (md.title || '')) };
})()`;
const spRange = (sel, val) => `(() => { const r = document.querySelector('${sel} input[type="range"]'); if (!r) return false;
  const v = Math.max(+r.min || 0, Math.min(+r.max || 1, ${val})); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  set.call(r, String(v)); r.dispatchEvent(new Event('input', { bubbles: true })); r.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`;
const wait = ms => new Promise(r => setTimeout(r, ms));
ipcMain.handle('spp:play', async (_, url) => {
  const m = String(url || '').match(/open\.spotify\.com\/(?:intl-[a-z-]+\/)?(track|album|playlist)\/([A-Za-z0-9]+)/); if (!m) return { error: 'url' };
  if (SPP.drm && !(await Promise.race([SPP.drm, wait(12000).then(() => false)]))) return { error: 'drm' };
  const w = spWin(), tok = ++SPP.tok, stale = () => tok !== SPP.tok;   // 3.5.6: новый трек отменяет прошлый запуск — раньше старый мог «докликать» не тот трек
  try {
    await w.loadURL(`https://open.spotify.com/${m[1]}/${m[2]}`);
    for (let i = 0; i < 40; i++) {
      await wait(400); if (stale()) return { error: 'stale' };
      const st = await w.webContents.executeJavaScript(SP_STATE, true).catch(() => null);
      if (st && !st.login && i > 6) return { error: 'login' };
      const clicked = await w.webContents.executeJavaScript(`(() => { const b = document.querySelector('[data-testid="action-bar-row"] [data-testid="play-button"]') || document.querySelector('main [data-testid="play-button"]'); if (!b) return false; const l = (b.getAttribute('aria-label') || ''); if (/pause|пауз/i.test(l)) return 'already'; b.click(); return true; })()`, true).catch(() => false);
      if (clicked) {
        for (let k = 0; k < 20; k++) { await wait(500); if (stale()) return { error: 'stale' }; const s2 = await w.webContents.executeJavaScript(SP_STATE, true).catch(() => null);
          if (s2 && s2.drm) return { error: 'drm' };
          if (s2 && s2.playing) {
            // проверка, что звук реально идёт: время трека должно двигаться (иначе Spotify не дал расшифровать звук)
            if (s2.ad) return { ok: true, state: s2 };
            await wait(3500); if (stale()) return { error: 'stale' }; const s3 = await w.webContents.executeJavaScript(SP_STATE, true).catch(() => null);
            if (s3 && s3.drm) return { error: 'drm' };
            if (s3 && (s3.ad || s3.pos > s2.pos || (s3.media && s3.media.t > (s2.media ? s2.media.t : 0) + 1))) return { ok: true, state: s3 };
            return { error: 'stuck', state: s3 };
          } }
        return { error: 'noplay' };
      }
    }
    return { error: 'timeout' };
  } catch (e) { return { error: String(e.message || e) }; }
});
// показать скрытый плеер Spotify (чтобы увидеть, что пишет Spotify, если нет звука)
ipcMain.handle('spp:show', () => { const w = spWin(); if (!w.webContents.getURL()) w.loadURL('https://open.spotify.com/'); w.setTitle('Плеер Spotify — FLEAM'); w.setMenuBarVisibility(false); w.show(); w.focus(); if (!w.__hideOnClose) { w.__hideOnClose = 1; w.on('close', e => { if (!quitting) { e.preventDefault(); w.hide(); } }); } return true; });
ipcMain.handle('app:dir', () => { const exe = app.getPath('exe'); shell.showItemInFolder(exe); return path.dirname(exe); });
let quitting = false; app.on('before-quit', () => { quitting = true; killHidden(); });
function killHidden() { for (const w of BrowserWindow.getAllWindows()) { try { if (!w.isDestroyed()) { w.webContents.setAudioMuted(true); w.destroy(); } } catch {} } }
ipcMain.handle('spp:state', async () => { if (!SPP.win || SPP.win.isDestroyed()) return null; return SPP.win.webContents.executeJavaScript(SP_STATE, true).catch(() => null); });
ipcMain.handle('spp:cmd', async (_, cmd, arg) => {
  if (!SPP.win || SPP.win.isDestroyed()) return false; const wc = SPP.win.webContents;
  const click = sel => wc.executeJavaScript(`(() => { const b = document.querySelector('${sel}'); if (b) b.click(); return !!b; })()`, true).catch(() => false);
  const st = await wc.executeJavaScript(SP_STATE, true).catch(() => ({}));
  if (cmd === 'play' && !st.playing) return click('[data-testid="control-button-playpause"]');
  if (cmd === 'pause' && st.playing) return click('[data-testid="control-button-playpause"]');
  if (cmd === 'seek' && st.dur) return wc.executeJavaScript(spRange('[data-testid="playback-progressbar"]', `(r.max > 1000 ? ${+arg * 1000} : ${+arg})`), true).catch(() => false);
  if (cmd === 'vol') return wc.executeJavaScript(spRange('[data-testid="volume-bar"]', `(r.max > 1 ? ${+arg} * r.max : ${+arg})`), true).catch(() => false);
  return true;
});
// синхронизация Spotify: лайки и твои плейлисты (из твоей сессии, как будто ты листаешь их сам)
const SP_COLLECT = `(async (mode, max) => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  for (let i = 0; i < 40 && !document.querySelector('[data-testid="tracklist-row"], [data-testid="login-button"], a[href^="/playlist/"]'); i++) await sleep(300);
  if (mode !== 'search' && (document.querySelector('[data-testid="login-button"]') || /accounts\\.spotify\\.com/.test(location.host))) return { login: false };
  if (mode === 'search') for (let i = 0; i < 30 && !document.querySelector('[data-testid="tracklist-row"]'); i++) await sleep(300);
  const scroller = el => { for (let p = el; p; p = p.parentElement) { const cs = getComputedStyle(p); if (/(auto|scroll)/.test(cs.overflowY) && p.scrollHeight > p.clientHeight + 20) return p; } return document.scrollingElement; };
  const abs = h => 'https://open.spotify.com' + h.split('?')[0];
  if (mode === 'pls') {
    const out = [], seen = new Set();
    for (const a of document.querySelectorAll('a[href^="/playlist/"]')) { const h = a.getAttribute('href').split('?')[0]; if (seen.has(h)) continue;
      const t = (a.textContent || a.getAttribute('title') || '').trim(); if (!t) continue; seen.add(h);
      const card = a.closest('[data-testid="grid-container"] > div, [role="row"], li, div[draggable]') || a.parentElement; const img = card && card.querySelector('img');
      out.push({ url: abs(h), title: t, cover: img ? img.src : '' }); }
    return { login: true, items: out };
  }
  const got = new Map(); let same = 0;
  const first = document.querySelector('[data-testid="tracklist-row"]'); const sc = first ? scroller(first) : null;
  for (let i = 0; i < max && same < 4; i++) {
    const before = got.size;
    for (const row of document.querySelectorAll('[data-testid="tracklist-row"]')) {
      const a = row.querySelector('a[data-testid="internal-track-link"], a[href^="/track/"]'); if (!a) continue;
      const h = a.getAttribute('href').split('?')[0]; if (got.has(h)) continue;
      const artists = [...row.querySelectorAll('a[href^="/artist/"]')].map(x => x.textContent.trim()).filter(Boolean);
      const img = row.querySelector('img');
      const dt = [...row.querySelectorAll('div, span')].map(x => x.childElementCount ? '' : (x.textContent || '').trim()).filter(x => /^\d{1,2}:\d{2}$/.test(x)).pop();
      got.set(h, { url: abs(h), title: (a.textContent || '').trim(), artist: [...new Set(artists)].join(', '), cover: img ? img.src.replace(/ab67616d00004851/, 'ab67616d00001e02') : '', dur: dt ? +dt.split(':')[0] * 60 + +dt.split(':')[1] : 0 });
    }
    same = got.size === before ? same + 1 : 0;
    if (!sc) break; sc.scrollTop += sc.clientHeight * .8; await sleep(650);
  }
  const hi = document.querySelector('[data-testid="playlist-image"] img, [data-testid="entity-image"] img, main section img');
  return { login: true, items: [...got.values()], cover: hi ? hi.src : '' };
})`;
// поиск по Spotify прямо в FLEAM: скрытое окно (твоя сессия Spotify) открывает поиск треков и забирает список
let spSearchLast = '', spSearchWin = null, spSearchIdle = null, spSearchQ = Promise.resolve(); const spSearchCache = new Map();
ipcMain.handle('sp:search', (_, q) => {
  q = String(q || '').trim().slice(0, 200); if (!q) return { items: [] };
  const key = q.toLowerCase(), hit = spSearchCache.get(key);
  if (hit && Date.now() - hit.t < 10 * 60e3) return hit.v;
  spSearchLast = key;
  const job = spSearchQ.then(async () => {
    if (spSearchLast !== key) return { items: [], stale: true };     // уже ищут другое — не грузим лишнее
    clearTimeout(spSearchIdle);
    if (!spSearchWin || spSearchWin.isDestroyed()) {
      spSearchWin = new BrowserWindow({ show: false, width: 1280, height: 1000, webPreferences: { offscreen: true, partition: 'persist:spotify', contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
      spSearchWin.webContents.setUserAgent(SP_UA); spSearchWin.webContents.setAudioMuted(true); lightWin(spSearchWin);
    }
    try {
      await spSearchWin.loadURL('https://open.spotify.com/search/' + encodeURIComponent(q) + '/tracks'); await wait(1200);
      const r = await spSearchWin.webContents.executeJavaScript(SP_COLLECT + `("search", 2)`, true);
      const v = { items: ((r && r.items) || []).filter(t => t.title).slice(0, 30) };
      if (v.items.length) { spSearchCache.set(key, { t: Date.now(), v }); if (spSearchCache.size > 60) spSearchCache.delete(spSearchCache.keys().next().value); }
      return v;
    } catch (e) { return { error: String(e.message || e), items: [] }; }
    finally { spSearchIdle = setTimeout(() => { if (spSearchWin && !spSearchWin.isDestroyed()) spSearchWin.destroy(); spSearchWin = null; }, 45e3); }
  });
  spSearchQ = job.catch(() => {}); return job;
});
let spSyncing = false;
ipcMain.handle('sp:sync', async e => {
  if (spSyncing) return { error: 'busy' }; spSyncing = true;
  const send = (k, t) => { try { e.sender.send('sc:syncProgress', k, t); } catch {} };
  const w = new BrowserWindow({ show: false, width: 1280, height: 1000, webPreferences: { offscreen: true, partition: 'persist:spotify', contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
  w.webContents.setUserAgent(SP_UA); w.webContents.setAudioMuted(true); lightWin(w);
  const page = async (url, mode, max) => { await w.loadURL(url); await wait(1500); return w.webContents.executeJavaScript(SP_COLLECT + `(${JSON.stringify(mode)}, ${max})`, true); };
  try {
    send(.05, 'likes');
    const likes = await page('https://open.spotify.com/collection/tracks', 'tracks', 200);
    if (!likes || !likes.login) return { error: 'login' };
    send(.35, 'sets');
    const pls = await page('https://open.spotify.com/collection/playlists', 'pls', 1);
    const list = ((pls && pls.items) || []).slice(0, 40), out = [];
    for (let i = 0; i < list.length; i++) {
      send(.4 + .55 * i / Math.max(1, list.length), list[i].title);
      try { const r = await page(list[i].url, 'tracks', 60); out.push({ ...list[i], cover: list[i].cover || (r && r.cover) || '', tracks: (r && r.items) || [] }); } catch { out.push({ ...list[i], tracks: [] }); }
    }
    send(1, 'done');
    return { ok: true, likes: likes.items || [], sets: out };
  } catch (err) { return { error: String(err.message || err) }; }
  finally { spSyncing = false; if (!w.isDestroyed()) w.destroy(); }
});

/* ---------- Discord: статус «Слушает FLEAM» в профиле (Rich Presence через локальный Discord) ---------- */
const DC = { sock: null, ready: false, appId: '', last: null, connecting: false };
function dcFrame(op, obj) { const j = Buffer.from(JSON.stringify(obj)); const h = Buffer.alloc(8); h.writeInt32LE(op, 0); h.writeInt32LE(j.length, 4); return Buffer.concat([h, j]); }
function dcConnect(appId) {
  if (DC.sock && DC.ready && DC.appId === appId) return Promise.resolve(true);
  if (DC.pending && DC.pendingId === appId) return DC.pending;          // 3.6.2: уже подключаемся — ждём то же подключение, а не рвём его
  DC.pendingId = appId;
  DC.pending = dcConnect0(appId).finally(() => { DC.pending = null; });
  return DC.pending;
}
function dcConnect0(appId) {
  return new Promise(res => {
    if (DC.sock) { try { DC.sock.destroy(); } catch {} DC.sock = null; DC.ready = false; }
    const pipes = Array.from({ length: 10 }, (_, i) => process.platform === 'win32' ? `\\\\?\\pipe\\discord-ipc-${i}` : path.join(process.env.XDG_RUNTIME_DIR || process.env.TMPDIR || '/tmp', `discord-ipc-${i}`));
    const tryN = i => {
      if (i >= pipes.length) return res(false);
      const s = netSock.createConnection(pipes[i]);
      let buf = Buffer.alloc(0);
      s.once('error', () => tryN(i + 1));
      s.once('connect', () => { DC.sock = s; DC.appId = appId; s.write(dcFrame(0, { v: 1, client_id: appId })); });
      s.on('data', d => {
        buf = Buffer.concat([buf, d]);
        while (buf.length >= 8) { const len = buf.readInt32LE(4); if (buf.length < 8 + len) break; const op = buf.readInt32LE(0); let m = {}; try { m = JSON.parse(buf.slice(8, 8 + len)); } catch {} buf = buf.slice(8 + len);
          if (m.evt === 'READY' && !DC.ready) { DC.ready = true; res(true); }
          if (m.evt === 'ERROR' && m.cmd === 'SET_ACTIVITY' && DC.lastAct && !DC.lastAct.__retry) { const a = DC.lastAct; const clean = { type: 2, details: a.details, state: a.state, timestamps: a.timestamps, assets: { large_image: 'fleam', large_text: 'FLEAM' } }; DC.lastAct = { ...clean, __retry: 1 }; try { s.write(dcFrame(1, { cmd: 'SET_ACTIVITY', args: { pid: process.pid, activity: clean }, nonce: String(Date.now()) })); } catch {} }
          if (op === 2) { DC.ready = false; } }
      });
      s.on('close', () => { if (DC.sock === s) { DC.sock = null; DC.ready = false; } });
      setTimeout(() => { if (!DC.ready && DC.sock === s) res(false); }, 4000);
    };
    tryN(0);
  });
}
ipcMain.handle('dc:set', async (_, appId, a) => {
  if (!/^\d{17,20}$/.test(String(appId || ''))) return { error: 'id' };
  if (!(await dcConnect(String(appId)))) return { error: 'nodiscord' };
  // 3.6.2: Discord отклонял статус (строка короче 2 символов, ссылка на обложку длиннее 256) — и висел старый трек с таймером на 9 часов
  const fit = (x, d) => { let v = String(x || '').trim().slice(0, 120); if (!v) v = d; return v.length < 2 ? v + ' ' : v; };
  const pos = Math.max(0, +a?.pos || 0), dur = Math.max(0, +a?.dur || 0), now = Date.now();
  const cover = String(a?.cover || '');
  const activity = a ? {
    type: 2, details: fit(a.title, 'FLEAM'), state: fit(a.artist, 'FLEAM'),
    timestamps: a.playing ? (dur > 1 ? { start: Math.round(now - pos * 1000), end: Math.round(now + Math.max(1, dur - pos) * 1000) } : { start: Math.round(now - pos * 1000) }) : undefined,
    assets: { large_image: /^https:\/\//.test(cover) && cover.length <= 256 ? cover : 'fleam', large_text: 'FLEAM' },
    buttons: /^https:\/\//.test(a.url || '') && String(a.url).length <= 512 ? [{ label: 'Слушать на SoundCloud', url: String(a.url) }] : undefined,
  } : undefined;
  DC.lastAct = activity ? { ...activity } : null;
  try { DC.sock.write(dcFrame(1, { cmd: 'SET_ACTIVITY', args: { pid: process.pid, activity }, nonce: String(now) })); }
  catch { DC.ready = false; return { error: 'nodiscord' }; }
  return { ok: true };
});

/* ---------- YouTube / YouTube Music: свой плеер без рекламы ----------
   Всё работает через обычные страницы YouTube в скрытых окнах (твоя сессия, если ты вошёл) — без ключей API.
   Реклама: свой фильтр запросов + пропуск рекламных вставок прямо в плеере (без сторонних расширений). */
const YT_PART = 'persist:youtube';
SITES.yt = { home: 'https://music.youtube.com/', search: q => 'https://music.youtube.com/search?q=' + encodeURIComponent(q), title: 'YouTube Music — FLEAM', part: YT_PART, host: /^https:\/\/([a-z0-9-]+\.)*(youtube\.com|google\.com|ytimg\.com|googlevideo\.com|gstatic\.com)\//, test: 'false' };
const YT_AD = /^https:\/\/([a-z0-9-]+\.)*(doubleclick\.net|googlesyndication\.com|googleadservices\.com|imasdk\.googleapis\.com|googletagservices\.com|googletagmanager\.com)\/|^https:\/\/[^/]*youtube\.com\/(pagead\/|ptracking|api\/stats\/ads|get_midroll_info|youtubei\/v1\/player\/ad_break)/;
let ytSesReady = false;
function ytSes() {
  const ses = session.fromPartition(YT_PART);
  if (!ytSesReady) { ytSesReady = true; ses.setUserAgent(SP_UA); ses.webRequest.onBeforeRequest({ urls: ['https://*/*'] }, (d, cb) => cb({ cancel: YT_AD.test(d.url) })); }
  return ses;
}
// в самом плеере: рекламная вставка — сразу в конец и «Пропустить»; баннеры и окна «отключите блокировщик» убираем
const YT_SKIP = `(() => { if (window.__fleamAd) return; window.__fleamAd = 1;
  // YouTube сам не включает следующее видео: доиграл — стоп, дальше решает очередь FLEAM
  // 3.5.9: громкость ставим через сам плеер YouTube (setVolume), а не дёргаем video.volume на каждое его изменение:
  // YouTube сам выравнивает громкость треков, и раньше FLEAM с ним «боролся» — звук резко громче/тише и пищал
  const isAd = p => !!(p && (p.classList.contains('ad-showing') || p.classList.contains('ad-interrupting')));
  window.__fleamApplyVol = () => { const p = document.querySelector('.html5-video-player'), v = document.querySelector('video'); if (!v || window.__fleamVol == null || isAd(p)) return;
    const want = Math.round(window.__fleamVol * 100);
    if (p && p.setVolume && p.getVolume) { if (Math.abs(p.getVolume() - want) > 0) p.setVolume(want); if (p.isMuted && p.isMuted() && want > 0) p.unMute(); if (v.muted && want > 0) v.muted = false; }
    else { if (v.muted) v.muted = false; if (Math.abs(v.volume - window.__fleamVol) > .01) v.volume = window.__fleamVol; } };
  for (const ev of ['loadstart', 'loadeddata', 'playing']) document.addEventListener(ev, () => window.__fleamApplyVol(), true);
  // реклама: глушим сразу, как плеер её показал (а не через четверть секунды — раньше успевал проскочить громкий кусок)
  const adMute = () => { const p = document.querySelector('.html5-video-player'), v = document.querySelector('video'); if (v && isAd(p)) { v.muted = true; if (isFinite(v.duration) && v.duration > 0) v.currentTime = Math.max(v.currentTime, v.duration - .05); } };
  let adObs = null; const adWatch = () => { const p = document.querySelector('.html5-video-player'); if (p && p !== adObs) { adObs = p; new MutationObserver(adMute).observe(p, { attributes: true, attributeFilter: ['class'] }); } };   // следим только за самим плеером
  document.addEventListener('playing', adMute, true); document.addEventListener('loadeddata', adMute, true);
  setInterval(() => {
    const p = document.querySelector('.html5-video-player'), v = document.querySelector('video');
    adWatch(); const ad = isAd(p);
    if (v && ad) adMute();
    else if (v) { window.__fleamApplyVol(); if (window.__fleamRate && Math.abs(v.playbackRate - window.__fleamRate) > .01) { v.preservesPitch = false; v.playbackRate = window.__fleamRate; } }
    // видео в скрытом окне никто не видит — просим самое лёгкое качество картинки (звук от этого не меняется)
    if (p && !ad && p.getVideoData && p.setPlaybackQualityRange) { const vid = (p.getVideoData() || {}).video_id; if (vid && vid !== window.__fleamQ) { window.__fleamQ = vid; try { p.setPlaybackQualityRange('tiny', 'tiny'); p.setPlaybackQuality && p.setPlaybackQuality('tiny'); } catch {} } }
    for (const b of document.querySelectorAll('.ytp-ad-skip-button, .ytp-ad-skip-button-modern, .ytp-skip-ad-button, .ytp-ad-skip-button-slot button')) b.click();
    for (const o of document.querySelectorAll('.ytp-ad-overlay-container, ytmusic-mealbar-promo-renderer, ytd-enforcement-message-view-model, tp-yt-paper-dialog:has(ytd-enforcement-message-view-model)')) o.remove();
  }, 250); })()`;
const YT_CONSENT = `(() => { const b = [...document.querySelectorAll('button, input[type=submit]')].find(x => /reject all|отклонить все|avvis alle|alle ablehnen|відхилити все/i.test((x.textContent || x.value || x.getAttribute('aria-label') || '').trim())); if (b) { b.click(); return true; } return false; })()`;
async function ytConsent(w) {   // Европа: страница согласия — выбираем «Отклонить всё» (самый приватный вариант)
  for (let k = 0; k < 2 && /consent\./.test(w.webContents.getURL()); k++) {
    const nav = new Promise(r => w.webContents.once('did-finish-load', r));
    await w.webContents.executeJavaScript(YT_CONSENT, true).catch(() => {}); await Promise.race([nav, wait(8000)]); await wait(900);
  }
}
const YTP = { win: null, tok: 0, vol: .6 };
const ytJs = (w, js, ms = 1500) => { if (!w || w.isDestroyed() || !/^https:/.test(w.webContents.getURL()) || w.webContents.isLoading()) return Promise.resolve(null); return Promise.race([w.webContents.executeJavaScript(js, true).catch(() => null), wait(ms).then(() => null)]); };
function ytWin() {
  if (YTP.win && !YTP.win.isDestroyed()) return YTP.win;
  ytSes();
  const w = YTP.win = new BrowserWindow({ show: false, width: 640, height: 360, webPreferences: { partition: YT_PART, preload: path.join(__dirname, 'sc-preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required' } });
  w.webContents.setUserAgent(SP_UA); w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  w.webContents.on('dom-ready', () => w.webContents.executeJavaScript(`window.__fleamVol = ${YTP.vol};` + YT_SKIP).catch(() => {}));   // 3.5.6: перехват звука YouTube для спектра убран — из-за него звук пиликал/лагал, а волны «пересвечивали»
  w.on('closed', () => { YTP.win = null; });
  return w;
}
// спектр звука YouTube для визуализации: копия звука (captureStream) — сам звук никак не трогается
const YT_VIZ = `(() => { if (window.__fleamViz) return; window.__fleamViz = 1;
  let ctx = null, an = null, src = null, el = null, tr = '', buf = null, cap = null, capEl = null; const out = new Array(64);
  // поток звука берём ОДИН раз на элемент video (раньше брался каждые 33 мс — звук щёлкал/пищал, а спектр скакал → вспышки)
  const hook = v => { if (!v.captureStream) return false; if (capEl !== v || !cap) { try { cap = v.captureStream(); capEl = v; } catch { cap = null; return false; } }
    const at = cap.getAudioTracks().filter(t => t.readyState === 'live'); if (!at.length) return false; const id = at.map(t => t.id).join();
    if (v === el && id === tr && an) return true;
    try { if (!ctx) { ctx = new AudioContext({ latencyHint: 'playback' }); an = ctx.createAnalyser(); an.fftSize = 2048; an.smoothingTimeConstant = .5; buf = new Uint8Array(an.frequencyBinCount); const z = ctx.createGain(); z.gain.value = 0; an.connect(z); z.connect(ctx.destination); }
      if (src) try { src.disconnect(); } catch {} src = ctx.createMediaStreamSource(new MediaStream(at)); src.connect(an); el = v; tr = id; return true; } catch { return false; } };
  setInterval(() => { const v = document.querySelector('video'); if (!v || v.paused || !window.__fleamVizSend) { if (ctx && ctx.state === 'running') ctx.suspend().catch(() => {}); return; } if (!hook(v)) return;
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    an.getByteFrequencyData(buf);
    for (let i = 0; i < 64; i++) { const a = Math.floor(1 + Math.pow(i / 64, 1.7) * 380), b = Math.max(a + 1, Math.floor(1 + Math.pow((i + 1) / 64, 1.7) * 380)); let m = 0; for (let j = a; j < b; j++) if (buf[j] > m) m = buf[j]; out[i] = m; }
    window.__fleamVizSend(out); }, 33);
})();`;
// спектр из скрытого окна YouTube → главное окно (только пока оно на экране)
ipcMain.on('yt:viz', (e, a) => { if (!YTP.win || YTP.win.isDestroyed() || e.sender !== YTP.win.webContents || !Array.isArray(a) || a.length !== 64) return; const w = mainWin(); if (w && w.isVisible() && !w.isMinimized()) w.webContents.send('viz', a); });
const YT_STATE = `(() => { const v = document.querySelector('video'), p = document.querySelector('.html5-video-player');
  const ad = !!(p && (p.classList.contains('ad-showing') || p.classList.contains('ad-interrupting')));
  let id = ''; try { id = (p && p.getVideoData && (p.getVideoData() || {}).video_id) || ''; } catch {} if (!id) id = new URLSearchParams(location.search).get('v') || '';
  const er = document.querySelector('ytmusic-player-error-message-renderer, yt-playability-error-supported-renderers, .ytp-error');
  const et = er ? (er.innerText || '') : '';
  const md = (navigator.mediaSession && navigator.mediaSession.metadata) || {};
  return { id, ad, bot: /\bbot\b|бот|robot|automated|unusual traffic/i.test(et), age: /age|возраст|вік|alder/i.test(et) || (/sign in|войди|увійд|logg inn/i.test(et) && !/\bbot\b|бот/i.test(et)), err: !!er && !!et.trim(), playing: !!(v && !v.paused && !v.ended), pos: v ? v.currentTime : 0, dur: v && isFinite(v.duration) ? v.duration : 0, ended: !!(v && v.ended), has: !!v, title: md.title || '', artist: md.artist || '' }; })()`;
ipcMain.handle('ytp:play', async (_, id, vol) => {
  if (vol >= 0 && vol <= 1) YTP.vol = +vol;
  id = String(id || ''); if (!/^[A-Za-z0-9_-]{11}$/.test(id)) return { error: 'id' };
  // каждый новый трек отменяет прошлый запрос: играет только последний нажатый, ничего не накладывается
  const tok = ++YTP.tok, stale = () => tok !== YTP.tok, t0 = Date.now();
  // не заиграл — выгружаем страницу, чтобы трек не включился сам через минуту поверх другого
  // 3.6.9: перед тем как сдаться, проверяем, не закрыл ли YouTube доступ с этого интернета («похоже на бота», ответ 403/429)
  const ytFail = async e => {
    if (!stale() && YTP.win && !YTP.win.isDestroyed()) {
      const b = await ytJs(YTP.win, `(async () => { try { const c = window.ytcfg && ytcfg.get('INNERTUBE_CONTEXT'); if (!c) return ''; const r = await fetch('/youtubei/v1/player?prettyPrint=false', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ context: c, videoId: ${JSON.stringify(id)} }) });
        if (r.status === 403 || r.status === 429) return 'bot'; const j = await r.json(); const s = j.playabilityStatus || {}; return /bot|automated|unusual traffic|робот|бот/i.test(JSON.stringify(s)) ? 'bot' : String(s.status || ''); } catch { return ''; } })()`, 5000).catch(() => '');
      if (b === 'bot') e = 'bot';
      if (!stale() && YTP.win && !YTP.win.isDestroyed()) YTP.win.loadURL('about:blank').catch(() => {});
    }
    return { error: e }; };
  const w = ytWin();
  w.webContents.setAudioMuted(true);   // новый трек стартует без звука, пока не выставим твою громкость
  const full = async () => {
    await ytJs(w, `(() => { const v = document.querySelector('video'); if (v) v.pause(); })()`, 500);
    await w.loadURL('https://music.youtube.com/watch?v=' + id).catch(() => {});
    if (stale()) return;
    await ytConsent(w);
    if (!/[?&]v=/.test(w.webContents.getURL())) await w.loadURL('https://music.youtube.com/watch?v=' + id).catch(() => {});
  };
  // быстрый путь: плеер YouTube Music уже открыт — переключаем видео прямо в нём, без перезагрузки страницы (мгновенно)
  let fast = !!(await ytJs(w, `(() => { const p = document.querySelector('#movie_player'); if (!p || !p.loadVideoById || !/^\\/watch/.test(location.pathname)) return false; const v = document.querySelector('video'); if (v) v.pause(); p.loadVideoById(${JSON.stringify(id)}); return true; })()`, 1500));
  if (stale()) return { error: 'stale' };
  if (!fast) { await full(); if (stale()) return { error: 'stale' }; }
  // ждём старта: страница грузится до ~12 с, но если плеер уже есть и 4 с не играет — трек не пойдёт, сразу сдаёмся
  let since = 0, errs = 0, until = t0 + (fast ? 9000 : 13000);
  while (Date.now() < until) {
    await wait(250);
    if (stale()) return { error: 'stale' };
    const st = await Promise.race([w.webContents.executeJavaScript(YT_STATE, true).catch(() => null), wait(1500).then(() => null)]); if (!st) continue;
    if (st.err && st.bot) return ytFail('bot');
    if (st.err && st.age) return ytFail('age');
    if (st.err && ++errs >= 3) return ytFail('unavail');
    if (st.ad) { since = 0; until = Math.min(t0 + 120000, Math.max(until, Date.now() + 8000)); continue; }
    if (st.playing && st.id === id) {
      await Promise.race([w.webContents.executeJavaScript(`(() => { window.__fleamVol = ${YTP.vol}; if (window.__fleamApplyVol) window.__fleamApplyVol(); else { const v = document.querySelector('video'); if (v) { v.muted = false; v.volume = ${YTP.vol}; } } })()`, true).catch(() => {}), wait(1000)]);
      if (stale()) return { error: 'stale' };
      w.webContents.setAudioMuted(false);
      return { ok: true, state: st };
    }
    if (st.has) {
      if (!since) since = Date.now();
      await Promise.race([w.webContents.executeJavaScript(`(() => { const v = document.querySelector('video'); if (v && v.paused) v.play().catch(() => {}); })()`, true).catch(() => {}), wait(800)]);
      if (Date.now() - since > 4000) {
        if (fast) { fast = false; since = 0; errs = 0; until = Math.max(until, Date.now() + 13000); await full(); if (stale()) return { error: 'stale' }; continue; }   // быстрый путь не сработал — один раз обычной загрузкой
        return ytFail('stuck');
      }
    }
  }
  return ytFail('timeout');
});
ipcMain.handle('ytp:state', async () => ytJs(YTP.win, YT_STATE, 2000));
ipcMain.handle('ytp:cmd', async (_, cmd, arg) => {
  if (!YTP.win || YTP.win.isDestroyed()) return false; const n = Math.max(0, +arg || 0);
  // стоп: отменяем ждущий запуск и полностью выгружаем страницу — звук YouTube точно не останется играть фоном
  if (cmd === 'stop') { YTP.tok++; await ytJs(YTP.win, `(() => { const v = document.querySelector('video'); if (v) v.pause(); })()`, 500); YTP.win.loadURL('about:blank').catch(() => {}); return true; }
  const js = { play: 'v.play().catch(() => {})', pause: 'v.pause()', stop: 'v.pause()', seek: `v.currentTime = ${n}`, vol: `window.__fleamVol = ${Math.min(1, n)}; window.__fleamApplyVol ? window.__fleamApplyVol() : (v.volume = window.__fleamVol)`, rate: `window.__fleamRate = ${Math.min(2, n) || 1}; v.preservesPitch = false; v.playbackRate = window.__fleamRate` }[cmd];
  if (!js) return false;
  if (cmd === 'vol') YTP.vol = Math.min(1, n);
  return (await ytJs(YTP.win, `(() => { const v = document.querySelector('video'); if (!v) return false; ${js}; return true; })()`, 2000)) || false;
});
// читаем список треков со страницы (плейлист, канал, «Понравившиеся», главная YouTube Music) — листаем, как человек
const YT_COLLECT = `(async (max) => { const sleep = ms => new Promise(r => setTimeout(r, ms));
  const SEL = 'ytd-playlist-video-renderer, ytd-playlist-panel-video-renderer, ytd-rich-item-renderer, ytd-grid-video-renderer, ytd-video-renderer, ytmusic-responsive-list-item-renderer, ytmusic-two-row-item-renderer';
  for (let i = 0; i < 45 && !document.querySelector(SEL); i++) await sleep(400);
  const T = el => el ? (el.getAttribute && el.getAttribute('title') || el.textContent || '').replace(/\\s+/g, ' ').trim() : '';
  const name = T(document.querySelector('ytd-playlist-header-renderer .yt-dynamic-sizing-formatted-string, yt-page-header-view-model h1, ytmusic-responsive-header-renderer h1, ytmusic-detail-header-renderer h2, #channel-name #text')) || document.title.replace(/ - YouTube( Music)?$/, '');
  const got = new Map(); let same = 0;
  const grab = () => { for (const r of document.querySelectorAll(SEL)) {
    const a = r.querySelector('a[href*="watch?v="]'); if (!a) continue; const m = /[?&]v=([A-Za-z0-9_-]{11})/.exec(a.getAttribute('href')); if (!m || got.has(m[1])) continue;
    let title = '', artist = '', dur = 0, sub = '';
    if (/^YTMUSIC/.test(r.tagName)) { title = T(r.querySelector('.title')) || T(a); sub = T(r.querySelector('.secondary-flex-columns, .subtitle')); const fx = T(r.querySelector('.fixed-columns')); const d = /(\\d+):(\\d{2})/.exec(fx); if (d) dur = +d[1] * 60 + +d[2];
      const parts = sub.split('•').map(x => x.trim()).filter(Boolean); if (parts.length > 1 && /^(song|video|single|песня|видео|сингл|пісня|відео|sang)$/i.test(parts[0])) parts.shift(); artist = parts[0] || ''; const dd = /(\\d+):(\\d{2})/.exec(parts[parts.length - 1] || ''); if (!dur && dd) dur = +dd[1] * 60 + +dd[2]; }
    else { title = T(r.querySelector('#video-title')) || T(a); artist = T(r.querySelector('ytd-channel-name a, ytd-channel-name #text, #byline')); const tt = T(r.querySelector('badge-shape, ytd-thumbnail-overlay-time-status-renderer')); const d = /(?:(\\d+):)?(\\d+):(\\d{2})/.exec(tt); if (d) dur = (d[1] ? +d[1] * 3600 : 0) + +d[2] * 60 + +d[3]; }
    const im = r.querySelector('img'); const cover = im && /^https:/.test(im.src || '') ? im.src : '';
    if (title && !/^\\[(deleted|private|удал|скрыт)/i.test(title)) got.set(m[1], { id: m[1], title: title.slice(0, 200), channel: artist.slice(0, 120), dur, cover: cover.slice(0, 500) });
  } };
  for (let i = 0; i < max && same < 5; i++) { const b = got.size; grab(); same = got.size === b ? same + 1 : 0;
    window.scrollTo(0, document.documentElement.scrollHeight); for (const el of document.querySelectorAll('#contents, ytmusic-app-layout #content')) el.scrollTop = el.scrollHeight; await sleep(700); }
  return { name: name.slice(0, 120), items: [...got.values()], login: !!document.querySelector('#avatar-btn, ytmusic-settings-button img, img.ytmusic-settings-button') };
})`;
async function ytCollect(url, max) {
  ytSes();
  const w = new BrowserWindow({ show: false, width: 1280, height: 1000, webPreferences: { offscreen: true, partition: YT_PART, contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
  w.webContents.setUserAgent(SP_UA); w.webContents.setAudioMuted(true); w.webContents.setWindowOpenHandler(() => ({ action: 'deny' })); try { w.webContents.setFrameRate(4); } catch {}
  try {
    await w.loadURL(url).catch(() => {}); await ytConsent(w);
    if (/consent\./.test(w.webContents.getURL()) || !w.webContents.getURL().startsWith(url.split('?')[0].slice(0, 25))) await w.loadURL(url).catch(() => {});
    await wait(800);
    return await Promise.race([w.webContents.executeJavaScript(YT_COLLECT + '(' + (+max || 60) + ')', true), wait(150000).then(() => null)]);
  } catch { return null; } finally { if (!w.isDestroyed()) w.destroy(); }
}
ipcMain.handle('yt:playlist', async (_, link) => {
  let u; try { u = new URL(String(link || '').trim().slice(0, 600)); } catch { return { error: 'link' }; }
  if (!/(^|\.)youtube\.com$|^youtu\.be$/.test(u.hostname)) return { error: 'link' };
  const list = u.searchParams.get('list');
  let url;
  // сначала — быстро и надёжно через API YouTube Music (плейлисты, альбомы, миксы)
  if (list && /^[A-Za-z0-9_-]{2,80}$/.test(list)) {
    const bid = /^MPREb_/.test(list) ? list : 'VL' + list;
    const b = await ytBrowse(bid).catch(() => null);
    if (b && b.items && b.items.length) return { ok: true, name: b.name || 'YouTube', items: b.items.slice(0, 3000) };
  }
  if (list && /^[A-Za-z0-9_-]{2,80}$/.test(list)) url = (/^music\./.test(u.hostname) ? 'https://music.youtube.com' : 'https://www.youtube.com') + '/playlist?list=' + list;
  else if (/^\/(@[^/]+|channel\/[^/]+|c\/[^/]+|user\/[^/]+)/.test(u.pathname)) url = 'https://www.youtube.com' + /^\/(@[^/]+|channel\/[^/]+|c\/[^/]+|user\/[^/]+)/.exec(u.pathname)[0] + '/videos';
  else return { error: 'link' };
  const r = await ytCollect(url, 80);
  if (!r) return { error: 'net' };
  if (!r.items.length) return { error: r.login ? 'empty' : 'private' };
  return { ok: true, name: r.name || 'YouTube', items: r.items.slice(0, 3000) };
});
let ytSearchWin = null, ytSearchBusy = Promise.resolve();
const YT_WAIT_LIST = `(async () => { for (let i = 0; i < 30 && !document.querySelector('ytmusic-responsive-list-item-renderer a[href*="watch?v="]'); i++) await new Promise(r => setTimeout(r, 300)); return true; })()`;
// быстрый поиск: страница YouTube Music уже открыта в скрытом окне — спрашиваем её же поиск (как делает сама страница)
const YT_FAST = `(async (q) => {
  if (!window.ytcfg || !ytcfg.get) return null;
  const ctx = ytcfg.get('INNERTUBE_CONTEXT'), key = ytcfg.get('INNERTUBE_API_KEY'); if (!ctx) return null;
  const r = await fetch('/youtubei/v1/search?prettyPrint=false' + (key ? '&key=' + key : ''), { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', 'X-Goog-AuthUser': '0', 'X-Origin': location.origin }, body: JSON.stringify({ context: ctx, query: q }) });
  if (!r.ok) return null; const j = await r.json(); const out = [], seen = new Set();
  const txt = c => c && c.text && c.text.runs ? c.text.runs.map(x => x.text).join('') : '';
  const pls = [], seenP = new Set();
  const runs = r => r && r.runs ? r.runs.map(x => x.text).join('') : '';
  // плейлисты (в том числе других людей) и альбомы из выдачи
  const plOf = m => { const nav = JSON.stringify(m.navigationEndpoint || (m.title && m.title.runs && m.title.runs[0] && m.title.runs[0].navigationEndpoint) || {});
    const type = /MUSIC_PAGE_TYPE_PLAYLIST/.test(nav) ? 'pl' : /MUSIC_PAGE_TYPE_ALBUM/.test(nav) ? 'al' : ''; if (!type) return false;
    const js = JSON.stringify(m); let pid = (type === 'al' && (nav.match(/"browseId":"(MPREb_[A-Za-z0-9_-]+)"/) || [])[1]) || (js.match(/"playlistId":"([A-Za-z0-9_-]{10,})"/) || [])[1] || ((nav.match(/"browseId":"VL([A-Za-z0-9_-]+)"/) || [])[1]);
    if (!pid || seenP.has(pid) || pls.length >= 12) return true; seenP.add(pid);
    const fc = (m.flexColumns || []).map(c => c.musicResponsiveListItemFlexColumnRenderer);
    const title = fc.length ? txt(fc[0]) : runs(m.title), sub = fc.length ? fc.slice(1).map(txt).join(' • ') : runs(m.subtitle);
    const th = (JSON.stringify(m.thumbnail || m.thumbnailRenderer || {}).match(/https:[^"]+/g) || []).pop() || '';
    if (title) pls.push({ id: pid, type, title: title.slice(0, 160), sub: sub.replace(/^(playlist|album|single|ep|плейлист|альбом|сингл)\\s*•\\s*/i, '').slice(0, 160), cover: th });
    return true; };
  const walk = o => { if (!o || typeof o !== 'object' || (out.length >= 25 && pls.length >= 12)) return; if (Array.isArray(o)) { o.forEach(walk); return; }
    if (o.musicTwoRowItemRenderer) { plOf(o.musicTwoRowItemRenderer); return; }
    if (o.musicResponsiveListItemRenderer && plOf(o.musicResponsiveListItemRenderer)) return;
    const m = o.musicResponsiveListItemRenderer || o.musicCardShelfRenderer;
    if (m) { const cols = m.flexColumns || []; const fc = cols.map(c => c.musicResponsiveListItemFlexColumnRenderer);
      // «Лучший результат» (большая карточка сверху) — обычно ровно тот трек, что ищут: берём его первым, если это песня или видео
      const card = !!o.musicCardShelfRenderer, cardSub = card ? runs(m.subtitle) : '', cardOk = card && /^(song|video|песня|видео|пісня|відео|sang|låt)\\b/i.test(cardSub);
      const id = (m.playlistItemData && m.playlistItemData.videoId) || (JSON.stringify(card ? { t: m.title, b: m.buttons, o: m.thumbnailOverlay, e: m.onTap } : m).match(/"videoId":"([A-Za-z0-9_-]{11})"/) || [])[1];
      const nonMusic = /MUSIC_PAGE_TYPE_PODCAST|MUSIC_PAGE_TYPE_NON_MUSIC|PODCAST_SHOW|"podcastEpisode|EPISODE/.test(JSON.stringify(m)) || /^(episode|выпуск|подкаст|podcast|епізод|випуск|episode\\b)/i.test((fc.length > 1 ? txt(fc[1]) : cardSub).trim());   // 3.6.9: выпуски подкастов (озвучка вместо музыки) — не треки
      if (id && !seen.has(id) && (fc.length || cardOk) && !nonMusic) { seen.add(id);
        const title = (fc.length ? txt(fc[0]) : '') || runs(m.title), parts = (fc.length ? txt(fc[1]) : cardSub).split('•').map(x => x.trim()).filter(Boolean);
        if (parts.length > 1 && /^(song|video|single|песня|видео|сингл|пісня|відео|sang|låt)$/i.test(parts[0])) parts.shift();
        const d = /^(?:(\\d+):)?(\\d+):(\\d{2})$/.exec(parts[parts.length - 1] || '');
        const th = (JSON.stringify(m.thumbnail || {}).match(/https:[^"]+/g) || []).pop() || '';
        if (title) out.push({ id, title: title.slice(0, 200), channel: (parts[0] || '').slice(0, 120), dur: d ? (d[1] ? +d[1] * 3600 : 0) + +d[2] * 60 + +d[3] : 0, cover: th.replace(/=w\\d+-h\\d+[^"]*$/, '=w544-h544-l90-rj') });
      }
      if (card && m.contents) walk(m.contents);   // в карточке бывают ещё треки
      return; }
    for (const k in o) walk(o[k]); };
  walk(j.contents); return { items: out, pls };
})`;
async function ytSearchPage() {
  ytSes();
  if (!ytSearchWin || ytSearchWin.isDestroyed()) { ytSearchWin = new BrowserWindow({ show: false, width: 1280, height: 1000, webPreferences: { offscreen: true, partition: YT_PART, contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } }); ytSearchWin.webContents.setUserAgent(SP_UA); ytSearchWin.webContents.setAudioMuted(true); ytSearchWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' })); try { ytSearchWin.webContents.setFrameRate(4); } catch {} }
  return ytSearchWin;
}
ipcMain.handle('yt:search', async (_, q) => {
  q = String(q || '').slice(0, 120).trim(); if (!q) return { items: [] };
  const run = async () => {
    const w = await ytSearchPage();
    // 1) быстрый путь
    if (/^https:\/\/music\.youtube\.com\//.test(w.webContents.getURL())) {
      const f = await Promise.race([w.webContents.executeJavaScript(YT_FAST + '(' + JSON.stringify(q) + ')', true), wait(6000).then(() => null)]).catch(() => null);
      if (f && f.items && f.items.length) return { items: f.items.slice(0, 20), pls: f.pls || [] };
    }
    // 2) запасной: открыть страницу поиска и прочитать список
    await w.loadURL('https://music.youtube.com/search?q=' + encodeURIComponent(q)).catch(() => {}); await ytConsent(w);
    if (!/search/.test(w.webContents.getURL())) await w.loadURL('https://music.youtube.com/search?q=' + encodeURIComponent(q)).catch(() => {});
    await Promise.race([w.webContents.executeJavaScript(YT_WAIT_LIST, true), wait(10000)]).catch(() => {});
    const r = await Promise.race([w.webContents.executeJavaScript(YT_COLLECT + '(1)', true), wait(8000).then(() => null)]).catch(() => null);
    // страница поиска загрузилась — теперь можно и быстрым путём (он же отдаёт плейлисты)
    const f = await Promise.race([w.webContents.executeJavaScript(YT_FAST + '(' + JSON.stringify(q) + ')', true), wait(5000).then(() => null)]).catch(() => null);
    if (f && f.items && f.items.length) return { items: f.items.slice(0, 20), pls: f.pls || [] };
    return { items: r ? r.items.slice(0, 20) : [], pls: [] };
  };
  const p = ytSearchBusy.then(run, run); ytSearchBusy = p.catch(() => {}); return p;
});
// 3.6.9: клип к треку для большого плеера — ищем на YouTube Music только видео (официальный клип в приоритете)
const YT_CLIP = `(async (q) => {
  if (!window.ytcfg || !ytcfg.get) return null;
  const ctx = ytcfg.get('INNERTUBE_CONTEXT'), key = ytcfg.get('INNERTUBE_API_KEY'); if (!ctx) return null;
  const r = await fetch('/youtubei/v1/search?prettyPrint=false' + (key ? '&key=' + key : ''), { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', 'X-Goog-AuthUser': '0', 'X-Origin': location.origin }, body: JSON.stringify({ context: ctx, query: q }) });
  if (!r.ok) return null; const j = await r.json(); const out = [], seen = new Set();
  const txt = c => c && c.text && c.text.runs ? c.text.runs.map(x => x.text).join('') : '', runs = r => r && r.runs ? r.runs.map(x => x.text).join('') : '';
  const walk = o => { if (!o || typeof o !== 'object' || out.length >= 20) return; if (Array.isArray(o)) { o.forEach(walk); return; }
    const m = o.musicResponsiveListItemRenderer || o.musicCardShelfRenderer;
    if (m) { const js = JSON.stringify(m), vt = (js.match(/MUSIC_VIDEO_TYPE_([A-Z_]+)/) || [])[1] || '';
      const id = (m.playlistItemData && m.playlistItemData.videoId) || (js.match(/"videoId":"([A-Za-z0-9_-]{11})"/) || [])[1];
      if (id && !seen.has(id) && (vt === 'OMV' || vt === 'UGC' || vt === 'OFFICIAL_SOURCE_MUSIC')) { seen.add(id);
        const fc = (m.flexColumns || []).map(c => c.musicResponsiveListItemFlexColumnRenderer);
        const title = (fc.length ? txt(fc[0]) : '') || runs(m.title), parts = (fc.length ? txt(fc[1]) : runs(m.subtitle)).split('•').map(x => x.trim()).filter(Boolean);
        if (parts.length > 1 && /^(video|видео|відео)$/i.test(parts[0])) parts.shift();
        const d = /^(?:(\\d+):)?(\\d+):(\\d{2})$/.exec(parts[parts.length - 1] || '');
        out.push({ id, vt, title: title.slice(0, 200), channel: (parts[0] || '').slice(0, 120), dur: d ? (d[1] ? +d[1] * 3600 : 0) + +d[2] * 60 + +d[3] : 0 }); }
      if (o.musicCardShelfRenderer && m.contents) walk(m.contents); return; }
    for (const k in o) walk(o[k]); };
  walk(j.contents); return { items: out };
})`;
const ytClipCache = new Map();
/* 3.6.9: клип показываем не встраиванием (его запрещают многие лейблы, и там водяной знак и плохое качество),
   а обычной страницей YouTube в твоём же входе (тот же, что играет музыку): так идут и клипы 16+/18+, если аккаунт подтверждён.
   Страница без звука, от неё видно только само видео; FLEAM держит его в такт с музыкой. */
const CLIPV = { view: null, id: '', on: false, bounds: null };
const CLIP_CSS = `html, body { background: transparent !important; overflow: hidden !important; }
  ytd-app, #masthead-container, ytd-popup-container, tp-yt-iron-overlay-backdrop, ytd-consent-bump-v2-lightbox { visibility: hidden !important; }
  video.html5-main-video { visibility: visible !important; position: fixed !important; left: 0 !important; top: 0 !important; width: 100vw !important; height: 100vh !important;
    object-fit: cover !important; z-index: 2147483646 !important; border-radius: 16px !important; background: transparent !important; transform: none !important; clip-path: inset(0 round 16px) !important; }
  html, body, ytd-app, #page-manager, ytd-watch-flexy, #movie_player, .html5-video-player, .html5-video-container { background: transparent !important; }
  .ytp-chrome-top, .ytp-chrome-bottom, .ytp-gradient-top, .ytp-gradient-bottom, .ytp-watermark, .ytp-pause-overlay, .ytp-ce-element, .ytp-cards-teaser, .ytp-paid-content-overlay,
  .ytp-spinner, .ytp-iv-player-content, .html5-endscreen, .ytp-autonav-endscreen-countdown-overlay, .ytp-overlays-container, .ytp-endscreen-content, .ytp-fullscreen-grid, .ytp-videowall-still { display: none !important; }`;
function clipView() {
  const w = mainWin(); if (!w) return null;
  if (CLIPV.view && !CLIPV.view.webContents.isDestroyed()) return CLIPV.view;
  ytSes();
  const v = CLIPV.view = new WebContentsView({ webPreferences: { partition: YT_PART, contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required' } });
  v.setBackgroundColor('#00000000'); if (typeof v.setBorderRadius === 'function') try { v.setBorderRadius(16); } catch {}   // скруглённые углы клипа
  v.webContents.setAudioMuted(true); v.webContents.setUserAgent(SP_UA);   // клип всегда без звука: звук — только у музыки
  v.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  v.webContents.on('will-navigate', (e, url) => { if (!/^https:\/\/(www\.|consent\.)?youtube\.com\//.test(url)) e.preventDefault(); });
  v.webContents.on('dom-ready', () => { v.webContents.setAudioMuted(true); v.webContents.insertCSS(CLIP_CSS).catch(() => {}); });
  v.webContents.on('audio-state-changed', () => { if (!v.webContents.isDestroyed() && !v.webContents.isAudioMuted()) v.webContents.setAudioMuted(true); });
  return v;
}
function clipAttach(on) {
  const w = mainWin(), v = CLIPV.view; if (!w || !v) return;
  const kids = w.contentView.children || [];
  if (on && !kids.includes(v)) w.contentView.addChildView(v);
  if (!on && kids.includes(v)) w.contentView.removeChildView(v);
  CLIPV.on = on;
}
ipcMain.handle('clip:prep', async (_, id, t) => {
  id = String(id || ''); if (!/^[A-Za-z0-9_-]{11}$/.test(id)) return false;
  const v = clipView(); if (!v) return false;
  if (CLIPV.id === id) return true;
  CLIPV.id = id; const at = Math.max(0, Math.floor(+t || 0));
  v.webContents.loadURL('https://www.youtube.com/watch?v=' + id + (at ? '&t=' + at + 's' : '')).catch(() => {});
  return true;
});
ipcMain.handle('clip:show', (_, on, b) => {
  if (!CLIPV.view) return false;
  const w = mainWin(), z = w ? (w.webContents.getZoomFactor() || 1) : 1;   // масштаб интерфейса FLEAM: страница в CSS-пикселях, окно — в настоящих
  if (b && isFinite(b.x) && isFinite(b.width) && b.width > 20 && b.height > 20) { CLIPV.bounds = { x: Math.round(b.x * z), y: Math.round(b.y * z), width: Math.round(b.width * z), height: Math.round(b.height * z) }; CLIPV.view.setBounds(CLIPV.bounds); }
  clipAttach(!!on); return true;
});
// в такт с музыкой: позиция, пауза, скорость; качество — сразу высокое; ответ — готов ли клип и нет ли ошибки
ipcMain.handle('clip:sync', async (_, o) => {
  const v = CLIPV.view; if (!v || v.webContents.isDestroyed() || !CLIPV.id) return null;
  if (!v.webContents.isAudioMuted()) v.webContents.setAudioMuted(true);
  const u = v.webContents.getURL(); if (u && !/consent\./.test(u) && !u.includes(CLIPV.id)) { v.webContents.loadURL('https://www.youtube.com/watch?v=' + CLIPV.id + '&t=' + Math.floor(+o.t || 0) + 's').catch(() => {}); return { ready: false }; }   // YouTube сам ушёл на другое видео — возвращаем клип
  const T = +o.t || 0, P = !!o.playing, R = +o.rate || 1;
  const js = `(() => { if (!document.getElementById('fleamclip') && document.head) { const st = document.createElement('style'); st.id = 'fleamclip'; st.textContent = ${JSON.stringify(CLIP_CSS)}; document.head.appendChild(st); }
    const v = document.querySelector('video.html5-main-video') || document.querySelector('video'); const p = document.getElementById('movie_player');
    const er = document.querySelector('.ytp-error, yt-playability-error-supported-renderers'); const err = er && er.offsetParent !== null ? (er.innerText || '').trim().slice(0, 140) : '';
    if (!v) return { ready: false, err };
    v.muted = true; try { if (p && p.setPlaybackQualityRange && !window.__fq) { p.setPlaybackQualityRange('hd1080', 'hd1080'); window.__fq = 1; } } catch {}
    const ad = !!(p && (p.classList.contains('ad-showing') || p.classList.contains('ad-interrupting')));
    if (ad) { if (isFinite(v.duration)) v.currentTime = v.duration; const s = document.querySelector('.ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern'); if (s) s.click(); return { ready: false, ad: true }; }
    // 3.6.9: в такт — большое расхождение перематываем, маленькое плавно догоняем скоростью (без рывков)
    const d = ${T} - v.currentTime;
    if (isFinite(v.duration) && ${T} < v.duration - .5 && Math.abs(d) > .35) { v.currentTime = ${T} + (v.paused ? 0 : .08); v.playbackRate = ${R}; }
    else { const k = Math.abs(d) > .05 && !v.paused ? Math.max(-.06, Math.min(.06, d * .3)) : 0, want = ${R} * (1 + k); if (Math.abs(v.playbackRate - want) > .004) v.playbackRate = want; }
    if (${P} && v.paused && !(isFinite(v.duration) && ${T} >= v.duration - .5)) v.play().catch(() => {}); if (!${P} && !v.paused) v.pause();
    return { ready: v.readyState >= 2, t: v.currentTime, dur: v.duration || 0, err, ended: isFinite(v.duration) && v.duration > 0 && ${T} >= v.duration - .6 }; })()`;
  return Promise.race([v.webContents.executeJavaScript(js, true), wait(1500).then(() => null)]).catch(() => null);
});
ipcMain.handle('clip:stop', () => { clipAttach(false); const v = CLIPV.view; if (v && !v.webContents.isDestroyed()) { v.webContents.loadURL('about:blank').catch(() => {}); } CLIPV.id = ''; return true; });
ipcMain.handle('yt:clip', async (_, q) => {
  q = String(q || '').slice(0, 120).trim(); if (!q) return { items: [] };
  if (ytClipCache.has(q)) return ytClipCache.get(q);
  const run = async () => {
    const w = await ytSearchPage();
    if (!/^https:\/\/music\.youtube\.com\//.test(w.webContents.getURL())) { await w.loadURL('https://music.youtube.com/').catch(() => {}); await ytConsent(w); }
    const f = await Promise.race([w.webContents.executeJavaScript(YT_CLIP + '(' + JSON.stringify(q) + ')', true), wait(7000).then(() => null)]).catch(() => null);
    const res = { items: f && f.items ? f.items.slice(0, 12) : [] }; if (f) { ytClipCache.set(q, res); if (ytClipCache.size > 300) ytClipCache.delete(ytClipCache.keys().next().value); } return res;
  };
  const p = ytSearchBusy.then(run, run); ytSearchBusy = p.catch(() => {}); return p;
});
// похожие треки — как «радио» YouTube Music по треку (тот же список, что YouTube Music включает дальше сам)
const YT_NEXT = `(async (id, pl) => {
  if (!window.ytcfg || !ytcfg.get) return null;
  const ctx = ytcfg.get('INNERTUBE_CONTEXT'), key = ytcfg.get('INNERTUBE_API_KEY'); if (!ctx) return null;
  const r = await fetch('/youtubei/v1/next?prettyPrint=false' + (key ? '&key=' + key : ''), { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', 'X-Goog-AuthUser': '0', 'X-Origin': location.origin },
    body: JSON.stringify({ context: ctx, ...(id ? { videoId: id } : {}), playlistId: pl || 'RDAMVM' + id, isAudioOnly: true, enablePersistentPlaylistPanel: true, tunerSettingValue: 'AUTOMIX_SETTING_NORMAL' }) });
  if (!r.ok) return null; const j = await r.json(); const out = [], seen = new Set(id ? [id] : []);
  const txt = x => x ? (x.runs ? x.runs.map(y => y.text).join('') : x.simpleText || '') : '';
  const walk = o => { if (!o || typeof o !== 'object' || out.length >= 60) return; if (Array.isArray(o)) { o.forEach(walk); return; }
    const v = o.playlistPanelVideoRenderer;
    if (v && v.videoId) { if (!seen.has(v.videoId)) { seen.add(v.videoId);
      const by = txt(v.longBylineText || v.shortBylineText).split('•').map(x => x.trim()).filter(Boolean);
      const d = /^(?:(\\d+):)?(\\d+):(\\d{2})$/.exec(txt(v.lengthText).trim());
      const th = (JSON.stringify(v.thumbnail || {}).match(/https:[^"]+/g) || []).pop() || '';
      const title = txt(v.title); if (title) out.push({ id: v.videoId, title: title.slice(0, 200), channel: (by[0] || '').slice(0, 120), dur: d ? (d[1] ? +d[1] * 3600 : 0) + +d[2] * 60 + +d[3] : 0, cover: th.replace(/=w\\d+-h\\d+[^"]*$/, '=w544-h544-l90-rj') }); }
      return; }
    for (const k in o) walk(o[k]); };
  walk(j.contents); return { items: out };
})`;
// 3.6.1: плейлист/альбом YouTube Music — напрямую через API страницы (как сама YouTube Music), с подгрузкой продолжений.
// Раньше читали список со скрытой страницы, а YouTube Music в скрытом окне перестал дорисовывать треки — альбомы открывались пустыми.
const YT_BROWSE = `(async (bid) => {
  if (!window.ytcfg || !ytcfg.get) return null;
  const ctx = ytcfg.get('INNERTUBE_CONTEXT'), key = ytcfg.get('INNERTUBE_API_KEY'); if (!ctx) return null;
  const H = { 'Content-Type': 'application/json', 'X-Goog-AuthUser': '0', 'X-Origin': location.origin };
  const call = async (body, qs) => { const r = await fetch('/youtubei/v1/browse?prettyPrint=false' + (key ? '&key=' + key : '') + (qs || ''), { method: 'POST', credentials: 'include', headers: H, body: JSON.stringify(Object.assign({ context: ctx }, body)) }); return r.ok ? r.json() : null; };
  const txt = x => x ? (x.runs ? x.runs.map(y => y.text).join('') : x.simpleText || '') : '';
  const items = [], seen = new Set(); let name = '', artist = '', cover = '';
  const head = j => {
    const h = (o => { let f = null; const w = x => { if (f || !x || typeof x !== 'object') return; if (Array.isArray(x)) return x.forEach(w); for (const k of ['musicResponsiveHeaderRenderer', 'musicDetailHeaderRenderer', 'musicEditablePlaylistDetailHeaderRenderer', 'musicImmersiveHeaderRenderer']) if (x[k]) { f = x[k]; return; } for (const k in x) w(x[k]); }; w(o); return f; })(j);
    if (h) { if (h.header) return head(h.header); name = name || txt(h.title); artist = artist || txt(h.straplineTextOne) || txt(h.subtitle).split('•').map(t => t.trim()).filter(t => !/^(album|альбом|single|сингл|ep|playlist|плейлист|\\d{4})$/i.test(t))[0] || '';
      cover = cover || ((JSON.stringify(h.thumbnail || {}).match(/https:[^"]+/g) || []).pop() || ''); } };
  const grab = j => { const w = o => { if (!o || typeof o !== 'object') return; if (Array.isArray(o)) return o.forEach(w);
      const m = o.musicResponsiveListItemRenderer;
      if (m) { const id = (m.playlistItemData && m.playlistItemData.videoId) || (JSON.stringify(m.overlay || m.flexColumns || {}).match(/"videoId":"([A-Za-z0-9_-]{11})"/) || [])[1];
        if (id && !seen.has(id)) { seen.add(id);
          const fc = (m.flexColumns || []).map(c => c.musicResponsiveListItemFlexColumnRenderer && c.musicResponsiveListItemFlexColumnRenderer.text);
          const title = txt(fc[0]); const by = txt(fc[1]).split('•').map(t => t.trim()).filter(Boolean);
          const dtx = txt(((m.fixedColumns || [])[0] || {}).musicResponsiveListItemFixedColumnRenderer && m.fixedColumns[0].musicResponsiveListItemFixedColumnRenderer.text).trim();
          const d = /^(?:(\\d+):)?(\\d+):(\\d{2})$/.exec(dtx);
          const th = (JSON.stringify(m.thumbnail || {}).match(/https:[^"]+/g) || []).pop() || '';
          if (title) items.push({ id, title: title.slice(0, 200), channel: (by[0] || '').slice(0, 120), dur: d ? (d[1] ? +d[1] * 3600 : 0) + +d[2] * 60 + +d[3] : 0, cover: th ? th.replace(/=w\\d+-h\\d+[^"]*$/, '=w544-h544-l90-rj') : '' }); }
        return; }
      for (const k in o) w(o[k]); }; w(j); };
  const nextTok = j => { const s = JSON.stringify(j); return (s.match(/"continuationCommand":\\{"token":"([^"]+)"/) || s.match(/"nextContinuationData":\\{"continuation":"([^"]+)"/) || [])[1] || ''; };
  let j = await call({ browseId: bid }); if (!j) return { items: [], err: 'net' };
  // альбом по OLAK-плейлисту: YouTube отвечает ссылкой на страницу альбома (MPREb) — идём туда
  const alb = (JSON.stringify(j).match(/"browseId":"(MPREb_[A-Za-z0-9_-]+)"/) || [])[1];
  head(j); grab(j);
  if (!items.length && alb && alb !== bid) { j = await call({ browseId: alb }); if (j) { head(j); grab(j); } }
  for (let i = 0, tok = j ? nextTok(j) : ''; tok && i < 40 && items.length < 3000; i++) {
    let c = await call({ continuation: tok }); const before = items.length;
    if (c) grab(c);
    if (!c || items.length === before) { c = await call({}, '&ctoken=' + encodeURIComponent(tok) + '&continuation=' + encodeURIComponent(tok) + '&type=next'); if (c) grab(c); }
    if (!c || items.length === before) break; tok = nextTok(c); }
  // в альбоме у треков нет своих обложек и исполнителя — берём из шапки альбома
  for (const t of items) { if (!t.cover && cover) t.cover = cover.replace(/=w\\d+-h\\d+[^"]*$/, '=w544-h544-l90-rj'); if (!t.channel && artist) t.channel = artist; }
  return { name, items };
})`;
async function ytBrowse(bid) {
  const run = async () => {
    const w = await ytSearchPage();
    if (!/^https:\/\/music\.youtube\.com\//.test(w.webContents.getURL())) { await w.loadURL('https://music.youtube.com/').catch(() => {}); await ytConsent(w); }
    return await Promise.race([w.webContents.executeJavaScript(YT_BROWSE + '(' + JSON.stringify(bid) + ')', true), wait(45000).then(() => null)]).catch(() => null);
  };
  const p = ytSearchBusy.then(run, run); ytSearchBusy = p.catch(() => {}); return p;
}
const relCache = new Map();
ipcMain.handle('yt:related', async (_, id) => {
  id = String(id || ''); if (!/^[A-Za-z0-9_-]{11}$/.test(id)) return { items: [] };
  const c = relCache.get(id); if (c && Date.now() - c.at < 6 * 3600e3) return c.v;
  const run = async () => {
    const w = await ytSearchPage();
    if (!/^https:\/\/music\.youtube\.com\//.test(w.webContents.getURL())) { await w.loadURL('https://music.youtube.com/').catch(() => {}); await ytConsent(w); }
    const r = await Promise.race([w.webContents.executeJavaScript(YT_NEXT + '(' + JSON.stringify(id) + ')', true), wait(8000).then(() => null)]).catch(() => null);
    return { items: (r && r.items) || [] };
  };
  const p = ytSearchBusy.then(run, run); ytSearchBusy = p.catch(() => {});
  const v = await p; if (v.items.length) { relCache.set(id, { at: Date.now(), v }); if (relCache.size > 500) relCache.delete(relCache.keys().next().value); }
  return v;
});
// подсказки поиска — как в строке поиска YouTube (тот же сервис подсказок)
const sugCache = new Map();
ipcMain.handle('yt:suggest', async (_, q, hl) => {
  q = String(q || '').slice(0, 100).trim(); if (!q) return [];
  const key = (hl || '') + '|' + q.toLowerCase(); if (sugCache.has(key)) return sugCache.get(key);
  try {
    const r = await Promise.race([net.fetch('https://suggestqueries.google.com/complete/search?' + new URLSearchParams({ client: 'firefox', ds: 'yt', hl: String(hl || 'ru').slice(0, 5), ie: 'utf-8', oe: 'utf-8', q })), wait(4000).then(() => null)]);
    if (!r || !r.ok) return [];
    const cs = (/charset=([\w-]+)/i.exec(r.headers.get('content-type') || '') || [])[1] || 'utf-8';
    let txt; try { txt = new TextDecoder(cs).decode(await r.arrayBuffer()); } catch { txt = ''; }
    const j = JSON.parse(txt || '[]'); const out = (Array.isArray(j[1]) ? j[1] : []).map(x => String(Array.isArray(x) ? x[0] : x).slice(0, 120)).filter(Boolean).slice(0, 8);
    sugCache.set(key, out); if (sugCache.size > 400) sugCache.delete(sugCache.keys().next().value);
    return out;
  } catch { return []; }
});
// заранее открыть YouTube Music в скрытом окне (после входа) — первый поиск сразу быстрый
ipcMain.handle('yt:warm', async () => { const w = await ytSearchPage(); if (!/^https:\/\/music\.youtube\.com\//.test(w.webContents.getURL())) { await w.loadURL('https://music.youtube.com/').catch(() => {}); await ytConsent(w); } return true; });
ipcMain.handle('yt:status', async () => { const c = await ytSes().cookies.get({ url: 'https://www.youtube.com' }).catch(() => []); return { login: c.some(x => /^(SAPISID|__Secure-3PAPISID|LOGIN_INFO)$/.test(x.name)) }; });
// твои «Понравившиеся» и подборка с главной YouTube Music — для миксов
// главная YouTube Music твоего аккаунта: «Миксы для тебя» (Мой микс 1…, Супермикс, Открытия) и «Быстрый выбор»
const YT_HOME = `(async () => {
  if (!window.ytcfg || !ytcfg.get) return null;
  const ctx = ytcfg.get('INNERTUBE_CONTEXT'), key = ytcfg.get('INNERTUBE_API_KEY'); if (!ctx) return null;
  const call = async body => { const r = await fetch('/youtubei/v1/browse?prettyPrint=false' + (key ? '&key=' + key : ''), { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', 'X-Goog-AuthUser': '0', 'X-Origin': location.origin }, body: JSON.stringify(Object.assign({ context: ctx }, body)) }); return r.ok ? r.json() : null; };
  const txt = x => x ? (x.runs ? x.runs.map(y => y.text).join('') : x.simpleText || '') : '';
  const recs = [], mixes = [], seenV = new Set(), seenP = new Set();
  const grab = (o, shelf) => { if (!o || typeof o !== 'object') return; if (Array.isArray(o)) return o.forEach(x => grab(x, shelf));
    if (o.musicCarouselShelfRenderer || o.musicShelfRenderer) { const sh = o.musicCarouselShelfRenderer || o.musicShelfRenderer; const t = txt((sh.header && (sh.header.musicCarouselShelfBasicHeaderRenderer || {}).title) || sh.title); return grab(sh.contents, t); }
    const two = o.musicTwoRowItemRenderer;
    if (two) { const nav = JSON.stringify(two.navigationEndpoint || {}) + JSON.stringify(two.thumbnailOverlay || {});
      const pid = (nav.match(/"playlistId":"((?:RD|VLRD)[A-Za-z0-9_-]+)"/) || nav.match(/"browseId":"VL(RD[A-Za-z0-9_-]+)"/) || [])[1];
      const ne = JSON.stringify(two.navigationEndpoint || {}), vid = /"watchEndpoint"/.test(ne) ? (ne.match(/"videoId":"([A-Za-z0-9_-]{11})"/) || [])[1] : '';
      if (pid && !seenP.has(pid) && mixes.length < 10) { seenP.add(pid); mixes.push({ id: pid.replace(/^VL/, ''), title: txt(two.title).slice(0, 80), sub: txt(two.subtitle).slice(0, 160), shelf: shelf || '', cover: (JSON.stringify(two.thumbnailRenderer || {}).match(/https:[^"]+/g) || []).pop() || '' }); }
      else if (vid && !seenV.has(vid)) { seenV.add(vid); recs.push({ id: vid, title: txt(two.title).slice(0, 200), channel: txt(two.subtitle).split('•').map(x => x.trim()).filter(x => !/^(song|песня|video|видео|single|сингл)$/i.test(x))[0] || '', dur: 0, cover: 'https://i.ytimg.com/vi/' + vid + '/hqdefault.jpg' }); }
      return; }
    const m = o.musicResponsiveListItemRenderer;
    if (m) { const id = (m.playlistItemData && m.playlistItemData.videoId) || (JSON.stringify(m.overlay || {}).match(/"videoId":"([A-Za-z0-9_-]{11})"/) || [])[1];
      if (id && !seenV.has(id)) { seenV.add(id); const fc = (m.flexColumns || []).map(c => c.musicResponsiveListItemFlexColumnRenderer && c.musicResponsiveListItemFlexColumnRenderer.text);
        const th = (JSON.stringify(m.thumbnail || {}).match(/https:[^"]+/g) || []).pop() || '';
        recs.push({ id, title: txt(fc[0]).slice(0, 200), channel: (txt(fc[1]).split('•')[0] || '').trim().slice(0, 120), dur: 0, cover: th.replace(/=w\\d+-h\\d+[^"]*$/, '=w544-h544-l90-rj') }); }
      return; }
    for (const k in o) grab(o[k], shelf); };
  let j = await call({ browseId: 'FEmusic_home' }); if (!j) return null; grab(j.contents);
  for (let i = 0; i < 4 && j; i++) { const tok = (JSON.stringify(j).match(/"(?:nextContinuationData|continuationCommand)":\\{"(?:continuation|token)":"([^"]+)"/) || [])[1]; if (!tok) break;
    j = await call({ continuation: tok }); if (j) grab(j.continuationContents || j.onResponseReceivedActions || j); }
  // сначала личные миксы (RDTMAK — «Мой микс», Супермикс, Открытия), потом остальные
  mixes.sort((a, b) => (/^RDTMAK/.test(b.id) - /^RDTMAK/.test(a.id)));
  return { recs: recs.filter(x => x.title), mixes };
})()`;
ipcMain.handle('yt:sync', async () => {
  const st = await (async () => { const c = await ytSes().cookies.get({ url: 'https://www.youtube.com' }).catch(() => []); return c.some(x => /^(SAPISID|__Secure-3PAPISID|LOGIN_INFO)$/.test(x.name)); })();
  if (!st) return { error: 'login' };
  const liked = await ytBrowse('VLLM').catch(() => null);
  const run = async () => {
    const w = await ytSearchPage();
    if (!/^https:\/\/music\.youtube\.com\//.test(w.webContents.getURL())) { await w.loadURL('https://music.youtube.com/').catch(() => {}); await ytConsent(w); }
    const h = await Promise.race([w.webContents.executeJavaScript(YT_HOME, true), wait(30000).then(() => null)]).catch(() => null);
    const mixes = [];
    for (const m of ((h && h.mixes) || []).slice(0, 8)) {
      const r = await Promise.race([w.webContents.executeJavaScript(YT_NEXT + '(null,' + JSON.stringify(m.id) + ')', true), wait(10000).then(() => null)]).catch(() => null);
      if (r && r.items && r.items.length >= 5) mixes.push({ ...m, items: r.items });
    }
    return { recs: (h && h.recs) || [], mixes };
  };
  const p = ytSearchBusy.then(run, run); ytSearchBusy = p.catch(() => {}); const h = await p;
  let recs = h.recs;
  if (!recs.length && !h.mixes.length) { const home = await ytCollect('https://music.youtube.com/', 4); recs = home ? home.items : []; }
  let likedItems = liked && liked.items && liked.items.length ? liked.items : null;
  if (!likedItems) { const l2 = await ytCollect('https://music.youtube.com/playlist?list=LM', 30); likedItems = l2 ? l2.items : []; }
  return { ok: true, liked: likedItems.slice(0, 500), recs: recs.slice(0, 120), mixes: h.mixes };
});

/* ---------- тексты песен (lrclib.net — открытая бесплатная база, с таймингом строк) ---------- */
const lyrCache = new Map();
ipcMain.handle('lyrics:get', async (_, artist, title, dur) => {
  artist = String(artist || '').slice(0, 120); title = String(title || '').slice(0, 200); dur = Math.round(+dur || 0);
  if (!title) return { none: true };
  const key = (artist + '|' + title + '|' + dur).toLowerCase(); if (lyrCache.has(key)) return lyrCache.get(key);
  const get = async u => { const r = await Promise.race([net.fetch(u, { headers: { 'User-Agent': 'FLEAM/3.2 (music player)' } }), wait(8000).then(() => null)]); return r && r.ok ? r.json() : null; };
  const low = x => String(x || '').toLowerCase(), a0 = low(artist).split(/[ ,&]/).filter(Boolean)[0] || '';
  let v = { none: true };
  try {
    // собираем варианты: точный запрос + поиск; берём версию с таймингом, у которой длительность ближе всего к треку
    const cand = [];
    if (artist) { const j = await get('https://lrclib.net/api/get?' + new URLSearchParams({ artist_name: artist, track_name: title, ...(dur ? { duration: String(dur) } : {}) })).catch(() => null); if (j) cand.push(j); }
    for (const q of [(artist + ' ' + title).trim(), title]) {
      if (cand.some(x => x.syncedLyrics && (!dur || Math.abs((x.duration || 0) - dur) <= 2))) break;
      const list = await get('https://lrclib.net/api/search?' + new URLSearchParams({ q })).catch(() => null);
      for (const x of list || []) if (x && (x.syncedLyrics || x.plainLyrics) && (q !== title || !a0 || low(x.artistName).includes(a0))) cand.push(x);
    }
    const diff = x => dur && x.duration ? Math.abs(x.duration - dur) : 0;
    const ok = cand.filter(x => x && (x.syncedLyrics || x.plainLyrics) && !x.instrumental && diff(x) <= 8);
    ok.sort((x, y) => (!!y.syncedLyrics - !!x.syncedLyrics) || diff(x) - diff(y));
    const j = ok[0];
    if (j) v = { synced: String(j.syncedLyrics || '').slice(0, 60000), plain: String(j.plainLyrics || '').slice(0, 60000), name: j.trackName || '', artist: j.artistName || '', ldur: +j.duration || 0 };
  } catch { v = { error: 'net' }; }
  if (!v.error) { lyrCache.set(key, v); if (lyrCache.size > 300) lyrCache.delete(lyrCache.keys().next().value); }
  return v;
});
/* ---------- цвет обложки (для подсветки под трек) ---------- */
const colCache = new Map();
// картинка обложки как data: URL — чтобы рисовать её на холсте (карточка трека, коллаж плейлиста) без ограничений чужих сайтов
const imgCache = new Map();
ipcMain.handle('img:data', async (_, url) => {
  url = String(url || ''); if (!/^https:\/\//.test(url) || url.length > 600) return null;
  if (imgCache.has(url)) return imgCache.get(url);
  try { const r = await Promise.race([net.fetch(url), wait(8000).then(() => null)]); if (!r || !r.ok) return null;
    const buf = Buffer.from(await r.arrayBuffer()); if (buf.length > 6e6) return null;
    const im = nativeImage.createFromBuffer(buf); if (im.isEmpty()) return null; const sz = im.getSize();
    const out = (sz.width > 900 ? im.resize({ width: 900, quality: 'good' }) : im).toDataURL();
    imgCache.set(url, out); if (imgCache.size > 40) imgCache.delete(imgCache.keys().next().value); return out; } catch { return null; }
});
// скопировать картинку (карточку трека) в буфер обмена
ipcMain.handle('clip:img', (_, d) => { try { if (!/^data:image\/png;base64,/.test(String(d)) || String(d).length > 2e7) return false; require('electron').clipboard.writeImage(nativeImage.createFromDataURL(d)); return true; } catch { return false; } });
ipcMain.handle('cover:color', async (_, url) => {
  url = String(url || ''); if (!/^https:\/\//.test(url) || url.length > 600) return null;
  if (colCache.has(url)) return colCache.get(url);
  try {
    const r = await net.fetch(url); if (!r.ok) return null;
    const buf = Buffer.from(await r.arrayBuffer()); if (buf.length > 4e6) return null;
    const bmp = nativeImage.createFromBuffer(buf).resize({ width: 24, height: 24, quality: 'good' }).toBitmap();
    let R = 0, G = 0, B = 0, W = 0;
    for (let i = 0; i + 3 < bmp.length; i += 4) {
      const b = bmp[i], g = bmp[i + 1], rr = bmp[i + 2], mx = Math.max(rr, g, b), mn = Math.min(rr, g, b);
      const w = .15 + (mx - mn) / 255 * 2 + (mx > 40 && mx < 245 ? .3 : 0);   // яркие и насыщенные пиксели важнее серых
      R += rr * w; G += g * w; B += b * w; W += w;
    }
    if (!W) return null;
    let c = [R / W, G / W, B / W]; const mx = Math.max(...c);
    if (mx < 120) c = c.map(x => x * 120 / Math.max(mx, 1));                  // слишком тёмное — подтягиваем
    const v = c.map(x => Math.max(0, Math.min(255, Math.round(x)))).join(',');
    colCache.set(url, v); if (colCache.size > 300) colCache.delete(colCache.keys().next().value);
    return v;
  } catch { return null; }
});
/* ---------- трей (значок у часов): музыка играет, даже когда окно закрыто ---------- */
let TRAY = null, trayState = { title: '', playing: false };
function makeTray(win) {
  if (TRAY) return;
  try {
    const ico = [path.join(path.dirname(process.execPath), 'fleam.ico'), path.join(ROOT, 'img', 'icon-64.png')].find(p => fs.existsSync(p));
    TRAY = new Tray(nativeImage.createFromPath(ico).resize({ width: 16, height: 16 }));
    TRAY.setToolTip('FLEAM');
    TRAY.on('click', () => { if (win.isVisible() && win.isFocused()) win.hide(); else { win.show(); win.focus(); } });
    trayMenu();
  } catch { TRAY = null; }
}
function trayMenu() {
  if (!TRAY) return;
  const w = mainWin(), send = c => w && w.webContents.send('media', c);
  TRAY.setContextMenu(Menu.buildFromTemplate([
    { label: trayState.title ? '♪ ' + trayState.title.slice(0, 60) : 'FLEAM', enabled: false },
    { type: 'separator' },
    { label: trayState.playing ? '⏸  Пауза' : '▶  Играть', click: () => send('toggle') },
    { label: '⏭  Следующий', click: () => send('next') },
    { label: '⏮  Предыдущий', click: () => send('prev') },
    { label: 'Мини-плеер', click: () => miniToggle() },
    { type: 'separator' },
    { label: 'Мини-плеер / виджет', click: () => miniToggle() },
    { label: 'Режим «Сцена»', click: () => sceneToggle() },
    { label: 'Открыть FLEAM', click: () => { if (w) { w.show(); w.focus(); } } },
    { label: 'Выход', click: () => { quitting = true; app.quit(); } },
  ]));
  TRAY.setToolTip(trayState.title ? 'FLEAM — ' + trayState.title.slice(0, 100) : 'FLEAM');
}
/* ---------- мини-плеер / виджет ----------
   Растягивается за уголок, прилипает к краям экрана, раскрывается в панель (очередь, поиск, текст, вид).
   Режим «поверх окон» — всегда сверху; режим «на рабочем столе» — лежит на обоях под окнами. */
let MINI = null, miniLast = null, miniTimer = 0;
const MINI_F = () => path.join(app.getPath('userData'), 'mini.json');
const MCFG = (() => { try { return Object.assign({ mode: 'top', bounds: null, panel: null, look: null, dock: '' }, JSON.parse(fs.readFileSync(MINI_F(), 'utf8'))); } catch { return { mode: 'top', bounds: null, panel: null, look: null, dock: '' }; } })();
let mcfgT = 0; const mcfgSave = () => { clearTimeout(mcfgT); mcfgT = setTimeout(() => { try { fs.writeFileSync(MINI_F(), JSON.stringify(MCFG)); } catch {} }, 400); };
const miniOk = () => MINI && !MINI.isDestroyed();
function miniFit(b) {   // окно целиком на экране
  const d = screen.getDisplayMatching(b).workArea;
  const w = Math.max(64, Math.min(b.width, d.width)), h = Math.max(56, Math.min(b.height, d.height));
  return { x: Math.max(d.x, Math.min(b.x, d.x + d.width - w)), y: Math.max(d.y, Math.min(b.y, d.y + d.height - h)), width: w, height: h };
}
// плавная смена размера и места окна (как в ролике): ~16 шагов с замедлением в конце
let miniAnimT = 0;
function miniAnim(nb, ms = 240, done) {
  if (!miniOk()) return; clearInterval(miniAnimT);
  const a = MINI.getBounds(), t0 = Date.now(); MINI.__anim = true;
  const ease = k => 1 - Math.pow(1 - k, 3), mix = (x, y, k) => Math.round(x + (y - x) * k);
  const step = () => {
    if (!miniOk()) return clearInterval(miniAnimT); const k = Math.min(1, (Date.now() - t0) / ms), e = ease(k);
    MINI.setBounds({ x: mix(a.x, nb.x, e), y: mix(a.y, nb.y, e), width: mix(a.width, nb.width, e), height: mix(a.height, nb.height, e) });
    if (k >= 1) { clearInterval(miniAnimT); MINI.setBounds(nb); MINI.__anim = false; done && done(); }
  };
  miniAnimT = setInterval(step, 15); step();
}
function miniLayer() {
  if (!miniOk()) return;
  if (MCFG.mode === 'desktop') { MINI.setAlwaysOnTop(false); return; }
  if (!MINI.isVisible()) return; MINI.setAlwaysOnTop(true, 'screen-saver', 1); MINI.moveTop();
}
function miniToggle(force) {
  const on = force === undefined ? !miniOk() : force;
  if (!on) { MCFG.open = false; mcfgSave(); if (miniOk()) MINI.close(); MINI = null; return false; }
  MCFG.open = true; mcfgSave();
  if (miniOk()) { MINI.showInactive(); miniLayer(); return true; }
  const wa = screen.getPrimaryDisplay().workArea;
  const b = miniFit(MCFG.bounds && MCFG.bounds.width ? MCFG.bounds : { x: wa.x + wa.width - 472, y: wa.y + wa.height - 136, width: 452, height: 116 });
  MINI = new BrowserWindow({ ...b, frame: false, transparent: true, resizable: false, alwaysOnTop: MCFG.mode !== 'desktop', skipTaskbar: true, maximizable: false, minimizable: false, fullscreenable: false, hasShadow: false, show: false,
    webPreferences: { preload: path.join(__dirname, 'mini-preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: true } });
  miniLayer(); try { MINI.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }); } catch {}
  MINI.on('blur', () => setTimeout(miniLayer, 60));   // кликнул в другое окно — «поверх окон» остаётся сверху
  MINI.on('show', miniLayer);
  clearInterval(miniTimer); miniTimer = setInterval(() => { if (!miniOk()) return clearInterval(miniTimer); if (MCFG.mode !== 'desktop' && !MINI.isFocused()) miniLayer(); }, 2500);
  // прилипание к краям, виджет сам меняет вид по месту:
  // у левого/правого края — вертикальная полоска, у верхнего/нижнего — горизонтальная полоска, оттащил — прежний размер
  // пока тащишь: виджету шлём скорость (наклон), край рядом и насколько близко (предпросмотр, магнит)
  let nearT = 0, nearWas = '', drag = null;
  const dragStart = () => { if (drag || !miniOk() || MINI.__panel || MINI.__anim) return; const b = MINI.getBounds(); drag = { x: b.x, y: b.y, t: Date.now(), vx: 0, vy: 0, disp: screen.getDisplayMatching(b) }; MINI.webContents.send('mini:drag', { t: 'start' }); };
  MINI.on('will-move', dragStart);
  MINI.on('move', () => {
    if (!miniOk() || MINI.__panel || MINI.__anim) return; if (!drag) dragStart();
    const now = Date.now(); if (now - nearT < 30) return;
    const bb = MINI.getBounds(), dt = Math.max(16, now - (drag ? drag.t : now - 30)), vx = drag ? (bb.x - drag.x) / dt * 16 : 0, vy = drag ? (bb.y - drag.y) / dt * 16 : 0;
    nearT = now; if (drag) Object.assign(drag, { x: bb.x, y: bb.y, t: now, vx: drag.vx * .5 + vx * .5, vy: drag.vy * .5 + vy * .5 });   // сглаженная скорость — для броска
    const n = miniSide(bb), k = n ? miniNear(bb, n) : 0;
    MINI.webContents.send('mini:drag', { t: 'move', vx, vy, near: n, k });
    const v = n ? 'near-' + n : (MCFG.dock || ''); if (v !== nearWas) { nearWas = v; MINI.webContents.send('mini:edge', v); }
  });
  MINI.on('moved', () => {
    const dr = drag; if (drag && miniOk()) MINI.webContents.send('mini:drag', { t: 'end' }); drag = null;
    if (!miniOk() || MINI.__panel || MINI.__anim) return; nearWas = '';
    let bb = MINI.getBounds(), side = miniSide(bb), center = false;
    // 3.6.4: два монитора — на другой экран переезжает, только если дотянул до упора (центр виджета ушёл вглубь на 220px+)
    if (dr && dr.disp) {
      const c = { x: bb.x + bb.width / 2, y: bb.y + bb.height / 2 }, cur = screen.getDisplayNearestPoint({ x: Math.round(c.x), y: Math.round(c.y) });
      if (cur.id !== dr.disp.id) {
        const a = dr.disp.bounds, w = cur.bounds;
        const dir = w.x >= a.x + a.width ? 'right' : w.x + w.width <= a.x ? 'left' : w.y >= a.y + a.height ? 'bottom' : 'top';
        const pen = dir === 'right' ? c.x - w.x : dir === 'left' ? w.x + w.width - c.x : dir === 'bottom' ? c.y - w.y : w.y + w.height - c.y;
        const curOn = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).id === cur.id;   // 3.6.8: мышка уже на другом экране — значит, переносишь нарочно
        if (pen < 120 && !curOn) {   // случайно перескочил — возвращаем на свой экран и прилепляем к краю, к которому тянул
          const wa = dr.disp.workArea;
          bb = { ...bb, x: Math.max(wa.x, Math.min(bb.x, wa.x + wa.width - bb.width)), y: Math.max(wa.y, Math.min(bb.y, wa.y + wa.height - bb.height)) };
          MINI.setBounds(bb); side = dir;
        }
      }
    }
    // бросок: отпустил на скорости — летит к краю по направлению и встаёт по центру
    if (dr && !side) {
      const sp = Math.hypot(dr.vx, dr.vy);
      if (sp > 22) { side = Math.abs(dr.vx) > Math.abs(dr.vy) ? (dr.vx > 0 ? 'right' : 'left') : (dr.vy > 0 ? 'bottom' : 'top'); center = true; }
    }
    let nb;
    if (side) nb = miniDockBounds(side, bb, center);
    else {
      let { x, y, width: w, height: h } = bb;
      if (MCFG.dock) {                // оттащил от края — прежний размер под курсором
        const u = MCFG.undock || { width: 440, height: 130 }; const cx = x + w / 2, cy = y + h / 2;
        w = u.width; h = u.height; x = Math.round(cx - w / 2); y = Math.round(cy - h / 2); MCFG.dock = '';
      }
      nb = miniFit({ x, y, width: w, height: h });
    }
    const fin = () => { MCFG.bounds = MINI.getBounds(); mcfgSave(); miniEdge(); };
    if (nb.x !== bb.x || nb.y !== bb.y || nb.width !== bb.width || nb.height !== bb.height) miniAnim(nb, 260, fin); else fin();
  });
  MINI.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  MINI.webContents.on('will-navigate', e => e.preventDefault());
  MINI.loadURL(`http://127.0.0.1:${PORT}/mini.html`);
  MINI.once('ready-to-show', () => { const m = mainWin(); if (m) m.webContents.send('mini:opened'); MINI.showInactive(); miniLayer(); if (miniLast) MINI.webContents.send('mini:state', miniLast); MINI.webContents.send('mini:mode', MCFG.mode); if (MCFG.look) MINI.webContents.send('mini:look', MCFG.look); miniEdge(); miniWall(); });
  MINI.on('closed', () => { MINI = null; clearInterval(miniTimer); const w = mainWin(); if (w) w.webContents.send('mini:closed'); sleepCheck(); });
  return true;
}
// к какому краю тянут: бока — с запасом 40px, верх/низ — только если упёрся в край
const MDOCK = 64, MDOCK_V = 10, MV = [86, 360], MS = [340, 72];   // бока — «магнит» 64px: отпустил рядом, и он сам притянется к краю
function miniNear(bb, side) {   // 0 — только вошёл в зону магнита, 1 — уже у края
  const d = screen.getDisplayMatching(bb).workArea;
  const dist = side === 'left' ? bb.x - d.x : side === 'right' ? d.x + d.width - (bb.x + bb.width) : side === 'top' ? bb.y - d.y : d.y + d.height - (bb.y + bb.height);
  const z = side === 'left' || side === 'right' ? MDOCK : MDOCK_V; return Math.max(0, Math.min(1, 1 - dist / z));
}
function miniSide(bb) {
  const d = screen.getDisplayMatching(bb).workArea;
  if (bb.x - d.x < MDOCK) return 'left'; if (d.x + d.width - (bb.x + bb.width) < MDOCK) return 'right';
  if (bb.y - d.y < MDOCK_V) return 'top'; if (d.y + d.height - (bb.y + bb.height) < MDOCK_V) return 'bottom';
  return '';
}
function miniDockBounds(side, bb, center) {
  const d = screen.getDisplayMatching(bb).workArea, vert = side === 'left' || side === 'right';
  const same = MCFG.dock && ((MCFG.dock === 'left' || MCFG.dock === 'right') === vert);
  if (!MCFG.dock) MCFG.undock = { width: bb.width, height: bb.height };
  const [w, h] = same ? [bb.width, bb.height] : vert ? MV : MS, cx = bb.x + bb.width / 2, cy = bb.y + bb.height / 2;
  MCFG.dock = side;
  // 3.6.4: магнит к середине края — бросил или отпустил ближе к середине (±18% края) → встаёт ровно по центру
  const mx = d.x + d.width / 2, my = d.y + d.height / 2;
  const toMid = vert ? (center || Math.abs(cy - my) < d.height * .18) : (center || Math.abs(cx - mx) < d.width * .18);
  const px = toMid && !vert ? mx : cx, py = toMid && vert ? my : cy;
  return miniFit(vert ? { x: side === 'left' ? d.x : d.x + d.width - w, y: Math.round(py - h / 2), width: w, height: h }
                      : { x: Math.round(px - w / 2), y: side === 'top' ? d.y : d.y + d.height - h, width: w, height: h });
}
// к какому краю прилип (для вертикальной полоски у края)
function miniEdge() { if (!miniOk()) return; const bb = MINI.getBounds(), d = screen.getDisplayMatching(bb).workArea;
  const e = bb.x <= d.x + 1 ? 'left' : bb.x + bb.width >= d.x + d.width - 1 ? 'right' : bb.y <= d.y + 1 ? 'top' : bb.y + bb.height >= d.y + d.height - 1 ? 'bottom' : ''; MINI.webContents.send('mini:edge', e); }
// цвет обоев под виджетом — для стиля «Авто»
let wallCache = { path: '', img: null, at: 0 };
function miniWall() {
  if (!miniOk() || process.platform !== 'win32') return;
  require('child_process').execFile('reg', ['query', 'HKCU\\Control Panel\\Desktop', '/v', 'WallPaper'], { windowsHide: true, timeout: 4000 }, (err, out) => {
    if (err || !miniOk()) return; const m = /WallPaper\s+REG_SZ\s+(.+)/i.exec(String(out)); const fp = m && m[1].trim(); if (!fp) return;
    try {
      if (wallCache.path !== fp || Date.now() - wallCache.at > 60000) { const im = nativeImage.createFromPath(fp); if (im.isEmpty()) return; wallCache = { path: fp, img: im.resize({ width: 96, height: 54, quality: 'good' }), at: Date.now() }; }
      const bb = MINI.getBounds(), d = screen.getDisplayMatching(bb).bounds, im = wallCache.img, sz = im.getSize(), bm = im.toBitmap();
      const x0 = Math.max(0, Math.floor((bb.x - d.x) / d.width * sz.width)), x1 = Math.min(sz.width, Math.ceil((bb.x + bb.width - d.x) / d.width * sz.width));
      const y0 = Math.max(0, Math.floor((bb.y - d.y) / d.height * sz.height)), y1 = Math.min(sz.height, Math.ceil((bb.y + bb.height - d.y) / d.height * sz.height));
      let r = 0, g = 0, bl = 0, n = 0;
      for (let y = y0; y < Math.max(y1, y0 + 1); y++) for (let x = x0; x < Math.max(x1, x0 + 1); x++) { const i = (y * sz.width + x) * 4; bl += bm[i]; g += bm[i + 1]; r += bm[i + 2]; n++; }   // BGRA
      if (!n) return; r /= n; g /= n; bl /= n;
      const lum = (.2126 * r + .7152 * g + .0722 * bl) / 255, mx = Math.max(r, g, bl), mn = Math.min(r, g, bl), sat = mx ? (mx - mn) / mx : 0;
      MINI.webContents.send('mini:wall', { rgb: [r, g, bl].map(Math.round).join(','), light: lum > .62, vivid: sat > .35 && lum > .25 });
    } catch {}
  });
}
ipcMain.handle('mini:toggle', (_, v) => miniToggle(v === undefined ? undefined : !!v));
// мини-плеер тянут за уголок / раскрывают в панель
ipcMain.on('mini:resize', (e, w, h, anchor) => {
  if (!miniOk() || e.sender !== MINI.webContents) return;
  const bb = MINI.getBounds(), d = screen.getDisplayMatching(bb).workArea;
  w = Math.round(Math.max(64, Math.min(+w || bb.width, 1100))); h = Math.round(Math.max(56, Math.min(+h || bb.height, 900)));
  let x = bb.x, y = bb.y;
  if (anchor === 'dock') { MINI.__panel = null; return miniAnim(miniDockBounds(bb.x + bb.width / 2 > d.x + d.width / 2 ? 'right' : 'left', bb), 260, () => { MCFG.bounds = MINI.getBounds(); mcfgSave(); miniEdge(); }); }
  if (anchor === 'size') {           // размер из панели «Вид» или из настроек FLEAM — плавно, от того же края
    MCFG.dock = ''; const right = bb.x + bb.width / 2 > d.x + d.width / 2, low = bb.y + bb.height / 2 > d.y + d.height / 2;
    const nb = miniFit({ x: right ? bb.x + bb.width - w : bb.x, y: low ? bb.y + bb.height - h : bb.y, width: w, height: h });
    return miniAnim(nb, 260, () => { MCFG.bounds = MINI.getBounds(); mcfgSave(); miniEdge(); });
  }
  if (anchor === 'right' || (bb.x + bb.width >= d.x + d.width - 1)) x = bb.x + bb.width - w;   // прилип справа — растёт влево
  if (bb.y + bb.height >= d.y + d.height - 1) y = bb.y + bb.height - h;                           // прилип снизу — растёт вверх
  const nb = miniFit({ x, y, width: w, height: h });
  if (anchor === 'snap') return miniAnim(nb, 220, () => { if (!MINI.__panel) { MCFG.bounds = MINI.getBounds(); mcfgSave(); } miniEdge(); });   // отпустил уголок рядом с готовым размером — плавно доводим
  if (nb.width !== bb.width || nb.height !== bb.height || nb.x !== bb.x || nb.y !== bb.y) MINI.setBounds(nb);
  if (!MINI.__panel) { MCFG.bounds = MINI.getBounds(); mcfgSave(); }
  miniEdge();
});
ipcMain.on('mini:panel', (e, open) => {
  if (!miniOk() || e.sender !== MINI.webContents) return;
  const bb = MINI.getBounds(), d = screen.getDisplayMatching(bb).workArea;
  if (open && !MINI.__panel) {
    MINI.__panel = bb; const W = 400, H = Math.min(660, d.height - 20), k = MCFG.dock;
    // панель выезжает от края, к которому прилип виджет; иначе — туда, где есть место
    let x = k === 'left' ? d.x : k === 'right' ? d.x + d.width - W : bb.x + bb.width / 2 - W / 2;
    let y = k === 'top' ? d.y : k === 'bottom' ? d.y + d.height - H : (k === 'left' || k === 'right') ? bb.y + bb.height / 2 - H / 2 : bb.y + bb.height > d.y + d.height / 2 ? bb.y + bb.height - H : bb.y;
    miniAnim(miniFit({ x: Math.round(x), y: Math.round(y), width: W, height: H }), 280, () => { if (miniOk()) MINI.focus(); miniEdge(); });
    return;
  } else if (!open && MINI.__panel) { const p = MINI.__panel; MINI.__panel = null; return miniAnim(miniFit(p), 240, miniEdge); }
  miniEdge();
});
ipcMain.on('mini:mode', (e, m) => {
  if (!miniOk() || e.sender !== MINI.webContents || !/^(top|desktop)$/.test(m)) return;
  MCFG.mode = m; mcfgSave(); miniLayer(); if (m === 'desktop') MINI.blur();
});
ipcMain.on('mini:wall?', e => { if (miniOk() && e.sender === MINI.webContents) miniWall(); });
// вид мини-плеера живёт здесь: меняется и в самом виджете (вкладка «Вид»), и в настройках FLEAM
const LOOK_OK = { style: /^(auto|glass|matte|light|text|neon|aurora|retro|vinyl)$/, color: /^(cover|white|#[0-9a-f]{6})$/i };
function lookClean(o) {
  const r = {}; if (!o || typeof o !== 'object') return r;
  if (LOOK_OK.style.test(String(o.style))) r.style = String(o.style); if (LOOK_OK.color.test(String(o.color))) r.color = String(o.color);
  if (isFinite(+o.alpha)) r.alpha = Math.max(.15, Math.min(1, +o.alpha)); if (isFinite(+o.radius)) r.radius = Math.max(0, Math.min(36, Math.round(+o.radius)));
  for (const k of ['viz', 'cover', 'vol', 'snd']) if (typeof o[k] === 'boolean') r[k] = o[k];
  return r;
}
ipcMain.on('mini:look', (e, o) => {   // поменял в самом виджете
  if (!miniOk() || e.sender !== MINI.webContents) return; MCFG.look = { ...(MCFG.look || {}), ...lookClean(o) }; mcfgSave();
  const w = mainWin(); if (w) w.webContents.send('mini:look', miniInfo());
});
const miniInfo = () => ({ look: MCFG.look || {}, mode: MCFG.mode, open: miniOk(), dock: MCFG.dock || '' });
ipcMain.handle('mini:info', () => miniInfo());
ipcMain.on('mini:setlook', (e, o) => {   // поменял в настройках FLEAM
  MCFG.look = { ...(MCFG.look || {}), ...lookClean(o) }; mcfgSave(); if (miniOk()) MINI.webContents.send('mini:look', MCFG.look);
});
ipcMain.on('mini:setmode', (e, m) => { if (!/^(top|desktop)$/.test(m)) return; MCFG.mode = m; mcfgSave(); if (miniOk()) { miniLayer(); MINI.webContents.send('mini:mode', m); if (m === 'desktop') MINI.blur(); } });
ipcMain.on('mini:setsize', (e, name) => {
  const Z = { strip: [340, 72], card: [440, 130], big: [320, 440], vert: [86, 360] }[name]; if (!Z) return;
  if (!miniOk()) { const b = MCFG.bounds || {}; MCFG.bounds = { ...b, width: Z[0], height: Z[1] }; MCFG.dock = ''; mcfgSave(); return; }
  const bb = MINI.getBounds(), d = screen.getDisplayMatching(bb).workArea; MINI.__panel = null;
  if (name === 'vert') return miniAnim(miniDockBounds(bb.x + bb.width / 2 > d.x + d.width / 2 ? 'right' : 'left', bb), 260, () => { MCFG.bounds = MINI.getBounds(); mcfgSave(); miniEdge(); });
  MCFG.dock = ''; const right = bb.x + bb.width / 2 > d.x + d.width / 2, low = bb.y + bb.height / 2 > d.y + d.height / 2;
  miniAnim(miniFit({ x: right ? bb.x + bb.width - Z[0] : bb.x, y: low ? bb.y + bb.height - Z[1] : bb.y, width: Z[0], height: Z[1] }), 260, () => { MCFG.bounds = MINI.getBounds(); mcfgSave(); miniEdge(); });
});
/* ---------- режим «Сцена»: рабочий стол становится афишей — обои, крупный текст песни, часы, виджет ---------- */
let SCENE = null, sceneFade = 0;
const sceneOk = () => SCENE && !SCENE.isDestroyed();
function sceneWallUrl(d) {
  return new Promise(res => {
    if (process.platform !== 'win32') return res('');
    require('child_process').execFile('reg', ['query', 'HKCU\\Control Panel\\Desktop', '/v', 'WallPaper'], { windowsHide: true, timeout: 4000 }, (err, out) => {
      try { const m = !err && /WallPaper\s+REG_SZ\s+(.+)/i.exec(String(out)), fp = m && m[1].trim(); if (!fp) return res('');
        const im = nativeImage.createFromPath(fp); if (im.isEmpty()) return res(''); const sz = im.getSize(), k = Math.min(1, 1920 / sz.width);
        res('data:image/jpeg;base64,' + (k < 1 ? im.resize({ width: Math.round(sz.width * k), quality: 'good' }) : im).toJPEG(86).toString('base64')); } catch { res(''); }
    });
  });
}
function sceneFadeTo(to, ms, done) {
  clearInterval(sceneFade); if (!sceneOk()) return done && done(); const from = SCENE.getOpacity(), t0 = Date.now();
  sceneFade = setInterval(() => { if (!sceneOk()) { clearInterval(sceneFade); return done && done(); } const k = Math.min(1, (Date.now() - t0) / ms), e = k < .5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
    try { SCENE.setOpacity(from + (to - from) * e); } catch {} if (k >= 1) { clearInterval(sceneFade); done && done(); } }, 15);
}
async function sceneOpen() {
  if (sceneOk()) { SCENE.focus(); return true; }
  const w = mainWin(), pt = screen.getCursorScreenPoint(), d = w && w.isVisible() ? screen.getDisplayMatching(w.getBounds()) : screen.getDisplayNearestPoint(pt), b = d.bounds;
  SCENE = new BrowserWindow({ x: b.x, y: b.y, width: b.width, height: b.height, frame: false, transparent: false, backgroundColor: '#000000', resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, hasShadow: false, show: false, alwaysOnTop: true,
    webPreferences: { preload: path.join(__dirname, 'mini-preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
  SCENE.setMenu(null); try { SCENE.setAlwaysOnTop(true, 'screen-saver', 2); SCENE.setBounds(b); } catch {}
  SCENE.webContents.setWindowOpenHandler(() => ({ action: 'deny' })); SCENE.webContents.on('will-navigate', e => e.preventDefault());
  const opened = Date.now(); SCENE.on('blur', () => { if (Date.now() - opened > 1200) sceneClose(); });   // ушёл в другое окно (Alt+Tab) — сцена тихо закрывается
  SCENE.on('closed', () => { SCENE = null; clearInterval(sceneFade); const m = mainWin(); if (m) m.webContents.send('scene:on', false); sleepCheck(); });
  SCENE.loadFile(path.join(__dirname, 'renderer', 'mini.html'), { query: { scene: '1' } });
  const wall = sceneWallUrl(d);
  SCENE.once('ready-to-show', async () => { if (!sceneOk()) return; SCENE.setOpacity(0); SCENE.show(); SCENE.focus();
    const url = await wall; if (!sceneOk()) return; SCENE.webContents.send('scene:wall', url);
    if (MCFG.look) SCENE.webContents.send('mini:look', MCFG.look); if (miniLast) SCENE.webContents.send('mini:state', miniLast); SCENE.webContents.send('scene:in');
    sceneFadeTo(1, 650); const m = mainWin(); if (m) m.webContents.send('scene:on', true); });
  sleepWake(); return true;
}
function sceneClose() {
  if (!sceneOk()) return false; const S0 = SCENE; S0.webContents.send('scene:out');
  sceneFadeTo(0, 520, () => { try { if (!S0.isDestroyed()) S0.close(); } catch {} }); return false;
}
function sceneToggle(v) { const on = v === undefined ? !sceneOk() : !!v; return on ? sceneOpen() : sceneClose(); }
ipcMain.handle('scene:toggle', (_, v) => sceneToggle(v === undefined || v === null ? undefined : !!v));

// запросы панели мини-плеера (очередь, поиск, текст) — отвечает главное окно
const MREQ = new Map(); let mreqN = 0;
ipcMain.on('mini:req', (e, id, type, arg) => {
  const from = miniOk() && e.sender === MINI.webContents ? MINI : sceneOk() && e.sender === SCENE.webContents ? SCENE : null;
  if (!from || !/^(queue|playq|search|playres|nextres|lyrics)$/.test(type)) return;
  sleepWake(); const w = mainWin(); if (!w) return; const g = ++mreqN; MREQ.set(g, { win: from, id: +id || 0 }); if (MREQ.size > 200) MREQ.delete(MREQ.keys().next().value);
  w.webContents.send('mini:req', g, type, typeof arg === 'string' ? arg.slice(0, 200) : +arg || 0);
});
ipcMain.on('mini:res', (e, id, data) => { const w = mainWin(); if (!w || e.sender !== w.webContents) return; const r = MREQ.get(+id); if (!r) return; MREQ.delete(+id); if (r.win && !r.win.isDestroyed()) r.win.webContents.send('mini:res', r.id, data); });
// спектр музыки → мини-плеер (визуализация)
ipcMain.on('mini:viz', (e, a) => { const w = mainWin(); if (!w || e.sender !== w.webContents || !Array.isArray(a) || a.length > 64) return; const v = a.map(v => Math.max(0, Math.min(255, v | 0)));
  if (miniOk() && MINI.isVisible()) MINI.webContents.send('mini:viz', v); if (sceneOk()) SCENE.webContents.send('mini:viz', v); });

/* ---------- панель задач Windows: кнопки в миниатюре и прогресс трека на значке ---------- */
const THUMB = {"prev": "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAACOklEQVR4Xu2WzWpUURCEv/Y3qOgia91KHsG1RlE0T+JS3Im605Ub9/oK/oCC4M6nkQgqopgxJXXtMx6YuT9nlIgkBZdJZrh9qquruw8cYL8jhgSQNP89IvRPxZJ0aBUCTkLSkcnv1llLOp3PqckBKkg6XP6VdHRSDGcq6bikZ5I+Svog6b2kyw5QBx0p3/xASY8k3cr3+9Uo2Us6I2mmXyifDzLAYCYmWMolaVPS64xzf9n7fXW14T45YWCWn1/GDGuZI+IH4L/vAq+AKxnD3y9gyByun7ugPL0mdNZ58I6kS8BtYBPYBb4BaxmnicAoSsl8uKR14CZwBzryO4DLNTdiqwJjJitZm8gN4AlgEoblnuT66f35G65vVFn7YBMwnLVjDmZdo5lARHxPN18HnmbWZUpOyrpG83STtCHpOfAiD+9c32eyMbQQKFluVZJbjclyL0MLgW4xRcRD4CLwBjiWrba0x6eghUAHSSci4i1wFbiXQ6q0XfPGbCZgp+c+cCt4vJqI1bABrVKTGqsQ6AZPROzm6PXhJmEy2+kJKzFJjZUIFEREp0YScjnOZ3eUrhhV448IpCk9hssi2o6I0iVFjc46fYYcIuCXPNn8eCP2Xt98XUs1ypR8Wakx6I0FArlgfLhf9HMyx2s3AYeQRLz+XZaixjXgK7D0VrWQVV4mTMDr9EIe6MMfR8Tn3AOjBqs2pQmdBc5FxDvHt4HHkvlrGLvM9tY1e70u0WzVq3mq4Q26d5kf4L/BT9NjMoUdXb15AAAAAElFTkSuQmCC", "play": "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAABUklEQVR4Xu2WWUrFQBBF8/T5pyLqigQHBL9ckG5JfxyW4EL8csA/eQ5HbqySokk0Q8eg5ELoQAh1UnX7dopi0qS/ImAGLI/CC8y9sIHMfgVExVQI2AbOgIMAsuLPB1MAWAXe+JRAtgLIcGMJAOvAA/BuEPfACbBpHRrGHwnAkxV/sVW6A44SfyxlG0kNgLqgaxFALoD97P74BsDlMK5LYDeAzHsZtQGA6zWYVPfyR3+jtgCIIC754xR6eKIDgKSxRKNeAcfqiGDSkXwlXEYpvJQNC1v3bL0tiuLG6tCoXscOyANxDIdxmzYqnL4AZRB5DngYpVLhyqCysGqfDw07oIiOUOdZdoBHrK1VHRg+jGo6oC9OXR5TUOdCu1nXqQIgztn3eXka2hbLezIGgDXg0VyXL+l+UgDYAJ6B66xZ31RQAuxkP+26aJQf01H/iCf9e30AFPE8m69Ra5EAAAAASUVORK5CYII=", "pause": "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAABNklEQVR4Xu2WTUrEQBCFqxx14d/JvI4bj+XGjbjyNoKiuBDUfPLaypD0dEiNCzf2B0Mm8NJV/brhlVnnv+MZA4CZzt1pfZfV7QVwkCmW1dVkHTgzMzWinbu7v2oh7XjqBuR0KYCNCgCXwCPwDDwBL8ANcK5d76FLbbYQhVVcRd6YM8TrdWjVREZ31Np583xFWKuuv8L6IZ4fZuX/cSxYjiWha3KYOo+fAqWv+I33YelOrem2LDrwV/QGugPdge5AdyDjgMKoRgGkQJqS1c1YCyOFyoWZfUZBvSsNFa2nk5Wyuh2aDiiKY8R6N7Nbs9Ko4leFTyJ672MG1BoZXe3YNl6bjOMWoOJX0YAW2ZjZg7vfRZOay1Z17t5s4NcsDaE7l2VhqB1ZndPC5vquDO4+u3RZXadT8w1Mwg5Zz9UxiAAAAABJRU5ErkJggg==", "next": "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAACMElEQVR4Xu1WTUqcQRSsN2OShRIjCrlB9i49wGQ28QBCFga8h4IbQdx5kURJEBeucwAXOYOMoCGbOFqhJu8NPfH76XYYIWhB88FM93v16lX/AM946rBZCkByHN/MWJRLi0l2ixY1gGQnOxbJuZhM8kX2QmCiapKvfSxkxQjJSK6Q/EKy70E7uWqoUpKvSH4meUXykuQFyfceq17VhMAC/+KO5HYkb1MjWb9Icugx4rvnBCYUreuLWF4CI5PuAPhGsmdmN15hmzdkuGt1BMDQv7+q2lBHQAvlA31/A+g5iW2RMrNbN2nTLhJJ/R+jMlebM7VYkt0manxVP7WtNHK9UYc2AgFVo7k3AGSmEzfpcqYaUxMIhBpqzTqAHyQ/hBrAiGgRchVIEb1VW5YBHCVqyHBFeAiBtC2qOtQ4J7lBcsknNBl0jGkICEpy5954C2ALwDvfeo9CQKYMg2qL9s3sO4CXTqwV4zO/ELEtZcpTAPtmduqHlFSVKlkoJRBXqqqW4XY1fCuKzNDPhqzkQgkBVR3b7ATAQVJ114/prL6nyCGQVj0A8MnMjhREl5MSZ5dbgTYCadVKquQDv/U60yZvakHsb0muqjfN7NirltwiptEExZA6GjJmZXvqFNCCed2AAD6amR4VowCevBY+T8llyhiCbtV7qGRF8g2AVTM7+6fqVvjbTwR0ha/5AiU/NLOfIlj0QE1ftrNAnQL6XSZr63NTK+KEDIzOiFkU8Yz/G38A1AVG0XFTjNAAAAAASUVORK5CYII="};
let thumbKey = '';
function taskbar(s) {
  const w = mainWin(); if (!w || process.platform !== 'win32') return;
  const k = (s.title ? 1 : 0) + ':' + (s.playing ? 1 : 0);
  if (k !== thumbKey) { thumbKey = k; const ic = n => nativeImage.createFromDataURL(THUMB[n]); const send = c => () => { const m = mainWin(); if (m) m.webContents.send('media', c); };
    try { w.setThumbarButtons(s.title ? [{ tooltip: 'Предыдущий', icon: ic('prev'), click: send('prev') }, { tooltip: s.playing ? 'Пауза' : 'Играть', icon: ic(s.playing ? 'pause' : 'play'), click: send('toggle') }, { tooltip: 'Следующий', icon: ic('next'), click: send('next') }] : []); } catch {} }
  try { if (s.title && s.dur > 0) w.setProgressBar(Math.min(1, s.pos / s.dur), { mode: s.playing ? 'normal' : 'paused' }); else w.setProgressBar(-1); } catch {}
}
/* ---------- спящий режим: окно в трее, ничего не играет — закрываем скрытые окна и отпускаем память ---------- */
let sleepT = 0, sleeping = false;
function sleepCheck() {
  clearTimeout(sleepT); const w = mainWin();
  if (!w || w.isVisible() || trayState.playing) return;
  if ((miniOk() && MINI.isVisible()) || sceneOk()) return;   // 3.5.7: открыт виджет или сцена — человек слушает, не усыпляем (раньше при паузе всё выгружалось и потом лагало)
  sleepT = setTimeout(() => {
    const m = mainWin(); if (!m || m.isVisible() || trayState.playing || sleeping || (miniOk() && MINI.isVisible()) || sceneOk()) return;
    sleeping = true;
    for (const x of BrowserWindow.getAllWindows()) if (x !== m && x !== MINI && x !== SCENE && !x.isDestroyed() && !x.isVisible()) { try { x.webContents.setAudioMuted(true); x.destroy(); } catch {} }
    YTP.win = null; ytSearchWin = null; scSearchWin = null; spSearchWin = null; SPP.win = null;
    m.webContents.send('app:sleep', true);
  }, 90 * 1000);
}
function sleepWake() { clearTimeout(sleepT); if (!sleeping) return; sleeping = false; const m = mainWin(); if (m) m.webContents.send('app:sleep', false); }
// состояние плеера из главного окна → трей, мини-плеер, панель задач
ipcMain.on('player:state', (_, st) => {
  if (!st || typeof st !== 'object') return;
  const s = { title: String(st.title || '').slice(0, 200), artist: String(st.artist || '').slice(0, 200), cover: /^https:\/\//.test(st.cover || '') ? String(st.cover).slice(0, 500) : '', playing: !!st.playing, pos: +st.pos || 0, dur: +st.dur || 0, liked: !!st.liked, vol: Math.max(0, Math.min(1, +st.vol || 0)), tint: /^\d{1,3},\d{1,3},\d{1,3}$/.test(st.tint || '') ? st.tint : '', shuffle: !!st.shuffle, repeat: /^(off|all|one)$/.test(st.repeat) ? st.repeat : 'off', key: String(st.key || '').slice(0, 300),
    jam: st.jam && typeof st.jam === 'object' ? { name: String(st.jam.name || '').slice(0, 60), role: st.jam.role === 'host' ? 'host' : 'guest', host: String(st.jam.host || '').slice(0, 40), me: String(st.jam.me || '').slice(0, 40), n: Math.max(1, Math.min(99, +st.jam.n | 0)),
      avs: (Array.isArray(st.jam.avs) ? st.jam.avs : []).filter(a => /^https:\/\//.test(a || '')).slice(0, 4).map(a => String(a).slice(0, 300)),
      chat: (Array.isArray(st.jam.chat) ? st.jam.chat : []).slice(-8).map(c => ({ u: String((c && c.u) || '').slice(0, 40), x: String((c && c.x) || '').slice(0, 200), at: +(c && c.at) || 0, a: /^https:\/\//.test((c && c.a) || '') ? String(c.a).slice(0, 300) : '' })) } : null };
  miniLast = s;
  if (s.title !== trayState.title || s.playing !== trayState.playing) { trayState = { title: s.title ? s.title + (s.artist ? ' — ' + s.artist : '') : '', playing: s.playing }; trayMenu(); }
  if (miniOk()) MINI.webContents.send('mini:state', s);
  if (sceneOk()) SCENE.webContents.send('mini:state', s);
  taskbar(s);
  if (s.playing) sleepWake(); else sleepCheck();
});
ipcMain.on('mini:cmd', (e, c) => {
  const fromScene = sceneOk() && e.sender === SCENE.webContents;
  if (!fromScene && (!miniOk() || e.sender !== MINI.webContents)) return;
  c = String(c);
  if (fromScene && (c === 'close' || c === 'open')) { sceneClose(); if (c === 'open') { const w = mainWin(); if (w) { w.show(); w.focus(); } } return; }
  if (c === 'open') { sleepWake(); const w = mainWin(); if (w) { w.show(); w.focus(); } return; }
  if (c === 'close') return miniToggle(false);
  if (/^(toggle|next|prev|like|shuffle|repeat|vol:(0(\.\d{1,3})?|1(\.0{1,3})?)|seek:\d{1,5}(\.\d{1,2})?)$/.test(c)) { sleepWake(); const w = mainWin(); if (w) w.webContents.send('media', c); }
});
// запуск вместе с Windows (свёрнутым в трей)
ipcMain.handle('autostart', (_, v) => {
  if (process.platform !== 'win32' || !app.isPackaged) return false;
  if (typeof v === 'boolean') try { app.setLoginItemSettings({ openAtLogin: v, path: process.execPath, args: ['--hidden'] }); } catch {}
  try { return !!app.getLoginItemSettings({ path: process.execPath, args: ['--hidden'] }).openAtLogin; } catch { return false; }
});
/* ---------- свои аудиофайлы ---------- */
const AUD = /\.(mp3|m4a|aac|flac|wav|ogg|opus)$/i;
function scanDir(dir, out, depth = 0) {
  if (depth > 6 || out.length >= 3000) return;
  let ents = []; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of ents) { const p = path.join(dir, e.name); if (e.isDirectory() && !e.name.startsWith('.')) scanDir(p, out, depth + 1); else if (e.isFile() && AUD.test(e.name)) out.push(p); if (out.length >= 3000) return; }
}
ipcMain.handle('files:add', async (_, mode) => {
  const w = mainWin();
  const r = await dialog.showOpenDialog(w, mode === 'folder' ? { title: 'Папка с музыкой', properties: ['openDirectory'] } : { title: 'Свои треки', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Аудио', extensions: ['mp3', 'm4a', 'aac', 'flac', 'wav', 'ogg', 'opus'] }] });
  if (r.canceled) return { items: [] };
  const files = []; if (mode === 'folder') for (const d of r.filePaths) scanDir(d, files); else files.push(...r.filePaths.filter(p => AUD.test(p)));
  const crypto = require('crypto'), items = [];
  for (const f of files) {
    const id = crypto.createHash('sha1').update(f).digest('hex').slice(0, 16); LOCALF.set(id, f);
    const base = path.basename(f).replace(AUD, '').replace(/_/g, ' ').trim(), m = /^(.+?)\s+[-–—]\s+(.+)$/.exec(base);
    items.push({ id, title: m ? m[2] : base, artist: m ? m[1] : path.basename(path.dirname(f)) });
  }
  localSave();
  return { items };
});
/* ---------- свои фоны (до 4): картинка, GIF или видео. Файл копируется в папку программы ---------- */
const BG_DIR = () => path.join(app.getPath('userData'), 'backgrounds');
const BG_EXT = /\.(jpe?g|png|webp|gif|bmp|avif|mp4|webm)$/i;
function bgFile(n) { try { const d = BG_DIR(); const f = fs.readdirSync(d).find(x => x.startsWith('slot' + n + '.') && BG_EXT.test(x)); return f ? path.join(d, f) : null; } catch { return null; } }
function bgDel(n) { try { const d = BG_DIR(); for (const x of fs.readdirSync(d)) if (x.startsWith('slot' + n + '.')) fs.unlinkSync(path.join(d, x)); } catch {} }
ipcMain.handle('bg:pick', async (_, n) => {
  n = Number(n); if (!(n >= 0 && n <= 3 && Number.isInteger(n))) return { error: 'slot' };
  const r = await dialog.showOpenDialog(mainWin(), { title: 'Свой фон', properties: ['openFile'], filters: [{ name: 'Картинки, GIF и видео', extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'avif', 'mp4', 'webm'] }] });
  if (r.canceled || !r.filePaths[0]) return { canceled: true };
  const src = r.filePaths[0]; const ext = (BG_EXT.exec(src) || [])[1]; if (!ext) return { error: 'type' };
  let st; try { st = fs.statSync(src); } catch { return { error: 'read' }; }
  if (!st.isFile() || st.size > 150 * 1024 * 1024) return { error: 'size' };
  try { fs.mkdirSync(BG_DIR(), { recursive: true }); bgDel(n); fs.copyFileSync(src, path.join(BG_DIR(), 'slot' + n + '.' + ext.toLowerCase())); } catch { return { error: 'write' }; }
  const e = ext.toLowerCase();
  return { ext: e, kind: e === 'mp4' || e === 'webm' ? 'video' : e === 'gif' ? 'gif' : 'img', v: Date.now() };
});
ipcMain.handle('bg:del', (_, n) => { n = Number(n); if (n >= 0 && n <= 3 && Number.isInteger(n)) bgDel(n); return true; });
/* ---------- интернет-радио (каталог radio-browser.info — открытый и бесплатный) ---------- */
const radioCache = new Map();
ipcMain.handle('radio:search', async (_, opt) => {
  opt = opt && typeof opt === 'object' ? opt : {};
  const q = new URLSearchParams({ limit: String(Math.min(+opt.limit || 40, 100)), order: 'votes', reverse: 'true', hidebroken: 'true' });
  if (opt.name) q.set('name', String(opt.name).slice(0, 80)); if (opt.tag) q.set('tag', String(opt.tag).slice(0, 40)); if (opt.country) q.set('countrycode', String(opt.country).slice(0, 2));
  const key = q.toString(), hit = radioCache.get(key); if (hit && Date.now() - hit.t < 30 * 60e3) return hit.v;
  for (const host of ['de1', 'de2', 'nl1', 'at1', 'fi1']) {
    try {
      const r = await net.fetch(`https://${host}.api.radio-browser.info/json/stations/search?` + key, { headers: { 'User-Agent': 'FLEAM/2.1' } });
      if (!r.ok) continue;
      const items = (await r.json()).filter(x => x && x.url_resolved && /^https?:\/\//.test(x.url_resolved) && !/m3u8?$|pls$/i.test(x.url_resolved))
        .map(x => ({ id: x.stationuuid, name: String(x.name || '').trim().slice(0, 80), url: x.url_resolved, logo: /^https:\/\//.test(x.favicon || '') ? x.favicon : '', tags: String(x.tags || '').split(',').slice(0, 4).join(', '), country: x.countrycode || '', bitrate: x.bitrate || 0, codec: x.codec || '' }));
      const v = { items }; radioCache.set(key, { t: Date.now(), v }); return v;
    } catch {}
  }
  return { error: 'net', items: [] };
});

async function createWindow() {
  localLoad();
  const port = PORT = await startLocalServer();
  Menu.setApplicationMenu(null);
  const win = new BrowserWindow({
    width: 1320, height: 820, minWidth: 980, minHeight: 620, backgroundColor: '#050505', title: 'FLEAM', show: false,
    icon: path.join(ROOT, 'img', 'icon.png'),
    titleBarStyle: 'hidden', titleBarOverlay: { color: '#00000000', symbolColor: '#ffffff', height: 48 },
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, webviewTag: false, spellcheck: false, autoplayPolicy: 'no-user-gesture-required', backgroundThrottling: false },   // 3.5.7: окно в трее (играет через виджет) — плеер не «засыпает», звук и переключение треков не лагают
  });
  // ссылки наружу — в обычный браузер
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  ipcMain.removeHandler('overlay');
  // Windows: имя и значок программы везде — плашка «Сейчас играет», закреплённый значок на панели задач, диспетчер задач
  if (process.platform === 'win32') {
    const dir = path.dirname(process.execPath), ico = path.join(dir, 'fleam.ico'), AUMID = 'com.fleam.app';
    try { win.setAppDetails({ appId: AUMID, appIconPath: fs.existsSync(ico) ? ico : process.execPath, appIconIndex: 0, relaunchCommand: `"${process.execPath}"`, relaunchDisplayName: 'FLEAM' }); } catch {}
    // ярлык в «Пуске» с тем же ID — по нему Windows узнаёт, что музыку играет именно FLEAM (а не «Неизвестное приложение»)
    try {
      const sm = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'FLEAM', 'FLEAM.lnk');
      const opts = { target: process.execPath, cwd: dir, appUserModelId: AUMID, icon: fs.existsSync(ico) ? ico : process.execPath, iconIndex: 0, description: 'FLEAM' };
      fs.mkdirSync(path.dirname(sm), { recursive: true });
      shell.writeShortcutLink(sm, fs.existsSync(sm) ? 'replace' : 'create', opts);
      const desk = path.join(app.getPath('desktop'), 'FLEAM.lnk');
      if (fs.existsSync(desk)) shell.writeShortcutLink(desk, 'replace', opts);
    } catch {}
  }
  MAINWIN = win;
  // закрыть окно = свернуть в трей (музыка играет дальше), если так включено в настройках
  let toTray = true;
  ipcMain.handle('tray:setClose', (_, v) => { toTray = !!v; return true; });
  // крестик: музыка играет — прячемся в трей (музыка продолжает играть); ничего не играет — закрываемся совсем
  win.on('close', e => {
    if (quitting || !toTray || !TRAY || (!trayState.playing && !miniOk())) return;   // играет музыка или открыт мини-плеер/виджет — прячемся в трей
    e.preventDefault(); win.webContents.send('anim:out'); setTimeout(() => { if (!win.isDestroyed()) win.hide(); }, 230); sleepCheck();   // окно мягко уходит в трей
    if (!global.__trayHint) { global.__trayHint = 1; try { TRAY.displayBalloon && TRAY.displayBalloon({ title: 'FLEAM играет в трее', content: 'Музыка продолжает играть. Закрыть совсем: правой кнопкой по значку FLEAM → «Выход».', iconType: 'info' }); } catch {} }
  });
  // главное окно закрыто по-настоящему — закрываем и все скрытые окна (YouTube, Spotify, поиск), иначе FLEAM висит в процессах и играет
  win.on('closed', () => { quitting = true; killHidden(); app.quit(); });
  makeTray(win);
  ipcMain.handle('overlay', (_, symbol) => { try { win.setTitleBarOverlay({ color: '#00000000', symbolColor: /^#[0-9a-f]{6}$/i.test(symbol) ? symbol : '#ffffff', height: 48 }); } catch {} });
  const hidden = process.argv.includes('--hidden');   // запуск вместе с Windows — сразу в трей
  win.once('ready-to-show', () => { if (!hidden) win.show(); });
  win.on('show', () => { sleepWake(); win.webContents.send('anim:in'); }); win.on('hide', sleepCheck);
  if (hidden) setTimeout(sleepCheck, 2000);
  // главное окно никуда не уходит со своей страницы; внешние ссылки — в обычный браузер
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(`http://127.0.0.1:${port}/`)) { e.preventDefault(); if (/^https:\/\//.test(url)) shell.openExternal(url); } });
  if (!hidden) setTimeout(() => { if (!win.isDestroyed() && !win.isVisible()) win.show(); }, 4000);
  win.loadURL(`http://127.0.0.1:${port}/`);
  if (MCFG.open) win.webContents.once('did-finish-load', () => setTimeout(() => miniToggle(true), 1200));   // мини-плеер / виджет был открыт — открываем снова
}

// после обновления программы всегда грузим новые файлы, а не старые из кэша
// только одна копия программы (вторая просто откроет первую) — меньше памяти
if (process.platform === 'win32') app.setAppUserModelId('com.fleam.app');
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();
app.on('second-instance', () => { const w = mainWin(); if (w) { if (w.isMinimized()) w.restore(); w.show(); w.focus(); } });
app.commandLine.appendSwitch('disk-cache-size', String(64 * 1024 * 1024));
// 3.5.7: Windows понижал приоритет скрытых окон FLEAM (окно в трее, музыка через виджет) — при любой нагрузке звук заикался и пищал
app.commandLine.appendSwitch('disable-renderer-backgrounding'); app.commandLine.appendSwitch('disable-background-timer-throttling'); app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
// без аппаратной защиты видео (HDCP): из-за неё на некоторых мониторах моргает экран при старте трека
// CalculateNativeWinOcclusion: окно за другими окнами не считается «скрытым» — фон не замирает. Стоп — только когда свёрнуто или в трее.
app.commandLine.appendSwitch('disable-features', 'HardwareSecureDecryption,HardwareSecureDecryptionExperiment,HardwareSecureDecryptionFallback,CalculateNativeWinOcclusion,DirectCompositionVideoOverlays');   // 3.5.8: без видео-оверлеев DirectComposition — на новых драйверах NVIDIA они давали мерцание окна
// скрытые окна-сборщики рисуются в памяти, а не на мониторе, и редко
app.on('browser-window-created', (_, w) => { try { if (w.webContents.isOffscreen && w.webContents.isOffscreen()) w.webContents.setFrameRate(4); } catch {} });
// безопасность для всех окон: никаких встроенных <webview>, лишних разрешений и переходов на file://
app.on('web-contents-created', (_, wc) => {
  wc.on('will-attach-webview', e => e.preventDefault());
  wc.on('will-navigate', (e, url) => { if (!/^https?:\/\//.test(url)) e.preventDefault(); });
});
const ALLOWED_PERMS = new Set(['notifications', 'fullscreen', 'clipboard-sanitized-write', 'media-key-system-access', 'speaker-selection', 'protected-media-identifier']);
app.whenReady().then(async () => {
  if (!gotLock) return;
  // модуль Widevine (для Spotify) догружается в фоне — окно не ждёт
  try { const { components } = require('electron'); if (components && components.whenReady) SPP.drm = components.whenReady().then(() => true, () => false); } catch {}
  for (const ses of [session.defaultSession, session.fromPartition('persist:soundcloud'), session.fromPartition('persist:spotify')]) {
    ses.setPermissionRequestHandler((wc, perm, cb) => cb(ALLOWED_PERMS.has(perm)));
    ses.setPermissionCheckHandler((wc, perm) => ALLOWED_PERMS.has(perm));
    // программа ничего не скачивает из интернета; можно только сохранить свою библиотеку в файл
    ses.on('will-download', (e, item) => { if (!(ses === session.defaultSession && item.getURL().startsWith('blob:'))) e.preventDefault(); });
  }
  // после обновления версии — сбросить старый кэш интерфейса (один раз)
  try {
    const vf = path.join(app.getPath('userData'), 'ui-version.txt'), cur = app.getVersion() + ':' + (fs.statSync(path.join(ROOT, 'app.js')).mtimeMs | 0);
    if ((fs.existsSync(vf) && fs.readFileSync(vf, 'utf8')) !== cur) { await session.defaultSession.clearCache(); fs.writeFileSync(vf, cur); }
  } catch {}
  createWindow();
});
app.on('window-all-closed', () => app.quit());
