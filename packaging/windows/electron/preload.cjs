const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('kasSekolahDesktop', {
  isDesktop: true,
  printReceipt: (options) => ipcRenderer.invoke('ks:print-silent', options),
  getAppInfo: () => ipcRenderer.invoke('ks:get-app-info'),
});
