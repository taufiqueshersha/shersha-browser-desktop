const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('shershaAPI', {
  fetchYouTubeStreams: (id) => ipcRenderer.invoke('yt-streams', id),
  getDetectedMedia: (wcId) => ipcRenderer.invoke('get-detected-media', wcId),
  clearDetectedMedia: (wcId) => ipcRenderer.invoke('clear-detected-media', wcId),
  reportDetectedMedia: (payload) => ipcRenderer.invoke('report-detected-media', payload),
  copyText: (txt) => ipcRenderer.invoke('copy-text', txt),
  startDownload: (opts) => ipcRenderer.invoke('start-download', opts),
  pauseDownload: (id) => ipcRenderer.invoke('pause-download', id),
  resumeDownload: (id) => ipcRenderer.invoke('resume-download', id),
  clearCompletedDownloads: () => ipcRenderer.invoke('clear-completed-downloads'),
  openFile: (p) => ipcRenderer.invoke('open-file', p),
  openDownloadsFolder: () => ipcRenderer.invoke('open-downloads-folder'),
  getSettings: () => ipcRenderer.invoke('get-settings'),
  updateSettings: (s) => ipcRenderer.invoke('update-settings', s),
  shredData: () => ipcRenderer.invoke('shred-data'),
  printPdf: (title) => ipcRenderer.invoke('print-pdf', title),
  onStats: (cb) => ipcRenderer.on('stats-update', (_, d) => cb(d)),
  onDownloads: (cb) => ipcRenderer.on('downloads-update', (_, d) => cb(d)),
  onMediaDetected: (cb) => ipcRenderer.on('media-detected', (_, d) => cb(d)),
  onOpenNewTab: (cb) => ipcRenderer.on('open-new-tab', (_, url) => cb(url))
});
