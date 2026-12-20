// мини-плеер / виджет: получает «что играет», шлёт кнопки, меняет свой размер и спрашивает у FLEAM очередь, поиск и текст
const { contextBridge, ipcRenderer } = require('electron');
let rid = 0; const wait = new Map();
ipcRenderer.on('mini:res', (_, id, data) => { const f = wait.get(id); if (f) { wait.delete(id); f(data); } });
contextBridge.exposeInMainWorld('mini', {
  onState: cb => ipcRenderer.on('mini:state', (_, s) => cb(s)),
  cmd: c => ipcRenderer.send('mini:cmd', String(c)),
  resize: (w, h, anchor) => ipcRenderer.send('mini:resize', +w || 0, +h || 0, String(anchor || '')),
  panel: open => ipcRenderer.send('mini:panel', !!open),
  mode: m => ipcRenderer.send('mini:mode', String(m)),
  wall: () => ipcRenderer.send('mini:wall?'),
  req: (type, arg) => new Promise(res => { const id = ++rid; wait.set(id, res); ipcRenderer.send('mini:req', id, String(type), arg); setTimeout(() => { if (wait.has(id)) { wait.delete(id); res(null); } }, 9000); }),
  onViz: cb => ipcRenderer.on('mini:viz', (_, a) => cb(a)),
  onEdge: cb => ipcRenderer.on('mini:edge', (_, e) => cb(e)),
  onWall: cb => ipcRenderer.on('mini:wall', (_, w) => cb(w)),
  onMode: cb => ipcRenderer.on('mini:mode', (_, m) => cb(m)),
  look: o => ipcRenderer.send('mini:look', o || {}),
  onDrag: cb => ipcRenderer.on('mini:drag', (_, d) => cb(d)),
  onLook: cb => ipcRenderer.on('mini:look', (_, o) => cb(o)),
  onSceneWall: cb => ipcRenderer.on('scene:wall', (_, u) => cb(u)),
  onSceneIn: cb => ipcRenderer.on('scene:in', () => cb()),
  onSceneOut: cb => ipcRenderer.on('scene:out', () => cb()),
});
