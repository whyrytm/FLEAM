/* FLEAM — музыка с SoundCloud и твои mp3. Без своих серверов:
   • треки SoundCloud играет официальный плеер SoundCloud (виджет);
   • SoundCloud — по ссылке, через окно SoundCloud в программе или синхронизацией своего аккаунта;
   • библиотека (лайки, плейлисты, история, статистика) хранится на компьютере
     и синхронизируется в твой GitHub — в приватный Gist «rythm-library.json». */
'use strict';
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ls = { get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} } };
/* журнал: что не играло, ошибки, где тормозило — для «Сообщить о проблеме» (без паролей и личных данных) */
const LOG = (() => { try { return (JSON.parse(localStorage.getItem('pw_log') || '[]') || []).slice(-150).map(x => ({ ...x, old: 1 })); } catch { return []; } })();
let logT = 0;
function logE(k, ...a) {
  LOG.push({ t: Date.now(), k, m: a.map(x => typeof x === 'string' ? x : (() => { try { return JSON.stringify(x); } catch { return String(x); } })()).join(' ').slice(0, 300) });
  if (LOG.length > 400) LOG.splice(0, LOG.length - 400);
  if (!logT) logT = setTimeout(() => { logT = 0; try { localStorage.setItem('pw_log', JSON.stringify(LOG.slice(-250))); } catch {} }, 2000);
}
addEventListener('error', e => logE('error', (e.message || 'ошибка') + ' @' + String(e.filename || '').split('/').pop() + ':' + (e.lineno || 0)));
addEventListener('unhandledrejection', e => logE('error', 'promise: ' + String((e.reason && (e.reason.stack || e.reason.message)) || e.reason).split('\n').slice(0, 2).join(' | ')));
try { let lastLag = 0; new PerformanceObserver(l => { for (const en of l.getEntries()) if (en.duration > 250 && performance.now() - lastLag > 5000) { lastLag = performance.now(); logE('lag', Math.round(en.duration) + ' мс', typeof S !== 'undefined' ? 'стр: ' + S.page : ''); } }).observe({ entryTypes: ['longtask'] }); } catch {}
const fmtT = s => { s = Math.max(0, Math.floor(s || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const plural = (n, a, b, c) => n % 10 === 1 && n % 100 !== 11 ? a : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? b : c;
const trk = n => n + ' ' + plural(n, 'трек', 'трека', 'треков');
const keyOf = t => t.src + ':' + t.id;
const uid = () => Math.random().toString(36).slice(2, 10);
// если открыто не в программе (например, в браузере для проверки) — заглушки
const PW = window.pw || {
  config: async () => { try { return await (await fetch('../config.json')).json(); } catch { return {}; } },
  open: url => window.open(url, '_blank'), ghStart: async () => ({ error: 'Вход через GitHub работает только в программе' }),
  ghPoll: async () => ({}), ghLogout: async () => true, ghHas: async () => false, gh: async () => ({ status: 401 }),
  scOembed: async url => { const r = await fetch('https://soundcloud.com/oembed?format=json&url=' + encodeURIComponent(url)); return r.ok ? r.json() : { error: r.status }; },
};

/* ======================= СОСТОЯНИЕ ======================= */
const LOCAL = [];   // встроенных треков больше нет — только SoundCloud, перенос из Spotify и твои файлы
const S = {
  lib: Object.assign({ likes: [], playlists: [], history: [], plays: {}, updated: 0 }, ls.get('pw_lib', {})),
  set: Object.assign({ liveBg: true, bgQuality: 1, bgFps: 30, vol: .6, githubClientId: '', discordAppId: '', discord: false, theme: 'rythm', ga: 1, blur: 20, anim: true, lang: 'ru', zoom: 1, autoRadio: true, bigVideo: false, eq: [0, 0, 0, 0, 0], eqPreset: 'flat', notify: false, toasts: true, history: true }, ls.get('pw_set', {})),
  cfg: {}, queue: ls.get('pw_queue', []), qi: ls.get('pw_qi', -1), shuffle: false, repeat: 'off',
  cur: null, engine: null, playing: false, pos: 0, dur: 0, gh: ls.get('pw_gh', null), page: 'home', plId: null,
};
const ghClient = () => S.set.githubClientId || S.cfg.githubClientId || '';
// защита от битых данных: всё, что не того вида, — приводим в порядок, а не падаем
function sanitize() {
  const L = S.lib, arr = a => Array.isArray(a) ? a : [], okT = t => t && typeof t === 'object' && typeof t.id === 'string' && /^(sc|file|yt|sp|radio)$/.test(t.src) && (t.src !== 'yt' || /[?&]v=[A-Za-z0-9_-]{11}|^(yt:)?[A-Za-z0-9_-]{11}$/.test(t.id));
  L.likes = arr(L.likes).filter(okT); L.history = arr(L.history).filter(okT);
  L.playlists = arr(L.playlists).filter(p => p && typeof p === 'object' && !(p.src === 'yt' && !arr(p.tracks).some(okT))).map(p => ({ ...p, id: String(p.id || uid()), name: String(p.name || 'Плейлист'), tracks: arr(p.tracks).filter(okT), img: typeof p.img === 'string' && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(p.img) && p.img.length < 400000 ? p.img : '' }));
  if (!L.plays || typeof L.plays !== 'object' || Array.isArray(L.plays)) L.plays = {};
  L.dislikes = arr(L.dislikes).filter(okT); L.removed = arr(L.removed).filter(x => x && okT(x.t || {})).slice(0, 300);
  if (!Array.isArray(S.queue)) S.queue = []; S.queue = S.queue.filter(okT);
  S.qi = Number.isInteger(S.qi) ? Math.min(S.qi, S.queue.length - 1) : -1;
  if (!S.set || typeof S.set !== 'object') S.set = {};
  if (!Array.isArray(S.set.eq) || S.set.eq.length !== 5) S.set.eq = [0, 0, 0, 0, 0];
  if (!(S.set.vol >= 0 && S.set.vol <= 1)) S.set.vol = .6;
  if (S.set.dockPos && typeof S.set.dockPos !== 'object') S.set.dockPos = null;
}
sanitize();
delete S.set.spDirect; delete S.set.scDirect;
// «У меня Spotify Premium»: треки Spotify играют прямо из твоего аккаунта в скрытом плеере (без рекламы); иначе — тот же трек с YouTube
const spPrem = () => !!(S.set.spPremium && PW.spPlay);   // эти переключатели убраны: свой плеер SoundCloud всегда, Spotify — только перенос
function purgeYt() {   // YouTube больше нет — убираем его треки из библиотеки (копия хранится в pw_lib_yt_backup)
  if (S.queue.some(t => t.src === 'yt')) { S.queue = S.queue.filter(t => t.src !== 'yt'); S.qi = Math.min(S.qi, S.queue.length - 1); ls.set('pw_queue', S.queue); ls.set('pw_qi', S.qi); }
  const L = S.lib, hasYt = L.likes.some(t => t.src === 'yt') || L.history.some(t => t.src === 'yt') || L.playlists.some(p => p.src === 'yt' || p.tracks.some(t => t.src === 'yt'));
  if (!hasYt) return;
  if (!ls.get('pw_lib_yt_backup', null)) ls.set('pw_lib_yt_backup', L);
  const ok = t => t.src !== 'yt';
  L.likes = L.likes.filter(ok); L.history = L.history.filter(ok);
  L.playlists = L.playlists.filter(p => p.src !== 'yt').map(p => ({ ...p, tracks: p.tracks.filter(ok) }));
  for (const k in L.plays) if (k.startsWith('yt:')) delete L.plays[k];
  S.queue = S.queue.filter(ok); if (S.qi >= S.queue.length) S.qi = S.queue.length - 1;
  ls.set('pw_lib', L);
}
// purgeYt() больше не вызываем: YouTube снова есть (свой плеер без рекламы)
// старые встроенные треки FLEAM Radio (папка music) убраны из программы — чистим их из медиатеки и очереди
(() => { const old = t => t && t.src === 'file' && /^music\//.test(t.id);
  const L = S.lib; if (![L.likes, L.history, S.queue, ...L.playlists.map(p => p.tracks)].some(l => l.some(old))) return;
  L.likes = L.likes.filter(t => !old(t)); L.history = L.history.filter(t => !old(t)); for (const p of L.playlists) p.tracks = p.tracks.filter(t => !old(t));
  for (const k in L.plays) if (k.startsWith('file:music/')) delete L.plays[k];
  if (S.queue.some(old)) { S.queue = S.queue.filter(t => !old(t)); S.qi = Math.min(S.qi, S.queue.length - 1); ls.set('pw_queue', S.queue); ls.set('pw_qi', S.qi); }
  ls.set('pw_lib', L); })();
const isLiked = t => S.lib.likes.some(x => keyOf(x) === keyOf(t));
// дизлайки: трек больше не играет сам, не попадает в миксы; артист с 2+ дизлайками реже в рекомендациях
const disKey = t => t ? (t.spId ? 'sp:' + t.spId : keyOf(t)) : '';
const isDisliked = t => !!t && S.lib.dislikes.some(x => disKey(x) === disKey(t) || keyOf(x) === keyOf(t));
function badArtists() { const c = {}; for (const t of S.lib.dislikes) { const a = String(t.artist || '').toLowerCase(); if (a) c[a] = (c[a] || 0) + 1; } return new Set(Object.keys(c).filter(a => c[a] >= 2)); }
const notDisliked = list => { const ba = badArtists(); return list.filter(t => t && !isDisliked(t) && !ba.has(String(t.artist || '').toLowerCase())); };
function toggleDislike(t) {
  if (!t) return;
  if (isDisliked(t)) { S.lib.dislikes = S.lib.dislikes.filter(x => keyOf(x) !== keyOf(t) && disKey(x) !== disKey(t)); toast('↩ Дизлайк убран', true); }
  else {
    S.lib.dislikes.unshift({ ...slim(t), at: Date.now() });
    if (isLiked(t)) S.lib.likes = S.lib.likes.filter(x => keyOf(x) !== keyOf(t));
    toast('👎 Не будет попадаться в миксах и подборках', true);
  }
  saveLib(); saveQueue(); renderQueue(); markDis();
  if (/^(likes|playlist|home|settings)$/.test(S.page)) renderPage();
}
function markDis() {
  const d = S.cur && isDisliked(S.cur); if ($('bDis')) $('bDis').classList.toggle('on', !!d);
}
let saveT = null;
// медиатека пишется на диск не на каждый клик, а раз в короткую паузу: большой JSON не тормозит интерфейс
let libW = 0;
function libFlush() { if (!libW) return; clearTimeout(libW); libW = 0; ls.set('pw_lib', S.lib); }
addEventListener('pagehide', libFlush); addEventListener('beforeunload', libFlush); document.addEventListener('visibilitychange', () => { if (document.hidden) libFlush(); });
function saveLib(sync = true) {
  S.lib.updated = Date.now();
  clearTimeout(libW); libW = setTimeout(() => { libW = -1; libFlush(); }, 400);
  if (sync && S.gh) { clearTimeout(saveT); saveT = setTimeout(ghSave, 4000); }
  if (typeof spConvSoon === 'function') spConvSoon();
}
const saveSet = () => ls.set('pw_set', S.set);
const saveQueue = () => { ls.set('pw_queue', S.queue.slice(0, 300)); ls.set('pw_qi', S.qi); };

/* ======================= ПОДСКАЗКИ, МЕНЮ, ОКНА ======================= */
let toastT;
function toast(t, force) { if (S.set.toasts === false && !force) return; const el = $('toast'); el.textContent = t; el.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove('on'), 2400); }
let modalT = 0;
function modal(html) { clearTimeout(modalT); $('modal').classList.remove('out'); $('modalC').innerHTML = html; $('modal').classList.add('on'); }
// закрытие тоже плавное: окно уезжает вниз и гаснет
function closeModal() { const m = $('modal'); if (!m.classList.contains('on')) return; m.classList.add('out'); clearTimeout(modalT); modalT = setTimeout(() => { m.classList.remove('on', 'out'); $('modalC').classList.remove('sc-modal'); }, 200); }
$('modal').addEventListener('click', e => { if (e.target.id === 'modal') closeModal(); });
// 3.6.8: повторное нажатие на ту же кнопку (аватар, «⋯» и т.д.) закрывает меню, а не открывает заново
const MNU = { owner: null, down: null, closedBy: null, closedAt: 0 };
function menu(x, y, items) {
  const m = $('menu');
  if (MNU.closedBy && MNU.closedBy === MNU.down && Date.now() - MNU.closedAt < 600) { MNU.closedBy = null; return; }
  MNU.owner = MNU.down;
  m.innerHTML = items.map((it, k) => it === '-' ? '<hr>' : `<button data-k="${k}"${it.ic ? ' class="mi-b"' : ''}>${it.ic ? `<img class="mi" src="img/ic/g-${it.ic}.svg" alt="">` : ''}<span>${it.label}</span></button>`).join('');
  clearTimeout(menuT); m.classList.remove('out'); m.classList.add('on');
  const r = m.getBoundingClientRect();
  m.style.left = Math.max(10, Math.min(x, innerWidth - r.width - 10)) + 'px'; m.style.top = Math.max(10, Math.min(y, innerHeight - r.height - 10)) + 'px';
  m.onclick = e => { const b = e.target.closest('[data-k]'); if (!b) return; menuClose(); items[+b.dataset.k].fn(); };
}
let menuT = 0;
function menuClose() { const m = $('menu'); if (!m.classList.contains('on') || m.classList.contains('out')) return; m.classList.add('out'); clearTimeout(menuT); menuT = setTimeout(() => m.classList.remove('on', 'out'), 160); }
document.addEventListener('mousedown', e => {
  const b = e.target.closest('button, .tb-ic, [data-menu], .ava, #tbAva'); MNU.down = b;
  if (e.target.closest('#menu')) return;
  if ($('menu').classList.contains('on') && !$('menu').classList.contains('out')) { MNU.closedBy = b && b === MNU.owner ? b : null; MNU.closedAt = Date.now(); menuClose(); }
}, true);

/* ======================= ДВИЖКИ: файл / SoundCloud / Spotify ======================= */
// Spotify включил трек, но звук не пошёл (защита Widevine) — объясняем и предлагаем варианты
function spNoSound(t) {
  modal(`<h3><img class="mh" src="img/ic/b-spotify.svg" alt="">Spotify не отдал звук</h3>
    <p>Spotify шифрует звук (защита Widevine) и пускает его только в «подписанные» программы. Пока FLEAM не подписан — трек открывается, но звука нет.</p>
    <p><b>Как включить:</b> в папке FLEAM запусти <b>«Включить звук Spotify.bat»</b> (один раз, нужен бесплатный аккаунт castLabs — скрипт всё сделает и подскажет). После этого треки Spotify будут играть прямо в FLEAM.</p>
    <div class="btns"><button class="btn sm" id="spnApp">▶ Включить в приложении Spotify</button><button class="btn ghost sm" id="spnShow">Показать плеер Spotify</button><button class="btn ghost sm" id="spnDir">Открыть папку FLEAM</button><button class="btn ghost sm" id="spnX">Закрыть</button></div>`);
  $('spnApp').onclick = () => { closeModal(); spLaunch(t); };
  $('spnShow').onclick = () => { closeModal(); PW.spShow && PW.spShow(); };
  $('spnDir').onclick = () => { PW.appDir ? PW.appDir() : toast('Папка: %LOCALAPPDATA%\\Programs\\FLEAM', true); };
  $('spnX').onclick = closeModal;
}
function spLaunch(t) {
  const uri = spUri(t.id);
  if (PW.spotify) PW.spotify(uri, t.id); else PW.open(t.id);
  toast('▶ Открываю в Spotify: ' + t.title, true);
}
const spUri = url => { const m = String(url).match(/open\.spotify\.com\/(?:intl-[a-z-]+\/)?(track|album|playlist|artist|episode|show)\/([A-Za-z0-9]+)/); return m ? `spotify:${m[1]}:${m[2]}` : url; };
// Spotify → SoundCloud: ищем тот же трек (название + артист), отсеиваем ремиксы/slowed, если их не просили
const SPMAP = (() => { try { return JSON.parse(localStorage.getItem('pw_spmap') || '{}') || {}; } catch { return {}; } })();
const normT = x => String(x || '').toLowerCase().replace(/\((feat|ft|with|prod)[^)]*\)|\[(feat|ft|prod)[^\]]*\]|\b(feat|ft)\.? .*$/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const EXTRA = /\b(slowed|reverb|sped|speed ?up|nightcore|remix|cover|8d|instrumental|karaoke|bass ?boost(ed)?|phonk remix|live|edit|mashup|tiktok)\b/;
// похожесть строк 0…1 (расстояние Левенштейна, как в SyncDisBoi)
function simStr(a, b) {
  a = normT(a); b = normT(b); if (!a || !b) return 0; if (a === b) return 1;
  if (a.length > 80) a = a.slice(0, 80); if (b.length > 80) b = b.slice(0, 80);
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) { const cur = [i]; for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = cur; }
  return 1 - prev[b.length] / Math.max(a.length, b.length);
}
function spScore(t, c) {
  const want = normT(t.title).split(' ').filter(Boolean), arts = normT(t.artist === 'Spotify' ? '' : t.artist).split(' ').filter(w => w.length > 1);
  const hay = ' ' + normT(c.title + ' ' + (c.artist || '')) + ' ';
  if (!want.length) return 0;
  const tHit = want.filter(w => hay.includes(' ' + w + ' ')).length / want.length;
  const aHit = arts.length ? arts.filter(w => hay.includes(' ' + w + ' ')).length / arts.length : .5;
  // на SoundCloud название часто «Артист - Трек»: сравниваем и целиком, и без артиста
  const bare = String(c.title || '').replace(/^[^-–—]{1,60}\s[-–—]\s/, '');
  const sim = Math.max(simStr(t.title, c.title), simStr(t.title, bare));
  const mine = normT(t.title), theirs = normT(c.title);
  const extra = (m => m && !EXTRA.test(mine) ? .35 : 0)(EXTRA.exec(theirs));
  // длительность: совпала (±4 с) — почти точно он; сильно другая — скорее всего другая версия
  const dd = t.dur && c.dur ? Math.abs(t.dur - c.dur) : -1;
  const durB = dd < 0 ? 0 : dd <= 4 ? .15 : dd <= 12 ? .05 : dd > 30 ? -.3 : -.1;
  return tHit * .45 + sim * .25 + aHit * .3 - extra + durB;
}
// варианты трека Spotify на SoundCloud, лучшие сверху (для подбора и для «Выбрать другую версию»)
const SPALT = {};
/* 3.6.9: YouTube не дал трек (блок «подозрительный трафик», трек недоступен, завис) — ищем тот же трек на SoundCloud и играем оттуда */
const YTB = { until: 0, told: false }, SCALT = {};
const ytCleanT = x => String(x || '').replace(/\s*[\(\[](official|music video|lyric|audio|video|клип|премьера)[^\)\]]*[\)\]]/ig, '').replace(/\s*-\s*topic$/i, '').trim();
async function scAltFor(own) {
  const k = keyOf(own); if (SCALT[k] !== undefined) return SCALT[k];
  if (!PW.scSearch) return null;
  const title = ytCleanT(own.title), art = own.artist && !/youtube|spotify/i.test(own.artist) ? ytCleanT(own.artist).split(/,|&| и | x /i)[0].trim() : '';
  const seen = new Map();
  for (const q of [art ? art + ' ' + title : title, title]) {
    let r; try { r = await PW.scSearch(q.slice(0, 120)); } catch { r = null; }
    if (!r || r.error) { if (!seen.size) return null; break; }
    for (const c of (r.items || []).slice(0, 20)) if (!seen.has(c.url)) seen.set(c.url, { c, v: spScore({ ...own, title }, c) });
    if ([...seen.values()].some(x => x.v >= .9)) break;
  }
  const core = x => normT(String(x || '').replace(/^[^-–—]{1,60}\s[-–—]\s/, '').replace(/\s*[\(\[].*?[\)\]]/g, ''));
  const dur = own.dur || 0, list = [...seen.values()].filter(x => x.v >= .68 && simStr(core(title), core(x.c.title)) >= .66 && !(dur && x.c.dur && Math.abs(dur - x.c.dur) > 25)).sort((a, b) => b.v - a.v).slice(0, 4);
  let best = null; for (const x of list) if (await scPlayable(x.c.url)) { best = x.c; break; }
  SCALT[k] = best ? { src: 'sc', id: best.url, title: best.title, artist: best.artist, cover: best.cover, ...(best.dur ? { dur: best.dur } : {}) } : null;
  return SCALT[k];
}
async function ytFallback(t, own, err) {
  if (S.cur !== own) return false;
  $('bArtist').textContent = 'ищу на SoundCloud…';
  const c = await scAltFor(own); if (S.cur !== own) return false;
  $('bArtist').textContent = own.artist || t.artist || '';
  if (!c) { logE('ytalt', (err || '') + ' нет на SoundCloud', own.artist + ' — ' + own.title); return false; }
  if (err === 'bot' && !YTB.told) { YTB.told = true; toast('YouTube временно не пускает с твоего интернета (защита от ботов). Пока играю такие треки с SoundCloud', true); }
  logE('ytalt', (err || '') + ' → SoundCloud', own.artist + ' — ' + own.title);
  S.engine = 'sc'; $('dock').className = 'dock sc'; renderNow();
  E.sc.load({ ...c }, true); return true;
}
async function spCandidates(t) {
  if (SPALT[t.id]) return SPALT[t.id];
  const ytOk = !!PW.ytSearch && !(YTB.until > Date.now());   // YouTube Music ищет и без входа; не пускает играть — подбираем на SoundCloud
  if (!PW.scSearch && !ytOk) return null;
  const title = String(t.title || '').replace(/\s*-\s*(remaster(ed)?|\d{4} remaster).*$/i, '');
  const art = t.artist && t.artist !== 'Spotify' ? t.artist.split(',')[0] : '';
  const seen = new Map(); let answered = false;
  // 1) YouTube Music: там почти все треки, и это те же самые релизы, что в Spotify
  if (ytOk) { let r; try { r = await PW.ytSearch((art ? art + ' ' + title : title).slice(0, 120)); } catch { r = null; }
    if (r && r.items) answered = true;
    for (const x of ((r && r.items) || []).slice(0, 10)) { const c = ytT(x); if (!seen.has(c.id)) seen.set(c.id, { c: { ...c, url: c.id }, v: spScore({ ...t, title }, c) + .05, yt: 1 }); } }
  // 2) SoundCloud — только если YouTube недоступен совсем (там слишком часто подсовываются чужие треки и перезаливы)
  if (!ytOk) for (const q of [art ? art + ' ' + title : title, title]) {
    if (!PW.scSearch) break;
    let r; try { r = await PW.scSearch(q.slice(0, 120)); } catch { r = null; }
    if (r && !r.error) answered = true;
    for (const c of ((r && r.items) || []).slice(0, 20)) if (!seen.has(c.url)) seen.set(c.url, { c, v: spScore({ ...t, title }, c) });
    if ([...seen.values()].some(x => x.v >= .9)) break;
  }
  if (!answered) return null;
  const list = [...seen.values()].sort((a, b) => b.v - a.v).slice(0, 8).map(x => ({ src: x.yt ? 'yt' : 'sc', id: x.c.url, title: x.c.title, artist: x.c.artist, cover: x.c.cover, ...(x.c.dur ? { dur: x.c.dur } : {}), score: +x.v.toFixed(2) }));
  SPALT[t.id] = list; return list;
}
async function scPlayable(id) {
  if (!PW.scStream) return true;
  let r; try { r = await PW.scStream(id); } catch { return true; }
  return !(r && r.error && /^(snip|blocked|none|notrack)$/.test(r.error));
}
async function spMatch(t) {
  if (SPMAP[t.id]) return SPMAP[t.id];
  if (SPMAP[t.id] === '' || (!PW.scSearch && !PW.ytSearch)) return null;
  const list = await spCandidates(t);
  if (!list) return null;                                   // нет ответа (сеть) — не помечаем как «нет»
  // берём лучший вариант, который реально играет целиком (не Go+ на 30 секунд и не заблокирован)
  let best = null;
  // строго: название почти то же (без «Артист - » и приписок в скобках), длительность — плюс-минус 20 секунд
  const core = x => normT(String(x || '').replace(/^[^-–—]{1,60}\s[-–—]\s/, '').replace(/\s*[\(\[].*?[\)\]]/g, ''));
  const strict = c => simStr(core(t.title), core(c.title)) >= .72 && !(t.dur && c.dur && Math.abs(t.dur - c.dur) > 20);
  for (const c of list.filter(c => c.score >= .66 && strict(c)).slice(0, 4)) { if (c.src === 'yt' || await scPlayable(c.id)) { best = c; break; } }
  if (!best) { logE('spmiss', t.artist + ' — ' + t.title); SPMAP[t.id] = ''; try { localStorage.setItem('pw_spmap', JSON.stringify(SPMAP)); } catch {} return null; }
  const { score, ...m } = best;
  SPMAP[t.id] = m; try { const k = Object.keys(SPMAP); if (k.length > 4000) delete SPMAP[k[0]]; localStorage.setItem('pw_spmap', JSON.stringify(SPMAP)); } catch {}
  return m;
}
const audio = $('audio');
// кусочки звука, скачанные заранее (начало следующего трека) — он стартует мгновенно
const SEGC = new Map(); let SEGC_B = 0;
function segPut(url, r) { if (!r || !r.data) return; const sz = r.data.byteLength || 0; if (sz > 12e6) return;
  SEGC.set(url, { r, t: Date.now(), sz }); SEGC_B += sz;
  while (SEGC_B > 24e6 && SEGC.size) { const [k, v] = SEGC.entries().next().value; SEGC.delete(k); SEGC_B -= v.sz; } }
async function segGet(url) { const h = SEGC.get(url); if (h) { SEGC.delete(url); SEGC_B -= h.sz; if (Date.now() - h.t < 4 * 60e3) return h.r; } return PW.scSeg(url); }
async function segPrefetch(id) {
  try { const info = await PW.scStream(id); if (!info || info.error) return;
    const urls = info.kind === 'file' ? [info.url] : [info.init, ...(info.segs || []).slice(0, 2).map(x => x.url)].filter(Boolean);
    for (const u of urls) { if (SEGC.has(u)) continue; const r = await PW.scSeg(u); segPut(u, r); } } catch {}
}
const E = {
  // Spotify: полный трек играет в твоём приложении Spotify (там, где ты вошёл); FLEAM его открывает
  // Spotify: твой аккаунт (вход в окне Spotify), звук — в плеере FLEAM через скрытый веб-плеер Spotify
  sp: {
    want: null, seen: false, gone: 0, via: null, busy: false, hinted: false,
    id(t) { return t.src === 'sp' ? t.id : (t.spId || t.id); },
    // тот же трек без Spotify: уже найденная копия на YouTube (или SoundCloud), иначе ищем по названию
    async alt(t, play) {
      if (t.src === 'yt' || t.src === 'sc') { if (S.cur !== t) return; S.engine = t.src; $('dock').className = 'dock' + (t.src === 'sc' ? ' sc' : ''); return E[t.src].load(t, play); }
      $('bArtist').textContent = SPMAP[t.id] ? (t.artist || '') : 'ищу трек…';
      this.busy = true; let m; try { m = await spMatch(t); } finally { if (this.want === t) this.busy = false; }
      if (this.want !== t || S.cur !== t) return;
      $('bArtist').textContent = t.artist || '';
      if (!m) { if (play) quietSkip(t); return; }
      if (!t.cover && m.cover) { t.cover = m.cover; $('bCover').src = m.cover; saveQueue(); }
      const eng = m.src === 'sc' ? 'sc' : 'yt'; S.engine = eng; $('dock').className = 'dock' + (eng === 'sc' ? ' sc' : ''); renderNow();
      return eng === 'yt' ? E.yt.load({ ...m, src: 'yt' }, play, t) : E.sc.load({ ...m, src: 'sc' }, play);
    },
    async load(t, play) {
      this.want = t; this.seen = false; this.gone = 0; this.via = null; this.busy = false;
      if (!spPrem()) return this.alt(t, play);
      if (!play) return;
      $('bArtist').textContent = 'Spotify · загружаю…';
      this.busy = true; let r; try { r = await PW.spPlay(this.id(t)); } catch { r = null; } finally { if (this.want === t) this.busy = false; }
      if (S.cur !== t || this.want !== t || (r && r.error === 'stale')) return;
      $('bArtist').textContent = t.artist || '';
      if (r && r.ok) { this.track = (r.state && r.state.track) || ''; this.t0 = performance.now(); SKIP.n = 0; WD.mark(); setPlaying(true); if (r.state) this.apply(r.state); PW.spCmd('vol', S.set.vol); return; }
      // Spotify не включил — этот же трек играет с YouTube, музыка не прерывается (подсказка — один раз)
      try { PW.spCmd && PW.spCmd('pause'); } catch {} logE('spotify', (r && r.error) || 'нет ответа', this.id(t));
      if (!this.hinted) { this.hinted = true;
        if (r && r.error === 'login') toast('Spotify: войди в аккаунт (Аккаунты → Spotify). Пока играю с YouTube', true);
        else toast('Spotify не отдал звук — играю этот трек с YouTube', true); }
      return this.alt(t, play);
    },
    apply(st) {
      const t = S.cur; if (!t || S.engine !== 'sp' || !st) return;
      if (st.dur) { S.dur = st.dur; S.pos = st.pos; }
      if (st.track && this.id(t).includes(st.track) && st.title && (t.title === 'Spotify' || !t.cover)) { t.title = st.title; t.artist = st.artist || t.artist; t.cover = st.cover || t.cover; $('bTitle').textContent = t.title; $('bArtist').textContent = t.artist; if (t.cover) $('bCover').src = t.cover; saveQueue(); }
    },
    async tick() {
      if (!PW.spState || !this.want || S.engine !== 'sp' || this.ticking) return;
      this.ticking = true; let st; try { st = await PW.spState(); } finally { this.ticking = false; }
      if (!st || S.cur !== this.want || S.engine !== 'sp') return;
      this.apply(st);
      if (st.ad) return;
      // свой трек: тот же id, или тот id, что Spotify реально включил (в Норвегии Spotify иногда подменяет id того же трека)
      const mine = st.track && (this.id(this.want).includes(st.track) || st.track === this.track);
      if (mine) { this.seen = true; this.gone = 0; if (st.playing !== S.playing) setPlaying(st.playing); }
      // трек закончился: Spotify перешёл на чужой трек (своё автовоспроизведение) — сразу пауза и дальше по очереди FLEAM
      else if (this.seen && S.playing && st.track && ++this.gone >= 1) { this.seen = false; PW.spCmd('pause'); onEnded(); return; }
      // доигрывает — переключаем сами за секунду до конца, чтобы Spotify не успел включить своё
      if (mine && S.playing && st.dur > 5 && st.pos >= st.dur - 1.2) { this.seen = false; PW.spCmd('pause'); onEnded(); return; }
      if (mine && S.playing && st.dur && st.pos >= st.dur - 1 && !st.playing) { this.seen = false; onEnded(); }
    },
    play() { if (this.slept && S.cur) { this.slept = false; return this.load(S.cur, true); } if (PW.spCmd) { PW.spCmd('play'); setPlaying(true); } },
    pause() { if (PW.spCmd) PW.spCmd('pause'); setPlaying(false); },
    stop() { if (PW.spCmd) PW.spCmd('pause'); this.want = null; this.via = null; this.busy = false; },
    seek(s) { if (PW.spCmd) PW.spCmd('seek', s); },
    vol(v) { if (PW.spCmd) PW.spCmd('vol', v); },
  },
  // YouTube / YouTube Music: играет скрытое окно YouTube (без рекламы), FLEAM им управляет
  yt: {
    want: null, seen: false, loaded: '',
    vid(t) { const m = /[?&]v=([A-Za-z0-9_-]{11})/.exec((t && t.id) || '') || /^(?:yt:)?([A-Za-z0-9_-]{11})$/.exec((t && t.id) || ''); return m ? m[1] : ''; },
    async load(t, play, owner) {
      const own = owner || t;   // какой трек очереди это играет (трек Spotify, найденный на YouTube, — сам трек Spotify)
      this.want = t; this.owner = own; this.seen = false; this.loaded = ''; this.busy = ''; S.pos = 0; S.dur = t.dur || own.dur || 0;
      if (!PW.ytPlay) { toast('YouTube играет только в программе на компьютере', true); return; }
      if (!play) return;
      $('bArtist').textContent = 'загружаю…';
      // 3.6.9: YouTube сейчас не пускает с этого интернета — сразу берём этот трек с SoundCloud, не дёргая YouTube лишний раз
      if (YTB.until > Date.now()) { this.busy = 'alt'; let ok = false; try { ok = await ytFallback(t, own, 'bot'); } finally { if (this.busy === 'alt') this.busy = ''; } if (ok || S.cur !== own || this.want !== t) return; }
      const id = this.busy = this.vid(t); let r; try { r = await PW.ytPlay(id, S.set.vol); } finally { if (this.busy === id) this.busy = ''; }
      if (S.cur !== own || this.want !== t || (r && r.error === 'stale')) return;   // уже нажали другой трек — этот запрос просто забываем
      $('bArtist').textContent = own.artist || t.artist || '';
      if (r && r.ok) { this.loaded = id; SKIP.n = 0; WD.mark(); setPlaying(true); PW.ytCmd('vol', S.set.vol); if (S.speed && S.speed !== 'norm') PW.ytCmd('rate', { slow: .82, fast: 1.22 }[S.speed] || 1); this.apply(r.state); return; }
      logE('yt', (r && r.error) || 'нет ответа', E.yt.vid(t));
      if (r && r.error === 'bot') YTB.until = Date.now() + 25 * 60e3;
      this.busy = 'alt'; let ok = false; try { ok = await ytFallback(t, own, r && r.error); } finally { if (this.busy === 'alt') this.busy = ''; }
      if (ok || S.cur !== own || this.want !== t) return;
      setPlaying(false); quietSkip(own);   // не пошёл (нет видео, 18+, завис) — сразу следующий, без уведомлений
    },
    apply(st) { if (!st) return; if (st.dur) S.dur = st.dur; S.pos = st.pos || 0;
      const t = this.owner; if (t && t === S.cur && t.title === 'YouTube' && st.title) { t.title = st.title; t.artist = st.artist || t.artist; $('bTitle').textContent = t.title; $('bArtist').textContent = t.artist; document.title = t.title + ' — FLEAM'; saveQueue(); renderNow(); } },
    async tick() {
      if (!PW.ytState || !this.want || !this.loaded || this.ticking) return;   // прошлый опрос ещё не вернулся — не копим запросы
      this.ticking = true; let st; try { st = await PW.ytState(); } finally { this.ticking = false; }
      this.ad = !!(st && st.ad);
      if (st && st.ad && S.cur === this.owner) { WD.mark(); return; }
      if (!st || S.cur !== this.owner || st.ad) return;
      if (st.id === this.loaded) { this.seen = true; this.apply(st); if (!st.ended && st.playing !== S.playing) setPlaying(st.playing); if (st.ended) { this.seen = false; onEnded(); } }
      else if (this.seen && st.id) { this.seen = false; PW.ytCmd('pause'); onEnded(); }
      else if (st.playing) PW.ytCmd('pause');   // играет не наш трек — глушим   // YouTube сам переключил на своё — играем дальше по очереди FLEAM
    },
    play() { if (this.busy) return; if (!this.loaded && this.want && S.cur === this.owner) return this.load(this.want, true, this.owner); if (!this.loaded && S.cur && S.cur.src === 'yt') return this.load(S.cur, true); if (PW.ytCmd) PW.ytCmd('play'); setPlaying(true); },
    pause() { if (PW.ytCmd) PW.ytCmd('pause'); setPlaying(false); },
    stop() { if (PW.ytCmd) PW.ytCmd('stop'); this.want = null; this.loaded = ''; },
    seek(s) { if (PW.ytCmd) PW.ytCmd('seek', s); S.pos = s; },
    vol(v) { if (PW.ytCmd) PW.ytCmd('vol', v); },
  },
  file: {
    load(t, play) { audio.src = t.id; audio.volume = S.set.vol; if (play) audio.play().catch(() => {}); },
    play() { audio.play().catch(() => {}); }, pause() { audio.pause(); }, stop() { audio.pause(); audio.removeAttribute('src'); audio.load(); },
    seek(s) { audio.currentTime = s; }, vol(v) { audio.volume = v; },
    tick() { S.pos = audio.currentTime || 0; S.dur = audio.duration || 0; },
  },
  // интернет-радио: прямой эфир, без длительности
  radio: {
    load(t, play) { audio.src = t.id; audio.volume = S.set.vol; if (play) audio.play().catch(() => {}); },
    play() { if (!audio.src && S.cur) audio.src = S.cur.id; audio.play().catch(() => {}); }, pause() { audio.pause(); }, stop() { audio.pause(); audio.removeAttribute('src'); audio.load(); },
    seek() {}, vol(v) { audio.volume = v; },
    tick() { S.pos = audio.currentTime || 0; S.dur = 0; },
  },
  sc: {
    w: null, ready: null, pos: 0, dur: 0, at: 0, tok: 0, want: null, live: false, n: 0,
    api() {
      if (this.ready) return this.ready;
      return (this.ready = new Promise(res => {
        const s = document.createElement('script'); s.src = 'https://w.soundcloud.com/player/api.js';
        s.onload = () => res(); s.onerror = () => { this.ready = null; res(); }; document.head.appendChild(s);
      }));
    },
    // этот движок сейчас звучит? (SoundCloud напрямую или трек Spotify, найденный на SoundCloud)
    on() { return S.engine === 'sc' || (S.engine === 'sp' && E.sp.via); },
    // каждый трек — свой свежий плеер SoundCloud: клик по любому треку включает именно его, время не путается
    mode: 'widget', resumeAt: 0,
    async load(t, play) {
      const tok = ++this.tok; this.want = t; this.pos = 0; this.dur = 0; this.at = performance.now(); this.live = false; this.resumeAt = 0;
      S.pos = 0; S.dur = 0;
      // сначала свой плеер (быстрее, легче, работает эквалайзер); не вышло — встроенный плеер SoundCloud
      if (S.set.scDirect !== false && PW.scStream && window.MediaSource) {
        this.mode = 'direct'; this.unmount();
        const r = await SCD.load(t, play);
        if (tok !== this.tok || r === 'stale') return;
        if (r === true) return;
        SCD.reset();
        if (r === 'gone' || r === 'blocked') { if (play) { const c = S.cur || t; deadRemove(c, r); setTimeout(() => { if (tok === this.tok) onEnded(); }, 300); } return; }
        if (r === 'snip') { if (play) { scDropTrack(S.cur || t); setTimeout(() => { if (tok === this.tok) onEnded(); }, 300); } return; }
      }
      return this.loadWidget(t, play, tok);
    },
    // на запасной плеер с того же места (если свой не смог)
    toWidget(pos) { const t = this.want; if (!t) return; SCD.reset(); this.resumeAt = pos || 0; this.loadWidget(t, true, ++this.tok); },
    unmount() { if (this.w) { try { this.w.pause(); } catch {} } $('scBox').innerHTML = ''; this.w = null; },
    async loadWidget(t, play, tok) {
      this.mode = 'widget';
      await this.api();
      if (tok !== this.tok) return;
      if (!window.SC) { toast('SoundCloud не отвечает — проверь интернет', true); return setPlaying(false); }
      this.mount(t, tok, play);
      this.guard(t, tok, play);
    },
    mount(t, tok, play) {
      if (this.w) { try { this.w.unbind && Object.values(SC.Widget.Events).forEach(ev => this.w.unbind(ev)); } catch {} }
      const src = `https://w.soundcloud.com/player/?url=${encodeURIComponent(t.id)}&auto_play=${play}&visual=false&show_artwork=true&hide_related=true&show_comments=false&show_reposts=false&color=%23ffffff`;
      $('scBox').innerHTML = `<iframe id="scFrame" allow="autoplay" src="${src}"></iframe>`;
      const w = this.w = SC.Widget($('scFrame')), W = SC.Widget.Events;
      const mine = () => tok === this.tok && this.w === w && this.on();
      const started = () => { if (!mine()) return; if (!this.live) { this.live = true; this.at = performance.now(); } if (!S.playing) setPlaying(true); };
      w.bind(W.READY, () => {
        if (tok !== this.tok) return;
        w.setVolume(Math.round(S.set.vol * 100));
        w.getDuration(d => { if (tok === this.tok && d > 0) this.dur = d / 1000; });
        if (play) { let n = 0; const tryPlay = () => { if (tok !== this.tok || this.live) return; w.play(); if (++n < 4) setTimeout(tryPlay, 1200); }; setTimeout(tryPlay, 250); }
      });
      w.bind(W.PLAY, () => {
        started();
        if (this.resumeAt > 1 && tok === this.tok) { const at = this.resumeAt; this.resumeAt = 0; w.seekTo(at * 1000); this.pos = at; this.at = performance.now(); }
        w.getDuration(d => { if (tok === this.tok && d > 0) this.dur = d / 1000; });
        const c = S.cur;
        w.getCurrentSound(snd => {
          if (!snd || tok !== this.tok || !c || !c.slug) return;
          c.title = snd.title || c.title; c.artist = (snd.user && snd.user.username) || c.artist; c.cover = (snd.artwork_url || '').replace('-large', '-t500x500') || c.cover; delete c.slug;
          $('bTitle').textContent = c.title; $('bArtist').textContent = c.artist; if (c.cover) $('bCover').src = c.cover; saveQueue(); renderQueue(); });
      });
      w.bind(W.PAUSE, () => { if (!mine()) return; this.pos = this.posNow(); this.at = performance.now(); setPlaying(false); });
      w.bind(W.FINISH, () => { if (mine() && this.live) { this.live = false; onEnded(); } });
      w.bind(W.PLAY_PROGRESS, e => {
        if (!mine()) return; started();
        this.pos = e.currentPosition / 1000; this.at = performance.now();
        if (!this.dur && e.relativePosition > 0 && e.currentPosition > 0) this.dur = e.currentPosition / e.relativePosition / 1000;
      });
      w.bind(W.ERROR, () => { if (tok === this.tok) { const c = S.cur; if (c) try { deadStrike(c, 'broken'); } catch {} setTimeout(() => { if (tok === this.tok) quietSkip(c); }, 300); } });
    },
    // сторож: если через пару секунд трек так и не заиграл — пересоздаём плеер ещё раз
    guard(t, tok, play, n = 0) {
      if (!play) return;
      setTimeout(() => {
        if (tok !== this.tok || this.want !== t || !this.on() || !this.w || this.live) return;
        const chk = cb => this.w.isPaused ? this.w.isPaused(cb) : cb(true);
        chk(p => {
          if (tok !== this.tok || this.live) return;
          if (p === false) { this.live = true; this.at = performance.now(); setPlaying(true); return; }
          if (n < 2) { this.mount(t, tok, true); this.guard(t, tok, play, n + 1); } else { this.w.play(); }
        });
      }, n ? 3500 : 3000);
    },
    posNow() { return Math.min(this.dur || 1e9, this.pos + (S.playing && this.live ? (performance.now() - this.at) / 1000 : 0)); },
    play() { if (this.mode === 'direct') return void audio.play().catch(() => {}); this.w && this.w.play(); },
    pause() { if (this.mode === 'direct') return audio.pause(); this.w && this.w.pause(); },
    stop() { this.tok++; this.live = false; this.want = null; SCD.reset(); this.w && this.w.pause(); },
    seek(s) { if (this.mode === 'direct') return SCD.seek(s); if (!this.w) return; this.w.seekTo(s * 1000); this.pos = s; this.at = performance.now(); },
    vol(v) { audio.volume = v; this.w && this.w.setVolume(Math.round(v * 100)); },
    tick() {
      if (this.mode === 'direct') { S.pos = audio.currentTime || 0; S.dur = SCD.dur() || audio.duration || 0; if (!isFinite(S.dur)) S.dur = 0; return; }
      if (this.w && ++this.n % 4 === 0) {            // раз в секунду сверяемся с SoundCloud, между — плавно считаем сами
        const tok = this.tok, w = this.w;
        w.getPosition && w.getPosition(p => { if (tok === this.tok && this.live && p >= 0) { this.pos = p / 1000; this.at = performance.now(); } });
        w.getDuration && w.getDuration(d => { if (tok === this.tok && d > 0) this.dur = d / 1000; });
        // кнопка ▶/⏸ всегда по правде
        w.isPaused && w.isPaused(p => { if (tok !== this.tok || !this.on()) return;
          if (!p && !this.live) { this.live = true; this.at = performance.now(); }
          if (this.live && p === S.playing) { if (p) this.pos = this.posNow(); this.at = performance.now(); setPlaying(!p); } });
      }
      S.pos = this.posNow(); S.dur = this.dur;
    },
  },
};
// свой плеер SoundCloud: кусочки звука (HLS) складываем в обычный <audio> через MediaSource — без чужих библиотек
const SCD = {
  tok: 0, gen: 0, ms: null, sb: null, info: null, i: 0, url: '', want: null, pumping: false, tries: 0,
  on() { return E.sc.on() && E.sc.mode === 'direct'; },
  dur() { return this.info ? (this.info.total || this.info.dur || 0) : 0; },
  reset() {
    this.tok++; this.gen++; this.info = null; this.sb = null; this.i = 0; this.tries = 0;
    if (this.url) { try { audio.pause(); audio.removeAttribute('src'); audio.load(); } catch {} URL.revokeObjectURL(this.url); this.url = ''; }
    this.ms = null;
  },
  async load(t, play) {
    this.reset(); const tok = this.tok; this.want = t;
    let info; try { info = await PW.scStream(t.id); } catch { return false; }
    if (tok !== this.tok) return 'stale';
    if (!info || info.error) return info && /^(snip|gone|blocked)$/.test(info.error) ? info.error : false;
    this.info = info;
    if (info.kind === 'file') {
      const r = await segGet(info.url); if (tok !== this.tok) return 'stale';
      if (!r || !r.data) return false;
      this.url = URL.createObjectURL(new Blob([r.data], { type: 'audio/mpeg' })); audio.src = this.url;
    } else {
      if (!MediaSource.isTypeSupported(info.mime)) return false;
      const ms = this.ms = new MediaSource(); this.url = URL.createObjectURL(ms); audio.src = this.url;
      await new Promise(r => { ms.addEventListener('sourceopen', r, { once: true }); setTimeout(r, 4000); });
      if (tok !== this.tok || ms.readyState !== 'open') return tok !== this.tok ? 'stale' : false;
      try { this.sb = ms.addSourceBuffer(info.mime); ms.duration = this.dur() || 1; } catch { return false; }
      if (info.init) { const r = await segGet(info.init); if (tok !== this.tok) return 'stale'; if (!r || !r.data || !(await this.append(r.data))) return false; }
      // первый кусочек обязан прийти — иначе честно уходим на запасной плеер
      if (!(await this.pump(true))) return tok !== this.tok ? 'stale' : false;
      // звук реально разобрался? (битые данные — сразу на запасной плеер)
      if (tok !== this.tok) return 'stale';
      const b = audio.buffered; if (audio.error || !b.length || b.end(b.length - 1) < .5) return false;
    }
    audio.volume = S.set.vol;
    if (play) audio.play().catch(() => {});
    return true;
  },
  append(data) {
    const sb = this.sb; if (!sb) return Promise.resolve(false);
    return new Promise(res => {
      const done = ok => { sb.removeEventListener('updateend', ue); sb.removeEventListener('error', er); res(ok); };
      const ue = () => done(true), er = () => done(false);
      sb.addEventListener('updateend', ue); sb.addEventListener('error', er);
      try { sb.appendBuffer(data); } catch (e) {
        done(false);
        // память буфера кончилась — чистим уже сыгранное и пробуем позже
        if (e && e.name === 'QuotaExceededError') this.trim(10);
      }
    });
  },
  ahead() { const b = audio.buffered, c = audio.currentTime; for (let k = 0; k < b.length; k++) if (b.start(k) <= c + .3 && b.end(k) >= c) return b.end(k) - c; return 0; },
  trim(keep = 30) { const sb = this.sb, c = audio.currentTime; if (!sb || sb.updating || c < keep + 5) return; try { sb.remove(0, c - keep); } catch {} },
  // подкачка: держим ~30 секунд звука впереди, не больше
  async pump(first) {
    if (this.pumping || !this.sb || !this.info || this.info.kind !== 'hls') return true;
    this.pumping = true; const tok = this.tok, gen = this.gen, segs = this.info.segs; let ok = true;
    try {
      while (tok === this.tok && gen === this.gen && this.i < segs.length && (first || this.ahead() < 30)) {
        const seg = segs[this.i]; let r = await segGet(seg.url);
        if (tok !== this.tok || gen !== this.gen) return false;
        if (!r || !r.data) {
          // ссылки на кусочки живут несколько минут — обновляем и пробуем снова
          if (++this.tries > 3) { ok = false; break; }
          if (r && (r.status === 403 || r.status === 404 || r.status === 410)) { await PW.scDropStream(this.want.id); const fresh = await PW.scStream(this.want.id); if (tok !== this.tok) return false; if (fresh && fresh.segs && fresh.segs.length === segs.length) fresh.segs.forEach((x, k) => segs[k].url = x.url); else { ok = false; break; } }
          else await new Promise(z => setTimeout(z, 800 * this.tries));
          continue;
        }
        this.tries = 0;
        if (this.info.mime !== 'audio/mp4; codecs="mp4a.40.2"') { try { if (Math.abs(this.sb.timestampOffset - seg.start) > .5 && this.i === this.seekI) this.sb.timestampOffset = seg.start; } catch {} }
        if (!(await this.append(r.data))) { ok = false; break; }
        this.i++; first = false;
        if (this.i % 6 === 0) this.trim(60);
      }
      if (ok && tok === this.tok && gen === this.gen && this.i >= segs.length && this.ms && this.ms.readyState === 'open' && !this.sb.updating) { try { this.ms.endOfStream(); } catch {} }
    } finally { if (gen === this.gen) this.pumping = false; }
    return ok;
  },
  seekI: -1,
  async seek(s) {
    if (!this.info) return;
    const b = audio.buffered; for (let k = 0; k < b.length; k++) if (b.start(k) <= s && b.end(k) > s + .5) { audio.currentTime = s; return; }
    if (this.info.kind !== 'hls') { audio.currentTime = s; return; }
    // перемотка в непрогруженное место: начинаем подкачку с нужного кусочка
    const segs = this.info.segs; let k = segs.findIndex(x => x.start <= s && s < x.start + x.dur); if (k < 0) k = s <= 0 ? 0 : segs.length - 1;
    this.gen++; this.pumping = false;
    const sb = this.sb; if (!sb) return;
    try { if (this.ms.readyState === 'ended') { /* снова открыть нельзя без новых данных — перезагрузим трек */ } if (sb.updating) sb.abort(); } catch {}
    await new Promise(r => { if (!sb.updating) return r(); sb.addEventListener('updateend', r, { once: true }); });
    try { if (audio.buffered.length) { sb.remove(0, Infinity); await new Promise(r => sb.addEventListener('updateend', r, { once: true })); } } catch {}
    this.i = k; this.seekI = k;
    if (this.info.mime !== 'audio/mp4; codecs="mp4a.40.2"') { try { sb.timestampOffset = segs[k].start; } catch {} }
    audio.currentTime = s;
    this.pump(true);
  },
};
['timeupdate', 'waiting', 'seeking'].forEach(ev => audio.addEventListener(ev, () => { if (SCD.on() && SCD.info && SCD.info.kind === 'hls') SCD.pump(); }));
audio.addEventListener('play', () => SCD.on() && setPlaying(true));
audio.addEventListener('pause', () => SCD.on() && SCD.info && setPlaying(false));
audio.addEventListener('ended', () => {
  if (!SCD.on() || !SCD.info) return;
  // «закончился», едва начавшись, — значит звук не разобрался: доигрываем во встроенном плеере
  if (audio.currentTime < Math.min(5, SCD.dur() - 1)) return E.sc.toWidget(0);
  onEnded();
});
// свой плеер споткнулся — без паузы продолжаем во встроенном плеере SoundCloud с того же места
audio.addEventListener('error', () => { if (SCD.on() && SCD.info) { const at = audio.currentTime || 0; console.warn('FLEAM: свой плеер не смог, перехожу на запасной'); E.sc.toWidget(at); } });
audio.addEventListener('play', () => (S.engine === 'file' || S.engine === 'radio') && setPlaying(true));
audio.addEventListener('pause', () => (S.engine === 'file' || S.engine === 'radio') && setPlaying(false));
audio.addEventListener('ended', () => S.engine === 'file' && onEnded());
audio.addEventListener('error', () => { if (S.engine === 'radio' && audio.src) { toast('📻 Станция не отвечает — попробуй другую', true); setPlaying(false); } });
audio.addEventListener('error', () => { if (S.engine === 'file' && audio.src && !SCD.url) { toast('Файл не открылся'); } });

// нерабочие треки (удалены с SoundCloud, заблокированы, только 30 секунд) молча убираем отовсюду
const DEAD_WHY = { gone: 'удалён с SoundCloud', blocked: 'заблокирован', snip: 'только 30 секунд (Go+)', none: 'нет звука', broken: 'не включается' };
const DEADN = {};   // сколько раз трек не смог включиться (по ошибкам плеера — нужен повтор, чтобы не удалить из-за плохого интернета)
function deadRemove(t, why) {
  if (!t) return false; const spId = t.spId || (t.src === 'sp' ? t.id : null);
  if (spId) { SPMAP[spId] = ''; try { localStorage.setItem('pw_spmap', JSON.stringify(SPMAP)); } catch {} }
  const k = keyOf(t), bad = x => x && (keyOf(x) === k || (spId && (x.spId === spId || x.id === spId)));
  const where = { likes: S.lib.likes.some(bad), pls: S.lib.playlists.filter(p => p.tracks.some(bad)).map(p => p.id) };
  S.lib.likes = S.lib.likes.filter(x => !bad(x)); S.lib.history = S.lib.history.filter(x => !bad(x));
  for (const p of S.lib.playlists) p.tracks = p.tracks.filter(x => !bad(x));
  for (const m of ['daily', 'weekly']) if (MIX.data[m]) MIX.data[m].tracks = MIX.data[m].tracks.filter(x => !bad(x));
  S.lib.removed = [{ t: slim(t), why: DEAD_WHY[why] || why || '', at: Date.now(), where }, ...S.lib.removed.filter(r => keyOf(r.t) !== k)].slice(0, 300);
  spRebuild(); saveLib(); renderSide(); if (/^(likes|playlist|history|home|settings)$/.test(S.page)) renderPage();
  return true;
}
const scDropTrack = t => deadRemove(t, 'snip');
function deadRestore(i) {
  const r = S.lib.removed[i]; if (!r) return;
  const t = r.t; if (r.where && r.where.likes && !isLiked(t)) S.lib.likes.unshift(t);
  for (const id of (r.where && r.where.pls) || []) { const p = S.lib.playlists.find(x => x.id === id); if (p && !p.tracks.some(x => keyOf(x) === keyOf(t))) p.tracks.push(t); }
  if (t.spId && SPMAP[t.spId] === '') { SPMAP[t.spId] = { id: t.id, title: t.title, artist: t.artist, cover: t.cover }; try { localStorage.setItem('pw_spmap', JSON.stringify(SPMAP)); } catch {} }
  S.lib.removed.splice(i, 1); saveLib(); renderSide(); toast('↩ Трек возвращён', true); if (S.page === 'settings') renderPage();
}
// 3.6.1: раньше трек убирался из медиатеки, если дважды не включился (часто — из-за рекламы YouTube или медленного интернета). Возвращаем такие треки на место один раз.
setTimeout(() => { try {
  if (localStorage.getItem('pw_mig361') || !S.lib || !S.lib.removed) return; localStorage.setItem('pw_mig361', '1'); localStorage.removeItem('pw_deadn');
  let n = 0;
  for (let i = S.lib.removed.length - 1; i >= 0; i--) { const r = S.lib.removed[i]; if (!r || r.why !== DEAD_WHY.broken) continue; const t = r.t;
    if (r.where && r.where.likes && !isLiked(t)) S.lib.likes.unshift(t);
    for (const id of (r.where && r.where.pls) || []) { const p = S.lib.playlists.find(x => x.id === id); if (p && !p.tracks.some(x => keyOf(x) === keyOf(t))) p.tracks.push(t); }
    if (t.spId && SPMAP[t.spId] === '') delete SPMAP[t.spId];
    S.lib.removed.splice(i, 1); n++; }
  if (n) { try { localStorage.setItem('pw_spmap', JSON.stringify(SPMAP)); } catch {} spRebuild(); saveLib(); renderSide(); if (/^(likes|playlist|home)$/.test(S.page)) renderPage(); toast('↩ Вернул ' + n + ' трек(ов), которые раньше не включались', true); }
} catch {} }, 4000);
// трек не пошёл — молча включаем следующий. Только если подряд не идёт ничего — скорее всего нет интернета: стоп и одна подсказка
const SKIP = { n: 0 };
function quietSkip(t) {
  if (t && S.cur !== t) return;
  logE('skip', (t && t.src) || '', (t && (t.artist + ' — ' + t.title)) || '');
  if (++SKIP.n >= 6) { SKIP.n = 0; WD.want = false; try { S.engine && E[S.engine].pause(); } catch {} setPlaying(false); toast('Треки не запускаются — проверь интернет', true); return; }
  if (S.repeat === 'one') return loadAt(S.qi + 1, true);
  next(true);
}
// ошибка плеера: первый раз — просто дальше, повторно (в другой раз) — убираем
function deadStrike(t, why) {
  const k = keyOf(t); DEADN[k] = (DEADN[k] || 0) + 1;
  if (!t || t.src !== 'sc' || !PW.scCheck) return false;      // YouTube/Spotify/файлы — просто следующий, ничего не удаляем
  PW.scCheck(t.id).then(r => { if (r && /^(gone|blocked|snip)$/.test(r.status) && (!S.cur || keyOf(S.cur) !== k)) deadRemove(t, r.status); }).catch(() => {});
  return false;
}
// тихая проверка медиатеки в фоне: понемногу, раз в 10 минут, каждый трек не чаще раза в неделю
async function deadSweep() {
  if (!PW.scCheck) return;
  let seen = {}; try { seen = JSON.parse(localStorage.getItem('pw_checked') || '{}'); } catch {}
  const now = Date.now(), all = uniqT([...S.lib.likes, ...S.lib.playlists.flatMap(p => p.tracks)]).filter(t => t.src === 'sc' && !(seen[keyOf(t)] > now - 7 * 864e5));
  let removed = 0;
  for (const t of all.slice(0, 12)) {
    const r = await PW.scCheck(t.id).catch(() => ({ status: 'net' }));
    if (r.status === 'net') break;                     // нет сети — в другой раз
    seen[keyOf(t)] = now; if (r.genre) GENRE.set(t.id, r.genre);
    if (/^(gone|blocked|snip)$/.test(r.status) && (!S.cur || keyOf(S.cur) !== keyOf(t))) { deadRemove(t, r.status); removed++; }
    await new Promise(z => setTimeout(z, 400));
  }
  try { const ks = Object.keys(seen); if (ks.length > 5000) for (const k of ks.slice(0, ks.length - 5000)) delete seen[k]; localStorage.setItem('pw_checked', JSON.stringify(seen)); } catch {}
}
setTimeout(deadSweep, 40000); setInterval(deadSweep, 10 * 60e3);
function setPlaying(on) {
  S.playing = on;
  document.body.classList.toggle('playing', on);
  $('bPlay').textContent = on ? '⏸' : '▶'; $('bPlay').classList.toggle('pause', on);
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = on ? 'playing' : 'paused';
  dcUpdate();
  markCurrent();
}

/* ======================= ОЧЕРЕДЬ И ВОСПРОИЗВЕДЕНИЕ ======================= */
function playList(list, i = 0, shuffle = false, keepRadio) {
  if (!list.length) return toast('Здесь пока пусто');
  if (!keepRadio) S.radioMode = mixCtxFor(list);
  S.queue = list.map(t => ({ ...t }));
  if (shuffle) { for (let k = S.queue.length - 1; k > 0; k--) { const j = Math.floor(Math.random() * (k + 1)); [S.queue[k], S.queue[j]] = [S.queue[j], S.queue[k]]; } i = 0; }
  loadAt(i, true);
}
var WD = {
  want: false, t: null, at: 0, pos: -1, moved: 0, fails: 0, started: 0,
  start(t) { this.t = t; this.at = this.moved = performance.now(); this.pos = -1; this.started = 0; },
  mark() { this.moved = performance.now(); this.pos = S.pos; },
};
function loadAt(i, play) {
  if (!S.queue.length) return;
  S.qi = (i + S.queue.length) % S.queue.length;
  const t = S.cur = S.queue[S.qi];
  WD.want = !!play; WD.start(t);
  const eng = spPrem() && t.src !== 'file' && t.src !== 'radio' && (t.src === 'sp' || t.spId) ? 'sp' : t.src;
  if (!E[eng]) { S.queue.splice(S.qi, 1); return S.queue.length ? loadAt(S.qi, play) : null; }
  if (S.engine && S.engine !== eng) E[S.engine].stop();
  S.engine = eng; S.pos = 0; S.dur = 0; logE('play', eng, t.src, (t.artist || '') + ' — ' + t.title);
  $('dock').className = 'dock' + (eng === 'sc' ? ' sc' : '');
  E[eng].load(t, play);
  // заранее готовим следующий трек: подбор для Spotify и ссылку на поток — следующий стартует сразу
  { const nx = S.queue[S.qi + 1]; if (nx) setTimeout(async () => { if (S.queue[S.qi + 1] !== nx) return;
      let id = nx.src === 'sc' ? nx.id : null;
      if (nx.src === 'sp' && !spPrem()) { const m = await spMatch(nx); id = m && m.src === 'sc' ? m.id : null; }
      if (id && PW.scStream && S.set.scDirect !== false) segPrefetch(id); }, 8000); }
  $('bCover').src = t.cover || 'img/cover.svg';
  for (const id of ['bCover', 'bTitle', 'bArtist']) { const e = $(id); e.classList.remove('swap'); void e.offsetWidth; e.classList.add('swap'); }   // смена трека — обложка и название перетекают
  $('bTitle').textContent = t.title; $('bArtist').textContent = t.artist || '';
  $('bSrc').hidden = !/^(sc|sp)$/.test(t.src); $('bSrc').textContent = t.src === 'sp' ? 'Spotify ↗' : 'SoundCloud ↗'; $('bSrc').className = 'b-src ' + t.src; $('bSrc').onclick = e => { e.stopPropagation(); PW.open(t.id); };
  $('bLike').textContent = isLiked(t) ? '♥' : '♡'; $('bLike').classList.toggle('on', isLiked(t));
  document.title = `${t.title} — FLEAM`;
  if ('mediaSession' in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({ title: t.title, artist: t.artist || '', album: 'FLEAM', artwork: t.cover ? [{ src: new URL(t.cover, location.href).href, sizes: '512x512' }] : [] });
  }
  if (play) addHistory(t);
  if (play && S.set.notify && window.Notification && Notification.permission === 'granted') { try { new Notification(t.title, { body: t.artist || 'FLEAM', icon: t.cover || 'img/icon-64.png', silent: true }); } catch {} }
  saveQueue(); renderQueue(); markCurrent(); markDis(); trackChanged(t);
}
function next(auto) {
  if (!S.queue.length) return;
  // пропустил сам в первые 10 секунд — такое (этот артист) реже попадает в миксы и рекомендации
  if (!auto && S.cur && S.pos < 10 && S.cur.artist && S.cur.src !== 'radio') { const k = S.cur.artist.toLowerCase(), m = S.lib.skips || (S.lib.skips = {}); m[k] = (m[k] || 0) + 1;
    const ks = Object.keys(m); if (ks.length > 400) delete m[ks[0]]; }
  if (auto && S.repeat === 'one') return loadAt(S.qi, true);
  let i = S.shuffle ? Math.floor(Math.random() * S.queue.length) : S.qi + 1;
  if (i >= S.queue.length) {
    if (S.radioMode && S.cur) return contMore();                                   // микс/радио не по кругу — догружаем новое
    if (auto && S.repeat === 'off') { if (S.set.autoRadio !== false && S.cur) return autoContinue(); setPlaying(false); return; }
    i = 0; }
  loadAt(i, true);
}
function prev() { if (S.pos > 4) return E[S.engine].seek(0); loadAt(S.qi - 1, true); }
function onEnded() { if (sleep.endOfTrack) { sleep.endOfTrack = false; WD.want = false; setPlaying(false); toast('☾ Спокойной ночи'); return; } next(true); }
function toggle() {
  if (!S.cur) { if (S.queue.length) return loadAt(Math.max(0, S.qi), true); return openMix('daily', true); }
  WD.want = !S.playing; WD.mark();
  if (S.playing) E[S.engine].pause();
  else if (S.engine === 'file' && !audio.src) E.file.load(S.cur, true);
  else E[S.engine].play();
}
function addToQueue(t, nextUp) {
  if (nextUp && S.queue.length) S.queue.splice(S.qi + 1, 0, { ...t }); else S.queue.push({ ...t });
  if (S.qi < 0) loadAt(0, true);
  saveQueue(); renderQueue(); toast(nextUp ? '⏭ Играет следующим' : '➕ В очереди');
}

/* прогресс + статистика прослушивания */
let lastTick = performance.now();
setInterval(() => {
  const now = performance.now(), dt = now - lastTick; lastTick = now;
  if (!S.engine || !E[S.engine]) return;
  E[S.engine].tick();
  if (!(window.pbDragging && pbDragging())) { $('tCur').textContent = fmtT(S.pos); $('pfill').style.width = S.dur ? (S.pos / S.dur * 100) + '%' : '0%'; }
  $('tDur').textContent = fmtT(S.dur);
  if (S.playing && S.cur) {
    const k = keyOf(S.cur), p = S.lib.plays[k] || (S.lib.plays[k] = { t: slim(S.cur), n: 0, ms: 0 });
    p.ms += dt; if (!p.counted && p.ms > 30000) { p.counted = true; }
    yearAdd(S.cur, dt);
    statTick += dt; if (statTick > 30000) { statTick = 0; saveLib(false); }
  }
  if ('mediaSession' in navigator && S.dur && navigator.mediaSession.setPositionState) {
    try { navigator.mediaSession.setPositionState({ duration: S.dur, position: Math.min(S.pos, S.dur), playbackRate: 1 }); } catch {}
  }
}, 250);
let statTick = 0;
const slim = t => ({ src: t.src, id: t.id, title: t.title, artist: t.artist || '', cover: t.cover || '', ...(t.spId ? { spId: t.spId } : {}), ...(t.dur ? { dur: t.dur } : {}) });
function addHistory(t) {
  if (S.set.history === false) return;
  S.lib.history = [{ ...slim(t), at: Date.now() }, ...S.lib.history.filter(x => keyOf(x) !== keyOf(t))].slice(0, 150);
  const k = keyOf(t); const p = S.lib.plays[k] || (S.lib.plays[k] = { t: slim(t), n: 0, ms: 0 }); p.n++;
  saveLib();
}

/* ======================= БИБЛИОТЕКА ======================= */
function toggleLike(t) {
  if (isLiked(t)) S.lib.likes = S.lib.likes.filter(x => keyOf(x) !== keyOf(t));
  else { S.lib.likes.unshift({ ...slim(t), at: Date.now() }); toast('♥ В любимом'); }
  saveLib();
  if (S.cur && keyOf(S.cur) === keyOf(t)) { $('bLike').textContent = isLiked(t) ? '♥' : '♡'; $('bLike').classList.toggle('on', isLiked(t)); }
  if (S.page === 'likes') renderPage();
  document.querySelectorAll(`[data-like="${CSS.escape(keyOf(t))}"]`).forEach(b => { b.textContent = isLiked(t) ? '♥' : '♡'; b.classList.toggle('on', isLiked(t)); });
}
function newPlaylist(name, first) {
  const pl = { id: uid(), src: undefined, name: name || `Плейлист ${S.lib.playlists.length + 1}`, tracks: first ? [slim(first)] : [], created: Date.now(), updated: Date.now() };
  S.lib.playlists.unshift(pl); saveLib(); renderSide(); return pl;
}
function addToPlaylist(pl, t) {
  if (pl.tracks.some(x => keyOf(x) === keyOf(t))) return toast('Уже есть в «' + pl.name + '»');
  pl.tracks.push(slim(t)); pl.updated = Date.now(); saveLib(); renderSide(); toast('➕ Добавлено в «' + pl.name + '»');
}
function askName(title, val, cb) {
  modal(`<h3>${esc(title)}</h3><input id="mName" maxlength="60" value="${esc(val || '')}" placeholder="Название"><div class="row"><button class="btn ghost" id="mNo">Отмена</button><button class="btn" id="mOk">Готово</button></div>`);
  setTimeout(() => $('mName').focus(), 50);
  const ok = () => { const v = $('mName').value.trim(); if (!v) return; closeModal(); cb(v); };
  $('mOk').onclick = ok; $('mNo').onclick = closeModal; $('mName').onkeydown = e => { if (e.key === 'Enter') ok(); };
}
// своя обложка: выбрать картинку, обрезать в квадрат 512×512 (jpeg) — хранится прямо в плейлисте
function pickCover() {
  return new Promise(res => {
    const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/png,image/jpeg,image/webp,image/gif,image/bmp';
    inp.onchange = () => { const f = inp.files && inp.files[0]; if (!f) return res(null); if (f.size > 40 * 1024 * 1024) { toast('Картинка больше 40 МБ'); return res(null); }
      const u = URL.createObjectURL(f), im = new Image();
      im.onload = () => { const n = 512, c = document.createElement('canvas'); c.width = c.height = n; const s = Math.min(im.naturalWidth, im.naturalHeight);
        c.getContext('2d').drawImage(im, (im.naturalWidth - s) / 2, (im.naturalHeight - s) / 2, s, s, 0, 0, n, n); URL.revokeObjectURL(u); res(c.toDataURL('image/jpeg', .86)); };
      im.onerror = () => { URL.revokeObjectURL(u); toast('Не получилось открыть картинку'); res(null); }; im.src = u; };
    inp.click();
  });
}
function plDialog(title, pl, cb) {
  let img = pl ? pl.img || '' : '';
  modal(`<h3>${esc(title)}</h3><div class="pld"><button class="pld-cv" id="pldCv" title="Выбрать обложку">${img ? `<img src="${img}" alt="">` : '<span>＋<small>Обложка</small></span>'}</button>
    <div class="pld-r"><input id="mName" maxlength="60" value="${esc(pl ? pl.name : '')}" placeholder="Название плейлиста"><small>Нажми на квадрат, чтобы поставить свою картинку.</small>${img ? '<button class="btn ghost sm" id="pldDel">Убрать обложку</button>' : ''}</div></div>
    <div class="row"><button class="btn ghost" id="mNo">Отмена</button><button class="btn" id="mOk">${pl ? 'Сохранить' : 'Создать'}</button></div>`);
  setTimeout(() => $('mName').focus(), 50);
  const paint = () => { $('pldCv').innerHTML = img ? `<img src="${img}" alt="">` : '<span>＋<small>Обложка</small></span>'; };
  $('pldCv').onclick = async () => { const d = await pickCover(); if (d) { img = d; paint(); } };
  if ($('pldDel')) $('pldDel').onclick = () => { img = ''; paint(); $('pldDel').remove(); };
  const ok = () => { const v = $('mName').value.trim(); if (!v) return $('mName').focus(); closeModal(); cb(v, img); };
  $('mOk').onclick = ok; $('mNo').onclick = closeModal; $('mName').onkeydown = e => { if (e.key === 'Enter') ok(); };
}
$('newPl').addEventListener('click', () => plDialog('Новый плейлист', null, (n, img) => { const pl = newPlaylist(n); if (img) { pl.img = img; saveLib(); renderSide(); } go('playlist', pl.id); }));

/* ======================= ОТРИСОВКА ======================= */
const SRC = { sc: 'SC', file: 'MP3', sp: 'SP' };
function trackRow(t, i, ctx) {
  return `<div class="tr" data-i="${i}" data-key="${esc(keyOf(t))}">
    <span class="n">${i + 1}</span><img src="${esc(t.cover || 'img/cover.svg')}" alt="" loading="lazy">
    <div><b>${esc(t.title)}</b><small>${esc(t.artist || '')}</small></div>
    <span class="s">${ctx === 'history' && t.at ? new Date(t.at).toLocaleDateString({ en: 'en-GB', uk: 'uk-UA' }[S.set.lang] || 'ru-RU', { day: 'numeric', month: 'short' }) : ''}</span>
    <span class="acts"><button class="ic${isLiked(t) ? ' on' : ''}" data-like="${esc(keyOf(t))}" title="В любимое">${isLiked(t) ? '♥' : '♡'}</button><button class="ic" data-more title="Ещё">⋯</button></span>
  </div>`;
}
function card(t, i) {
  return `<div class="card" data-i="${i}" data-key="${esc(keyOf(t))}"><div class="cv"><img src="${esc(t.cover || 'img/cover.svg')}" alt="" loading="lazy"><span class="src ${t.src}">${SRC[t.src]}</span><span class="pl">▶</span></div><b>${esc(t.title)}</b><small>${esc(t.artist || '')}</small></div>`;
}
// обработка кликов по спискам: ▶ / ♥ / ⋯
const lists = new WeakMap();
// откуда играет (подпись в панели «Сейчас играет»)
function ctxName(ctx) {
  if (!ctx) return '';
  if (ctx.startsWith('pl:')) { const pl = S.lib.playlists.find(p => p.id === ctx.slice(3)); return pl ? pl.name : ''; }
  if (ctx === 'scpl') return S.scpl ? S.scpl.meta.title : '';
  return { likes: 'Любимые треки', history: 'История', search: 'Поиск', home: 'Главная' }[ctx] || '';
}
function bindList(el, list, ctx) {
  lists.set(el, { list, ctx });
  el.onclick = e => {
    const row = e.target.closest('[data-i]'); if (!row) return;
    const { list } = lists.get(el); const i = +row.dataset.i, t = list[i];
    if (e.target.closest('[data-like]')) return toggleLike(t);
    if (e.target.closest('[data-more]')) return trackMenu(e.clientX, e.clientY, t, ctx, i);
    S.ctxName = ctxName(ctx); playList(list, i);
  };
  el.oncontextmenu = e => { const row = e.target.closest('[data-i]'); if (!row) return; e.preventDefault(); const { list } = lists.get(el); trackMenu(e.clientX, e.clientY, list[+row.dataset.i], ctx, +row.dataset.i); };
}
// ручной выбор версии трека из Spotify (если подобралось не то)
async function spPickVersion(t) {
  const spId = t.spId || t.id, orig = { id: spId, title: t.title, artist: t.artist, dur: t.dur };
  modal(`<h3><img class="mh" src="img/ic/b-spotify.svg" alt="">Выбери версию</h3><p class="sub">${esc(t.title)} — ${esc(t.artist || '')}</p><div id="pvList" class="pv-list"><div class="empty">Ищу варианты на SoundCloud…</div></div><div class="btns"><button class="btn ghost sm" id="pvX">Закрыть</button></div>`);
  $('pvX').onclick = closeModal;
  delete SPALT[spId];
  const list = await spCandidates(orig);
  if (!$('pvList')) return;
  if (!list || !list.length) { $('pvList').innerHTML = '<div class="empty">Ничего не нашлось</div>'; return; }
  $('pvList').innerHTML = list.slice(0, 6).map((c, i) => `<button class="pv" data-i="${i}"><img src="${esc(c.cover || 'img/cover.svg')}" alt=""><span><b class="nt">${esc(c.title)}</b><small class="nt">${esc(c.artist || '')}${c.dur ? ' · ' + fmtT(c.dur) : ''}</small></span><i>${c.id === (SPMAP[spId] && SPMAP[spId].id) ? '✔ сейчас' : '▶'}</i></button>`).join('');
  $('pvList').onclick = e => {
    const b = e.target.closest('[data-i]'); if (!b) return;
    const { score, ...m } = list[+b.dataset.i];
    SPMAP[spId] = m; try { localStorage.setItem('pw_spmap', JSON.stringify(SPMAP)); } catch {}
    const fix = x => x && (x.spId === spId || x.id === spId) ? { ...x, src: m.src || 'sc', id: m.id, cover: x.cover || m.cover || '', spId } : x;
    S.lib.likes = S.lib.likes.map(fix); S.lib.history = S.lib.history.map(fix); for (const p of S.lib.playlists) p.tracks = p.tracks.map(fix);
    S.queue = S.queue.map(fix);
    saveLib(); renderSide(); closeModal(); toast('✔ Версия заменена', true);
    if (S.cur && (S.cur.spId === spId || S.cur.id === spId)) loadAt(S.qi, true); else renderPage();
  };
}
function trackMenu(x, y, t, ctx, i) {
  const items = [
    { label: '▶ Играть', fn: () => playList([t]) },
    { label: '⏭ Играть следующим', fn: () => addToQueue(t, true) },
    { label: '➕ В очередь', fn: () => addToQueue(t) },
    { label: isLiked(t) ? '💔 Убрать из любимого' : '♥ В любимое', fn: () => toggleLike(t) },
    ...(t.src === 'sc' || t.spId ? [{ label: '📻 Радио по треку', fn: () => startTrackRadio(t) }] : []),
    { label: isDisliked(t) ? '↩ Убрать дизлайк' : '👎 Не нравится', fn: () => toggleDislike(t) },
    ...(t.spId || t.src === 'sp' ? [{ label: '🔁 Не тот трек? Выбрать другую версию', fn: () => spPickVersion(t) }] : []),
    '-',
    ...S.lib.playlists.slice(0, 12).map(pl => ({ label: '📁 В «' + esc(pl.name) + '»', fn: () => addToPlaylist(pl, t) })),
    { label: '＋ Новый плейлист с этим треком', fn: () => askName('Новый плейлист', t.artist || '', n => newPlaylist(n, t)) },
    ...(JAM.on && ['sc', 'yt', 'sp'].includes(t.src) ? ['-', { label: '♫ Добавить в комнату', fn: () => jamSuggest(t) }] : []),
  ];
  if (ctx && ctx.startsWith('pl:')) {
    const pl = S.lib.playlists.find(p => p.id === ctx.slice(3));
    items.push('-', { label: '✕ Убрать из плейлиста', fn: () => { pl.tracks.splice(i, 1); pl.updated = Date.now(); saveLib(); renderPage(); renderSide(); } });
  }
  if (t.src === 'sc') items.push('-', { label: '↗ Открыть на SoundCloud', fn: () => PW.open(t.id) });
  if (t.src === 'sp') items.push('-', { label: '▶ Открыть в Spotify', fn: () => spLaunch(t) });
  menu(x, y, items);
}
// подсвечиваем играющий трек: трогаем только старую и новую строку, а не все строки на странице
function markCurrent() {
  const k = S.cur ? keyOf(S.cur) : '';
  document.querySelectorAll('.tr.cur, .card.cur').forEach(el => { if (el.dataset.key === k) return; el.classList.remove('cur'); const n = el.querySelector(':scope > .n'); if (n && el.dataset.i != null) n.textContent = +el.dataset.i + 1; });
  if (!k) return;
  const q = CSS.escape(k);
  document.querySelectorAll(`.tr[data-key="${q}"], .card[data-key="${q}"]`).forEach(el => { el.classList.add('cur'); const n = el.querySelector(':scope > .n'); if (n && !n.querySelector('.eq')) n.innerHTML = '<span class="eq"><b></b><b></b><b></b></span>'; });
}
function renderSide() {
  const f = S.sideF || 'all';
  const chips = [['all', 'Все'], ['mine', 'Мои'], ['sc', 'SoundCloud'], ['sp', 'Spotify']].filter(([k]) => k === 'all' || k === 'mine' || S.lib.playlists.some(p => p.src === k));
  if ($('libChips')) $('libChips').innerHTML = chips.length > 1 ? chips.map(([k, t]) => `<button data-f="${k}" class="${f === k ? 'on' : ''}">${t}</button>`).join('') : '';
  const pls = S.lib.playlists.filter(p => f === 'all' || (f === 'mine' ? !p.src : p.src === f));
  const fixed = f === 'all' || f === 'mine' ? `<a data-go="likes" class="${S.page === 'likes' ? 'on' : ''}" title="Любимые треки"><span class="plc liked"><img src="img/ic/g-heart.svg" alt=""></span><span><b>Любимые треки</b><small>Плейлист · ${trk(S.lib.likes.length)}</small></span></a>
    ${S.set.showRadio ? '' : '<!--'}<a data-go="radio" class="${S.page === 'radio' ? 'on' : ''}" title="Радио"><span class="plc radio"><img src="img/ic/g-radio.svg" alt="" style="width:26px;height:26px"></span><span><b>Радио</b><small>Прямой эфир со всего мира</small></span></a>${S.set.showRadio ? '' : '-->'}` : '';
  $('sidePls').innerHTML = fixed + pls.map(pl => `<a data-pl="${pl.id}" class="${S.page === 'playlist' && S.plId === pl.id ? 'on' : ''}" title="${esc(pl.name)}">
      <span class="plc">${plCover(pl) ? `<img src="${esc(plCover(pl))}" alt="" loading="lazy">` : '♫'}</span><span><b>${esc(pl.name)}</b><small>${pl.src ? `<i class="ps ${pl.src}">${pl.src === 'sc' ? 'SC' : pl.src === 'sp' ? 'SP' : pl.src === 'file' ? 'MP3' : 'YT'}</i>` : ''}Плейлист · ${trk(pl.tracks.length)}</small></span></a>`).join('')
    || (fixed ? '' : '<div class="sub" style="padding:6px 12px;font-size:12px">Здесь пока пусто</div>');
}
if ($('libChips')) $('libChips').addEventListener('click', e => { const b = e.target.closest('[data-f]'); if (b) { S.sideF = b.dataset.f; renderSide(); } });
$('sidePls').addEventListener('click', e => { if (e.target.closest('[data-radio]')) { openMix('daily'); return; } const g = e.target.closest('[data-go]'); if (g) go(g.dataset.go); });
$('sidePls').addEventListener('click', e => { const a = e.target.closest('[data-pl]'); if (a) go('playlist', a.dataset.pl); });
function renderAcc() {
  const g = S.gh;
  $('acc').innerHTML = g
    ? `<img src="${esc(g.avatar)}" alt=""><div><b>${esc(g.login)}</b><small id="syncSt">синхронизация с GitHub</small></div><button class="gear" id="goSet" title="Настройки"><img class="ni" src="img/ic/b-gear.svg" alt=""></button>`
    : `<img class="ni" src="img/ic/b-user.svg" alt="" style="width:36px;height:36px"><button class="btn sm ibtn" id="ghLogin" title="Войти через GitHub"><img src="img/ic/g-github.svg" alt="">Войти</button><button class="gear" id="goSet" title="Настройки"><img class="ni" src="img/ic/b-gear.svg" alt=""></button>`;
  $('goSet').onclick = () => go('settings');
  if ($('ghLogin')) $('ghLogin').onclick = ghLogin;
  if ($('tbAva')) $('tbAva').innerHTML = `<img src="${g ? esc(g.avatar) : 'img/ic/b-user.svg'}" alt="">`;
}
function renderNow() {
  const el = $('nowSide'); if (!el) return;
  const t = S.cur;
  if (!t) { el.innerHTML = `<div class="ns-h"><span>Сейчас играет</span><button id="nsX" title="Скрыть">✕</button></div><div class="ns-empty">Ничего не играет.<br>Выбери трек слева или на главной.</div>`; $('nsX').onclick = toggleNow; return; }
  const ctx = S.ctxName || ({ sc: 'SoundCloud', sp: 'Spotify', file: 'Мои файлы' }[t.src] || 'FLEAM');
  const nx = S.queue.slice(S.qi + 1, S.qi + 7);
  el.innerHTML = `<div class="ns-h"><span class="nt">${esc(ctx)}</span><button id="nsX" title="Скрыть">✕</button></div>
    <img class="ns-cover" id="nsCover" src="${esc(t.cover || 'img/cover.svg')}" alt="">
    <div class="ns-t"><div><b class="nt">${esc(t.title)}</b><small class="nt">${esc(t.artist || '')}</small></div><button class="ic${isLiked(t) ? ' on' : ''}" data-like="${esc(keyOf(t))}" id="nsLike" title="В любимое"></button></div>
    <div class="ns-box ns-lyr hide" id="nsLyr"><h4>Текст <small>нажми на строку — перемотка</small><span class="lyr-off" hidden><button data-lo="-0.5" title="Текст спешит — сдвинуть позже">−</button><b>0.0 с</b><button data-lo="0.5" title="Текст опаздывает — сдвинуть раньше">+</button></span></h4><div class="lyr"></div></div>
    <div class="ns-box"><h4>Далее в очереди <a id="nsQ">Открыть очередь</a></h4>${nx.length ? nx.map((q, k) => `<div class="ns-q" data-qi="${S.qi + 1 + k}"><img src="${esc(q.cover || 'img/cover.svg')}" alt="" loading="lazy"><div><b class="nt">${esc(q.title)}</b><small class="nt">${esc(q.artist || '')}</small></div></div>`).join('') : '<div class="sub" style="font-size:13px">Очередь пуста</div>'}</div>`;
  $('nsX').onclick = toggleNow; $('nsQ').onclick = () => document.body.classList.add('q-open');
  $('nsCover').onclick = () => npOpen(true);
  $('nsLike').onclick = () => { toggleLike(t); renderNow(); };
  if ($('nsSrc')) $('nsSrc').onclick = () => PW.open(t.id);
  el.querySelectorAll('[data-qi]').forEach(q => q.onclick = () => loadAt(+q.dataset.qi, true));
  if (typeof LYR !== 'undefined' && LYR && LYR.key === keyOf(t)) lyrRender();
}
function toggleNow() { S.set.nowSide = S.set.nowSide === false; document.body.classList.toggle('no-now', S.set.nowSide === false); saveSet(); }
function renderQueue() {
  setTimeout(renderNow, 0);
  const el = $('qList');
  // длинная очередь (тысячи треков) — показываем окно вокруг текущего, а не всё сразу
  const qa = Math.max(0, S.qi - 30), qb = Math.min(S.queue.length, Math.max(S.qi, 0) + 200);
  el.innerHTML = (qa ? `<div class="sub q-more">… ещё ${qa} выше</div>` : '') + S.queue.slice(qa, qb).map((t, j) => { const i = qa + j; return `<div class="tr${i === S.qi ? ' cur' : ''}" data-i="${i}" data-key="${esc(keyOf(t))}"><img src="${esc(t.cover || 'img/cover.svg')}" alt=""><div><b>${esc(t.title)}</b><small>${esc(t.artist || '')}</small></div><button class="ic" data-rm title="Убрать">✕</button></div>`; }).join('') + (qb < S.queue.length ? `<div class="sub q-more">… и ещё ${S.queue.length - qb}</div>` : '') || '<div class="empty">Очередь пуста</div>';
  el.onclick = e => {
    const row = e.target.closest('[data-i]'); if (!row) return; const i = +row.dataset.i;
    if (e.target.closest('[data-rm]')) { S.queue.splice(i, 1); if (i < S.qi) S.qi--; else if (i === S.qi) { if (S.queue.length) loadAt(S.qi, S.playing); else { E[S.engine] && E[S.engine].stop(); S.cur = null; } } saveQueue(); return renderQueue(); }
    loadAt(i, true);
  };
}

/* ======================= СТРАНИЦЫ ======================= */
const NAV = { back: [], fwd: [], cur: null };
function go(page, arg, how) {
  const key = { page, arg };
  if (how !== 'hist' && NAV.cur && !(NAV.cur.page === page && NAV.cur.arg === arg)) { NAV.back.push(NAV.cur); if (NAV.back.length > 50) NAV.back.shift(); NAV.fwd = []; }
  NAV.cur = key; navBtns();
  S.page = page; if (page === 'playlist') S.plId = arg;
  if ($('tbHome')) $('tbHome').classList.toggle('on', page === 'home');
  document.querySelectorAll('.page').forEach(p => p.classList.toggle('on', p.dataset.page === page));
  document.querySelectorAll('.side nav a').forEach(a => a.classList.toggle('on', a.dataset.go === page));
  renderSide(); renderPage();
  $('main').scrollTop = 0;
}
document.querySelector('.side nav').addEventListener('click', e => { const a = e.target.closest('[data-go]'); if (a) go(a.dataset.go); });
const P = sel => document.querySelector(`.page[data-page="${sel}"]`);
function listPage(el, title, sub, list, ctx, cover) {
  const pl = ctx.startsWith('pl:') ? S.lib.playlists.find(p => 'pl:' + p.id === ctx) : null;
  const owner = pl && pl.src ? SRC_NAME[pl.src] : (S.gh ? S.gh.login : 'FLEAM');
  const total = list.reduce((a, t) => a + (t.dur || 0), 0);
  el.innerHTML = `<div class="pl-hero"><div class="pl-cover">${cover}</div><div class="pl-meta"><small class="k">${esc(sub)}</small><h1 class="pl-title ${pl ? 'nt' : ''}">${esc(title)}</h1>
      <div class="sub"><b class="nt">${esc(owner)}</b> · ${trk(list.length)}${total ? ' · ' + Math.round(total / 60) + ' мин' : ''}</div></div></div>
    <div class="pl-actions btns"><button class="pl-play" data-a="play" title="Слушать"><img src="img/ic/g-play.svg" alt=""></button><button class="ic pl-ic" data-a="shuf" title="Перемешать"><img src="img/ic/g-shuffle.svg" alt=""></button>${pl ? '<button class="ic pl-ic" data-a="more" title="Ещё"><svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg></button>' : ''}</div>
    ${list.length ? '<div class="tr-head"><span>#</span><span></span><span>Название</span><span></span><span></span></div>' : ''}
    <div class="tracks" id="lst">${list.map((t, i) => trackRow(t, i, ctx)).join('') || '<div class="empty">Пока пусто — добавляй треки через «Поиск» (кнопка ⋯ или ♥)</div>'}</div>`;
  bindList(el.querySelector('.tracks'), list, ctx);
  const ren = () => plDialog('Изменить плейлист', pl, (n, img) => { pl.name = n; pl.img = img; pl.updated = Date.now(); saveLib(); renderPage(); renderSide(); });
  const setCv = async () => { const d = await pickCover(); if (d) { pl.img = d; pl.updated = Date.now(); saveLib(); renderPage(); renderSide(); toast('Обложка поставлена'); } };
  const del = () => { if (confirm(`Удалить плейлист «${pl.name}»?`)) { S.lib.playlists = S.lib.playlists.filter(p => p !== pl); saveLib(); go('home'); } };
  el.querySelector('.pl-actions').onclick = e => {
    const a = e.target.closest('[data-a]'); if (!a) return;
    if (a.dataset.a === 'play' || a.dataset.a === 'shuf') S.ctxName = title;
    if (a.dataset.a === 'play') playList(list); if (a.dataset.a === 'shuf') playList(list, 0, true);
    if (a.dataset.a === 'ren') ren(); if (a.dataset.a === 'del') del();
    if (a.dataset.a === 'more') { const r = a.getBoundingClientRect(); menu(r.left, r.bottom + 6, [{ label: '✎ Название и обложка', fn: ren }, { label: '🖼 Сменить обложку', fn: setCv }, { label: '🎨 Обложка: коллаж из треков', fn: () => genCover(pl, 'collage') }, { label: '🎨 Обложка: фирменная', fn: () => genCover(pl, 'brand') }, { label: '🎨 Обложка: градиент', fn: () => genCover(pl, 'grad') }, ...(pl.img ? [{ label: '✕ Убрать свою обложку', fn: () => { pl.img = ''; saveLib(); renderPage(); renderSide(); } }] : []), { label: '🗑 Удалить плейлист', fn: del }]); }
  };
  markCurrent();
}
function renderPage() {
  const p = S.page;
  if (p === 'home') renderHome();
  if (p === 'search') renderSearchHint();
  if (p === 'likes') { listPage(P('likes'), 'Любимые треки', 'Плейлист', S.lib.likes, 'likes', '<img class="pl-ic-big" src="img/ic/g-heart.svg" alt="">'); P('likes').querySelector('.pl-cover').classList.add('liked'); }
  if (p === 'history') listPage(P('history'), 'История', 'Недавно играло', S.lib.history, 'history', '<img class="pl-ic-big" src="img/ic/g-clock.svg" alt="">');
  if (p === 'playlist') {
    const pl = S.lib.playlists.find(x => x.id === S.plId); if (!pl) return go('home');
    const cv = pl.img ? `<img src="${pl.img}" alt="">` : pl.tracks.length >= 4 ? pl.tracks.slice(0, 4).map(t => `<img src="${esc(t.cover || 'img/cover.svg')}" alt="">`).join('') : pl.tracks[0] ? `<img src="${esc(pl.tracks[0].cover || 'img/cover.svg')}" alt="">` : '♫';
    listPage(P('playlist'), pl.name, pl.src ? 'Плейлист · ' + SRC_NAME[pl.src] : 'Плейлист', pl.tracks, 'pl:' + pl.id, cv);
    const pc = P('playlist').querySelector('.pl-cover');
    if (pl.tracks.length >= 4 && !pl.img) pc.classList.add('grid');
    if (!pl.src) { pc.classList.add('editable'); pc.title = 'Сменить обложку'; pc.onclick = async () => { const d = await pickCover(); if (d) { pl.img = d; pl.updated = Date.now(); saveLib(); renderPage(); renderSide(); } }; }
  }
  if (p === 'scpl') renderScPl();
  if (p === 'radio') renderRadio();
  if (p === 'wrapped') renderWrapped();
  if (p === 'profile') renderProfile();
  if (p === 'accts') renderAccts();
  if (p === 'lib') renderLib();
  if (p === 'jam') renderJam();
  if (p === 'friends') renderFriends();
  if (p === 'ach') renderAch();
  if (p === 'stats') renderStats();
  if (p === 'settings') renderSettings();
}

// плейлист SoundCloud из поиска: можно слушать сразу и сохранить себе в медиатеку
async function loadScPl(url) {
  if (/^ytpl:/.test(url)) {
    const r = PW.ytPlaylist ? await PW.ytPlaylist('https://music.youtube.com/playlist?list=' + url.slice(5)).catch(() => null) : null;
    if (!S.scpl || S.scpl.meta.url !== url) return;
    S.scpl.data = r && r.ok ? { tracks: r.items.map(x => ({ src: 'yt', url: 'https://music.youtube.com/watch?v=' + x.id, title: x.title, artist: x.channel || '', cover: x.cover || `https://i.ytimg.com/vi/${x.id}/hqdefault.jpg`, dur: x.dur || 0 })).filter(recOkLite) } : { error: (r && r.error) || 'err', tracks: [] };
    if (S.page === 'scpl') renderScPl(); return;
  }
  const r = await PW.scPlaylist(url);
  if (!S.scpl || S.scpl.meta.url !== url) return;
  S.scpl.data = r && !r.error ? r : { error: (r && r.error) || 'err', tracks: [] };
  if (S.page === 'scpl') renderScPl();
}
function renderScPl() {
  const el = P('scpl'), st = S.scpl; if (!st) return go('search');
  const m = st.meta, d = st.data;
  const list = d && d.tracks ? d.tracks.map(t => ({ src: t.src || (/youtube\.com\/watch/.test(t.url) ? 'yt' : 'sc'), id: t.url, title: t.title, artist: t.artist, cover: t.cover, dur: t.dur })) : [];
  const cov = m.cover || (list[0] && list[0].cover);
  const isYt = /^ytpl:/.test(m.url);
  listPage(el, m.title, /^(mix|mood):/.test(m.url) ? 'Микс · FLEAM' : isYt ? 'YouTube Music' : 'Плейлист · SoundCloud', list, 'scpl', cov ? `<img src="${esc(cov)}" alt="">` : '♫');
  const ow = el.querySelector('.pl-meta .sub b'); if (ow) ow.textContent = m.artist;
  const lstEl = el.querySelector('.tracks');
  if (!d) lstEl.innerHTML = skel(8);
  else if (d.error) lstEl.innerHTML = `<div class="empty">${isYt ? 'YouTube не отдал плейлист' + (d.error === 'private' ? ' — он закрытый' : '') : d.error === 'hidden' ? 'В этом плейлисте только треки Go+ или закрытые — их нельзя слушать' : 'SoundCloud не отдал плейлист'}. <a id="scplRetry" style="text-decoration:underline;cursor:pointer">Ещё раз</a></div>`;
  if ($('scplRetry')) $('scplRetry').onclick = () => { st.data = null; renderScPl(); loadScPl(m.url); };
  const saved = S.lib.playlists.some(p => p.origin === 'scpl:' + m.url);
  const acts = el.querySelector('.pl-actions');
  acts.insertAdjacentHTML('beforeend', `<button class="btn sm ${saved ? 'ghost' : ''}" id="scplSave" ${!list.length ? 'disabled' : ''}>${saved ? '✔ В медиатеке' : '＋ В медиатеку'}</button>${d && d.hidden ? `<small class="sub">${d.hidden} ${plural(d.hidden, 'трек скрыт', 'трека скрыто', 'треков скрыто')} — на SoundCloud там только 30 секунд</small>` : ''}`);
  acts.onclick = e => { const a = e.target.closest('[data-a]'); if (!a || !list.length) return; S.ctxName = m.title; if (a.dataset.a === 'play') playList(list); if (a.dataset.a === 'shuf') playList(list, 0, true); };
  if (/^(mix|mood):/.test(m.url) && list.length) {
    lstEl.insertAdjacentHTML('afterend', '<div class="mix-more" id="mixMore"><i></i>Подбираю ещё под твой вкус…</div>');
    const mm = $('mixMore'), io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) mixMore(m.url); }, { rootMargin: '400px' });
    io.observe(mm); el._io && el._io.disconnect(); el._io = io;
  }
  $('scplSave').onclick = () => { if (!list.length) return; const pl = upsertPl('scpl:' + m.url, m.title, list, isYt ? 'yt' : 'sc', m.cover); saveLib(); renderSide(); toast('✔ Плейлист сохранён', true); go('playlist', pl.id); };
}
/* ---- жанры: учимся по SoundCloud, какие жанры ты слушаешь, и подбираем новое в них и в соседних ---- */
const GENRE = {
  map: (() => { try { return JSON.parse(localStorage.getItem('pw_genres') || '{}') || {}; } catch { return {}; } })(), t: 0,
  norm(g) {
    g = String(g || '').toLowerCase().replace(/[^\p{L}\p{N}&+ -]/gu, ' ').replace(/\s+/g, ' ').trim();
    if (!g || g.length < 2 || /^(other|none|music|misc|unknown|original|remix|beat|beats|free|new|rap music)$/.test(g)) return '';
    const al = [[/phonk/, 'phonk'], [/drill/, 'drill'], [/trap/, 'trap'], [/hip ?hop|rap/, 'hip-hop'], [/lo ?-?fi|chillhop/, 'lofi'], [/drum ?(&|and|n) ?bass|dnb|jungle/, 'drum & bass'], [/dubstep|riddim/, 'dubstep'],
      [/deep house/, 'deep house'], [/techno/, 'techno'], [/house/, 'house'], [/edm|electro|electronic|dance/, 'electronic'], [/hyperpop|digicore/, 'hyperpop'], [/r ?& ?b|rnb|soul/, 'r&b'], [/k-?pop/, 'k-pop'],
      [/j-?pop|anime|j-?rock|vocaloid/, 'anime'], [/metal/, 'metal'], [/punk/, 'punk'], [/indie/, 'indie'], [/rock|alternative/, 'rock'], [/pop/, 'pop'], [/ambient/, 'ambient'], [/jazz/, 'jazz'], [/classical|orchestra/, 'classical'],
      [/reggae|dancehall/, 'reggae'], [/latin|reggaeton/, 'latin'], [/russian|рус/, 'russian rap'], [/breakcore/, 'breakcore'], [/synthwave|retrowave|outrun/, 'synthwave'], [/slowed|reverb/, 'slowed']];
    for (const [re, v] of al) if (re.test(g)) return v;
    return g.length <= 24 ? g : '';
  },
  set(id, g) { g = this.norm(g); if (!g || this.map[id] === g) return; this.map[id] = g; clearTimeout(this.t); this.t = setTimeout(() => { try { const k = Object.keys(this.map); if (k.length > 6000) for (const x of k.slice(0, k.length - 6000)) delete this.map[x]; localStorage.setItem('pw_genres', JSON.stringify(this.map)); } catch {} }, 1500); },
  learn(items) { for (const x of items || []) if (x && x.url && x.genre) this.set(x.url, x.genre); },
  of: t => t ? GENRE.map[t.id] || '' : '',
  // твой вкус: жанры с весом (сколько слушал + лайки + недавнее)
  profile() {
    const w = {}, add = (t, v) => { const g = this.of(t); if (g) w[g] = (w[g] || 0) + v; };
    for (const p of Object.values(S.lib.plays || {})) if (p && p.t) add(p.t, Math.min(30, (p.ms || 0) / 60000));
    S.lib.likes.forEach(t => add(t, 3)); S.lib.history.slice(0, 80).forEach(t => add(t, 1));
    for (const t of S.lib.dislikes) add(t, -4);
    return Object.entries(w).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  },
};
// соседние жанры: куда «расширять» вкус, чтобы приходило новое, а не только то, что уже слушал
const NEAR = { phonk: ['drift phonk', 'memphis rap', 'trap', 'wave'], trap: ['drill', 'phonk', 'hip-hop', 'rage'], drill: ['uk drill', 'trap', 'grime'], 'hip-hop': ['trap', 'boom bap', 'lofi', 'r&b'], 'russian rap': ['hip-hop', 'trap', 'phonk'],
  lofi: ['chillhop', 'jazz hop', 'ambient', 'r&b'], electronic: ['house', 'techno', 'drum & bass', 'synthwave'], house: ['deep house', 'tech house', 'electronic', 'disco'], 'deep house': ['house', 'melodic techno', 'lofi house'],
  techno: ['melodic techno', 'house', 'hard techno'], 'drum & bass': ['liquid dnb', 'jungle', 'breakcore', 'dubstep'], dubstep: ['riddim', 'drum & bass', 'trap'], hyperpop: ['digicore', 'pop', 'breakcore'], breakcore: ['drum & bass', 'hyperpop', 'jungle'],
  'r&b': ['soul', 'pop', 'hip-hop', 'lofi'], pop: ['indie pop', 'dance pop', 'r&b', 'k-pop'], 'k-pop': ['pop', 'j-pop', 'dance pop'], anime: ['j-pop', 'j-rock', 'vocaloid', 'city pop'],
  rock: ['indie', 'alternative', 'punk', 'metal'], metal: ['metalcore', 'rock', 'hardcore'], punk: ['pop punk', 'rock', 'hardcore'], indie: ['indie pop', 'rock', 'dream pop'],
  ambient: ['lofi', 'chillout', 'downtempo'], jazz: ['jazz hop', 'soul', 'lofi'], synthwave: ['retrowave', 'electronic', 'darkwave'], slowed: ['phonk', 'r&b', 'lofi'], latin: ['reggaeton', 'pop', 'dancehall'], reggae: ['dancehall', 'latin'], classical: ['ambient', 'piano', 'soundtrack'] };
// настроения и время суток
const MOODS = [
  { k: 'morning', name: 'Утро', ic: '☀', q: 'chill morning', tags: ['chill', 'acoustic', 'lofi'] },
  { k: 'focus', name: 'Фокус', ic: '🎧', q: 'focus study', tags: ['lofi', 'ambient', 'chillhop'] },
  { k: 'gym', name: 'Тренировка', ic: '💪', q: 'workout', tags: ['phonk', 'trap', 'drum & bass'] },
  { k: 'drive', name: 'Драйв', ic: '🚗', q: 'night drive', tags: ['phonk', 'synthwave', 'house'] },
  { k: 'party', name: 'Вечеринка', ic: '🎉', q: 'party', tags: ['house', 'electronic', 'pop'] },
  { k: 'sad', name: 'Грусть', ic: '🌧', q: 'sad', tags: ['slowed', 'r&b', 'indie'] },
  { k: 'night', name: 'Ночь', ic: '🌙', q: 'late night', tags: ['ambient', 'lofi', 'r&b'] },
];
const moodNow = () => { const h = new Date().getHours(); return h < 6 ? 'night' : h < 11 ? 'morning' : h < 17 ? 'focus' : h < 22 ? 'drive' : 'night'; };
const gTitle = g => g.replace(/(^|[\s-])\p{L}/gu, m => m.toUpperCase()).replace('Lofi', 'Lo-fi').replace('R&b', 'R&B').replace('Edm', 'EDM').replace('Dnb', 'DnB');
async function genreTracks(tag, q, n = 50) { try { const r = await PW.scGenre(tag, q, n); GENRE.learn((r && r.items) || []); return ((r && r.items) || []).map(scT).filter(recOk); } catch { return []; } }
// микс: новое из жанра (популярное и свежее вперемешку) + похожее на твои треки этого жанра, без того, что ты уже слышал
async function buildGenreMix(g, known) {
  const seeds = shuffled(myPool().filter(t => GENRE.of(t) === g)).slice(0, 3), rel = [];
  for (const sd of seeds) rel.push(...(await relatedOf(sd, 12)).slice(0, 8));
  const fresh = await genreTracks(g, g, 60);
  const hits = new Map(); rel.forEach(t => hits.set(keyOf(t), (hits.get(keyOf(t)) || 0) + 1.5));
  const pool = notDisliked(uniqT([...rel, ...fresh])).filter(t => !known.has(keyOf(t)));
  return rankRec(pool, hits).slice(0, 35);
}
async function buildMoodMix(m) {
  const top = GENRE.profile().map(x => x[0]), known = new Set([...myPool(), ...S.lib.history].map(keyOf));
  // настроение + твои любимые жанры, если они подходят под настроение; иначе — жанры настроения
  const tags = [...m.tags.filter(t => top.includes(t)), ...m.tags].slice(0, 3), out = [];
  for (const t of uniqStr(tags)) out.push(...(await genreTracks(t, m.q + ' ' + t, 40)).slice(0, 20));
  if (top[0] && !m.tags.includes(top[0])) out.push(...(await genreTracks(top[0], m.q + ' ' + top[0], 30)).slice(0, 12));
  return rankRec(notDisliked(uniqT(out)).filter(t => !known.has(keyOf(t)))).slice(0, 40);
}
const uniqStr = a => [...new Set(a)];
async function openMoodMix(k) {
  const m = MOODS.find(x => x.k === k); if (!m) return;
  const key = 'mood-' + k + '-' + dayKey(); let list = (MIX.data[key] && MIX.data[key].tracks) || null;
  if (!list) { toast(m.ic + ' Собираю «' + m.name + '»…', true); list = (await buildMoodMix(m)).map(slim); if (!list.length) return toast('SoundCloud не ответил — попробуй ещё раз', true);
    for (const x of Object.keys(MIX.data)) if (x.startsWith('mood-' + k + '-')) delete MIX.data[x];
    MIX.data[key] = { key: dayKey(), tracks: list }; try { localStorage.setItem('pw_mixes', JSON.stringify(MIX.data)); } catch {} }
  S.scpl = { meta: { title: m.ic + ' ' + m.name, artist: 'FLEAM · под настроение, новое для тебя', cover: '', url: 'mood:' + k }, data: { tracks: list.map(t => ({ src: t.src, url: t.id, title: t.title, artist: t.artist, cover: t.cover, dur: t.dur })) } };
  go('scpl', 'mood:' + k);
}
// тихо узнаём жанры треков из медиатеки (по чуть-чуть), чтобы миксы по жанрам появились быстрее
async function genreWarmup() {
  if (!PW.scCheck) return;
  const need = uniqT([...topPlayed(30), ...S.lib.likes, ...S.lib.history.slice(0, 40)]).filter(t => t.src === 'sc' && !GENRE.map[t.id]).slice(0, 25);
  for (const t of need) { const r = await PW.scCheck(t.id).catch(() => ({ status: 'net' })); if (!r || r.status === 'net') break; if (r.genre) GENRE.set(t.id, r.genre); else GENRE.map[t.id] = GENRE.map[t.id] || ''; await new Promise(z => setTimeout(z, 350)); }
}
setTimeout(genreWarmup, 20000);
/* ---- миксы: собираются из того, что ты слушаешь чаще всего, + похожие треки SoundCloud ---- */
const MIX = { data: (() => { try { const d = JSON.parse(localStorage.getItem('pw_mixes') || '{}') || {}; return d.v === 3 ? d : { v: 3 }; } catch { return { v: 3 }; } })(), busy: false };
const dayKey = () => new Date().toISOString().slice(0, 10);
const weekKey = () => { const d = new Date(), j = new Date(d.getFullYear(), 0, 1); return d.getFullYear() + '-w' + Math.ceil(((d - j) / 864e5 + j.getDay() + 1) / 7); };
const shuffled = a => { a = a.slice(); for (let k = a.length - 1; k > 0; k--) { const j = Math.floor(Math.random() * (k + 1)); [a[k], a[j]] = [a[j], a[k]]; } return a; };
const uniqT = a => { const m = new Map(); for (const t of a) if (t && !m.has(keyOf(t))) m.set(keyOf(t), t); return [...m.values()]; };
const MIX_TAG = /(?<![\p{L}\p{N}])(remix|rmx|re-?mix|hard\s*(style|tek|track|trek|techno|bass)|hardtrack|phonk|speed\s*up|sped\s*up|spedup|slowed|reverb|nightcore|bass\s*boost(ed)?|8d|tiktok|tik\s*tok|edit|mix|version|cover|remake|bootleg|flip|vip|extended|radio|mashup|mash-?up|instrumental|acapella|live|prod\.?[^)\]]*|feat\.?[^)\]]*|ft\.?[^)\]]*|ремикс|хардстайл|хардтек|спид\s*ап|замедл\w*|версия|кавер)(?![\p{L}\p{N}])/giu;
function baseOf(t) {
  let x = String((t && t.title) || '').toLowerCase().replace(/ё/g, 'е');
  x = x.replace(/[([{【][^)\]}】]*[)\]}】]/g, ' ');                       // всё в скобках: (Hardstyle Remix), [Sped Up]
  const m = /^(.{1,60}?)\s+[-–—|]\s+(.+)$/.exec(x); if (m) x = m[2];            // «Артист - Песня» → «Песня»
  x = x.replace(MIX_TAG, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  return x.length >= 3 ? 'b:' + x : '';
}
// в одном миксе — одна версия песни и не больше трёх треков одного артиста подряд-по-миксу
function deRep(list, seen) {
  const out = [], art = new Map(); seen = seen || new Set();
  for (const t of list) { if (!t) continue; const k = keyOf(t), b = baseOf(t);
    if (seen.has(k) || (b && seen.has(b))) continue;
    const a = String(t.artist || '').toLowerCase(); if (a && (art.get(a) || 0) >= 4) continue;
    seen.add(k); if (b) seen.add(b); if (a) art.set(a, (art.get(a) || 0) + 1); out.push(t); }
  return out;
}
const seenOf = list => { const s = new Set(); for (const t of list) if (t) { s.add(keyOf(t)); const b = baseOf(t); if (b) s.add(b); } return s; };
const isScT = t => t && (t.src === 'sc' || t.src === 'yt');   // треки, от которых можно искать похожие
function topPlayed(n) { return Object.values(S.lib.plays || {}).filter(p => p && p.t && (p.t.src === 'sc' || p.t.src === 'yt') && p.ms > 20000).sort((a, b) => b.ms - a.ms).slice(0, n).map(p => p.t); }
function myPool() { return notDisliked(uniqT([...topPlayed(25), ...S.lib.likes.filter(isScT).slice(0, 40), ...S.lib.history.filter(isScT).slice(0, 25), ...S.lib.playlists.flatMap(p => p.tracks.filter(isScT)).slice(0, 60)])); }
// похожие треки: «радио» YouTube Music по этому треку (лучше всего попадает во вкус); нет YouTube — похожие с SoundCloud
const YTID = ls.get('pw_ytid', {});
async function ytIdOf(t) {
  if (!t) return '';
  if (t.src === 'yt') return E.yt.vid(t);
  const k = keyOf(t); if (YTID[k] !== undefined) return YTID[k];
  if (!PW.ytSearch) return '';
  let r = null; try { r = await PW.ytSearch(((t.artist || '') + ' ' + (t.title || '')).trim().slice(0, 120)); } catch {}
  if (!r || !r.items) return '';                       // нет ответа — в другой раз
  const best = r.items.map(ytT).map(c => [spScore(t, c), c]).sort((a, b) => b[0] - a[0])[0];
  const id = best && best[0] >= .55 ? E.yt.vid(best[1]) : '';
  YTID[k] = id; const ks = Object.keys(YTID); if (ks.length > 3000) delete YTID[ks[0]]; ls.set('pw_ytid', YTID);
  return id;
}
async function relatedOf(t, n) {
  if (PW.ytRelated && t) {
    const id = await ytIdOf(t).catch(() => '');
    if (id) { let r = null; try { r = await PW.ytRelated(id); } catch {}
      const items = ((r && r.items) || []).map(ytT).filter(x => recOkLite(x) && !JUNK_T.test(x.title || '') && !(x.dur && (x.dur < 50 || x.dur > 900)));
      if (items.length >= 5) return items.slice(0, n || 25); }
  }
  if (!t || t.src !== 'sc' || !PW.scRelated) return [];
  try { const r = await PW.scRelated(t.id, n); GENRE.learn((r && r.items) || []); return ((r && r.items) || []).map(scT).filter(recOk); } catch { return []; }
}
const scT = x => ({ src: 'sc', id: x.url, title: x.title, artist: x.artist, cover: x.cover, ...(x.dur ? { dur: x.dur } : {}), ...(x.plays != null ? { plays: x.plays } : {}), ...(x.likes ? { likes: x.likes } : {}), ...(x.ai ? { ai: 1 } : {}), ...(x.genre ? { genre: x.genre } : {}) });
/* ---- качество подборок: без нейросетевой музыки и мусора, сначала то, что ближе к твоему вкусу ---- */
const AI_T = /\b(suno|udio|riffusion|mubert|ai[\s_-]?(music|song|cover|covers|generated|version|remix|vocals?|voice|track|rap|singer|made)|made\s+(with|by)\s+ai|ии[\s-]?(кавер|песня|музыка|версия)|нейро(сет|нк|-?кавер|песн|трек))/i;
const JUNK_T = /\b(type\s?beat|free\s+beat|beat\s+for\s+sale|instrumental\s+for\s+sale|\d+\s*(hour|час)|loop\s+\d|ringtone|рингтон)/i;
function recOk(t) {
  if (!t || t.src !== 'sc') return !!t;
  if (t.ai || AI_T.test(t.title || '') || AI_T.test(t.artist || '') || AI_T.test(t.genre || '')) return false;
  if (JUNK_T.test(t.title || '')) return false;
  if (t.dur && (t.dur < 50 || t.dur > 900)) return false;
  if (t.plays != null && t.plays < 400) return false;            // совсем никем не слушанное — чаще всего мусор
  return true;
}
function tasteNow() {
  const a = {}; const add = (t, v) => { if (t && t.artist) a[t.artist.toLowerCase()] = (a[t.artist.toLowerCase()] || 0) + v; };
  for (const p of Object.values(S.lib.plays || {})) if (p && p.t) add(p.t, Math.min(10, (p.ms || 0) / 120000));
  S.lib.likes.slice(0, 300).forEach(t => add(t, 2)); S.lib.history.slice(0, 60).forEach(t => add(t, .5));
  (S.lib.dislikes || []).forEach(t => add(t, -6));
  for (const [ar, n] of Object.entries(S.lib.skips || {})) a[ar] = (a[ar] || 0) - Math.min(6, n * 1.2);
  const g = new Map(GENRE.profile().slice(0, 8).map(([k, v], i) => [k, 1.6 - i * .15]));
  return { a, g };
}
// hits — сколько «семян» (твоих треков) привели к этому треку: чем больше, тем точнее попадание
function rankRec(list, hits) {
  const T = tasteNow();
  const sc = t => { const pl = t.plays || 0, lk = t.likes || 0, ar = (t.artist || '').toLowerCase(), g = GENRE.norm(t.genre || GENRE.of(t));
    return Math.log10(pl + 30) * .9 + (pl > 0 && lk / pl > .015 ? .4 : 0) + Math.min(2.2, Math.max(-3, (T.a[ar] || 0) * .25)) + (T.g.get(g) || 0) + ((hits && hits.get(keyOf(t))) || 1) * .7 + Math.random() * .55; };
  return list.filter(recOk).map(t => [sc(t), t]).sort((x, y) => y[0] - x[0]).map(x => x[1]);
}
// «MIX 1, MIX 2…» как в SoundCloud: каждый микс — своя компания артистов, которых ты слушаешь, плюс похожие на них
async function buildTasteMixes(known) {
  const T = tasteNow(), low = t => (t.artist || '').toLowerCase();
  const lib = notDisliked(uniqT([...topPlayed(80), ...S.lib.likes.filter(isScT).slice(0, 300), ...S.lib.history.filter(isScT).slice(0, 120)]));
  const byA = new Map(); for (const t of lib) { const a = low(t); if (!a) continue; if (!byA.has(a)) byA.set(a, []); byA.get(a).push(t); }
  const arts = [...byA.keys()].filter(a => (T.a[a] || 0) > 0).sort((x, y) => (T.a[y] || 0) - (T.a[x] || 0)).slice(0, 24);
  const used = new Set(), taken = new Set(), out = [];
  for (const a of arts) {
    if (out.length >= 6) break; if (used.has(a)) continue;
    const seeds = shuffled(byA.get(a)).slice(0, 3), hits = new Map(), all = [];
    for (const sd of seeds) for (const t of await relatedOf(sd, 20)) { const k = keyOf(t); hits.set(k, (hits.get(k) || 0) + 1); all.push(t); }
    if (!all.length) continue;
    const relA = new Set(all.map(low));
    const group = [a, ...arts.filter(b => b !== a && !used.has(b) && relA.has(b))].slice(0, 4); group.forEach(b => used.add(b));
    const mine = shuffled(group.flatMap(b => byA.get(b) || [])).filter(t => !taken.has(keyOf(t))).slice(0, 12);
    const fresh = rankRec(notDisliked(uniqT(all)).filter(t => !known.has(keyOf(t)) && !taken.has(keyOf(t))), hits).slice(0, 26);
    const list = []; for (let k = 0; k < Math.max(fresh.length, mine.length * 2); k++) { if (fresh[k]) list.push(fresh[k]); if (k % 2 === 1 && mine[k >> 1]) list.push(mine[k >> 1]); }
    const fin = uniqT(list).slice(0, 36); if (fin.length < 10) continue;
    fin.forEach(t => taken.add(keyOf(t))); out.push({ tracks: fin.map(slim) });
  }
  return out;
}
// миксы сами обновляются: дневной и «Mix 1…N» — каждые 6 часов, открытия — каждую неделю
const slotKey = () => dayKey() + '-' + Math.floor(new Date().getHours() / 6);
async function buildMixes() {
  if (MIX.busy || !(PW.scRelated || PW.ytRelated)) return;
  const needDay = !MIX.data.daily || MIX.data.daily.key !== slotKey(), needWeek = !MIX.data.weekly || MIX.data.weekly.key !== weekKey();
  const needGen = !MIX.data.genres || MIX.data.genres.key !== dayKey(), needTaste = !MIX.data.taste || MIX.data.taste.key !== slotKey();
  if (!needDay && !needWeek && !needGen && !needTaste) return;
  const pool = myPool(); if (pool.length < 3) return;
  MIX.busy = true;
  try {
    const known = new Set([...pool, ...S.lib.history].map(keyOf));
    // семена — то, что ты реально слушаешь: больше всего наслушанное, свежие лайки и недавнее (а не случайные треки из библиотеки)
    const seedsFrom = n => uniqT([...topPlayed(12), ...S.lib.likes.filter(isScT).slice(0, 12), ...S.lib.history.filter(isScT).slice(0, 10)]).filter(t => !(S.lib.dislikes || []).some(d => keyOf(d) === keyOf(t))).slice(0, n);
    const gather = async (seeds, per) => { const hits = new Map(), all = [];
      for (const sd of seeds) for (const t of (await relatedOf(sd, per))) { const k = keyOf(t); hits.set(k, (hits.get(k) || 0) + 1); all.push(t); }
      return { hits, all: uniqT(all) }; };
    if (needDay) {                         // «Дневной микс»: твоё любимое вперемешку с самым похожим
      const seeds = shuffled(seedsFrom(14)).slice(0, 8), { hits, all } = await gather(seeds, 20);
      const mine = shuffled(uniqT([...topPlayed(20), ...S.lib.likes.filter(isScT).slice(0, 30)])).slice(0, 20);
      const fresh = rankRec(notDisliked(all).filter(t => !known.has(keyOf(t))), hits).slice(0, 24), out = [];
      for (let k = 0; k < Math.max(mine.length, fresh.length); k++) { if (fresh[k]) out.push(fresh[k]); if (mine[k] && k % 2 === 0) out.push(mine[k]); }
      if (out.length) MIX.data.daily = { key: slotKey(), tracks: uniqT(out).slice(0, 40).map(slim) };
    }
    if (needWeek) {                        // «Открытия недели»: только новые для тебя треки, самые близкие к твоему вкусу
      const seeds = shuffled(seedsFrom(20)).slice(0, 12), { hits, all } = await gather(seeds, 25);
      const fresh = rankRec(notDisliked(all).filter(t => !known.has(keyOf(t))), hits).slice(0, 30);
      if (fresh.length) MIX.data.weekly = { key: weekKey(), tracks: fresh.map(slim) };
    }
    if (needTaste) { const list = await buildTasteMixes(known); if (list.length) MIX.data.taste = { key: slotKey(), list }; }
    // миксы по твоим жанрам и «новые вайбы» из соседних жанров — раз в день
    if (PW.scRelated && (!MIX.data.genres || MIX.data.genres.key !== dayKey())) {
      const top = GENRE.profile().slice(0, 5).map(x => x[0]), gm = [];
      for (const g of top) { const tr = await buildGenreMix(g, known); if (tr.length >= 8) gm.push({ g, tracks: tr.map(slim) }); }
      const near = uniqStr(top.flatMap(g => NEAR[g] || [])).filter(g => !top.includes(g)).slice(0, 4), nv = [];
      for (const g of near) nv.push(...rankRec(await genreTracks(g, g, 40)).slice(0, 10));
      MIX.data.genres = { key: dayKey(), list: gm, near: { tags: near, tracks: notDisliked(uniqT(nv)).filter(t => !known.has(keyOf(t))).slice(0, 35).map(slim) } };
    }
    try { localStorage.setItem('pw_mixes', JSON.stringify(MIX.data)); } catch {}
    if (S.page === 'home') renderHome();
  } finally { MIX.busy = false; }
}
const MIXES_BASE = [
  { k: 'daily', lab: 'DAILY', name: 'Дневной микс', d: 'любимое + похожее · обновляется сам', get: () => notDisliked((MIX.data.daily && MIX.data.daily.tracks) || []).filter(recOk) },
  { k: 'weekly', lab: 'DISCOVER', name: 'Открытия недели', d: 'новые треки под твой вкус', get: () => notDisliked((MIX.data.weekly && MIX.data.weekly.tracks) || []).filter(recOk) },
  { k: 'repeat', lab: 'ON REPEAT', name: 'На повторе', d: 'то, что ты слушаешь чаще всего', get: () => notDisliked(topPlayed(30)) },
  { k: 'vibe', lab: 'MY VIBE', name: 'Мой вайб', d: 'лайки и недавнее вперемешку', get: () => shuffled(notDisliked(uniqT([...S.lib.likes, ...S.lib.history.slice(0, 40)]))).slice(0, 60) },
];
// MIX 1…N (по твоим артистам) и жанровые (PHONK, AFRO…) — добавляются, когда FLEAM узнал твой вкус
const MIXES_TASTE = () => ((MIX.data.taste && MIX.data.taste.list) || []).map((x, i) => ({ k: 't:' + i, lab: 'MIX ' + (i + 1), name: 'Mix ' + (i + 1), d: 'твои артисты и похожие на них', get: () => notDisliked(x.tracks).filter(recOk) }));
const MIXES_GEN = () => {
  const G = MIX.data.genres; if (!G) return [];
  const out = (G.list || []).map(x => ({ k: 'g:' + x.g, lab: gTitle(x.g).toUpperCase(), name: gTitle(x.g) + ' Mix', d: 'новое и похожее в твоём жанре', get: () => notDisliked(x.tracks).filter(recOk) }));
  if (G.near && G.near.tracks && G.near.tracks.length >= 8) out.push({ k: 'near', lab: 'NEW VIBES', name: 'Новые вайбы', d: G.near.tags.map(gTitle).join(' · '), get: () => notDisliked(G.near.tracks).filter(recOk) });
  return out;
};
const MIXES_YT = () => { const Y = MIX.data.yt; if (!Y) return []; const out = [];
  // 3.6.4: без названий и обложек YouTube — свои номера, обложку рисует FLEAM
  let n = 0;
  (Y.mixes || []).forEach((m, i) => { if (m.tracks && m.tracks.length >= 5) { n++; out.push({ k: 'y:m:' + i, lab: 'DAY ' + n, name: 'Микс дня ' + n, d: 'подборка под твой вкус', get: () => notDisliked(m.tracks).filter(recOkLite) }); } });
  if (Y.recs && Y.recs.length >= 6) out.push({ k: 'y:recs', lab: 'WEEKLY', name: 'Недельный микс', d: 'новое под твой вкус', get: () => notDisliked(Y.recs).filter(recOkLite) });
  if (Y.liked && Y.liked.length >= 6) out.push({ k: 'y:liked', lab: 'SUPERMIX', name: 'Супермикс', d: 'твоё любимое вперемешку', get: () => shuffled(notDisliked(Y.liked)).slice(0, 80) });
  return out; };
Object.defineProperty(window, 'MIXES', { get: () => [...MIXES_TASTE(), ...MIXES_YT(), ...MIXES_GEN(), ...MIXES_BASE], configurable: true });
function openMix(k, play) {
  const m = MIXES.find(x => x.k === k); if (!m) return;
  const list = deRep(m.get().filter(t => t && (t.src === 'sc' || t.src === 'file' || t.src === 'yt')));
  if (!list.length) return toast(k === 'daily' || k === 'weekly' ? 'Микс соберётся, когда послушаешь пару треков' : 'Здесь пока пусто', true);
  if (play) { S.ctxName = m.name; S.mixPending = 'mix:' + k; return playList(list, 0, k === 'vibe'); }
  S.scpl = { meta: { title: m.name, artist: 'FLEAM · ' + (mixArtists(list).join(', ') || m.d), cover: mixCover(m), url: 'mix:' + k }, data: { tracks: list.map(t => ({ src: t.src, url: t.id, title: t.title, artist: t.artist, cover: t.cover, dur: t.dur })) } };
  go('scpl', 'mix:' + k);
}
const MIX_COL = ['#b7a4ee', '#5f8be6', '#f2a0c8', '#8fdcb5', '#f1d36d', '#f4a273', '#7fd2ea', '#ee7c7c'];
const bigCov = u => (u || '').replace(/-(large|t300x300|t200x200|crop)\./, '-t500x500.');
const mixArtists = list => { const c = new Map(); for (const t of list) { const a = (t.artist || '').trim(); if (a) c.set(a, (c.get(a) || 0) + 1); } return [...c.entries()].sort((x, y) => y[1] - x[1]).slice(0, 4).map(x => x[0]); };
const mixCover = m => { const l = m.get(); const t = l.find(t => t.cover) || null; return t ? bigCov(t.cover) : ''; };
const mixArt = (m, i) => { const u = mixCover(m), col = MIX_COL[i % MIX_COL.length];
  return `<div class="mx" style="--mc:${col}"><i class="mx-l2"></i><i class="mx-l1"></i><div class="mx-f">${u ? `<img src="${esc(u)}" alt="" loading="lazy">` : `<span class="mx-ph"><img src="img/fleam/mark.png" alt=""></span>`}<span class="mx-lab">${esc(m.lab || m.name)}</span></div></div>`; };
setTimeout(buildMixes, 15000); setInterval(buildMixes, 60 * 60e3);
/* ---- главная ---- */
function shelf(title, sub, list, id, nt) {
  return `<h2${nt ? ' class="nt"' : ''}>${esc(title)} ${sub ? `<small>${esc(sub)}</small>` : ''}</h2><div class="shelf" id="${id}">${list.map((t, i) => card(t, i)).join('')}</div>`;
}
// главная как в Spotify: фильтры, быстрые плитки, полки
function plCard(pl, k) {
  return `<div class="card pcard" data-pl="${pl.id}"><div class="cv">${plCover(pl) ? `<img src="${esc(plCover(pl))}" alt="" loading="lazy">` : '<div class="cv-ic"><img src="img/ic/b-playlist.svg" alt=""></div>'}${pl.src ? `<span class="src ${pl.src}">${SRC_NAME[pl.src]}</span>` : ''}<span class="pl" data-playpl>▶</span></div><b class="nt">${esc(pl.name)}</b><small>${trk(pl.tracks.length)}</small></div>`;
}
async function renderHome() {
  const el = P('home'), f = S.homeF || 'all';
  const h = new Date().getHours(), hi = h < 6 ? 'Доброй ночи' : h < 12 ? 'Доброе утро' : h < 18 ? 'Добрый день' : 'Добрый вечер';
  const byF = p => f === 'all' || (f === 'mine' ? !p.src : p.src === f);
  const pls = S.lib.playlists.filter(p => p.tracks.length && byF(p)).sort((a, b) => (b.updated || 0) - (a.updated || 0));
  const recent = S.lib.history.filter(t => f === 'all' || (f === 'mine' ? t.src === 'file' : t.src === f)).slice(0, 14);
  const chips = [['all', 'Все'], ['mine', 'Мои'], ['sc', 'SoundCloud'], ['sp', 'Spotify']];
  // быстрые плитки (до 8): любимое, радио, свежие плейлисты
  const tiles = [];
  if (f === 'all' || f === 'mine') { tiles.push({ k: 'likes', name: 'Любимые треки', cls: 'liked', img: 'img/ic/g-heart.svg' }); tiles.push({ k: 'daily', name: 'Дневной микс', cls: 'radio', img: 'img/fleam/mark.png' }); }
  for (const p of pls) { if (tiles.length >= 8) break; tiles.push({ k: 'pl', id: p.id, name: p.name, img: plCover(p) }); }
  const mixes = MIXES;
  // виджет с часами — на место пустоты: рядом с первой полкой, где мало карточек
  const hwAt = S.set.homeWidget !== true ? '' : pls.length && pls.length <= 4 ? 'pls' : recent.length && recent.length <= 4 ? 'recent' : !recent.length && !pls.length ? 'solo' : '';
  el.innerHTML = `<div class="home-top"><div class="h-chips">${chips.map(([k, t]) => `<button data-hf="${k}" class="${f === k ? 'on' : ''}">${t}</button>`).join('')}</div>
      <h1 class="h-hi">${hi}${S.gh ? ', ' + esc(S.gh.login) : ''}</h1>
      <div class="qtiles">${tiles.map((t, i) => `<div class="qt" data-qt="${i}"><span class="qt-c ${t.cls || ''}">${t.img ? `<img src="${esc(t.img)}" alt="" loading="lazy">` : '♫'}</span><b class="${t.k === 'pl' ? 'nt' : ''}">${esc(t.name)}</b><span class="qt-p">▶</span></div>`).join('')}</div></div>
    ${recent.length ? (hwAt === 'recent' ? `<h2>Продолжить <small>недавно играло</small></h2><div class="pls-row"><div class="shelf" id="shRecent">${recent.map((t, i) => card(t, i)).join('')}</div>${homeWidget()}</div>` : shelf('Продолжить', 'недавно играло', recent, 'shRecent')) : ''}
    ${pls.length ? `<h2>Твои плейлисты <small>${pls.length}</small></h2>${hwAt === 'pls' ? `<div class="pls-row"><div class="shelf" id="shPls">${pls.map(plCard).join('')}</div>${homeWidget()}</div>` : `<div class="shelf" id="shPls">${pls.slice(0, 14).map(plCard).join('')}</div>`}` : ''}
    ${hwAt === 'solo' ? `<div class="pls-row solo">${homeWidget()}</div>` : ''}

    <h2>Миксы для тебя <small>собраны из того, что ты слушаешь</small></h2><div class="shelf" id="shMix">${mixes.map((m, i) => `<div class="card mix" data-mix="${m.k}"><div class="cv">${mixArt(m, i)}<span class="pl" data-playmix>▶</span></div><b class="nt">${esc(mixArtists(m.get()).join(', ') || m.name)}</b><small>${esc(m.name)} · ${esc(m.d)}</small></div>`).join('')}</div>
    ${S.lib.likes.length && (f === 'all') ? shelf('Любимое', trk(S.lib.likes.length), S.lib.likes.slice(0, 14), 'shLikes') : ''}
    ${!S.lib.playlists.some(p => p.src) ? `<h2>Подключи свою музыку</h2><div class="empty">Войди в SoundCloud или Spotify — после закрытия окна входа твои лайки и плейлисты сами появятся здесь.<div class="btns" style="margin-top:12px;justify-content:center"><button class="btn sm ibtn" id="hSpIn"><img src="img/ic/g-spotify.svg" alt="">Войти в Spotify</button><button class="btn sm ibtn" id="hScIn"><img src="img/ic/g-cloud.svg" alt="">Войти в SoundCloud</button><a id="hSc" style="text-decoration:underline;cursor:pointer;align-self:center">Аккаунты</a></div></div>` : ''}`;
  el.querySelector('.h-chips').onclick = e => { const b = e.target.closest('[data-hf]'); if (b) { S.homeF = b.dataset.hf; renderHome(); } };
  el.querySelector('.qtiles').onclick = e => {
    const q = e.target.closest('[data-qt]'); if (!q) return; const t = tiles[+q.dataset.qt]; const play = !!e.target.closest('.qt-p');
    if (t.k === 'likes') { if (play) { S.ctxName = 'Любимые треки'; playList(S.lib.likes); } else go('likes'); }
    else if (t.k === 'daily') openMix('daily', play);
    else { const pl = S.lib.playlists.find(p => p.id === t.id); if (!pl) return; if (play) { S.ctxName = pl.name; playList(pl.tracks); } else go('playlist', pl.id); }
  };
  if ($('shPls')) $('shPls').onclick = e => { const c = e.target.closest('[data-pl]'); if (!c) return; const pl = S.lib.playlists.find(p => p.id === c.dataset.pl); if (!pl) return; if (e.target.closest('[data-playpl]')) { S.ctxName = pl.name; playList(pl.tracks); } else go('playlist', pl.id); };
  if ($('moods')) $('moods').onclick = e => { const b = e.target.closest('[data-mood]'); if (b) openMoodMix(b.dataset.mood); };
  $('shMix').onclick = e => { const c = e.target.closest('[data-mix]'); if (c) openMix(c.dataset.mix, !!e.target.closest('[data-playmix]')); };
  if ($('hSc')) $('hSc').onclick = () => go('accts');
  if ($('hSpIn')) $('hSpIn').onclick = () => PW.site ? PW.site('sp') : go('accts');
  if ($('hScIn')) $('hScIn').onclick = () => PW.site ? PW.site('sc') : go('accts');
  if ($('hw')) { $('hw').onclick = () => { if (S.cur && S.set.nowSide === false) toggleNow(); else if (!S.cur) openMix('daily', true); }; hwStart(); }
  if (recent.length) bindList($('shRecent'), recent, 'home');
  if ($('shLikes')) bindList($('shLikes'), S.lib.likes.slice(0, 14), 'likes');
  markCurrent();
}

/* ---- виджет на главной: часы, логотип и визуализатор (цвет — от темы, стекла и обложки) ---- */
function homeWidget() {
  HW.sec = -1; HW.now = '';
  return `<div class="hw" id="hw"><div class="hw-top"><div><b class="hw-time" id="hwTime"></b><small class="hw-date" id="hwDate"></small></div><img class="hw-logo" src="img/logo.png" alt="FLEAM"></div>
    <canvas class="hw-viz" id="hwViz"></canvas><div class="hw-now" id="hwNow"></div></div>`;
}
const HW = { raf: 0, last: 0, sm: null, ph: 0, sec: -1, now: '' };
function hwStart() { if (!HW.raf) HW.raf = requestAnimationFrame(hwLoop); }
function hwLoop(ts) {
  HW.raf = 0; const cv = $('hwViz'); if (!cv || !cv.isConnected) return;
  HW.raf = requestAnimationFrame(hwLoop);
  const fps = S.playing ? ((typeof BG !== 'undefined' && BG.soft) || S.set.lite ? 1 : 30) : 1;
  if (document.hidden || ts - HW.last < 1000 / fps) return; const dt = Math.min(.1, (ts - (HW.last || ts)) / 1000); HW.last = ts;
  const vr = cv.getBoundingClientRect(); if (vr.bottom < 0 || vr.top > innerHeight || document.getElementById('flTrack')?.classList.contains('on')) return;   // не видно — не рисуем
  const d = new Date(), sec = d.getSeconds();
  if (sec !== HW.sec) { HW.sec = sec; const lg = { ru: 'ru-RU', en: 'en-GB', uk: 'uk-UA' }[S.set.lang] || 'ru-RU';
    $('hwTime').textContent = d.toLocaleTimeString(lg, { hour: '2-digit', minute: '2-digit' });
    $('hwDate').textContent = d.toLocaleDateString(lg, { weekday: 'long', day: 'numeric', month: 'long' }); }
  const nowTxt = S.cur ? (S.playing ? '▶ ' : '❚❚ ') + S.cur.title + (S.cur.artist ? ' — ' + S.cur.artist : '') : 'Включи что-нибудь — и тут заиграет';
  if (nowTxt !== HW.now) { HW.now = nowTxt; $('hwNow').textContent = nowTxt; }
  const W = cv.clientWidth, H = cv.clientHeight, k = Math.min(devicePixelRatio || 1, 2);
  if (!W || !H) return;
  const sig = S.playing ? '' : W + 'x' + H + (document.documentElement.style.cssText.length) + document.body.className;
  if (!S.playing && sig === HW.sig) return; HW.sig = sig;
  if (cv.width !== Math.round(W * k) || cv.height !== Math.round(H * k)) { cv.width = Math.round(W * k); cv.height = Math.round(H * k); }
  const x = cv.getContext('2d'); x.setTransform(k, 0, 0, k, 0, 0); x.clearRect(0, 0, W, H);
  const N = 64; if (!HW.sm || HW.sm.length !== N) HW.sm = new Float32Array(N);
  let data = window.VIZ && window.VIZ(); if (data) { let mx = 0; for (let j = 0; j < data.length; j += 8) if (data[j] > mx) mx = data[j]; if (mx < 8) data = null; } HW.ph += dt * (S.playing ? 2.2 : .5);
  for (let i = 0; i < N; i++) {
    let v;
    if (data) { const j = Math.floor(Math.pow(i / N, 1.5) * data.length * .6); v = data[j] / 255; }
    else if (S.playing) v = .3 + .35 * Math.abs(Math.sin(HW.ph * 1.3 + i * .16) * Math.sin(HW.ph * .7 + i * .06));
    else v = .05;
    HW.sm[i] = S.playing ? HW.sm[i] + (Math.max(.03, v) - HW.sm[i]) * (data ? .45 : .12) : v;
  }
  // плавные светящиеся волны (как на экране трека): кривые Безье, точка каждые 2px
  const tc = (getComputedStyle(document.documentElement).getPropertyValue('--tc') || '255,255,255').trim();
  const env = t => { const f = t * (N - 1), i0 = Math.floor(f), i1 = Math.min(N - 1, i0 + 1), m = (1 - Math.cos((f - i0) * Math.PI)) / 2; return HW.sm[i0] * (1 - m) + HW.sm[i1] * m; };
  x.globalCompositeOperation = 'lighter'; x.lineJoin = x.lineCap = 'round';
  const mid = H / 2;
  for (const [amp, fr, lw, al] of [[1, 1.1, 2.2, .95], [.75, 1.7, 1.5, .6], [.5, 2.5, 1.1, .4]]) {
    x.beginPath(); let px0 = 0, py0 = mid;
    for (let px = 0; px <= W + 2; px += 2) {
      const t = Math.min(1, px / W), win = Math.pow(Math.sin(Math.PI * t), 1.3);
      const py = mid + Math.sin(t * Math.PI * 2 * fr + HW.ph * (1 + fr * .3)) * (.06 + env(t)) * (H / 2 - 3) * amp * win;
      if (!px) x.moveTo(px, py); else x.quadraticCurveTo(px0, py0, (px0 + px) / 2, (py0 + py) / 2);
      px0 = px; py0 = py;
    }
    x.strokeStyle = `rgba(${tc},${al})`; x.lineWidth = lw; x.shadowColor = `rgba(${tc},.85)`; x.shadowBlur = 10; x.stroke();
  }
  x.globalCompositeOperation = 'source-over'; x.shadowBlur = 0;
}
/* ---- поиск: по своей музыке (мгновенно) + SoundCloud (ссылкой или в окне SoundCloud) ---- */
const isSp = q => /^(https?:\/\/)?(open\.spotify\.com|spotify\.link)\/|^spotify:(track|album|playlist|artist|episode|show):/i.test(q.trim());
const SP_KIND = { track: 'трек', album: 'альбом', playlist: 'плейлист', artist: 'артист', episode: 'подкаст', show: 'подкаст' };
async function spTrack(link) {
  const j = (PW.spOembed ? await PW.spOembed(link) : null) || {};
  const url = j.url || link.trim();
  const kind = (url.match(/open\.spotify\.com\/(?:intl-[a-z-]+\/)?(\w+)\//) || [])[1] || 'track';
  return { src: 'sp', id: url, title: j.title || 'Spotify', artist: kind === 'track' ? 'Spotify' : 'Spotify · ' + (SP_KIND[kind] || kind), cover: j.thumbnail_url || '', kind };
}
const isSc = q => /^(https?:\/\/)?((www|m|on|api)\.)?(soundcloud\.com|snd\.sc)\//i.test(q.trim());
// трек SoundCloud по ссылке: если SoundCloud не отдал название — берём из ссылки, плеер потом подтянет настоящее
async function scTrack(link) {
  const j = await PW.scOembed(link) || {};
  const url = (j.url || link.trim()).replace(/[?#].*$/, '');
  const p = url.replace(/^https?:\/\/[^/]+\//, '').split('/');
  if (j.error || !j.title) {
    const nice = s => decodeURIComponent(s || '').replace(/[-_]+/g, ' ').trim();
    return { src: 'sc', id: url, title: nice(p[p.length - 1]) || 'SoundCloud', artist: nice(p[0]), cover: '', slug: true };
  }
  const author = j.author_name || '';
  return { src: 'sc', id: url, title: (j.title || '').replace(new RegExp(' by ' + author.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$'), ''), artist: author, cover: j.thumbnail_url || '' };
}
// закрыл окно Spotify/SoundCloud после входа — сразу подтягиваем лайки и плейлисты
if (PW.onSiteClosed) PW.onSiteClosed(k => setTimeout(() => k === 'sp' ? spSyncRun(true) : k === 'sc' ? scSyncRun(true) : k === 'yt' ? ytCheck(true) : 0, 400));
// YouTube: вошёл ли ты; «Понравившиеся» и рекомендации → в миксы (раз в день)
async function ytCheck(sync) {
  if (!PW.ytStatus) return; const r = await PW.ytStatus().catch(() => null); const was = S.ytOn; S.ytOn = !!(r && r.login);
  if (S.ytOn !== was && S.page === 'accts') renderPage();
  if (PW.ytWarm) PW.ytWarm().catch(() => {});   // поиск YouTube Music работает и без входа — открываем заранее, первый поиск будет быстрым
  if (S.ytOn && (sync || !MIX.data.yt || MIX.data.yt.key !== dayKey())) ytSyncRun(true);
}
async function ytSyncRun(quiet) {
  if (!PW.ytSync || ytSyncRun.busy) return; ytSyncRun.busy = true;
  if (!quiet) toast('Обновляю миксы…');
  try {
    const r = await PW.ytSync();
    if (!r || r.error) { if (!quiet) toast(r && r.error === 'login' ? 'Сначала войди в YouTube' : 'YouTube не ответил', true); return; }
    const old = MIX.data.yt || {};
    MIX.data.yt = { key: dayKey(), liked: (r.liked || []).map(ytT).map(slim), recs: (r.recs || []).map(ytT).map(slim),
      mixes: (r.mixes && r.mixes.length ? r.mixes.map(m => ({ id: m.id, title: m.title, sub: m.sub, cover: m.cover, tracks: deRep((m.items || []).map(ytT)).map(slim) })) : (old.mixes || [])) };
    try { localStorage.setItem('pw_mixes', JSON.stringify(MIX.data)); } catch {}
    if (S.page === 'home') renderHome();
    if (!quiet) toast('Миксы обновлены ✔');
  } finally { ytSyncRun.busy = false; }
}
setTimeout(() => ytCheck(false), 6000);
const scAdded = [];
if (PW.onScAdd) PW.onScAdd(async (url, mode, title) => {
  const t = isSp(url) ? await spTrack(url) : await scTrack(url);
  // название и артист со страницы Spotify: «Трек - song and lyrics by Артист | Spotify»
  const m = isSp(url) && /^(.+?) - (?:song|single|song and lyrics)[^|]*? by (.+?) \| Spotify$/i.exec(title || '');
  if (m) { t.title = m[1].trim(); t.artist = m[2].trim(); }
  if (!scAdded.some(x => keyOf(x) === keyOf(t))) scAdded.unshift(t);
  if (mode === 'like') { if (!isLiked(t)) toggleLike(t); else toast('♥ Уже в любимом', true); renderSide(); if (S.page === 'search') showSearch($('srchQ').value); return; }
  addToQueue(t); toast('＋ ' + t.title, true);
  if (S.page === 'search') showSearch($('srchQ').value);
});
// все треки библиотеки без повторов
function allTracks() {
  const m = new Map();
  for (const t of [...scAdded, ...S.lib.likes, ...S.lib.playlists.flatMap(p => p.tracks), ...S.lib.history, ...LOCAL]) if (!m.has(keyOf(t))) m.set(keyOf(t), t);
  return [...m.values()];
}
// поиск: сначала мгновенно по своей музыке, затем — по SoundCloud (результаты прямо тут: лайкай, в плейлисты)
const SR = { q: '', items: [], busy: false, more: false, timer: null, err: '' };
const SPR = { q: '', items: [], busy: false, err: '' };
const PLR = { q: '', items: [] };
const GENRES = [['Фонк', '#b3262e'], ['Рэп', '#e1661f'], ['Дрилл', '#4b4fd8'], ['Хип-хоп', '#178a5c'], ['Электроника', '#0a8fb0'], ['Lo-fi', '#7d5aa6'], ['Техно', '#22735d'], ['Хаус', '#3f6f87'],
  ['Поп', '#c92f00'], ['Рок', '#9c2386'], ['R&B', '#c8127e'], ['Джерси клаб', '#d10f52'], ['Ремиксы', '#6e4430'], ['Для сна', '#1b2d5a'], ['Тренировка', '#5c5c5c'], ['Вечеринка', '#9a2385']];
const skel = n => Array.from({ length: n }, () => '<div class="tr skel"><span class="n"></span><i class="sk-img"></i><div><i class="sk-l"></i><i class="sk-s"></i></div><span class="s"></span><span class="acts"></span></div>').join('');
function showSearch(q) {
  const out = $('srchRes'), raw = (q || '').trim(), low = raw.toLowerCase();
  const words = low.split(/\s+/).filter(Boolean);
  const link = isSc(raw) || isSp(raw);
  const mine = (words.length && !link ? allTracks().filter(t => { const h = (t.title + ' ' + (t.artist || '')).toLowerCase(); return words.every(w => h.includes(w)); }) : scAdded).slice(0, 60);
  const online = raw && !link && PW.scSearch;
  const same = SR.q === raw;
  let html = '';
  if (mine.length) html += `<h3 class="sr-h"><img src="img/ic/g-heart.svg" alt="">${words.length && !link ? 'В твоей музыке' : 'Добавлено'} <small>${mine.length}</small></h3><div class="tracks sr-list" id="srMine">${mine.map((t, i) => trackRow(t, i, 'search')).join('')}</div>`;
  if (!mine.length && words.length && !link && !(raw && PW.scSearch)) html += `<div class="sr-none">В твоей музыке нет «${esc(raw)}»</div>`;   // ищем онлайн — эта строка только мешает
  let spHtml = '';
  const ytPlHtml = raw && !link && YTR.q === raw && !YTR.busy && YTR.pls.length ? `<h3 class="sr-h"><img src="img/ic/g-playlist.svg" alt="">Плейлисты и альбомы YouTube Music <small>${YTR.pls.length}</small></h3><div class="shelf sr-pls">${YTR.pls.map((p, i) => `<div class="card pcard" data-ytpl="${i}"><div class="cv">${p.cover ? `<img src="${esc(p.cover)}" alt="" loading="lazy">` : '<div class="cv-ic"><img src="img/ic/b-playlist.svg" alt=""></div>'}</div><b class="nt">${esc(p.title)}</b><small class="nt">${p.type === 'al' ? 'Альбом · ' : ''}${esc(p.sub)}</small></div>`).join('')}</div>` : '';
  const plHtml = raw && !link && PLR.q === raw && PLR.items.length ? `<h3 class="sr-h"><img src="img/ic/g-playlist.svg" alt="">Плейлисты SoundCloud <small>${PLR.items.length}</small></h3><div class="shelf sr-pls">${PLR.items.map((p, i) => `<div class="card pcard" data-scpl="${i}"><div class="cv">${p.cover ? `<img src="${esc(p.cover)}" alt="" loading="lazy">` : '<div class="cv-ic"><img src="img/ic/b-playlist.svg" alt=""></div>'}<span class="src sc">SoundCloud</span></div><b class="nt">${esc(p.title)}</b><small class="nt">${esc(p.artist)} · ${trk(p.count)}</small></div>`).join('')}</div>` : '';
  if (online) {
    // YouTube Music (когда вошёл) и SoundCloud — одним списком: YouTube чуть впереди, одинаковые треки не повторяются
    const yOn = !!(PW.ytSearch && YTR.q === raw), yReady = yOn && !YTR.busy, sReady = same && !SR.busy;
    const L = SRL.list = srRank(raw, searchMix(yReady ? YTR.items : [], sReady && !SR.err ? SR.items : []));
    const ready = L.length > 0, still = (yOn && !yReady) || !sReady;
    if (ready) {
      const top = L[0];
      html += `<div class="sr-top"><div><h3 class="sr-h">Лучший результат</h3><div class="sr-best" id="srBest" data-key="${esc(keyOf(top))}"><img src="${esc(top.cover || 'img/cover.svg')}" alt=""><b class="nt">${esc(top.title)}</b><small><span class="nt">${esc(top.artist || '')}</span></small><button class="pl-play" title="Слушать"><img src="img/ic/g-play.svg" alt=""></button></div></div>
        <div><h3 class="sr-h"><img src="img/ic/g-search.svg" alt="">Треки <small>${L.length}</small></h3><div class="tracks sr-list" id="srTop">${L.slice(1, 5).map((t, i) => trackRow(t, i + 1, 'search')).join('')}</div></div></div>`;
    }
    html += ytPlHtml + plHtml; html += spHtml; spHtml = '';
    html += ready ? (L.length > 5 || still ? `<h3 class="sr-h">Ещё треки ${still ? '<small class="sr-busy">ищу ещё…</small>' : ''}</h3>` : '') : `<h3 class="sr-h"><img src="img/ic/g-search.svg" alt="">Треки ${still ? '<small class="sr-busy">ищу…</small>' : ''}</h3>`;
    html += `<div class="tracks sr-list" id="srSc">${ready ? L.slice(5).map((t, i) => trackRow(t, i + 5, 'search')).join('') + (still ? skel(3) : '') : still ? skel(6) : SR.err ? `<div class="empty">Поиск не ответил — проверь интернет. <a id="srRetry" style="text-decoration:underline;cursor:pointer">Ещё раз</a></div>` : '<div class="empty">Ничего не нашлось</div>'}</div>`;
    if (sReady && SR.items.length >= 25 && !SR.more) html += '<div class="sr-more"><button class="btn ghost sm" id="srMore">Показать ещё</button></div>';
  }
  html += spHtml;
  if (!html.includes('sr-pls') && plHtml) html = html.replace(/(<h3 class="sr-h"><img src="img\/ic\/g-cloud.svg")/, plHtml + '$1');
  if (!raw) html = `<h3 class="sr-h">Обзор всего</h3><div class="genres">${GENRES.map(([g, c], i) => `<button class="genre" data-g="${i}" style="--gc:${c}"><b>${g}</b><img src="img/ic/g-${['playlist', 'radio', 'eq', 'heart', 'theme', 'cloud'][i % 6]}.svg" alt=""></button>`).join('')}</div>` + html;
  out.innerHTML = html || (raw ? `<div class="empty">В твоей музыке не нашлось «${esc(raw)}».</div>` : '');
  out.querySelectorAll('[data-g]').forEach(b => b.onclick = () => { const g = GENRES[+b.dataset.g][0]; $('srchQ').value = g; if ($('tbQ')) $('tbQ').value = g; scSearchRun(g); });
  if ($('srTop')) bindList($('srTop'), SRL.list, 'search');
  if ($('srBest')) $('srBest').onclick = () => { S.ctxName = 'Поиск'; playList(SRL.list, 0); };
  if ($('srMine')) bindList($('srMine'), mine, 'search');
  if ($('srSc') && SRL.list.length) bindList($('srSc'), SRL.list, 'search');
  if ($('srMore')) $('srMore').onclick = () => scSearchRun(raw, true);
  if ($('srRetry')) $('srRetry').onclick = () => scSearchRun(raw);
  if ($('srSp') && SPR.q === raw && !SPR.busy) bindList($('srSp'), SPR.items, 'search');
  out.querySelectorAll('[data-ytpl]').forEach(c => c.onclick = () => { const p = YTR.pls[+c.dataset.ytpl]; if (!p) return; const url = 'ytpl:' + p.id; S.scpl = { meta: { title: p.title, artist: (p.type === 'al' ? 'Альбом · ' : '') + p.sub, cover: p.cover, url }, data: null }; go('scpl', url); loadScPl(url); });
  out.querySelectorAll('[data-scpl]').forEach(c => c.onclick = () => { const p = PLR.items[+c.dataset.scpl]; S.scpl = { meta: p, data: null }; go('scpl', p.url); loadScPl(p.url); });
  if ($('spRetry')) $('spRetry').onclick = () => { SPR.q = ''; spSearchRun(raw); };
  if ($('spLogin')) $('spLogin').onclick = () => PW.site && PW.site('sp');
  markCurrent();
}
async function spSearchRun(q) {
  q = (q || '').trim(); if (!q || !PW.spSearch || isSc(q) || isSp(q) || (SPR.q === q && (SPR.busy || SPR.items.length))) return;
  Object.assign(SPR, { q, busy: true, err: '', items: [] });
  let r; try { r = await PW.spSearch(q); } catch (e) { r = { error: String(e) }; }
  if (SPR.q !== q) return;
  if (r && r.stale) { SPR.q = ''; SPR.busy = false; return; }
  SPR.busy = false; SPR.err = r && r.error ? r.error : '';
  SPR.items = ((r && r.items) || []).map(x => ({ src: 'sp', id: x.url, title: x.title, artist: x.artist || 'Spotify', cover: x.cover, ...(x.dur ? { dur: x.dur } : {}) }));
  if (S.page === 'search') showSearch($('srchQ').value);
}
const YTR = { q: '', busy: false, items: [], pls: [] }, SRL = { list: [] };
const isYtL = v => /^\s*(https?:\/\/)?(www\.|m\.|music\.)?(youtube\.com|youtu\.be)\//i.test(String(v || ''));
// ссылка YouTube в поиске: плейлист/альбом — открываем, видео — включаем
function ytLinkOpen(v) {
  let u; try { u = new URL(/^https?:/i.test(v.trim()) ? v.trim() : 'https://' + v.trim()); } catch { return false; }
  const list = u.searchParams.get('list'), vid = u.searchParams.get('v') || (/youtu\.be$/.test(u.hostname) ? u.pathname.slice(1, 12) : (u.pathname.match(/^\/shorts\/([A-Za-z0-9_-]{11})/) || [])[1]);
  if (vid && /^[A-Za-z0-9_-]{11}$/.test(vid)) { S.ctxName = 'YouTube'; playList([ytT({ id: vid, title: 'YouTube', channel: '' })], 0); return true; }
  if (list && /^[A-Za-z0-9_-]{2,80}$/.test(list)) { const url = 'ytpl:' + list; S.scpl = { meta: { title: 'Плейлист YouTube', artist: 'YouTube Music', cover: '', url }, data: null }; go('scpl', url); loadScPl(url); return true; }
  return false;
}
// порядок выдачи: сначала то, что реально совпадает с запросом (название + артист), ремиксы/slowed — ниже, если их не искали
const srNorm = x => String(x || '').toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
function srRank(q, list) {
  const qn = srNorm(q), qw = qn.split(' ').filter(Boolean); if (!qw.length) return list;
  const qx = EXTRA.test(qn);
  return list.map((t, i) => {
    const ti = srNorm(t.title), ar = srNorm(t.artist), h = ti + ' ' + ar, core = srNorm(String(t.title || '').replace(/\(.*?\)|\[.*?\]/g, ''));
    const cov = qw.filter(w => h.includes(w)).length / qw.length; let sc = cov * 3;
    // запрос — это «артист + название» или само название целиком
    if (h.includes(qn) || (ar + ' ' + ti).includes(qn) || ti === qn || (core && (' ' + qn + ' ').includes(' ' + core + ' ') && (core === qn || qw.some(w => ar.includes(w))))) sc += 1.5;
    if (qw.some(w => ar.includes(w)) && qw.some(w => ti.includes(w))) sc += .5;
    if (!qx && EXTRA.test(ti)) sc -= cov > .99 ? 2 : .6;   // ремикс того, что ищут, — ниже оригинала, но выше совсем другого
    if (t.src === 'yt') sc += .25;
    return { t, sc: sc - i * .015 };
  }).sort((a, b) => b.sc - a.sc).map(x => x.t);
}
// смешиваем выдачу: 2 трека YouTube Music → 1 SoundCloud; один и тот же трек — один раз (берём версию с YouTube)
// одинаковый трек = тот же артист + название + те же пометки (slowed/remix/sped up…): оригинал и его ремикс — разные треки
const EXTRA_G = new RegExp(EXTRA.source, 'g');
const normS = t => { const tl = (t.title || '').toLowerCase(); const tags = [...new Set(tl.match(EXTRA_G) || [])].map(x => x.replace(/\s+/g, '')).sort().join(',');
  return ((t.artist || '').toLowerCase().split(/,|&| x | × | feat| ft\.? /)[0] + '|' + tl.replace(/\(.*?\)|\[.*?\]|official|audio|video|lyrics?|prod\.?.*$/g, '')).replace(/[^\p{L}\p{N}|]+/gu, '') + '|' + tags; };
function searchMix(y, sc) {
  const out = [], seen = new Set(), add = t => { const k = normS(t); if (seen.has(k)) return; seen.add(k); out.push(t); };
  const yk = new Set(y.map(normS)); sc = sc.filter(t => !yk.has(normS(t)));
  let i = 0, j = 0; while (i < y.length || j < sc.length) { if (i < y.length) add(y[i++]); if (i < y.length) add(y[i++]); if (j < sc.length) add(sc[j++]); }
  return out;
}
const ytT = x => ({ src: 'yt', id: 'https://music.youtube.com/watch?v=' + x.id, title: x.title, artist: x.channel || '', cover: x.cover || `https://i.ytimg.com/vi/${x.id}/hqdefault.jpg`, ...(x.dur ? { dur: x.dur } : {}) });
const recOkLite = t => !AI_T.test((t.title || '') + ' ' + (t.artist || ''));
async function ytSearchRun(q) {
  // YouTube Music ищет и без входа в аккаунт
  if (!PW.ytSearch || (YTR.q === q && (YTR.busy || YTR.items.length))) return;
  Object.assign(YTR, { q, busy: true, items: [], pls: [] });
  let r; try { r = await PW.ytSearch(q); } catch { r = null; }
  if (YTR.q !== q) return; YTR.busy = false; YTR.items = ((r && r.items) || []).map(ytT).filter(recOkLite); YTR.pls = ((r && r.pls) || []).filter(p => p && p.id && p.title);
  if (S.page === 'search') showSearch($('srchQ').value);
}
async function scSearchRun(q, more) {
  q = (q || '').trim(); if (!q || !PW.scSearch || isSc(q) || isSp(q)) return;
  if (!more) ytSearchRun(q);
  if (!more && PW.scSearchPl) PW.scSearchPl(q).then(r => { if (SR.q !== q) return; PLR.q = q; PLR.items = (r && r.items) || []; if (S.page === 'search' && !SR.busy) showSearch($('srchQ').value); }).catch(() => {});
  Object.assign(SR, { q, busy: true, more: !!more, err: '' }); if (!more) SR.items = [];
  showSearch($('srchQ').value);
  const r = await PW.scSearch(q, !!more);
  if (SR.q !== q) return;                      // уже ищем другое
  SR.busy = false; SR.err = r && r.error && !(r.items || []).length ? r.error : '';
  SR.items = ((r && r.items) || []).map(t => ({ src: 'sc', id: t.url, title: t.title, artist: t.artist, cover: t.cover, ...(t.dur ? { dur: t.dur } : {}) }));
  GENRE.learn((r && r.items) || []);
  if (S.page === 'search') showSearch($('srchQ').value);
}
function renderSearchHint() {
  $('srchHint').innerHTML = 'Ищу сразу в твоей музыке, на YouTube Music и SoundCloud — треки, плейлисты и альбомы. Ссылку SoundCloud можно просто вставить. <a id="scWin">Открыть SoundCloud ↗</a>';
  $('scWin').onclick = () => PW.site ? PW.site('sc', $('srchQ').value.trim()) : PW.open('https://soundcloud.com/search?q=' + encodeURIComponent($('srchQ').value.trim()));
  showSearch($('srchQ').value);
}
$('srchQ').addEventListener('input', e => {
  const v = e.target.value; clearTimeout(SR.timer);
  if (isSc(v) || isSp(v) || isYtL(v)) return;
  showSearch(v);
  if (v.trim().length >= 2) SR.timer = setTimeout(() => scSearchRun(v), 650);   // пауза в печати — ищем онлайн
});
$('scFind').onclick = () => { const q = $('srchQ').value.trim(); if (PW.scSearch && q && !isSc(q) && !isSp(q)) { clearTimeout(SR.timer); return scSearchRun(q); } if (PW.site) PW.site('sc', q); else PW.open('https://soundcloud.com/search?q=' + encodeURIComponent(q)); };
$('srchForm').addEventListener('submit', async e => {
  e.preventDefault();
  const q = $('srchQ').value.trim(); if (!q) return;
  if (isYtL(q) && ytLinkOpen(q)) { $('srchQ').value = ''; if ($('tbQ')) $('tbQ').value = ''; return; }
  if (isSc(q) || isSp(q)) {
    const out = $('srchRes'); out.innerHTML = '<div class="empty">Ищу…</div>';
    const t = isSp(q) ? await spTrack(q) : await scTrack(q); if (!scAdded.some(x => keyOf(x) === keyOf(t))) scAdded.unshift(t);
    $('srchQ').value = ''; showSearch(''); return;
  }
  clearTimeout(SR.timer); if (PW.scSearch) scSearchRun(q); else $('scFind').click();
});

/* ---- подсказки поиска: как в строке поиска YouTube — печатаешь, снизу варианты; пусто — твои недавние запросы ---- */
const SUG = { box: null, inp: null, items: [], i: -1, n: 0, t: 0, hist: false };
const sugHist = () => (Array.isArray(S.set.srHist) ? S.set.srHist : []).filter(x => typeof x === 'string');
function sugRemember(q) { q = String(q || '').trim(); if (!q || isSc(q) || isSp(q)) return; S.set.srHist = [q, ...sugHist().filter(x => x.toLowerCase() !== q.toLowerCase())].slice(0, 8); saveSet(); }
function sugClose() { clearTimeout(SUG.t); SUG.n++; if (SUG.box) SUG.box.remove(); SUG.box = null; SUG.items = []; SUG.i = -1; }
function sugPick(v) {
  const q = String(v || '').trim(); sugClose(); if (!q) return;
  $('srchQ').value = q; if ($('tbQ')) $('tbQ').value = q;
  if (S.page !== 'search') go('search');
  clearTimeout(SR.timer); sugRemember(q); showSearch(q); scSearchRun(q);
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
}
function sugDraw() {
  const inp = SUG.inp; if (!inp || !SUG.items.length || document.activeElement !== inp) { if (SUG.box) { SUG.box.remove(); SUG.box = null; } return; }
  if (!SUG.box) { SUG.box = document.createElement('div'); SUG.box.className = 'sug'; document.body.appendChild(SUG.box);
    SUG.box.addEventListener('mousedown', e => { e.preventDefault(); const x = e.target.closest('[data-sx]'); if (x && e.target.closest('[data-sdel]')) { S.set.srHist = sugHist().filter(h => h !== SUG.items[+x.dataset.sx]); saveSet(); SUG.items = sugHist(); return sugDraw(); } if (x) sugPick(SUG.items[+x.dataset.sx]); }); }
  const r = (inp.closest('label, form') || inp).getBoundingClientRect();
  Object.assign(SUG.box.style, { left: Math.round(r.left) + 'px', top: Math.round(r.bottom + 6) + 'px', width: Math.round(Math.max(r.width, 260)) + 'px' });
  const q = inp.value.trim().toLowerCase();
  const mark = x => { const i = q ? x.toLowerCase().indexOf(q) : -1; return i < 0 ? `<b>${esc(x)}</b>` : esc(x.slice(0, i + q.length)) + `<b>${esc(x.slice(i + q.length))}</b>`; };
  SUG.box.innerHTML = (SUG.hist ? '<div class="sug-h">Недавние</div>' : '') + SUG.items.map((x, i) => `<div class="sug-i${i === SUG.i ? ' on' : ''}" data-sx="${i}"><img src="img/ic/g-${SUG.hist ? 'clock' : 'search'}.svg" alt=""><span>${mark(x)}</span>${SUG.hist ? '<i data-sdel title="Убрать">✕</i>' : ''}</div>`).join('');
}
async function sugFetch(inp) {
  SUG.inp = inp; const q = inp.value.trim(), my = ++SUG.n;
  if (!q) { SUG.hist = true; SUG.items = sugHist(); SUG.i = -1; return sugDraw(); }
  if (isSc(q) || isSp(q) || isYtL(q)) { SUG.items = []; return sugDraw(); }
  SUG.hist = false;
  let list = PW.ytSuggest ? await PW.ytSuggest(q, (window.I18N && I18N.lang) || 'ru').catch(() => []) : [];
  if (my !== SUG.n || document.activeElement !== inp) return;
  // сверху — твои прошлые запросы, которые начинаются так же
  const mine = sugHist().filter(h => h.toLowerCase().startsWith(q.toLowerCase()) && h.toLowerCase() !== q.toLowerCase()).slice(0, 2);
  const seen = new Set(); SUG.items = [...mine, ...(list || [])].filter(x => { const k = x.toLowerCase(); if (seen.has(k) || k === q.toLowerCase()) return false; seen.add(k); return true; }).slice(0, 8);
  SUG.i = -1; sugDraw();
}
function sugAttach(inp) {
  if (!inp) return;
  inp.addEventListener('input', () => { if (document.activeElement !== inp) return; clearTimeout(SUG.t); SUG.t = setTimeout(() => sugFetch(inp), 110); });   // копия текста из другой строки поиска — не наша
  inp.addEventListener('focus', () => sugFetch(inp));
  inp.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== inp) sugClose(); }, 120));
  inp.addEventListener('keydown', e => {
    if (e.key === 'Escape' && SUG.box) { e.stopImmediatePropagation(); sugClose(); return; }
    if (e.key === 'Enter') { const pick = SUG.box && SUG.i >= 0 ? SUG.items[SUG.i] : null; if (pick) { e.preventDefault(); e.stopImmediatePropagation(); sugPick(pick); return; } sugRemember(inp.value); sugClose(); return; }
    if (!SUG.box || !SUG.items.length || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
    e.preventDefault(); e.stopImmediatePropagation();
    SUG.i = e.key === 'ArrowDown' ? (SUG.i + 1) % SUG.items.length : (SUG.i <= 0 ? SUG.items.length : SUG.i) - 1;
    inp.value = SUG.items[SUG.i]; sugDraw();
  }, true);
}
sugAttach($('tbQ')); sugAttach($('srchQ'));
addEventListener('resize', () => { if (SUG.box) sugDraw(); });

/* ---- профиль: баннер, цифры, серия дней, значки, любимые артисты ---- */
function profData() {
  const plays = Object.values(S.lib.plays || {}).filter(p => p && p.t), ms = plays.reduce((a, p) => a + (p.ms || 0), 0);
  const days = new Set(); for (const y of Object.values(S.lib.years || {})) for (const d of Object.keys(y.days || {})) days.add(d);
  const dayList = [...days].sort(); let best = 0, run = 0, prev = null;
  for (const d of dayList) { const t = Date.parse(d); run = prev !== null && t - prev <= 864e5 + 3600e3 ? run + 1 : 1; best = Math.max(best, run); prev = t; }
  let cur = 0; { let t = Date.parse(new Date().toISOString().slice(0, 10)); if (!days.has(new Date(t).toISOString().slice(0, 10))) t -= 864e5; while (days.has(new Date(t).toISOString().slice(0, 10))) { cur++; t -= 864e5; } }
  const ar = {}; for (const p of plays) { const a = String(p.t.artist || '').trim(); if (!a || p.t.src === 'radio') continue; const e = ar[a] || (ar[a] = { ms: 0, cover: '', best: 0 }); e.ms += p.ms || 0; if (p.t.cover && (p.ms || 0) > e.best) { e.best = p.ms || 0; e.cover = p.t.cover; } }
  const arts = Object.entries(ar).sort((a, b) => b[1].ms - a[1].ms);
  const night = Object.values(S.lib.years || {}).reduce((a, y) => a + (y.night || 0), 0);
  const h = ms / 3600e3, likes = S.lib.likes.length, nArt = arts.length, nTr = plays.length, first = dayList[0];
  const A = S.lib.ach || {}, nFr = Math.max(A.friendsMax || 0, Object.keys((typeof SOC !== 'undefined' && SOC.fr) || {}).length), me = S.gh && S.gh.login;
  const B = [
    ...(me && CROWN[me] ? [{ id: 'crown', cat: 'Особые', crown: 1, ic: '♛', n: CROWN[me], d: 'корона видна друзьям', v: 1, max: 1, g: '#ffe27a,#b8741a' }] : []),
    { id: 'beta', cat: 'Особые', ic: 'β', n: 'Бета-тестер', d: 'был с FLEAM ещё в бете', v: 1, max: 1, g: '#bad65c,#2f5a12' },
    { id: 'h10', cat: 'Музыка', ic: '★', n: '10 часов музыки', d: 'первые десять часов во FLEAM', v: h, max: 10, g: '#ffffff,#8a8a8a' },
    { id: 'h100', cat: 'Музыка', ic: '100', n: '100 часов', d: 'настоящий меломан', v: h, max: 100, g: '#ffd23c,#a84a12' },
    { id: 'h500', cat: 'Музыка', ic: '500', n: '500 часов', d: 'музыка — это жизнь', v: h, max: 500, g: '#ff9a3c,#7a2a12' },
    { id: 't1000', cat: 'Музыка', ic: '1K', n: 'Тысяча треков', d: '1000 прослушанных треков', v: nTr, max: 1000, g: '#7fd2ea,#1b4a8a' },
    { id: 'night', cat: 'Музыка', ic: '3AM', n: 'Ночной слушатель', d: '2 часа музыки после полуночи', v: night / 3600e3, max: 2, g: '#3ce0ff,#1b3a8a' },
    { id: 'art', cat: 'Музыка', ic: '∞', n: 'Исследователь', d: '100 разных артистов', v: nArt, max: 100, g: '#b8ff3c,#1f6b2e' },
    { id: 's7', cat: 'Серии', ic: '7×', n: 'Неделя подряд', d: 'музыка 7 дней без перерыва', v: best, max: 7, g: '#ffb347,#ff3c6e' },
    { id: 's30', cat: 'Серии', ic: '30×', n: 'Месяц подряд', d: '30 дней без перерыва', v: best, max: 30, g: '#ff6a3d,#7a1236' },
    { id: 's100', cat: 'Серии', ic: '100×', n: 'Сто дней', d: '100 дней без перерыва', v: best, max: 100, g: '#ff3c8a,#4a0c3a' },
    { id: 'l100', cat: 'Лайки', ic: '♥', n: '100 лайков', d: 'сотня любимых треков', v: likes, max: 100, g: '#ff5a8a,#7a1236' },
    { id: 'l500', cat: 'Лайки', ic: '♥♥', n: '500 лайков', d: 'библиотека мечты', v: likes, max: 500, g: '#c63cff,#4a1280' },
    { id: 'f1', cat: 'Друзья и комнаты', ic: '🤝', n: 'Первый друг', d: 'добавь друга во FLEAM', v: nFr, max: 1, g: '#8fdcb5,#1f5a4a' },
    { id: 'f5', cat: 'Друзья и комнаты', ic: '5', n: 'Своя компания', d: '5 друзей во FLEAM', v: nFr, max: 5, g: '#5f8be6,#1b2a6a' },
    { id: 'host', cat: 'Друзья и комнаты', ic: '♛', n: 'Хозяин вечеринки', d: 'создай 3 комнаты', v: A.rooms || 0, max: 3, g: '#f1d36d,#8a5a12' },
    { id: 'guest', cat: 'Друзья и комнаты', ic: '♪', n: 'Тусовщик', d: 'зайди в 5 комнат друзей', v: A.joins || 0, max: 5, g: '#f2a0c8,#6a1a4a' },
    { id: 'dj', cat: 'Друзья и комнаты', ic: 'DJ', n: 'Диджей', d: 'добавь 10 треков в комнаты', v: A.dj || 0, max: 10, g: '#b7a4ee,#3a2a7a' },
    { id: 'chat', cat: 'Друзья и комнаты', ic: '💬', n: 'Душа компании', d: '50 сообщений в чатах комнат', v: A.msgs || 0, max: 50, g: '#f4a273,#7a3a12' },
  ];
  return { h, likes, nArt, nTr, cur, best, arts, B, first };
}
function renderProfile() {
  const el = P('profile'); if (!el) return; const D = profData();
  const name = S.set.profName || (S.gh && S.gh.login) || 'Слушатель FLEAM', top = D.arts.slice(0, 6);
  const ban = top.slice(0, 3).map(a => a[1].cover).filter(Boolean);
  const since = D.first ? new Date(D.first) : null;
  el.innerHTML = `<div class="pf">
    <div class="pf-ban">${ban.map((c, i) => `<i style="background-image:url('${esc(c)}');--i:${i}"></i>`).join('')}<b></b></div>
    <div class="pf-top"><div class="pf-ava">${S.gh && S.gh.avatar ? `<img src="${esc(S.gh.avatar)}" alt="">` : esc(name.trim()[0] || 'F').toUpperCase()}</div>
      <div class="pf-name"><h1 id="pfName" title="Нажми, чтобы поменять имя">${esc(name)}</h1><small>${since ? 'слушает с ' + MONTHS_G[since.getMonth()] + ' ' + since.getFullYear() + ' · ' : ''}${Math.round(D.h)} ч музыки</small></div>
      <div class="pf-streak"><b>${D.cur}</b><small>${D.cur === 1 ? 'день' : D.cur >= 2 && D.cur <= 4 ? 'дня' : 'дней'} подряд</small><i>рекорд: ${D.best}</i></div></div>
    <div class="pf-nums"><div><b>${Math.round(D.h).toLocaleString('ru-RU')}</b><small>часов</small></div><div><b>${D.nTr.toLocaleString('ru-RU')}</b><small>треков</small></div><div><b>${D.nArt.toLocaleString('ru-RU')}</b><small>артистов</small></div><div><b>${D.likes.toLocaleString('ru-RU')}</b><small>лайков</small></div></div>
    <h2 class="pf-h">Значки <small>${D.B.filter(b => b.v >= b.max).length} из ${D.B.length}</small></h2>
    <div class="pf-badges">${D.B.map((b, i) => { const ok = b.v >= b.max, pc = Math.min(100, b.v / b.max * 100); return `<div class="pf-b ${ok ? 'ok' : ''}" style="--g1:${b.g.split(',')[0]};--g2:${b.g.split(',')[1]};animation-delay:${i * 45}ms"><div class="pf-bi">${b.ic}</div><b>${b.n}</b><small>${b.d}</small>${ok ? '<em>получен</em>' : `<div class="pf-bp"><i style="width:${pc}%"></i></div>`}</div>`; }).join('')}</div>
    <h2 class="pf-h">Любимые артисты</h2>
    <div class="pf-arts">${top.length ? top.map(([a, e], i) => `<div class="pf-a" style="animation-delay:${i * 60}ms"><div class="pf-ac">${e.cover ? `<img src="${esc(e.cover)}" alt="" loading="lazy">` : esc(a[0] || '?')}</div><b class="nt">${esc(a)}</b><small>${Math.max(1, Math.round(e.ms / 60000))} мин</small></div>`).join('') : '<p class="sub">Послушай что-нибудь — здесь появятся твои артисты.</p>'}</div>
    <div class="btns" style="justify-content:center;margin:22px 0 40px"><button class="btn" id="pfWrap">🏆 Итоги месяца</button><button class="btn ghost" id="pfShare">Поделиться треком</button></div></div>`;
  $('pfName').onclick = () => plDialog('Как тебя назвать?', { name, img: '' }, n => { S.set.profName = String(n || '').trim().slice(0, 40); saveSet(); renderProfile(); });
  $('pfWrap').onclick = () => { WRAP_SCOPE = 'month'; go('wrapped'); };
  $('pfShare').onclick = () => S.cur ? shareCard(S.cur) : toast('Сначала включи трек', true);
}
/* ---- карточка «Сейчас слушаю»: картинка трека для сторис, Discord, Telegram ---- */
/* ---- QR-код (свой, без сторонних библиотек): байтовый режим, уровень коррекции M, версии 1–10 ---- */
const QR = (() => {
  // [данных байт в блоке, сколько таких блоков] для каждой версии + байт коррекции на блок (уровень M)
  const TBL = [null, [10, [[16, 1]]], [16, [[28, 1]]], [26, [[44, 1]]], [18, [[32, 2]]], [24, [[43, 2]]], [16, [[27, 4]]], [18, [[31, 4]]], [22, [[38, 2], [39, 2]]], [22, [[36, 3], [37, 2]]], [26, [[43, 4], [44, 1]]]];
  const ALIGN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
  const gmul = (x, y) => { let z = 0; for (let i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11D); z ^= ((y >>> i) & 1) * x; } return z & 255; };
  const rsDiv = n => { const r = new Array(n).fill(0); r[n - 1] = 1; let root = 1; for (let i = 0; i < n; i++) { for (let j = 0; j < n; j++) { r[j] = gmul(r[j], root); if (j + 1 < n) r[j] ^= r[j + 1]; } root = gmul(root, 2); } return r; };
  const rsRem = (data, div) => { const r = new Array(div.length).fill(0); for (const b of data) { const f = b ^ r.shift(); r.push(0); div.forEach((c, i) => { r[i] ^= gmul(c, f); }); } return r; };
  function make(text) {
    const bytes = [...new TextEncoder().encode(String(text))];
    let ver = 1; for (; ver <= 10; ver++) { const cap = TBL[ver][1].reduce((a, [n, k]) => a + n * k, 0); if (4 + (ver < 10 ? 8 : 16) + bytes.length * 8 <= cap * 8) break; }
    if (ver > 10) return null;
    const [ecn, groups] = TBL[ver], cap = groups.reduce((a, [n, k]) => a + n * k, 0);
    // биты: режим 0100, длина, данные, конец, добивка
    const bits = []; const put = (v, n) => { for (let i = n - 1; i >= 0; i--) bits.push((v >>> i) & 1); };
    put(4, 4); put(bytes.length, ver < 10 ? 8 : 16); bytes.forEach(b => put(b, 8));
    put(0, Math.min(4, cap * 8 - bits.length)); while (bits.length % 8) bits.push(0);
    const data = []; for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((a, b) => a << 1 | b, 0));
    for (let p = 0xEC; data.length < cap; p ^= 0xEC ^ 0x11) data.push(p);
    // блоки, коррекция Рида — Соломона, перемешивание
    const blocks = [], div = rsDiv(ecn); let k = 0;
    for (const [n, cnt] of groups) for (let c = 0; c < cnt; c++) { const d = data.slice(k, k + n); k += n; blocks.push({ d, e: rsRem(d, div) }); }
    const out = [], maxD = Math.max(...blocks.map(b => b.d.length));
    for (let i = 0; i < maxD; i++) for (const b of blocks) if (i < b.d.length) out.push(b.d[i]);
    for (let i = 0; i < ecn; i++) for (const b of blocks) out.push(b.e[i]);
    // поле
    const N = ver * 4 + 17, M = Array.from({ length: N }, () => new Array(N).fill(false)), F = Array.from({ length: N }, () => new Array(N).fill(false));
    const set = (x, y, v) => { M[y][x] = v; F[y][x] = true; };
    const finder = (cx, cy) => { for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { const x = cx + dx, y = cy + dy; if (x < 0 || y < 0 || x >= N || y >= N) continue; const d = Math.max(Math.abs(dx), Math.abs(dy)); set(x, y, d !== 2 && d !== 4); } };
    for (let i = 0; i < N; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
    finder(3, 3); finder(N - 4, 3); finder(3, N - 4);
    const al = ALIGN[ver], L = al.length - 1;
    al.forEach((ax, i) => al.forEach((ay, j) => { if ((i === 0 && j === 0) || (i === 0 && j === L) || (i === L && j === 0)) return; for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1); }));
    const fmt = mask => { const d = (0 << 3) | mask; let r = d; for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537); const b = ((d << 10) | r) ^ 0x5412, g = i => ((b >>> i) & 1) === 1;
      for (let i = 0; i <= 5; i++) set(8, i, g(i)); set(8, 7, g(6)); set(8, 8, g(7)); set(7, 8, g(8)); for (let i = 9; i < 15; i++) set(14 - i, 8, g(i));
      for (let i = 0; i < 8; i++) set(N - 1 - i, 8, g(i)); for (let i = 8; i < 15; i++) set(8, N - 15 + i, g(i)); set(8, N - 8, true); };
    fmt(0);
    if (ver >= 7) { let r = ver; for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >>> 11) * 0x1F25); const b = (ver << 12) | r;
      for (let i = 0; i < 18; i++) { const v = ((b >>> i) & 1) === 1, a = N - 11 + i % 3, c = Math.floor(i / 3); set(a, c, v); set(c, a, v); } }
    // данные змейкой снизу справа
    let bi = 0; const total = out.length * 8;
    for (let right = N - 1; right >= 1; right -= 2) { if (right === 6) right = 5;
      for (let v = 0; v < N; v++) for (let j = 0; j < 2; j++) { const x = right - j, up = ((right + 1) & 2) === 0, y = up ? N - 1 - v : v;
        if (!F[y][x] && bi < total) { M[y][x] = ((out[bi >>> 3] >>> (7 - (bi & 7))) & 1) === 1; bi++; } } }
    const MASKS = [(x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x, y) => x % 3 === 0, (x, y) => (x + y) % 3 === 0, (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
      (x, y) => x * y % 2 + x * y % 3 === 0, (x, y) => (x * y % 2 + x * y % 3) % 2 === 0, (x, y) => ((x + y) % 2 + x * y % 3) % 2 === 0];
    const apply = m => { for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (!F[y][x] && MASKS[m](x, y)) M[y][x] = !M[y][x]; };
    const score = () => { let p = 0, dark = 0;
      for (let y = 0; y < N; y++) for (const hor of [true, false]) { let run = 1; for (let i = 1; i < N; i++) { const a = hor ? M[y][i] : M[i][y], b = hor ? M[y][i - 1] : M[i - 1][y]; if (a === b) { run++; if (run === 5) p += 3; else if (run > 5) p++; } else run = 1; } }
      for (let y = 0; y < N - 1; y++) for (let x = 0; x < N - 1; x++) { const c = M[y][x]; if (c === M[y][x + 1] && c === M[y + 1][x] && c === M[y + 1][x + 1]) p += 3; }
      for (const r of M) for (const c of r) if (c) dark++; p += Math.floor(Math.abs(dark * 20 - N * N * 10) / (N * N)) * 10; return p; };
    let best = 0, bestS = Infinity; for (let m = 0; m < 8; m++) { apply(m); fmt(m); const sc = score(); if (sc < bestS) { bestS = sc; best = m; } apply(m); }
    apply(best); fmt(best); return M;
  }
  // рисует QR с «тихой зоной» в 4 клетки
  function draw(ctx, M, X, Y, size, fg = '#000', bg = '#fff', r = 0) {
    const n = M.length + 8, c = size / n; ctx.save(); ctx.fillStyle = bg; ctx.beginPath(); if (ctx.roundRect && r) ctx.roundRect(X, Y, size, size, r); else ctx.rect(X, Y, size, size); ctx.fill(); ctx.fillStyle = fg;
    M.forEach((row, y) => row.forEach((v, x) => { if (v) ctx.fillRect(X + (x + 4) * c, Y + (y + 4) * c, Math.ceil(c), Math.ceil(c)); })); ctx.restore();
  }
  return { make, draw };
})();
window.QR = QR;
// ссылка на трек: YouTube Music, если нашли; иначе страница SoundCloud или поиск на YouTube Music
async function trackLink(t) {
  if (!t) return '';
  let id = t.src === 'yt' ? E.yt.vid(t) : ''; if (!id && t.src !== 'file' && t.src !== 'radio') id = await ytIdOf(t).catch(() => '');
  if (id) return 'https://music.youtube.com/watch?v=' + id;
  if (t.src === 'sc' && /^https:\/\/soundcloud\.com\//.test(t.id || '')) return t.id;
  return 'https://music.youtube.com/search?q=' + encodeURIComponent(((t.artist || '') + ' ' + (t.title || '')).trim());
}
/* ---- «Поделиться треком»: карточка переворачивается — сзади ссылка на трек (QR), кнопка «Перейти» и текст песни ---- */
async function shareCard(t, fmtK, again) {
  if (!t) return;
  const kind = fmtK || 'sq', W = 1080, H = kind === 'st' ? 1920 : 1080, qrOn = S.set.shareQr !== false;
  const lyrOk = S.cur && keyOf(S.cur) === keyOf(t) && (LYR.state === 'ok' || LYR.state === 'plain');
  modal(`<h3>Поделиться треком</h3>
    <div class="sc-flip ${kind}" id="scFlip" title="Нажми, чтобы перевернуть"><div class="sc-in">
      <div class="sc-face sc-front"><canvas id="scCv" width="${W}" height="${H}"></canvas></div>
      <div class="sc-face sc-back" id="scBack"><div class="sb-top"><img src="img/logo.png" alt="FLEAM"><small>слушаю в FLEAM</small></div>
        <div class="sb-tabs"><button data-sb="link" class="on">Ссылка</button><button data-sb="lyr">Текст</button></div>
        <div class="sb-pane" data-pane="link"><canvas id="sbQr" width="360" height="360"></canvas><b class="sb-t"></b><small class="sb-a"></small><code class="sb-url" id="sbUrl">ищу ссылку…</code>
          <div class="sb-btns"><button class="btn sm" id="sbGo">Перейти на YouTube</button><button class="btn ghost sm" id="sbCp">Скопировать</button></div></div>
        <div class="sb-pane" data-pane="lyr" hidden><div class="sb-lyr" id="sbLyr"></div>${lyrOk ? '<button class="btn ghost sm" id="sbLyrOpen">Открыть текст во FLEAM</button>' : ''}</div>
      </div></div></div>
    <div class="sc-row"><div class="sc-fmt"><button class="${kind === 'sq' ? 'on' : ''}" id="scSq">Квадрат</button><button class="${kind === 'st' ? 'on' : ''}" id="scSt">Сторис 9:16</button></div>
      <button class="btn ghost sm" id="scTurn" title="Перевернуть карточку">⟲</button><button class="btn ghost sm" id="scGo" title="Открыть трек по ссылке">Перейти ↗</button><button class="btn ghost sm" id="scSave">Сохранить</button><button class="btn sm" id="scCopy">Скопировать</button></div>
    <label class="sc-qr"><input type="checkbox" id="scQr" ${qrOn ? 'checked' : ''}> QR-код со ссылкой на картинке</label><button class="sc-x" id="mNo" title="Закрыть">✕</button>`); $('modalC').classList.add('sc-modal');
  $('mNo').onclick = closeModal; $('scSq').onclick = () => shareCard(t, 'sq', 1); $('scSt').onclick = () => shareCard(t, 'st', 1);
  const flip = $('scFlip'), turn = v => { const nv = v === undefined ? !flip.classList.contains('flipped') : v; if (nv !== flip.classList.contains('flipped')) uiSnd('flip'); flip.classList.toggle('flipped', nv); };
  flip.onclick = e => { if (!e.target.closest('button, a, input, .sb-lyr')) turn(); }; $('scTurn').onclick = () => turn();
  $('scBack').querySelector('.sb-tabs').onclick = e => { const b = e.target.closest('[data-sb]'); if (!b) return; $('scBack').querySelectorAll('[data-sb]').forEach(x => x.classList.toggle('on', x === b)); $('scBack').querySelectorAll('.sb-pane').forEach(p => p.hidden = p.dataset.pane !== b.dataset.sb); };
  $('scQr').onchange = e => { S.set.shareQr = e.target.checked; saveSet(); shareCard(t, kind, 1); };
  $('scBack').querySelector('.sb-t').textContent = t.title || ''; $('scBack').querySelector('.sb-a').textContent = t.artist || '';
  // текст песни сзади
  const lyrBox = $('sbLyr');
  const lyrFill = (lines, plain) => { const ls_ = lines && lines.length ? lines.map(l => l.text).filter(Boolean) : String(plain || '').split(/\r?\n/).filter(Boolean);
    lyrBox.innerHTML = ls_.length ? ls_.slice(0, 60).map(x => `<p>${esc(x)}</p>`).join('') : '<p class="sb-none">Текста для этого трека не нашёл.</p>'; };
  if (lyrOk) lyrFill(LYR.lines, LYR.plain); else { lyrBox.innerHTML = '<p class="sb-none">Ищу текст…</p>';
    if (PW.lyrics && t.src !== 'radio') { const c = lyrClean(t); PW.lyrics(c.artist, c.title, t.dur || 0).then(r => { if (!$('sbLyr')) return; lyrFill(r && r.synced ? parseLrc(r.synced) : null, r && r.plain); }).catch(() => lyrFill(null, '')); } else lyrFill(null, ''); }
  if ($('sbLyrOpen')) $('sbLyrOpen').onclick = () => { closeModal(); if (typeof trackScreen === 'function') trackScreen(); };
  // лицевая сторона — картинка для сторис и Discord
  const c = $('scCv'), x = c.getContext('2d'), tint = S.tintNow || '120,120,140';
  const src = t.cover ? (PW.imgData ? await PW.imgData(t.cover.replace('-large.', '-t500x500.')).catch(() => null) : null) : null;
  const im = src ? await new Promise(r => { const i = new Image(); i.onload = () => r(i); i.onerror = () => r(null); i.src = src; }) : null;
  if (!$('scCv') || $('scCv') !== c) return;
  if (im) { x.filter = 'blur(60px) saturate(1.4)'; x.drawImage(im, -200, -200, W + 400, H + 400); x.filter = 'none'; }
  else { const g = x.createLinearGradient(0, 0, W, H); g.addColorStop(0, `rgb(${tint})`); g.addColorStop(1, '#070708'); x.fillStyle = g; x.fillRect(0, 0, W, H); }
  const sh = x.createLinearGradient(0, 0, 0, H); sh.addColorStop(0, 'rgba(0,0,0,.15)'); sh.addColorStop(1, 'rgba(0,0,0,.6)'); x.fillStyle = sh; x.fillRect(0, 0, W, H);
  const cs = kind === 'st' ? 760 : 520, cx = (W - cs) / 2, cy = kind === 'st' ? 300 : 100;
  x.save(); x.shadowColor = 'rgba(0,0,0,.5)'; x.shadowBlur = 80; x.shadowOffsetY = 30; const rr = (X, Y, w, h, r) => { x.beginPath(); x.roundRect(X, Y, w, h, r); };
  rr(cx, cy, cs, cs, 36); x.fillStyle = '#111'; x.fill(); x.restore();
  x.save(); rr(cx, cy, cs, cs, 36); x.clip(); if (im) x.drawImage(im, cx, cy, cs, cs); else { x.fillStyle = `rgb(${tint})`; x.fillRect(cx, cy, cs, cs); } x.restore();
  const F = (w, sz) => `${w} ${sz}px "Segoe UI", Inter, system-ui, sans-serif`;
  const fit = (s, w, f) => { x.font = f; s = String(s || ''); if (x.measureText(s).width <= w) return s; while (s.length > 1 && x.measureText(s + '…').width > w) s = s.slice(0, -1); return s + '…'; };
  x.textAlign = 'center'; x.fillStyle = 'rgba(255,255,255,.7)'; x.font = F(700, 30); x.fillText('СЕЙЧАС СЛУШАЮ В FLEAM', W / 2, cy + cs + (kind === 'st' ? 120 : 80));
  x.fillStyle = '#fff'; x.fillText(fit(t.title, W - 160, F(900, kind === 'st' ? 76 : 60)), W / 2, cy + cs + (kind === 'st' ? 220 : 152));
  x.fillStyle = 'rgba(255,255,255,.78)'; x.fillText(fit(t.artist, W - 200, F(600, kind === 'st' ? 46 : 38)), W / 2, cy + cs + (kind === 'st' ? 290 : 202));
  const by = H - (kind === 'st' ? 250 : 120);
  if (kind === 'st') { x.fillStyle = 'rgba(255,255,255,.25)'; rr(160, by - 300, W - 320, 10, 5); x.fill(); x.fillStyle = '#fff'; rr(160, by - 300, (W - 320) * (S.dur ? Math.min(1, S.pos / S.dur) : .4), 10, 5); x.fill(); }
  const logo = await new Promise(r => { const i = new Image(); i.onload = () => r(i); i.onerror = () => r(null); i.src = 'img/logo.png'; });
  // внизу: логотип и подпись слева, QR со ссылкой справа (или логотип по центру, если QR выключен)
  const lh = kind === 'st' ? 56 : 44, qs = kind === 'st' ? 230 : 170, pad = kind === 'st' ? 110 : 80;
  const drawBrand = (left) => { if (!logo) return; const lw = logo.width / logo.height * lh, lx = left ? pad : (W - lw) / 2, ly = left ? H - pad - qs / 2 - lh + 6 : by;
    x.globalAlpha = .95; x.drawImage(logo, lx, ly, lw, lh); x.globalAlpha = 1;
    x.textAlign = left ? 'left' : 'center'; x.fillStyle = 'rgba(255,255,255,.72)'; x.font = F(600, kind === 'st' ? 30 : 24); x.fillText('музыкальный плеер для Windows', left ? pad : W / 2, ly + lh + (kind === 'st' ? 46 : 36));
    if (left && qrOn) { x.fillStyle = 'rgba(255,255,255,.55)'; x.font = F(600, kind === 'st' ? 26 : 21); x.fillText('наведи камеру — трек на YouTube →', pad, ly + lh + (kind === 'st' ? 86 : 68)); } };
  let link = '';
  const drawQr = () => { if (!qrOn || !link) return false; const M = QR.make(link); if (!M) return false; QR.draw(x, M, W - pad - qs, H - pad - qs, qs, '#0b0b0d', '#fff', 18); return true; };
  const finish = () => { const has = qrOn && link && QR.make(link); if (!has) drawBrand(false); else { drawBrand(true); drawQr(); } };
  // ссылка нужна и сзади, и для QR на картинке
  link = await trackLink(t).catch(() => ''); if (!$('scCv') || $('scCv') !== c) return;
  finish();
  const host = (link.match(/^https:\/\/([^/]+)/) || [])[1] || '';
  $('sbUrl').textContent = link.replace(/^https:\/\//, ''); $('sbGo').textContent = /youtube/.test(host) ? 'Перейти на YouTube' : /soundcloud/.test(host) ? 'Открыть в SoundCloud' : 'Открыть';
  const qm = link && QR.make(link); if (qm) { const q = $('sbQr').getContext('2d'); QR.draw(q, qm, 0, 0, 360, '#0b0b0d', '#fff', 22); }
  $('sbGo').onclick = () => { if (link && PW.open) PW.open(link); };
  $('scGo').onclick = $('sbGo').onclick; $('scGo').title = link ? 'Открыть: ' + link.replace(/^https:\/\//, '') : 'Ссылка не найдена';
  $('sbCp').onclick = async () => { const txt = `${t.title || ''}${t.artist ? ' — ' + t.artist : ''}\n${link}\n\nСлушаю в FLEAM`; const ok = PW.copy ? await PW.copy(txt).catch(() => false) : false; toast(ok !== false ? 'Ссылка скопирована' : 'Не получилось скопировать', ok === false); };
  const data = () => { try { return c.toDataURL('image/png'); } catch { return ''; } };
  $('scSave').onclick = () => { const d = data(); if (!d) return; const a = document.createElement('a'); a.href = d; a.download = `FLEAM - ${String(t.title || 'трек').replace(/[\\/:*?"<>|]/g, '').slice(0, 60)}.png`; a.click(); toast('Картинка сохранена в «Загрузки»'); };
  $('scCopy').onclick = async () => { const d = data(); const ok = d && PW.copyImage ? await PW.copyImage(d).catch(() => false) : false; toast(ok ? 'Картинка скопирована — вставь её в Discord или Telegram (Ctrl+V)' : 'Не получилось скопировать картинку', !ok); };
  // при открытии карточка сама разворачивается и показывает, что сзади — ссылка
  if (!again) setTimeout(() => { if ($('scFlip') === flip) { turn(true); setTimeout(() => { if ($('scFlip') === flip && !flip.dataset.touched) turn(false); }, 2600); } }, 900);
  flip.addEventListener('pointerdown', () => { flip.dataset.touched = 1; });
}
/* ---- обложки плейлистов: коллаж, фирменная, градиент ---- */
async function genCover(pl, kind) {
  const c = document.createElement('canvas'); c.width = c.height = 600; const x = c.getContext('2d');
  const hash = [...String(pl.name || pl.id)].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) >>> 0, 7), hue = hash % 360;
  if (kind === 'collage') {
    const covers = [...new Set(pl.tracks.map(t => t.cover).filter(Boolean))].slice(0, 4);
    if (covers.length < 4 || !PW.imgData) { toast('Для коллажа нужно хотя бы 4 трека с обложками', true); return; }
    const ims = await Promise.all(covers.map(async u => { const d = await PW.imgData(u).catch(() => null); return d ? await new Promise(r => { const i = new Image(); i.onload = () => r(i); i.onerror = () => r(null); i.src = d; }) : null; }));
    if (ims.some(i => !i)) { toast('Не получилось загрузить обложки для коллажа', true); return; }
    ims.forEach((im, i) => { const s = Math.min(im.width, im.height); x.drawImage(im, (im.width - s) / 2, (im.height - s) / 2, s, s, (i % 2) * 300, Math.floor(i / 2) * 300, 300, 300); });
  } else if (kind === 'grad') {
    const g = x.createLinearGradient(0, 0, 600, 600); g.addColorStop(0, `hsl(${hue},85%,58%)`); g.addColorStop(1, `hsl(${(hue + 70) % 360},80%,32%)`); x.fillStyle = g; x.fillRect(0, 0, 600, 600);
    for (let i = 0; i < 2600; i++) { x.fillStyle = `rgba(255,255,255,${Math.random() * .06})`; x.fillRect(Math.random() * 600, Math.random() * 600, 1.5, 1.5); }
    x.fillStyle = '#fff'; x.font = '900 64px "Segoe UI", Inter, sans-serif'; x.textBaseline = 'bottom'; wrapText(x, pl.name, 40, 560, 520, 70);
  } else {
    x.fillStyle = '#0c0c0e'; x.fillRect(0, 0, 600, 600);
    const mark = await new Promise(r => { const i = new Image(); i.onload = () => r(i); i.onerror = () => r(null); i.src = 'img/fleam/mark.png'; });
    if (mark) { x.globalAlpha = .13; x.drawImage(mark, 300, -60, 380, 380); x.globalAlpha = 1; }
    x.fillStyle = `hsl(${hue},90%,62%)`; x.fillRect(40, 40, 70, 8);
    x.fillStyle = 'rgba(255,255,255,.55)'; x.font = '700 24px "Segoe UI", Inter, sans-serif'; x.fillText('ПЛЕЙЛИСТ', 40, 440);
    x.fillStyle = '#fff'; x.font = '900 72px "Segoe UI", Inter, sans-serif'; x.textBaseline = 'bottom'; wrapText(x, String(pl.name || '').toUpperCase(), 40, 560, 520, 74);
  }
  pl.img = c.toDataURL('image/jpeg', .9); pl.updated = Date.now(); saveLib(); renderPage(); renderSide(); toast('Обложка готова');
}
function wrapText(x, s, X, bottom, w, lh) {   // текст снизу вверх, до 3 строк
  const words = String(s || '').split(/\s+/), lines = []; let cur = '';
  for (const wd of words) { const t = cur ? cur + ' ' + wd : wd; if (x.measureText(t).width > w && cur) { lines.push(cur); cur = wd; } else cur = t; } if (cur) lines.push(cur);
  const L = lines.slice(-3); L.forEach((l, i) => x.fillText(l, X, bottom - (L.length - 1 - i) * lh));
}
/* ---- фирменный звук запуска: мягкий аккорд, синтезируется на лету (выключен по умолчанию) ---- */
function bootSound() {
  try { const c = new AudioContext(), t0 = c.currentTime + .05, out = c.createGain(); out.gain.value = .0001; out.connect(c.destination);
    out.gain.exponentialRampToValueAtTime(.16, t0 + .08); out.gain.exponentialRampToValueAtTime(.0001, t0 + 1.6);
    [[220, 0], [277.18, .07], [329.63, .14], [440, .21]].forEach(([f, d]) => { const o = c.createOscillator(), g = c.createGain(); o.type = 'triangle'; o.frequency.value = f; g.gain.value = .0001; g.gain.setValueAtTime(.0001, t0 + d); g.gain.exponentialRampToValueAtTime(.6, t0 + d + .04); g.gain.exponentialRampToValueAtTime(.0001, t0 + d + 1.3); o.connect(g); g.connect(out); o.start(t0 + d); o.stop(t0 + d + 1.4); });
    setTimeout(() => c.close().catch(() => {}), 2200); } catch {}
}
if (S.set.bootSnd) setTimeout(bootSound, 900);
/* ---- «Сообщить о проблеме»: письмо автору FLEAM с описанием и журналом ---- */
const REPORT_TO = 'vadikuhimenko40@gmail.com';
function reportText(desc, max) {
  const L = S.lib, info = [`FLEAM ${S.cfg.version || '?'} · ${navigator.userAgent.match(/Windows NT [\d.]+|Mac OS X [\d_]+|Linux/) || ''}`,
    `страница: ${S.page} · играет: ${S.cur ? S.cur.src + ' «' + S.cur.title + '»' : '—'} · движок: ${S.engine || '—'}`,
    `медиатека: ${L.likes.length} лайков, ${L.playlists.length} плейлистов · очередь ${S.queue.length}`,
    `YouTube вход: ${S.ytOn ? 'да' : 'нет'} · Spotify Premium: ${S.set.spPremium ? 'да' : 'нет'} · память: ${performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) + ' МБ' : '?'}`];
  const tm = x => new Date(x.t).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const log = LOG.slice().reverse().map(x => `${tm(x)}${x.old ? '*' : ''} [${x.k}] ${x.m}`);
  let out = `${desc || '(без описания)'}\n\n--- о системе ---\n${info.join('\n')}\n\n--- журнал (новое сверху, * — прошлый запуск) ---\n`;
  for (const l of log) { if (max && out.length + l.length > max) { out += '…'; break; } out += l + '\n'; }
  return out;
}
function reportOpen() {
  modal(`<h3>🐞 Сообщить о проблеме</h3><p class="sub">Опиши, что случилось. К письму добавится журнал FLEAM: какие треки не пошли, ошибки и где тормозило. Паролей и личных данных там нет.</p>
    <textarea id="rpTxt" rows="5" maxlength="2000" placeholder="Что делал, что ожидал, что получилось…" style="width:100%;resize:vertical"></textarea>
    <div class="row" style="flex-wrap:wrap;gap:8px"><button class="btn ghost" id="mNo">Отмена</button><button class="btn ghost" id="rpFile">Сохранить журнал</button><button class="btn ghost" id="rpMail">Почтовой программой</button><button class="btn" id="rpGmail">Отправить через Gmail</button></div>
    <small class="sub">Письмо уйдёт на ${REPORT_TO} — останется нажать «Отправить». Полный текст отчёта уже скопирован, его можно просто вставить (Ctrl+V).</small>`);
  const subj = () => 'FLEAM ' + (S.cfg.version || '') + ': проблема';
  const full = () => reportText($('rpTxt').value.trim());
  const copy = () => { const t = full(); try { if (PW.copy) PW.copy(t); else navigator.clipboard.writeText(t).catch(() => {}); } catch {} };
  $('mNo').onclick = closeModal; copy(); $('rpTxt').oninput = copy;
  $('rpGmail').onclick = () => { copy(); PW.open('https://mail.google.com/mail/?' + new URLSearchParams({ view: 'cm', fs: '1', to: REPORT_TO, su: subj(), body: reportText($('rpTxt').value.trim(), 6000) })); closeModal(); toast('Открыл письмо в Gmail — нажми «Отправить»', true); };
  $('rpMail').onclick = () => { copy(); PW.open('mailto:' + REPORT_TO + '?subject=' + encodeURIComponent(subj()) + '&body=' + encodeURIComponent(reportText($('rpTxt').value.trim(), 1500))); closeModal(); toast('Открыл письмо — полный отчёт в буфере обмена, вставь Ctrl+V', true); };
  $('rpFile').onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([full()], { type: 'text/plain;charset=utf-8' })); a.download = 'FLEAM-report.txt'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); toast('Журнал сохранён в «Загрузки»', true); };
}
/* ---- статистика ---- */
function renderStats() {
  const plays = Object.values(S.lib.plays || {}).filter(p => p && p.t && p.t.id && isFinite(p.ms));
  const ms = plays.reduce((a, p) => a + p.ms, 0), n = plays.reduce((a, p) => a + (+p.n || 0), 0);
  const arts = {}; plays.forEach(p => { const a = p.t.artist || '—'; arts[a] = (arts[a] || 0) + p.ms; });
  const topA = Object.entries(arts).sort((a, b) => b[1] - a[1]).slice(0, 8);
  const topT = plays.slice().sort((a, b) => b.ms - a.ms).slice(0, 15).map(p => p.t);
  P('stats').innerHTML = `<h1>Моя статистика</h1><div class="sub">считается на этом компьютере и синхронизируется в GitHub</div>
    <div class="st-grid" style="margin-top:18px"><div class="st"><b>${Math.round(ms / 60000)}</b><small>минут музыки</small></div><div class="st"><b>${n}</b><small>запусков треков</small></div>
    <div class="st"><b>${S.lib.likes.length}</b><small>в любимом</small></div><div class="st"><b>${S.lib.playlists.length}</b><small>плейлистов</small></div></div>
    <h2>Топ артистов</h2><div class="top-art">${topA.map(([a, v], i) => `<div><i>${i + 1}</i><b>${esc(a)}</b><span class="sub">${Math.round(v / 60000)} мин</span></div>`).join('') || '<div class="empty">Послушай что-нибудь 🎧</div>'}</div>
    <h2>Топ треков</h2><div class="tracks" id="stTop">${topT.map((t, i) => trackRow(t, i, 'stats')).join('')}</div>`;
  bindList($('stTop'), topT, 'stats'); markCurrent();
}

/* ---- настройки ---- */
// тихие звуки интерфейса (синтез прямо здесь, без файлов); пока играет музыка — молчат
const UISND = (() => { let ctx = null, idleT = 0;   // 3.5.6: аудиоконтекст живёт только пока звучит звук — потом закрывается, чтобы не держать второй поток рядом с музыкой
  function play(kind) { try {
    const c = ctx || (ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'balanced' })); if (c.state === 'suspended') c.resume(); clearTimeout(idleT); idleT = setTimeout(() => { if (ctx === c) { ctx = null; c.close().catch(() => {}); } }, 2500);
    const t = c.currentTime + .005, out = c.createGain(); out.gain.value = .15; out.connect(c.destination);
    const tone = (f0, f1, d, type, g) => { const o = c.createOscillator(), e = c.createGain(); o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + d); e.gain.setValueAtTime(0, t); e.gain.linearRampToValueAtTime(g, t + .008); e.gain.exponentialRampToValueAtTime(.0001, t + d); o.connect(e).connect(out); o.start(t); o.stop(t + d + .03); };
    const swish = (d, f0, f1, g) => { const b = c.createBuffer(1, Math.ceil(c.sampleRate * d), c.sampleRate), a = b.getChannelData(0); for (let i = 0; i < a.length; i++) a[i] = Math.random() * 2 - 1;
      const s = c.createBufferSource(), bp = c.createBiquadFilter(), e = c.createGain(); s.buffer = b; bp.type = 'bandpass'; bp.Q.value = 1.1; bp.frequency.setValueAtTime(f0, t); bp.frequency.exponentialRampToValueAtTime(f1, t + d);
      e.gain.setValueAtTime(0, t); e.gain.linearRampToValueAtTime(g, t + d * .45); e.gain.exponentialRampToValueAtTime(.0001, t + d); s.connect(bp).connect(e).connect(out); s.start(t); s.stop(t + d); };
    if (kind === 'open') { swish(.3, 380, 3200, .32); tone(520, 880, .14, 'sine', .22); }
    else if (kind === 'close') { swish(.26, 2800, 380, .28); tone(760, 420, .12, 'sine', .18); }
    else if (kind === 'snap') { tone(170, 65, .14, 'sine', .6); tone(1500, 950, .035, 'triangle', .22); }
    else if (kind === 'flip') swish(.42, 260, 2600, .3);
    else if (kind === 'pop') tone(480, 1100, .09, 'sine', .32);
    else tone(1900, 1250, .03, 'triangle', .22);
    setTimeout(() => { try { out.disconnect(); } catch {} }, 1200);
  } catch {} }
  return { play };
})();
const uiSnd = k => { if (S.set.uiSnd !== false && !S.playing) UISND.play(k); };
/* ---- настройки мини-плеера (то же, что вкладка «Вид» в самом виджете) ---- */
const MINI_STY = [['auto', 'Авто', 'linear-gradient(135deg,#fafafa 0 50%,#16161a 50%)'], ['glass', 'Стекло', 'linear-gradient(135deg,rgba(255,255,255,.35),rgba(30,30,40,.7))'], ['matte', 'Матовый', '#111114'],
  ['light', 'Светлый', '#f6f6f8'], ['text', 'Только текст', 'repeating-linear-gradient(45deg,#2a2a30 0 6px,#1a1a1f 6px 12px)'], ['neon', 'Неон', 'radial-gradient(circle,#1a0a24 50%,#c63cff)'],
  ['aurora', 'Сияние', 'linear-gradient(120deg,#062,#0aa 40%,#63f 80%)'], ['retro', 'Ретро-экран', 'radial-gradient(circle,#fff 1.2px,transparent 1.6px) 0 0/6px 6px,#0a0a0b'], ['vinyl', 'Пластинка', 'repeating-radial-gradient(circle,#0c0c0e 0 2px,#1d1d21 2px 4px)']];
const MINI_DEF = { style: 'glass', alpha: .86, radius: 20, color: 'cover', viz: true, cover: true, vol: true, snd: true };
S.mini = { look: { ...MINI_DEF }, mode: 'top', open: false, dock: '' };
function miniSetHtml() {
  const m = S.mini, L = { ...MINI_DEF, ...(m.look || {}) }, on = (a, b) => a === b ? 'on' : '';
  const tg = (k, label) => `<div class="row-sw"><button class="sw ${L[k] ? 'on' : ''}" data-mtg="${k}">${label}</button></div>`;
  return `<small>Маленький плеер поверх окон или прямо на рабочем столе. Подтащи его к краю экрана — встанет полоской. Язычок на краю открывает панель: очередь, поиск, текст.</small>
    <div class="btns"><button class="btn sm ibtn" data-mact="toggle"><img src="img/ic/g-play.svg" alt="">${m.open ? 'Закрыть мини-плеер' : 'Открыть мини-плеер'}</button></div>
    <label>Стиль</label><div class="msty">${MINI_STY.map(([k, n, bg]) => `<button data-msty="${k}" class="${on(L.style, k)}"><i style="background:${bg}"></i><span>${n}</span></button>`).join('')}</div>
    <label>Размер</label><div class="seg">${[['strip', 'Полоска'], ['card', 'Карточка'], ['big', 'Большой'], ['vert', 'У края']].map(([k, n]) => `<button data-msize="${k}">${n}</button>`).join('')}</div>
    <label>Где держать</label><div class="seg">${[['top', 'Поверх окон'], ['desktop', 'На рабочем столе']].map(([k, n]) => `<button data-mmode="${k}" class="${on(m.mode, k)}">${n}</button>`).join('')}</div>
    <label>Цвет</label><div class="seg">${[['cover', 'Цвет трека'], ['white', 'Белый']].map(([k, n]) => `<button data-mcol="${k}" class="${on(L.color, k)}">${n}</button>`).join('')}</div>
    <label>Прозрачность фона</label><div class="sl"><span class="sub">прозрачнее</span><input type="range" data-mrange="alpha" min=".15" max="1" step=".01" value="${L.alpha}"><span class="sub">плотнее</span></div>
    <label>Скругление углов</label><div class="sl"><input type="range" data-mrange="radius" min="0" max="36" step="1" value="${L.radius}"></div>
    ${tg('viz', 'Визуализация и сияние')}${tg('cover', 'Обложка')}${tg('vol', 'Ползунок громкости')}`;
}
function miniSetBind() {
  const el = $('miniSet'); if (!el || el.dataset.b) return; el.dataset.b = 1;
  const set = o => { S.mini.look = { ...S.mini.look, ...o }; if (PW.miniSetLook) PW.miniSetLook(o); };
  el.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
    if (d.mact) { miniToggle(); setTimeout(miniSetRefresh, 400); return; }
    if (d.msty) { set({ style: d.msty }); if (!S.mini.open) toast('Стиль сохранён — включится, когда откроешь мини-плеер'); }
    else if (d.msize) { if (PW.miniSetSize) PW.miniSetSize(d.msize); }
    else if (d.mmode) { S.mini.mode = d.mmode; if (PW.miniSetMode) PW.miniSetMode(d.mmode); }
    else if (d.mcol) set({ color: d.mcol });
    else if (d.mtg) set({ [d.mtg]: !({ ...MINI_DEF, ...S.mini.look })[d.mtg] });
    else return;
    miniSetPaint();
  });
  el.addEventListener('input', e => { const r = e.target.closest('[data-mrange]'); if (r) set({ [r.dataset.mrange]: +r.value }); });
}
function miniSetPaint() { const el = $('miniSet'); if (!el) return; const y = el.querySelector('.msty') && el.querySelector('.msty').scrollLeft; el.innerHTML = miniSetHtml(); }
function miniSetRefresh() { if (PW.miniInfo) PW.miniInfo().then(i => { if (i) { S.mini = { ...S.mini, ...i, look: { ...MINI_DEF, ...(i.look || {}) } }; miniSetPaint(); } }).catch(() => {}); }
if (PW.onMiniLook) PW.onMiniLook(i => { if (i) { if (i.look && typeof i.look.snd === 'boolean' && i.look.snd !== (S.set.uiSnd !== false)) { S.set.uiSnd = i.look.snd; saveSet(); if ($('sUiSnd')) $('sUiSnd').classList.toggle('on', i.look.snd); } S.mini = { ...S.mini, ...i, look: { ...MINI_DEF, ...(i.look || {}) } }; if (!document.activeElement || !document.activeElement.closest('#miniSet')) miniSetPaint(); } });
if (PW.onMiniOpened) PW.onMiniOpened(() => { S.mini.open = true; miniSetPaint(); });
// режим «Сцена»: на весь экран поверх рабочего стола
function sceneToggle(v) { if (!PW.scene) return toast('Работает в программе на компьютере', true); uiSnd('open'); return PW.scene(v).then(on => { if (on) S.sceneOn = true; }); }
window.sceneToggle = sceneToggle;
if (PW.onScene) PW.onScene(on => { S.sceneOn = on; });
if (PW.onMiniClosed) PW.onMiniClosed(() => { S.mini.open = false; miniSetPaint(); });
function renderSettings() {
  const el = P('settings'), st = S.set;
  const sec = (id, icon, title, body) => `<section class="ss" id="ss-${id}"><h3><img src="img/ic/b-${icon}.svg" alt="">${title}</h3>${body}</section>`;
  const sw = (id, on, label, hint = '') => `<div class="row-sw"><button class="sw ${on ? 'on' : ''}" id="${id}">${label}</button>${hint ? `<small>${hint}</small>` : ''}</div>`;
  const seg = (id, val, opts) => `<div class="seg" id="${id}">${opts.map(([v, l]) => `<button data-v="${v}" class="${String(v) === String(val) ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  const NAV = [['look', 'theme', 'Оформление'], ['mini', 'float', 'Мини-плеер'], ['ui', 'list', 'Что показывать'], ['lang', 'globe', 'Язык'], ['play', 'radio', 'Воспроизведение'], ['eq', 'eq', 'Эквалайзер'],
    ['notif', 'bell', 'Уведомления'], ['priv', 'lock', 'Приватность'], ['yt', 'playlist', 'С YouTube'], ['lib', 'download', 'Библиотека'], ['acc', 'link', 'Аккаунты'],
    ['conn', 'key', 'Подключения'], ['keys', 'list', 'Горячие клавиши'], ['about', 'info', 'О программе']];
  el.innerHTML = `<h1>Настройки</h1><div class="sset">
    <nav class="snav">${NAV.map(([id, ic, t]) => `<a data-sec="${id}"><img src="img/ic/b-${ic}.svg" alt="">${t}</a>`).join('')}</nav>
    <div class="set">
    ${sec('look', 'theme', 'Оформление', `<small>Тема меняет фон и стекло кнопок. Можно поставить до 4 своих фонов — картинки, гифки или видео.</small>${typeof BG !== 'undefined' && BG.soft ? '<small>⚠ Видеокарта недоступна — живые фоны показаны картинками, чтобы не грузить процессор.</small>' : ''}<div class="themes" id="setThemes" style="margin-top:12px"></div>
      ${sw('sBgBeat', st.bgBeat !== false, 'Фон слегка дышит под музыку', 'еле заметно, только когда играет')}${sw('sUiSnd', st.uiSnd !== false, 'Звуки интерфейса', 'тихие щелчки и «вжухи» у панели, карточек и мини-плеера; пока играет музыка — молчат')}
      <label>Стиль оформления</label><div class="uist" id="sUi">${UI_STY.map(([v, l, d]) => `<button data-v="${v}" class="${(st.uiStyle || 'mono') === v ? 'on' : ''}" title="${d}"><i class="uipv uipv-${v}"><b></b><b></b><b></b><b></b></i><span>${l}</span></button>`).join('')}</div><small id="sUiTip">${(UI_STY.find(x => x[0] === (st.uiStyle || 'mono')) || UI_STY[0])[2]}</small>
      <label>Цвет подсветки</label>${seg('sAccM', st.accentMode || 'theme', [['mono', 'Чёрно-белый'], ['theme', 'Под фон'], ['track', 'Под трек']])}<small>Каким цветом светятся край окна, линия трека, сердце и экран трека. «Под трек» берёт цвет обложки.</small>
      ${sw('sCbgLive', st.cbgLive !== false, 'Оживлять свои картинки', 'лёгкое движение и блики, как у живых тем')}
      <label>Затемнение фона</label><div class="sl"><span class="sub">ярче</span><input type="range" id="sDim" min="0" max="0.6" step="0.02" value="${+st.dim || 0}"><span class="sub">темнее</span></div><small>Помогает, если на своей картинке плохо читается текст.</small>
      ${sw('sGlass', st.glass !== false, 'Стекло', 'выключи — панели станут сплошными, без прозрачности (и быстрее)')}
      <div id="glassOpts" ${st.glass === false ? 'hidden' : ''}>
      <label>Цвет стекла</label><div class="accs" id="sGc">${Object.entries(GLASS).map(([k, c]) => `<button data-v="${k}" class="${(st.glassColor || 'white') === k ? 'on' : ''}" style="--c:${c.join(',')}" title="${GLASS_N[k]}"><i></i>${GLASS_N[k]}</button>`).join('')}<label class="gc-own ${hexRgb(st.glassColor) ? 'on' : ''}" title="Свой цвет"><i style="--c:${(hexRgb(st.glassColor) || [255, 255, 255]).join(',')}"></i>Свой<input type="color" id="sGcC" value="${hexRgb(st.glassColor) ? st.glassColor : '#ffffff'}"></label></div>
      </div>
      <label>Цвет акцента</label><div class="accs" id="sAcc">${Object.entries(ACCENTS).map(([k, a]) => `<button data-v="${k}" class="${(st.accent || 'silver') === k ? 'on' : ''}" style="--c:${a.rgb.join(',')}" title="${a.name}"><i></i>${a.name}</button>`).join('')}</div>
      <label>Прозрачность стекла</label><div class="sl"><span class="sub">прозрачнее</span><input type="range" id="sGa" min="0.3" max="2.2" step="0.05" value="${st.ga}"><span class="sub">плотнее</span></div>
      <label>Размытие под стеклом</label><div class="sl"><input type="range" id="sBlur" min="0" max="40" step="1" value="${st.blur}"><output id="sBlurV">${st.blur}px</output></div><small>0 — без размытия (быстрее на слабом компьютере)</small>
      <label>Размер интерфейса</label>${seg('sZoom', st.zoom, [[0.9, '90%'], [1, '100%'], [1.1, '110%'], [1.25, '125%']])}
      ${sw('sLite', st.lite, 'Лёгкий режим', 'без размытия, анимаций и живого фона — для слабых компьютеров')}${sw('sAnim', st.anim, 'Движение живого фона')}${sw('sLive', st.liveBg !== false, 'Живые фоны (рисует видеокарта, чётко даже в 4K)')}
      <label>Качество живого фона</label>${seg('sBgQ', st.bgQuality, [[0.5, 'Эконом'], [0.75, 'Высокое'], [1, 'Максимум / 4K']])}
      <label>Плавность фона</label>${seg('sBgF', st.bgFps, [[20, '20 к/с'], [30, '30 к/с'], [60, '60 к/с'], [120, '120 к/с']])}<small>Меньше — легче для процессора и видеокарты. Свёрнутое окно фон не рисует совсем.</small>`)}
    ${sec('mini', 'float', 'Мини-плеер', `<div id="miniSet">${miniSetHtml()}</div>`)}
    ${sec('lang', 'globe', 'Язык', `<small>Язык интерфейса программы.</small>${seg('sLang', st.lang, [['ru', 'Русский'], ['en', 'English'], ['uk', 'Українська']])}`)}
    ${sec('ui', 'list', 'Что показывать', `<small>Лишнее можно спрятать — всё остаётся доступным через меню «⋯» сверху слева.</small>${sw('sHw', st.homeWidget === true, 'Часы и визуализатор на главной', 'рядом с плейлистами, когда их немного')}${sw('sLyrics', st.lyrics !== false, 'Текст песни в правой панели', 'строчки подсвечиваются в такт')}${sw('sRadioSide', !!st.showRadio, 'Радио в медиатеке слева', '')}${sw('sMiniBtn', !!st.showMini, 'Кнопка мини-плеера внизу', 'маленький плеер поверх игр и браузера')}`)}
    ${sec('play', 'radio', 'Воспроизведение', `${sw('sAutoStart', !!st.autoStart, 'Запускать вместе с Windows', 'FLEAM тихо стартует в трее и спит, пока ты не включишь музыку')}${sw('sBootSnd', !!st.bootSnd, 'Звук при запуске', 'короткий фирменный звук, когда открываешь FLEAM')}${sw('sWidget', st.showWidget, 'Показывать окошко плеера SoundCloud', 'по умолчанию спрятано — музыка играет и без него')}${sw('sSmart', !!st.smartMix, 'Подмешивать новые треки в плейлисты', 'раз в 3 трека — похожий новый трек под твой вкус, как «умное перемешивание» в Spotify')}${sw('sAuto', st.autoRadio !== false, 'Продолжать музыку, когда очередь закончилась', 'дальше пойдут новые треки под то, что ты слушаешь')}${sw('sFade', st.fade !== false, 'Плавный переход между треками', 'конец трека затухает, следующий плавно нарастает')}${sw('sTray', st.tray !== false, 'Закрыть окно — музыка играет дальше', 'FLEAM прячется в трей у часов; выйти — правой кнопкой по значку')}${sw('sTint', st.tint !== false, 'Подсветка под цвет обложки', 'стекло и панели слегка окрашиваются в цвета трека')}`)}
    ${sec('eq', 'eq', 'Эквалайзер', `<small>Работает для треков SoundCloud (свой плеер FLEAM) и твоих файлов. Если трек играет встроенный плеер SoundCloud — эквалайзер на него не действует.</small>
      ${seg('sEqP', st.eqPreset, Object.keys(EQ_PRESETS).map(k => [k, EQ_PRESETS[k].name]))}
      <div class="eqs">${EQ_BANDS.map((f, i) => `<div><input type="range" orient="vertical" min="-12" max="12" step="1" value="${st.eq[i]}" data-band="${i}"><output>${st.eq[i] > 0 ? '+' : ''}${st.eq[i]}</output><small>${f >= 1000 ? f / 1000 + 'k' : f}</small></div>`).join('')}</div>`)}
    ${sec('notif', 'bell', 'Уведомления', `${sw('sNotif', st.notify, 'Уведомление Windows при смене трека')}${sw('sToasts', st.toasts, 'Всплывающие подсказки в программе')}`)}
    ${sec('priv', 'lock', 'Приватность', `<small>Всё хранится только на этом компьютере и в твоём приватном Gist. Никуда больше не отправляется.</small>
      ${sw('sHist', st.history, 'Записывать историю и статистику')}
      <div class="btns"><button class="btn ghost sm" id="sClrH">Очистить историю</button><button class="btn ghost sm" id="sClrS">Очистить статистику</button><button class="btn ghost sm" id="sClrC">Очистить кэш чартов</button></div>`)}
    ${sec('yt', 'playlist', 'Плейлист с YouTube', `<small>Вставь ссылку на плейлист или канал YouTube / YouTube Music — FLEAM найдёт треки на SoundCloud, а каких там нет — будут играть прямо с YouTube.</small><div class="yt-row"><input id="sYt" placeholder="https://www.youtube.com/playlist?list=…" autocomplete="off" spellcheck="false"><button class="btn sm" id="sYtGo">Перенести</button></div>`)}
    ${sec('lib', 'download', 'Библиотека', `<small>Копия лайков, плейлистов и истории одним файлом.</small><div class="btns"><button class="btn ghost sm" id="sExp">⤓ Сохранить в файл</button><button class="btn ghost sm" id="sImp">⤒ Загрузить из файла</button></div>`)}
    ${sec('acc', 'link', 'Аккаунты', `<div class="sub">SoundCloud, GitHub и Discord — на отдельной странице.</div><div class="btns"><button class="btn sm ibtn" id="sAccts"><img src="img/ic/g-link.svg" alt="">Открыть аккаунты</button></div>`)}
    ${sec('acc2', 'github', 'GitHub', S.gh ? `<div class="sub">Вход через GitHub: <b style="color:var(--ink)">${esc(S.gh.login)}</b>. Библиотека хранится в твоём приватном Gist «rythm-library.json».</div>
        <div class="btns"><button class="btn sm" id="sNow">⟳ Синхронизировать</button><button class="btn ghost sm ibtn" id="sOut"><img src="img/ic/g-logout.svg" alt="">Выйти</button></div>`
      : `<div class="sub">Войди через GitHub, чтобы лайки и плейлисты сохранялись в облаке и были на любом компьютере.</div><div class="btns"><button class="btn sm ibtn" id="sIn"><img src="img/ic/g-github.svg" alt="">Войти через GitHub</button></div>`)}
    ${sec('conn', 'key', 'Подключения', `<label>GitHub Client ID</label><small>Не обязательно: вход работает по токену. Нужен только для входа кодом (свой OAuth App с Device Flow).</small>
      <input id="sGh" placeholder="${S.cfg.githubClientId ? 'используется ID из config.json' : 'Ov23li…'}" value="${esc(st.githubClientId)}">`)}
    ${sec('keys', 'list', 'Горячие клавиши', `<div class="keys"><kbd>Пробел</kbd><span>Играть / пауза</span><kbd>Ctrl</kbd><kbd>←</kbd><kbd>→</kbd><span>Следующий / предыдущий трек</span>
      <kbd>L</kbd><span>Лайк текущего трека</span><kbd>Ctrl</kbd><kbd>F</kbd><span>Поиск</span><kbd>↑</kbd><kbd>↓</kbd><span>Громкость</span></div><small>Медиаклавиши клавиатуры тоже работают.</small>`)}
    ${sec('about', 'info', 'О программе', `<div class="row-sw"><button class="btn sm" id="sReport">🐞 Сообщить о проблеме</button><small>письмо автору FLEAM с описанием и журналом</small></div><div class="about"><img src="img/logo.png" alt="FLEAM"><div><b>FLEAM</b> · версия ${esc(S.cfg.version || '1.0')}<br><small>Музыка с SoundCloud, перенос из Spotify, радио и свои треки — в одном стеклянном окне.</small></div></div>
      <div class="about-fun"><b>Памятка для своих 🫡</b>
        <p>FLEAM собран по ночам на чистом вайбе, энергетиках и словах «да норм, работает».</p>
        <ul><li>Трек не включился? Это не баг — это FLEAM даёт тебе секунду подумать о жизни. Потом он сам его уберёт.</li>
        <li>Поставил 👎 — трек обиделся и больше в миксы не придёт. Даже не проси.</li>
        <li>«Итоги года» не врут. Да, 900 минут фонка за неделю — это диагноз, но мы не осуждаем.</li>
        <li>Мини-плеер висит поверх игры. Если проиграл катку — виноват не плеер.</li>
        <li>Слушать «Грусть» в 3 ночи разрешено. «Тренировку» в 3 ночи — тоже, но соседи против.</li>
        <li>Никакой рекламы, слежки и вирусов. Только музыка и немного понтов.</li></ul>
        <small>Сделано whyrytm. Нашёл баг — кидай скрин, не стесняйся.</small></div>`)}
    </div></div>`;
  // навигация по разделам
  const box = $('main');
  el.querySelectorAll('[data-sec]').forEach(a => a.onclick = () => { const t = $('ss-' + a.dataset.sec); box.scrollTo({ top: t.offsetTop - 20, behavior: 'smooth' }); });
  const segOn = (id, fn) => $(id).onclick = e => { const b = e.target.closest('[data-v]'); if (!b) return; $(id).querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); fn(b.dataset.v); saveSet(); };
  const swOn = (id, key, after) => $(id).onclick = e => { st[key] = !st[key]; e.currentTarget.classList.toggle('on', st[key]); saveSet(); after && after(); };
  // переключатель «включено по умолчанию» (undefined = вкл)
  const swDef = (id, key, after) => $(id).onclick = e => { st[key] = st[key] === false; e.currentTarget.classList.toggle('on', st[key] !== false); saveSet(); after && after(); };
  $('sHw').onclick = e => { st.homeWidget = st.homeWidget !== true; e.currentTarget.classList.toggle('on', st.homeWidget); saveSet(); if (S.page === 'home') renderHome(); };
  segOn('sUi', v => { st.uiStyle = v; applyTheme(); const d = UI_STY.find(x => x[0] === v); if (d && $('sUiTip')) $('sUiTip').textContent = d[2]; });
  swDef('sBgBeat', 'bgBeat');
  segOn('sAccM', v => { st.accentMode = v; window.flSyncTc && flSyncTc(); });
  swDef('sCbgLive', 'cbgLive', () => { applyTheme(); refreshThemeGrids(); });
  swDef('sGlass', 'glass', () => { applyTheme(); $('glassOpts').hidden = st.glass === false; });
  renderThemeGrid($('setThemes'));
  $('sAcc').onclick = e => { const b = e.target.closest('[data-v]'); if (!b) return; st.accent = b.dataset.v; $('sAcc').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); saveSet(); applyTheme(); };
  $('sDim').oninput = e => { st.dim = +e.target.value; applyTheme(); }; $('sDim').onchange = saveSet;
  $('sGc').onclick = e => { const b = e.target.closest('button[data-v]'); if (!b) return; st.glassColor = b.dataset.v; $('sGc').querySelectorAll('button,.gc-own').forEach(x => x.classList.toggle('on', x === b)); saveSet(); applyTheme(); };
  $('sGcC').oninput = e => { st.glassColor = e.target.value; const o = e.target.closest('.gc-own'); o.querySelector('i').style.setProperty('--c', hexRgb(st.glassColor).join(',')); $('sGc').querySelectorAll('button,.gc-own').forEach(x => x.classList.toggle('on', x === o)); applyTheme(); };
  $('sGcC').onchange = saveSet;
  $('sGa').oninput = e => { st.ga = +e.target.value; applyTheme(); }; $('sGa').onchange = saveSet;
  $('sBlur').oninput = e => { st.blur = +e.target.value; $('sBlurV').textContent = st.blur + 'px'; applyTheme(); }; $('sBlur').onchange = saveSet;
  segOn('sZoom', v => { st.zoom = +v; applyZoom(); });
  swOn('sLite', 'lite', () => { lite(); applyTheme(); });
  swOn('sAnim', 'anim', applyTheme); swOn('sLive', 'liveBg', applyTheme);
  segOn('sBgQ', v => { st.bgQuality = +v; applyTheme(); }); segOn('sBgF', v => { st.bgFps = +v; applyTheme(); });
  segOn('sLang', v => { st.lang = v; I18N.set(v); });
  swDef('sLyrics', 'lyrics', () => { uiFlags(); lyricsLoad(S.cur); }); swOn('sRadioSide', 'showRadio', () => { uiFlags(); renderSide(); }); swOn('sMiniBtn', 'showMini', uiFlags);
  swDef('sAuto', 'autoRadio'); swOn('sSmart', 'smartMix'); swOn('sBootSnd', 'bootSnd', () => { if (st.bootSnd) bootSound(); });
  miniSetBind(); miniSetRefresh();
  if ($('sUiSnd')) $('sUiSnd').onclick = e => { st.uiSnd = st.uiSnd === false; e.currentTarget.classList.toggle('on', st.uiSnd !== false); saveSet(); if (PW.miniSetLook) PW.miniSetLook({ snd: st.uiSnd !== false }); if (st.uiSnd !== false) UISND.play('pop'); };
  if ($('sAutoStart')) { $('sAutoStart').onclick = async e => { const v = !st.autoStart; const r = PW.autostart ? await PW.autostart(v).catch(() => false) : false; st.autoStart = v; saveSet(); e.currentTarget.classList.toggle('on', v); if (v && !r) toast('Автозапуск включится в установленной программе', true); };
    if (PW.autostart) PW.autostart().then(r => { if (typeof r === 'boolean' && r !== !!st.autoStart && $('sAutoStart')) { st.autoStart = r; saveSet(); $('sAutoStart').classList.toggle('on', r); } }).catch(() => {}); } if ($('sReport')) $('sReport').onclick = reportOpen; swDef('sFade', 'fade'); swDef('sTray', 'tray', () => PW.trayClose && PW.trayClose(st.tray !== false)); swDef('sTint', 'tint', () => applyTint(S.cur)); swOn('sWidget', 'showWidget', placeDock);
  segOn('sEqP', v => { st.eqPreset = v; st.eq = EQ_PRESETS[v].g.slice(); applyEq(); el.querySelectorAll('[data-band]').forEach((r, i) => { r.value = st.eq[i]; r.nextElementSibling.textContent = (st.eq[i] > 0 ? '+' : '') + st.eq[i]; }); });
  el.querySelectorAll('[data-band]').forEach(r => r.oninput = () => { const i = +r.dataset.band; st.eq[i] = +r.value; r.nextElementSibling.textContent = (st.eq[i] > 0 ? '+' : '') + st.eq[i]; st.eqPreset = 'custom'; $('sEqP').querySelectorAll('button').forEach(x => x.classList.remove('on')); applyEq(); saveSet(); });
  swOn('sNotif', 'notify', () => { if (st.notify && window.Notification && Notification.permission === 'default') Notification.requestPermission(); });
  swOn('sToasts', 'toasts'); swOn('sHist', 'history');
  $('sClrH').onclick = () => { S.lib.history = []; saveLib(); toast('История очищена', true); };
  $('sClrS').onclick = () => { S.lib.plays = {}; saveLib(); toast('Статистика очищена', true); };
  $('sClrC').onclick = () => { Object.keys(localStorage).filter(k => k.startsWith('pw_c_')).forEach(k => localStorage.removeItem(k)); toast('Кэш очищен', true); };
  $('sGh').onchange = e => { st.githubClientId = e.target.value.trim(); saveSet(); toast('Сохранено', true); };
  if ($('sIn')) $('sIn').onclick = ghLogin;
  $('sAccts').onclick = () => go('accts');
  if ($('sOut')) $('sOut').onclick = async () => { await PW.ghLogout(); S.gh = null; ls.set('pw_gh', null); renderAcc(); renderSettings(); toast('Вышел из GitHub — библиотека осталась на компьютере', true); };
  if ($('sNow')) $('sNow').onclick = () => ghSync(true);
  $('sYtGo').onclick = () => ytImport($('sYt').value); $('sYt').onkeydown = e => { if (e.key === 'Enter') ytImport(e.target.value); };
  $('sExp').onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(S.lib, null, 2)], { type: 'application/json' })); a.download = 'rythm-library.json'; a.click(); };
  $('sImp').onclick = () => { const i = document.createElement('input'); i.type = 'file'; i.accept = '.json'; i.onchange = async () => { try { mergeLib(JSON.parse(await i.files[0].text())); saveLib(); renderSide(); toast('Библиотека загружена', true); } catch { toast('Не тот файл', true); } }; i.click(); };
}
/* эквалайзер (для своих mp3), размер интерфейса, окно видео */
const EQ_BANDS = [60, 230, 910, 3600, 14000];
const EQ_PRESETS = { flat: { name: 'Ровно', g: [0, 0, 0, 0, 0] }, bass: { name: 'Басы', g: [7, 4, 0, -1, 1] }, phonk: { name: 'Фонк', g: [9, 5, -1, 2, 3] }, vocal: { name: 'Голос', g: [-2, 0, 4, 3, 0] }, bright: { name: 'Яркий', g: [0, -1, 1, 4, 6] } };
let eqNodes = null;
function applyEq() { if (eqNodes) eqNodes.forEach((f, i) => f.gain.value = S.set.eq[i] || 0); }
function applyZoom() { const z = S.set.zoom || 1; if (PW.zoom) PW.zoom(z); else document.documentElement.style.zoom = z; }
/* ======================= ДЖЕМ: слушать вместе с друзьями (без своего сервера) =======================
   Комната — секретный Gist на GitHub хоста. Хост пишет туда, что играет; друзья читают и включают то же самое.
   Друзья предлагают треки комментариями к этому Gist, хост добавляет их в очередь. Нужен вход в GitHub у всех. */
const JAM = { on: false, role: null, id: null, poll: null, beat: null, last: null, seen: new Set(), guests: new Map(), lastPush: 0 };
const JAM_FILE = 'rythm-jam.json';
const jamTrack = t => t && (t.src === 'sc' || t.src === 'yt' || t.src === 'sp') ? slim(t) : null;
/* ======================= 3.6.5: ДРУЗЬЯ, КОМНАТЫ, ДОСТИЖЕНИЯ — всё через GitHub, без своего сервера =======================
   Профиль: публичная заметка (gist) fleam-profile.json — в сети ли, что играет, значки, корона.
   Заявки, ответы и приглашения — комментарии к профилю друга (автора подтверждает сам GitHub, подделать нельзя).
   Комната: закрытая заметка ведущего; гости пишут комментарии (чат, предложения, управление), ведущий собирает их в общее состояние. */
const SOCF = 'fleam-profile.json';
const CROWN = { whyrytm: 'Создатель FLEAM' };
/* приватность: публичный «почтовый ящик» содержит только ключ шифрования (по нему находят, что у тебя есть FLEAM).
   Всё остальное — в закрытой заметке, её номер получают только друзья, и то зашифрованным (ECDH + AES-GCM). */
const b64 = u8 => btoa(String.fromCharCode(...new Uint8Array(u8))), unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const CK = { alg: { name: 'ECDH', namedCurve: 'P-256' } };
async function ckEnsure() {
  if (CK.priv) return; let k = ls.get('pw_ck', null);
  if (!k) { const kp = await crypto.subtle.generateKey(CK.alg, true, ['deriveKey']); k = { pub: await crypto.subtle.exportKey('jwk', kp.publicKey), priv: await crypto.subtle.exportKey('jwk', kp.privateKey) }; ls.set('pw_ck', k); }
  CK.pubJwk = { kty: k.pub.kty, crv: k.pub.crv, x: k.pub.x, y: k.pub.y }; CK.priv = await crypto.subtle.importKey('jwk', k.priv, CK.alg, false, ['deriveKey']);
}
async function ckShared(pubJwk) { const pub = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: pubJwk.x, y: pubJwk.y }, CK.alg, false, []); return crypto.subtle.deriveKey({ name: 'ECDH', public: pub }, CK.priv, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']); }
async function ckSeal(pubJwk, obj) { const key = await ckShared(pubJwk), iv = crypto.getRandomValues(new Uint8Array(12)); return { iv: b64(iv), d: b64(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(obj)))) }; }
async function ckOpen(pubJwk, box) { try { const key = await ckShared(pubJwk); return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv) }, key, unb64(box.d)))); } catch { return null; } }
const SOC = { seenIds: ls.get('pw_sseen', []), sid: ls.get('pw_sgid', null), pubs: ls.get('pw_fpubs', {}), gid: ls.get('pw_pgid', null), fr: ls.get('pw_friends', {}), req: ls.get('pw_freq', { in: {}, out: {} }), inv: [], gids: ls.get('pw_fgids', {}), seen: new Set(), started: false, pubAt: 0, pubKey: '', frAt: 0, found: null, q: '' };
const socSave = () => { ls.set('pw_friends', SOC.fr); ls.set('pw_freq', SOC.req); ls.set('pw_fgids', SOC.gids); ls.set('pw_fpubs', SOC.pubs); };
const SOCS = 'fleam-status.json';
const isOnline = d => !!(d && d.at && Date.now() - d.at < 3 * 60e3);
const agoTxt = at => { if (!at) return 'не в сети'; const m = Math.round((Date.now() - at) / 60e3); return m < 60 ? `был(а) ${m} мин назад` : m < 1440 ? `был(а) ${Math.round(m / 60)} ч назад` : `был(а) ${Math.round(m / 1440)} дн назад`; };
const socLogin = () => S.gh && S.gh.login;
// чей это профиль FLEAM: ищем заметку с файлом fleam-profile.json у пользователя GitHub
async function socFindGid(login, fresh) {
  if (!fresh && SOC.gids[login]) return SOC.gids[login];
  const r = await PW.gh('GET', `/users/${encodeURIComponent(login)}/gists?per_page=100`);
  if (r.status !== 200 || !Array.isArray(r.data)) return null;
  const g = r.data.find(x => x.files && x.files[SOCF]); if (!g) return null;
  SOC.gids[login] = g.id; socSave(); return g.id;
}
async function socPub(login, fresh) {
  if (!fresh && SOC.pubs[login]) return SOC.pubs[login];
  const g = await socFindGid(login, fresh); if (!g) return null;
  const r = await PW.gh('GET', '/gists/' + g); if (r.status !== 200 || !r.data.files || !r.data.files[SOCF]) return null;
  let d; try { d = JSON.parse(r.data.files[SOCF].content); } catch { return null; }
  if (!d.pub || !d.pub.x) return null; SOC.pubs[login] = d.pub; socSave(); return d.pub;
}
function socProfile() {
  const D = profData(), me = socLogin();
  const now = S.set.hideNow || !S.cur || !S.playing || S.cur.src === 'file' ? null : { title: String(S.cur.title || '').slice(0, 120), artist: String(S.cur.artist || '').slice(0, 80), cover: /^https:/.test(S.cur.cover || '') ? S.cur.cover : '' };
  return { v: 1, app: 'FLEAM', login: me, name: (S.set.profName || me || '').slice(0, 40), avatar: socMyAva(), banner: S.set.profBannerS || '', at: Date.now(), ver: S.cfg && S.cfg.version || '', now,
    crown: CROWN[me] || '', badges: D.B.filter(b => b.v >= b.max).map(b => b.id), h: Math.round(D.h), tracks: D.nTr, friends: Object.keys(SOC.fr).slice(0, 200) };
}
async function socEnsure() {
  await ckEnsure();
  const box = JSON.stringify({ app: 'FLEAM', v: 2, pub: CK.pubJwk });
  if (SOC.gid) { const r = await PW.gh('GET', '/gists/' + SOC.gid); if (!(r.status === 200 && r.data.files && r.data.files[SOCF])) SOC.gid = null; else if (r.data.files[SOCF].content !== box) await PW.gh('PATCH', '/gists/' + SOC.gid, { files: { [SOCF]: { content: box } } }); }
  if (!SOC.gid) {
    const own = await PW.gh('GET', '/gists?per_page=100');
    const g = own.status === 200 && Array.isArray(own.data) ? own.data.find(x => x.files && x.files[SOCF] && x.public) : null;
    if (g) { SOC.gid = g.id; await PW.gh('PATCH', '/gists/' + g.id, { files: { [SOCF]: { content: box } } }); }
    else { const r = await PW.gh('POST', '/gists', { description: 'FLEAM', public: true, files: { [SOCF]: { content: box } } }); if (r.status !== 201) return null; SOC.gid = r.data.id; }
  }
  if (SOC.sid) { const r = await PW.gh('GET', '/gists/' + SOC.sid); if (!(r.status === 200 && r.data.files && r.data.files[SOCS])) SOC.sid = null; }
  if (!SOC.sid) { const r = await PW.gh('POST', '/gists', { description: 'FLEAM', public: false, files: { [SOCS]: { content: JSON.stringify(socProfile()) } } }); if (r.status !== 201) return null; SOC.sid = r.data.id; }
  ls.set('pw_pgid', SOC.gid); ls.set('pw_sgid', SOC.sid); return SOC.gid;
}
async function socPublish(force) {
  if (!SOC.sid) return;
  const p = socProfile(), key = JSON.stringify([p.now, p.badges, p.friends, p.name, p.crown]);
  if (!force && key === SOC.pubKey && Date.now() - SOC.pubAt < 60e3) return;    // раз в минуту — «в сети»; смена трека — сразу (не чаще 15 с)
  if (!force && key !== SOC.pubKey && Date.now() - SOC.pubAt < 15e3) return;
  SOC.pubAt = Date.now(); SOC.pubKey = key;
  await PW.gh('PATCH', '/gists/' + SOC.sid, { files: { [SOCS]: { content: JSON.stringify(p) } } });
}
const socSay = async (login, msg, secret) => {
  const g = await socFindGid(login); if (!g) return false;
  const body = { app: 'FLEAM', ...msg, pub: CK.pubJwk };
  if (secret) { const pub = await socPub(login); if (!pub) return false; body.box = await ckSeal(pub, secret); }
  const r = await PW.gh('POST', `/gists/${g}/comments`, { body: JSON.stringify(body) }); return r.status === 201;
};
// входящие: заявки, ответы, приглашения (комментарии к моему профилю)
async function socPoll() {
  if (!SOC.gid) return;
  const r = await PW.gh('GET', `/gists/${SOC.gid}/comments?per_page=100`); if (r.status !== 200 || !Array.isArray(r.data)) return;
  let ch = false;
  for (const c of r.data) {
    if (SOC.seen.has(c.id)) continue; SOC.seen.add(c.id);
    const from = c.user && c.user.login, ava = c.user && c.user.avatar_url || ''; if (!from || from === socLogin()) continue;
    let m; try { m = JSON.parse(c.body); } catch { m = null; }
    if (m && m.app === 'FLEAM') {
      const sec = m.box && m.pub && m.pub.x ? await ckOpen(m.pub, m.box) : null;   // открыть может только адресат
      if (m.pub && m.pub.x) SOC.pubs[from] = m.pub;
      if (sec && sec.sid && (SOC.fr[from] || m.t === 'freq')) { if (SOC.fr[from]) SOC.fr[from].sid = sec.sid; else (SOC.req.in[from] || (SOC.req.in[from] = {})).sid = sec.sid; }
      if (m.t === 'freq') {
        if (SOC.fr[from]) socSay(from, { t: 'fok' }, { sid: SOC.sid });
        else if (SOC.req.out[from]) { await socAccept(from, ava, true); }          // встречные заявки — сразу друзья
        else { SOC.req.in[from] = { ...(SOC.req.in[from] || {}), at: Date.parse(c.created_at) || Date.now(), avatar: ava }; toast('👋 ' + from + ' хочет добавить тебя в друзья', true); }
      }
      if (m.t === 'fok' && SOC.req.out[from]) { delete SOC.req.out[from]; SOC.fr[from] = { avatar: ava, since: Date.now(), sid: sec && sec.sid }; toast('🤝 ' + from + ' теперь в друзьях', true); achBump('friendsMax', Object.keys(SOC.fr).length, true); socPublish(true); }
      if (m.t === 'deny') delete SOC.req.out[from];
      if (m.t === 'unf') { delete SOC.fr[from]; delete SOC.req.out[from]; }
      if (m.t === 'inv' && SOC.fr[from] && sec && sec.room) { SOC.inv = SOC.inv.filter(x => x.from !== from); SOC.inv.push({ from, avatar: ava, room: String(sec.room).replace(/[^0-9a-f]/gi, ''), name: String(sec.name || 'Комната').slice(0, 60), at: Date.now() }); socInvitePop(SOC.inv[SOC.inv.length - 1]); }
      if (m.t === 'dm' && SOC.fr[from] && sec && sec.x) dmGot(from, sec.x, Date.parse(c.created_at) || Date.now(), sec.tr);
      ch = true;
    }
    PW.gh('DELETE', `/gists/${SOC.gid}/comments/${c.id}`);                        // разобрали — убираем (профиль публичный)
  }
  SOC.seenIds = [...SOC.seen].slice(-400); ls.set('pw_sseen', SOC.seenIds);   // разобранное не повторяем после перезапуска
  if (ch) { socSave(); if (S.page === 'friends') renderFriends(); }
}
async function socRefreshFriends() {
  for (const l of Object.keys(SOC.fr)) {
    const sid = SOC.fr[l].sid; if (!sid) continue;                                   // номер закрытого статуса друг прислал при дружбе
    const r = await PW.gh('GET', '/gists/' + sid);
    if (r.status !== 200 || !r.data.files || !r.data.files[SOCS]) continue;
    let d; try { d = JSON.parse(r.data.files[SOCS].content); } catch { continue; }
    SOC.fr[l] = { ...SOC.fr[l], data: d, avatar: d.avatar || SOC.fr[l].avatar };
  }
  SOC.frAt = Date.now(); socSave(); if (S.page === 'friends') renderFriends();
}
async function socRequest(login) {
  login = String(login || '').trim().replace(/^@/, ''); if (!login) return;
  if (login.toLowerCase() === (socLogin() || '').toLowerCase()) return toast('Это ты 🙂', true);
  if (SOC.fr[login]) return toast('Уже в друзьях', true);
  if (SOC.req.in[login]) return socAccept(login, SOC.req.in[login].avatar);
  const ok = await socSay(login, { t: 'freq' }, { sid: SOC.sid });
  if (!ok) return toast(`У ${login} ещё нет FLEAM — скинь ему ссылку на сайт`, true);
  SOC.req.out[login] = { at: Date.now() }; socSave(); toast('Заявка отправлена', true); if (S.page === 'friends') renderFriends();
}
async function socAccept(login, ava, quiet) {
  const sid = (SOC.req.in[login] || {}).sid || (SOC.fr[login] || {}).sid;
  delete SOC.req.in[login]; delete SOC.req.out[login]; SOC.fr[login] = { avatar: ava || '', since: Date.now(), sid }; socSave();
  await socSay(login, { t: 'fok' }, { sid: SOC.sid }); if (!quiet) toast('🤝 ' + login + ' теперь в друзьях', true); else toast('🤝 ' + login + ' теперь в друзьях', true);
  achBump('friendsMax', Object.keys(SOC.fr).length, true); socPublish(true); socRefreshFriends();
}
async function socDeny(login) { delete SOC.req.in[login]; socSave(); socSay(login, { t: 'deny' }); renderFriends(); }
async function socRemove(login) { if (!confirm(`Убрать ${login} из друзей?`)) return; delete SOC.fr[login]; socSave(); socSay(login, { t: 'unf' }); socPublish(true); renderFriends(); }
async function socInvite(login) {
  if (!JAM.on || JAM.role !== 'host') return toast('Сначала создай комнату', true);
  const ok = await socSay(login, { t: 'inv' }, { room: JAM.id, name: JAM.name || 'Комната' });
  toast(ok ? '📨 Приглашение отправлено ' + login : 'Не получилось отправить приглашение', true);
}
async function socSearch(q) {
  q = String(q || '').trim().replace(/^@/, ''); SOC.q = q; if (!q) { SOC.found = null; return renderFriends(); }
  SOC.found = 'busy'; renderFriends();
  const out = new Map();
  const ex = await PW.gh('GET', '/users/' + encodeURIComponent(q)); if (ex.status === 200 && ex.data && ex.data.login) out.set(ex.data.login, { login: ex.data.login, avatar: ex.data.avatar_url });
  const s = await PW.gh('GET', `/search/users?q=${encodeURIComponent(q + ' in:login')}&per_page=8`);
  if (s.status === 200 && s.data && Array.isArray(s.data.items)) for (const u of s.data.items) if (!out.has(u.login)) out.set(u.login, { login: u.login, avatar: u.avatar_url });
  const list = [...out.values()].filter(u => u.login !== socLogin()).slice(0, 8);
  await Promise.all(list.map(async u => { u.fleam = !!(await socPub(u.login, true)); }));
  list.sort((a, b) => (b.fleam - a.fleam) || (a.login.toLowerCase() === q.toLowerCase() ? -1 : 0));
  if (SOC.q === q) { SOC.found = list; renderFriends(); }
}
async function socStart() {
  if (SOC.started || !socLogin()) return; SOC.started = true;
  if (!await socEnsure()) { SOC.started = false; return; }
  await socPublish(true); socPoll(); socRefreshFriends();
  setInterval(() => { if (socLogin()) socPublish(); }, 20e3);
  setInterval(() => { if (socLogin()) socPoll(); }, 20e3);
  setInterval(() => { if (socLogin() && (S.page === 'friends' || Date.now() - SOC.frAt > 120e3)) socRefreshFriends(); }, 30e3);
}
SOC.seenIds.forEach(id => SOC.seen.add(id));
setInterval(() => { if (socLogin() && !SOC.started) socStart(); }, 3000);

/* ---- страница «Друзья» ---- */
function frBadges(d) {
  const all = achList(); const ids = (d && d.badges) || [];
  return ids.map(id => all.find(b => b.id === id)).filter(Boolean).slice(-5).map(b => `<i class="fr-bd" title="${esc(b.n)}" style="--g1:${b.g.split(',')[0]};--g2:${b.g.split(',')[1]}">${b.ic}</i>`).join('');
}
const crownSvg = '<svg class="crown" viewBox="0 0 24 24"><path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5z" fill="currentColor"/></svg>';
/* ---- достижения ---- */
const achC = () => S.lib.ach || (S.lib.ach = {});
function achBump(k, v, max) { const a = achC(); const old = a[k] || 0; a[k] = max ? Math.max(old, v) : old + (v || 1); if (a[k] !== old) { const before = achList().filter(b => b.v >= b.max).length; saveLib(); const after = achList().filter(b => b.v >= b.max); if (after.length > before) { const nb = after[after.length - 1]; toast('🏆 Новое достижение: ' + nb.n, true); } } }
function achList() { return profData().B; }
function renderAch() {
  const el = P('ach'); if (!el) return; const B = achList(), got = B.filter(b => b.v >= b.max).length, pc = Math.round(got / B.length * 100);
  const cats = [...new Set(B.map(b => b.cat))];
  el.innerHTML = `<div class="ach-top"><div class="ach-ring" style="--p:${pc}"><b>${got}</b><small>из ${B.length}</small></div><div><h1>Достижения</h1><p class="sub">Слушай, зови друзей, устраивай комнаты — значки видят твои друзья.</p></div></div>
    ${cats.map(c => `<h2 class="pf-h">${esc(c)} <small>${B.filter(b => b.cat === c && b.v >= b.max).length} из ${B.filter(b => b.cat === c).length}</small></h2>
      <div class="pf-badges">${B.filter(b => b.cat === c).map((b, i) => { const ok = b.v >= b.max, p = Math.min(100, b.v / b.max * 100); return `<div class="pf-b ${ok ? 'ok' : ''} ${b.crown ? 'crowned' : ''}" style="--g1:${b.g.split(',')[0]};--g2:${b.g.split(',')[1]};animation-delay:${i * 40}ms"><div class="pf-bi">${b.ic}</div><b>${esc(b.n)}</b><small>${esc(b.d)}</small>${ok ? '<em>получен</em>' : `<div class="pf-bp"><i style="width:${p}%"></i></div><small class="pf-bn">${Math.floor(Math.min(b.v, b.max))} / ${b.max}</small>`}</div>`; }).join('')}</div>`).join('')}`;
}

/* ---- комнаты (джем 2.0): название, права гостей, очередь «кто добавил», чат, участники ---- */
const jamT = t => { const s = jamTrack(t); if (!s) return null; const m = t.src === 'sp' && SPMAP[t.id] && typeof SPMAP[t.id] === 'object' ? SPMAP[t.id] : null;
  return { ...s, ...(t.by ? { by: String(t.by).slice(0, 40) } : {}), ...(m && /^(yt|sc)$/.test(m.src) ? { alt: { src: m.src, id: m.id } } : {}) }; };
Object.assign(JAM, { name: '', perms: { add: true, edit: false, ctl: false }, chat: [], members: new Map(), mix: new Map(), tab: 'q', pend: [], sy: { seq: 0, ph: 'pause', base: 0, off: 0, k: '', rdy: new Set(), t0: 0, hostRdy: false }, kicked: new Set(), invited: new Map() });
function jamState() {
  const y = JAM.sy;
  return { v: 3, host: S.gh.login, hostAva: socMyAva(), name: JAM.name, perms: JAM.perms, track: jamT(S.cur), playing: S.playing, pos: S.pos, at: Date.now(),
    next: S.queue.slice(S.qi + 1, S.qi + 41).map(jamT).filter(Boolean), members: [...JAM.members].map(([l, m]) => ({ l, a: m.a || '' })), chat: JAM.chat.slice(-80), mix: [...JAM.mix.keys()],
    seq: y.seq, ph: y.ph, base: Math.round(y.base), off: +(+y.off || 0).toFixed(2), hb: Math.round(srvNow()), kick: [...JAM.kicked] };
}
// отправки идут строго по одной: иначе старое состояние могло прийти позже нового
async function jamPush(force) {
  if (!JAM.on || JAM.role !== 'host') return;
  if (JAM.pushBusy) { JAM.pushAgain = true; return; }
  const now = Date.now(); if (!force && now - JAM.lastPush < 1500) return; JAM.lastPush = now;
  JAM.pushBusy = true; try { await jgh('PATCH', '/gists/' + JAM.id, { files: { [JAM_FILE]: { content: JSON.stringify(jamState()) } } }); } catch {} finally { JAM.pushBusy = false; }
  if (JAM.pushAgain && JAM.on) { JAM.pushAgain = false; return jamPush(true); }
}
function jamCreate() {
  if (!S.gh) return toast('Для комнаты войди в GitHub (страница «Аккаунты»)', true);
  const sw = (id, on, t, d) => `<label class="jm-sw"><input type="checkbox" id="${id}" ${on ? 'checked' : ''}><span class="jm-t"></span><div><b>${t}</b><small>${d}</small></div></label>`;
  modal(`<h3>Новая комната</h3><p class="sub">Друзья услышат то же, что и ты, и смогут писать в чат.</p>
    <label class="jm-l">Название комнаты</label><input id="jmName" maxlength="40" value="${esc('Комната ' + S.gh.login)}" spellcheck="false">
    <label class="jm-l">Что могут гости</label>${sw('jmAdd', true, 'Добавлять треки', 'в общую очередь')}${sw('jmEdit', false, 'Менять порядок и удалять', 'треки в очереди')}${sw('jmCtl', false, 'Управлять плеером', 'пауза, следующий, предыдущий')}
    <div class="btns"><button class="btn" id="jmGo">Создать комнату</button><button class="btn ghost" id="jmX">Отмена</button></div>`);
  $('jmX').onclick = closeModal;
  $('jmGo').onclick = () => { const o = { name: $('jmName').value.trim().slice(0, 40) || 'Комната', perms: { add: $('jmAdd').checked, edit: $('jmEdit').checked, ctl: $('jmCtl').checked } }; closeModal(); jamOpen(o); };
}
async function jamOpen(o) {
  const r = await PW.gh('POST', '/gists', { description: 'FLEAM — комната «' + o.name + '»', public: false, files: { [JAM_FILE]: { content: '{}' } } });
  if (r.status !== 201) {
    const msg = (r.data && r.data.message) || String(r.status);
    if (r.status === 403 || r.status === 404 || /personal access token|not accessible/i.test(msg)) { toast('У токена GitHub нет доступа к Gist — войди заново с новым токеном', true); return ghLogin(); }
    return toast('GitHub не создал комнату: ' + msg, true);
  }
  Object.assign(JAM, { on: true, role: 'host', id: r.data.id, seen: new Set(), guests: new Map(), members: new Map(), mix: new Map(), chat: [], since: Date.now(), name: o.name, perms: o.perms, tab: 'q', kicked: new Set(), invited: new Map() });
  jamSyReset(); await jamPush(true); jamHostLoops();
  ls.set('pw_jam', { role: 'host', id: JAM.id, name: JAM.name, perms: JAM.perms }); achBump('rooms'); renderJam(); toast('Комната создана — позови друзей', true);
}
// куда ставить предложенный трек: после уже предложенных, чтобы шли по очереди
function jamInsert(t) { let j = S.qi + 1; while (S.queue[j] && S.queue[j].by) j++; S.queue.splice(Math.max(0, j), 0, { ...t }); if (S.qi < 0) loadAt(0, true); saveQueue(); renderQueue(); }
async function jamHostPoll() {
  if (JAM.polling) return; JAM.polling = true; JAM.lastPoll = Date.now();
  let r; try { r = await jgh('GET', `/gists/${JAM.id}/comments?per_page=100`); } finally { JAM.polling = false; }
  if (!JAM.on || JAM.role !== 'host' || !r || r.status !== 200 || !Array.isArray(r.data)) return;
  let ch = false;
  for (const c of r.data) {
    if (JAM.seen.has(c.id)) continue; JAM.seen.add(c.id);
    jgh('DELETE', `/gists/${JAM.id}/comments/${c.id}`);
    if (Date.parse(c.created_at) < (JAM.since || 0) - 10000) continue;
    let m; try { m = JSON.parse(c.body); } catch { continue; }
    const who = c.user && c.user.login || 'друг', ava = c.user && c.user.avatar_url || '';
    if (m.t === 'join') { if (JAM.kicked.has(who)) continue; const was = JAM.members.has(who); JAM.members.set(who, { a: ava, at: Date.now() }); JAM.guests.set(who, Date.now()); JAM.invited.delete(who); const gv = String(m.v || ''), mm = JAM.members.get(who); if (gv) mm.v3 = true; mm.since = mm.since || Date.now();
      if (!was) { JAM.chat.push({ s: 1, x: who + ' зашёл в комнату', at: Date.now() }); toast('👋 ' + who + ' в комнате', true); logE('jam', 'гость зашёл', who, gv || 'старая версия'); }
      ch = true; }
    if (m.t === 'leave') { JAM.members.delete(who); JAM.guests.delete(who); JAM.chat.push({ s: 1, x: who + ' вышел', at: Date.now() }); ch = true; }
    if (!JAM.members.has(who)) continue;                                           // команды — только от тех, кто в комнате
    JAM.members.get(who).at = Date.now(); if (m.t === 'rdy' || m.t === 'hb') JAM.members.get(who).v3 = true;
    if (m.t === 'rdy' && m.seq === JAM.sy.seq) { JAM.sy.rdy.add(who); logE('jam', 'готов', who, m.fail ? 'не загрузился' : '', Date.now() - JAM.sy.t0 + ' мс'); if (m.fail) JAM.chat.push({ s: 1, x: `у ${who} этот трек не загрузился`, at: Date.now() }); jamTryStart(); }
    if (m.t === 'chat' && m.x) { const tr = shareT(m.tr); JAM.chat.push({ u: who, a: ava, x: tr ? shareX(tr) : String(m.x).slice(0, 400), at: Date.now(), ...(tr ? { tr } : {}) }); ch = true; }
    if (m.t === 'suggest' && m.track && ['sc', 'yt', 'sp'].includes(m.track.src) && JAM.perms.add) { jamInsert({ ...slim(m.track), by: who }); toast(`♫ ${who} добавил: ${m.track.title}`, true); ch = true; }
    if (m.t === 'mix' && Array.isArray(m.tracks)) { const tr = m.tracks.filter(t => t && ['sc', 'yt', 'sp'].includes(t.src) && t.id).slice(0, 20).map(slim); if (tr.length) { const had = JAM.mix.has(who); JAM.mix.set(who, tr); if (!had) JAM.chat.push({ s: 1, x: `🎲 ${who} закинул в микс ${tr.length} ${tr.length % 10 === 1 && tr.length % 100 !== 11 ? 'трек' : [2, 3, 4].includes(tr.length % 10) && ![12, 13, 14].includes(tr.length % 100) ? 'трека' : 'треков'}`, at: Date.now() }); ch = true; } }
    if (m.t === 'ctl' && JAM.perms.ctl) { if (m.a === 'toggle') toggle(); if (m.a === 'next') next(); if (m.a === 'prev') prev(); ch = true; }
    if (m.t === 'q' && JAM.perms.edit) {
      const i = S.qi + 1 + (+m.i | 0), it = S.queue[i];
      if (it && keyOf(it) === m.k) { if (m.a === 'del') S.queue.splice(i, 1); if (m.a === 'up' && i > S.qi + 1) S.queue.splice(i - 1, 0, S.queue.splice(i, 1)[0]); if (m.a === 'down' && i < S.queue.length - 1) S.queue.splice(i + 1, 0, S.queue.splice(i, 1)[0]); saveQueue(); renderQueue(); ch = true; }
    }
  }
  if (JAM.chat.length > 120) JAM.chat = JAM.chat.slice(-80);
  if (ch) { await jamPush(true); renderJam(true); }
}
async function jamJoin(code) {
  if (!S.gh) return toast('Для комнаты войди в GitHub (страница «Аккаунты»)', true);
  const id = String(code || '').trim().replace(/^.*gist\.github\.com\/[^/]+\//, '').replace(/[^0-9a-f]/gi, '');
  if (id.length < 20) return toast('Это не код комнаты', true);
  const r = await PW.gh('GET', '/gists/' + id);
  if (r.status !== 200 || !r.data.files || !r.data.files[JAM_FILE]) return toast('Комната не найдена', true);
  if (JAM.on) await jamLeave(JAM.id === id);
  Object.assign(JAM, { on: true, role: 'guest', id, last: null, state: null, host: r.data.owner && r.data.owner.login, tab: 'q', pend: [], gseq: null, gk: '', gPause: false, sentRdy: null });
  await jgh('POST', `/gists/${id}/comments`, { body: JSON.stringify({ t: 'join', v: (S.cfg && S.cfg.version) || '' }) }); logE('jam', 'зашёл в комнату', id.slice(0, 6));
  jamGuestLoops(); jamGuestPoll(); setTimeout(() => jamSendPicks(true), 1500);
  ls.set('pw_jam', { role: 'guest', id }); achBump('joins'); renderJam(); toast('Ты в комнате у ' + (JAM.host || 'друга'), true);
}
const jamSend = msg => jgh('POST', `/gists/${JAM.id}/comments`, { body: JSON.stringify(msg) });
function jamSuggest(t) {
  if (!JAM.on) return;
  if (JAM.role === 'host') { jamInsert({ ...slim(t), by: S.gh.login }); jamPush(true); return toast('➕ В очереди комнаты', true); }
  const st = JAM.state || {}; if (st.perms && !st.perms.add) return toast('Ведущий выключил добавление треков', true);
  jamSend({ t: 'suggest', track: slim(t) }); achBump('dj'); toast('♫ Отправлено в комнату', true);
}
/* ---- микс комнаты: каждый кидает свои любимые/частые треки, ведущий перемешивает всех вместе ---- */
function jamMixCard(st, host, people) {
  const got = new Set(st.mix || []), n = people.filter(p => got.has(p.l)).length, mine = got.has(S.gh && S.gh.login);
  return `<div class="jm-mix"><span>${icx('shuffle')}</span><div class="jm-nt"><b>Микс комнаты</b><small>${host ? `треки ${n} из ${people.length} — мешаю всех вместе` : mine ? 'твои треки уже в миксе' : 'закинь свои треки — ведущий перемешает всех'}</small></div><button class="btn sm" id="jmMix">${host ? 'Перемешать' : mine ? 'Обновить' : 'Закинуть'}</button></div>`;
}
function myPicks(n = 14) {
  const seen = new Set(), pool = [];
  const add = (t, w) => { if (!t || !['sc', 'yt', 'sp'].includes(t.src) || !t.id) return; const k = keyOf(t); if (seen.has(k)) return; seen.add(k); pool.push({ t: slim(t), w }); };
  Object.values(S.lib.plays || {}).sort((a, b) => (b.ms || 0) - (a.ms || 0)).slice(0, 40).forEach(p => add(p.t, 3 + Math.random() * 3));
  (S.lib.likes || []).slice(0, 60).forEach(t => add(t, 2 + Math.random() * 3));
  (S.lib.history || []).slice(0, 40).forEach(t => add(t, 1 + Math.random() * 2));
  return pool.sort((a, b) => b.w - a.w).slice(0, n).map(p => ({ ...p.t, title: String(p.t.title || '').slice(0, 140), artist: String(p.t.artist || '').slice(0, 100), cover: /^https:\/\//.test(p.t.cover || '') ? p.t.cover : '' }));
}
function jamSendPicks(quiet) {
  if (!JAM.on) return; const tr = myPicks();
  if (!tr.length) return quiet || toast('Пока нечего кидать в микс — послушай или лайкни пару треков', true);
  if (JAM.role === 'host') { JAM.mix.set(S.gh.login, tr); jamPush(true); }
  else jamSend({ t: 'mix', tracks: tr });
  if (!quiet) toast('🎲 Твои треки в миксе комнаты', true);
}
function jamMixAll() {
  if (!JAM.on || JAM.role !== 'host') return;
  if (!JAM.mix.has(S.gh.login)) JAM.mix.set(S.gh.login, myPicks());
  const lists = shuffled([...JAM.mix].filter(([l]) => l === S.gh.login || JAM.members.has(l)).map(([l, a]) => shuffled(a).map(t => ({ ...t, by: l }))));
  const have = new Set(S.queue.slice(S.qi).map(keyOf)), out = [];
  for (let k = 0; lists.some(a => a.length) && out.length < 60; k = (k + 1) % lists.length) { const t = lists[k].shift(); if (t && !have.has(keyOf(t))) { have.add(keyOf(t)); out.push(t); } }
  if (!out.length) return toast('Пока нечего мешать — пусть друзья закинут свои треки', true);
  let j = S.qi + 1; while (S.queue[j] && S.queue[j].by) j++;
  S.queue.splice(Math.max(0, j), 0, ...out); if (S.qi < 0) loadAt(0, true); saveQueue(); renderQueue();
  JAM.chat.push({ s: 1, x: `🎲 Микс комнаты: ${out.length} треков от ${lists.length} ${lists.length === 1 ? 'человека' : 'человек'}`, at: Date.now() });
  jamPush(true); toast('🎲 Наши треки перемешаны в очередь', true); popRender();
}
function jamChat(text, tr) {
  tr = shareT(tr); text = tr ? shareX(tr) : String(text || '').trim().slice(0, 400); if (!text || !JAM.on) return;
  achBump('msgs'); const ex = tr ? { tr } : {};
  if (JAM.role === 'host') { JAM.chat.push({ u: S.gh.login, a: socMyAva(), x: text, at: Date.now(), ...ex }); jamPush(true); }
  else { JAM.pend.push({ u: S.gh.login, a: socMyAva(), x: text, at: Date.now(), p: 1, ...ex }); jamSend({ t: 'chat', x: text, ...ex }); }
  renderJam(true);
}
function jamGuestCmd(m) { const st = JAM.state || {}; if (m.t === 'ctl' && !(st.perms && st.perms.ctl)) return toast('Плеером управляет ведущий', true); if (m.t === 'q' && !(st.perms && st.perms.edit)) return toast('Очередь меняет ведущий', true); jamSend(m); toast('Отправлено ведущему', true); }
async function jamLeave(silent) {
  clearInterval(JAM.poll); clearInterval(JAM.beat); clearInterval(JAM.tick); clearInterval(JAM.hbT); clearTimeout(JAM.goT); JAM.goT = 0;
  const was = JAM.on && JAM.role, id = JAM.id;
  if (was === 'host') { JAM.on = false; try { await jgh('PATCH', '/gists/' + id, { files: { [JAM_FILE]: { content: JSON.stringify({ v: 3, ended: true, hb: Math.round(srvNow()) }) } } }); } catch {} await jgh('DELETE', '/gists/' + id); }
  else if (was && !silent) jgh('POST', `/gists/${id}/comments`, { body: JSON.stringify({ t: 'leave' }) });
  holdEnd(); if (was === 'guest') { WD.want = false; try { S.engine && E[S.engine].pause(); } catch {} }
  Object.assign(JAM, { on: false, role: null, id: null, state: null, chat: [], pend: [], members: new Map(), mix: new Map(), guests: new Map(), kicked: new Set(), invited: new Map(), gseq: null, gk: '' }); ls.set('pw_jam', null);
  renderJam();
}
async function jamGuestPoll() {
  if (JAM.polling) return; JAM.polling = true; JAM.lastPoll = Date.now();
  let r; try { r = await jgh('GET', '/gists/' + JAM.id); } finally { JAM.polling = false; }
  if (!JAM.on || JAM.role !== 'guest' || !r) return;
  if (r.status === 404) { jamLeave(true); return toast('Комната закрыта', true); }
  if (r.status !== 200) return;
  let st; try { st = JSON.parse(r.data.files[JAM_FILE].content); } catch { return; }
  if (st.ended) { jamLeave(true); return toast('Ведущий завершил комнату', true); }
  if (S.gh && (st.kick || []).includes(S.gh.login)) { jamLeave(true); return toast('Ведущий убрал тебя из комнаты', true); }
  if (st.hb && CLK.n >= 2 && srvNow() - st.hb > 80e3) { jamLeave(true); return toast('Ведущий пропал — комната закрыта', true); }
  const old = JSON.stringify([JAM.state && JAM.state.chat && JAM.state.chat.length, JAM.state && JAM.state.next, JAM.state && JAM.state.members, JAM.state && JAM.state.track && JAM.state.track.id, JAM.state && JAM.state.playing, JAM.state && JAM.state.ph]);
  JAM.state = st; JAM.name = st.name || JAM.name;
  if (st.chat) JAM.pend = JAM.pend.filter(p => { const c = st.chat.find(c => c.u === p.u && c.x === p.x && c.at >= p.at - 30e3); if (c) MSG_SEEN.add(msgKey('jam:' + JAM.id, c)); return !c; });
  if (st.chat) st.chat.forEach(c => { if (c.tr) c.tr = shareT(c.tr); });   // своё сообщение дошло — убираем черновик
  if (st.v >= 3) jamGuestSync(st);
  else if (st.track) {   // старый ведущий (3.6.5–3.6.6)
    const want = st.pos + (st.playing ? (Date.now() - st.at) / 1000 : 0);
    if (!S.cur || keyOf(S.cur) !== JAM.gk) { S.queue = [jamPlayable(st.track), ...(st.next || []).map(jamPlayable)]; jamLoad0(); JAM.gk = keyOf(S.cur); setTimeout(() => S.engine && E[S.engine].seek(want + 1.5), 2500); }
    else { if (st.playing && !S.playing) E[S.engine].play(); if (!st.playing && S.playing) E[S.engine].pause(); }
  }
  const now = JSON.stringify([st.chat && st.chat.length, st.next, st.members, st.track && st.track.id, st.playing, st.ph]);
  if (now !== old) renderJam(true);
}

/* ======================= 3.6.7: СИНХРОННОЕ ВОСПРОИЗВЕДЕНИЕ =======================
   Общие часы — время серверов GitHub (из каждого ответа), поэтому разница часов на компах не мешает.
   Новый трек: у всех грузится без звука и встаёт на паузу в начале → каждый отвечает «готов» →
   ведущий назначает момент старта на пару секунд вперёд → все включают ровно в этот момент.
   Гости сами треки не переключают и не пропускают — только по команде ведущего. */
const CLK = { lo: -Infinity, hi: Infinity, n: 0 };
function clkSample(t0, t1, date) {
  const D = Date.parse(date); if (!D) return;
  const lo = D - t1, hi = D + 1000 - t0;                   // в заголовке — целые секунды: время сервера лежит в этом окне
  if (lo > CLK.hi || hi < CLK.lo || CLK.n > 80) { CLK.lo = lo; CLK.hi = hi; CLK.n = 0; } else { CLK.lo = Math.max(CLK.lo, lo); CLK.hi = Math.min(CLK.hi, hi); }
  CLK.n++;
}
const srvNow = () => Date.now() + (isFinite(CLK.lo) && isFinite(CLK.hi) ? (CLK.lo + CLK.hi) / 2 : 0);
async function jgh(m, p, b) { const t0 = Date.now(); const r = await PW.gh(m, p, b); const t1 = Date.now(); if (r && r.date) clkSample(t0, t1, r.date); return r; }
function jamSyReset() { JAM.sy = { seq: (JAM.sy && JAM.sy.seq || 0) + 1, ph: S.playing ? 'play' : 'pause', base: srvNow(), off: S.pos || 0, k: S.cur ? keyOf(S.cur) : '', rdy: new Set(), t0: 0, hostRdy: false }; }
// «держим» трек: грузится без звука, на первом же звуке — пауза в начале
function holdBegin(seq) {
  if (!JAM.hold) { JAM.hv = S.set.vol; ls.set('pw_hv', JAM.hv); S.set.vol = 0; try { S.engine && E[S.engine].vol(0); } catch {} }
  JAM.hold = { seq, k: '', ready: false };
}
function holdEnd() {
  if (!JAM.hold && JAM.hv == null) return; JAM.hold = null;
  if (JAM.hv != null) { S.set.vol = JAM.hv; JAM.hv = null; ls.set('pw_hv', null); try { S.engine && E[S.engine].vol(S.set.vol); } catch {} }
}
{ const _sp = setPlaying; setPlaying = function (on) {
    const h = JAM.hold;
    if (on && h && !h.ready && S.cur && keyOf(S.cur) === h.k) { h.ready = true; WD.want = false; try { E[S.engine].pause(); } catch {} _sp(false); try { E[S.engine].seek(0); } catch {} S.pos = 0; setTimeout(jamHeld, 0); return; }
    _sp(on);
  }; }
{ const _sp2 = setPlaying; setPlaying = function (on) { const was = S.playing; _sp2(on); if (was !== S.playing) for (const id of ['bPlay']) { const b = $(id); if (b) { b.classList.remove('swap'); void b.offsetWidth; b.classList.add('swap'); } } }; }
function jamHeld() {
  if (!JAM.on) return holdEnd();
  if (JAM.role === 'host') { JAM.sy.hostRdy = true; jamTryStart(); }
  else if (JAM.state) jamGuestSync(JAM.state);
}
// момент старта: base — время сервера, когда позиция равна off
function jamStartAt(base, off) {
  clearTimeout(JAM.goT);
  const fire = () => { JAM.goT = 0; holdEnd(); const want = off + Math.max(0, srvNow() - base) / 1000;
    try { if (want > .3) E[S.engine].seek(want); E[S.engine].play(); } catch {} WD.want = true; WD.mark(); JAM.lastFix = Date.now(); };
  const d = base - srvNow(); if (d > 25) JAM.goT = setTimeout(fire, d); else fire();
}
// ведущий: все готовы (или прошло 10 с) — назначаем старт
function jamTryStart() {
  const y = JAM.sy; if (!JAM.on || JAM.role !== 'host' || y.ph !== 'prep' || !y.hostRdy) return;
  const need = [...JAM.members].filter(([, m]) => m.v3 || Date.now() - (m.since || 0) < 45e3).map(([l]) => l), all = need.every(l => y.rdy.has(l));
  if (!all && Date.now() - y.t0 < 8000) return;
  logE('jam', 'старт', all ? 'все готовы' : 'не дождался: ' + need.filter(l => !y.rdy.has(l)).join(','), Date.now() - y.t0 + ' мс');
  y.ph = 'play'; y.off = 0; y.base = srvNow() + (need.length ? 2600 : 200);
  jamPush(true); jamStartAt(y.base, 0); renderJam(true);
}
// гость: что делать по состоянию ведущего
const jamPlayable = t => t && t.alt && /^(yt|sc)$/.test(t.alt.src) ? { ...t, src: t.alt.src, id: t.alt.id, spId: undefined } : { ...t };
function jamLoad0() { _loadAtRaw(0, true); }
function jamGuestSync(st) {
  if (!st.track || JAM.role !== 'guest') return;
  if (st.seq !== JAM.gseq || !S.cur || keyOf(S.cur) !== JAM.gk) {                 // новый трек — грузим заранее без звука
    JAM.gseq = st.seq; JAM.sentRdy = null; clearTimeout(JAM.goT); JAM.goT = 0;
    S.queue = [jamPlayable(st.track), ...(st.next || []).map(jamPlayable)]; S.qi = 0;
    holdBegin(st.seq); JAM.hold.k = keyOf(S.queue[0]); jamLoad0(); JAM.gk = keyOf(S.cur);
    jamWarm(S.queue.slice(1)); return;
  }
  const nx = (st.next || []).map(jamPlayable);
  if (JSON.stringify(nx.map(keyOf)) !== JSON.stringify(S.queue.slice(S.qi + 1).map(keyOf))) { S.queue = [S.cur, ...nx]; S.qi = 0; saveQueue(); renderQueue(); jamWarm(nx); }
  const h = JAM.hold;
  if (h) {
    if (!h.ready) return;                                                            // ещё грузится
    if (st.ph === 'prep') { if (JAM.sentRdy !== st.seq) { JAM.sentRdy = st.seq; jamSend({ t: 'rdy', seq: st.seq }); } return; }
    if (st.ph === 'play' && !JAM.goT) jamStartAt(st.base, st.off);
    return;
  }
  if (st.ph === 'pause') { if (S.playing) { WD.want = false; E[S.engine].pause(); logE('jam', 'ведущий поставил паузу'); } if (Math.abs(S.pos - st.off) > 2) E[S.engine].seek(st.off); return; }
  if (st.ph === 'play' && !JAM.gPause && !JAM.goT) {
    const want = st.off + (srvNow() - st.base) / 1000;
    if (want < 0) return jamStartAt(st.base, st.off);
    if (!S.playing) { E[S.engine].seek(want); E[S.engine].play(); WD.want = true; WD.mark(); JAM.lastFix = Date.now(); return; }
    if (S.engine === 'yt' && E.yt.ad) return;   // у гостя реклама YouTube — дождёмся конца, потом догоним
    if (Math.abs(S.pos - want) > 1.6 && Date.now() - (JAM.lastFix || 0) > 6000) { JAM.lastFix = Date.now(); logE('jam', 'догоняю', (want - S.pos).toFixed(1) + ' с'); E[S.engine].seek(want + .2); }
  }
}
// заранее готовим следующие треки комнаты: подбор для Spotify и начало потока SoundCloud
async function jamWarm(list) {
  const tok = JAM.warmTok = (JAM.warmTok || 0) + 1;
  for (const [n, t] of (list || []).slice(0, 6).entries()) {
    if (tok !== JAM.warmTok || !JAM.on) return;
    try {
      let id = t.src === 'sc' ? t.id : null;
      if (t.src === 'sp' && !spPrem()) { const m = await spMatch(t); id = m && m.src === 'sc' ? m.id : null; }
      if (id && n < 2 && PW.scStream && S.set.scDirect !== false && window.MediaSource) await segPrefetch(id);
    } catch {}
  }
}
// циклы: опрос раз в секунду, пока ждём старта, иначе раз в 3 с; сердцебиение
function jamHostLoops() {
  clearInterval(JAM.poll); clearInterval(JAM.beat); clearInterval(JAM.tick);
  JAM.poll = setInterval(() => { if (JAM.sy.ph === 'prep' || Date.now() - (JAM.lastPoll || 0) >= 2900) jamHostPoll(); }, 1000);
  JAM.beat = setInterval(() => jamPush(true), 15000);
  JAM.tick = setInterval(jamHostTick, 500);
}
function jamGuestLoops() {
  clearInterval(JAM.poll); clearInterval(JAM.hbT);
  JAM.poll = setInterval(() => { const st = JAM.state, fast = !st || st.ph === 'prep' || (JAM.hold && st.ph !== 'pause'); if (fast || Date.now() - (JAM.lastPoll || 0) >= 2900) jamGuestPoll(); }, 1000);
  JAM.hbT = setInterval(() => JAM.on && jamSend({ t: 'hb' }), 30000);
}
// ведущий: пауза/продолжение/перемотка/смена трека без гостей — сразу в комнату; отвалившиеся гости
function jamHostTick() {
  if (!JAM.on || JAM.role !== 'host') return; const y = JAM.sy;
  if (y.ph === 'prep') return jamTryStart();
  if (JAM.hold || JAM.goT) return;
  const k = S.cur ? keyOf(S.cur) : '', now = srvNow();
  if (k !== y.k) { y.seq++; y.k = k; y.ph = S.playing ? 'play' : 'pause'; y.off = S.pos || 0; y.base = now; jamWarm(S.queue.slice(S.qi + 1)); return jamPush(true); }
  // 3.6.9: короткие «паузы» плеера (подгрузка, реклама YouTube) не рассылаем гостям — только настоящую паузу дольше 1,2 с
  if (S.engine === 'yt' && E.yt.ad) { y.adAt = Date.now(); return; }
  if (y.ph === 'play' && !S.playing) { if (!y.pzAt) y.pzAt = Date.now(); if (Date.now() - y.pzAt < 1200) return; y.pzAt = 0; y.ph = 'pause'; y.off = S.pos || 0; logE('jam', 'пауза у ведущего'); return jamPush(true); }
  y.pzAt = 0;
  if (y.ph === 'pause' && S.playing) { y.ph = 'play'; y.off = S.pos || 0; y.base = now; logE('jam', 'продолжил'); return jamPush(true); }
  if (y.ph === 'play' && Math.abs((S.pos || 0) - (y.off + (now - y.base) / 1000)) > 2.5 && Date.now() - (y.adAt || 0) > 3000) { if ((y.drift = (y.drift || 0) + 1) < 2) return; y.drift = 0; logE('jam', 'перемотка/сдвиг у ведущего', (S.pos || 0).toFixed(1)); y.off = S.pos || 0; y.base = now; return jamPush(true); }
  y.drift = 0;
  if (!(JAM.tickN = (JAM.tickN || 0) + 1) || JAM.tickN % 10) return;
  for (const [l, m] of JAM.members) if (!m.v3 && !m.warned && Date.now() - (m.since || Date.now()) > 45e3) { m.warned = 1; JAM.chat.push({ s: 1, x: `у ${l} старая версия FLEAM — обновитесь оба до последней, иначе будет рассинхрон`, at: Date.now() }); toast(`У ${l} старая версия FLEAM — пусть обновится, иначе рассинхрон`, true); logE('jam', 'старая версия у', l); jamPush(true); renderJam(true); }
  let ch = false; for (const [l, m] of JAM.members) if (Date.now() - (m.at || 0) > 100e3 && m.v3) { JAM.members.delete(l); JAM.chat.push({ s: 1, x: l + ' отключился', at: Date.now() }); ch = true; }
  if (ch) { jamPush(true); renderJam(true); }
}
function jamKick(l) {
  if (!JAM.on || JAM.role !== 'host') return;
  JAM.members.delete(l); JAM.guests.delete(l); JAM.kicked.add(l); JAM.invited.delete(l); JAM.mix.delete(l);
  JAM.chat.push({ s: 1, x: l + ' убран из комнаты', at: Date.now() }); jamPush(true); renderJam(true); toast(l + ' убран из комнаты', true);
}
// загрузка трека у ведущего: если в комнате есть гости — сначала все грузят, потом общий старт
var _loadAtRaw = loadAt;
loadAt = function (i, play) {
  if (JAM.on && JAM.role === 'guest') { if (JAM.int) return _loadAtRaw(i, play); return toast('Ты в комнате — треки выбирает ведущий. Добавь свой через «⋯» → «Добавить в комнату»', true); }
  const hold = JAM.on && JAM.role === 'host' && play && JAM.members.size > 0 && S.queue.length;
  if (hold) { const y = JAM.sy; y.seq++; y.ph = 'prep'; y.rdy = new Set(); y.t0 = Date.now(); y.hostRdy = false; clearTimeout(JAM.goT); JAM.goT = 0; holdBegin(y.seq); }
  _loadAtRaw(i, play);
  if (hold) { JAM.hold.k = S.cur ? keyOf(S.cur) : ''; JAM.sy.k = JAM.hold.k; jamPush(true); renderJam(true); jamWarm(S.queue.slice(S.qi + 1)); }
};
{ const r0 = jamLoad0; jamLoad0 = function () { JAM.int = true; try { r0(); } finally { JAM.int = false; } }; }
// гость сам не переключает и не пропускает треки
{ const qs = quietSkip; quietSkip = function (t) {
    if (!(JAM.on && JAM.role === 'guest')) return qs(t);
    if (t && S.cur !== t) return; WD.want = false;
    if (JAM.hold && !JAM.hold.ready) { JAM.hold.ready = true; jamSend({ t: 'rdy', seq: JAM.hold.seq, fail: 1 }); JAM.sentRdy = JAM.hold.seq; }
    logE('jam', 'трек не загрузился у гостя', t ? t.artist + ' — ' + t.title : ''); toast('Этот трек у тебя не загрузился — ждём следующий', true); }; }
{ const oe = onEnded; onEnded = function () { if (JAM.on && JAM.role === 'guest') { WD.want = false; return setPlaying(false); } return oe(); }; }
{ const nx = next; next = function (auto) { if (JAM.on && JAM.role === 'guest') { if (!auto) jamGuestCmd({ t: 'ctl', a: 'next' }); return; } return nx(auto); }; }
{ const pv = prev; prev = function () { if (JAM.on && JAM.role === 'guest') return jamGuestCmd({ t: 'ctl', a: 'prev' }); return pv(); }; }
{ const tg = toggle; toggle = function () {
    if (!(JAM.on && JAM.role === 'guest')) return tg();
    if (S.playing) { JAM.gPause = true; WD.want = false; return E[S.engine].pause(); }
    JAM.gPause = false; const st = JAM.state; if (st && st.v >= 3 && st.ph === 'play') { const want = st.off + (srvNow() - st.base) / 1000; E[S.engine].seek(want); E[S.engine].play(); WD.want = true; WD.mark(); JAM.lastFix = Date.now(); return; }
    return tg(); }; }
{ const pl = playList; playList = function (list, i = 0, shuffle, keepRadio) {
    if (JAM.on && JAM.role === 'guest' && list && list.length) { const t = shuffle ? list[Math.floor(Math.random() * list.length)] : list[i]; return jamSuggest(t); }
    return pl(list, i, shuffle, keepRadio); }; }
// громкость не должна остаться нулевой, если программу закрыли во время загрузки трека в комнате
{ const hv = ls.get('pw_hv', null); if (hv != null && S.set) { S.set.vol = hv; ls.set('pw_hv', null); try { saveSet(); } catch {} } }

/* ======================= 3.6.6: панели «Комната» и «Друзья» (как всплывающие окна), личные сообщения, уведомления ======================= */
const POP = { mode: null, view: 'list', dm: null, creating: false };
const DMS = { m: ls.get('pw_dms', {}), unread: ls.get('pw_dmu', {}) };
const dmSave = () => { ls.set('pw_dms', DMS.m); ls.set('pw_dmu', DMS.unread); };
const unreadAll = () => Object.values(DMS.unread).reduce((a, b) => a + b, 0) + Object.keys(SOC.req.in).filter(l => !SOC.fr[l]).length;
function popEl() {
  let el = $('socPop'); if (el) return el;
  el = document.createElement('div'); el.id = 'socPop'; el.className = 'sp-pop'; document.body.appendChild(el);
  document.addEventListener('mousedown', e => { if (!POP.mode || e.target.closest('#socPop, #spSheet, #tbJam, #tbChat, #modal, #ntf, #menu')) return; popClose(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('spSheet')) return shareClose(); if (e.key === 'Escape' && POP.mode && !$('modal').classList.contains('on')) popClose(); });
  return el;
}
function popOpen(mode, view) {
  const el = popEl(); const same = POP.mode === mode && !view;
  if (same) return popClose();
  POP.mode = mode; POP.view = view || (mode === 'chat' ? 'list' : 'room'); POP.creating = false;
  el.classList.remove('out'); el.classList.add('on'); el.dataset.mode = mode;
  ['tbJam', 'tbChat'].forEach(id => $(id) && $(id).classList.toggle('on', (id === 'tbJam' ? 'room' : 'chat') === mode));
  popRender(); if (mode === 'chat') { socPoll(); socRefreshFriends(); }
}
// повторное нажатие на ту же иконку закрывает панель
function popToggle(mode) { if (POP.mode === mode) return popClose(); popOpen(mode); }
function popClose() { shareClose(); const el = $('socPop'); if (!el) return; POP.mode = null; el.classList.add('out'); setTimeout(() => { if (!POP.mode) el.classList.remove('on', 'out'); }, 220); ['tbJam', 'tbChat'].forEach(id => $(id) && $(id).classList.remove('on')); }
function popRender(keep) { if (!POP.mode) return; if (POP.mode === 'room') roomRender(keep); else chatRender(keep); }
function renderFriends() { if (POP.mode === 'chat') chatRender(true); tbBadge(); }
function renderJam(keep) { if (POP.mode === 'room') roomRender(keep); tbBadge(); }
let tbN = 0;
function tbBadge() { const b = $('tbChat'); if (!b) return; const n = unreadAll(); if (n > tbN) { b.classList.remove('bump'); void b.offsetWidth; b.classList.add('bump'); } tbN = n; b.dataset.n = n > 9 ? '9+' : n || ''; b.classList.toggle('has', n > 0); const j = $('tbJam'); if (j) j.classList.toggle('live', JAM.on); }
const avImg = (src, cls = '') => `<img class="${cls}" src="${esc(src || 'img/cover.svg')}" alt="" onerror="this.src='img/cover.svg'">`;
const frAva = l => { const f = SOC.fr[l] || {}; return (f.data && f.data.avatar) || f.avatar || ''; };
const frName = l => { const f = SOC.fr[l] || {}; return (f.data && f.data.name) || l; };
const icx = n => `<img class="pi" src="img/ic/g-${n}.svg" alt="">`;
const SENDI = '<svg class="sendi" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19.5V4.6M5.6 11 12 4.6 18.4 11"/></svg>';
const PLUSI = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5.5v13M5.5 12h13"/></svg>';
const PLAYI = '<svg viewBox="0 0 24 24" width="16" height="16"><path fill="currentColor" d="M8 5.6v12.8c0 .8.9 1.3 1.6.8l9.6-6.4c.6-.4.6-1.2 0-1.6L9.6 4.8C8.9 4.3 8 4.8 8 5.6z"/></svg>';
/* общий трек в чате: только то, что плеер умеет играть, обложка — только https */
const shareT = t => t && ['sc', 'yt', 'sp'].includes(t.src) && typeof t.id === 'string' && t.id.length < 300 ? { ...slim(t), title: String(t.title || '').slice(0, 140), artist: String(t.artist || '').slice(0, 100), cover: /^https:\/\//.test(t.cover || '') ? t.cover : '' } : null;
const shareX = t => '♫ ' + t.title + (t.artist ? ' — ' + t.artist : '');
/* анимация только для новых сообщений: при первом показе переписки ничего не прыгает */
const MSG_SEEN = new Set(), MSG_WARM = new Set();
const msgKey = (ctx, m) => ctx + '|' + (m.me ? '@me' : m.u || '') + '|' + m.x + '|' + m.at;
function msgAnim(ctx, m) { const k = msgKey(ctx, m); if (MSG_SEEN.has(k)) return ''; MSG_SEEN.add(k); return MSG_WARM.has(ctx) ? ' nw' : ''; }
let TRS = [];
function msgBody(m) {
  const t = m.tr; if (!t) return `<p>${esc(m.x)}</p>`;
  return `<button class="sp-tr" data-tr="${TRS.push(t) - 1}" title="Включить">${avImg(t.cover)}<div><b class="nt">${esc(t.title)}</b><small class="nt">${esc(t.artist || '')}</small></div><span class="sp-trp">${PLAYI}</span></button>`;
}
function playShared(t, btn) {
  if (!t) return; if (btn) { btn.classList.remove('hit'); void btn.offsetWidth; btn.classList.add('hit'); }
  if (JAM.on && JAM.role === 'guest') return jamSuggest(t);
  const k = keyOf(t), at = S.queue.findIndex((x, i) => i > S.qi && keyOf(x) === k); if (at > -1) S.queue.splice(at, 1);
  S.queue.splice(S.qi + 1, 0, { ...t }); loadAt(S.qi + 1, true); saveQueue(); renderQueue(); if (JAM.on) jamPush(true);
  toast('▶ ' + t.title, true);
}
/* «+» в чате — поделиться треком: сейчас играет, недавние, любимые, поиск по ним */
function shareSheet(onPick) {
  shareClose(true); const pop = popEl(), r = pop.getBoundingClientRect();
  const sh = document.createElement('div'); sh.id = 'spSheet'; sh.className = 'sp-sheet';
  Object.assign(sh.style, { left: r.left + 'px', width: r.width + 'px', bottom: (innerHeight - r.bottom) + 'px', maxHeight: Math.max(300, r.height - 40) + 'px' });
  const seen = new Set(), all = [];
  const add = (t, g) => { const x = shareT(t); if (!x) return; const k = keyOf(x); if (seen.has(k)) return; seen.add(k); all.push({ t: x, g }); };
  if (S.cur) add(S.cur, 'Сейчас играет'); (S.lib.history || []).slice(0, 40).forEach(t => add(t, 'Недавние')); (S.lib.likes || []).slice(0, 80).forEach(t => add(t, 'Любимые'));
  sh.innerHTML = `<div class="sp-sh-grab"></div><div class="sp-sh-h"><b>Поделиться треком</b><button class="sp-x" data-x>✕</button></div><div class="sp-search">${icx('search')}<input id="shQ" placeholder="Найти в своих треках" spellcheck="false"></div><div class="sp-sh-list"></div>`;
  document.body.appendChild(sh);
  const list = sh.querySelector('.sp-sh-list'), q = sh.querySelector('#shQ');
  const draw = () => { const f = q.value.trim().toLowerCase(); let g = '', i = 0; const rows = all.filter(x => !f || (x.t.title + ' ' + x.t.artist).toLowerCase().includes(f)).slice(0, 80);
    list.innerHTML = rows.length ? rows.map(x => `${x.g !== g ? `<small class="sp-k">${esc(g = x.g)}</small>` : ''}<button class="sp-row sp-shr" data-i="${all.indexOf(x)}" style="--d:${Math.min(i++, 12) * 22}ms">${avImg(x.t.cover, 'rc')}<div class="sp-rt"><b class="nt">${esc(x.t.title)}</b><small class="nt">${esc(x.t.artist)}</small></div><span class="sp-shs">${SENDI}</span></button>`).join('') : '<p class="sp-note">Ничего не нашлось</p>';
    list.querySelectorAll('[data-i]').forEach(b => b.onclick = () => { const t = all[+b.dataset.i].t; b.classList.add('sent'); setTimeout(() => { shareClose(); onPick(t); }, 260); }); };
  q.oninput = draw; draw(); sh.querySelector('[data-x]').onclick = () => shareClose();
  requestAnimationFrame(() => sh.classList.add('on')); setTimeout(() => q.focus(), 80); uiSnd && uiSnd('open');
}
function shareClose(now) { const sh = $('spSheet'); if (!sh) return; if (now) return sh.remove(); sh.classList.remove('on'); sh.classList.add('out'); setTimeout(() => sh.remove(), 260); }


function sendFx(b) { if (!b) return; b.classList.remove('go'); void b.offsetWidth; b.classList.add('go'); b.parentNode.classList.remove('has'); uiSnd && uiSnd('pop'); }
function popAfter(keep) {
  const el = $('socPop'); if (!el || !POP.mode) return;
  const ctx = POP.mode === 'chat' ? (POP.view === 'dm' && POP.dm ? 'dm:' + POP.dm : '') : JAM.on ? 'jam:' + JAM.id : '';
  if (ctx) MSG_WARM.add(ctx);
  const trs = TRS; TRS = [];
  el.querySelectorAll('[data-tr]').forEach(b => b.onclick = () => playShared(trs[+b.dataset.tr], b));
  const sh = el.querySelector('[data-share]');
  if (sh) sh.onclick = () => { const dm = POP.mode === 'chat' && POP.dm; shareSheet(t => { if (dm) dmSend(dm, '', t); else jamChat('', t); sendFx(el.querySelector('.sp-send')); }); };
  if (!keep) { el.classList.remove('sv'); void el.offsetWidth; el.classList.add('sv'); }
}

{ const c0 = chatRender, r0 = roomRender; chatRender = function (keep) { TRS = []; c0(keep); popAfter(keep); }; roomRender = function (keep) { TRS = []; r0(keep); popAfter(keep); }; }
/* нажатие на любую кнопку — короткая «пружинка» (свойство scale не мешает их собственным transform) */
document.addEventListener('pointerdown', e => { const b = e.target.closest('button, .btn, .tb-ic, [data-c], .chip, .card .play, .sp-row, .fr-row'); if (!b || b.disabled) return; b.classList.remove('tap'); void b.offsetWidth; b.classList.add('tap'); clearTimeout(b._tapT); b._tapT = setTimeout(() => b.classList.remove('tap'), 420); }, true);

/* ---- уведомления сверху (как в других плеерах): аватар, текст, кнопки ---- */
function notify(o) {
  let box = $('ntf'); if (!box) { box = document.createElement('div'); box.id = 'ntf'; document.body.appendChild(box); }
  const c = document.createElement('div'); c.className = 'ntf';
  c.innerHTML = `${avImg(o.ava, 'ntf-a')}<div class="ntf-m"><b>${esc(o.title)}</b><p>${esc(o.text || '')}</p>${o.btn ? `<div class="btns"><button class="btn sm" data-a="ok">${esc(o.btn)}</button><button class="btn ghost sm" data-a="no">${esc(o.no || 'Не сейчас')}</button></div>` : ''}</div><button class="ntf-x" data-a="no">✕</button>`;
  const kill = () => { c.classList.add('out'); setTimeout(() => c.remove(), 260); };
  c.onclick = e => { const a = e.target.closest('[data-a]'); if (a && a.dataset.a === 'no') { kill(); o.onNo && o.onNo(); return; } if (a && a.dataset.a === 'ok' || !o.btn) { kill(); o.onOk && o.onOk(); } };
  box.prepend(c); uiSnd && uiSnd('pop'); setTimeout(() => c.isConnected && kill(), o.ms || 9000);
}
function socInvitePop(iv) {
  if (!iv) return;
  notify({ ava: iv.avatar || frAva(iv.from), title: frName(iv.from) + ' зовёт в комнату', text: '«' + iv.name + '» — послушаем вместе?', btn: 'Присоединиться', ms: 60000,
    onOk: () => { SOC.inv = SOC.inv.filter(x => x !== iv); if (JAM.on) jamLeave(true); jamJoin(iv.room).then(() => popOpen('room', 'room')); tbBadge(); },
    onNo: () => { SOC.inv = SOC.inv.filter(x => x !== iv); tbBadge(); if (POP.mode) popRender(true); } });
  tbBadge(); if (POP.mode) popRender(true);
}

/* ---- личные сообщения: зашифрованный комментарий в ящик друга, история — на своём компьютере ---- */
async function dmSend(login, text, tr) {
  tr = shareT(tr); text = tr ? shareX(tr) : String(text || '').trim().slice(0, 600); if (!text || !SOC.fr[login]) return;
  const list = DMS.m[login] || (DMS.m[login] = []); const it = { me: 1, x: text, at: Date.now(), p: 1, ...(tr ? { tr } : {}) }; list.push(it); if (list.length > 300) list.splice(0, list.length - 300); dmSave(); chatRender(true);
  const ok = await socSay(login, { t: 'dm' }, tr ? { x: text, tr } : { x: text }); delete it.p; if (!ok) it.err = 1; dmSave(); chatRender(true);
}
function dmGot(from, text, at, tr) {
  tr = shareT(tr); if (tr) text = shareX(tr);
  const list = DMS.m[from] || (DMS.m[from] = []); list.push({ x: String(text).slice(0, 600), at: at || Date.now(), ...(tr ? { tr } : {}) }); if (list.length > 300) list.splice(0, list.length - 300);
  const open = POP.mode === 'chat' && POP.view === 'dm' && POP.dm === from;
  if (!open) { DMS.unread[from] = (DMS.unread[from] || 0) + 1; notify({ ava: frAva(from), title: frName(from), text, ms: 7000, onOk: () => { popOpen('chat', 'dm'); POP.dm = from; DMS.unread[from] = 0; dmSave(); chatRender(); } }); }
  dmSave(); tbBadge(); if (POP.mode === 'chat') chatRender(true);
}
// частый опрос, пока открыт чат; обычный — раз в 20 с
setInterval(() => { if (socLogin() && SOC.started && POP.mode === 'chat') socPoll(); }, 6000);

/* ---- панель «Друзья» (иконка чата у профиля) ---- */
function chatRender(keep) {
  const el = popEl(); if (POP.mode !== 'chat') return;
  const inp = el.querySelector('input'), draft = inp ? inp.value : '', foc = inp && document.activeElement === inp, msgs = el.querySelector('.sp-msgs'), atB = !msgs || msgs.scrollHeight - msgs.scrollTop - msgs.clientHeight < 40;
  if (!S.gh) { el.innerHTML = `<div class="sp-h"><b>Друзья</b><button class="sp-x" data-x>✕</button></div><div class="sp-empty">${icx('users')}<p>Войди через GitHub — добавляй друзей, пиши им и слушайте вместе.</p><button class="btn sm" id="spGh">Войти через GitHub</button></div>`; el.querySelector('[data-x]').onclick = popClose; $('spGh').onclick = ghLogin; return; }
  if (POP.view === 'dm' && POP.dm) {
    const l = POP.dm, d = (SOC.fr[l] || {}).data || {}, on = isOnline(d), list = DMS.m[l] || [];
    DMS.unread[l] = 0; dmSave(); tbBadge();
    el.innerHTML = `<div class="sp-h sp-dmh"><button class="sp-back" data-back>‹</button><div class="fr-av sm ${on ? 'on' : ''}">${avImg(frAva(l))}<i></i></div><div class="sp-ht"><b class="nt">${esc(frName(l))}</b><small>${on ? (d.now ? 'слушает ' + esc(d.now.title) : 'в сети') : agoTxt(d.at)}</small></div>
        <button class="sp-ic" data-prof title="Профиль">${icx('user')}</button><button class="sp-ic" data-inv title="Позвать в комнату">${icx('users')}</button><button class="sp-x" data-x>✕</button></div>
      <div class="sp-msgs">${list.length ? list.map((m, i) => { const day = new Date(m.at).toDateString(), prev = list[i - 1]; return `${!prev || new Date(prev.at).toDateString() !== day ? `<div class="sp-day">${new Date(m.at).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })}</div>` : ''}<div class="sp-m ${m.me ? 'me' : ''} ${m.p ? 'pend' : ''} ${m.err ? 'err' : ''}${m.tr ? ' trm' : ''}${msgAnim('dm:' + l, m)}">${m.me ? '' : avImg(frAva(l))}<div>${msgBody(m)}<small>${new Date(m.at).toTimeString().slice(0, 5)}${m.err ? ' · не отправлено' : ''}</small></div></div>`; }).join('') : `<div class="sp-empty sm"><p>Напиши ${esc(frName(l))} первым 👋</p></div>`}</div>
      <div class="sp-in"><button class="sp-plus" data-share title="Поделиться треком">${PLUSI}</button><input id="spMsg" placeholder="Сообщение" maxlength="600" spellcheck="false" autocomplete="off"><button class="sp-send" id="spSend" title="Отправить">${SENDI}</button></div>`;
    const m = $('spMsg'); m.oninput = () => m.parentNode.classList.toggle('has', !!m.value.trim()); m.value = keep ? draft : ''; if (foc || !keep) m.focus();
    const go2 = () => { const v = m.value; if (!v.trim()) return; m.value = ''; sendFx($('spSend')); dmSend(l, v); };
    m.onkeydown = e => { if (e.key === 'Enter') go2(); }; $('spSend').onclick = go2;
    el.querySelector('[data-back]').onclick = () => { POP.view = 'list'; chatRender(); };
    el.querySelector('[data-inv]').onclick = () => roomInviteFriend(l);
    el.querySelector('[data-prof]').onclick = () => friendCard(l);
    el.querySelector('[data-x]').onclick = popClose;
    const ms = el.querySelector('.sp-msgs'); if (!keep || atB) ms.scrollTop = ms.scrollHeight;
    return;
  }
  const fr = Object.entries(SOC.fr).sort((a, b) => (((DMS.m[b[0]] || []).slice(-1)[0] || {}).at || 0) - (((DMS.m[a[0]] || []).slice(-1)[0] || {}).at || 0) || (isOnline(b[1].data) - isOnline(a[1].data)));
  const inq = Object.entries(SOC.req.in), found = SOC.found;
  el.innerHTML = `<div class="sp-h"><b>Друзья</b><small>${fr.filter(([, f]) => isOnline(f.data)).length} в сети</small><button class="sp-ic" data-add title="Добавить друга">${icx('plus')}</button><button class="sp-x" data-x>✕</button></div>
    ${POP.view === 'add' ? `<div class="sp-search">${icx('search')}<input id="spQ" placeholder="ник на GitHub" spellcheck="false" value="${esc(SOC.q)}"><button class="btn sm" id="spGo">Найти</button></div>
      <div class="sp-sec">${found === 'busy' ? '<p class="sp-note">Ищу…</p>' : Array.isArray(found) ? (found.length ? found.map(u => `<div class="sp-row">${avImg(u.avatar, 'ra')}<div class="sp-rt"><b>${esc(u.login)}</b><small>${u.fleam ? 'есть FLEAM' : 'пока без FLEAM'}</small></div>${SOC.fr[u.login] ? '<span class="fr-tag">друг</span>' : SOC.req.out[u.login] ? '<span class="fr-tag">отправлено</span>' : u.fleam ? `<button class="btn sm" data-req="${esc(u.login)}">Добавить</button>` : '<span class="fr-tag">нет FLEAM</span>'}</div>`).join('') : '<p class="sp-note">Никого не нашёл</p>') : '<p class="sp-note">Найди друга по нику GitHub — ему тоже нужен FLEAM.</p>'}</div>` : ''}
    ${SOC.inv.length ? `<div class="sp-sec"><small class="sp-k">Приглашения</small>${SOC.inv.map((iv, i) => `<div class="sp-row">${avImg(iv.avatar || frAva(iv.from), 'ra')}<div class="sp-rt"><b>${esc(frName(iv.from))}</b><small>зовёт в «${esc(iv.name)}»</small></div><button class="btn sm" data-iv="${i}">Присоединиться</button></div>`).join('')}</div>` : ''}
    ${inq.length ? `<div class="sp-sec"><small class="sp-k">Заявки в друзья</small>${inq.map(([l, x]) => `<div class="sp-row">${avImg(x.avatar, 'ra')}<div class="sp-rt"><b>${esc(l)}</b><small>хочет дружить</small></div><button class="btn sm" data-ok="${esc(l)}">Принять</button><button class="sp-ic" data-no="${esc(l)}" title="Отклонить">✕</button></div>`).join('')}</div>` : ''}
    <div class="sp-sec sp-list">${fr.length ? fr.map(([l, f]) => { const d = f.data || {}, on = isOnline(d), last = (DMS.m[l] || []).slice(-1)[0], un = DMS.unread[l] || 0;
      return `<div class="sp-row sp-fr" data-dm="${esc(l)}"><div class="fr-av sm ${on ? 'on' : ''}">${avImg(frAva(l))}<i></i></div><div class="sp-rt"><b class="nt">${esc(frName(l))}${d.crown ? ` <span class="fr-cr">${crownSvg}</span>` : ''}</b><small class="nt">${last ? (last.me ? 'ты: ' : '') + esc(last.x) : on && d.now ? '♪ ' + esc(d.now.title) + ' — ' + esc(d.now.artist) : on ? 'в сети' : agoTxt(d.at)}</small></div>${un ? `<i class="sp-un">${un}</i>` : ''}</div>`; }).join('') : `<div class="sp-empty">${icx('users')}<p>Пока никого. Нажми «＋» и найди друга по нику GitHub.</p></div>`}</div>
    ${Object.keys(SOC.req.out).length ? `<p class="sp-note">Ждут ответа: ${Object.keys(SOC.req.out).map(esc).join(', ')}</p>` : ''}
    <label class="sp-priv"><input type="checkbox" id="spNow" ${S.set.hideNow ? '' : 'checked'}><span class="jm-t"></span>Показывать друзьям, что я слушаю</label>`;
  el.querySelector('[data-x]').onclick = popClose;
  el.querySelector('[data-add]').onclick = () => { POP.view = POP.view === 'add' ? 'list' : 'add'; chatRender(); if (POP.view === 'add') setTimeout(() => $('spQ') && $('spQ').focus(), 30); };
  if ($('spQ')) { const q = $('spQ'); $('spGo').onclick = () => socSearch(q.value); q.onkeydown = e => { if (e.key === 'Enter') socSearch(q.value); }; if (keep && foc) { q.value = draft; q.focus(); } }
  el.querySelectorAll('[data-req]').forEach(b => b.onclick = () => socRequest(b.dataset.req).then(() => chatRender(true)));
  el.querySelectorAll('[data-ok]').forEach(b => b.onclick = () => socAccept(b.dataset.ok, (SOC.req.in[b.dataset.ok] || {}).avatar).then(() => chatRender(true)));
  el.querySelectorAll('[data-no]').forEach(b => b.onclick = () => socDeny(b.dataset.no).then(() => chatRender(true)));
  el.querySelectorAll('[data-iv]').forEach(b => b.onclick = () => { const iv = SOC.inv[+b.dataset.iv]; SOC.inv.splice(+b.dataset.iv, 1); if (JAM.on) jamLeave(true); jamJoin(iv.room).then(() => popOpen('room', 'room')); });
  el.querySelectorAll('[data-dm]').forEach(r => r.onclick = () => { POP.view = 'dm'; POP.dm = r.dataset.dm; chatRender(); });
  $('spNow').onchange = e => { S.set.hideNow = !e.target.checked; saveSet(); socPublish(true); };
}
function socSearchRender() { if (POP.mode === 'chat') chatRender(true); }

/* ---- панель «Комната» (иконка рядом): создать, позвать друзей, очередь / чат / участники ---- */
async function roomInviteFriend(l) {
  if (!JAM.on) { await jamOpen({ name: 'Комната ' + S.gh.login, perms: { add: true, edit: false, ctl: false } }); }
  else if (JAM.role !== 'host') return toast('Звать друзей может ведущий', true);
  if (!JAM.on) return;
  if (JAM.kicked.delete(l)) await jamPush(true); await socInvite(l); JAM.invited.set(l, Date.now()); toast('Приглашение отправлено: ' + frName(l), true); if (POP.mode === 'room') roomRender(true); else popOpen('room', 'room');
}
function roomRender(keep) {
  const el = popEl(); if (POP.mode !== 'room') return;
  const inp = el.querySelector('#jmMsg'), draft = inp ? inp.value : '', foc = inp && document.activeElement === inp, ce = el.querySelector('.jm-chat'), atB = !ce || ce.scrollHeight - ce.scrollTop - ce.clientHeight < 40;
  const frs = Object.entries(SOC.fr).sort((a, b) => isOnline(b[1].data) - isOnline(a[1].data));
  const frRow = ([l, f], btn) => { const d = f.data || {}, on = isOnline(d); return `<div class="sp-row"><div class="fr-av sm ${on ? 'on' : ''}">${avImg(frAva(l))}<i></i></div><div class="sp-rt"><b class="nt">${esc(frName(l))}</b><small class="nt">${on ? (d.now ? '♪ ' + esc(d.now.title) : 'в сети') : agoTxt(d.at)}</small></div>${btn}</div>`; };
  if (!S.gh) { el.innerHTML = `<div class="sp-h"><b>Комната</b><button class="sp-x" data-x>✕</button></div><div class="sp-empty">${icx('users')}<p>Для комнаты нужен вход в GitHub у тебя и у друзей.</p><button class="btn sm" id="spGh">Войти через GitHub</button></div>`; el.querySelector('[data-x]').onclick = popClose; $('spGh').onclick = ghLogin; return; }
  if (!JAM.on && POP.creating) {
    const t = S.cur;
    el.innerHTML = `<div class="sp-h"><button class="sp-back" data-back>‹</button><b>Новая комната</b><button class="sp-x" data-x>✕</button></div>
      <div class="sp-body">${t ? `<div class="jm-first">${avImg(t.cover)}<div class="sp-rt"><small>Первый трек</small><b class="nt">${esc(t.title)}</b><small class="nt">${esc(t.artist || '')}</small></div></div>` : '<p class="sp-note">Включи трек — он станет первым в комнате.</p>'}
        <label class="jm-l">Название комнаты</label><input id="jmName" maxlength="40" value="${esc('Комната ' + S.gh.login)}" spellcheck="false">
        <label class="jm-l">Что могут гости</label>
        <label class="jm-sw"><input type="checkbox" id="jmAdd" checked><span class="jm-t"></span><div><b>Добавлять треки</b></div></label>
        <label class="jm-sw"><input type="checkbox" id="jmEdit"><span class="jm-t"></span><div><b>Менять порядок и удалять</b></div></label>
        <label class="jm-sw"><input type="checkbox" id="jmCtl"><span class="jm-t"></span><div><b>Управлять плеером</b></div></label>
        <p class="sp-note">Все гости смогут писать в чат комнаты.</p>
        <button class="btn jm-go" id="jmGo">Создать комнату</button></div>`;
    el.querySelector('[data-x]').onclick = popClose; el.querySelector('[data-back]').onclick = () => { POP.creating = false; roomRender(); };
    $('jmGo').onclick = async () => { const o = { name: $('jmName').value.trim().slice(0, 40) || 'Комната', perms: { add: $('jmAdd').checked, edit: $('jmEdit').checked, ctl: $('jmCtl').checked } }; POP.creating = false; $('jmGo').disabled = true; await jamOpen(o); roomRender(); };
    return;
  }
  if (!JAM.on) {
    el.innerHTML = `<div class="sp-h"><b>Комната</b><small>слушайте вместе</small><button class="sp-x" data-x>✕</button></div>
      <div class="sp-body"><button class="jm-new" id="jmNew"><span>${icx('plus')}</span><div><b>Создать комнату</b><small>у всех играет одно и то же, общая очередь и чат</small></div></button>
      ${SOC.inv.length ? `<small class="sp-k">Тебя зовут</small>${SOC.inv.map((iv, i) => `<div class="sp-row">${avImg(iv.avatar || frAva(iv.from), 'ra')}<div class="sp-rt"><b>${esc(frName(iv.from))}</b><small>«${esc(iv.name)}»</small></div><button class="btn sm" data-iv="${i}">Присоединиться</button></div>`).join('')}` : ''}
      <small class="sp-k">Друзья <i>${frs.filter(([, f]) => isOnline(f.data)).length} в сети</i></small>
      ${frs.length ? frs.map(x => frRow(x, `<button class="btn sm" data-call="${esc(x[0])}">Позвать</button>`)).join('') : `<div class="sp-empty sm"><p>Добавь друзей — иконка чата рядом с профилем.</p><button class="btn ghost sm" id="jmFr">Найти друзей</button></div>`}</div>`;
    el.querySelector('[data-x]').onclick = popClose;
    $('jmNew').onclick = () => { POP.creating = true; roomRender(); };
    if ($('jmFr')) $('jmFr').onclick = () => popOpen('chat', 'add');
    el.querySelectorAll('[data-call]').forEach(b => b.onclick = () => { b.disabled = true; b.textContent = 'Зову…'; roomInviteFriend(b.dataset.call); });
    el.querySelectorAll('[data-iv]').forEach(b => b.onclick = () => { const iv = SOC.inv[+b.dataset.iv]; SOC.inv.splice(+b.dataset.iv, 1); jamJoin(iv.room).then(() => roomRender()); });
    return;
  }
  const host = JAM.role === 'host', me = S.gh.login;
  const st = host ? { name: JAM.name, perms: JAM.perms, host: me, hostAva: socMyAva(), track: jamT(S.cur), playing: S.playing, next: S.queue.slice(S.qi + 1, S.qi + 41).map(jamT).filter(Boolean), members: [...JAM.members].map(([l, m]) => ({ l, a: m.a })), chat: JAM.chat } : (JAM.state || {});
  const perms = st.perms || {}, t = st.track, q = st.next || [], mem = st.members || [], chat = [...(st.chat || []), ...(host ? [] : JAM.pend)];
  const canEdit = host || perms.edit, canCtl = host || perms.ctl, people = [{ l: st.host, a: st.hostAva, host: 1 }, ...mem.filter(m => m.l !== st.host)];
  if (POP.view === 'invite') {
    const inRoom = new Set(people.map(p => p.l));
    el.innerHTML = `<div class="sp-h"><button class="sp-back" data-back>‹</button><b>Пригласить</b><button class="sp-x" data-x>✕</button></div><div class="sp-body">
      ${frs.length ? frs.map(x => frRow(x, inRoom.has(x[0]) ? `<span class="fr-tag in">в комнате</span><button class="btn ghost sm" data-kick="${esc(x[0])}">Убрать</button>` : (Date.now() - (JAM.invited.get(x[0]) || 0) < 25e3) ? '<span class="fr-tag ok">✓ позван</span>' : `<button class="btn sm" data-call="${esc(x[0])}">${JAM.invited.has(x[0]) ? 'Позвать ещё раз' : 'Позвать'}</button>`)).join('') : '<div class="sp-empty sm"><p>Друзей пока нет.</p></div>'}</div>`;
    el.querySelector('[data-x]').onclick = popClose; el.querySelector('[data-back]').onclick = () => { POP.view = 'room'; roomRender(); };
    el.querySelectorAll('[data-call]').forEach(b => b.onclick = () => { b.disabled = true; b.textContent = 'Зову…'; roomInviteFriend(b.dataset.call); });
    el.querySelectorAll('[data-kick]').forEach(b => b.onclick = () => jamKick(b.dataset.kick));
    clearTimeout(JAM.invT); if ([...JAM.invited.values()].some(t => Date.now() - t < 25e3)) JAM.invT = setTimeout(() => POP.mode === 'room' && POP.view === 'invite' && roomRender(true), 25e3);
    return;
  }
  el.innerHTML = `<div class="sp-h jm-h"><div class="sp-ht"><b class="nt">${esc(st.name || 'Комната')}</b><small>${host ? 'ты ведущий' : 'ведущий ' + esc(st.host || '')}</small></div><button class="sp-x" data-x>✕</button></div>
    <div class="jm-now">${t ? `${avImg(t.cover)}<div class="jm-nt"><b class="nt">${esc(t.title)}</b><small class="nt">${esc(t.artist || '')}</small>${t.by ? `<small class="jm-byl">добавил ${esc(t.by)}</small>` : ''}${(host ? JAM.sy.ph : st.ph) === 'prep' ? `<small class="jm-wait"><i></i>загружаем у всех${host && JAM.members.size ? ` · ${JAM.sy.rdy.size + (JAM.sy.hostRdy ? 1 : 0)} из ${JAM.members.size + 1}` : ''}</small>` : ''}</div>` : '<div class="jm-nt"><b>Пока тишина</b><small>включи трек</small></div>'}
      ${canCtl ? `<button class="jm-pp" data-c="toggle">${icx(st.playing ? 'pause' : 'play')}</button>` : `<i class="jm-st">${st.playing ? 'играет' : 'пауза'}</i>`}</div>
    <div class="jm-bar"><div class="jm-avs">${people.slice(0, 4).map(p => avImg(p.a)).join('')}<b>${people.length}</b></div>${host ? `<button class="btn sm" id="jmInv">${icx('users')}Пригласить</button>` : ''}<button class="btn ghost sm jm-end" id="jEnd">${host ? 'Завершить' : 'Выйти'}</button></div>
    <div class="jm-tabs"><button data-tab="q" class="${JAM.tab === 'q' ? 'on' : ''}">Очередь <small>${q.length}</small></button><button data-tab="c" class="${JAM.tab === 'c' ? 'on' : ''}">Чат${(st.chat || []).filter(c => !c.s).length ? ` <small>${(st.chat || []).filter(c => !c.s).length}</small>` : ''}</button><button data-tab="m" class="${JAM.tab === 'm' ? 'on' : ''}">Участники</button></div>
    <div class="sp-body jm-body">${JAM.tab === 'q' ? `${jamMixCard(st, host, people)}${q.length ? q.map((x, i) => `<div class="jm-r">${avImg(x.cover)}<div class="jm-nt"><b class="nt">${esc(x.title)}</b><small class="nt">${esc(x.artist || '')}</small><small class="jm-byl">${icx('user')}${esc(x.by || st.host || '')}</small></div>${canEdit ? `<div class="jm-qa"><button class="ic" data-q="up" data-i="${i}">↑</button><button class="ic" data-q="down" data-i="${i}">↓</button><button class="ic" data-q="del" data-i="${i}">✕</button></div>` : ''}</div>`).join('') : '<p class="sp-note">Очередь пустая</p>'}`
      : JAM.tab === 'c' ? `<div class="jm-chat">${chat.length ? chat.map(c => c.s ? `<div class="jm-sys">${esc(c.x)}</div>` : `<div class="sp-m ${c.u === me ? 'me' : ''} ${c.p ? 'pend' : ''}${c.tr ? ' trm' : ''}${msgAnim('jam:' + JAM.id, c.u === me ? { ...c, at: c.p ? c.at : c.at } : c)}">${c.u === me ? '' : avImg(c.a)}<div>${c.u === me ? '' : `<b>${esc(c.u)}</b>`}${msgBody(c)}<small>${new Date(c.at).toTimeString().slice(0, 5)}</small></div></div>`).join('') : '<p class="sp-note">Сообщений пока нет — начни первым</p>'}</div>`
      : `${people.map(p => `<div class="jm-r">${avImg(p.a, 'round')}<div class="jm-nt"><b>${esc(p.l || '')}${CROWN[p.l] ? ' <span class="fr-cr">' + crownSvg + '</span>' : ''}</b><small>${p.host ? 'ведущий' : 'гость'}</small></div>${host && !p.host ? `<button class="btn ghost sm" data-kick="${esc(p.l)}">Убрать</button>` : ''}</div>`).join('')}<p class="sp-note">Гости могут: ${[perms.add && 'добавлять треки', perms.edit && 'менять очередь', perms.ctl && 'управлять плеером'].filter(Boolean).join(', ') || 'только слушать и писать в чат'}.</p>`}</div>
    ${JAM.tab === 'c' ? '<div class="sp-in"><button class="sp-plus" data-share title="Поделиться треком">' + PLUSI + '</button><input id="jmMsg" placeholder="Сообщение" maxlength="400" spellcheck="false" autocomplete="off"><button class="sp-send" id="jmSend" title="Отправить">' + SENDI + '</button></div>' : (host || perms.add) ? `<button class="btn ghost jm-add" id="jmAdd">${icx('plus')}Добавить треки</button>` : ''}`;
  el.querySelector('[data-x]').onclick = popClose;
  if ($('jmMix')) $('jmMix').onclick = () => host ? jamMixAll() : jamSendPicks();
  el.querySelectorAll('[data-kick]').forEach(b => b.onclick = () => { if (confirm('Убрать ' + b.dataset.kick + ' из комнаты?')) jamKick(b.dataset.kick); });
  $('jEnd').onclick = () => { if (host && !confirm('Завершить комнату для всех?')) return; jamLeave(); };
  if ($('jmInv')) $('jmInv').onclick = () => { POP.view = 'invite'; roomRender(); };
  el.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { JAM.tab = b.dataset.tab; roomRender(); if (JAM.tab === 'c') setTimeout(() => $('jmMsg') && $('jmMsg').focus(), 30); });
  el.querySelectorAll('[data-c]').forEach(b => b.onclick = () => { const a = b.dataset.c; if (host) { if (a === 'toggle') toggle(); setTimeout(() => roomRender(true), 300); } else jamGuestCmd({ t: 'ctl', a }); });
  el.querySelectorAll('[data-q]').forEach(b => b.onclick = () => { const i = +b.dataset.i, a = b.dataset.q, x = q[i]; if (!x) return;
    if (host) { const k = S.qi + 1 + i; if (a === 'del') S.queue.splice(k, 1); if (a === 'up' && i > 0) S.queue.splice(k - 1, 0, S.queue.splice(k, 1)[0]); if (a === 'down' && k < S.queue.length - 1) S.queue.splice(k + 1, 0, S.queue.splice(k, 1)[0]); saveQueue(); renderQueue(); jamPush(true); roomRender(true); }
    else jamGuestCmd({ t: 'q', a, i, k: keyOf(x) }); });
  if ($('jmAdd')) $('jmAdd').onclick = () => { popClose(); go('search'); toast('Найди трек → «⋯» → «Добавить в комнату»', true); };
  const m = $('jmMsg'); if (m) { m.oninput = () => m.parentNode.classList.toggle('has', !!m.value.trim()); m.value = keep ? draft : ''; if (foc || (!keep && JAM.tab === 'c')) m.focus(); const send = () => { const v = m.value; if (!v.trim()) return; m.value = ''; sendFx($('jmSend')); jamChat(v); }; m.onkeydown = e => { if (e.key === 'Enter') send(); }; $('jmSend').onclick = send; }
  const c2 = el.querySelector('.jm-chat'); if (c2 && (!keep || atB)) c2.scrollTop = c2.scrollHeight;
}
function jamInvitePick() { popOpen('room', 'invite'); }

/* ---- кнопки в шапке: «Комната» и «Друзья» (чат) ---- */
(() => {
  const r = $('tbRight'), j = $('tbJam'); if (!r || !j) return;
  if (!$('tbChat')) { const b = document.createElement('button'); b.className = 'tb-ic tb-chat'; b.id = 'tbChat'; b.title = 'Друзья и сообщения'; b.innerHTML = '<img src="img/ic/g-chat.svg" alt="">'; r.insertBefore(b, $('tbAva')); }
  j.title = 'Комната — слушать вместе'; j.onclick = e => { e.stopPropagation(); popToggle('room'); };
  $('tbChat').onclick = e => { e.stopPropagation(); popToggle('chat'); };
  tbBadge();
})();
// страницы «Комната» и «Друзья» теперь открываются панелью поверх приложения
const goBase = go;
go = function (page, arg, how) { if (page === 'jam') return popOpen('room', 'room'); if (page === 'friends') return popOpen('chat', 'list'); return goBase(page, arg, how); };

/* ---- профиль: свой баннер и аватарка ---- */
function socMyAva() { return S.set.profAvaS || (S.gh && S.gh.avatar) || ''; }
function shrinkImg(src, w, h, q) { return new Promise(res => { const im = new Image(); im.onload = () => { const c = document.createElement('canvas'); c.width = w; c.height = h; const sc = Math.max(w / im.naturalWidth, h / im.naturalHeight), dw = im.naturalWidth * sc, dh = im.naturalHeight * sc; c.getContext('2d').drawImage(im, (w - dw) / 2, (h - dh) / 2, dw, dh); res(c.toDataURL('image/jpeg', q)); }; im.onerror = () => res(null); im.src = src; }); }
function pickWide() { return new Promise(res => { const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/png,image/jpeg,image/webp,image/gif'; inp.onchange = () => { const f = inp.files && inp.files[0]; if (!f) return res(null); const u = URL.createObjectURL(f); shrinkImg(u, 1500, 420, .84).then(d => { URL.revokeObjectURL(u); res(d); }); }; inp.click(); }); }
async function profEditBanner() { const d = await pickWide(); if (!d) return; S.set.profBanner = d; S.set.profBannerS = await shrinkImg(d, 600, 168, .7); saveSet(); renderProfile(); socPublish(true); toast('Баннер обновлён', true); }
async function profEditAva() { const d = await pickCover(); if (!d) return; S.set.profAva = d; S.set.profAvaS = await shrinkImg(d, 96, 96, .8); saveSet(); renderProfile(); renderAcc(); socPublish(true); toast('Аватарка обновлена', true); }
function profResetImgs() { delete S.set.profBanner; delete S.set.profBannerS; delete S.set.profAva; delete S.set.profAvaS; saveSet(); renderProfile(); renderAcc(); socPublish(true); }
const renderProfileBase = renderProfile;
renderProfile = function () {
  renderProfileBase(); const el = P('profile'); if (!el) return;
  const ban = el.querySelector('.pf-ban'), ava = el.querySelector('.pf-ava');
  if (ban) { if (S.set.profBanner) ban.innerHTML = `<i class="own" style="background-image:url('${S.set.profBanner}')"></i><b></b>`; ban.insertAdjacentHTML('beforeend', `<button class="pf-edit" id="pfBan">${icx('theme')}Сменить баннер</button>`); $('pfBan').onclick = profEditBanner; }
  if (ava) { if (S.set.profAva) ava.innerHTML = `<img src="${S.set.profAva}" alt="">`; ava.insertAdjacentHTML('beforeend', '<button class="pf-ava-ed" id="pfAva" title="Сменить аватарку">✎</button>'); $('pfAva').onclick = profEditAva; }
  if (S.set.profBanner || S.set.profAva) { const bt = el.querySelector('.pf .btns'); if (bt) { bt.insertAdjacentHTML('beforeend', '<button class="btn ghost" id="pfReset">Вернуть как было</button>'); $('pfReset').onclick = profResetImgs; } }
};
const renderAccBase = renderAcc;
renderAcc = function () { renderAccBase(); if (S.set.profAva && $('tbAva')) $('tbAva').innerHTML = `<img src="${S.set.profAvaS || S.set.profAva}" alt="">`; };
// карточка друга: баннер, аватар, значки, что слушает
function friendCard(l) {
  const f = SOC.fr[l] || {}, d = f.data || {}, on = isOnline(d);
  modal(`<div class="fc"><div class="fc-ban" style="${d.banner ? `background-image:url('${esc(d.banner)}')` : ''}"></div><div class="fc-top">${avImg(frAva(l), 'fc-av')}<div><h3>${esc(frName(l))}${d.crown ? ` <span class="fr-cr" title="${esc(d.crown)}">${crownSvg}</span>` : ''}</h3><small>@${esc(l)} · ${on ? 'в сети' : agoTxt(d.at)}</small></div></div>
    ${on && d.now ? `<div class="jm-first">${avImg(d.now.cover)}<div class="sp-rt"><small>Сейчас слушает</small><b class="nt">${esc(d.now.title)}</b><small class="nt">${esc(d.now.artist)}</small></div></div>` : ''}
    <div class="fc-nums"><div><b>${d.h || 0}</b><small>часов</small></div><div><b>${d.tracks || 0}</b><small>треков</small></div><div><b>${(d.badges || []).length}</b><small>значков</small></div></div>
    <div class="fr-bds big">${frBadges(d)}</div>
    <div class="btns"><button class="btn sm" id="fcInv">Позвать в комнату</button><button class="btn ghost sm" id="fcRm">Убрать из друзей</button><button class="btn ghost sm" id="fcX">Закрыть</button></div></div>`);
  $('fcInv').onclick = () => { closeModal(); roomInviteFriend(l); }; $('fcRm').onclick = () => { closeModal(); socRemove(l); }; $('fcX').onclick = closeModal;
}

// восстановить комнату после перезапуска — с названием и правами
(() => { const j = ls.get('pw_jam', null); if (j && j.role === 'host') Object.assign(JAM, { name: j.name || 'Комната', perms: j.perms || JAM.perms }); })();

// хост: сообщать в комнату о смене трека/паузе/перемотке
setInterval(() => { if (JAM.on && JAM.role === 'host') { const k = (S.cur ? keyOf(S.cur) : '') + S.playing; if (k !== JAM.lastKey) { JAM.lastKey = k; jamPush(true); renderJam(true); } } }, 1000);

/* ======================= МЕДИАТЕКА: все плейлисты со всех площадок ======================= */
const SRC_NAME = { sc: 'SoundCloud', sp: 'Spotify', yt: 'YouTube', mine: 'FLEAM' };
// добавить/обновить плейлист, пришедший с площадки (повторная синхронизация не создаёт дублей)
function upsertPl(origin, name, tracks, src, cover) {
  let pl = S.lib.playlists.find(p => p.origin === origin);
  if (!pl) { pl = { id: uid(), created: Date.now() }; S.lib.playlists.push(pl); }
  Object.assign(pl, { name, tracks: tracks.map(slim), origin, src, cover: cover || pl.cover || '', updated: Date.now() });
  return pl;
}
function plCover(pl) { return pl.img || pl.cover || (pl.tracks[0] && pl.tracks[0].cover) || ''; }
function renderLib() {
  const el = P('lib'), f = S.libFilter || 'all';
  const pls = S.lib.playlists.filter(p => f === 'all' || (f === 'mine' ? !p.src : p.src === f));
  const chip = (k, t) => `<button data-f="${k}" class="${f === k ? 'on' : ''}">${t}</button>`;
  el.innerHTML = `<h1>Медиатека</h1><p class="sub">Все твои плейлисты — свои и из SoundCloud — в одном месте.</p>
    <div class="lib-bar"><div class="seg" id="libF">${chip('all', 'Все')}${chip('mine', 'Мои')}${chip('sc', 'SoundCloud')}${chip('sp', 'Spotify')}</div>
    <div class="btns">${PW.scSync ? '<button class="btn ghost sm ibtn" id="libSc"><img src="img/ic/g-cloud.svg" alt="">Синхронизировать SoundCloud</button>' : ''}${PW.spSync ? '<button class="btn ghost sm ibtn" id="libSp"><img src="img/ic/g-spotify.svg" alt="">Синхронизировать Spotify</button>' : ''}<button class="btn sm ibtn" id="libNew"><img src="img/ic/g-plus.svg" alt="">Новый плейлист</button></div></div>
    <div class="plgrid lib">${[
      f === 'all' || f === 'mine' ? `<div class="card" data-likes><div class="cv"><div class="cv-ic"><img src="img/ic/b-heart.svg" alt=""></div><span class="pl">▶</span></div><b>Любимое</b><small>${trk(S.lib.likes.length)}</small></div>` : '',
      ...pls.map(p => `<div class="card" data-pl="${p.id}"><div class="cv">${plCover(p) ? `<img src="${esc(plCover(p))}" alt="" loading="lazy">` : '<div class="cv-ic"><img src="img/ic/b-playlist.svg" alt=""></div>'}${p.src ? `<span class="src ${p.src}">${SRC_NAME[p.src]}</span>` : ''}<span class="pl" data-playpl>▶</span></div><b class="nt">${esc(p.name)}</b><small>${trk(p.tracks.length)}</small></div>`)].join('')}</div>
    ${!pls.length && f !== 'all' && f !== 'mine' ? `<div class="empty">${f === 'sp' ? 'Войди в Spotify на странице «Аккаунты» и нажми «Синхронизировать Spotify».' : 'Войди в SoundCloud на странице «Аккаунты» и нажми «Синхронизировать SoundCloud».'}</div>` : ''}`;
  $('libF').onclick = e => { const b = e.target.closest('[data-f]'); if (b) { S.libFilter = b.dataset.f; renderLib(); } };
  el.querySelector('.plgrid').onclick = e => {
    const c = e.target.closest('.card'); if (!c) return;
    if (c.dataset.likes !== undefined) return e.target.closest('.pl') ? playList(S.lib.likes) : go('likes');
    const pl = S.lib.playlists.find(p => p.id === c.dataset.pl); if (!pl) return;
    if (e.target.closest('[data-playpl]')) playList(pl.tracks); else go('playlist', pl.id);
  };
  if ($('libSc')) $('libSc').onclick = scSyncRun;
  if ($('libSp')) $('libSp').onclick = spSyncRun;
  $('libNew').onclick = () => askName('Новый плейлист', '', n => { const pl = newPlaylist(n); go('playlist', pl.id); });
}
// Spotify → SoundCloud в медиатеке: каждый трек Spotify один раз находим на SoundCloud и дальше он играет как обычный трек SoundCloud
var CONV = { on: false, t: null };
function spConvSoon(ms = 3000) { if (!PW.scSearch && !PW.ytSearch) return; clearTimeout(CONV.t); CONV.t = setTimeout(spConvert, ms); }
function spLibTracks() {
  const lists = [S.lib.likes, S.lib.history, ...S.lib.playlists.map(p => p.tracks)];
  return lists.flatMap(l => l.map((t, i) => ({ l, i, t }))).filter(x => x.t && x.t.src === 'sp' && /\/track\//.test(x.t.id) && SPMAP[x.t.id] !== '');
}
// трек Spotify → уже найденный трек SoundCloud (без поиска)
const spConverted = t => { const m = t && t.src === 'sp' && SPMAP[t.id]; return m ? { src: m.src || 'sc', id: m.id, title: t.title, artist: t.artist, cover: t.cover || m.cover || '', spId: t.id, ...(t.dur ? { dur: t.dur } : {}) } : t; };
// оригинальные списки Spotify храним отдельно; в медиатеку попадают ТОЛЬКО треки, найденные на SoundCloud целиком
const SPSRC = (() => { try { return JSON.parse(localStorage.getItem('pw_spsrc') || '{}') || {}; } catch { return {}; } })();
const saveSpSrc = () => { try { localStorage.setItem('pw_spsrc', JSON.stringify(SPSRC)); } catch {} };
function spRebuild() {
  let changed = false;
  for (const [origin, src] of Object.entries(SPSRC)) {
    const tracks = src.tracks.filter(t => SPMAP[t.id]).map(spConverted);
    const pl = S.lib.playlists.find(p => p.origin === origin);
    if (!tracks.length) { if (pl && !(typeof CONV !== 'undefined' && CONV && CONV.on)) { S.lib.playlists = S.lib.playlists.filter(p => p !== pl); changed = true; } continue; }   // пока идёт подбор — плейлист не прячем
    if (pl && pl.tracks.length === tracks.length && pl.tracks.every((x, i) => x.id === tracks[i].id)) continue;
    upsertPl(origin, src.name, tracks, 'sp', src.cover); changed = true;
  }
  return changed;
}
// перенос со старых версий: плейлисты Spotify, где ещё лежат ненайденные треки
(() => {
  let n = 0;
  for (const p of S.lib.playlists) if (p.src === 'sp' && /^sp:/.test(p.origin || '') && !SPSRC[p.origin]) {
    SPSRC[p.origin] = { name: p.name, cover: p.cover || '', tracks: p.tracks.map(t => ({ src: 'sp', id: t.spId || t.id, title: t.title, artist: t.artist, cover: t.cover || '', ...(t.dur ? { dur: t.dur } : {}) })).filter(t => /open\.spotify\.com/.test(t.id)) }; n++;
  }
  if (n) { saveSpSrc(); if (spRebuild()) ls.set('pw_lib', S.lib); }
})();
// 3.2: треки Spotify подбираются только на YouTube Music. Старые подборы с SoundCloud (часто не те треки) и «не найдено» — подбираем заново
(() => {
  if (S.set.spYt === 1 || !PW.ytSearch) return;
  let n = 0;
  for (const [id, m] of Object.entries(SPMAP)) if (m === '' || (m && m.src !== 'yt')) { delete SPMAP[id]; n++; }
  const back = t => t && t.spId && t.src === 'sc' ? (n++, { src: 'sp', id: t.spId, title: t.title, artist: t.artist, cover: t.cover || '', ...(t.dur ? { dur: t.dur } : {}), ...(t.at ? { at: t.at } : {}) }) : t;
  S.lib.likes = S.lib.likes.map(back); S.lib.history = S.lib.history.map(back);
  for (const p of S.lib.playlists) if (!(p.origin && SPSRC[p.origin])) p.tracks = p.tracks.map(back);
  try { localStorage.setItem('pw_spmap', JSON.stringify(SPMAP)); } catch {}
  S.set.spYt = 1; ls.set('pw_set', S.set); if (n) { ls.set('pw_lib', S.lib); setTimeout(() => spConvSoon(0), 9000); }
})();
// треки Spotify, которых точно нет на SoundCloud, — убираем из списков (пустышки без звука никому не нужны)
function spDropMissing() {
  const gone = t => t && t.src === 'sp' && SPMAP[t.id] === '';
  let n = 0; const f = l => l.filter(t => gone(t) ? (n++, false) : true);
  S.lib.likes = f(S.lib.likes); S.lib.history = f(S.lib.history);
  for (const p of S.lib.playlists) p.tracks = f(p.tracks);
  // плейлист, в котором не осталось ни одного трека, тоже не показываем
  S.lib.playlists = S.lib.playlists.filter(p => p.tracks.length || p.src !== 'sp');
  return n;
}
// «Выйти из Spotify»: всё, что пришло из Spotify, убираем сразу — плейлисты, лайки, историю, подборы
function spPurge() {
  const isSp = t => !!t && (t.src === 'sp' || !!t.spId);
  const L = S.lib, before = L.likes.length + L.playlists.reduce((a, p) => a + p.tracks.length, 0);
  L.likes = L.likes.filter(t => !isSp(t)); L.history = L.history.filter(t => !isSp(t));
  L.playlists = L.playlists.filter(p => p.src !== 'sp' && !/^sp:/.test(p.origin || '')).map(p => ({ ...p, tracks: p.tracks.filter(t => !isSp(t)) }));
  for (const k of Object.keys(L.plays || {})) { const p = L.plays[k]; if (k.startsWith('sp:') || (p && isSp(p.t))) delete L.plays[k]; }
  L.dislikes = (L.dislikes || []).filter(t => !isSp(t));
  for (const k of Object.keys(SPSRC)) delete SPSRC[k]; saveSpSrc();
  for (const k of Object.keys(SPMAP)) delete SPMAP[k]; for (const k of Object.keys(SPALT)) delete SPALT[k]; try { localStorage.setItem('pw_spmap', '{}'); } catch {}
  const cur = S.cur; S.queue = S.queue.filter(t => !isSp(t)); S.qi = cur ? S.queue.indexOf(cur) : -1;
  if (cur && isSp(cur)) { try { E[S.engine] && E[S.engine].stop(); } catch {} S.cur = null; setPlaying(false); }
  S.set.spGone = true; saveSet();
  const after = L.likes.length + L.playlists.reduce((a, p) => a + p.tracks.length, 0);
  saveLib(); renderSide(); renderPage();
  return before - after;
}
async function spConvert() {
  if (CONV.on) return;
  let todo = spLibTracks();
  const pend = Object.values(SPSRC).flatMap(x => x.tracks).filter(t => SPMAP[t.id] === undefined);
  if (!todo.length && !pend.length) { if (spDropMissing() | spRebuild()) { saveLib(); renderSide(); } return; }
  CONV.on = true;
  const refOf = new Map(); for (const t of pend) refOf.set(t.id, t); for (const x of todo) refOf.set(x.t.id, x.t);
  const ids = [...refOf.keys()], total = ids.length;
  let pill = $('convPill'); if (!pill) { pill = document.createElement('div'); pill.id = 'convPill'; document.body.appendChild(pill); }
  let done = 0, ok = 0, miss = 0;
  const show = () => { pill.innerHTML = `<img src="img/ic/g-spotify.svg" alt=""> Переношу из Spotify <b>${done}/${total}</b>`; pill.classList.add('on'); };
  show();
  try {
    for (const id of ids) {
      const ref = refOf.get(id);
      const cached = SPMAP[id];
      const m = await spMatch(ref);
      if (!cached) await new Promise(r => setTimeout(r, 120));
      done++; m ? ok++ : miss++; show();
      if (!m) continue;
      // заменяем во всех списках сразу
      for (const x of spLibTracks().filter(x => x.t.id === id)) x.l[x.i] = { src: m.src || 'sc', id: m.id, title: x.t.title, artist: x.t.artist, cover: x.t.cover || m.cover || '', spId: id, ...(x.t.at ? { at: x.t.at } : {}) };
      if (done % 10 === 0) { spRebuild(); ls.set('pw_lib', S.lib); renderSide(); if (/^(likes|playlist|home)$/.test(S.page)) renderPage(); }
    }
  } finally {
    CONV.on = false;
    spRebuild(); spDropMissing();
    S.lib.likes = S.lib.likes.filter((t, i, a) => a.findIndex(x => keyOf(x) === keyOf(t)) === i);
    saveLib(); renderSide(); if (/^(likes|playlist|home|lib)$/.test(S.page)) renderPage();
    pill.classList.remove('on');
    if (total) toast(`Перенос из Spotify: найдено ${ok}${miss ? ` · не нашлось ${miss}` : ''} ✔`, true);
  }
}
setTimeout(() => spConvSoon(0), 8000);
// YouTube → SoundCloud: берём названия из открытого плейлиста и ищем те же треки на SoundCloud (как перенос из Spotify)
function ytClean(x) {
  let t = String(x.title || ''), a = String(x.channel || '').replace(/\s*-\s*Topic$/i, '').replace(/VEVO$/i, '').trim();
  t = t.replace(/\s*[\(\[【](official|офиц|lyric|lyrics|audio|video|music video|mv|hd|hq|4k|visualizer|clip|клип|текст|премьера|premiere)[^\)\]】]*[\)\]】]/gi, '').replace(/\s*\|.*$/, '').replace(/#\S+/g, '').trim();
  const m = /^(.+?)\s+[-–—]\s+(.+)$/.exec(t);
  if (m) { a = m[1].trim(); t = m[2].trim(); }
  return { src: 'yt', id: 'https://music.youtube.com/watch?v=' + x.id, title: t || x.title, artist: a, cover: x.cover || `https://i.ytimg.com/vi/${x.id}/hqdefault.jpg`, ...(x.dur ? { dur: x.dur } : {}) };
}
async function ytImport(link) {
  link = String(link || '').trim();
  if (!PW.ytPlaylist) return toast('Работает в программе на компьютере', true);
  if (!/youtu/.test(link)) return toast('Нужна ссылка на плейлист или канал YouTube', true);
  if (CONV.on || ytImport.busy) return toast('Уже переношу — подожди немного', true);
  ytImport.busy = true;
  let pill = $('convPill'); if (!pill) { pill = document.createElement('div'); pill.id = 'convPill'; document.body.appendChild(pill); }
  pill.innerHTML = '▶ YouTube: читаю плейлист…'; pill.classList.add('on');
  try {
    const r = await PW.ytPlaylist(link);
    if (!r || r.error) { const e = r && r.error; return toast(e === 'private' ? 'Плейлист не открылся без входа — войди в YouTube (Аккаунты → YouTube) и вставь ссылку ещё раз' : e === 'empty' ? 'В этом плейлисте не нашлось треков' : e === 'link' ? 'Нужна ссылка на плейлист или канал YouTube' : 'YouTube не ответил — проверь интернет', true); }
    const src = r.items.map(ytClean), found = []; let done = 0, miss = 0;
    const show = () => { pill.innerHTML = `▶ Переношу плейлист <b>${done}/${src.length}</b>`; };
    const origin = 'yt:' + (/[?&]list=([A-Za-z0-9_-]+)/.exec(link) || [])[1];
    for (const t of src) {
      show();
      done++; found.push(t);
      if (done % 15 === 0 && found.length) { upsertPl(origin, r.name, found); saveLib(false); renderSide(); }
    }
    const pl = upsertPl(origin, r.name, found); saveLib(); renderSide(); go('playlist', pl.id);
    toast(`Плейлист «${r.name}»: ${found.length} ${plural(found.length, 'трек', 'трека', 'треков')} ✔`, true);
    if ($('sYt')) $('sYt').value = '';
  } finally { ytImport.busy = false; pill.classList.remove('on'); }
}
async function spSyncRun(quiet) {
  if (!PW.spSync) return toast('Работает только в программе', true);
  quiet = quiet === true;
  modal(`<h3><img class="mh" src="img/ic/b-spotify.svg" alt="">Spotify</h3><p id="scSt">Собираю твои лайки…</p><div class="sp-bar" style="width:100%"><i id="scBar"></i></div>`);
  PW.onScSync && !scSyncRun.bound && (scSyncRun.bound = 1, PW.onScSync((k, t) => { if ($('scBar')) $('scBar').style.width = Math.round(k * 100) + '%'; if ($('scSt')) $('scSt').textContent = t === 'likes' ? 'Собираю твои лайки…' : t === 'sets' ? 'Ищу твои плейлисты…' : t === 'done' ? 'Готово' : 'Плейлист: ' + t; }));
  const r = await PW.spSync();
  closeModal();
  if (!r || r.error) { if (quiet) return; if (r && r.error === 'login') { toast('Сначала войди в Spotify — открываю окно', true); PW.site('sp'); return; } return toast('Spotify: ' + ((r && r.error) || 'ошибка'), true); }
  const tr = x => ({ src: 'sp', id: x.url, title: x.title, artist: x.artist || 'Spotify', cover: x.cover, ...(x.dur ? { dur: x.dur } : {}) });
  let n = 0;
  if (r.likes.length) { SPSRC['sp:likes'] = { name: 'Spotify · Любимые треки', cover: '', tracks: r.likes.map(tr) }; n++; }
  for (const st of r.sets) if (st.tracks.length) { SPSRC['sp:' + st.url] = { name: st.title, cover: st.cover || '', tracks: st.tracks.map(tr) }; n++; }
  S.set.spGone = false; saveSet();
  saveSpSrc(); spRebuild();   // сразу видно то, что уже найдено раньше; остальное появится по мере поиска
  saveLib(); renderSide(); S.libFilter = 'sp'; go('lib');
  toast(`Spotify: ${r.likes.length} лайков, ${n} ${plural(n, 'плейлист', 'плейлиста', 'плейлистов')} ✔ — переношу в SoundCloud…`, true);
  spConvSoon(500);
}
async function scSyncRun(quiet) {
  if (!PW.scSync) return toast('Работает только в программе', true);
  quiet = quiet === true;
  modal(`<h3><img class="mh" src="img/ic/b-cloud.svg" alt="">SoundCloud</h3><p id="scSt">Собираю твои лайки…</p><div class="sp-bar" style="width:100%"><i id="scBar"></i></div>`);
  PW.onScSync && !scSyncRun.bound && (scSyncRun.bound = 1, PW.onScSync((k, t) => { if ($('scBar')) $('scBar').style.width = Math.round(k * 100) + '%'; if ($('scSt')) $('scSt').textContent = t === 'likes' ? 'Собираю твои лайки…' : t === 'sets' ? 'Ищу твои плейлисты…' : t === 'done' ? 'Готово' : 'Плейлист: ' + t; }));
  const r = await PW.scSync();
  if (!r || r.error) {
    closeModal(); if (quiet) return;
    if (r && r.error === 'login') { toast('Сначала войди в SoundCloud — открываю окно', true); PW.site('sc'); return; }
    return toast('SoundCloud: ' + ((r && r.error) || 'ошибка'), true);
  }
  let n = 0;
  if (r.likes.length) { upsertPl('sc:likes', 'SoundCloud · Лайки', r.likes.map(t => ({ src: 'sc', id: t.url, title: t.title, artist: t.artist, cover: t.cover })), 'sc'); n++; }
  for (const st of r.sets) if (st.tracks.length) { upsertPl('sc:' + st.url, st.title, st.tracks.map(t => ({ src: 'sc', id: t.url, title: t.title, artist: t.artist, cover: t.cover })), 'sc', st.cover); n++; }
  saveLib(); renderSide(); closeModal(); S.libFilter = 'sc'; go('lib');
  toast(`SoundCloud: ${r.likes.length} лайков, ${n} ${plural(n, 'плейлист', 'плейлиста', 'плейлистов')} ✔`, true);
}
/* ======================= АККАУНТЫ (привязки, как в Discord) ======================= */
const dcId = () => S.set.discordAppId || S.cfg.discordAppId || '';
function renderAccts() {
  const el = P('accts'), inApp = !!PW.site;
  const card = (ic, name, status, on, body) => `<div class="acard ${on ? 'on' : ''}"><div class="acard-h"><img src="img/ic/b-${ic}.svg" alt=""><div><b>${name}</b><small>${status}</small></div><i class="dot"></i></div>${body}</div>`;
  el.innerHTML = `<h1>Аккаунты</h1><p class="sub">Привяжи сервисы — FLEAM соберёт всё в одном месте.</p><div class="accts">
    ${card('cloud', 'SoundCloud', S.lib.playlists.some(p => p.src === 'sc') ? 'Синхронизирован' : inApp ? 'Войди в окне SoundCloud' : 'Только в программе', S.lib.playlists.some(p => p.src === 'sc'), `<p>Открой SoundCloud внутри программы и войди в свой аккаунт один раз — вход запомнится. Потом «Синхронизировать» — твои лайки и плейлисты появятся в Медиатеке, их можно слушать и собирать свои плейлисты.</p>
      <div class="btns">${inApp ? '<button class="btn sm ibtn" id="aScWin"><img src="img/ic/g-cloud.svg" alt="">Открыть и войти</button><button class="btn sm" id="aScSync">⟳ Синхронизировать</button><button class="btn ghost sm" id="aScLikes">Мои лайки</button><button class="btn ghost sm" id="aScOut">Выйти из SoundCloud</button>' : ''}</div>`)}
    ${card('spotify', 'Spotify', S.lib.playlists.some(p => p.src === 'sp') ? 'Синхронизирован' : inApp ? 'Войди в окне Spotify' : 'Только в программе', S.lib.playlists.some(p => p.src === 'sp'), `<p>Войди в свой Spotify внутри программы (подойдёт и бесплатный аккаунт). Закрой окно после входа — лайки и плейлисты Spotify сами появятся в Медиатеке (или нажми «Синхронизировать»), а играть они будут прямо в плеере FLEAM.</p>
      <div class="btns">${inApp ? '<button class="btn sm ibtn" id="aSpWin"><img src="img/ic/g-spotify.svg" alt="">Открыть и войти</button><button class="btn sm" id="aSpSync">⟳ Синхронизировать</button><button class="btn ghost sm" id="aSpShow">Плеер Spotify</button><button class="btn ghost sm" id="aSpSnd">Нет звука?</button><button class="btn ghost sm" id="aSpOut">Выйти из Spotify</button>' : ''}</div>
      ${inApp ? `<div class="row-sw sp-prem"><button class="sw ${S.set.spPremium ? 'on' : ''}" id="aSpPrem">У меня Spotify Premium</button><small>треки Spotify будут играть прямо из твоего аккаунта в плеере FLEAM, без рекламы. Без галочки (или если Spotify не отдаст звук) — тот же трек играет с YouTube</small></div>` : ''}`)}
    ${card('yt', 'YouTube Music', S.ytOn ? 'Вход выполнен' : inApp ? 'Не подключён' : 'Только в программе', !!S.ytOn, `<p>Войди в свой YouTube внутри программы — откроется YouTube Music. После входа: поиск ищет и по YouTube Music, твои «Понравившиеся» и рекомендации YouTube попадают в миксы, а треки 18+ тоже играют. Реклама в плеере FLEAM вырезается.</p>
      <div class="btns">${inApp ? `<button class="btn sm ibtn" id="aYtWin"><img src="img/ic/g-yt.svg" alt="">${S.ytOn ? 'Открыть YouTube Music' : 'Открыть и войти'}</button>${S.ytOn ? '<button class="btn sm" id="aYtSync">⟳ Обновить миксы</button><button class="btn ghost sm" id="aYtOut">Выйти</button>' : ''}` : ''}</div>`)}
    ${card('github', 'GitHub', S.gh ? 'Подключён: ' + esc(S.gh.login) : 'Не подключён', !!S.gh, `<p>Облако для твоей библиотеки: лайки, плейлисты и история хранятся в приватном Gist и есть на любом компьютере.</p>
      <div class="btns">${S.gh ? '<button class="btn sm" id="aGhSync">⟳ Синхронизировать</button><button class="btn ghost sm" id="aGhOut">Отключить</button>' : '<button class="btn sm ibtn" id="aGhIn"><img src="img/ic/g-github.svg" alt="">Войти через GitHub</button>'}</div>`)}
    ${card('chat', 'Discord', S.set.discord && dcId() ? 'Статус включён' : 'Выключено', !!(S.set.discord && dcId()), `<p>Показывает в профиле Discord, что ты слушаешь: трек, артиста и время. Нужен запущенный Discord на этом компьютере.</p>
      <button class="sw ${S.set.discord ? 'on' : ''}" id="aDc">Показывать в Discord, что я слушаю</button>
      <details ${dcId() || S.cfg.discordAppId ? '' : 'open'}><summary>Application ID ${dcId() ? '✔' : '— нужен один раз'}</summary><ol class="dc-steps"><li>Открой <a id="aDcPortal">портал Discord для разработчиков ↗</a> (войди своим Discord).</li><li>Нажми <b>New Application</b>, назови <b>FLEAM</b> — это имя будет видно в профиле.</li><li>Скопируй <b>Application ID</b> (цифры) и вставь сюда:</li></ol><input id="aDcId" placeholder="123456789012345678" value="${esc(S.set.discordAppId)}" inputmode="numeric"><small>В самом Discord: Настройки → Конфиденциальность активности → «Показывать текущую активность» должно быть включено.</small></details>
      <p class="sub" id="aDcSt"></p>`)}
  </div>
`;
  const on = (id, fn) => $(id) && ($(id).onclick = fn);
  on('aScWin', () => PW.site('sc')); on('aScLikes', () => PW.site('sc', '@likes'));
  on('aScSync', scSyncRun);
  on('aSpPrem', e => { S.set.spPremium = !S.set.spPremium; saveSet(); e.currentTarget.classList.toggle('on', S.set.spPremium); E.sp.hinted = false;
    toast(S.set.spPremium ? 'Spotify Premium: треки Spotify играют из твоего аккаунта' : 'Треки Spotify играют с YouTube', true); });
  on('aSpWin', () => PW.site('sp')); on('aSpShow', () => PW.spShow && PW.spShow()); on('aSpSnd', () => spNoSound(S.cur && S.cur.src === 'sp' ? S.cur : { id: 'https://open.spotify.com/', title: 'Spotify' })); on('aSpSync', spSyncRun); on('aSpOut', async () => { await PW.siteLogout('sp'); const n = spPurge(); toast(`Spotify отвязан — убрано ${n} ${plural(n, 'трек', 'трека', 'треков')} из него`, true); });
  on('aScOut', async () => { await PW.siteLogout('sc'); toast('Вышел из SoundCloud', true); });
  on('aYtWin', () => PW.site('yt')); on('aYtSync', () => ytSyncRun(false)); on('aYtOut', async () => { await PW.siteLogout('yt'); S.ytOn = false; toast('Вышел из YouTube', true); if (S.page === 'accts') renderPage(); });
  on('aGhIn', ghLogin); on('aGhSync', () => ghSync(true));
  on('aGhOut', async () => { await PW.ghLogout(); S.gh = null; ls.set('pw_gh', null); renderAcc(); renderAccts(); toast('Вышел из GitHub — библиотека осталась на компьютере', true); });
  on('aDc', async e => { S.set.discord = !S.set.discord; e.currentTarget.classList.toggle('on', S.set.discord); saveSet(); if (S.set.discord && !dcId()) { const d = $('aDcId') && $('aDcId').closest('details'); if (d) d.open = true; $('aDcId') && $('aDcId').focus(); toast('Осталось вписать Application ID — 3 шага ниже', true); } if (!S.set.discord && PW.discord && dcId()) PW.discord(dcId(), null); await dcUpdate(true); });
  $('aDcId').onchange = e => { S.set.discordAppId = e.target.value.replace(/\D/g, ''); e.target.value = S.set.discordAppId; saveSet(); if (S.set.discordAppId) { S.set.discord = true; saveSet(); if ($('aDc')) $('aDc').classList.add('on'); } dcUpdate(true); };
  if ($('aDcPortal')) $('aDcPortal').onclick = () => PW.open('https://discord.com/developers/applications');
}
// Discord: что сейчас играет
let dcT = null, dcLastErr = '';
setInterval(() => { if (S.set.discord && dcId() && dcLastErr && /не найден/.test(dcLastErr)) dcUpdate(); }, 30000);
// 3.6.2: статус следит за плеером сам — новый трек, пауза, перемотка, длительность узнали — сразу обновляем.
// На паузе дольше 15 с статус убираем (как Spotify), чтобы не висел трек с таймером на много часов.
let dcSig = '', dcSentAt = 0, dcPausedAt = 0;
setInterval(() => {
  if (!S.set.discord || !dcId() || !PW.discord) return;
  const t = S.cur, now = Date.now();
  if (S.playing) dcPausedAt = 0; else if (!dcPausedAt) dcPausedAt = now;
  const off = !t || (!S.playing && now - dcPausedAt > 15000);
  const sig = off ? 'off' : [t.src, t.id || t.url, S.playing ? 1 : 0, Math.round(S.dur || 0) > 1 ? 1 : 0, S.playing ? Math.round((now / 1000 - (S.pos || 0)) / 6) : Math.round(S.pos || 0)].join('|');
  if (sig !== dcSig || (sig !== 'off' && now - dcSentAt > 60000)) { dcSig = sig; dcSentAt = now; dcUpdate(true, off); }
}, 2000);
async function dcUpdate(now, off) {
  clearTimeout(dcT);
  const run = async () => {
    if (!PW.discord || !S.set.discord || !dcId()) return;
    const t = off ? null : S.cur;
    const r = await PW.discord(dcId(), t ? { title: t.title, artist: t.artist, cover: t.cover, src: t.src, playing: S.playing, pos: S.pos, dur: S.dur,
      url: t.src === 'sc' ? t.id : '' } : null);
    const msg = r && r.error === 'nodiscord' ? 'Discord не найден — запусти его на этом компьютере' : r && r.error === 'id' ? 'Впиши Application ID (только цифры)' : r && r.ok ? 'Статус в Discord обновлён ✔' : '';
    if ($('aDcSt')) $('aDcSt').textContent = msg;
    if (now && msg && msg !== dcLastErr && r.error) toast(msg, true); dcLastErr = msg;
  };
  if (now) return run(); dcT = setTimeout(run, 1500);
}

/* ======================= ТЕМЫ ======================= */
const THEMES = [
  { id: 'rythm', name: 'Classic', d: 'хром, звёзды и волны', scrim: .0 },
  { id: 'fleam', name: 'Fleam', d: 'звезда в свете · блики', pic: 1, fx: 5, scrim: .02 },
  { id: 'dust', name: 'Stardust', d: 'живой · звёзды мерцают', pic: 1, fx: 3, scrim: .04 },
  { id: 'shards', name: 'Shards', d: 'живой · клинки света', pic: 1, fx: 1, scrim: .05 },
  { id: 'web', name: 'Web', d: 'живой · жидкий хром', scrim: .10, live: 1 },
  { id: 'arc', name: 'Orbit', d: 'живой · хромовые кольца', scrim: .08, live: 1 },
  { id: 'night', name: 'Starfall', d: 'живой · хромовые звёзды', scrim: .12, live: 1 },
  { id: 'y2k', name: 'Y2K', d: 'живой · звёзды в углу', scrim: .0, live: 1 },
  { id: 'stars', name: 'Haze', d: 'живой · туман и звёзды', scrim: .30, live: 1 },
  { id: 'liquid', name: 'Liquid', d: 'живой · светлая тема', light: true, scrim: .22, live: 1 },
  { id: 'silk', name: 'Silk', d: 'живой · складки металла', scrim: .18, live: 1 },
  { id: 'waves', name: 'Waves', d: 'живой · качают под музыку', scrim: 0, live: 1 },
  { id: 'mercury', name: 'Mercury', d: 'живой · жидкий металл', scrim: .05, live: 1 },
  { id: 'galaxy', name: 'Galaxy', d: 'живой · звёздная пыль', scrim: 0, live: 1 },
  { id: 'aurora', name: 'Aurora', d: 'живой · ленты света', scrim: 0, live: 1 },
  { id: 'prism', name: 'Tunnel', d: 'живой · кольца в глубину', scrim: .05, live: 1 },
  { id: 'topo', name: 'Topo', d: 'живой · линии', scrim: 0, live: 1 },
  { id: 'crystal', name: 'Crystal', d: 'живой · блики по хрусталю', pic: 1, fx: 1, scrim: .2 },
  { id: 'flow', name: 'Silver', d: 'живой · течёт металл', pic: 1, fx: 1, light: true, scrim: .18 },
  { id: 'thorns', name: 'Thorns', d: 'живой · блики', pic: 1, fx: 1, scrim: .05 },
  { id: 'contour', name: 'Contour', d: 'живой · линии дышат', pic: 1, fx: 4, scrim: .2 },
  { id: 'clouds', name: 'Clouds', d: 'живой · плывут', pic: 1, fx: 2, light: true, scrim: .1 },
  { id: 'nightsky', name: 'Night', d: 'живой · звёзды мерцают', pic: 1, fx: 3, scrim: .15 },
];
/* свои фоны: до 4 штук — картинка (оживает), GIF или видео */
const CBG_MAX = 4;
const cbgList = () => { const a = ls.get('pw_bgs', null); if (Array.isArray(a)) return a.slice(0, CBG_MAX);
  const old = ls.get('pw_bgimg', null); const r = old ? [{ kind: 'img', data: old, light: !!ls.get('pw_bglight', false) }] : []; ls.set('pw_bgs', r); return r; };
const cbgSave = a => ls.set('pw_bgs', a);
const cbgUrl = (b, i) => b ? (b.data || `bgf/${b.slot ?? i}?v=${b.v || 0}`) : '';
const cbgOf = id => { const m = /^c(\d)$/.exec(id || ''); if (!m) return null; const a = cbgList(); return a[+m[1]] ? { b: a[+m[1]], i: +m[1] } : null; };
const GLASS = { white: [255, 255, 255], ice: [150, 205, 255], violet: [185, 150, 255], pink: [255, 160, 205], mint: [150, 255, 200], gold: [255, 210, 140], red: [255, 110, 110] };
const GLASS_N = { white: 'Белое', ice: 'Голубое', violet: 'Фиолетовое', pink: 'Розовое', mint: 'Мятное', gold: 'Золотое', red: 'Красное' };
const hexRgb = h => { const m = /^#?([0-9a-f]{6})$/i.exec(h || ''); if (!m) return null; const n = parseInt(m[1], 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; };
const rgbHex = c => '#' + c.map(v => v.toString(16).padStart(2, '0')).join('');
const ACCENTS = { silver: { name: 'Серебро', rgb: [255, 255, 255] }, ice: { name: 'Лёд', rgb: [140, 210, 255] }, amethyst: { name: 'Аметист', rgb: [196, 160, 255] },
  rose: { name: 'Роза', rgb: [255, 150, 200] }, lime: { name: 'Лайм', rgb: [200, 255, 130] }, amber: { name: 'Янтарь', rgb: [255, 200, 110] }, blood: { name: 'Кровь', rgb: [255, 90, 100] } };
// стили интерфейса. Моно и Стекло — поверх фона темы; остальные — со своим фоном (как на референсах)
const UI_STY = [
  ['mono', 'Моно', 'Чёрные панели, белым светится главное. Фон — из темы.'],
  ['glass', 'Стекло', 'Прозрачные панели поверх фона темы.'],
  ['enamel', 'Эмаль', 'Глянцевые слои от белого к тёмно-синему, кнопки как эмалированные капсулы. Свой фон.'],
  ['chrome', 'Хром', 'Чёрный фон, стеклянные капсулы с серебряной кромкой и бликом. Свой фон.'],
  ['matte', 'Матовый', 'Светлый фон, матовые чёрные капсулы с мягкой тенью. Свой фон.'],
  ['flat', 'Плоский', 'Светло-серый, плоские капсулы оттенками серого, без теней и свечения. Свой фон.']];
const UI_OWN = { enamel: 1, chrome: 1, matte: 1, flat: 1 }, UI_LIGHT = { matte: 1, flat: 1 };
function applyTheme() {
  const st = S.set, h = document.documentElement;
  if (st.theme === 'custom') st.theme = 'c0';
  const cb = cbgOf(st.theme);
  let t = cb ? { id: st.theme, name: 'Свой фон', scrim: .12 } : THEMES.find(x => x.id === st.theme) || THEMES[0];
  const uis = UI_STY.some(x => x[0] === st.uiStyle) ? st.uiStyle : 'mono', own = !!UI_OWN[uis];
  const light = own ? !!UI_LIGHT[uis] : cb ? !!cb.b.light : !!t.light;
  h.dataset.theme = cb ? 'custom' : t.id;
  h.classList.toggle('light', light);
  h.classList.toggle('noblur', !st.blur || st.glass === false);
  h.classList.toggle('noglass', st.glass === false);
  h.classList.toggle('anim', !!st.anim);
  const acc = ACCENTS[st.accent] || ACCENTS.silver;
  h.style.setProperty('--acc', acc.rgb.join(','));
  // цвет стекла
  const gc = (st.glassColor && (GLASS[st.glassColor] || hexRgb(st.glassColor))) || GLASS.white;
  h.style.setProperty('--gc', gc.join(','));
  const white = gc.join() === '255,255,255';
  if (white) h.style.removeProperty('--tint');
  else h.style.setProperty('--tint', (light ? gc.map(v => Math.round(255 * .82 + v * .18)) : gc.map(v => Math.round(8 + v * .2))).join(','));
  if (!st.q3) { st.q3 = 1; if (typeof BG !== 'undefined' && !BG.soft) st.bgQuality = 1; saveSet(); }   // 3.0.2: фон в полном разрешении
  if (!st.q2) { st.q2 = 1; if (st.bgQuality === .75 && typeof BG !== 'undefined' && !BG.soft && (navigator.hardwareConcurrency || 4) >= 6) st.bgQuality = 1; saveSet(); }
  const canLive = st.liveBg !== false && !st.lite && typeof BG !== 'undefined';
  const bo = { quality: st.bgQuality || .75, fps: st.bgFps || 30, motion: !!st.anim, accent: acc.rgb.map(v => v / 255) };
  let live = false, img = null, vid = null;
  if (cb) {
    const url = cbgUrl(cb.b, cb.i);
    if (cb.b.kind === 'video') vid = url;
    else if (cb.b.kind === 'img' && st.cbgLive !== false && canLive) live = BG.start('img', { ...bo, img: url, fx: 5 });
    if (!live && !vid) img = url;
  } else if (t.pic) {
    img = `img/themes/${t.id}.webp`;
    if (canLive) live = BG.start('img', { ...bo, img, fx: t.fx });
    if (live) img = null;
  } else {
    live = t.live && canLive && BG.start(t.id, bo);
    if (!live) img = `img/themes/${t.id}.webp`;
  }
  if (own) { live = false; vid = null; img = null; }   // свой фон у стиля — живой фон темы не крутим зря
  if (!live && typeof BG !== 'undefined') BG.stop();
  bgVideo(vid);
  h.style.setProperty('--bgimg', img ? `url("${img}")` : 'none');
  h.style.setProperty('--bgpos', t.pos || 'center');
  const sc = Math.min(.9, (t.scrim ?? .2) + (+st.dim || 0));
  h.style.setProperty('--scrim', light ? `linear-gradient(rgba(255,255,255,${sc}),rgba(255,255,255,${sc}))` : `linear-gradient(rgba(0,0,0,${sc}),rgba(0,0,0,${sc}))`);
  h.style.setProperty('--ga', st.ga);
  h.style.setProperty('--blur', st.blur + 'px');
  if (PW.overlay) PW.overlay(light ? '#0a0a0a' : '#ffffff');
  const mc = document.getElementById('monoCss'); if (mc) mc.disabled = st.uiStyle === 'glass';
  h.classList.toggle('ui-glass', st.uiStyle === 'glass');
  for (const [v] of UI_STY) if (v !== 'mono' && v !== 'glass') h.classList.toggle('ui-' + v, uis === v);
  h.classList.toggle('ui-own', own);
  if (window.flSyncTc) flSyncTc();
}
function bgVideo(url) {
  let v = document.getElementById('bgVid');
  if (!url) { if (v) { v.pause(); v.removeAttribute('src'); v.load(); v.remove(); } document.documentElement.classList.remove('vid-bg'); return; }
  if (!v) { v = document.createElement('video'); v.id = 'bgVid'; v.muted = true; v.loop = true; v.playsInline = true; v.autoplay = true; v.setAttribute('aria-hidden', 'true'); document.body.prepend(v); }
  if (v.getAttribute('src') !== url) v.src = url;
  document.documentElement.classList.add('vid-bg');
  if (S.set.anim === false) v.pause(); else v.play().catch(() => {});
}
// светлая или тёмная картинка — чтобы выбрать цвет надписей
function bgLight(url, kind) {
  return new Promise(res => {
    const done = (el, w, h) => { try { const c = document.createElement('canvas'); c.width = 48; c.height = 27; const x = c.getContext('2d'); x.drawImage(el, 0, 0, 48, 27);
      const d = x.getImageData(0, 0, 48, 27).data; let sm = 0; for (let p = 0; p < d.length; p += 4) sm += .2126 * d[p] + .7152 * d[p + 1] + .0722 * d[p + 2]; res(sm / (d.length / 4) > 150); } catch { res(false); } };
    if (kind === 'video') { const v = document.createElement('video'); v.muted = true; v.preload = 'auto'; v.onloadeddata = () => { v.currentTime = Math.min(1, (v.duration || 2) / 2); }; v.onseeked = () => done(v); v.onerror = () => res(false); v.src = url; setTimeout(() => res(false), 6000); }
    else { const i = new Image(); i.onload = () => done(i); i.onerror = () => res(false); i.src = url; }
  });
}
function renderThemeGrid(box) {
  if (!box) return;
  const cur = S.set.theme === 'custom' ? 'c0' : S.set.theme, cl = cbgList();
  const own = cl.map((b, i) => b ? `<button class="th own ${cur === 'c' + i ? 'on' : ''} ${b.light ? 'lt' : ''}" data-th="c${i}">
      <div class="pv">${b.kind === 'video' ? `<video src="${esc(cbgUrl(b, i))}" muted loop autoplay playsinline></video>` : `<img src="${esc(cbgUrl(b, i))}" alt="" loading="lazy">`}${b.kind !== 'img' ? `<span class="kind">${b.kind === 'gif' ? 'GIF' : 'ВИДЕО'}</span>` : ''}</div>
      <i class="ok">✓</i><span class="del" data-del="${i}" title="Убрать">✕</span><b>Custom ${i + 1}</b><small>${b.kind === 'img' ? (S.set.cbgLive !== false ? 'оживает' : 'картинка') : b.kind === 'gif' ? 'гифка' : 'видео'}</small></button>` : '').join('');
  const free = cl.length < CBG_MAX ? cl.length : cl.findIndex(x => !x);
  const add = free >= 0 && free < CBG_MAX ? `<button class="th add" data-add="${free}"><div class="pv"><span>＋</span></div><b>Add custom</b><small>${cl.filter(Boolean).length}/${CBG_MAX}</small></button>` : '';
  box.innerHTML = THEMES.map(t => {
    const pv = t.pv || `img/themes/${t.id}-t.webp`;
    return `<button class="th ${cur === t.id ? 'on' : ''} ${t.light ? 'lt' : ''}" data-th="${t.id}">
      <div class="pv" style="background-image:url('${pv}')${t.id === 'topo' ? ';background-color:#050505' : ''}"></div>
      <i class="ok">✓</i><b>${t.name}</b><small>${t.d}</small></button>`;
  }).join('') + own + add;
  box.querySelectorAll('[data-th]').forEach(b => b.onclick = e => { if (e.target.closest('[data-del]')) return; pickTheme(b.dataset.th); });
  box.querySelectorAll('[data-add]').forEach(b => b.onclick = () => addCustomBg(+b.dataset.add));
  box.querySelectorAll('[data-del]').forEach(b => b.onclick = e => { e.stopPropagation(); delCustomBg(+b.dataset.del); });
}
function pickTheme(id) { S.set.theme = id; saveSet(); applyTheme(); refreshThemeGrids(); }
function refreshThemeGrids() { renderThemeGrid($('setThemes')); renderThemeGrid($('tpopGrid')); }
async function addCustomBg(slot) {
  if (!PW.bgPick) return toast('Обнови программу');
  const r = await PW.bgPick(slot).catch(() => ({ error: 'x' }));
  if (!r || r.canceled) return;
  if (r.error) return toast(r.error === 'size' ? 'Файл больше 150 МБ' : r.error === 'type' ? 'Нужна картинка, GIF или видео (mp4, webm)' : 'Не получилось сохранить фон');
  const a = cbgList(); const b = { kind: r.kind, ext: r.ext, v: r.v, slot, light: false };
  b.light = await bgLight(cbgUrl(b, slot), b.kind);
  while (a.length < slot) a.push(null); a[slot] = b; cbgSave(a);
  pickTheme('c' + slot); toast(b.kind === 'video' ? 'Видео-фон поставлен' : b.kind === 'gif' ? 'Гифка поставлена' : 'Фон поставлен');
}
async function delCustomBg(i) {
  const a = cbgList(); if (!a[i]) return;
  if (!a[i].data && PW.bgDel) await PW.bgDel(a[i].slot ?? i).catch(() => {});
  a[i] = null; while (a.length && !a[a.length - 1]) a.pop(); cbgSave(a);
  if (S.set.theme === 'c' + i) S.set.theme = THEMES[0].id;
  saveSet(); applyTheme(); refreshThemeGrids();
}
function initThemeButton() {
  const tb = document.querySelector('.titlebar');
  const b = document.createElement('button'); b.className = 'tb-theme'; b.innerHTML = '<img src="img/ic/g-theme.svg" alt="">Тема'; if ($('tbRight')) $('tbRight').prepend(b); else tb.appendChild(b);
  const pop = document.createElement('div'); pop.className = 'tpop'; pop.id = 'tpop';
  pop.innerHTML = `<div class="themes" id="tpopGrid"></div><div class="tpop-f"><span>Стекло, цвет и размытие — в настройках</span><a id="tpopSet">Настройки ↗</a></div>`;
  document.body.appendChild(pop);
  b.onclick = e => { e.stopPropagation(); renderThemeGrid($('tpopGrid')); pop.classList.toggle('on'); };
  pop.onclick = e => e.stopPropagation();
  $('tpopSet').onclick = () => { pop.classList.remove('on'); go('settings'); };
  document.addEventListener('click', () => pop.classList.remove('on'));
  document.addEventListener('keydown', e => { if (e.key === 'Escape') pop.classList.remove('on'); });
}
applyTheme();

/* ======================= GITHUB: вход и синхронизация ======================= */
const GIST_FILE = 'rythm-library.json';
// вход: по токену (проще, ничего настраивать не надо) или кодом, если указан свой Client ID
const TOKEN_URL = 'https://github.com/settings/tokens/new?scopes=gist&description=FLEAM';
async function ghLogin() {
  modal(`<h3><img class="mh" src="img/ic/b-github.svg" alt="">Вход через GitHub</h3>
    <p>1. Нажми «Получить токен» — откроется GitHub (войди, если попросит).<br>2. Внизу страницы нажми зелёную кнопку <b>Generate token</b>.<br>3. Скопируй токен (начинается с <b>ghp_</b>) и вставь сюда.</p>
    <button class="btn ghost" id="mTok" style="width:100%;margin-bottom:12px">↗ Получить токен</button>
    <input id="mTokIn" type="password" placeholder="ghp_…" autocomplete="off" spellcheck="false">
    <p class="sub" id="mSt" style="margin:0 0 12px;min-height:18px"></p>
    <div class="row">${ghClient() ? '<button class="btn ghost" id="mDev" style="margin-right:auto">Вход кодом</button>' : ''}<button class="btn ghost" id="mNo">Отмена</button><button class="btn" id="mOk">Войти</button></div>
    <p class="sub" style="margin:14px 0 0;font-size:12px">Токен хранится зашифрованным только на этом компьютере. Он даёт доступ только к Gist — там лежит твоя библиотека.</p>`);
  $('mTok').onclick = () => PW.open(TOKEN_URL);
  $('mNo').onclick = closeModal;
  if ($('mDev')) $('mDev').onclick = () => { closeModal(); ghDeviceLogin(); };
  const go2 = async () => {
    const t = $('mTokIn').value.trim(); if (!t) return;
    if (!PW.ghToken) { $('mSt').textContent = 'Вход через GitHub работает только в программе'; return; }
    $('mSt').textContent = 'Проверяю…';
    const r = await PW.ghToken(t);
    if (r && r.ok) { closeModal(); return ghAfterLogin(); }
    $('mSt').textContent = r.error === 'format' ? 'Это не похоже на токен GitHub — скопируй его целиком' : r.error === 'scope' ? 'У токена нет галочки «gist» — создай новый по кнопке выше' : r.error === 401 ? 'GitHub не принял токен — возможно, он удалён или истёк' : 'Ошибка: ' + r.error;
  };
  $('mOk').onclick = go2; $('mTokIn').onkeydown = e => { if (e.key === 'Enter') go2(); };
  setTimeout(() => $('mTokIn').focus(), 50);
}
async function ghDeviceLogin() {
  const cid = ghClient();
  if (!cid) return ghLogin();
  const d = await PW.ghStart(cid);
  if (!d || !d.user_code) return toast('GitHub не ответил: ' + ((d && (d.error_description || d.error)) || 'ошибка'));
  modal(`<h3>Вход через GitHub</h3><p>Открой страницу GitHub и введи этот код:</p><div class="code">${esc(d.user_code)}</div>
    <div class="row"><button class="btn ghost" id="mNo">Отмена</button><button class="btn" id="mOpen">Открыть github.com ↗</button></div><p class="sub" id="mSt" style="margin:14px 0 0">Жду подтверждения…</p>`);
  let stop = false; $('mNo').onclick = () => { stop = true; closeModal(); };
  $('mOpen').onclick = () => { navigator.clipboard && navigator.clipboard.writeText(d.user_code).catch(() => {}); PW.open(d.verification_uri); };
  let iv = (d.interval || 5) * 1000;
  const until = Date.now() + (d.expires_in || 900) * 1000;
  while (!stop && Date.now() < until) {
    await new Promise(r => setTimeout(r, iv));
    const j = await PW.ghPoll(cid, d.device_code);
    if (j.ok) { closeModal(); await ghAfterLogin(); return; }
    if (j.error === 'slow_down') iv += 5000;
    else if (j.error && j.error !== 'authorization_pending') { $('mSt').textContent = 'Ошибка: ' + (j.error_description || j.error); return; }
  }
}
async function ghAfterLogin() {
  const u = await PW.gh('GET', '/user');
  if (u.status !== 200) return toast('Не получилось войти');
  S.gh = { login: u.data.login, avatar: u.data.avatar_url, gistId: null };
  ls.set('pw_gh', S.gh); renderAcc();
  toast('👋 Привет, ' + S.gh.login + '!');
  await ghSync(true);
}
function mergeLib(r) {
  if (!r) return;
  const byKey = (a, b) => { const m = new Map(); [...a, ...b].forEach(t => { const k = keyOf(t); if (!m.has(k) || (t.at || 0) > (m.get(k).at || 0)) m.set(k, t); }); return [...m.values()]; };
  S.lib.likes = byKey(S.lib.likes, r.likes || []).sort((a, b) => (b.at || 0) - (a.at || 0));
  S.lib.history = byKey(S.lib.history, r.history || []).sort((a, b) => (b.at || 0) - (a.at || 0)).slice(0, 150);
  const pls = new Map(S.lib.playlists.map(p => [p.id, p]));
  (r.playlists || []).forEach(p => { const mine = pls.get(p.id); if (!mine || (p.updated || 0) > (mine.updated || 0)) pls.set(p.id, p); });
  S.lib.playlists = [...pls.values()].sort((a, b) => (b.created || 0) - (a.created || 0));
  for (const [k, p] of Object.entries(r.plays || {})) { const m = S.lib.plays[k]; if (!m || p.ms > m.ms) S.lib.plays[k] = p; }
  sanitize();
  if (S.set.spGone) { const isSp = t => !!t && (t.src === 'sp' || !!t.spId); S.lib.likes = S.lib.likes.filter(t => !isSp(t)); S.lib.history = S.lib.history.filter(t => !isSp(t)); S.lib.playlists = S.lib.playlists.filter(p => p.src !== 'sp' && !/^sp:/.test(p.origin || '')).map(p => ({ ...p, tracks: p.tracks.filter(t => !isSp(t)) })); }
}
async function findGist() {
  if (S.gh.gistId) return S.gh.gistId;
  for (let page = 1; page <= 5; page++) {
    const r = await PW.gh('GET', `/gists?per_page=100&page=${page}`);
    if (r.status !== 200) break;
    const g = r.data.find(x => x.files && x.files[GIST_FILE]);
    if (g) { S.gh.gistId = g.id; ls.set('pw_gh', S.gh); return g.id; }
    if (r.data.length < 100) break;
  }
  return null;
}
function setSync(t) { const el = $('syncSt'); if (el) el.textContent = t; }
async function ghSync(pull) {
  if (!S.gh) return;
  setSync('синхронизирую…');
  try {
    const id = await findGist();
    if (id && pull) {
      const r = await PW.gh('GET', '/gists/' + id);
      const f = r.data && r.data.files && r.data.files[GIST_FILE];
      if (f && f.content) mergeLib(JSON.parse(f.content));
      saveLib(false); renderSide(); renderPage();
    }
    await ghSave();
  } catch (e) { setSync('ошибка синхронизации'); }
}
async function ghSave() {
  if (!S.gh) return;
  const content = JSON.stringify({ ...S.lib, app: 'FLEAM', v: 1 });
  const files = { [GIST_FILE]: { content } };
  let r;
  if (S.gh.gistId) r = await PW.gh('PATCH', '/gists/' + S.gh.gistId, { files });
  else {
    r = await PW.gh('POST', '/gists', { description: 'FLEAM — моя музыкальная библиотека', public: false, files });
    if (r.status === 201) { S.gh.gistId = r.data.id; ls.set('pw_gh', S.gh); }
  }
  if (r.status === 401) { S.gh = null; ls.set('pw_gh', null); renderAcc(); toast('Вход в GitHub истёк — войди снова'); return; }
  setSync(r.status < 300 ? 'сохранено в GitHub ✔' : 'ошибка синхронизации');
}

/* ======================= ПАНЕЛЬ ПЛЕЕРА ======================= */
$('bPlay').onclick = toggle; $('bNext').onclick = () => next(); $('bPrev').onclick = prev;
$('bShuf').onclick = () => { S.shuffle = !S.shuffle; $('bShuf').classList.toggle('act', S.shuffle); toast(S.shuffle ? '⤨ Перемешивание включено' : 'Перемешивание выключено'); };
$('bRep').onclick = () => { S.repeat = S.repeat === 'off' ? 'all' : S.repeat === 'all' ? 'one' : 'off'; $('bRep').classList.toggle('act', S.repeat !== 'off'); $('bRep').classList.toggle('one', S.repeat === 'one'); toast({ off: 'Повтор выключен', all: '⟳ Повтор очереди', one: '⟳ Повтор трека' }[S.repeat]); };
$('bLike').onclick = () => S.cur && toggleLike(S.cur);
if ($('bDis')) $('bDis').onclick = () => S.cur && toggleDislike(S.cur);
$('bQueue').onclick = () => { const b = document.body; b.classList.toggle('q-open'); if (b.classList.contains('q-open')) { b.classList.add('q-anim'); clearTimeout(b._qa); b._qa = setTimeout(() => b.classList.remove('q-anim'), 700); } };
new MutationObserver(() => { const c = $('bCover'); c.classList.remove('flip'); void c.offsetWidth; c.classList.add('flip'); }).observe($('bCover'), { attributes: true, attributeFilter: ['src'] });
function navBtns() { if ($('tbBack')) { $('tbBack').disabled = !NAV.back.length; $('tbFwd').disabled = !NAV.fwd.length; } }
if ($('tbBack')) {
  $('tbBack').onclick = () => { const p = NAV.back.pop(); if (!p) return; NAV.fwd.push(NAV.cur); NAV.cur = null; go(p.page, p.arg, 'hist'); };
  $('tbFwd').onclick = () => { const p = NAV.fwd.pop(); if (!p) return; NAV.back.push(NAV.cur); NAV.cur = null; go(p.page, p.arg, 'hist'); };
  $('tbHome').onclick = () => go('home');
  $('tbJam').onclick = e => { e.stopPropagation(); popToggle('room'); };
  const pagesMenu = () => [
    { ic: 'radio', label: 'Радио', fn: () => go('radio') }, { ic: 'download', label: 'Добавить свои треки', fn: () => addLocalFiles() }, { ic: 'theme', label: 'Итоги месяца и года', fn: () => go('wrapped') }, { ic: 'float', label: 'Мини-плеер', fn: () => miniToggle() },
    { ic: 'heart', label: 'Любимые треки', fn: () => go('likes') }, { ic: 'list', label: 'Медиатека', fn: () => go('lib') }, { ic: 'clock', label: 'История', fn: () => go('history') },
    { ic: 'stats', label: 'Моя статистика', fn: () => go('stats') }, { ic: 'theme', label: 'Достижения', fn: () => go('ach') }, '-', { ic: 'users', label: 'Друзья', fn: () => go('friends') }, { ic: 'radio', label: 'Комната', fn: () => go('jam') }, '-',
    { ic: 'link', label: 'Аккаунты', fn: () => go('accts') }, { ic: 'gear', label: 'Настройки', fn: () => go('settings') },
  ];
  $('tbMore').onclick = e => { const r = e.currentTarget.getBoundingClientRect(); menu(r.left, r.bottom + 6, pagesMenu()); };
  $('tbAva').onclick = e => { const r = e.currentTarget.getBoundingClientRect();
    menu(r.right - 250, r.bottom + 6, [...(S.gh ? [{ ic: 'github', label: esc(S.gh.login), fn: () => go('accts') }, { ic: 'repeat', label: 'Синхронизировать', fn: () => ghSync(true) }] : [{ ic: 'github', label: 'Войти через GitHub', fn: ghLogin }]), '-',
      { ic: 'spotify', label: 'Spotify: войти и синхронизировать', fn: () => PW.site ? PW.site('sp') : go('accts') }, { ic: 'cloud', label: 'SoundCloud: войти и синхронизировать', fn: () => PW.site ? PW.site('sc') : go('accts') }, '-',
      { ic: 'user', label: 'Мой профиль', fn: () => go('profile') }, { ic: 'theme', label: 'Достижения', fn: () => go('ach') }, { ic: 'users', label: 'Друзья', fn: () => go('friends') }, { ic: 'stats', label: 'Моя статистика', fn: () => go('stats') }, { ic: 'link', label: 'Аккаунты', fn: () => go('accts') }, { ic: 'gear', label: 'Настройки', fn: () => go('settings') }, '-',
      { ic: 'info', label: 'Сообщить о проблеме', fn: reportOpen }]); };
  const q = $('tbQ');
  q.addEventListener('focus', () => { if (S.page !== 'search') go('search'); });
  q.addEventListener('input', () => { if (S.page !== 'search') go('search'); $('srchQ').value = q.value; $('srchQ').dispatchEvent(new Event('input')); });
  q.addEventListener('keydown', e => { if (e.key === 'Enter') { $('srchQ').value = q.value; $('srchForm').requestSubmit(); } if (e.key === 'Escape') q.blur(); });
  $('tbBrowse').onclick = () => { q.value = ''; $('srchQ').value = ''; go('search'); showSearch(''); };
}
if ($('bNow')) { $('bNow').onclick = toggleNow; $('bFull').onclick = () => npOpen(true); }
document.body.classList.toggle('no-now', S.set.nowSide === false);
if ($('libToggle')) $('libToggle').onclick = () => { S.set.libMini = !S.set.libMini; document.body.classList.toggle('lib-mini', S.set.libMini); saveSet(); };
if (!S.set.libMini2) { S.set.libMini = true; S.set.libMini2 = 1; saveSet(); }
document.body.classList.toggle('lib-mini', !!S.set.libMini);
$('qClose').onclick = () => document.body.classList.remove('q-open');
// перемотка: можно нажать или тянуть кружок; пока тянешь — видно время, отпустил — перемотал
(() => {
  const pb = $('pbar'); let drag = false, frac = 0;
  const tip = document.createElement('b'); tip.className = 'pb-tip'; pb.appendChild(tip);
  const at = e => { const r = pb.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)); };
  const show = f => { tip.textContent = fmtT(f * S.dur); tip.style.left = (f * 100) + '%'; };
  pb.addEventListener('pointerdown', e => { if (!S.dur || !S.engine || e.button !== 0) return; drag = true; frac = at(e); pb.setPointerCapture(e.pointerId); pb.classList.add('drag');
    $('pfill').style.width = frac * 100 + '%'; $('tCur').textContent = fmtT(frac * S.dur); show(frac); e.preventDefault(); });
  pb.addEventListener('pointermove', e => { if (!S.dur) return; const f = at(e); show(f); if (!drag) return; frac = f; $('pfill').style.width = frac * 100 + '%'; $('tCur').textContent = fmtT(frac * S.dur); });
  const end = e => { if (!drag) return; drag = false; pb.classList.remove('drag'); try { pb.releasePointerCapture(e.pointerId); } catch {}
    if (S.dur && S.engine && E[S.engine].seek) { S.pos = frac * S.dur; E[S.engine].seek(frac * S.dur); } };
  pb.addEventListener('pointerup', end); pb.addEventListener('pointercancel', end);
  window.pbDragging = () => drag;
})();
$('vol').value = S.set.vol;
$('vol').addEventListener('input', e => { S.set.vol = +e.target.value; saveSet(); for (const k in E) E[k].vol(S.set.vol); });
// «Сейчас играет»: клик по обложке внизу (или по видео слева) — видео большим по центру
function npOpen(on) {
  if (!S.cur) return;
  const open = on ?? !document.body.classList.contains('np-open');
  document.body.classList.toggle('np-open', open);
  if (open) {
    const t = S.cur;
    $('npInfo').innerHTML = `${t.src === 'file' || t.src === 'sp' || !S.set.showWidget ? `<img class="np-cover" src="${esc(t.cover || 'img/cover.svg')}" alt="">` : ''}<div class="np-t"><small>${{ sc: 'SoundCloud', file: 'MP3', sp: 'Spotify', yt: 'YouTube Music', radio: 'Радио' }[t.src] || ''}</small><b>${esc(t.title)}</b><span>${esc(t.artist || '')}</span></div>
      <div class="np-b">${t.src === 'sc' ? `<button class="btn ghost sm" id="npSrc">SoundCloud ↗</button>` : ''}<button class="btn ghost sm" id="npMore">⋯ Ещё</button><button class="btn ghost sm" id="npClose">✕ Свернуть</button></div>`;
    $('npClose').onclick = () => npOpen(false);
    if ($('npSrc')) $('npSrc').onclick = () => PW.open(t.id);
    $('npMore').onclick = e => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); trackMenu(r.left, r.bottom + 6, t, 'bar', 0); };
  }
}
$('bCover').onclick = () => window.trackScreen ? trackScreen() : npOpen();
$('bTitle').onclick = () => window.trackScreen ? trackScreen() : npOpen();
$('np').addEventListener('click', e => { if (e.target.id === 'np') npOpen(false); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') npOpen(false); });
$('dockOpen').onclick = () => npOpen(true);
/* окно видео: в левой панели или плавающее (тащи за шапку, размер — за уголок) */
const dockEl = $('dock');
function placeDock() {
  const hide = !S.set.showWidget;
  document.body.classList.toggle('no-widget', hide);
  const on = dockEl.classList.contains('sc') && !hide;
  const fl = !!S.set.dockFloat;
  document.body.classList.toggle('has-dock', on && !fl);
  dockEl.classList.toggle('float', fl);
  $('dockFloat').innerHTML = `<img src="img/ic/g-${fl ? 'dock' : 'float'}.svg" alt="">`;
  $('dockFloat').title = fl ? 'Вернуть в левую панель' : 'Открепить — тащи за шапку куда угодно';
  if (!on) return;
  const sc = dockEl.classList.contains('sc');
  if (!fl) {
    const r = $('dockSlot').getBoundingClientRect();
    const w = r.width; const vh = 200;
    document.documentElement.style.setProperty('--dock-h', (26 + (sc ? 120 : vh)) + 'px');
    dockEl.style.cssText = `left:${r.left}px;top:${r.top}px;width:${w}px`;
    dockEl.style.setProperty('--vid-h', vh + 'px');
  } else {
    const p = S.set.dockPos || {};
    const w = Math.max(216, Math.min(p.w || 360, innerWidth - 40));
    const vh = Math.max(200, Math.round(w * 9 / 16)), h = 26 + (sc ? 120 : vh);
    const x = Math.max(6, Math.min(p.x ?? innerWidth - w - 24, innerWidth - w - 6));
    const y = Math.max(44, Math.min(p.y ?? innerHeight - h - 110, innerHeight - h - 96));
    dockEl.style.cssText = `left:${x}px;top:${y}px;width:${w}px`;
    dockEl.style.setProperty('--vid-h', vh + 'px');
  }
}
new MutationObserver(placeDock).observe(dockEl, { attributes: true, attributeFilter: ['class'] });
addEventListener('resize', placeDock);
{ const ro = new ResizeObserver(() => requestAnimationFrame(placeDock)); ro.observe(document.querySelector('.side')); ro.observe($('acc')); ro.observe($('dockSlot')); }
$('dockFloat').onclick = e => { e.stopPropagation(); S.set.dockFloat = !S.set.dockFloat; saveSet(); requestAnimationFrame(placeDock); };
// перетаскивание за шапку
$('dockH').addEventListener('pointerdown', e => {
  if (e.target.closest('button') || document.body.classList.contains('np-open')) return;
  const r = dockEl.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
  if (!S.set.dockFloat) { S.set.dockFloat = true; S.set.dockPos = { x: r.left, y: r.top, w: Math.max(r.width, 300) }; }
  dockEl.classList.add('dragging'); $('dockH').setPointerCapture(e.pointerId);
  const mv = ev => { S.set.dockPos = { ...S.set.dockPos, x: ev.clientX - dx, y: ev.clientY - dy }; placeDock(); };
  const up = () => { dockEl.classList.remove('dragging'); $('dockH').removeEventListener('pointermove', mv); saveSet();
    // бросил над левой панелью — вернуть на место
    const p = S.set.dockPos; if (p.x < 60 && p.y > innerHeight * .35) { S.set.dockFloat = false; saveSet(); placeDock(); } };
  $('dockH').addEventListener('pointermove', mv); $('dockH').addEventListener('pointerup', up, { once: true });
});
// изменение размера за уголок
$('dockRs').addEventListener('pointerdown', e => {
  e.preventDefault(); const sx = e.clientX, w0 = dockEl.getBoundingClientRect().width;
  document.body.classList.add('dock-resizing'); $('dockRs').setPointerCapture(e.pointerId);
  const mv = ev => { S.set.dockPos = { ...S.set.dockPos, w: Math.max(216, Math.min(900, w0 + ev.clientX - sx)) }; placeDock(); };
  $('dockRs').addEventListener('pointermove', mv);
  $('dockRs').addEventListener('pointerup', () => { document.body.classList.remove('dock-resizing'); $('dockRs').removeEventListener('pointermove', mv); saveSet(); }, { once: true });
});
placeDock();
// таймер сна
const sleep = { t: null, endOfTrack: false };
$('bSleep').addEventListener('click', e => menu(e.clientX - 180, e.clientY - 220, [
  ...[15, 30, 60].map(m => ({ label: `☾ Через ${m} минут`, fn: () => { clearTimeout(sleep.t); sleep.endOfTrack = false; sleep.t = setTimeout(() => { WD.want = false; S.engine && E[S.engine].pause(); toast('☾ Спокойной ночи'); $('bSleep').classList.remove('act'); }, m * 60e3); $('bSleep').classList.add('act'); toast(`☾ Выключу через ${m} мин`); } })),
  { label: '☾ После этого трека', fn: () => { clearTimeout(sleep.t); sleep.endOfTrack = true; $('bSleep').classList.add('act'); toast('☾ Выключу после этого трека'); } },
  { label: '✕ Выключить таймер', fn: () => { clearTimeout(sleep.t); sleep.endOfTrack = false; $('bSleep').classList.remove('act'); } },
]));
// кнопки клавиатуры и мультимедийные клавиши
document.addEventListener('keydown', e => {
  if (e.target.matches('input, textarea')) return;
  if (e.code === 'Space') { e.preventDefault(); toggle(); }
  if (e.ctrlKey && e.key === 'ArrowRight') next(); if (e.ctrlKey && e.key === 'ArrowLeft') prev();
  if (!e.ctrlKey && (e.key === 'ArrowRight' || e.key === 'ArrowLeft') && S.engine && S.dur) { e.preventDefault(); E[S.engine].seek(Math.max(0, Math.min(S.dur - 1, S.pos + (e.key === 'ArrowRight' ? 5 : -5)))); }
  if (e.ctrlKey && e.key.toLowerCase() === 'f') { e.preventDefault(); go('search'); $('srchQ').focus(); }
  if (e.key.toLowerCase() === 'l' && S.cur) toggleLike(S.cur);
  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); S.set.vol = Math.max(0, Math.min(1, S.set.vol + (e.key === 'ArrowUp' ? .05 : -.05))); $('vol').value = S.set.vol; saveSet(); for (const k in E) E[k].vol(S.set.vol); }
});
if ('mediaSession' in navigator) {
  const ms = navigator.mediaSession;
  ms.setActionHandler('play', toggle); ms.setActionHandler('pause', toggle);
  ms.setActionHandler('nexttrack', () => next()); ms.setActionHandler('previoustrack', prev);
  try { ms.setActionHandler('seekto', d => S.engine && E[S.engine].seek(d.seekTime)); } catch {}
}
// «пульс» фона под бит для своих mp3
(() => {
  let ctx, an, data, last = 0, avg = 0, tail = null, rvb = null, wet = null, rvbOn = false;
  // Slowed + reverb / Speed up: скорость с изменением тона (как в тиктоке) + эхо зала, собранное прямо здесь (без файлов)
  const SPD = { slow: .82, norm: 1, fast: 1.22 };
  function irBuf(c) { const len = Math.floor(c.sampleRate * 2.6), b = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) { const d = b.getChannelData(ch); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2); } return b; }
  function spdApply() {
    const m = S.speed || 'norm', r = SPD[m] || 1;
    try { audio.preservesPitch = false; audio.defaultPlaybackRate = r; audio.playbackRate = r; } catch {}
    if (!ctx || !tail) return;
    const want = m === 'slow';
    if (want && !rvb) { rvb = ctx.createConvolver(); rvb.buffer = irBuf(ctx); wet = ctx.createGain(); rvb.connect(wet); wet.connect(an); }
    if (want && !rvbOn) { tail.connect(rvb); rvbOn = true; }
    if (!want && rvbOn) { try { tail.disconnect(rvb); } catch {} rvbOn = false; }
    if (wet) wet.gain.value = want ? .42 : 0;
  }
  window.setSpeed = m => {
    if (!SPD[m]) return;
    if (S.engine === 'yt') { S.speed = m; PW.ytCmd && PW.ytCmd('rate', SPD[m]); document.body.dataset.speed = m; if (window.ftSpdSync) ftSpdSync(); toast(m === 'slow' ? 'Slowed' : m === 'fast' ? 'Speed up' : 'Обычная скорость'); return; }
    const direct = S.engine === 'file' || (E.sc.on && E.sc.on() && E.sc.mode === 'direct');
    if (m !== 'norm' && S.cur && !direct) { toast('Для этого трека скорость менять нельзя — он играет через запасной плеер SoundCloud', true); return; }
    S.speed = m; spdApply(); document.body.dataset.speed = m;
    if (window.ftSpdSync) ftSpdSync();
    toast(m === 'slow' ? 'Slowed + reverb' : m === 'fast' ? 'Speed up' : 'Обычная скорость');
  };
  audio.addEventListener('loadstart', () => { if (S.speed && S.speed !== 'norm') spdApply(); });
  audio.addEventListener('ratechange', () => { const r = SPD[S.speed || 'norm'] || 1; if (Math.abs(audio.playbackRate - r) > .001) { try { audio.playbackRate = r; } catch {} } });
  window.VIZ = () => an && data && S.playing && (S.engine === 'file' || (E.sc.on && E.sc.on() && E.sc.mode === 'direct')) ? data : (S.playing && S.engine === 'yt' && YVIZ.a && performance.now() - YVIZ.at < 300 ? YVIZ.a : null);
  let vizRaf = 0, vizKick = null;
  audio.addEventListener('play', () => {
    if (ctx) { if (vizKick) vizKick(); return ctx.resume(); }
    try { ctx = new AudioContext(); const src = ctx.createMediaElementSource(audio); an = ctx.createAnalyser(); an.fftSize = 2048; an.smoothingTimeConstant = .8; eqNodes = EQ_BANDS.map((f, i) => { const b = ctx.createBiquadFilter(); b.type = i === 0 ? 'lowshelf' : i === EQ_BANDS.length - 1 ? 'highshelf' : 'peaking'; b.frequency.value = f; b.Q.value = 1; return b; }); applyEq(); tail = [src, ...eqNodes].reduce((a, b) => (a.connect(b), b)); tail.connect(an); an.connect(ctx.destination); spdApply(); data = new Uint8Array(an.frequencyBinCount); } catch { return; }
    // пульс под бит: крутится только пока играет; без принудительного пересчёта всей страницы на каждый бит
    const loop = () => {
      vizRaf = 0;
      if (!S.playing || !(S.engine === 'file' || (E.sc.on && E.sc.on() && E.sc.mode === 'direct'))) return;
      vizRaf = requestAnimationFrame(loop);
      if (document.hidden) return;
      an.getByteFrequencyData(data); let e = 0; for (let i = 0; i < 8; i++) e += data[i]; e /= 8;
      if (typeof BG !== 'undefined' && S.set.bgBeat !== false) BG.pulse(Math.max(0, (e - avg) / 120) * .45);   // фон «дышит» под бит — совсем слегка
      avg = avg * .92 + e * .08;
      if (e > avg * 1.25 && e > 150 && performance.now() - last > 280) { last = performance.now(); const b = document.body; b.classList.remove('beat'); requestAnimationFrame(() => b.classList.add('beat')); }
    };
    vizKick = () => { if (!vizRaf) vizRaf = requestAnimationFrame(loop); };
    audio.addEventListener('playing', vizKick); document.addEventListener('visibilitychange', vizKick); vizKick();
  });
})();

/* ======================= ЖИВОСТЬ: блик за курсором, наклон карточек, появление ======================= */
(() => {
  const SEL = '.card,.acard,.ss,.th,.btn,.hero,.tracks,.snav,.st,.top-art div';
  let tgt = null, pend = null;
  document.addEventListener('pointermove', e => { pend = e; if (!tgt) tgt = requestAnimationFrame(() => {
    tgt = null; const ev = pend; const el = ev.target.closest && ev.target.closest(SEL); if (!el || document.documentElement.classList.contains('lite')) return;
    const r = el.getBoundingClientRect(); const x = ev.clientX - r.left, y = ev.clientY - r.top;
    el.style.setProperty('--mx', x + 'px'); el.style.setProperty('--my', y + 'px');
    if (el.classList.contains('card')) { el.style.setProperty('--ry', ((x / r.width - .5) * 8).toFixed(2) + 'deg'); el.style.setProperty('--rx', (-(y / r.height - .5) * 8).toFixed(2) + 'deg'); }
  }); }, { passive: true });
  document.addEventListener('pointerout', e => { const el = e.target.closest && e.target.closest(SEL); if (el && !el.contains(e.relatedTarget)) { el.style.setProperty('--mx', '-500px'); el.style.setProperty('--my', '-500px'); } }, { passive: true });
  // плавное появление карточек и строк (только первые, чтобы не грузить)
  const mo = new MutationObserver(ms => { for (const m of ms) for (const n of m.addedNodes) { if (n.nodeType !== 1) continue;
    const list = n.matches('.card,.tr,.acard,.ss,.th') ? [n] : n.querySelectorAll ? n.querySelectorAll('.card,.tr,.acard,.ss,.th') : [];
    let i = 0; for (const el of list) { if (i > 24) break; el.style.setProperty('--i', i++); el.classList.add('anim-in'); } } });
  mo.observe($('main'), { childList: true, subtree: true });
  // сердечко «прыгает»
  document.addEventListener('click', e => { const b = e.target.closest('[data-like],#bLike'); if (b) { b.classList.remove('pop'); void b.offsetWidth; b.classList.add('pop'); } });
})();
// обложки: плавное появление, битая картинка → стандартная обложка
document.addEventListener('load', e => { if (e.target.tagName === 'IMG') e.target.classList.add('ld'); }, true);
document.addEventListener('error', e => { const t = e.target; if (t.tagName === 'IMG' && !t.dataset.fb && /^https?:/.test(t.getAttribute('src') || '')) { t.dataset.fb = 1; t.src = 'img/cover.svg'; } }, true);
function lite() {
  if (S.set.lite === undefined && typeof BG !== 'undefined' && BG.soft) S.set.lite = true;
  document.documentElement.classList.toggle('lite', !!S.set.lite);
}
lite();

/* первое знакомство: подключить SoundCloud */
function onboard() {
  modal(`<h3><img class="mh" src="img/ic/b-cloud.svg" alt="">Добро пожаловать в FLEAM</h3>
    <p>Подключи свой SoundCloud: войди в окне SoundCloud, потом нажми «Синхронизировать» — лайки и плейлисты появятся в Медиатеке, а на главной соберутся твои миксы.</p>
    <div class="row"><button class="btn ghost" id="obLater">Позже</button><button class="btn" id="obOk">Подключить SoundCloud</button></div>`);
  const done = () => { S.set.onboarded = true; saveSet(); closeModal(); };
  $('obLater').onclick = done; $('obOk').onclick = () => { done(); go('accts'); PW.site('sc'); };
}

/* ======================= СТАРТ ======================= */
const splash = (k, t) => { const b = $('spBar'); if (b) b.style.width = Math.round(k * 100) + '%'; if (t && $('spT')) $('spT').textContent = t; };
function splashDone() { const sp = $('splash'); if (!sp || sp.classList.contains('out')) return;
  // заставка доигрывает анимацию до конца (≈3 с), даже если программа загрузилась быстрее
  const left = 2700 - performance.now(); if (left > 0 && !S.set.lite) { splash(.92); clearTimeout(splashDone.t); splashDone.t = setTimeout(splashDone, left); return; }
  splash(1); setTimeout(() => { sp.classList.add('out'); setTimeout(() => sp.remove(), 900); }, 250); }
setTimeout(splashDone, 6000);   // на всякий случай — не держать заставку вечно
(async () => {
  splash(.2, 'настройки');
  S.cfg = await PW.config().catch(() => ({})) || {};
  splash(.5, 'библиотека');
  initThemeButton(); renderAcc(); renderSide(); go('home'); applyZoom(); I18N.set(S.set.lang);
  splash(.85, 'почти готово');
  if (!S.set.onboarded && PW.site) setTimeout(onboard, 1400);
  (document.fonts ? Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, 1200))]) : Promise.resolve()).then(() => setTimeout(splashDone, 450));
  if (S.queue.length && S.qi >= 0 && S.queue[S.qi] && E[S.queue[S.qi].src]) {   // вернуть последний трек (без автозапуска)
    const t = S.cur = S.queue[S.qi]; S.engine = t.src;
    $('bCover').src = t.cover || 'img/cover.svg'; $('bTitle').textContent = t.title; $('bArtist').textContent = t.artist || '';
    $('bSrc').hidden = !/^(sc|sp)$/.test(t.src); $('bSrc').textContent = t.src === 'sp' ? 'Spotify ↗' : 'SoundCloud ↗'; $('bSrc').className = 'b-src ' + t.src; $('bSrc').onclick = e => { e.stopPropagation(); PW.open(t.id); };
    $('bLike').textContent = isLiked(t) ? '♥' : '♡'; $('bLike').classList.toggle('on', isLiked(t));
    $('dock').className = 'dock' + (t.src === 'sc' ? ' sc' : '');
    if (E[t.src] && t.src !== 'file') E[t.src].load(t, false);
    renderQueue();
  }
  if (S.gh && await PW.ghHas()) { ghSync(true); const j = ls.get('pw_jam', null); if (j && j.role === 'guest') jamJoin(j.id); else if (j && j.role === 'host') { Object.assign(JAM, { on: true, role: 'host', id: j.id, since: Date.now(), seen: new Set(), guests: new Map(), members: new Map(), mix: new Map(), chat: [], name: j.name || 'Комната', perms: j.perms || JAM.perms, kicked: new Set(), invited: new Map() }); jamSyReset(); jamPush(true); jamHostLoops(); } }
  else if (S.gh) { S.gh = null; ls.set('pw_gh', null); renderAcc(); }
})();
setTimeout(() => { try { renderNow(); } catch {} }, 600);

/* =====================================================================
   2.1: радио, свои файлы, трей и мини-плеер, тексты песен, радио по треку,
   плавные переходы, подсветка под обложку, итоги года
   ===================================================================== */

/* ---- свои аудиофайлы: плейлист «Мои файлы» ---- */
async function addLocalFiles(mode) {
  if (!PW.filesAdd) return toast('Работает в программе на компьютере', true);
  if (!mode) return menu(innerWidth / 2 - 120, 120, [{ label: '🎵 Выбрать файлы', fn: () => addLocalFiles('files') }, { label: '📁 Добавить всю папку', fn: () => addLocalFiles('folder') }]);
  const r = await PW.filesAdd(mode); const items = (r && r.items) || []; if (!items.length) return;
  const tr = items.map(x => ({ src: 'file', id: '/local?id=' + x.id, title: x.title, artist: x.artist || '' }));
  const old = (S.lib.playlists.find(p => p.origin === 'local') || {}).tracks || [];
  const pl = upsertPl('local', 'Мои файлы', uniqT([...old, ...tr]), 'file');
  saveLib(); renderSide(); toast(`🎵 Добавлено: ${trk(tr.length)}`, true); go('playlist', pl.id);
}

/* ---- интернет-радио ---- */
const RADIO_TAGS = [['lofi', 'Lo-fi'], ['hip hop', 'Хип-хоп'], ['phonk', 'Фонк'], ['electronic', 'Электроника'], ['house', 'House'], ['drum and bass', 'DnB'], ['chillout', 'Чилл'], ['rock', 'Рок'], ['pop', 'Поп'], ['jazz', 'Джаз'], ['classical', 'Классика'], ['ambient', 'Эмбиент'], ['80s', '80-е'], ['anime', 'Аниме'], ['news', 'Новости']];
const RADIO_CC = [['', 'Весь мир'], ['NO', 'Норвегия'], ['RU', 'Россия'], ['UA', 'Украина'], ['US', 'США'], ['GB', 'Британия'], ['DE', 'Германия']];
const RAD = { tag: 'lofi', cc: '', q: '', items: [], busy: false, err: '' };
const stT = x => ({ src: 'radio', id: x.url, title: x.name || 'Радио', artist: [x.tags, x.country].filter(Boolean).join(' · ') || 'прямой эфир', cover: x.logo || '' });
async function radioLoad() {
  if (!PW.radioSearch) { RAD.err = 'app'; return renderRadio(); }
  RAD.busy = true; RAD.err = ''; renderRadio();
  const key = RAD.tag + '|' + RAD.cc + '|' + RAD.q;
  const r = await PW.radioSearch({ tag: RAD.q ? '' : RAD.tag, name: RAD.q, country: RAD.cc, limit: 60 }).catch(() => null);
  if (key !== RAD.tag + '|' + RAD.cc + '|' + RAD.q) return;
  RAD.busy = false; RAD.items = (r && r.items) || []; RAD.err = r && r.error ? r.error : '';
  if (S.page === 'radio') renderRadio();
}
function renderRadio() {
  const el = P('radio'); if (!el) return;
  const fav = S.lib.likes.filter(t => t.src === 'radio');
  el.innerHTML = `<div class="rd-hero"><div><div class="k">Радио</div><h1 class="pl-title">Прямой эфир</h1><p class="sub">Тысячи станций со всего мира. ♡ у станции — добавить в любимое.</p></div>
    <label class="rd-q"><img src="img/ic/g-search.svg" alt=""><input id="rdQ" placeholder="Найти станцию по названию" value="${esc(RAD.q)}"></label></div>
    ${fav.length ? `<h2>Твои станции</h2><div class="rd-grid">${fav.map((t, i) => rdCard(t, 'f' + i)).join('')}</div>` : ''}
    <div class="h-chips rd-tags">${RADIO_TAGS.map(([k, n]) => `<button data-tag="${esc(k)}" class="${!RAD.q && RAD.tag === k ? 'on' : ''}">${n}</button>`).join('')}</div>
    <div class="h-chips rd-cc">${RADIO_CC.map(([k, n]) => `<button data-cc="${k}" class="${RAD.cc === k ? 'on' : ''}">${n}</button>`).join('')}</div>
    <div class="rd-grid" id="rdList">${RAD.busy ? '<div class="sub">Ищу станции…</div>' : RAD.err ? `<div class="empty">Каталог радио не отвечает. <a id="rdRetry" style="text-decoration:underline;cursor:pointer">Ещё раз</a></div>` : RAD.items.length ? RAD.items.map((x, i) => rdCard(stT(x), i, x)).join('') : '<div class="sub">Станций не нашлось</div>'}</div>`;
  const play = t => { S.ctxName = 'Радио'; playList([t], 0); };
  el.onclick = e => {
    const tg = e.target.closest('[data-tag]'); if (tg) { RAD.tag = tg.dataset.tag; RAD.q = ''; return radioLoad(); }
    const cc = e.target.closest('[data-cc]'); if (cc) { RAD.cc = cc.dataset.cc; return radioLoad(); }
    const c = e.target.closest('[data-st]'); if (!c) return;
    const i = c.dataset.st, t = i[0] === 'f' ? fav[+i.slice(1)] : stT(RAD.items[+i]);
    if (e.target.closest('[data-like]')) { toggleLike(t); return renderRadio(); }
    play(t);
  };
  if ($('rdRetry')) $('rdRetry').onclick = radioLoad;
  let tm; $('rdQ').oninput = e => { clearTimeout(tm); tm = setTimeout(() => { RAD.q = e.target.value.trim(); radioLoad(); }, 500); };
  if (!RAD.items.length && !RAD.busy && !RAD.err && !RAD.loaded) { RAD.loaded = true; radioLoad(); }
}
const rdCard = (t, i, x) => `<div class="rd-card ${S.cur && S.cur.src === 'radio' && S.cur.id === t.id ? 'now' : ''}" data-st="${i}"><div class="rd-logo">${t.cover ? `<img src="${esc(t.cover)}" alt="" loading="lazy" data-rdlogo>` : ''}<img class="rd-fb" src="img/ic/g-radio.svg" alt=""></div>
  <div class="rd-m"><b class="nt">${esc(t.title)}</b><small class="nt">${esc(t.artist)}${x && x.bitrate ? ' · ' + x.bitrate + ' кбит/с' : ''}</small></div><button class="ic${isLiked(t) ? ' on' : ''}" data-like title="В любимое"></button></div>`;

/* ---- радио по треку: бесконечно похожие треки ---- */
async function startTrackRadio(t) {
  toast('📻 Радио по треку «' + t.title + '»…', true);
  const rel = deRep(notDisliked(await relatedOf(t, 30)), seenOf([t]));
  if (!rel.length) return toast('Не нашёл похожих — попробуй другой трек', true);
  S.ctxName = 'Радио: ' + t.title; playList([t, ...shuffled(rel).slice(0, 20)], 0, false, true);
  S.radioMode = { seen: seenOf([t, ...rel, ...S.lib.history.slice(0, 100)]) };
}
/* ---- бесконечные миксы: когда очередь подходит к концу (или листаешь вниз) — догружаем похожее на то, что ты сейчас слушаешь ---- */
function mixCtxFor(list) {
  const url = S.mixPending || (S.page === 'scpl' && S.scpl && /^(mix|mood):/.test(S.scpl.meta.url) ? S.scpl.meta.url : null);
  S.mixPending = null; if (!url) return null;
  return { mix: url, seen: seenOf([...list, ...S.lib.history.slice(0, 300)]), good: [] };
}
function mixStore(url) {
  const k = url.replace(/^mix:/, ''), D = MIX.data;
  if (url.startsWith('mood:')) { const key = 'mood-' + url.slice(5) + '-' + dayKey(); return D[key] && D[key].tracks; }
  if (k === 'daily' || k === 'weekly') return D[k] && D[k].tracks;
  if (k === 'near') return D.genres && D.genres.near && D.genres.near.tracks;
  if (k.startsWith('y:m:')) { const x = D.yt && (D.yt.mixes || [])[+k.slice(4)]; return x && x.tracks; }
  if (k.startsWith('t:')) { const x = D.taste && (D.taste.list || [])[+k.slice(2)]; return x && x.tracks; }
  if (k.startsWith('g:')) { const g = D.genres && (D.genres.list || []).find(x => x.g === k.slice(2)); return g && g.tracks; }
  return null;
}
async function mixFetch(url, seeds, seen) {
  const out = [];
  const hits = new Map();
  for (const sd of seeds.filter(isScT).slice(0, 3)) for (const t of (await relatedOf(sd, 25))) { hits.set(keyOf(t), (hits.get(keyOf(t)) || 0) + 1); out.push(t); }
  if (out.length < 8 && PW.scSearch) {                      // похожих мало — добавим свежего из жанра/настроения
    const mood = url.startsWith('mood:') && MOODS.find(x => x.k === url.slice(5));
    const g = url.startsWith('mix:g:') ? url.slice(6) : mood ? shuffled(mood.tags)[0] : (GENRE.profile()[0] || [])[0];
    if (g) out.push(...(await genreTracks(g, mood ? mood.q + ' ' + g : g, 40)).slice(0, 20));
  }
  return deRep(rankRec(notDisliked(uniqT(out)).filter(x => !seen.has(keyOf(x))), hits), seen).slice(0, 15);
}
function mixAppend(url, add) {
  if (!add.length) return;
  const st = mixStore(url); if (st) { st.push(...add.map(slim)); if (st.length > 400) st.splice(0, st.length - 400); try { localStorage.setItem('pw_mixes', JSON.stringify(MIX.data)); } catch {} }
  if (S.page === 'scpl' && S.scpl && S.scpl.meta.url === url && S.scpl.data && S.scpl.data.tracks) {
    S.scpl.data.tracks.push(...add.map(t => ({ src: t.src, url: t.id, title: t.title, artist: t.artist, cover: t.cover, dur: t.dur })));
    const scr = []; for (let n = P('scpl'); n; n = n.parentElement) if (n.scrollTop) scr.push([n, n.scrollTop]);
    renderScPl(); scr.forEach(([n, y]) => n.scrollTop = y);
  }
}
const MIXG = { busy: false, seen: new Map() };
async function mixMore(url) {
  if (MIXG.busy) return;
  const R = S.radioMode;
  if (R && R.mix === url) return radioExtend(true);   // играет этот микс — растим очередь и страницу вместе
  const d = S.scpl && S.scpl.data && S.scpl.data.tracks; if (!d || d.length >= 400) return;
  MIXG.busy = true;
  try {
    let seen = MIXG.seen.get(url); if (!seen) MIXG.seen.set(url, seen = seenOf([...d.map(t => ({ src: t.src || 'sc', id: t.url, title: t.title, artist: t.artist })), ...S.lib.history.slice(0, 300)]));
    const tail = d.slice(-10).map(t => ({ src: t.src || 'sc', id: t.url, title: t.title, artist: t.artist }));
    mixAppend(url, await mixFetch(url, shuffled(tail), seen));
  } finally { MIXG.busy = false; }
}
async function radioExtend(force) {
  const R = S.radioMode; if (!R || !S.cur) return;
  if (R.mix && S.prevT && S.prevPos > 40 && !R.good.includes(S.prevT)) R.good.unshift(S.prevT);   // заслушанный (не пропущенный) трек — повод подбирать похожие
  if (R.p) return R.p;                                 // уже догружаем — ждём то же самое
  if (!force && S.qi < S.queue.length - (R.mix ? 8 : 3)) return;
  R.p = (async () => {
    try {
      let add;
      if (R.mix) { const liked = S.queue.filter(t => isLiked(t)).slice(-5); add = await mixFetch(R.mix, [S.cur, ...shuffled([...R.good.slice(0, 6), ...liked]).slice(0, 2)], R.seen); }
      else add = deRep(rankRec(notDisliked(await relatedOf(S.cur, 30)).filter(x => !R.seen.has(keyOf(x)))), R.seen).slice(0, 12);
      if (add.length && S.radioMode === R) { S.queue.push(...add); if (S.qi > 200) { S.queue.splice(0, 100); S.qi -= 100; } saveQueue(); renderQueue(); if (R.mix && R.mix !== 'auto') mixAppend(R.mix, add); }
    } finally { R.p = null; }
  })();
  return R.p;
}
// очередь закончилась: микс/радио — догружаем и играем дальше; обычный плейлист — дальше идут рекомендации под то, что ты слушаешь
async function contMore() {
  const R = S.radioMode; WD.mark();
  await radioExtend(true);
  if (S.radioMode !== R) return;
  if (S.qi + 1 < S.queue.length) return loadAt(S.qi + 1, true);
  if (R && R.mix !== 'auto' && S.set.autoRadio !== false) return autoContinue(true);
  WD.want = false; setPlaying(false);
}
function autoContinue(quiet) {
  S.radioMode = { mix: 'auto', seen: seenOf([...S.queue, ...S.lib.history.slice(0, 300)]), good: S.lib.history.slice(0, 6) };
  if (!quiet) toast('✦ Дальше — новое под твой вкус');
  return contMore();
}

/* ---- тексты песен ---- */
var LYR = { key: '', lines: null, plain: '', state: '', idx: -1 };
function lyrClean(t) {
  let title = String(t.title || ''), artist = String(t.artist || '');
  title = title.replace(/\s*[([](?:[^)\]]*(?:prod|official|lyric|video|visualizer|audio|free|out now|premiere|clip|mv)[^)\]]*)[)\]]/gi, '').replace(/\s*\|.*$/, '').trim();
  const m = /^(.{1,60}?)\s+[-–—]\s+(.+)$/.exec(title); if (m) { artist = m[1]; title = m[2]; }
  return { artist: artist.replace(/\s*(official|music|records|topic)$/i, '').trim(), title: title.replace(/\s*(slowed|sped up|speed up|reverb)[^]*$/i, '').trim() || title };
}
function parseLrc(txt) {
  const out = []; for (const l of String(txt || '').split(/\r?\n/)) { const tags = [...l.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)]; const text = l.replace(/\[[^\]]*\]/g, '').trim(); for (const g of tags) out.push({ t: +g[1] * 60 + +g[2], text }); }
  return out.sort((a, b) => a.t - b.t);
}
// сдвиг текста для трека (если версия текста чуть спешит или опаздывает) — запоминается
const lyrOffs = ls.get('pw_lyroff', {});
const lyrOff = () => +lyrOffs[LYR.key] || 0;
window.lyrPos = () => S.pos + .25 + lyrOff();
function lyrShift(d) { if (!LYR.key) return; const v = Math.round((lyrOff() + d) * 10) / 10; if (Math.abs(v) < .05) delete lyrOffs[LYR.key]; else lyrOffs[LYR.key] = Math.max(-30, Math.min(30, v));
  const ks = Object.keys(lyrOffs); if (ks.length > 800) delete lyrOffs[ks[0]]; ls.set('pw_lyroff', lyrOffs); LYR.idx = -2; lyrHead(); }
async function lyricsLoad(t, durNow) {
  const key = t ? keyOf(t) : ''; LYR.key = key; LYR.lines = null; LYR.plain = ''; LYR.idx = -1; LYR.state = 'none'; LYR.q = ''; LYR.waitT = null; LYR.ldur = 0; LYR.tdur = 0;
  if (!t || t.src === 'radio' || !PW.lyrics || S.set.lyrics === false) return lyrRender();
  // длительность нужна, чтобы взять ту же версию текста; не знаем её — ждём, пока трек начнёт играть (не берём длину прошлого трека)
  const dur = t.dur || durNow || 0;
  if (!dur) { LYR.state = 'wait'; LYR.waitT = t; LYR.waitAt = performance.now(); return lyrRender(); }
  LYR.state = 'load'; lyrRender();
  const c = lyrClean(t); const r = await PW.lyrics(c.artist, c.title, dur).catch(() => null);
  if (LYR.key !== key) return;
  LYR.q = (c.artist + ' ' + c.title).trim(); LYR.approx = false; LYR.ldur = (r && r.ldur) || 0; LYR.tdur = dur;
  if (r && r.synced) { LYR.lines = parseLrc(r.synced); LYR.state = LYR.lines.length ? 'ok' : 'none'; }
  // текст без таймингов показываем просто текстом — без «примерной» подсветки, которая не совпадает с песней
  else if (r && r.plain) { LYR.plain = r.plain; LYR.state = 'plain'; }
  else LYR.state = r && r.error ? 'err' : 'none';
  lyrRender();
}
function lyrHead() {
  const box = $('nsLyr'); if (!box) return; const h = box.querySelector('h4 small'), o = box.querySelector('.lyr-off');
  const far = LYR.ldur && LYR.tdur && Math.abs(LYR.ldur - LYR.tdur) > 3;
  if (h) h.textContent = LYR.state === 'ok' ? (far ? 'версия может отличаться — подстрой ± ' : 'нажми на строку — перемотка') : LYR.state === 'plain' ? 'без таймингов' : '';
  if (o) { o.hidden = LYR.state !== 'ok'; const v = lyrOff(); o.querySelector('b').textContent = (v > 0 ? '+' : '') + v.toFixed(1) + ' с'; }
}
function lyrRender() {
  const box = $('nsLyr'); if (!box) return;
  // текста нет — маленькая плашка со ссылкой на Genius (откроется в браузере)
  box.classList.toggle('hide', LYR.state === 'err' || LYR.state === 'none' || LYR.state === 'load' || LYR.state === 'wait' || !LYR.state);   // текста нет — блок просто не показываем
  box.classList.toggle('empty', LYR.state === 'none');
  lyrHead();
  const body = box.querySelector('.lyr');
  if (LYR.state === 'none') body.innerHTML = '';
  if (LYR.state === 'load') body.innerHTML = '<div class="sub">Ищу текст…</div>';
  else if (LYR.state === 'ok') body.innerHTML = LYR.lines.map((l, i) => `<p data-li="${i}" data-t="${l.t}">${esc(l.text) || '♪'}</p>`).join('');
  else if (LYR.state === 'plain') body.innerHTML = LYR.plain.split(/\r?\n/).map(l => `<p class="pl">${esc(l) || '&nbsp;'}</p>`).join('');
  LYR.idx = -1;
}
function lyrTick() {
  // ждали длительность — трек заиграл, теперь знаем точно
  if (LYR.state === 'wait' && LYR.waitT) { if (S.cur !== LYR.waitT) return; if (WD.t === S.cur && WD.started && S.dur > 0) return lyricsLoad(S.cur, S.dur); if (performance.now() - LYR.waitAt > 20000) return lyricsLoad(S.cur, -1); return; }
  if (LYR.state !== 'ok' || !LYR.lines || document.hidden) return;
  const box = $('nsLyr'); if (!box || box.classList.contains('hide') || document.body.classList.contains('no-now')) return;
  const p = lyrPos(); let i = -1; for (let k = 0; k < LYR.lines.length && LYR.lines[k].t <= p; k++) i = k;
  if (i === LYR.idx) return; LYR.idx = i;
  const body = box.querySelector('.lyr'); body.querySelectorAll('p.on').forEach(x => x.classList.remove('on'));
  const cur = body.querySelector(`[data-li="${i}"]`); if (!cur) return; cur.classList.add('on');
  // текущая строка — всегда целиком у верха окошка (с небольшим запасом сверху, чтобы была видна предыдущая)
  const off = cur.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop;
  const prevH = cur.previousElementSibling ? Math.min(cur.previousElementSibling.offsetHeight, 40) : 0;
  body.scrollTo({ top: Math.max(0, off - prevH - 8), behavior: Math.abs(body.scrollTop - (off - prevH - 8)) > body.clientHeight * 1.5 ? 'auto' : 'smooth' });
}
document.addEventListener('click', e => { const lo = e.target.closest('#nsLyr [data-lo]'); if (lo) { e.stopPropagation(); lyrShift(+lo.dataset.lo); return; } if (e.target.closest('#nsLyr [data-genius]')) { PW.open('https://genius.com/search?q=' + encodeURIComponent(LYR.q || '')); return; } const p = e.target.closest('#nsLyr [data-t]'); if (p && S.engine && E[S.engine].seek) E[S.engine].seek(+p.dataset.t); });

/* ---- подсветка под цвет обложки ---- */
async function applyTint(t) {
  const b = document.body;
  if (!t || S.set.tint === false || !t.cover || !PW.coverColor) { b.classList.remove('tinted'); S.tintNow = ''; return; }
  const c = await PW.coverColor(t.cover).catch(() => null); if (S.cur !== t && S.cur && keyOf(S.cur) !== keyOf(t)) return;
  if (!c) { b.classList.remove('tinted'); S.tintNow = ''; return; }
  b.style.setProperty('--cov', c); b.classList.add('tinted'); S.tintNow = c;
}

/* ---- плавные переходы (для своего плеера SoundCloud, файлов) ---- */
const FADE = { in: 0, out: 4, inDur: 1.4 };
setInterval(() => {
  if (S.set.fade === false || !S.playing || !S.engine) return;
  const own = S.engine === 'file' || (E.sc.on && E.sc.on() && E.sc.mode === 'direct');
  if (!own) return;
  const v = S.set.vol, now = performance.now() / 1000;
  let k = 1;
  if (FADE.in && now - FADE.in < FADE.inDur) k = Math.min(k, (now - FADE.in) / FADE.inDur);
  if (S.dur > 30 && S.dur - S.pos < FADE.out) k = Math.min(k, Math.max(0, (S.dur - S.pos) / FADE.out));
  const want = v * k * k;   // по кривой — на слух плавнее
  if (Math.abs(audio.volume - want) > .005) audio.volume = Math.max(0, Math.min(1, want));
}, 80);

/* ---- итоги года ---- */
function yearAdd(t, dt) {
  if (!t || dt <= 0 || dt > 2000) return;
  const y = String(new Date().getFullYear()), Y = (S.lib.years = S.lib.years || {}), d = Y[y] || (Y[y] = { ms: 0, tr: {}, ar: {}, days: {} });
  d.ms += dt; const k = keyOf(t); const e = d.tr[k] || (d.tr[k] = { t: slim(t), ms: 0 }); e.ms += dt;
  const a = String(t.artist || '').trim(); if (a && t.src !== 'radio') d.ar[a] = (d.ar[a] || 0) + dt;
  const day = new Date().toISOString().slice(0, 10); d.days[day] = (d.days[day] || 0) + dt;
  const now = new Date(); if (now.getHours() < 5) d.night = (d.night || 0) + dt;
  const mk = y + '-' + String(now.getMonth() + 1).padStart(2, '0'), M = (S.lib.months = S.lib.months || {}), m = M[mk] || (M[mk] = { ms: 0, tr: {}, ar: {}, days: {} });
  m.ms += dt; const me = m.tr[k] || (m.tr[k] = { t: slim(t), ms: 0 }); me.ms += dt; if (a && t.src !== 'radio') m.ar[a] = (m.ar[a] || 0) + dt; m.days[day] = (m.days[day] || 0) + dt;
  const ks = Object.keys(M).sort(); while (ks.length > 13) delete M[ks.shift()];   // храним год назад, не больше
}
const MONTHS = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];
const MONTHS_G = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
function wrapData(scope) {
  const now = new Date(), y = String(now.getFullYear()), mk = y + '-' + String(now.getMonth() + 1).padStart(2, '0');
  const d = scope === 'month' ? (S.lib.months || {})[mk] : (S.lib.years || {})[y];
  // если статистика за год только начала собираться — берём всё, что знаем
  const yr = !!(d && Object.keys(d.tr).length >= 5);   // одна и та же основа для всех цифр
  const tracks = yr ? Object.values(d.tr) : Object.values(S.lib.plays || {}).filter(p => p && p.t).map(p => ({ t: p.t, ms: p.ms || 0 }));
  const ar = {}; if (yr) Object.assign(ar, d.ar); else for (const e of tracks) { const a = String(e.t.artist || '').trim(); if (a && e.t.src !== 'radio') ar[a] = (ar[a] || 0) + e.ms; }
  const ms = yr ? d.ms : tracks.reduce((a, e) => a + e.ms, 0);
  const top = tracks.filter(e => e.t.src !== 'radio').sort((a, b) => b.ms - a.ms).slice(0, 5), arts = Object.entries(ar).sort((a, b) => b[1] - a[1]).slice(0, 5);
  const genres = GENRE.profile().slice(0, 3).map(x => gTitle(x[0]));
  const days = d ? Object.keys(d.days).length : 0, best = d ? Object.entries(d.days).sort((a, b) => b[1] - a[1])[0] : null;
  return { y, scope: scope === 'month' ? 'month' : 'year', label: scope === 'month' ? MONTHS[now.getMonth()] : y, min: Math.round(ms / 60000), top, arts, genres, nTracks: tracks.length, nArt: Object.keys(ar).length, days, best, early: !yr };
}
let WRAP_SCOPE = 'month';
function renderWrapped() {
  const el = P('wrapped'); if (!el) return; const W = wrapData(WRAP_SCOPE);
  const vibe = W.genres[0] ? `Твой ${W.scope === 'month' ? 'месяц' : 'год'} звучал как <b>${esc(W.genres[0])}</b>${W.genres[1] ? `, с примесью ${esc(W.genres.slice(1).join(' и '))}` : ''}.` : 'Слушай больше — и FLEAM расскажет, какой у тебя вкус.';
  el.innerHTML = `<div class="wr-sw"><button data-ws="month" class="${W.scope === 'month' ? 'on' : ''}">Итоги месяца</button><button data-ws="year" class="${W.scope === 'year' ? 'on' : ''}">Итоги года</button></div>
    ${W.early ? `<p class="sub wr-early">${W.scope === 'month' ? 'Месяц только начался' : 'Год только начался'} — пока показываю всё, что FLEAM знает о твоей музыке.</p>` : ''}<div class="wr">
    <div class="wr-card wr-a"><div class="k">FLEAM · итоги ${W.scope === 'month' ? W.label : W.y}</div><div class="wr-big">${W.min.toLocaleString('ru-RU')}</div><div class="wr-l">минут музыки</div><p>${vibe}</p></div>
    <div class="wr-card wr-b"><div class="k">Топ-треки</div>${W.top.length ? W.top.map((e, i) => `<div class="wr-row"><span>${i + 1}</span><img src="${esc(e.t.cover || 'img/cover.svg')}" alt=""><div><b class="nt">${esc(e.t.title)}</b><small class="nt">${esc(e.t.artist || '')} · ${Math.max(1, Math.round(e.ms / 60000))} мин</small></div></div>`).join('') : '<p class="sub">Пока пусто</p>'}</div>
    <div class="wr-card wr-c"><div class="k">Топ-артисты</div>${W.arts.length ? W.arts.map(([a, ms], i) => `<div class="wr-row"><span>${i + 1}</span><div><b class="nt">${esc(a)}</b><small>${Math.max(1, Math.round(ms / 60000))} мин</small></div></div>`).join('') : '<p class="sub">Пока пусто</p>'}</div>
    <div class="wr-card wr-d"><div class="k">Цифры</div><div class="wr-nums"><div><b>${W.nTracks}</b><small>разных треков</small></div><div><b>${W.nArt}</b><small>артистов</small></div><div><b>${W.days || '—'}</b><small>дней с музыкой</small></div><div><b>${W.genres.length ? esc(W.genres[0]) : '—'}</b><small>главный жанр</small></div></div></div>
  </div><div class="btns" style="justify-content:center;margin:18px 0 40px"><button class="btn" id="wrSave">⬇ Сохранить картинку для сторис</button></div>`;
  $('wrSave').onclick = () => wrapImage(W);
  el.querySelectorAll('[data-ws]').forEach(b => b.onclick = () => { WRAP_SCOPE = b.dataset.ws; renderWrapped(); });
}
function wrapImage(W) {
  const c = document.createElement('canvas'); c.width = 1080; c.height = 1920; const x = c.getContext('2d');
  const tint = S.tintNow || '150,150,170', g = x.createLinearGradient(0, 0, 1080, 1920);
  g.addColorStop(0, `rgb(${tint})`); g.addColorStop(.45, '#121214'); g.addColorStop(1, '#050505'); x.fillStyle = g; x.fillRect(0, 0, 1080, 1920);
  const F = (w, s) => `${w} ${s}px "Segoe UI", system-ui, sans-serif`, txt = (t, X, Y, f, c = '#fff') => { x.font = f; x.fillStyle = c; x.fillText(t, X, Y); };
  const cut = (t, w, f) => { x.font = f; t = String(t); while (t.length > 1 && x.measureText(t).width > w) t = t.slice(0, -2); return t.length < String(t).length ? t + '…' : t; };
  txt('FLEAM · ИТОГИ ' + (W.scope === 'month' ? W.label.toUpperCase() + ' ' + W.y : W.y), 90, 170, F(800, 40), 'rgba(255,255,255,.75)');
  txt(W.min.toLocaleString('ru-RU'), 90, 400, F(900, 210)); txt('минут музыки', 96, 470, F(700, 50), 'rgba(255,255,255,.8)');
  txt('ТОП-ТРЕКИ', 90, 640, F(800, 38), 'rgba(255,255,255,.6)');
  W.top.forEach((e, i) => { const f = F(800, 50); txt((i + 1) + '  ' + cut(e.t.title, 880, f), 90, 730 + i * 120, f); txt(cut(e.t.artist || '', 880, F(500, 34)), 150, 775 + i * 120, F(500, 34), 'rgba(255,255,255,.6)'); });
  const yA = 730 + Math.max(1, W.top.length) * 120 + 60; txt('ТОП-АРТИСТЫ', 90, yA, F(800, 38), 'rgba(255,255,255,.6)');
  W.arts.slice(0, 3).forEach(([a], i) => txt((i + 1) + '  ' + cut(a, 880, F(800, 48)), 90, yA + 80 + i * 72, F(800, 48)));
  if (W.genres[0]) txt('Главный жанр: ' + W.genres[0], 90, 1820, F(800, 46));
  c.toBlob(b => { const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = `FLEAM-итоги-${W.scope === 'month' ? W.label + '-' : ''}${W.y}.png`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); toast('⬇ Картинка сохранена в «Загрузки»', true); }, 'image/png');
}

// окно уходит в трей / возвращается — с анимацией
if (PW.onAnim) PW.onAnim(k => { const b = document.body; b.classList.remove('win-out', 'win-in'); void b.offsetWidth; b.classList.add(k === 'out' ? 'win-out' : 'win-in'); if (k === 'in') setTimeout(() => b.classList.remove('win-in'), 500); });
// спектр звука YouTube (из скрытого окна) — для визуализации
const YVIZ = { a: null, at: 0 };
if (PW.onViz) PW.onViz(a => { YVIZ.a = a; YVIZ.at = performance.now();
  const bs = (a[0] + a[1] + a[2] + a[3]) / 4; YVIZ.avg = (YVIZ.avg || bs) * .92 + bs * .08;
  if (typeof BG !== 'undefined' && S.set.bgBeat !== false && !document.hidden && S.playing) BG.pulse(Math.max(0, (bs - YVIZ.avg) / 120) * .45); });
/* ---- трей и мини-плеер: кнопки оттуда и состояние туда ---- */
function miniToggle() { if (!PW.mini) return toast('Работает в программе на компьютере', true); PW.mini().then(on => { uiSnd(on ? 'open' : 'close'); S.miniOn = on; if ($('bMini')) $('bMini').classList.toggle('on', !!on); }); }
if (PW.onMiniClosed) PW.onMiniClosed(() => { S.miniOn = false; if ($('bMini')) $('bMini').classList.remove('on'); });
if (PW.onMiniOpened) PW.onMiniOpened(() => { S.miniOn = true; if ($('bMini')) $('bMini').classList.add('on'); });
if (PW.onMedia) PW.onMedia(c => { const vm = /^vol:(\d(?:\.\d+)?)$/.exec(c); if (vm) { S.set.vol = Math.max(0, Math.min(1, +vm[1])); $('vol').value = S.set.vol; saveSet(); for (const k in E) E[k].vol(S.set.vol); return; }
  const sk = /^seek:(\d+(?:\.\d+)?)$/.exec(c); if (sk) { if (S.engine && E[S.engine].seek && S.dur) E[S.engine].seek(Math.min(S.dur - 1, +sk[1])); return; }
  if (c === 'toggle') toggle(); else if (c === 'next') next(); else if (c === 'prev') prev(); else if (c === 'like' && S.cur) toggleLike(S.cur);
  else if (c === 'shuffle') $('bShuf').click(); else if (c === 'repeat') $('bRep').click(); });
// панель мини-плеера спрашивает очередь, поиск, текст
const MINIRES = { list: [] };
const slimT = (t, i) => ({ i, title: String(t.title || '').slice(0, 160), artist: String(t.artist || '').slice(0, 120), cover: /^https:\/\//.test(t.cover || '') ? t.cover : '', dur: Math.round(t.dur || 0) });
if (PW.onMiniReq) PW.onMiniReq(async (id, type, arg) => {
  let out = null;
  try {
    if (type === 'queue') { const a = Math.max(0, S.qi - 4), b = Math.min(S.queue.length, S.qi + 60); out = { qi: S.qi, items: S.queue.slice(a, b).map((t, j) => slimT(t, a + j)) }; }
    else if (type === 'playq') { const i = +arg | 0; if (S.queue[i]) loadAt(i, true); out = true; }
    else if (type === 'search') {
      const q = String(arg || '').trim(); if (!q) { MINIRES.list = []; return PW.miniRes(id, { items: [] }); }
      const w = srNorm(q).split(' ').filter(Boolean), mine = uniqT([...S.lib.likes, ...S.lib.history]).filter(t => { const h = srNorm(t.title + ' ' + t.artist); return w.every(x => h.includes(x)); }).slice(0, 4);
      let yt = []; if (PW.ytSearch) { const r = await PW.ytSearch(q).catch(() => null); yt = ((r && r.items) || []).map(ytT).filter(recOkLite); }
      MINIRES.list = srRank(q, uniqT([...mine, ...yt])).slice(0, 20); out = { items: MINIRES.list.map(slimT) };
    }
    else if (type === 'playres' || type === 'nextres') { const t = MINIRES.list[+arg | 0]; if (t) { const c = { ...t }; if (!S.queue.length) { S.ctxName = 'Мини-плеер'; playList([c], 0); } else { S.queue.splice(S.qi + 1, 0, c); saveQueue(); renderQueue(); if (type === 'playres') loadAt(S.qi + 1, true); else toast('Следующим: ' + c.title); } } out = true; }
    else if (type === 'jamchat') { jamChat(String(arg || '')); out = true; }
    else if (type === 'jamopen') { if (PW.focusMain) PW.focusMain(); popOpen('room', 'room'); out = true; }
    else if (type === 'lyrics') out = { state: LYR.state, lines: LYR.state === 'ok' && LYR.lines ? LYR.lines.slice(0, 400).map(l => ({ t: l.t, text: String(l.text || '').slice(0, 200) })) : [], plain: LYR.state === 'plain' ? String(LYR.plain || '').slice(0, 8000) : '', off: lyrOff(), key: LYR.key };
  } catch { out = null; }
  PW.miniRes(id, out);
});
// спектр в мини-плеер (только когда он открыт и музыка играет; иначе там своя спокойная волна)
setInterval(() => { if ((!S.miniOn && !S.sceneOn) || !S.playing || !PW.miniViz) return; const d = window.VIZ && window.VIZ(); if (!d) return; const L = d.length === 64 ? 60 : d.length * .5, o = new Array(48); for (let i = 0; i < 48; i++) o[i] = d[Math.floor(Math.pow(i / 48, d.length === 64 ? 1 : 1.8) * L)]; PW.miniViz(o); }, 66);
// спящий режим: FLEAM в трее и ничего не играет — скрытые окна закрыты, фон стоит; проснулись — всё как было
if (PW.onSleep) PW.onSleep(v => {
  S.sleeping = v;
  if (v) { try { if (typeof BG !== 'undefined') BG.stop(); } catch {} E.yt.loaded = ''; E.sp.slept = true; logE('sleep', 'уснул'); }
  else { applyTheme(); logE('sleep', 'проснулся'); }
});
if ($('bMini')) $('bMini').onclick = miniToggle;
let lastSt = '';
setInterval(() => {
  if (!PW.playerState) return;
  const t = S.cur, st = { title: t ? t.title : '', artist: t ? t.artist : '', cover: t ? t.cover : '', playing: !!S.playing, pos: Math.round(S.pos || 0), dur: Math.round(S.dur || 0), liked: !!(t && isLiked(t)), tint: S.tintNow || '', vol: Math.round((S.set.vol ?? .6) * 100) / 100, shuffle: !!S.shuffle, repeat: S.repeat || 'off', key: t ? keyOf(t) : '' };
  if (JAM.on) { const js = JAM.role === 'host' ? { name: JAM.name, chat: JAM.chat, members: [...JAM.members].map(([l, m]) => ({ l, a: m.a })), host: S.gh && S.gh.login, hostAva: socMyAva() } : (JAM.state || {});
    st.jam = { name: js.name || 'Комната', role: JAM.role, host: js.host || '', me: S.gh && S.gh.login || '', n: 1 + (js.members || []).filter(m => m.l !== js.host).length, avs: [js.hostAva, ...(js.members || []).map(m => m.a)].filter(a => /^https:/.test(a || '')).slice(0, 4), chat: (js.chat || []).filter(c => !c.s).slice(-8).map(c => ({ u: c.u, x: String(c.x).slice(0, 200), at: c.at, a: /^https:/.test(c.a || '') ? c.a : '' })) }; }
  const k = JSON.stringify(st); if (k !== lastSt) { lastSt = k; PW.playerState(st); }
  lyrTick();
}, 500);
setInterval(lyrTick, 200);
if (PW.trayClose) PW.trayClose(S.set.tray !== false);

/* ---- смена трека: текст, подсветка, мягкое начало, радио дальше ---- */
setInterval(() => { if (S.cur && S.playing) { S.lastT = S.cur; S.lastPos = S.pos || 0; } }, 1000);
function trackChanged(t) {
  S.prevT = S.lastT && S.lastT !== t ? S.lastT : null; S.prevPos = S.prevT ? S.lastPos : 0;
  FADE.in = performance.now() / 1000;
  if (S.engine === 'file' || (E.sc.on && E.sc.on() && E.sc.mode === 'direct')) audio.volume = 0;
  lyricsLoad(t); applyTint(t); radioExtend(); smartMix(t);
}

// «Подмешивать новое»: в обычный плейлист раз в 3 трека встаёт похожий новый трек под твой вкус (включается в настройках)
const SMART = { n: 0, busy: false };
async function smartMix(t) {
  if (!S.set.smartMix || S.radioMode || !t || t.rec || SMART.busy || S.queue.length < 3) return;
  if (++SMART.n % 3) return;
  SMART.busy = true;
  try {
    const have = new Set([...S.queue, ...S.lib.history.slice(0, 300)].map(keyOf));
    const rec = rankRec(notDisliked(await relatedOf(t, 25)).filter(x => !have.has(keyOf(x))))[0];
    if (rec && S.cur === t && !S.radioMode) { S.queue.splice(S.qi + 1, 0, { ...rec, rec: 1 }); saveQueue(); renderQueue(); logE('smart', rec.artist + ' — ' + rec.title); }
  } finally { SMART.busy = false; }
}
/* что показывать: лишнее прячется по желанию */
function uiFlags() { const b = document.body, st = S.set;
  b.classList.toggle('no-moods', st.showMoods === false); b.classList.toggle('show-mini', !!st.showMini); b.classList.toggle('no-lyrics', st.lyrics === false); }
uiFlags();

/* ---- сторож: трек «играет», а время не двигается — молча пропускаем ----
   Ждём 4–5 с на старте и 12 с посреди трека (плохой интернет). Повторно застрявший трек убирается из медиатеки.
   Шесть подряд не пошли — похоже, нет интернета: стоп и одна подсказка. */
setInterval(() => {
  const t = S.cur; if (!t || !WD.want || t !== WD.t || S.engine === 'radio') return;
  const now = performance.now();
  if (Math.abs(S.pos - WD.pos) > .25) { if (WD.pos >= 0 && S.pos > WD.pos) { WD.started = 1; WD.fails = 0; SKIP.n = 0; } WD.pos = S.pos; WD.moved = now; return; }
  // ещё ищем/грузим (YouTube открывает трек, Spotify подбирает) — это не «застрял»: отсчёт начнётся, когда загрузится
  if ((S.engine === 'yt' && E.yt.busy) || (S.engine === 'sp' && E.sp.busy)) { WD.moved = now; return; }
  // на старте ждём 4–5 с (у запасного плеера SoundCloud — дольше), посреди трека — 12 с (мог просто подгружаться)
  const limit = WD.started ? 15000 : S.engine === 'yt' ? 6000 : (S.engine === 'sc' && E.sc.mode !== 'direct') ? 10000 : 8000;
  if (now - WD.moved < limit) return;
  // застрял — молча дальше
  WD.t = null;
  if (t.src !== 'yt' && !WD.started) try { deadStrike(t, 'broken'); } catch {}
  quietSkip(t);
}, 1000);

// логотип станции не загрузился — показываем значок радио (без встроенных обработчиков в HTML)
document.addEventListener('error', e => { if (e.target && e.target.matches && e.target.matches('img[data-rdlogo]')) e.target.remove(); }, true);
