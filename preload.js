const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('shershaAPI', {
  fetchYouTubeStreams: (id) => ipcRenderer.invoke('yt-streams', id),
  startDownload: (opts) => ipcRenderer.invoke('start-download', opts),
  pauseDownload: (id) => ipcRenderer.invoke('pause-download', id),
  resumeDownload: (id) => ipcRenderer.invoke('resume-download', id),
  openFile: (p) => ipcRenderer.invoke('open-file', p),
  openDownloadsFolder: () => ipcRenderer.invoke('open-downloads-folder'),
  getSettings: () => ipcRenderer.invoke('get-settings'),
  updateSettings: (s) => ipcRenderer.invoke('update-settings', s),
  shredData: () => ipcRenderer.invoke('shred-data'),
  printPdf: (title) => ipcRenderer.invoke('print-pdf', title),
  onStats: (cb) => ipcRenderer.on('stats-update', (_, d) => cb(d)),
  onDownloads: (cb) => ipcRenderer.on('downloads-update', (_, d) => cb(d)),
  onOpenNewTab: (cb) => ipcRenderer.on('open-new-tab', (_, url) => cb(url))
});
