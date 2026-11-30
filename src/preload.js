'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('weightWidget', {
  send: (action, value) => ipcRenderer.send('weight-ui', action, value),
  edit: (key, value) => ipcRenderer.invoke('weight-edit', key, value),
  subscribe: (receive) => ipcRenderer.on('weight-state', (_event, state) => receive(state)),
});
contextBridge.exposeInMainWorld('widget', {
  ui: (action, value) => ipcRenderer.send('ui', action, value),
  onFeed: (receive) => ipcRenderer.on('weight-state', (_event, state) => receive(state)),
});
