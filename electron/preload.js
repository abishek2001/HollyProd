const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('hollyprod', {
  getConfig: () => ipcRenderer.invoke('app:get-config'),
  platform: process.platform,
  isElectron: true,
});
