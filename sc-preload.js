// Окна SoundCloud/YouTube: единственное, что они умеют, — передать ссылку трека или плейлиста в FLEAM.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('rythm', { add: (url, mode, title) => ipcRenderer.send('sc:add', String(url), String(mode || ''), String(title || '')) });

// страница входа Google: для самой страницы окно выглядит как обычный Firefox (иначе Google пишет «браузер небезопасен»)
const { webFrame } = require('electron');
try {
  if (/^(accounts\.google\.com|accounts\.youtube\.com)$/.test(location.hostname)) webFrame.executeJavaScript(`(() => { try {
    const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0';
    const def = (k, v) => Object.defineProperty(Navigator.prototype, k, { get: () => v, configurable: true });
    def('userAgent', ua); def('appVersion', '5.0 (Windows)'); def('vendor', ''); def('userAgentData', undefined); def('webdriver', false);
    delete window.chrome;
  } catch (e) {} })()`);
} catch {}

// скрытый плеер YouTube: отдаёт спектр звука (64 числа) для визуализации FLEAM — принимается только от своего скрытого окна
try {
  if (/(^|\.)youtube\.com$/.test(location.hostname)) { let last = 0;
    contextBridge.exposeInMainWorld('__fleamVizSend', a => { const n = Date.now(); if (n - last < 25) return; last = n;
      if (!Array.isArray(a) || a.length !== 64) return; ipcRenderer.send('yt:viz', a.map(v => Math.max(0, Math.min(255, v | 0)))); }); }
} catch {}
