const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('jellyflowDesktop', {
  isElectron: true,
  platform: process.platform,
  download: (url, filename) =>
    ipcRenderer.invoke('jellyflow:download', { url, filename }),
  credentials: {
    load: () => ipcRenderer.invoke('jellyflow:credentials:load'),
    save: (payload) => ipcRenderer.invoke('jellyflow:credentials:save', payload),
    clear: () => ipcRenderer.invoke('jellyflow:credentials:clear'),
  },
});
