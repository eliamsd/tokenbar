'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('tokenbar', {
  get: () => ipcRenderer.invoke('usage:get'),
  onUpdate: (cb) => {
    const h = (_e, p) => cb(p);
    ipcRenderer.on('usage:update', h);
    return () => ipcRenderer.removeListener('usage:update', h);
  },
  setExpanded: (v) => ipcRenderer.invoke('ui:setExpanded', !!v),
  setSettings: (s) => ipcRenderer.invoke('settings:set', s),
  openMenu: () => ipcRenderer.send('ui:menu'),
});
