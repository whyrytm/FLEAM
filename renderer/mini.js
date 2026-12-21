'use strict';
// FLEAM мини-плеер / виджет: стили, виды по размеру окна, панель (очередь, поиск, текст, вид), визуализация
const $ = id => document.getElementById(id), W = $('w');
let idleAt = 0; const idleWake = () => { idleAt = performance.now(); };   // когда последний раз что-то менялось (для паузы перерисовки)
const SCENE = /[?&]scene=1/.test(location.search); if (SCENE) { document.documentElement.classList.add('scene'); $('scn').hidden = false; }
const STY = { auto: 'Авто', glass: 'Стекло', matte: 'Матовый', light: 'Светлый', text: 'Только текст', neon: 'Неон', aurora: 'Сияние', retro: 'Ретро-экран', vinyl: 'Пластинка' };
const STY_PV = { auto: 'linear-gradient(135deg,#fafafa 0 50%,#16161a 50%)', glass: 'linear-gradient(135deg,rgba(255,255,255,.35),rgba(30,30,40,.7))', matte: '#111114', light: '#f6f6f8', text: 'repeating-linear-gradient(45deg,#2a2a30 0 6px,#1a1a1f 6px 12px)', neon: 'radial-gradient(circle,#1a0a24 50%,#c63cff)', aurora: 'linear-gradient(120deg,#062,#0aa 40%,#63f 80%)', retro: 'radial-gradient(circle,#fff 1.2px,transparent 1.6px) 0 0/6px 6px,#0a0a0b', vinyl: 'repeating-radial-gradient(circle,#0c0c0e 0 2px,#1d1d21 2px 4px)' };
const SIZES = { strip: [320, 72, 'Полоска'], card: [440, 130, 'Карточка'], big: [320, 440, 'Большой'], vert: [86, 360, 'У края'] };
const DEF = { style: 'glass', alpha: .86, radius: 20, color: 'cover', viz: true, cover: true, vol: true, snd: true };
const cfg = (() => { try { return Object.assign({}, DEF, JSON.parse(localStorage.getItem('mini_cfg') || '{}')); } catch { return { ...DEF }; } })();
const save = () => { try { localStorage.setItem('mini_cfg', JSON.stringify(cfg)); } catch {} if (window.mini && mini.look) mini.look(cfg); };
let st = { title: '', artist: '', cover: '', playing: false, pos: 0, dur: 0, liked: false, vol: .6, tint: '', shuffle: false, repeat: 'off', key: '' }, stAt = performance.now();
let mode = 'top', edge = '', wall = null, panel = false, tab = 'q', lay = '';
const fmt = s => { s = Math.max(0, Math.floor(s || 0)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
const esc = s => String(s || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const posNow = () => Math.min(st.dur || 1e9, (st.pos || 0) + (st.playing ? (performance.now() - stAt) / 1000 : 0));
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
let playAt = 0; const uiSnd = k => { if (cfg.snd !== false && !st.playing && performance.now() - playAt > 4000) UISND.play(k); };   // молчит и пару секунд после музыки (смена трека, буферизация)
// ---------- стиль и вид ----------
function styleNow() {
  if (cfg.style !== 'auto') return cfg.style;
  if (wall && wall.light) return 'light';
  return 'glass';
}
function layoutNow() { if (SCENE) return 'card'; const w = innerWidth, h = innerHeight; if (h <= 88) return 'strip'; if (w <= 150 && h >= 170) return 'vert'; if (w / h >= 1.9) return 'card'; return 'big'; }
function acc() { if (cfg.color === 'white') return '255,255,255'; if (/^#[0-9a-f]{6}$/i.test(cfg.color)) return [1, 3, 5].map(i => parseInt(cfg.color.slice(i, i + 2), 16)).join(','); return st.tint || '255,255,255'; }
function applyLook() { idleWake();
  const s = styleNow(), L = layoutNow(); lay = L;
  W.className = `w s-${s} L-${L}` + (panel ? ' P' : '') + (edge ? ' edge-' + edge : '') + (!cfg.cover ? ' no-cover' : '') + (!cfg.vol ? ' no-vol' : '') + (!cfg.viz ? ' no-viz' : '') + (cfg.style === 'auto' && wall && wall.vivid && !wall.light ? ' tone' : '');
  const r = document.documentElement.style; r.setProperty('--bga', cfg.alpha); r.setProperty('--r', (L === 'strip' ? Math.min(cfg.radius, innerHeight / 2 - 5) : cfg.radius) + 'px'); r.setProperty('--acc', acc());
  if (wall) r.setProperty('--wall', wall.rgb);
}
let hintT = 0; function hint(t) { const h = $('hint'); h.textContent = t; h.classList.add('on'); clearTimeout(hintT); hintT = setTimeout(() => h.classList.remove('on'), 1300); }
function swapFx() { W.classList.remove('swap'); void W.offsetWidth; W.classList.add('swap'); }
function setStyle(s) { if (s !== cfg.style) { swapFx(); uiSnd('pop'); } cfg.style = s; save(); applyLook(); hint(STY[s]); if (s === 'auto' && window.mini) mini.wall(); if (panel && tab === 'v') renderCust(); }
// ---------- состояние ----------
let lastCv = '', lastT = '';
function applyState() {
  const cv = st.cover || 'img/cover.svg';
  if (cv !== lastCv) { lastCv = cv; for (const id of ['cv', 'lab', 'pcv']) { const im = $(id); im.classList.remove('flip'); im.src = cv; void im.offsetWidth; im.classList.add('flip'); } }
  const ttl = st.title || 'FLEAM', art = st.artist || (st.title ? '' : 'ничего не играет');
  if (ttl + art !== lastT) { lastT = ttl + art; for (const [a, b] of [['t', ttl], ['a', art], ['pt', ttl], ['pa', art]]) { const e = $(a); e.textContent = b; e.classList.remove('flip'); void e.offsetWidth; e.classList.add('flip'); } LED.text = ('FLEAM > ' + (st.title ? (st.artist ? st.artist + ' — ' : '') + st.title : 'ничего не играет')).toUpperCase(); }
  document.querySelectorAll('.ppi').forEach(e => e.src = st.playing ? 'img/ic/g-pause.svg' : 'img/ic/g-play.svg');
  document.body.classList.toggle('playing', !!st.playing);
  document.querySelectorAll('.lk').forEach(e => e.classList.toggle('on', !!st.liked));
  $('shuf').classList.toggle('on', !!st.shuffle);
  $('td').textContent = $('ptd').textContent = fmt(st.dur);
  if (!dragVol) document.querySelectorAll('.vol').forEach(v => { v.value = st.vol; v.style.setProperty('--v', st.vol * 100 + '%'); });
  applyLook(); jamPaint();
}
// ---------- кнопки ----------
document.addEventListener('click', e => {
  if (EAR.moved) { EAR.moved = false; return; }
  if (e.target.closest('#ear')) return earSet(!EAR.open);
  if (EAR.open && !e.target.closest('.side')) earSet(false);
  const b = e.target.closest('[data-c]'); if (!b || !window.mini) return; const c = b.dataset.c;
  if (b.closest('.side') && c !== 'style') earSet(false);
  if (c === 'style') { const k = Object.keys(STY); return setStyle(k[(k.indexOf(cfg.style) + 1) % k.length]); }
  if (c === 'panel') return setPanel(!panel);
  if (c === 'room') { setPanel(true); return setTimeout(() => openTab('j'), 60); }
  mini.cmd(c);
});
document.addEventListener('dblclick', e => { if (SCENE) return; if (!panel && !e.target.closest('button, label, .grip, input')) setPanel(true); });
// громкость: ползунки и колёсико
let dragVol = false, volT = 0;
document.addEventListener('input', e => { const v = e.target.closest('.vol'); if (!v) return; dragVol = true; st.vol = +v.value;
  document.querySelectorAll('.vol').forEach(x => { if (x !== v) x.value = v.value; x.style.setProperty('--v', v.value * 100 + '%'); });
  clearTimeout(volT); if (window.mini) mini.cmd('vol:' + (+v.value).toFixed(2)); volT = setTimeout(() => { dragVol = false; }, 800); });
addEventListener('wheel', e => { if (e.target.closest('.list, .lyr, .cust')) return; e.preventDefault(); const v = document.querySelector('.vol'); v.value = Math.max(0, Math.min(1, +v.value + (e.deltaY < 0 ? .05 : -.05))); v.dispatchEvent(new Event('input', { bubbles: true })); }, { passive: false });
// перемотка в панели
$('ppr').addEventListener('click', e => { const r = e.currentTarget.getBoundingClientRect(); if (st.dur && window.mini) { const t = (e.clientX - r.left) / r.width * st.dur; mini.cmd('seek:' + t.toFixed(1)); st.pos = t; stAt = performance.now(); } });
// ---------- растягивание за уголок ----------
(() => {
  const g = $('grip'); let sx = 0, sy = 0, w0 = 0, h0 = 0, raf = 0, nw = 0, nh = 0;
  g.addEventListener('pointerdown', e => { e.preventDefault(); g.setPointerCapture(e.pointerId); sx = e.screenX; sy = e.screenY; w0 = innerWidth; h0 = innerHeight; document.body.classList.add('sizing'); });
  g.addEventListener('pointermove', e => { if (!g.hasPointerCapture(e.pointerId)) return; const dx = e.screenX - sx; nw = w0 + (edge === 'right' ? -dx : dx); nh = h0 + e.screenY - sy;
    if (!raf) raf = requestAnimationFrame(() => { raf = 0; if (window.mini) mini.resize(Math.round(nw), Math.round(nh), edge === 'right' ? 'right' : ''); }); });
  const up = e => { if (g.hasPointerCapture(e.pointerId)) g.releasePointerCapture(e.pointerId); document.body.classList.remove('sizing');
    // отпустил рядом с готовым размером — плавно доводим до него (магнит размеров)
    const w = innerWidth, h = innerHeight; let best = null, bd = 1e9;
    for (const [k, [sw, sh]] of Object.entries(SIZES)) { if (k === 'vert') continue; const d = Math.abs(w - sw) / sw + Math.abs(h - sh) / sh; if (d < bd) { bd = d; best = [sw, sh, k]; } }
    if (best && bd < .22 && (best[0] !== w || best[1] !== h) && window.mini) { mini.resize(best[0], best[1], 'snap'); hint(SIZES[best[2]][2]); } };
  g.addEventListener('pointerup', up); g.addEventListener('pointercancel', up);
})();
// смена вида (полоска ↔ карточка ↔ большой ↔ у края): обложка, название и кнопки плавно перелетают на новые места (FLIP)
const MORPH = ['.art', '.meta', '.prog', '.ctl', '.vl', '.led'];
function morphRects() { const pl = $('pl'), m = new Map(); for (const q of MORPH) { const e = pl.querySelector(q); if (e && e.offsetParent) m.set(q, e.getBoundingClientRect()); } return m; }
function morphPlay(before) {
  const pl = $('pl'); if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  for (const q of MORPH) {
    const e = pl.querySelector(q); if (!e || !e.offsetParent) continue; const a = before.get(q), b = e.getBoundingClientRect();
    if (!a || !a.width || !b.width) { e.animate([{ opacity: 0, transform: 'scale(.9)' }, { opacity: 1, transform: 'none' }], { duration: 320, easing: 'cubic-bezier(.2,.9,.25,1)' }); continue; }
    const dx = a.left - b.left, dy = a.top - b.top, sx = Math.max(.2, Math.min(5, a.width / b.width)), sy = Math.max(.2, Math.min(5, a.height / b.height));
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1 && Math.abs(sx - 1) < .02 && Math.abs(sy - 1) < .02) continue;
    const keep = q === '.art' ? Math.min(sx, sy) : 1;   // обложка остаётся квадратной
    e.animate([{ transformOrigin: '0 0', transform: `translate(${dx}px,${dy}px) scale(${q === '.art' ? keep : sx},${q === '.art' ? keep : sy})` }, { transformOrigin: '0 0', transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.2,.9,.25,1.12)' });
  }
}
let rzT = 0, sizeT = 0;
addEventListener('resize', () => {
  const next = layoutNow(), changing = lay && next !== lay && !panel, before = changing ? morphRects() : null;
  const was = lay; applyLook();
  if (changing) morphPlay(before);
  if (was && was !== lay) { clearTimeout(rzT); rzT = setTimeout(() => { if (!document.body.classList.contains('sizing')) hint(SIZES[lay] ? SIZES[lay][2] : ''); }, 150); }
  if (document.body.classList.contains('sizing')) { const now = performance.now(); if (now - sizeT > 90) { sizeT = now; hint((SIZES[lay] ? SIZES[lay][2] + ' · ' : '') + innerWidth + '×' + innerHeight); } }
});
// ---------- панель ----------
function setPanel(v) { if (SCENE) return;
  if (!!v !== panel) uiSnd(v ? 'open' : 'close'); panel = !!v; if (window.mini) mini.panel(panel); applyLook();
  if (panel) openTab(tab);
}
$('tabs').addEventListener('click', e => { const b = e.target.closest('[data-tab]'); if (b) openTab(b.dataset.tab); });
function openTab(t) {
  if (panel && t !== tab) uiSnd('tick');
  tab = t; document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
  for (const k of ['q', 's', 'l', 'v', 'j']) { const el = $('tb-' + k); el.hidden = k !== t; if (k === t) { el.classList.remove('in'); void el.offsetWidth; el.classList.add('in'); } }
  if (t === 'j') { $('jmBub') && $('jmBub').classList.remove('on'); jamList(); setTimeout(() => $('jmq') && $('jmq').focus(), 50); } if (t === 'q') loadQueue(); if (t === 'l') loadLyr(true); if (t === 'v') renderCust(); if (t === 's') setTimeout(() => $('sq').focus(), 50);
}
const row = (x, extra = '') => `<div class="row${x.cur ? ' cur' : ''}" data-i="${x.i}"><img src="${esc(x.cover || 'img/cover.svg')}" alt="" loading="lazy"><div class="meta"><b>${esc(x.title)}</b><small>${esc(x.artist)}</small></div>${x.cur ? '<span class="eqm"><b></b><b></b><b></b></span>' : extra}</div>`;
async function loadQueue() {
  if (!window.mini) return; const r = await mini.req('queue'); if (!panel || tab !== 'q') return;
  const el = $('ql'); if (!r || !r.items || !r.items.length) { el.innerHTML = '<div class="emp">Очередь пуста. Включи что-нибудь во FLEAM или найди трек во вкладке «Поиск».</div>'; return; }
  el.innerHTML = r.items.map((x, j) => row({ ...x, cur: x.i === r.qi }, x.dur ? `<span class="du">${fmt(x.dur)}</span>` : '').replace('class="row', `style="animation-delay:${Math.min(j, 12) * 25}ms" class="row`)).join('');
  const c = el.querySelector('.row.cur'); if (c) c.scrollIntoView({ block: 'center' });
}
$('ql').addEventListener('click', e => { const r = e.target.closest('.row'); if (r && window.mini) mini.req('playq', +r.dataset.i); });
let sT = 0, sN = 0;
$('sq').addEventListener('input', () => { clearTimeout(sT); sT = setTimeout(doSearch, 380); });
$('sq').addEventListener('keydown', e => { if (e.key === 'Enter') { clearTimeout(sT); doSearch(); } });
async function doSearch() {
  const q = $('sq').value.trim(), my = ++sN, el = $('sl');
  if (!q) { el.innerHTML = '<div class="emp">Найди трек — он сразу заиграет. ＋ — поставить следующим.</div>'; return; }
  el.innerHTML = '<div class="emp">Ищу…</div>';
  const r = window.mini ? await mini.req('search', q) : null; if (my !== sN) return;
  el.innerHTML = r && r.items && r.items.length ? r.items.map((x, j) => row(x, '<button class="nx" title="Следующим">＋</button>').replace('class="row', `style="animation-delay:${Math.min(j, 12) * 25}ms" class="row`)).join('') : '<div class="emp">Ничего не нашёл.</div>';
}
$('sl').addEventListener('click', e => { const r = e.target.closest('.row'); if (!r || !window.mini) return; const i = +r.dataset.i; if (e.target.closest('.nx')) { mini.req('nextres', i); hint('Будет следующим'); } else mini.req('playres', i); });
// текст песни
const LY = { key: '', lines: [], plain: '', off: 0, idx: -2 };
async function loadLyr(force) {
  if (!window.mini || (!force && LY.key === st.key)) return; const r = await mini.req('lyrics'); if (!r) return;
  if (r.state === 'load' || r.state === 'wait') { setTimeout(() => { if (panel && tab === 'l') loadLyr(true); }, 1500); }
  LY.key = st.key; LY.lines = r.lines || []; LY.plain = r.plain || ''; LY.off = r.off || 0; LY.idx = -2;
  const el = $('ly');
  el.innerHTML = LY.lines.length ? LY.lines.map((l, i) => `<p data-t="${l.t}" data-i="${i}">${esc(l.text) || '♪'}</p>`).join('') : LY.plain ? `<pre>${esc(LY.plain)}</pre>` : `<div class="emp">${r.state === 'load' || r.state === 'wait' ? 'Ищу текст…' : 'Текста для этого трека нет.'}</div>`;
}
$('ly').addEventListener('click', e => { const p = e.target.closest('p[data-t]'); if (p && window.mini) { mini.cmd('seek:' + Math.max(0, +p.dataset.t).toFixed(1)); st.pos = +p.dataset.t; stAt = performance.now(); } });
function lyrTick() {
  if (!panel || tab !== 'l' || !LY.lines.length) return; const p = posNow() + .25 + LY.off; let i = -1;
  for (let k = 0; k < LY.lines.length; k++) { if (LY.lines[k].t <= p) i = k; else break; }
  if (i === LY.idx) return; LY.idx = i; const el = $('ly');
  el.querySelectorAll('p.on').forEach(x => x.classList.remove('on')); const c = el.querySelector(`p[data-i="${i}"]`);
  if (c) { c.classList.add('on'); el.scrollTop = c.offsetTop - el.clientHeight / 2 + c.offsetHeight / 2; }
}
// вкладка «Вид»: стиль, размер, прозрачность, скругление, цвет, что показывать, режим
function renderCust() {
  const el = $('cust');
  el.innerHTML = `<h5>Стиль</h5><div class="sty">${Object.entries(STY).map(([k, n]) => `<button data-sty="${k}" class="${cfg.style === k ? 'on' : ''}"><i style="background:${STY_PV[k]}"></i>${n}</button>`).join('')}</div>
    <h5>Размер</h5><div class="seg">${Object.entries(SIZES).map(([k, v]) => `<button data-size="${k}">${v[2]}</button>`).join('')}</div>
    <div class="rowc"><span>Прозрачность фона</span><input type="range" id="cA" min=".15" max="1" step=".01" value="${cfg.alpha}"></div>
    <div class="rowc"><span>Скругление</span><input type="range" id="cR" min="0" max="36" step="1" value="${cfg.radius}"></div>
    <h5>Цвет</h5><div class="seg" id="cC"><button data-col="cover" class="${cfg.color === 'cover' ? 'on' : ''}">Цвет трека</button><button data-col="white" class="${cfg.color === 'white' ? 'on' : ''}">Белый</button>
      <label class="btn" style="display:flex;align-items:center;gap:6px">Свой <input class="own" type="color" id="cOwn" value="${/^#/.test(cfg.color) ? cfg.color : '#c63cff'}"></label></div>
    <h5>Показывать</h5>
    <div class="rowc"><span>Визуализация / сияние</span><button class="tg ${cfg.viz ? 'on' : ''}" data-tg="viz"></button></div>
    <div class="rowc"><span>Обложка</span><button class="tg ${cfg.cover ? 'on' : ''}" data-tg="cover"></button></div>
    <div class="rowc"><span>Громкость</span><button class="tg ${cfg.vol ? 'on' : ''}" data-tg="vol"></button></div>
    <div class="rowc"><span>Звуки интерфейса <small style="opacity:.55">(молчат, пока играет музыка)</small></span><button class="tg ${cfg.snd !== false ? 'on' : ''}" data-tg="snd"></button></div>
    <h5>Где держать</h5><div class="seg"><button data-mode="top" class="${mode === 'top' ? 'on' : ''}">Поверх окон</button><button data-mode="desktop" class="${mode === 'desktop' ? 'on' : ''}">На рабочем столе</button></div>
    <div class="rowc" style="opacity:.55;font-weight:500;font-size:12px">Тяни виджет за угол, чтобы поменять размер. Подтащи к краю экрана — прилипнет.</div>`;
}
$('cust').addEventListener('click', e => {
  const s = e.target.closest('[data-sty]'); if (s) { setStyle(s.dataset.sty); return; }
  const z = e.target.closest('[data-size]'); if (z) { const [w, h] = SIZES[z.dataset.size]; setPanel(false); setTimeout(() => window.mini && mini.resize(w, h, z.dataset.size === 'vert' ? 'dock' : 'size'), 120); return; }
  const c = e.target.closest('[data-col]'); if (c) { cfg.color = c.dataset.col; save(); applyLook(); renderCust(); return; }
  const t = e.target.closest('[data-tg]'); if (t) { cfg[t.dataset.tg] = !cfg[t.dataset.tg]; save(); applyLook(); t.classList.toggle('on', cfg[t.dataset.tg]); return; }
  const m = e.target.closest('[data-mode]'); if (m && window.mini) { mode = m.dataset.mode; mini.mode(mode); renderCust(); hint(mode === 'top' ? 'Поверх окон' : 'На рабочем столе'); }
});
$('cust').addEventListener('input', e => {
  if (e.target.id === 'cA') { cfg.alpha = +e.target.value; } else if (e.target.id === 'cR') { cfg.radius = +e.target.value; } else if (e.target.id === 'cOwn') { cfg.color = e.target.value; } else return;
  save(); applyLook(); if (e.target.id === 'cOwn') $('cC').querySelectorAll('[data-col]').forEach(b => b.classList.remove('on'));
});
// ---------- связь с FLEAM ----------
if (window.mini) {
  mini.onState(s => { const key = st.key, was = st.playing; st = Object.assign(st, s); if (st.playing) playAt = performance.now(); if (was !== st.playing || key !== st.key) idleWake(); stAt = performance.now(); applyState(); if (panel && st.key !== key) { if (tab === 'q') loadQueue(); if (tab === 'l') loadLyr(); } if (SCENE) scnState(); });
  mini.onEdge(e => { const was = edge; if (/^near-/.test(was) && /^(left|right|top|bottom)$/.test(e || '')) uiSnd('snap'); edge = e || ''; applyLook(); if (/^near-/.test(edge)) { const side = /left|right/.test(edge), narrow = innerWidth < 200; hint(narrow ? (side ? 'К краю' : 'Полоской') : side ? 'Отпусти — притянется к краю' : 'Отпусти — станет полоской'); } });
  mini.onWall(w => { wall = w; applyLook(); });
  mini.onMode(m => { mode = m; if (panel && tab === 'v') renderCust(); });
  if (mini.onLook) mini.onLook(o => { if (!o) return; const was = cfg.style; Object.assign(cfg, o); try { localStorage.setItem('mini_cfg', JSON.stringify(cfg)); } catch {} if (cfg.style !== was) { swapFx(); hint(STY[cfg.style] || ''); } applyLook(); if (panel && tab === 'v') renderCust(); });
  setInterval(() => { if (cfg.style === 'auto') mini.wall(); }, 30000);
}
// ---------- перетаскивание: подъём, наклон по движению, предпросмотр у края, магнит ----------
// всё рисуется внутри окна: повёрнутый и уменьшенный виджет каждый кадр проверяется, чтобы его углы не вышли за окно
const DR = { on: false, s: 1, rot: 0, rv: 0, ox: 0, oy: 0, tvx: 0, tvy: 0, near: '', k: 0, raf: 0, last: 0, msg: 0, g: 0 };
function drKick() { if (!DR.raf) DR.raf = requestAnimationFrame(drFrame); }
function drFit(rot, s) { const r = Math.abs(rot) * Math.PI / 180, w = W.offsetWidth, h = W.offsetHeight; return [s * (w * Math.cos(r) + h * Math.sin(r)), s * (w * Math.sin(r) + h * Math.cos(r))]; }
function drFrame(ts) {
  DR.raf = 0; const dt = Math.min(.05, Math.max(.001, (ts - (DR.last || ts - 16)) / 1000)); DR.last = ts;
  if (DR.on && performance.now() - DR.msg > 900) { DR.on = false; DR.near = ''; DR.k = 0; }   // отпустили, а сигнал «конец» не пришёл
  const reduce = document.body.classList.contains('calm');
  DR.tvx *= Math.exp(-dt * 7); DR.tvy *= Math.exp(-dt * 7);
  const rotT = DR.on && !reduce ? Math.max(-1, Math.min(1, DR.tvx / 16)) * 2.4 : 0;
  let px = 0, py = 0; if (DR.on && DR.near) { const p = DR.k * 7; px = DR.near === 'left' ? -p : DR.near === 'right' ? p : 0; py = DR.near === 'top' ? -p : DR.near === 'bottom' ? p : 0; }
  DR.s += ((DR.on ? .965 : 1) - DR.s) * (1 - Math.exp(-dt * 16));
  DR.rv += ((rotT - DR.rot) * 140 - DR.rv * 15) * dt; DR.rot += DR.rv * dt;     // пружина с лёгким «перелётом»
  DR.ox += (px - DR.ox) * (1 - Math.exp(-dt * 12)); DR.oy += (py - DR.oy) * (1 - Math.exp(-dt * 12));
  // рамка окна: углы не выходят за край, с запасом 1px со всех сторон
  // 5px с каждой стороны — под тень и свечение
  const WW = innerWidth - 10, WH = innerHeight - 10; let rot = DR.rot, s = DR.s, bw, bh;
  for (let i = 0; i < 16; i++) { [bw, bh] = drFit(rot, s); if (bw <= WW && bh <= WH) break; rot *= .7; if (i > 10) s = Math.min(s, WW / (bw / s), WH / (bh / s)); }
  [bw, bh] = drFit(rot, s);
  const mx = Math.max(0, (WW - bw) / 2), my = Math.max(0, (WH - bh) / 2), ox = Math.max(-mx, Math.min(mx, DR.ox)), oy = Math.max(-my, Math.min(my, DR.oy));
  const idle = !DR.on && Math.abs(DR.s - 1) < .0015 && Math.abs(DR.rot) < .02 && Math.abs(DR.rv) < .05 && Math.abs(DR.ox) < .05 && Math.abs(DR.oy) < .05;
  W.style.transform = idle ? '' : `translate(${ox.toFixed(2)}px,${oy.toFixed(2)}px) rotate(${rot.toFixed(3)}deg) scale(${s.toFixed(4)})`;
  W.classList.toggle('lift', DR.on);
  // контур будущей полоски у края
  const g = $('ghost'), gk = DR.on && DR.near ? Math.min(1, .25 + DR.k * .75) : 0; DR.g += (gk - DR.g) * (1 - Math.exp(-dt * 14));
  if (DR.near) g.dataset.side = DR.near; g.style.opacity = DR.g.toFixed(3);
  if (!idle || DR.g > .01) drKick(); else { DR.last = 0; DR.g = 0; g.style.opacity = 0; }
}
if (window.mini && mini.onDrag) mini.onDrag(d => {
  if (!d || panel) return; DR.msg = performance.now();
  if (d.t === 'start') DR.on = true;
  else if (d.t === 'move') { DR.on = true; DR.tvx = DR.tvx * .4 + (+d.vx || 0) * .6; DR.tvy = DR.tvy * .4 + (+d.vy || 0) * .6; DR.near = d.near || ''; DR.k = Math.max(0, Math.min(1, +d.k || 0)); }
  else if (d.t === 'end') { DR.on = false; DR.near = ''; DR.k = 0; }
  drKick();
});
window.__dr = DR; window.__drKick = drKick;
let spec = null, specAt = 0; if (window.mini) mini.onViz(a => { spec = a; specAt = performance.now(); });
// ---------- визуализация ----------
const K = 24, V = { b: new Float32Array(K), peak: 80, bass: 0, kick: 0, lastKick: 0, ph: 0, last: 0 };
function vizStep(ts) {
  const dt = Math.min(.05, Math.max(0, (ts - (V.last || ts)) / 1000)); V.last = ts;
  const live = spec && performance.now() - specAt < 400, raw = new Float32Array(K); let mx = 0;
  for (let i = 0; i < K; i++) { raw[i] = live ? spec[Math.min(spec.length - 1, Math.floor(i / K * spec.length))] : (st.playing ? .28 + .22 * Math.abs(Math.sin(ts / 1000 * 1.2 + i * .45) * Math.sin(ts / 1000 * .43 + i * .19)) : .03); if (raw[i] > mx) mx = raw[i]; }
  if (live) { V.peak = Math.max(mx, V.peak * (1 - dt * .35), 70); for (let i = 0; i < K; i++) raw[i] = Math.pow(raw[i] / V.peak, 1.6); }
  for (let i = 0; i < K; i++) V.b[i] += (raw[i] - V.b[i]) * (raw[i] > V.b[i] ? 1 - Math.exp(-dt * 28) : 1 - Math.exp(-dt * 6));
  const bass = (raw[0] + raw[1] + raw[2] + raw[3]) / 4;
  if (live && bass - V.bass > .16 && ts - V.lastKick > 170) { V.kick = Math.min(1, V.kick + .75 + (bass - V.bass)); V.lastKick = ts; }
  V.bass += (bass - V.bass) * (1 - Math.exp(-dt * 4)); V.kick *= Math.exp(-dt * 5.5); V.ph += dt * (st.playing ? 1 + V.kick * 2.2 : .25);
}
const env = t => { const f = t * (K - 1), i1 = Math.min(K - 2, Math.floor(f)), u = f - i1, p0 = V.b[Math.max(0, i1 - 1)], p1 = V.b[i1], p2 = V.b[i1 + 1], p3 = V.b[Math.min(K - 1, i1 + 2)];
  return Math.max(0, .5 * ((2 * p1) + (-p0 + p2) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u * u + (-p0 + 3 * p1 - 3 * p2 + p3) * u * u * u)); };
function fitCv(cv, scale = 1) { const r = cv.getBoundingClientRect(); if (!r.width) return null; const k = Math.min(devicePixelRatio || 1, 2) * scale, w = Math.round(r.width * k), h = Math.round(r.height * k); if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; } const x = cv.getContext('2d'); x.setTransform(k, 0, 0, k, 0, 0); x.clearRect(0, 0, r.width, r.height); return [x, r.width, r.height]; }
function drawWaves() {
  const f = fitCv($('viz')); if (!f) return; const [x, w, h] = f, tc = acc(), mid = h * .62, boost = 1 + V.kick * .55;
  x.globalCompositeOperation = 'lighter'; x.lineCap = 'round'; x.lineJoin = 'round';
  for (const [amp, fr, lw, al] of [[1, 1, 2.2, .9], [.8, 1.5, 1.5, .6], [.6, 2.1, 1.1, .4], [.4, 2.9, 1, .28]]) {
    x.beginPath(); for (let px = 0; px <= w + 3; px += 3) { const t = Math.min(1, px / w), win = Math.pow(Math.sin(Math.PI * t), 1.25), y = mid + Math.sin(t * Math.PI * 2 * fr + V.ph * (1.1 + fr * .35)) * (.06 + env(t) * .9) * h * .6 * amp * win * boost; px ? x.lineTo(px, y) : x.moveTo(px, y); }
    x.strokeStyle = `rgba(${tc},${al})`; x.lineWidth = lw; x.shadowColor = `rgba(${tc},.9)`; x.shadowBlur = 8 + V.kick * 8; x.stroke(); }
  x.globalCompositeOperation = 'source-over'; x.shadowBlur = 0;
}
// северное сияние в цвет трека: соседние оттенки, мягко колышется, на бит ярче
const hsl = rgb => { let [r, g, b] = rgb.split(',').map(v => v / 255); const mx = Math.max(r, g, b), mn = Math.min(r, g, b); let h = 0, s = 0; const l = (mx + mn) / 2; if (mx !== mn) { const d = mx - mn; s = l > .5 ? d / (2 - mx - mn) : d / (mx + mn); h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h *= 60; } return [h, s, l]; };
function drawAurora(ts) {
  const f = fitCv($('aur'), .5); if (!f) return; const [x, w, h] = f; let [hu, sa] = hsl(acc()); if (sa < .15) { hu = 170; sa = .1; }
  const e = env(.15) * .6 + env(.5) * .4, t = V.ph;
  x.globalCompositeOperation = 'lighter'; x.filter = `blur(${Math.max(6, Math.min(w, h) * .06)}px)`;
  [[0, .28, 1], [38, .42, .8], [-42, .55, .7], [80, .68, .5]].forEach(([dh, yy, al], k) => {
    const g = x.createLinearGradient(0, 0, 0, h); const c = `hsla(${(hu + dh + 360) % 360},${Math.max(55, sa * 100)}%,${60}%,`;
    g.addColorStop(0, c + '0)'); g.addColorStop(Math.max(.05, yy - .12), c + (al * (.35 + e * .6 + V.kick * .25)) + ')'); g.addColorStop(Math.min(.98, yy + .2), c + '0)');
    x.fillStyle = g; x.beginPath(); x.moveTo(0, h);
    for (let px = 0; px <= w + 6; px += 6) { const tt = px / w, y = h * (yy - .1) + Math.sin(tt * Math.PI * (1.6 + k * .5) + t * (.6 + k * .23) + k) * h * (.1 + e * .12 + V.kick * .05) + Math.sin(tt * 9 + t * 1.7 + k) * h * .02; x.lineTo(px, y); }
    x.lineTo(w, h); x.closePath(); x.fill(); });
  x.filter = 'none'; x.globalCompositeOperation = 'source-over';
}
// бегущая строка из точек
const LED = { text: 'FLEAM', src: null, srcText: '', off: 0 };
function drawLed(dt) {
  const cv = $('led'), f = fitCv(cv); if (!f) return; const [x, w, h] = f;
  if (LED.srcText !== LED.text) { const c = document.createElement('canvas'), cx = c.getContext('2d'), fn = 'bold 10px Consolas, "Courier New", monospace'; cx.font = fn; const tw = Math.ceil(cx.measureText(LED.text).width) + 2; c.width = tw; c.height = 9; cx.font = fn; cx.fillStyle = '#fff'; cx.textBaseline = 'top'; cx.fillText(LED.text, 1, 0);
    const d = cx.getImageData(0, 0, tw, 9).data, on = new Uint8Array(tw * 9); for (let i = 0; i < tw * 9; i++) on[i] = d[i * 4 + 3] > 110 ? 1 : 0; LED.src = { w: tw, on }; LED.srcText = LED.text; LED.off = 0; }
  const rows = 11, p = h / rows, cols = Math.floor(w / p), src = LED.src, rad = p * .36, scroll = src.w + 6 > cols; if (scroll) LED.off = (LED.off + dt * 14) % (src.w + 14);
  const start = scroll ? Math.floor(LED.off) - cols : -Math.floor((cols - src.w) / 2), ox = (w - cols * p) / 2, a = acc();
  for (let cy = 0; cy < rows; cy++) for (let cx = 0; cx < cols; cx++) { const sx = scroll ? ((cx + start) % (src.w + 14) + src.w + 14) % (src.w + 14) : cx + start, sy = cy - 1;
    const lit = sy >= 0 && sy < 9 && sx >= 0 && sx < src.w && src.on[sy * src.w + sx]; x.fillStyle = lit ? `rgba(${cfg.color === 'cover' ? '236,236,240' : a},.95)` : 'rgba(255,255,255,.07)'; x.beginPath(); x.arc(ox + cx * p + p / 2, cy * p + p / 2, rad, 0, 6.283); x.fill(); }
}
let last = 0;
function loop(ts) {
  requestAnimationFrame(loop);
  if (document.hidden || ts - last < 33) return; const dt = Math.min(.1, (ts - (last || ts)) / 1000); last = ts;
  // 3.5.7: на паузе виджет не перерисовывается 30 раз в секунду (прозрачное окно на Windows — дорого для процессора)
  if (st.playing || panel || DR.raf) idleAt = ts; else if (ts - idleAt > 1800) { if (SCENE) scnTick(); return; }
  const pos = posNow(), pc = st.dur ? Math.min(100, pos / st.dur * 100) + '%' : '0';
  $('pri').style.width = pc; $('ppri').style.width = pc; const tt = fmt(pos); if ($('tm').textContent !== tt) { $('tm').textContent = tt; $('ptm').textContent = tt; }
  vizStep(ts);
  const s = styleNow();
  if (cfg.viz && !panel && s === 'aurora') drawAurora(ts);
  else if (cfg.viz && !panel && (lay === 'big' || lay === 'card')) drawWaves();
  if (s === 'retro' && !panel && lay !== 'vert') drawLed(dt);
  lyrTick(); if (SCENE) scnTick();
}
applyState(); W.classList.add('in'); requestAnimationFrame(loop);
if (window.mini && cfg.style === 'auto') mini.wall();

// ---------- режим «Сцена» ----------
function scnState() {}
function scnTick() {}
if (SCENE) (() => {
  const H = document.documentElement, SL = { key: null, lines: [], idx: -9, tries: 0, t: 0 };
  const DAYS = ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота'], MON = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
  let wallOk = false;
  if (window.mini && mini.onSceneWall) mini.onSceneWall(u => { if (u) { $('scWall').src = u; wallOk = true; $('scBg').classList.remove('cov'); } else { wallOk = false; $('scBg').classList.add('cov'); if (st.cover) $('scWall').src = st.cover; } });
  if (window.mini && mini.onSceneIn) mini.onSceneIn(() => requestAnimationFrame(() => H.classList.add('sc-on')));
  if (window.mini && mini.onSceneOut) mini.onSceneOut(() => H.classList.remove('sc-on'));
  setTimeout(() => H.classList.add('sc-on'), 1500);   // на всякий случай, если сигнал не дошёл
  const exit = () => { H.classList.remove('sc-on'); if (window.mini) mini.cmd('close'); };
  addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); exit(); } else if (e.key === ' ') { e.preventDefault(); if (window.mini) mini.cmd('toggle'); } else if (e.key === 'ArrowRight' && e.ctrlKey) { if (window.mini) mini.cmd('next'); } else if (e.key === 'ArrowLeft' && e.ctrlKey) { if (window.mini) mini.cmd('prev'); } });
  $('scn').addEventListener('click', e => { if (e.target.closest('.sc-x')) return exit(); if (!e.target.closest('.w')) exit(); });
  // курсор прячется, подсказка — когда двинул мышь
  let idleT = 0; const wake = () => { H.classList.remove('sc-idle'); clearTimeout(idleT); idleT = setTimeout(() => H.classList.add('sc-idle'), 2600); };
  addEventListener('pointermove', wake); wake();
  const lyrEl = $('scLyr');
  function render() {
    const L = SL.lines, title = st.title || 'FLEAM', sub = st.artist || '';
    if (!L.length) { lyrEl.className = 'sc-lyr solo'; lyrEl.innerHTML = `<p class="on ttl">${esc(title)}<small>${esc(sub)}</small></p>`; return; }
    lyrEl.className = 'sc-lyr';
    lyrEl.innerHTML = `<p data-i="-1" class="ttl">${esc(title)}<small>${esc(sub)}</small></p>` + L.map((l, i) => `<p data-i="${i}">${esc(l.text) || '♪'}</p>`).join('');
    SL.idx = -9; place(-1);
  }
  function place(i) {
    if (i === SL.idx) return; SL.idx = i;
    lyrEl.querySelectorAll('p').forEach(p => { const d = +p.dataset.i - i, ad = Math.abs(d);
      p.classList.toggle('on', d === 0);
      p.style.transform = `translate(-50%, calc(-50% + ${d * 1.55}em)) scale(${d === 0 ? 1 : .72})`;
      p.style.opacity = ad > 2 ? 0 : d === 0 ? 1 : ad === 1 ? .34 : .12;
      p.style.filter = d === 0 ? 'none' : `blur(${Math.min(ad, 2) * 1.5}px)`;
      p.style.visibility = ad > 3 ? 'hidden' : 'visible'; });
  }
  async function loadLyr() {
    const key = st.key || st.title; SL.key = key; SL.lines = []; render(); if (!window.mini || !st.title) return;
    const r = await mini.req('lyrics'); if (SL.key !== key) return;
    if (r && (r.state === 'load' || r.state === 'wait') && SL.tries++ < 8) { setTimeout(() => { if (SL.key === key) { SL.key = null; scnState(); } }, 1600); }
    SL.lines = r && Array.isArray(r.lines) ? r.lines.filter(l => l && typeof l.t === 'number') : []; SL.off = (r && r.off) || 0; render();
  }
  scnState = () => {
    $('scNow').textContent = st.title ? (st.artist ? st.title + ' — ' + st.artist : st.title) : 'ничего не играет';
    if (!wallOk && st.cover) $('scWall').src = st.cover;
    const key = st.key || st.title; if (key !== SL.key) { if (SL.key !== null) SL.tries = 0; loadLyr(); }
  };
  scnTick = () => {
    const now = new Date(), tm = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
    if ($('scTime').textContent !== tm) { $('scTime').textContent = tm; $('scDate').textContent = DAYS[now.getDay()] + ', ' + now.getDate() + ' ' + MON[now.getMonth()]; }
    if (!SL.lines.length) return; const p = posNow() + .25 + (SL.off || 0); let i = -1;
    for (let k = 0; k < SL.lines.length; k++) { if (SL.lines[k].t <= p) i = k; else break; }
    place(i);
  };
  scnState();
})();

addEventListener('pointermove', () => idleWake(), { passive: true });

// ---------- 3.6.6: комната в мини-плеере — значок с друзьями, всплывающие сообщения, вкладка с чатом ----------
let jmSeen = 0, jmBubT = 0;
function jamEls() {
  if ($('jmPill')) return;
  const w = $('w');
  w.insertAdjacentHTML('beforeend', '<button class="jm-pill" id="jmPill" title="Открыть комнату"><span class="jm-avs" id="jmAvs"></span><b id="jmN"></b></button><div class="jm-bub" id="jmBub"></div>');
  $('tabs').insertAdjacentHTML('beforeend', '<button data-tab="j" id="jmTab" hidden>Комната</button>');
  $('tb-v').insertAdjacentHTML('afterend', '<div class="tb" id="tb-j" hidden><div class="list jm-list" id="jml"></div><div class="jm-in"><input id="jmq" placeholder="Сообщение" maxlength="200" autocomplete="off" spellcheck="false"><button id="jms" title="Отправить"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19.5V4.6M5.6 11 12 4.6 18.4 11"/></svg></button></div></div>');
  $('jmPill').onclick = e => { e.stopPropagation(); if (window.mini) { mini.cmd('open'); mini.req('jamopen'); } };
  const send = () => { const v = $('jmq').value.trim(); if (!v || !window.mini) return; $('jmq').value = ''; $('jmq').parentNode.classList.remove('has'); const b = $('jms'); b.classList.remove('go'); void b.offsetWidth; b.classList.add('go'); mini.req('jamchat', v); };
  $('jmq').addEventListener('input', () => $('jmq').parentNode.classList.toggle('has', !!$('jmq').value.trim()));
  $('jms').onclick = send; $('jmq').addEventListener('keydown', e => { if (e.key === 'Enter') send(); e.stopPropagation(); });
}
const JM_SEEN = new Set(); let jmWarm = false;
function jamList() {
  const j = st.jam, el = $('jml'); if (!el) return;
  el.innerHTML = j && j.chat && j.chat.length ? j.chat.map(c => { const k = c.u + '|' + c.at + '|' + c.x, nw = jmWarm && !JM_SEEN.has(k); JM_SEEN.add(k); return `<div class="jm-msg ${c.u === j.me ? 'me' : ''}${nw ? ' nw' : ''}">${c.a ? `<img src="${esc(c.a)}" alt="">` : '<i class="jm-ph"></i>'}<div><b>${esc(c.u)}</b><p>${esc(c.x)}</p></div></div>`; }).join('') : '<div class="emp">Сообщений пока нет — напиши первым</div>'; jmWarm = true;
  el.scrollTop = el.scrollHeight;
}
function jamPaint() {
  jamEls(); const j = st.jam, on = !!j;
  document.body.classList.toggle('in-jam', on); $('jmTab').hidden = !on;
  if (!on) { if (tab === 'j' && panel) openTab('q'); $('jmBub').classList.remove('on'); return; }
  $('jmAvs').innerHTML = (j.avs || []).slice(0, 3).map(a => `<img src="${esc(a)}" alt="">`).join('');
  $('jmN').textContent = (j.role === 'host' ? 'Твоя комната' : 'Комната') + ' · ' + j.n;
  const last = (j.chat || []).slice(-1)[0];
  if (last && last.at > jmSeen) {
    const fresh = jmSeen > 0; jmSeen = last.at;
    if (fresh && last.u !== j.me && !(panel && tab === 'j')) { const b = $('jmBub'); b.innerHTML = `${last.a ? `<img src="${esc(last.a)}" alt="">` : ''}<div><b>${esc(last.u)}</b><p>${esc(last.x)}</p></div>`; b.classList.remove('on'); void b.offsetWidth; b.classList.add('on'); clearTimeout(jmBubT); jmBubT = setTimeout(() => b.classList.remove('on'), 5500); if (typeof uiSnd === 'function') uiSnd('pop'); }
  }
  if (panel && tab === 'j') jamList();
}

// ---------- 3.6.7: меню виджета вытягивается за уголок (а не вылезает поверх обложки при наведении) ----------
const EAR = { open: false, moved: false };
function earSet(on, p) {
  EAR.open = on; const w = $('w'); w.classList.toggle('menu', on); w.classList.remove('earing'); w.style.removeProperty('--ep');
  clearTimeout(EAR.t); if (on && typeof uiSnd === 'function') uiSnd('open');
}
(() => {
  const ear = $('ear'); let sx = 0, sy = 0, down = false;
  ear.addEventListener('pointerdown', e => { if (e.button) return; down = true; EAR.moved = false; sx = e.clientX; sy = e.clientY; ear.setPointerCapture(e.pointerId); e.stopPropagation(); });
  ear.addEventListener('pointermove', e => {
    if (!down) return; const w = $('w'), inv = w.classList.contains('edge-right') ? -1 : 1;
    const d = Math.max(0, -(e.clientX - sx) * inv) + Math.max(0, e.clientY - sy);       // тянем внутрь: влево и вниз
    if (d > 4) EAR.moved = true; if (!EAR.moved) return;
    const p = Math.min(1, d / 46); w.classList.add('earing'); w.style.setProperty('--ep', (EAR.open ? 1 - p : p).toFixed(3));
  });
  const up = e => { if (!down) return; down = false; if (!EAR.moved) return; const p = parseFloat($('w').style.getPropertyValue('--ep') || '0'); earSet(p > .35); };
  ear.addEventListener('pointerup', up); ear.addEventListener('pointercancel', up);
  $('w').addEventListener('mouseleave', () => { if (EAR.open) EAR.t = setTimeout(() => earSet(false), 1400); });
  $('w').addEventListener('mouseenter', () => clearTimeout(EAR.t));
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && EAR.open) earSet(false); });
})();

document.addEventListener('pointerdown', e => { const b = e.target.closest('button, .btn, [data-c], [data-tab]'); if (!b) return; b.classList.remove('tap'); void b.offsetWidth; b.classList.add('tap'); clearTimeout(b._tapT); b._tapT = setTimeout(() => b.classList.remove('tap'), 420); }, true);
