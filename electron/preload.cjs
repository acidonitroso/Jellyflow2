const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('jellyflowDesktop', {
  isElectron: true,
  platform: process.platform,
  credentials: {
    load: () => ipcRenderer.invoke('jellyflow:credentials:load'),
    save: (payload) => ipcRenderer.invoke('jellyflow:credentials:save', payload),
    clear: () => ipcRenderer.invoke('jellyflow:credentials:clear'),
  },
});
