/* FLEAM на Android: тот же интерфейс, а вместо Electron — мост к Java (RythmNative).
   На компьютере этот файл ничего не делает. */
'use strict';
(() => {
  if (!window.RythmNative) return;
  document.documentElement.classList.add('android', 'mobile');
  // первый запуск на телефоне — бережём батарею: фон полегче
  try { if (!localStorage.getItem('pw_set')) localStorage.setItem('pw_set', JSON.stringify({ bgQuality: .5, bgFps: 20, blur: 14, theme: 'rythm' })); } catch {}
  let seq = 0; const wait = new Map(), ev = {};
  window.__nativeCb = (id, res) => { const f = wait.get(id); if (f) { wait.delete(id); f(res); } };
  window.__nativeEvt = (name, ...a) => (ev[name] || []).forEach(f => { try { f(...a); } catch (e) { console.error(e); } });
  const call = (m, ...args) => new Promise(res => { const id = 'c' + (++seq); wait.set(id, res); RythmNative.call(id, m, JSON.stringify(args)); });
  const on = (n, f) => (ev[n] = ev[n] || []).push(f);
  window.pw = {
    config: () => call('config'),
    open: url => call('open', url),
    ghStart: cid => call('ghStart', cid), ghPoll: (cid, code) => call('ghPoll', cid, code),
    ghToken: t => call('ghToken', t), ghLogout: () => call('ghLogout'), ghHas: () => call('ghHas'),
    gh: (method, path, body) => call('gh', method, path, body === undefined ? null : body),
    zoom: () => {}, overlay: () => {},
    site: (key, q) => call('site', key, q || ''), siteLogout: key => call('siteLogout', key),
    discord: async () => ({ error: 'nodiscord' }),
    scSync: () => call('scSync'), onScSync: cb => on('scSync', cb),
    scBrowse: q => call('site', 'sc', q || ''), onScAdd: cb => on('scAdd', cb),
    scOembed: url => call('scOembed', url),
  };
  // кнопки в шторке уведомлений → плеер
  on('media', cmd => { if (typeof S === 'undefined' || !S.cur && cmd !== 'toggle') return; if (cmd === 'toggle') toggle(); else if (cmd === 'next') next(); else if (cmd === 'prev') prev(); });
  // что играет → уведомление с управлением (работает и при выключенном экране)
  let lastKey = '';
  setInterval(() => {
    if (typeof S === 'undefined') return;
    const t = S.cur, key = t ? t.src + t.id + '|' + t.title + '|' + S.playing : '';
    if (key === lastKey) return; lastKey = key;
    RythmNative.call('x', 'playback', JSON.stringify([t ? { title: t.title || '', artist: t.artist || '', cover: /^https:/.test(t.cover || '') ? t.cover : '', playing: !!S.playing } : null]));
  }, 700);
  // кнопка «Назад» на телефоне
  window.__back = () => {
    const b = document.body;
    if (document.getElementById('tpop') && document.getElementById('tpop').classList.contains('on')) { document.getElementById('tpop').classList.remove('on'); return true; }
    if (document.getElementById('modal') && document.getElementById('modal').classList.contains('on')) { typeof closeModal === 'function' && closeModal(); return true; }
    if (document.querySelector('.menu.on')) { document.querySelector('.menu.on').classList.remove('on'); return true; }
    if (b.classList.contains('np-open')) { typeof npOpen === 'function' && npOpen(false); return true; }
    if (b.classList.contains('drawer')) { b.classList.remove('drawer'); return true; }
    if (b.classList.contains('q-open')) { b.classList.remove('q-open'); return true; }
    if (typeof S !== 'undefined' && S.page !== 'home') { go('home'); return true; }
    return false;
  };
})();
// мобильная раскладка (и на Android, и в узком окне): меню-«шторка», нижние вкладки
(() => {
  const b = document.body, mm = document.getElementById('mMenu');
  if (mm) mm.onclick = () => b.classList.toggle('drawer');
  document.addEventListener('click', e => {
    if (e.target.closest('.side [data-go], .side-pls a, .acc .gear')) b.classList.remove('drawer');
    if (b.classList.contains('drawer') && !e.target.closest('.side, #mMenu')) b.classList.remove('drawer');
    const t = e.target.closest('.tabbar [data-tab]');
    if (t) { if (t.dataset.tab === 'more') b.classList.toggle('drawer'); else { b.classList.remove('drawer'); go(t.dataset.tab); } }
  });
  // подсветка текущей вкладки
  setInterval(() => {
    if (typeof S === 'undefined') return;
    document.querySelectorAll('.tabbar [data-tab]').forEach(x => x.classList.toggle('on', x.dataset.tab === S.page || (x.dataset.tab === 'more' && b.classList.contains('drawer'))));
  }, 300);
})();
