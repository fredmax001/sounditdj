const { contextBridge, ipcRenderer, webUtils } = require('electron')

contextBridge.exposeInMainWorld('electronAPI', {
  // File operations
  selectFiles: () => ipcRenderer.invoke('select-files'),
  selectImportFiles: (options) => ipcRenderer.invoke('select-import-files', options),
  selectDirectory: (defaultPath) => ipcRenderer.invoke('select-directory', defaultPath),
  saveFile: (options) => ipcRenderer.invoke('save-file', options),
  readFile: (filePath) => ipcRenderer.invoke('read-file', filePath),
  writeFile: (filePath, data) => ipcRenderer.invoke('write-file', filePath, data),
  openPath: (targetPath) => ipcRenderer.invoke('open-path', targetPath),

  // DJ Library Discovery, Import & Analysis
  getDefaultPaths: (source) => ipcRenderer.invoke('get-default-paths', source),
  discoverLibraries: (source, customDir) => ipcRenderer.invoke('discover-libraries', source, customDir),
  parseAndAnalyzeLocalImport: (payload) => ipcRenderer.invoke('parse-and-analyze-local-import', payload),
  importDroppedPaths: (payload) => ipcRenderer.invoke('parse-and-analyze-local-import', { ...payload, source: 'dropped' }),
  cancelLocalImport: () => ipcRenderer.invoke('cancel-local-import'),
  onLocalImportProgress: (callback) => {
    const listener = (_event, payload) => callback(payload)
    ipcRenderer.on('local-import-progress', listener)
    return () => ipcRenderer.removeListener('local-import-progress', listener)
  },

  // Local Library Persistence, Profile Isolation, Entitlements & Analysis Jobs
  setActiveProfile: (profileId) => ipcRenderer.invoke('set-active-profile', profileId),
  getEntitlementStatus: () => ipcRenderer.invoke('get-entitlement-status'),
  syncEntitlement: (payload) => ipcRenderer.invoke('sync-entitlement', payload),
  loadLocalLibrary: () => ipcRenderer.invoke('load-local-library'),
  saveLocalLibrary: (data) => ipcRenderer.invoke('save-local-library', data),
  scanAudioFolder: (folderPath) => ipcRenderer.invoke('scan-audio-folder', folderPath),
  recheckLocalTracks: (tracks) => ipcRenderer.invoke('recheck-local-tracks', tracks),
  relocateMissingTracks: (payload) => ipcRenderer.invoke('relocate-missing-tracks', payload),
  decodeAudioLocal: (payload) => ipcRenderer.invoke('decode-audio-local', payload),
  lookupAnalysisCache: (tracks) => ipcRenderer.invoke('lookup-analysis-cache', tracks),
  saveAnalysisCache: (entries) => ipcRenderer.invoke('save-analysis-cache', entries),
  loadAnalysisJob: () => ipcRenderer.invoke('load-analysis-job'),
  saveAnalysisJob: (jobState) => ipcRenderer.invoke('save-analysis-job', jobState),
  clearAnalysisJob: () => ipcRenderer.invoke('clear-analysis-job'),
  onSystemPowerEvent: (callback) => {
    const listener = (_event, payload) => callback(payload)
    ipcRenderer.on('system-power-event', listener)
    return () => ipcRenderer.removeListener('system-power-event', listener)
  },

  // DJ Software & USB Exports
  checkExportCompatibility: (payload) => ipcRenderer.invoke('check-export-compatibility', payload),
  exportLocalSoftware: (payload) => ipcRenderer.invoke('export-local-software', payload),
  exportLocalUsb: (payload) => ipcRenderer.invoke('export-local-usb', payload),
  onLocalExportProgress: (callback) => {
    const listener = (_event, payload) => callback(payload)
    ipcRenderer.on('local-export-progress', listener)
    return () => ipcRenderer.removeListener('local-export-progress', listener)
  },

  // USB devices
  getUsbDevices: () => ipcRenderer.invoke('get-usb-devices'),
  browseUsbDevice: (mountPoint, relativePath) => ipcRenderer.invoke('browse-usb-device', mountPoint, relativePath),
  browseUsbDeviceTracks: (mountPoint) => ipcRenderer.invoke('browse-usb-device-tracks', mountPoint),
  browseUsbDeviceLibrary: (mountPoint) => ipcRenderer.invoke('browse-usb-device-library', mountPoint),
  saveUsbDevicePlaylists: (payload) => ipcRenderer.invoke('save-usb-device-playlists', payload),
  inspectUsbDevice: (mountPoint) => ipcRenderer.invoke('inspect-usb-device', mountPoint),
  ejectUsbDevice: (identifier) => ipcRenderer.invoke('eject-usb-device', identifier),
  importLocalFromUsb: (payload) => ipcRenderer.invoke('import-local-from-usb', payload),
  cancelLocalTransfer: (jobId) => ipcRenderer.invoke('cancel-local-transfer', jobId),
  onUsbDevicesChanged: (callback) => {
    const listener = (_event, payload) => callback(payload)
    ipcRenderer.on('usb-devices-changed', listener)
    return () => ipcRenderer.removeListener('usb-devices-changed', listener)
  },

  // Cloud Drives & Snapshot Backups
  detectCloudDrives: () => ipcRenderer.invoke('detect-cloud-drives'),
  connectCloudDrive: (payload) => ipcRenderer.invoke('connect-cloud-drive', payload),
  disconnectCloudDrive: (driveId) => ipcRenderer.invoke('disconnect-cloud-drive', driveId),
  syncToCloudDrive: (payload) => ipcRenderer.invoke('sync-to-cloud-drive', payload),
  restoreFromCloudDrive: (driveId) => ipcRenderer.invoke('restore-from-cloud-drive', driveId),
  listLocalBackups: () => ipcRenderer.invoke('list-local-backups'),
  saveBackupSnapshot: (payload) => ipcRenderer.invoke('save-backup-snapshot', payload),
  loadBackupSnapshot: (filePath) => ipcRenderer.invoke('load-backup-snapshot', filePath),
  deleteBackupSnapshot: (filePath) => ipcRenderer.invoke('delete-backup-snapshot', filePath),

  // Folders, External Links & Web -> Desktop Callback
  openFolder: (folderType) => ipcRenderer.invoke('open-folder', folderType),
  openExternal: (url) => ipcRenderer.invoke('open-external', url),
  consumePendingCallback: () => ipcRenderer.invoke('consume-pending-callback'),
  onDesktopCallback: (callback) => {
    const listener = (_event, payload) => callback(payload)
    ipcRenderer.on('desktop-callback', listener)
    return () => ipcRenderer.removeListener('desktop-callback', listener)
  },

  // Intelligent Duplicate Management & Safe Consolidation
  scanDuplicatesLocal: (payload) => ipcRenderer.invoke('scan-duplicates-local', payload),
  previewConsolidationLocal: (payload) => ipcRenderer.invoke('preview-consolidation-local', payload),
  consolidateDuplicatesLocal: (payload) => ipcRenderer.invoke('consolidate-duplicates-local', payload),
  undoConsolidationLocal: (jobId) => ipcRenderer.invoke('undo-consolidation-local', jobId),
  getQuarantineLocal: () => ipcRenderer.invoke('get-quarantine-local'),
  purgeQuarantineLocal: (payload) => ipcRenderer.invoke('purge-quarantine-local', payload),

  // App info
  getAppVersion: () => ipcRenderer.invoke('get-app-version'),
  getPlatform: () => ipcRenderer.invoke('get-platform'),

  // Platform detection
  isElectron: true,
  isMac: process.platform === 'darwin',
  isWindows: process.platform === 'win32',
  isLinux: process.platform === 'linux',
})

window.addEventListener('dragover', (e) => {
  if (e.dataTransfer?.types && Array.from(e.dataTransfer.types).includes('Files')) {
    e.preventDefault()
  }
})

window.addEventListener('drop', (e) => {
  const rawFiles = Array.from(e.dataTransfer?.files || [])
  if (rawFiles.length === 0) return
  e.preventDefault()

  const files = rawFiles.map((f) => {
    let resolvedPath = f.path || ''
    if (!resolvedPath && webUtils?.getPathForFile) {
      try {
        resolvedPath = webUtils.getPathForFile(f) || ''
      } catch {
        resolvedPath = ''
      }
    }
    return {
      path: resolvedPath,
      name: f.name,
      size: f.size,
      type: f.type,
    }
  })

  const plEl = e.target && typeof e.target.closest === 'function'
    ? e.target.closest('[data-drop-playlist-id]')
    : null
  const targetPlaylistId = plEl ? plEl.getAttribute('data-drop-playlist-id') : null
  const targetPlaylistName = plEl ? plEl.getAttribute('data-drop-playlist-name') : null

  window.dispatchEvent(new CustomEvent('files-dropped', {
    detail: {
      paths: files.map((f) => f.path).filter(Boolean),
      files,
      targetPlaylistId,
      targetPlaylistName,
    },
  }))
})
