/* FLEAM — эффекты: заставка → въезд интерфейса, свет за курсором, взрыв сердца,
   цвет трека (--tc) и экран трека (обложка + плеер + текст). Только свой код, без сторонних библиотек. */
(function () {
  const H = document.documentElement, B = document.body;

  /* ---- въезд интерфейса после заставки ---- */
  const sp = document.getElementById('splash');
  if (sp) new MutationObserver((m, o) => {
    if (!sp.classList.contains('out')) return; o.disconnect();
    if (S.set.lite) return;
    B.classList.add('fl-intro'); setTimeout(() => B.classList.remove('fl-intro'), 1400);
  }).observe(sp, { attributes: true, attributeFilter: ['class'] });

  /* ---- свет за курсором на карточках и строках ---- */
  // 3.6.4: свет считается от внутренней рамки карточки и пересчитывается при прокрутке —
  // раньше после прокрутки колёсиком свет «уезжал» вместе с карточкой и висел выше курсора
  let mvEl = null, mvX = -1, mvY = -1, mvRaf = 0;
  const SEL = '.card, .acard, .tr, .set > div, .th, .btn';
  const mvApply = () => { mvRaf = 0; if (!mvEl || !mvEl.isConnected) return; const r = mvEl.getBoundingClientRect();
    const sx = r.width / (mvEl.offsetWidth || r.width || 1), sy = r.height / (mvEl.offsetHeight || r.height || 1);   // если интерфейс увеличен
    mvEl.style.setProperty('--mx', ((mvX - r.left) / sx - mvEl.clientLeft) + 'px'); mvEl.style.setProperty('--my', ((mvY - r.top) / sy - mvEl.clientTop) + 'px'); };
  const mvPick = el => { const n = el && el.closest ? el.closest(SEL) : null; if (mvEl && mvEl !== n) { mvEl.style.removeProperty('--mx'); mvEl.style.removeProperty('--my'); } mvEl = n; };
  document.addEventListener('pointermove', e => {
    if (S.set.lite) return;
    mvPick(e.target); mvX = e.clientX; mvY = e.clientY;
    if (mvEl && !mvRaf) mvRaf = requestAnimationFrame(mvApply);
  }, { passive: true });
  document.addEventListener('scroll', () => {
    if (S.set.lite || mvX < 0) return;
    if (!mvRaf) mvRaf = requestAnimationFrame(() => { mvPick(document.elementFromPoint(mvX, mvY)); mvApply(); });
  }, { passive: true, capture: true });
  document.addEventListener('pointerleave', () => { mvPick(null); mvX = mvY = -1; });

  /* ---- лайк: разлетаются ромбики цвета трека ---- */
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-like], #bLike'); if (!b || S.set.lite) return;
    setTimeout(() => {
      if (!b.classList.contains('on')) return;
      const r = b.getBoundingClientRect(), w = document.createElement('div'); w.className = 'heart-burst';
      w.style.left = (r.left + r.width / 2) + 'px'; w.style.top = (r.top + r.height / 2) + 'px';
      for (let i = 0; i < 10; i++) { const a = i / 10 * Math.PI * 2 + Math.random() * .3, d = 22 + Math.random() * 18, p = document.createElement('i');
        p.style.setProperty('--dx', Math.cos(a) * d + 'px'); p.style.setProperty('--dy', Math.sin(a) * d + 'px'); p.style.animationDelay = (Math.random() * .06) + 's'; w.appendChild(p); }
      document.body.appendChild(w); setTimeout(() => w.remove(), 900);
    }, 30);
  });

  /* ---- цвет трека: средний цвет обложки → яркий оттенок ---- */
  function vivid(rgb) {
    let [r, g, b] = rgb.split(',').map(Number).map(v => v / 255);
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b); let h = 0, s = 0; const l = (mx + mn) / 2, d = mx - mn;
    if (d > .02) { s = d / (1 - Math.abs(2 * l - 1)); h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h *= 60; if (h < 0) h += 360; }
    if (s < .12) return null;                                   // почти серая обложка — оставляем фирменный
    const S2 = Math.max(.7, Math.min(1, s * 1.6)), L2 = .6;
    const c = (1 - Math.abs(2 * L2 - 1)) * S2, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = L2 - c / 2;
    const [a, bb, cc] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
    return [a, bb, cc].map(v => Math.round((v + m) * 255)).join(',');
  }
  // цвет подсветки: чёрно-белый (по умолчанию) / под фон / под трек
  const themeCol = {};
  function bgColor(cb) {
    const st = S.set, cbg = typeof cbgOf === 'function' ? cbgOf(st.theme) : null;
    const url = cbg ? (cbg.b.kind === 'img' ? cbgUrl(cbg.b, cbg.i) : '') : `img/themes/${st.theme}-t.webp`;
    if (!url) return cb(null);
    if (url in themeCol) return cb(themeCol[url]);
    const im = new Image(); im.onload = () => { try { const c = document.createElement('canvas'); c.width = c.height = 24; const x = c.getContext('2d'); x.drawImage(im, 0, 0, 24, 24);
      const d = x.getImageData(0, 0, 24, 24).data; let r = 0, g = 0, b = 0, n = 0, best = null, bs = 0;
      for (let i = 0; i < d.length; i += 4) { const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]), sat = mx ? (mx - mn) / mx : 0; const sc = sat * mx; if (sc > bs) { bs = sc; best = [d[i], d[i + 1], d[i + 2]]; } r += d[i]; g += d[i + 1]; b += d[i + 2]; n++; }
      const v = best && bs > 40 ? vivid(best.join(',')) : null; themeCol[url] = v; cb(v); } catch { cb(null); } };
    im.onerror = () => { themeCol[url] = null; cb(null); }; im.src = url;
  }
  // цвет трека меняется плавно (перетекает за ~0,7 с), а не скачком
  let colRaf = 0;
  function setCol(v) {
    const to = (v || '255,255,255').split(',').map(Number), from = (H.style.getPropertyValue('--tc') || '255,255,255').split(',').map(Number);
    cancelAnimationFrame(colRaf); if (from.length !== 3 || from.some(isNaN) || (S.set && S.set.lite)) { H.style.setProperty('--tc', to.join(',')); H.style.setProperty('--vio', to.join(',')); return; }
    const t0 = performance.now(), D = 700;
    const step = now => { const k = Math.min(1, (now - t0) / D), e = 1 - Math.pow(1 - k, 3), c = from.map((f, i) => Math.round(f + (to[i] - f) * e)).join(',');
      H.style.setProperty('--tc', c); H.style.setProperty('--vio', c); if (k < 1) colRaf = requestAnimationFrame(step); };
    colRaf = requestAnimationFrame(step);
  }
  function syncTc() {
    const m = S.set.accentMode || 'theme';
    if (m === 'mono') return setCol(null);
    if (m === 'track') { const c = B.classList.contains('tinted') ? (B.style.getPropertyValue('--cov') || '').trim() : ''; const v = c && vivid(c); if (v) return setCol(v); }
    bgColor(v => { if ((S.set.accentMode || 'theme') === m) setCol(v); });
  }
  new MutationObserver(syncTc).observe(B, { attributes: true, attributeFilter: ['class', 'style'] });

  /* ---- экран трека ---- */
  const ft = document.createElement('div'); ft.id = 'flTrack';
  ft.innerHTML = `<canvas id="ftBg" width="512" height="288" hidden></canvas><div class="ft-bgi" id="ftBgI"></div><div class="ft-bg2"></div><div class="ft-grain"></div><canvas class="ft-viz" id="ftViz"></canvas>
    <button class="ft-close" id="ftClose" title="Свернуть (Esc)"><img src="img/ic/g-close.svg" alt=""></button>
    <div class="ft-tools"><button id="ftVz" title="Вид визуализации">Волны</button><button id="ftScene" title="Режим «Сцена»: рабочий стол становится афишей — обои, часы и крупный текст песни (Esc — выйти)">Сцена</button><button id="ftClip" class="ft-clipb" hidden title="Включить клип этого трека с YouTube — музыка играет дальше"><svg viewBox="0 0 24 24" width="15" height="15"><path fill="currentColor" d="M8 5.6v12.8c0 .8.9 1.3 1.6.8l9.6-6.4c.6-.4.6-1.2 0-1.6L9.6 4.8C8.9 4.3 8 4.8 8 5.6z"/></svg><span>Открыть клип</span></button><button id="ftShare" title="Картинка трека для сторис и Discord">Поделиться</button></div><div class="ft-clip" id="ftClipBox"></div>
    <div class="ft-in"><div class="ft-left"><div class="ft-glow" id="ftGlow"></div><img class="ft-cover" id="ftCover" alt="">
      <div><div class="ft-t" id="ftT"></div><div class="ft-a" id="ftA"></div></div>
      <div class="ft-prog"><span id="ftCur">0:00</span><div class="pb" id="ftPb"><i id="ftFill"></i></div><span id="ftDur">0:00</span></div>
      <div class="ft-ctrl"><button id="ftShuf" style="background-image:url(img/ic/g-shuffle.svg)" title="Перемешать"></button><button id="ftPrev" style="background-image:url(img/ic/g-prev.svg)" title="Назад"></button>
        <button class="ft-play" id="ftPlay" title="Играть"></button><button id="ftNext" style="background-image:url(img/ic/g-next.svg)" title="Дальше"></button>
        <button id="ftLike" data-ftlike title="В любимое" style="background-image:url(img/ic/g-heartline.svg)"></button></div>
      <div class="ft-spd" id="ftSpd"><button data-sp="slow">Slowed + reverb</button><button data-sp="norm">Обычно</button><button data-sp="fast">Speed up</button></div>
      <div class="ft-vol"><button id="ftMute" title="Без звука"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9v6h4l5 4V5L8 9H4z" fill="currentColor" stroke="none"/><path class="w1" d="M16.5 8.5a5 5 0 0 1 0 7"/><path class="w2" d="M19 6a8.5 8.5 0 0 1 0 12"/><path class="mx" d="M16 9l6 6M22 9l-6 6"/></svg></button><input type="range" id="ftVol" min="0" max="1" step="0.01" aria-label="Громкость"><span id="ftVolV"></span></div></div>
      <div class="ft-right"><div class="ft-lyr" id="ftLyr"></div></div></div>`;
  B.appendChild(ft);
  const $ = id => document.getElementById(id), fmt = s => { s = Math.max(0, Math.floor(s || 0)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
  const FT = { on: false, key: '', lyrKey: '', idx: -2, raf: 0, sm: null };
  function ftOpen() { if (!S.cur) return; ftVolShow(); if (window.ftVzSync) ftVzSync(); FT.on = true; FT.key = ''; FT.lyrKey = ''; ft.classList.remove('out'); ft.classList.add('on'); ftSync(); ftLoop(); setTimeout(() => { if (FT.on && typeof BG !== 'undefined' && BG.cover) BG.cover(true); }, 650); }
  function ftClose() { if (!FT.on) return; FT.on = false; clipOff(); clearTimeout(CL.stopT); CL.stopT = setTimeout(() => { if (!FT.on && PW.clipStop) { PW.clipStop(); CL.prep = ''; CL.ready = false; } }, 30000); if (typeof BG !== 'undefined' && BG.cover) BG.cover(false); ft.classList.add('out'); setTimeout(() => { if (!FT.on) ft.classList.remove('on', 'out'); }, 340); }
  window.ftSpdSync = () => { const m = S.speed || 'norm'; ft.querySelectorAll('[data-sp]').forEach(b => b.classList.toggle('on', b.dataset.sp === m)); };
  ft.addEventListener('click', e => { const b = e.target.closest('[data-sp]'); if (b && window.setSpeed) setSpeed(b.dataset.sp); });
  window.ftSpdSync();
  const VZN = { waves: 'Волны', off: 'Без волн' }, vzKeys = Object.keys(VZN);
  if (!VZN[S.set.ftViz]) { S.set.ftViz = 'waves'; try { saveSet(); } catch {} }   // 3.5.6: сияния в основном плеере больше нет — было «Сияние» → «Волны»
  const vzSync = () => { $('ftVz').textContent = VZN[S.set.ftViz] || 'Волны'; $('ftViz').classList.remove('au'); $('ftViz').style.display = S.set.ftViz === 'off' ? 'none' : ''; };
  $('ftVz').onclick = () => { S.set.ftViz = vzKeys[(vzKeys.indexOf(S.set.ftViz || 'waves') + 1) % vzKeys.length]; saveSet(); vzSync(); };
  $('ftShare').onclick = () => { if (S.cur && window.shareCard) shareCard(S.cur); };
  vzSync(); window.ftVzSync = vzSync;
  // громкость на экране трека — та же, что внизу плеера
  const ftVolSet = v => { v = Math.max(0, Math.min(1, +v || 0)); S.set.vol = v; const d = document.getElementById('vol'); if (d) d.value = v; for (const k in E) try { E[k].vol(v); } catch {} ftVolShow(); clearTimeout(ftVolSet.t); ftVolSet.t = setTimeout(saveSet, 300); };
  const ftVolShow = () => { const v = S.set.vol, r = $('ftVol'); if (document.activeElement !== r) r.value = v; r.style.setProperty('--v', (v * 100) + '%'); $('ftVolV').textContent = Math.round(v * 100);
    const m = $('ftMute'); m.classList.toggle('muted', v === 0); m.classList.toggle('low', v > 0 && v < .5); };
  $('ftVol').addEventListener('input', e => ftVolSet(e.target.value));
  $('ftVol').addEventListener('wheel', e => { e.preventDefault(); ftVolSet(S.set.vol + (e.deltaY < 0 ? .05 : -.05)); }, { passive: false });
  $('ftMute').onclick = () => { if (S.set.vol > 0) { ftVolSet.prev = S.set.vol; ftVolSet(0); } else ftVolSet(ftVolSet.prev || .6); };
  { const d = document.getElementById('vol'); if (d) d.addEventListener('input', () => { if (FT.on) ftVolShow(); }); }
  document.addEventListener('keydown', e => { if (FT.on && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) setTimeout(ftVolShow, 0); });
  ftVolShow();
  /* ---- 3.6.9: клип трека — кнопка «Клип» в большом плеере.
     Клип открывается обычной страницей YouTube в твоём входе (не встраиванием: его запрещают многие лейблы, а 16+/18+ там не идут),
     без звука, в такт с музыкой. Ссылки на клипы ищутся заранее (текущий и следующие треки) и запоминаются. */
  const CL = { cache: {}, on: false, id: '', prep: '', tok: 0, busy: false, last: 0, ready: false, stopT: 0 };
  let CLS = {}; try { CLS = JSON.parse(localStorage.getItem('pw_clips2') || '{}') || {}; } catch {}
  const clipSave = (k, id) => { CLS[k] = id; const ks = Object.keys(CLS); if (ks.length > 900) ks.slice(0, ks.length - 900).forEach(x => delete CLS[x]); try { localStorage.setItem('pw_clips2', JSON.stringify(CLS)); } catch {} };
  const clipCore = x => (typeof normT === 'function' ? normT : y => String(y || '').toLowerCase())(String(x || '').replace(/^[^-–—]{1,60}\s[-–—]\s/, '').replace(/\s*[\(\[].*?[\)\]]/g, ''));
  async function clipFind(t) {
    const k = keyOf(t); if (k in CL.cache) return CL.cache[k];
    if (k in CLS) return (CL.cache[k] = CLS[k]);
    if (!PW.ytClip || t.src === 'file' || t.src === 'radio') return (CL.cache[k] = null);
    const art = String(t.artist || '').replace(/\s*-\s*topic$/i, ''), title = String(t.title || '');
    const p = (async () => {
      let r; try { r = await PW.ytClip(((/youtube|spotify|soundcloud/i.test(art) ? '' : art + ' ') + title).replace(/\s*[\(\[](official|music video|lyric|audio|video|клип)[^\)\]]*[\)\]]/ig, '').slice(0, 110)); } catch { r = null; }
      const items = (r && r.items) || [], own = t.src === 'yt' && E.yt.vid ? E.yt.vid(t) : '';
      const nt = typeof normT === 'function' ? normT : y => String(y || '').toLowerCase(), ss = typeof simStr === 'function' ? simStr : () => 0;
      const tv = [clipCore(title), nt(title), nt(String(title).replace(/\s*[\(\[].*?[\)\]]/g, ''))].filter(Boolean);
      const sim = c => { const cv = [clipCore(c.title), nt(c.title), nt(String(c.title).replace(/\s*[\(\[].*?[\)\]]/g, ''))]; let b = 0; for (const a of tv) for (const x of cv) { b = Math.max(b, ss(a, x)); if (a.length > 3 && x.includes(a)) b = Math.max(b, .9); if (x.length > 4 && a.includes(x)) b = Math.max(b, .8); } return b; };
      const ok = items.map(c => ({ c, v: sim(c) + (c.vt === 'OMV' ? .15 : 0) + (c.id === own ? .3 : 0) + (art && (c.channel + ' ' + c.title).toLowerCase().includes(art.toLowerCase().split(/,|&| x /)[0].trim()) ? .1 : 0) }))
        .filter(x => (x.c.vt === 'OMV' || x.c.id === own ? x.v >= .75 : x.v >= 1.0) && !(t.dur && x.c.dur && (x.c.dur < t.dur - Math.max(12, t.dur * .08) || x.c.dur > t.dur * 1.5 + 40))).sort((a, b) => b.v - a.v);
      return ok.length ? ok[0].c.id : null;
    })();
    CL.cache[k] = p; const id = await p; CL.cache[k] = id; clipSave(k, id); return id;
  }
  const clipOk = () => !!(PW.clipPrep && PW.clipShow && PW.clipSync);
  // 3.6.9: кнопка появляется, только когда клип реально открылся в фоне (загрузился, без ошибки и подходит по длине)
  const CLV = {};   // проверенные клипы: id → true / false
  async function clipTrack(t) {
    const b = $('ftClip'), k = keyOf(t), tok = ++CL.tok; b.hidden = true; b.classList.remove('on', 'pop');
    if (CL.on) { ft.classList.add('clip-wait'); CL.waitAt = performance.now(); PW.clipShow && PW.clipShow(false); }
    const id = await clipFind(t); if (tok !== CL.tok || !S.cur || keyOf(S.cur) !== k) return;
    if (!id || !clipOk()) { if (CL.on) clipOff(); return; }
    CL.prep = id; CL.ready = false; PW.clipPrep(id, S.pos || 0);
    let ok = CLV[id];
    for (let n = 0; ok === undefined && n < 30; n++) {   // до 15 с ждём, пока клип загрузится в фоне
      await new Promise(r => setTimeout(r, 500)); if (tok !== CL.tok || !FT.on) return;
      let r; try { r = await PW.clipSync({ t: S.pos || 0, playing: false, rate: 1 }); } catch { r = null; }
      if (!r) continue;
      if (r.err) ok = false;
      else if (r.ready) ok = !(t.dur && r.dur && r.dur < t.dur - Math.max(12, t.dur * .08));   // клип заметно короче трека — не предлагаем
    }
    if (ok === undefined) ok = false;
    CLV[id] = ok; if (tok !== CL.tok) return;
    if (!ok) { CL.cache[k] = null; clipSave(k, null); CL.prep = ''; if (typeof logE === 'function') logE('clip', 'клип не подошёл', id); if (CL.on) clipOff(); return; }
    CL.ready = true; b.hidden = false; b.classList.toggle('on', CL.on); b.classList.add('pop');
    if (CL.on) { CL.id = id; ft.classList.add('clip-wait'); CL.waitAt = performance.now(); }
    // заранее находим клипы следующих треков очереди — чтобы кнопка появлялась сразу
    setTimeout(async () => { for (const n of (S.queue || []).slice(S.qi + 1, S.qi + 3)) { if (!FT.on) return; try { await clipFind(n); } catch {} } }, 1500);
  }
  // окно клипа всегда между кнопками сверху и названием снизу — ничего не перекрывает
  function clipFit() {
    const box = $('ftClipBox'), tools = ft.querySelector('.ft-tools').getBoundingClientRect(), left = ft.querySelector('.ft-left'), tt = $('ftT').getBoundingClientRect();
    const top = Math.max(tools.bottom, 62) + 30, bottom = (tt.top || innerHeight - 300) - 16, availH = Math.max(120, bottom - top), w = Math.min(innerWidth * .92, availH * 16 / 9), h = w * 9 / 16;
    box.style.setProperty('top', Math.round(top + (availH - h) / 2) + 'px', 'important'); box.style.setProperty('left', Math.round((innerWidth - w) / 2) + 'px', 'important'); box.style.setProperty('transform', 'none', 'important'); box.style.setProperty('height', Math.round(h) + 'px', 'important'); box.style.setProperty('width', Math.round(w) + 'px', 'important');
  }
  const clipRect = () => { clipFit(); const r = $('ftClipBox').getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height }; };
  addEventListener('resize', () => { if (CL.on) { clipFit(); if (CL.ready && !ft.classList.contains('clip-wait')) PW.clipShow(true, clipRect()); } });
  function clipOn() { const id = CL.cache[keyOf(S.cur || {})]; if (!id || typeof id !== 'string' || !clipOk()) return;
    CL.on = true; CL.id = id; clearTimeout(CL.stopT); ft.classList.add('clip', 'clip-wait'); CL.waitAt = performance.now(); requestAnimationFrame(clipFit); const b = $('ftClip'); b.classList.add('on'); b.querySelector('span').textContent = 'Вернуть назад';
    if (CL.prep !== id) { CL.prep = id; CL.ready = false; PW.clipPrep(id, S.pos || 0); } clipSync(true); }
  function clipOff() { CL.on = false; ft.classList.remove('clip', 'clip-wait'); const b = $('ftClip'); b.classList.remove('on'); b.querySelector('span').textContent = 'Открыть клип'; if (PW.clipShow) PW.clipShow(false); }
  $('ftClip').onclick = () => CL.on ? clipOff() : clipOn();
  new ResizeObserver(() => { if (CL.on && CL.ready) PW.clipShow(true, clipRect()); }).observe($('ftClipBox'));
  // держим клип в такт: в режиме клипа — постоянно, в фоне (заранее загружен) — раз в 2 с стоит на паузе в нужном месте
  async function clipSync(force) {
    if (!clipOk() || !CL.prep || CL.busy) return;
    const now = performance.now(); if (!CL.on && !force && now - CL.last < 2000) return; CL.last = now;
    CL.busy = true; let r; try { const t0 = performance.now(); r = await PW.clipSync({ t: (window.lyrPos ? lyrPos() : S.pos || 0) + .03, playing: CL.on && S.playing, rate: { slow: .82, fast: 1.22 }[S.speed] || 1 }); } catch { r = null; } finally { CL.busy = false; }
    if (!r) return;
    if (r.err) { if (typeof logE === 'function') logE('clip', 'YouTube не показал клип', CL.prep, r.err); const k = keyOf(S.cur || {}); CL.cache[k] = null; clipSave(k, null); CL.prep = ''; $('ftClip').hidden = true;
      if (CL.on) { clipOff(); if (typeof toast === 'function') toast('YouTube не показал этот клип: ' + r.err.split('\n')[0], true); } return; }
    if (r.ended && CL.on) { clipOff(); return; }
    if (CL.on && !r.ready && ft.classList.contains('clip-wait') && performance.now() - (CL.waitAt || 0) > 12000) { const k = keyOf(S.cur || {}); CL.cache[k] = null; clipSave(k, null); CL.prep = ''; clipOff(); $('ftClip').hidden = true; if (typeof logE === 'function') logE('clip', 'клип не загрузился за 12 с'); if (typeof toast === 'function') toast('Клип не загрузился — вернул обложку', true); return; }   // клип короче трека — дальше снова обложка и волны
    if (r.ready && !CL.ready) CL.ready = true;
    if (CL.on && CL.ready && ft.classList.contains('clip-wait')) { ft.classList.remove('clip-wait'); PW.clipShow(true, clipRect()); }
  }
  window.trackScreen = ftOpen; window.flSyncTc = () => syncTc();
  function ftSync() {
    const t = S.cur; if (!t) return ftClose();
    const k = keyOf(t);
    if (k !== FT.key) {
      FT.key = k; const cv = t.cover ? t.cover.replace('-large.', '-t500x500.') : 'img/cover.svg';
      $('ftCover').src = cv; ftBgPaint(cv); $('ftGlow').style.backgroundImage = `url("${cv}")`;
      $('ftT').textContent = t.title || ''; $('ftT').title = t.title || ''; $('ftA').textContent = t.artist || '';
      $('ftCover').style.animation = 'none'; void $('ftCover').offsetWidth; $('ftCover').style.animation = '';
      clipTrack(t);
    }
    const liked = isLiked(t); const lb = $('ftLike'); lb.classList.toggle('on', liked); lb.style.backgroundImage = liked ? 'none' : 'url(img/ic/g-heartline.svg)';
    lb.innerHTML = liked ? '<span style="position:absolute;inset:18%;background:rgb(var(--tc));-webkit-mask:url(img/ic/g-heart.svg) center/contain no-repeat;filter:drop-shadow(0 0 8px rgb(var(--tc)))"></span>' : ''; lb.style.position = 'relative';
    // текст
    const lk = LYR.key + ':' + LYR.state;
    if (lk !== FT.lyrKey) {
      FT.lyrKey = lk; FT.idx = -2; const box = $('ftLyr');
      if (LYR.key === k && LYR.state === 'ok' && LYR.lines) box.innerHTML = LYR.lines.map((l, i) => `<p data-i="${i}" data-t="${l.t}">${esc(l.text || '♪')}</p>`).join('');
      else if (LYR.key === k && LYR.state === 'plain') box.innerHTML = LYR.plain.split(/\r?\n/).map(x => `<p class="past">${esc(x)}</p>`).join('');
      else box.innerHTML = '';
      // текста нет (или ещё ищется) — правой колонки нет, трек по центру экрана
      ft.classList.toggle('nolyr', !(LYR.key === k && (LYR.state === 'ok' || LYR.state === 'plain')));
    }
  }
  function ftLyrTick() {
    if (LYR.state !== 'ok' || !LYR.lines || LYR.key !== FT.key) return;
    const p = window.lyrPos ? lyrPos() : S.pos + .25; let i = -1; for (let k = 0; k < LYR.lines.length && LYR.lines[k].t <= p; k++) i = k;
    if (i === FT.idx) return; FT.idx = i; const box = $('ftLyr');
    box.querySelectorAll('p').forEach(x => { const n = +x.dataset.i; x.classList.toggle('on', n === i); x.classList.toggle('past', n < i); });
    const cur = box.querySelector(`[data-i="${i}"]`); if (!cur) return;
    const top = cur.offsetTop - box.clientHeight * .32; box.scrollTo({ top, behavior: Math.abs(box.scrollTop - top) > box.clientHeight ? 'auto' : 'smooth' });
  }
  let last = 0, lastSync = 0;
  // размытый фон из обложки рисуем ОДИН раз в маленькую картинку — видеокарта потом только растягивает её (раньше размывала каждый кадр)
  // 3.5.8: фон экрана трека — обычная КАРТИНКА, а не живой canvas с анимацией. На части видеокарт canvas под анимацией
  // моргал (то появлялся, то пропадал за кадр) — отсюда «мерцания» и голубые/белые вспышки по фону. Картинка не моргает.
  let bgUrl = '';
  function ftBgPaint(url) {
    const c = $('ftBg'), x = c.getContext('2d'), el = $('ftBgI');
    const fallback = () => { if ($('ftCover').getAttribute('src') !== url) return; el.classList.add('css'); el.style.backgroundImage = `url("${url}")`; };   // обложка без CORS — размываем стилем (статично)
    const draw = im => {
      const W = c.width, H = c.height, k = Math.max(W / im.width, H / im.height), w = im.width * k, h = im.height * k;
      x.clearRect(0, 0, W, H); const bl = Math.round(W / 192 * 7); x.filter = `blur(${bl}px) saturate(1.6) brightness(.55)`; x.drawImage(im, (W - w) / 2 - bl * 1.2, (H - h) / 2 - bl * 1.2, w + bl * 2.4, h + bl * 2.4); x.filter = 'none';
      try { c.toBlob(b => { if (!b || $('ftCover').getAttribute('src') !== url) return; const u = URL.createObjectURL(b); el.classList.remove('css'); el.style.backgroundImage = `url("${u}")`; if (bgUrl) setTimeout(URL.revokeObjectURL.bind(URL, bgUrl), 2000); bgUrl = u; }, 'image/jpeg', .92); } catch { fallback(); }
    };
    const im = new Image(); im.crossOrigin = 'anonymous';
    im.onload = () => { if ($('ftCover').getAttribute('src') === url) draw(im); };
    im.onerror = () => fallback();
    if (/^img\//.test(url)) im.removeAttribute('crossorigin');
    im.src = url;
  }
  function ftLoop(ts = 0) {
    if (!FT.on) { FT.raf = 0; return; } FT.raf = requestAnimationFrame(ftLoop);
    if (document.hidden || ts - last < 33) return; last = ts;
    if (ts - lastSync > 300) { lastSync = ts; ftSync(); }
    if (CL.on && ts - (CL.syncTs || 0) > 200) { CL.syncTs = ts; clipSync(); } else if (!CL.on && ts - lastSync < 40) clipSync();
    if (!FT.drag) { $('ftCur').textContent = fmt(S.pos); $('ftFill').style.width = (S.dur ? Math.min(100, S.pos / S.dur * 100) : 0) + '%'; } $('ftDur').textContent = fmt(S.dur);
    ftLyrTick();
    // визуализатор снизу: несколько светящихся волн (как неоновые эквалайзеры)
    const cv = $('ftViz'), W = cv.clientWidth, Hh = cv.clientHeight; if (!W || S.set.ftViz === 'off') return;   // 3.5.7: волны как в 3.4.0 (без вспышек под бит)
    const k = Math.min(devicePixelRatio || 1, 2); if (cv.width !== Math.round(W * k)) { cv.width = Math.round(W * k); cv.height = Math.round(Hh * k); }
    const x = cv.getContext('2d'); x.setTransform(k, 0, 0, k, 0, 0); x.clearRect(0, 0, W, Hh);
    const N = 96; if (!FT.sm || FT.sm.length !== N) FT.sm = new Float32Array(N); let data = window.VIZ && window.VIZ(), ph = ts / 1000;
    if (data) { let mx = 0; for (let j = 0; j < data.length; j += 8) if (data[j] > mx) mx = data[j]; if (mx < 8) data = null; }   // анализатор молчит (трек через плеер SoundCloud) — рисуем живую волну сами
    for (let i = 0; i < N; i++) {
      const v = data ? data[Math.floor(Math.pow(i / N, 1.4) * data.length * .6)] / 255 : S.playing ? .35 + .35 * Math.abs(Math.sin(ph * 1.3 + i * .17) * Math.sin(ph * .5 + i * .055)) : .05;
      FT.sm[i] += (v - FT.sm[i]) * .2;
    }
    const tc = (getComputedStyle(H).getPropertyValue('--tc').trim() || '255,255,255');
    // плавная огибающая: косинусная интерполяция между частотами, точка каждые 2px, кривые Безье через середины
    const env = t => { const f = t * (N - 1), i0 = Math.floor(f), i1 = Math.min(N - 1, i0 + 1), m = (1 - Math.cos((f - i0) * Math.PI)) / 2; return FT.sm[i0] * (1 - m) + FT.sm[i1] * m; };
    const lines = [[1, 1, 2.8, .95], [.85, 1.45, 2, .7], [.68, 2, 1.5, .5], [.5, 2.7, 1.2, .38], [.34, 3.5, 1, .28]];
    x.globalCompositeOperation = 'lighter'; x.lineJoin = 'round'; x.lineCap = 'round';
    const step = 2, mid = Hh * .68;
    for (const [amp, fr, lw, al] of lines) {
      const pts = [];
      for (let px = 0; px <= W + step; px += step) {
        const t = Math.min(1, px / W), win = Math.pow(Math.sin(Math.PI * t), 1.4);
        pts.push([px, mid + Math.sin(t * Math.PI * 2 * fr + ph * (1.1 + fr * .35)) * (.08 + env(t)) * Hh * .55 * amp * win]);
      }
      x.beginPath(); x.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length - 1; i++) { const mx = (pts[i][0] + pts[i + 1][0]) / 2, my = (pts[i][1] + pts[i + 1][1]) / 2; x.quadraticCurveTo(pts[i][0], pts[i][1], mx, my); }
      x.strokeStyle = `rgba(${tc},${al})`; x.lineWidth = lw; x.shadowColor = `rgba(${tc},.9)`; x.shadowBlur = 14; x.stroke();
      if (amp === 1) {   // мягкое свечение-заливка под главной волной
        x.lineTo(W, Hh); x.lineTo(0, Hh); x.closePath(); const g = x.createLinearGradient(0, mid - Hh * .3, 0, Hh); g.addColorStop(0, `rgba(${tc},.16)`); g.addColorStop(1, `rgba(${tc},0)`); x.shadowBlur = 0; x.fillStyle = g; x.fill();
      }
    }
    x.globalCompositeOperation = 'source-over'; x.shadowBlur = 0;
  }
  $('ftClose').onclick = ftClose;
  $('ftScene').onclick = () => window.sceneToggle && sceneToggle(true);
  $('ftPlay').onclick = () => toggle(); $('ftNext').onclick = () => next(); $('ftPrev').onclick = () => prev();
  $('ftShuf').onclick = () => document.getElementById('bShuf').click();
  $('ftLike').onclick = () => { if (S.cur) { toggleLike(S.cur); FT.lyrKey = FT.lyrKey; ftSync(); } };
  // 3.6.9: кружок на полосе — тянешь, трек перематывается (как внизу плеера)
  { const pb = $('ftPb'); let drag = false;
    const at = e => { const r = pb.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)); };
    const show = k => { $('ftFill').style.width = (k * 100) + '%'; $('ftCur').textContent = fmt(k * (S.dur || 0)); };
    pb.addEventListener('pointerdown', e => { if (e.button || !S.dur) return; drag = FT.drag = true; pb.classList.add('drag'); pb.setPointerCapture(e.pointerId); show(at(e)); e.preventDefault(); });
    pb.addEventListener('pointermove', e => { if (drag) show(at(e)); });
    const up = e => { if (!drag) return; drag = FT.drag = false; pb.classList.remove('drag'); const k = at(e); if (S.dur && S.engine && E[S.engine].seek) E[S.engine].seek(k * S.dur); };
    pb.addEventListener('pointerup', up); pb.addEventListener('pointercancel', () => { drag = FT.drag = false; pb.classList.remove('drag'); }); }
  $('ftLyr').onclick = e => { const p = e.target.closest('[data-t]'); if (p && S.engine && E[S.engine].seek) E[S.engine].seek(+p.dataset.t); };
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && FT.on) { e.preventDefault(); ftClose(); } });
  // открыть: обложка или название в плеере снизу, обложка в правой панели
  document.addEventListener('click', e => { if (e.target.closest('.ns-cover')) ftOpen(); });
})();

/* звезда в шапке крутится под музыку: громче бит — быстрее и чуть крупнее; пауза — плавно останавливается */
(function () {
  const star = document.querySelector('.tb-logo img:not(.tb-word)'); if (!star) return;
  return;   // 3.1: звезда больше не крутится — стоит на месте и мягко светится цветом трека (см. fleam.css)
  if (typeof BG !== 'undefined' && BG.soft) return;   // без видеокарты (программная отрисовка) — не крутим, чтобы не грузить процессор
  let ang = 0, spd = 0, e = 0, last = 0, raf = 0, drawn = 0;
  star.style.willChange = 'transform';   // отдельный слой: поворот считает видеокарта, без перерисовки шапки
  function loop(ts) {
    raf = 0;
    if (ts - drawn < 1000 / (S.set.lite ? 20 : 60)) { raf = requestAnimationFrame(loop); return; }
    drawn = ts; const dt = Math.min(.08, (ts - (last || ts)) / 1000); last = ts;
    let target = 0;
    if (S.playing) {
      let d = window.VIZ && window.VIZ(), en = 0;
      if (d) { let sm = 0, mx = 0; for (let i = 0; i < 24; i++) { sm += d[i]; if (d[i] > mx) mx = d[i]; } en = mx < 8 ? -1 : sm / (24 * 255); }
      else en = -1;
      if (en < 0) { const t = ts / 1000; en = .35 + .35 * Math.pow(Math.max(0, Math.sin(t * Math.PI * 2.1)), 6); }   // нет данных — ровный «бит» ~126 BPM
      e += (en - e) * (en > e ? .45 : .08);
      target = 30 + e * 420;
    } else e += (0 - e) * .08;
    spd += (target - spd) * .08; ang = (ang + spd * dt) % 360;
    star.style.setProperty('transform', `rotate(${ang.toFixed(2)}deg) scale(${(1 + e * .16).toFixed(3)})`, 'important');
    if (spd > .5 || e > .01 || S.playing) raf = requestAnimationFrame(loop); else last = 0;
  }
  const kick = () => { if (!raf && !document.hidden) raf = requestAnimationFrame(loop); };
  new MutationObserver(kick).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  document.addEventListener('visibilitychange', () => { if (document.hidden && raf) { cancelAnimationFrame(raf); raf = 0; last = 0; } else kick(); });
  kick();
})();
