// Small bridge so the page knows it runs inside the desktop app, and hides
// the download link there.
const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('abyssDesktop', Object.freeze({
  desktop: true,
  platform: process.platform,
  electron: process.versions.electron,
}));
