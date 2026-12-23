const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('shershaAPI', {
  fetchYouTubeStreams: (id) => ipcRenderer.invoke('yt-streams', id),
  getDetectedMedia: (wcId) => ipcRenderer.invoke('get-detected-media', wcId),
  clearDetectedMedia: (wcId) => ipcRenderer.invoke('clear-detected-media', wcId),
  reportDetectedMedia: (payload) => ipcRenderer.invoke('report-detected-media', payload),
  copyText: (txt) => ipcRenderer.invoke('copy-text', txt),
  getClipboardUrl: () => ipcRenderer.invoke('get-clipboard-url'),
  startDownload: (opts) => ipcRenderer.invoke('start-download', opts),
  pauseDownload: (id) => ipcRenderer.invoke('pause-download', id),
  resumeDownload: (id) => ipcRenderer.invoke('resume-download', id),
  pauseAllDownloads: () => ipcRenderer.invoke('pause-all-downloads'),
  resumeAllDownloads: () => ipcRenderer.invoke('resume-all-downloads'),
  refreshDownloadLink: (id, newUrl) => ipcRenderer.invoke('refresh-download-link', { id, newUrl }),
  listDownloads: () => ipcRenderer.invoke('list-downloads'),
  clearCompletedDownloads: () => ipcRenderer.invoke('clear-completed-downloads'),
  openFile: (p) => ipcRenderer.invoke('open-file', p),
  openDownloadsFolder: () => ipcRenderer.invoke('open-downloads-folder'),
  openExternal: (url) => ipcRenderer.invoke('open-external', url),
  saveCompressedFile: (payload) => ipcRenderer.invoke('save-compressed-file', payload),
  getSettings: () => ipcRenderer.invoke('get-settings'),
  updateSettings: (s) => ipcRenderer.invoke('update-settings', s),
  shredData: () => ipcRenderer.invoke('shred-data'),
  printPdf: (title) => ipcRenderer.invoke('print-pdf', title),
  getAppVersion: () => ipcRenderer.invoke('get-app-version'),
  checkForUpdates: () => ipcRenderer.invoke('check-for-updates'),
  downloadAndInstallUpdate: (payload) => ipcRenderer.invoke('download-and-install-update', payload),
  // Vault
  vaultGetState: () => ipcRenderer.invoke('vault-get-state'),
  vaultSetPin: (pin) => ipcRenderer.invoke('vault-set-pin', pin),
  vaultVerifyPin: (pin) => ipcRenderer.invoke('vault-verify-pin', pin),
  vaultLock: () => ipcRenderer.invoke('vault-lock'),
  vaultAddHistory: (entry) => ipcRenderer.invoke('vault-add-history', entry),
  vaultGetHistory: () => ipcRenderer.invoke('vault-get-history'),
  vaultClearHistory: () => ipcRenderer.invoke('vault-clear-history'),
  // Persistent Store (History, Bookmarks, Autofill, Open Tabs Session)
  storeGetAll: () => ipcRenderer.invoke('store-get-all'),
  storeAddHistory: (entry) => ipcRenderer.invoke('store-add-history', entry),
  storeClearHistory: () => ipcRenderer.invoke('store-clear-history'),
  storeToggleBookmark: (entry) => ipcRenderer.invoke('store-toggle-bookmark', entry),
  storeSaveAutofill: (profile) => ipcRenderer.invoke('store-save-autofill', profile),
  storeSaveSessionTabs: (tabs) => ipcRenderer.invoke('store-save-session-tabs', tabs),
  // Shersha Share LAN Server
  shareStart: () => ipcRenderer.invoke('share-start'),
  shareStop: () => ipcRenderer.invoke('share-stop'),
  shareStatus: () => ipcRenderer.invoke('share-status'),
  sharePickFile: () => ipcRenderer.invoke('share-pick-file'),
  // Local Video Picker for Shersha Player
  pickLocalMedia: () => ipcRenderer.invoke('pick-local-media'),
  // Setup Partition Hooks for Multi-Login Tabs
  ensurePartition: (part) => ipcRenderer.invoke('ensure-partition', part),
  // Events
  onStats: (cb) => ipcRenderer.on('stats-update', (_, d) => cb(d)),
  onDownloads: (cb) => ipcRenderer.on('downloads-update', (_, d) => cb(d)),
  onMediaDetected: (cb) => ipcRenderer.on('media-detected', (_, d) => cb(d)),
  onOpenNewTab: (cb) => ipcRenderer.on('open-new-tab', (_, url) => cb(url)),
  onUpdateProgress: (cb) => ipcRenderer.on('update-progress', (_, d) => cb(d))
});
