const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('waypointDesktop', {
  chooseFolder: path => ipcRenderer.invoke('waypoint:choose-folder', path),
  settings: () => ipcRenderer.invoke('waypoint:settings'),
  apply: id => ipcRenderer.invoke('waypoint:apply', id)
});
ipcRenderer.on('waypoint:settings-changed', () => window.dispatchEvent(new Event('waypoint:settings-changed')));
ipcRenderer.on('waypoint:navigate', (_event, route) => {
  if (['/tasks', '/inbox', '/settings', '/help'].includes(route)) {
    window.dispatchEvent(new CustomEvent('waypoint:navigate', { detail: route }));
  }
});
