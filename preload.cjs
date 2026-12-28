// The few things the page may ask of the laptop.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('desk', {
  call: (name, ...a) => ipcRenderer.invoke('call', name, ...a),
  live: m => ipcRenderer.send('live', m),
  on: fn => ipcRenderer.on('event', (_e, name, data) => fn(name, data)),
});
