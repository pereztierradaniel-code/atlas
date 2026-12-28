// Puente minimo y seguro entre la pantalla de Atlas y el proceso principal de Electron.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('atlasShell', {
  isShell: true,
  apps: () => ipcRenderer.invoke('atlas:apps'),
  search: (query) => ipcRenderer.invoke('atlas:search', String(query ?? '')),
  launch: (id) => ipcRenderer.invoke('atlas:launch', String(id ?? '')),
  icon: (id) => ipcRenderer.invoke('atlas:icon', String(id ?? '')),
  openOS: () => ipcRenderer.invoke('atlas:openOS'),
  openNote: (nota) => ipcRenderer.invoke('atlas:openNote', String(nota ?? '')),
  closeOS: () => ipcRenderer.invoke('atlas:closeOS'),
  openOffice: (piso) => ipcRenderer.invoke('atlas:openOffice', Number.isInteger(piso) ? piso : null),
  openTerminals: () => ipcRenderer.invoke('atlas:openTerminals'),
  backToAtlas: () => ipcRenderer.invoke('atlas:backToAtlas'),
  // Vista previa de Terminales (ventana flotante).
  openPreview: (url) => ipcRenderer.invoke('atlas:openPreview', String(url ?? '')),
  previewDisplays: () => ipcRenderer.invoke('atlas:previewDisplays'),
  movePreview: (id) => ipcRenderer.invoke('atlas:movePreview', Number.isInteger(id) ? id : null),
  previewOnTop: (activo) => ipcRenderer.invoke('atlas:previewOnTop', activo === true),
  previewState: () => ipcRenderer.invoke('atlas:previewState'),
  closePreview: () => ipcRenderer.invoke('atlas:closePreview'),
  hide: () => ipcRenderer.invoke('atlas:hide'),
  quit: () => ipcRenderer.invoke('atlas:quit'),
});
