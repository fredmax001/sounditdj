const { app, BrowserWindow, ipcMain, dialog, shell, protocol, session, Menu, powerMonitor } = require('electron')
const path = require('path')
const { pathToFileURL } = require('url')
const { Readable } = require('stream')
const isDev = require('electron-is-dev')
const fs = require('fs-extra')
const os = require('os')
const { spawn, spawnSync } = require('child_process')
const crypto = require('crypto')

// Register custom local-media streaming scheme BEFORE app is ready so HTML5 <audio>
// and Web Audio API (AudioContext.decodeAudioData) can stream and seek local audio files with CORS.
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'soundit-media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      corsEnabled: true,
    },
  },
])

const AUDIO_MIME_BY_EXT = {
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.flac': 'audio/flac',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.aiff': 'audio/aiff',
  '.aif': 'audio/aiff',
  '.opus': 'audio/opus',
  '.webm': 'audio/webm',
}

function nodeReadStreamToWeb(filePath, opts = undefined) {
  let nodeStream = null
  return new ReadableStream({
    start(controller) {
      nodeStream = fs.createReadStream(filePath, opts)
      nodeStream.on('data', (chunk) => {
        try {
          controller.enqueue(chunk)
        } catch {
          nodeStream?.destroy()
        }
      })
      nodeStream.on('end', () => {
        try {
          controller.close()
        } catch {
          // stream already closed/cancelled
        }
      })
      nodeStream.on('error', (err) => {
        try {
          controller.error(err)
        } catch {
          // stream already closed/cancelled
        }
      })
    },
    cancel() {
      if (nodeStream && !nodeStream.destroyed) {
        nodeStream.destroy()
      }
      nodeStream = null
    },
  })
}

function registerLocalMediaProtocol() {
  protocol.handle('soundit-media', async (request) => {
    try {
      const urlObj = new URL(request.url)
      const filePath = urlObj.searchParams.get('path')
      if (!filePath || !(await fs.pathExists(filePath))) {
        return new Response('Audio file not found', { status: 404 })
      }
      const stat = await fs.stat(filePath)
      if (!stat.isFile()) {
        return new Response('Not a file', { status: 400 })
      }
      const totalSize = stat.size
      const ext = path.extname(filePath).toLowerCase()
      const contentType = AUDIO_MIME_BY_EXT[ext] || 'application/octet-stream'
      const baseHeaders = {
        'Content-Type': contentType,
        'Accept-Ranges': 'bytes',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'private, max-age=3600',
        'Vary': 'Range',
      }

      const rangeHeader = request.headers.get('range') || request.headers.get('Range')
      if (rangeHeader) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim())
        if (match) {
          let start = match[1] ? parseInt(match[1], 10) : 0
          let end = match[2] ? Math.min(parseInt(match[2], 10), totalSize - 1) : totalSize - 1
          if (!match[1] && match[2]) {
            // Suffix-byte-range-spec: bytes=-N
            const suffixLen = parseInt(match[2], 10)
            start = Math.max(0, totalSize - suffixLen)
            end = totalSize - 1
          }
          if (start >= totalSize || start > end || Number.isNaN(start) || Number.isNaN(end)) {
            return new Response(null, {
              status: 416,
              headers: { ...baseHeaders, 'Content-Range': `bytes */${totalSize}` },
            })
          }
          const chunkSize = end - start + 1
          if (request.method === 'HEAD') {
            return new Response(null, {
              status: 206,
              headers: {
                ...baseHeaders,
                'Content-Range': `bytes ${start}-${end}/${totalSize}`,
                'Content-Length': String(chunkSize),
              },
            })
          }
          return new Response(nodeReadStreamToWeb(filePath, { start, end }), {
            status: 206,
            headers: {
              ...baseHeaders,
              'Content-Range': `bytes ${start}-${end}/${totalSize}`,
              'Content-Length': String(chunkSize),
            },
          })
        }
      }

      if (request.method === 'HEAD') {
        return new Response(null, {
          status: 200,
          headers: {
            ...baseHeaders,
            'Content-Length': String(totalSize),
          },
        })
      }

      return new Response(nodeReadStreamToWeb(filePath), {
        status: 200,
        headers: {
          ...baseHeaders,
          'Content-Length': String(totalSize),
        },
      })
    } catch (err) {
      return new Response(`Media error: ${err.message}`, { status: 500 })
    }
  })
}

let mainWindow
let activeImportCancelled = false
let pendingDesktopCallback = null

function parseDesktopCallbackUrl(rawUrl) {
  try {
    const str = String(rawUrl || '').trim()
    if (!str.toLowerCase().startsWith('sounditdj://')) return null
    const parsed = new URL(str)
    const code = (parsed.searchParams.get('code') || '').trim()
    const type = (parsed.searchParams.get('type') || parsed.hostname || parsed.pathname.replace(/^\/+/, '') || 'login').toLowerCase()
    const orderId = (parsed.searchParams.get('orderId') || '').trim()
    const planCode = (parsed.searchParams.get('planCode') || '').trim()
    const status = (parsed.searchParams.get('status') || '').trim()
    return {
      url: str,
      type: type === 'billing' || type === 'payment' ? 'billing' : 'login',
      code,
      orderId,
      planCode,
      status,
      receivedAt: new Date().toISOString(),
    }
  } catch {
    return null
  }
}

function focusMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

function dispatchDesktopCallbackUrl(rawUrl) {
  const payload = parseDesktopCallbackUrl(rawUrl)
  if (!payload) return
  pendingDesktopCallback = payload
  focusMainWindow()
  if (mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents && !mainWindow.webContents.isLoading()) {
    mainWindow.webContents.send('desktop-callback', payload)
  }
}

function resolveBackendPath(relPath) {
  const prodPath = path.join(__dirname, 'backend', 'src', relPath)
  const devPath = path.join(__dirname, '..', 'backend', 'src', relPath)
  return fs.existsSync(prodPath) ? prodPath : devPath
}

const moduleCache = new Map()
function loadBackendModule(relPath) {
  if (!moduleCache.has(relPath)) {
    const finalPath = resolveBackendPath(relPath)
    moduleCache.set(
      relPath,
      import(pathToFileURL(finalPath).href).catch((err) => {
        console.warn(`Could not load ${relPath}:`, err.message)
        return null
      }),
    )
  }
  return moduleCache.get(relPath)
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1180,
    minHeight: 760,
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    icon: path.join(__dirname, 'build/icon.png'),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      enableRemoteModule: false,
      webSecurity: true,
      preload: path.join(__dirname, 'preload.js'),
    },
    show: false,
    backgroundColor: '#00101D',
  })

  const startUrl = isDev
    ? 'http://localhost:5173'
    : `file://${path.join(__dirname, 'frontend-dist/index.html')}`

  mainWindow.loadURL(startUrl)

  mainWindow.once('ready-to-show', () => {
    mainWindow.show()
    if (isDev) {
      mainWindow.webContents.openDevTools()
    }
  })

  mainWindow.webContents.on('did-finish-load', () => {
    if (pendingDesktopCallback && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('desktop-callback', pendingDesktopCallback)
    }
  })

  mainWindow.on('closed', () => {
    mainWindow = null
  })

  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    console.error('Renderer process gone:', details)
    if (mainWindow && !mainWindow.isDestroyed() && details.reason !== 'clean-exit') {
      mainWindow.loadURL(startUrl).catch(() => {})
    }
  })

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(String(url))
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        shell.openExternal(parsed.toString())
      }
    } catch {
      // Block malformed or non-HTTP(S) external URLs
    }
    return { action: 'deny' }
  })

  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    const allowedDev = isDev && targetUrl.startsWith('http://localhost:5173')
    const allowedProd = !isDev && targetUrl.startsWith(`file://${path.join(__dirname, 'frontend-dist')}`)
    if (!allowedDev && !allowedProd) {
      event.preventDefault()
    }
  })
}

if (process.defaultApp && process.argv.length >= 2) {
  app.setAsDefaultProtocolClient('sounditdj', process.execPath, [path.resolve(process.argv[1])])
} else {
  app.setAsDefaultProtocolClient('sounditdj')
}

const startupCallbackArg = process.argv.find((arg) => String(arg || '').startsWith('sounditdj://'))
if (startupCallbackArg) {
  pendingDesktopCallback = parseDesktopCallbackUrl(startupCallbackArg)
}

app.on('open-url', (event, targetUrl) => {
  event.preventDefault()
  dispatchDesktopCallbackUrl(targetUrl)
})

const gotTheLock = app.requestSingleInstanceLock()
if (!gotTheLock) {
  app.quit()
} else {
  app.on('second-instance', (_event, argv) => {
    const deepUrl = Array.isArray(argv)
      ? argv.find((arg) => String(arg || '').startsWith('sounditdj://'))
      : null
    if (deepUrl) {
      dispatchDesktopCallbackUrl(deepUrl)
    } else {
      focusMainWindow()
    }
  })
}

function buildAppMenu() {
  const isMac = process.platform === 'darwin'
  const template = [
    ...(isMac ? [{
      label: app.name,
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    }] : []),
    { role: 'fileMenu' },
    { role: 'editMenu' },
    ...(isDev ? [{ role: 'viewMenu' }] : []),
    { role: 'windowMenu' },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

app.whenReady().then(() => {
  buildAppMenu()
  registerLocalMediaProtocol()

  powerMonitor.on('suspend', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('system-power-event', { type: 'suspend', at: new Date().toISOString() })
    }
  })

  powerMonitor.on('resume', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('system-power-event', { type: 'resume', at: new Date().toISOString() })
    }
  })

  // Ensure packaged file:// requests to sounditdj.cloud pass same-origin CORS checks
  session.defaultSession.webRequest.onBeforeSendHeaders(
    { urls: ['https://sounditdj.cloud/*', 'https://www.sounditdj.cloud/*'] },
    (details, callback) => {
      details.requestHeaders.Origin = 'https://sounditdj.cloud'
      details.requestHeaders.Referer = 'https://sounditdj.cloud/'
      callback({ requestHeaders: details.requestHeaders })
    },
  )

  if (process.platform === 'darwin' && app.dock) {
    const iconPath = path.join(__dirname, 'build/icon.png')
    if (fs.existsSync(iconPath)) {
      app.dock.setIcon(iconPath)
    }
  }
  createWindow()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

app.on('activate', () => {
  if (mainWindow === null) {
    createWindow()
  }
})

// ── File Dialogs & Basic FS ──────────────────────────────────────────────────

ipcMain.handle('consume-pending-callback', async () => {
  const payload = pendingDesktopCallback
  pendingDesktopCallback = null
  return payload
})

ipcMain.handle('select-files', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openFile', 'multiSelections'],
    filters: [
      {
        name: 'Audio Files',
        extensions: ['mp3', 'wav', 'flac', 'aac', 'ogg', 'm4a', 'aiff', 'aif', 'alac'],
      },
    ],
  })
  return result.filePaths || []
})

ipcMain.handle('select-import-files', async (_event, options = {}) => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openFile', 'multiSelections'],
    defaultPath: options.defaultPath || undefined,
    filters: options.filters || [
      { name: 'DJ Library & Playlist Files', extensions: ['crate', 'xml', 'nml', 'm3u', 'm3u8', 'csv', 'json', 'db', 'plist'] },
      { name: 'All Files', extensions: ['*'] },
    ],
  })
  return result.filePaths || []
})

ipcMain.handle('select-directory', async (_event, defaultPath) => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openDirectory', 'createDirectory'],
    defaultPath: defaultPath || undefined,
  })
  return result.filePaths?.[0] || null
})

ipcMain.handle('save-file', async (_event, options) => {
  return dialog.showSaveDialog(mainWindow, {
    defaultPath: options.defaultPath,
    filters: options.filters,
  })
})

ipcMain.handle('read-file', async (_event, filePath) => {
  try {
    const data = await fs.readFile(filePath)
    return { success: true, data: data.toString('base64') }
  } catch (error) {
    return { success: false, error: error.message }
  }
})

ipcMain.handle('write-file', async (_event, filePath, data) => {
  try {
    await fs.ensureDir(path.dirname(filePath))
    await fs.writeFile(filePath, Buffer.from(data, 'base64'))
    return { success: true }
  } catch (error) {
    return { success: false, error: error.message }
  }
})

ipcMain.handle('open-path', async (_event, targetPath) => {
  if (!targetPath) return false
  try {
    const exists = await fs.pathExists(targetPath)
    if (!exists) return false
    const stats = await fs.stat(targetPath)
    if (stats.isDirectory()) {
      await shell.openPath(targetPath)
    } else {
      shell.showItemInFolder(targetPath)
    }
    return true
  } catch {
    return false
  }
})

// ── Library Discovery ────────────────────────────────────────────────────────

async function scanDirForExts(dirPath, extensions, maxDepth = 2, currentDepth = 0) {
  const results = []
  try {
    if (!(await fs.pathExists(dirPath))) return results
    const items = await fs.readdir(dirPath, { withFileTypes: true })
    for (const item of items) {
      if (item.name.startsWith('.')) continue
      const fullPath = path.join(dirPath, item.name)
      if (item.isDirectory()) {
        if (currentDepth < maxDepth) {
          const subResults = await scanDirForExts(fullPath, extensions, maxDepth, currentDepth + 1)
          results.push(...subResults)
        }
      } else if (item.isFile()) {
        const ext = path.extname(item.name).toLowerCase()
        if (extensions.includes(ext)) {
          const stats = await fs.stat(fullPath)
          results.push({
            name: path.basename(item.name, ext),
            fileName: item.name,
            path: fullPath,
            size: stats.size,
            lastModified: stats.mtimeMs,
          })
        }
      }
    }
  } catch (err) {
    console.warn(`Error scanning ${dirPath}:`, err.message)
  }
  return results
}

function countSeratoOtrk(buffer) {
  let count = 0
  let offset = 0
  while (offset + 8 <= buffer.length) {
    const tag = buffer.subarray(offset, offset + 4).toString('ascii')
    const len = buffer.readUInt32BE(offset + 4)
    if (tag === 'otrk') count += 1
    if (len < 0 || offset + 8 + len > buffer.length + 1) break
    offset += 8 + len
  }
  return count
}

function dedupeByPath(items) {
  const seen = new Set()
  const out = []
  for (const item of items) {
    const key = String(item.path || '').toLowerCase()
    if (!key || seen.has(key)) continue
    seen.add(key)
    out.push(item)
  }
  return out
}

function getDefaultPaths(source) {
  const home = os.homedir()
  const isWin = process.platform === 'win32'
  switch (source) {
    case 'serato':
      return {
        rootDir: path.join(home, 'Music', '_Serato_'),
        exportDir: path.join(home, 'Music', '_Serato_', 'Subcrates'),
      }
    case 'rekordbox':
    case 'rekordbox-xml':
      return {
        rootDir: isWin
          ? path.join(home, 'AppData', 'Roaming', 'Pioneer', 'rekordbox')
          : path.join(home, 'Library', 'Pioneer', 'rekordbox'),
        exportDir: path.join(home, 'Music', 'PioneerDJ'),
      }
    case 'traktor':
      return {
        rootDir: path.join(home, 'Documents', 'Native Instruments'),
        exportDir: path.join(home, 'Documents', 'Native Instruments'),
      }
    case 'virtualdj':
      return {
        rootDir: path.join(home, 'Documents', 'VirtualDJ'),
        exportDir: path.join(home, 'Documents', 'VirtualDJ'),
      }
    case 'engine-dj':
      return {
        rootDir: path.join(home, 'Music', 'Engine Library'),
        exportDir: path.join(home, 'Music', 'Engine Library'),
      }
    case 'djay-pro':
      return {
        rootDir: path.join(home, 'Music', 'djay'),
        exportDir: path.join(home, 'Music', 'djay'),
      }
    case 'itunes':
      return {
        rootDir: path.join(home, 'Music', 'iTunes'),
        exportDir: path.join(home, 'Music', 'iTunes'),
      }
    default:
      return {
        rootDir: path.join(home, 'Music'),
        exportDir: path.join(home, 'Music', 'SoundItDJ Exports'),
      }
  }
}

ipcMain.handle('get-default-paths', (_event, source) => getDefaultPaths(source))

ipcMain.handle('discover-libraries', async (_event, source, customDir = null) => {
  const home = os.homedir()
  const isWin = process.platform === 'win32'
  let results = []
  let meta = { source, detectedDir: null, hasDatabase: false }

  try {
    switch (source) {
      case 'serato': {
        const seratoDir = customDir || path.join(home, 'Music', '_Serato_')
        meta.detectedDir = seratoDir
        meta.hasDatabase = await fs.pathExists(path.join(seratoDir, 'database V2'))
        const found = []
        for (const sub of ['Subcrates', 'SubCrates', 'Crates']) {
          const subDir = path.join(seratoDir, sub)
          if (await fs.pathExists(subDir)) {
            found.push(...(await scanDirForExts(subDir, ['.crate'], 1)))
          }
        }
        // Also scan directly if user selected a custom crate folder
        if (customDir && !found.length) {
          found.push(...(await scanDirForExts(customDir, ['.crate'], 2)))
        }
        const unique = dedupeByPath(found)
        results = await Promise.all(
          unique.map(async (item) => {
            let trackCount = 0
            try {
              const buf = await fs.readFile(item.path)
              trackCount = countSeratoOtrk(buf)
            } catch {
              trackCount = 0
            }
            const parts = item.name.split('%%').map((p) => p.trim()).filter(Boolean)
            const displayName = parts[parts.length - 1] || item.name
            const folderPath = parts.length > 1 ? parts.slice(0, -1).join(' / ') : ''
            return {
              ...item,
              displayName,
              folderPath,
              trackCount,
            }
          }),
        )
        results.sort((a, b) => a.name.localeCompare(b.name))
        break
      }
      case 'rekordbox-xml':
      case 'rekordbox': {
        const dirs = customDir
          ? [customDir]
          : [
              path.join(home, 'Music', 'PioneerDJ'),
              isWin
                ? path.join(home, 'AppData', 'Roaming', 'Pioneer', 'rekordbox')
                : path.join(home, 'Library', 'Pioneer', 'rekordbox'),
              path.join(home, 'Documents'),
              path.join(home, 'Music'),
              path.join(home, 'Downloads'),
            ]
        meta.detectedDir = dirs[0]
        const found = []
        for (const dir of dirs) {
          const depth = dir === path.join(home, 'Documents') || dir === path.join(home, 'Downloads') ? 1 : 2
          found.push(...(await scanDirForExts(dir, ['.xml'], depth)))
        }
        const filtered = dedupeByPath(found).filter((item) => {
          if (customDir) return true
          const lower = item.path.toLowerCase()
          return lower.includes('rekordbox') || lower.includes('pioneer') || lower.includes('collection') || lower.includes('export')
        })
        results = filtered.map((item) => ({ ...item, displayName: item.name, folderPath: path.dirname(item.path) }))
        break
      }
      case 'traktor': {
        const traktorDir = customDir || path.join(home, 'Documents', 'Native Instruments')
        meta.detectedDir = traktorDir
        const found = await scanDirForExts(traktorDir, ['.nml'], 3)
        results = dedupeByPath(found).map((item) => ({
          ...item,
          displayName: item.name,
          folderPath: path.relative(traktorDir, path.dirname(item.path)) || 'Native Instruments',
        }))
        break
      }
      case 'virtualdj': {
        const vdjDir = customDir || path.join(home, 'Documents', 'VirtualDJ')
        meta.detectedDir = vdjDir
        const found = await scanDirForExts(vdjDir, ['.xml', '.m3u', '.m3u8'], 2)
        results = dedupeByPath(found).map((item) => ({
          ...item,
          displayName: item.name,
          folderPath: path.relative(vdjDir, path.dirname(item.path)) || 'VirtualDJ',
        }))
        break
      }
      case 'engine-dj': {
        const engineDir = customDir || path.join(home, 'Music', 'Engine Library')
        meta.detectedDir = engineDir
        const found = await scanDirForExts(engineDir, ['.db', '.m3u', '.m3u8', '.xml'], 3)
        results = dedupeByPath(found).map((item) => ({
          ...item,
          displayName: item.name,
          folderPath: path.relative(engineDir, path.dirname(item.path)) || 'Engine Library',
        }))
        break
      }
      case 'djay-pro': {
        const djayDir = customDir || path.join(home, 'Music', 'djay')
        meta.detectedDir = djayDir
        const found = await scanDirForExts(djayDir, ['.xml', '.m3u', '.m3u8', '.csv'], 3)
        results = dedupeByPath(found).map((item) => ({
          ...item,
          displayName: item.name,
          folderPath: path.relative(djayDir, path.dirname(item.path)) || 'djay',
        }))
        break
      }
      case 'itunes': {
        const dirs = customDir
          ? [customDir]
          : [
              path.join(home, 'Music', 'iTunes'),
              path.join(home, 'Music', 'Music'),
              path.join(home, 'Music'),
            ]
        meta.detectedDir = dirs[0]
        const found = []
        for (const dir of dirs) {
          found.push(...(await scanDirForExts(dir, ['.xml'], 2)))
        }
        results = dedupeByPath(found)
          .filter((item) => {
            if (customDir) return true
            const lower = item.name.toLowerCase()
            return lower.includes('itunes') || lower.includes('library') || lower.includes('music')
          })
          .map((item) => ({ ...item, displayName: item.name, folderPath: path.dirname(item.path) }))
        break
      }
      case 'djxml': {
        const dirs = customDir ? [customDir] : [path.join(home, 'Music'), path.join(home, 'Documents'), path.join(home, 'Downloads')]
        meta.detectedDir = dirs[0]
        const found = []
        for (const dir of dirs) {
          found.push(...(await scanDirForExts(dir, ['.xml'], 2)))
        }
        results = dedupeByPath(found).map((item) => ({ ...item, displayName: item.name, folderPath: path.dirname(item.path) }))
        break
      }
      case 'm3u':
      case 'ultramixer': {
        const dirs = customDir ? [customDir] : [path.join(home, 'Music'), path.join(home, 'Documents'), path.join(home, 'Downloads')]
        meta.detectedDir = dirs[0]
        const found = []
        for (const dir of dirs) {
          found.push(...(await scanDirForExts(dir, ['.m3u', '.m3u8'], 2)))
        }
        results = dedupeByPath(found).map((item) => ({ ...item, displayName: item.name, folderPath: path.dirname(item.path) }))
        break
      }
      case 'csv':
      case 'json': {
        const ext = '.' + source
        const dirs = customDir ? [customDir] : [path.join(home, 'Music'), path.join(home, 'Documents'), path.join(home, 'Downloads')]
        const found = []
        for (const dir of dirs) {
          found.push(...(await scanDirForExts(dir, [ext], 2)))
        }
        results = dedupeByPath(found).map((item) => ({ ...item, displayName: item.name, folderPath: path.dirname(item.path) }))
        break
      }
    }
  } catch (error) {
    console.error('Discover error:', error)
  }

  return { files: results, meta }
})

// ── Local DJ Import & Real-Time Analysis ─────────────────────────────────────

let lastProgressEmitByChannel = new Map()
function sendProgress(channel, payload) {
  const isTerminal = payload?.stage === 'complete' || payload?.stage === 'error' || payload?.status === 'completed' || payload?.status === 'failed' || payload?.status === 'cancelled'
  const now = Date.now()
  const prev = lastProgressEmitByChannel.get(channel) || 0
  if (!isTerminal && now - prev < 250) {
    return
  }
  lastProgressEmitByChannel.set(channel, now)
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload)
  }
}

ipcMain.handle('cancel-local-import', () => {
  activeImportCancelled = true
  return { cancelled: true }
})

ipcMain.handle('parse-and-analyze-local-import', async (_event, payload = {}) => {
  activeImportCancelled = false
  const { source, filePaths = [], folderPath = null, droppedPaths = [], seratoDir = null, analyzeAudio = true } = payload
  const startedAt = Date.now()

  const logsDir = path.join(app.getPath('userData'), 'logs')
  await fs.ensureDir(logsDir)
  const logFile = path.join(logsDir, `import-${Date.now()}.log`)
  const logLines = []
  const writeLog = (line) => {
    const entry = `[${new Date().toISOString()}] ${line}`
    logLines.push(entry)
  }

  try {
    const formatsMod = await loadBackendModule('library/formats/index.js')
    const seratoMod = await loadBackendModule('library/formats/serato.js')
    const simpleMod = await loadBackendModule('library/formats/simple.js')

    if (!formatsMod) {
      throw new Error('Local library parser module could not be loaded.')
    }

    sendProgress('local-import-progress', {
      stage: 'parse',
      status: 'running',
      message: `Reading ${source} library files...`,
      analyzed: 0,
      total: 0,
      failed: 0,
      speed: 0,
      etaSeconds: null,
      recentTracks: [],
    })

    const combinedTracks = []
    const combinedPlaylists = []
    const combinedFolders = []
    const warnings = []
    const trackKeyMap = new Map()

    const addTrackDeduped = (track) => {
      const key = (track.path || `${track.artist || ''}-${track.title || ''}`).toLowerCase()
      if (trackKeyMap.has(key)) {
        return trackKeyMap.get(key)
      }
      const id = track.id || `local-${Date.now()}-${combinedTracks.length + 1}-${Math.random().toString(36).slice(2, 7)}`
      const normalized = {
        id,
        sourceId: track.sourceId || id,
        title: track.title || path.basename(track.path || 'Unknown', path.extname(track.path || '')),
        artist: track.artist || '',
        album: track.album || '',
        genre: track.genre || '',
        comment: track.comment || '',
        bpm: track.bpm ? Number(track.bpm) : null,
        key: track.key || '',
        duration: track.duration ? Number(track.duration) : 0,
        year: track.year || null,
        rating: track.rating || 0,
        path: track.path || '',
        filename: track.filename || (track.path ? path.basename(track.path) : ''),
        cues: track.cues || [],
        loops: track.loops || [],
        beatgrid: track.beatgrid || null,
        tags: track.tags || [],
        missing: Boolean(track.missing),
        created_at: new Date().toISOString(),
        source,
      }
      trackKeyMap.set(key, normalized)
      combinedTracks.push(normalized)
      return normalized
    }

    const mergeParsedLibrary = (lib) => {
      if (!lib) return
      const localIdMap = new Map()
      for (const t of lib.tracks || []) {
        const merged = addTrackDeduped(t)
        if (t.sourceId) localIdMap.set(String(t.sourceId), merged.id)
      }
      const folderIdMap = new Map()
      for (const pl of lib.playlists || []) {
        if (pl.isFolder) {
          const fid = `folder-${Date.now()}-${combinedFolders.length + 1}-${Math.random().toString(36).slice(2, 6)}`
          folderIdMap.set(String(pl.sourceId), fid)
          combinedFolders.push({
            id: fid,
            name: pl.name,
            parent_id: pl.parentId ? folderIdMap.get(String(pl.parentId)) || null : null,
          })
        }
      }
      // Second pass for parent_id links if folders appeared out of order
      for (const pl of lib.playlists || []) {
        if (!pl.isFolder) continue
        const fid = folderIdMap.get(String(pl.sourceId))
        const folderObj = combinedFolders.find((f) => f.id === fid)
        if (folderObj && pl.parentId && folderIdMap.has(String(pl.parentId))) {
          folderObj.parent_id = folderIdMap.get(String(pl.parentId))
        }
      }
      for (const pl of lib.playlists || []) {
        if (pl.isFolder) continue
        const pid = `pl-${Date.now()}-${combinedPlaylists.length + 1}-${Math.random().toString(36).slice(2, 6)}`
        const mappedTrackIds = (pl.trackIds || [])
          .map((tid) => localIdMap.get(String(tid)))
          .filter(Boolean)
        combinedPlaylists.push({
          id: pid,
          name: pl.name,
          folder_id: pl.parentId ? folderIdMap.get(String(pl.parentId)) || null : null,
          trackIds: mappedTrackIds,
          track_count: mappedTrackIds.length,
          source,
          created_at: new Date().toISOString(),
        })
      }
      if (Array.isArray(lib.warnings)) warnings.push(...lib.warnings)
    }

    if (source === 'serato' && seratoMod) {
      const rootDir = seratoDir || path.join(os.homedir(), 'Music', '_Serato_')
      writeLog(`Loading Serato library from ${rootDir} (${filePaths.length} crate(s) selected)`)
      const lib = await seratoMod.loadSeratoLibrary(rootDir, {
        cratePaths: filePaths.length ? filePaths : undefined,
        enrichTags: false,
      })
      mergeParsedLibrary(lib)
    } else if (source === 'tracks') {
      const AUDIO_EXTS = new Set(['.mp3', '.wav', '.flac', '.m4a', '.aac', '.aiff', '.aif', '.ogg', '.alac', '.opus'])
      if (folderPath) {
        writeLog(`Scanning audio folder: ${folderPath}`)
        const bySubdir = new Map()
        const walkAudio = async (dir) => {
          let entries = []
          try {
            entries = await fs.readdir(dir, { withFileTypes: true })
          } catch {
            return
          }
          for (const entry of entries) {
            if (entry.name.startsWith('.')) continue
            const full = path.join(dir, entry.name)
            if (entry.isDirectory()) {
              await walkAudio(full)
            } else if (entry.isFile() && AUDIO_EXTS.has(path.extname(entry.name).toLowerCase())) {
              const relDir = path.relative(folderPath, dir).replace(/\\/g, '/')
              if (!bySubdir.has(relDir)) bySubdir.set(relDir, [])
              bySubdir.get(relDir).push(full)
            }
          }
        }
        await walkAudio(folderPath)

        const rootName = path.basename(folderPath) || 'Imported Folder'
        const preserveSubs = payload.preserveSubfolders !== false && bySubdir.size > 1
        if (preserveSubs) {
          const rootFolderId = `folder-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
          combinedFolders.push({ id: rootFolderId, name: rootName, parent_id: null })
          for (const [relDir, files] of bySubdir.entries()) {
            const trackIds = []
            for (const fp of files) {
              const t = addTrackDeduped({
                title: path.basename(fp, path.extname(fp)),
                path: fp,
                filename: path.basename(fp),
                missing: false,
              })
              trackIds.push(t.id)
            }
            const plName = relDir ? relDir.split('/').join(' / ') : rootName
            combinedPlaylists.push({
              id: `pl-${Date.now()}-${combinedPlaylists.length + 1}-${Math.random().toString(36).slice(2, 6)}`,
              name: plName,
              folder_id: rootFolderId,
              trackIds,
              track_count: trackIds.length,
              source: 'tracks',
              created_at: new Date().toISOString(),
            })
          }
        } else {
          const allTrackIds = []
          for (const files of bySubdir.values()) {
            for (const fp of files) {
              const t = addTrackDeduped({
                title: path.basename(fp, path.extname(fp)),
                path: fp,
                filename: path.basename(fp),
                missing: false,
              })
              allTrackIds.push(t.id)
            }
          }
          if (allTrackIds.length) {
            combinedPlaylists.push({
              id: `pl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              name: rootName,
              folder_id: null,
              trackIds: allTrackIds,
              track_count: allTrackIds.length,
              source: 'tracks',
              created_at: new Date().toISOString(),
            })
          }
        }
      } else if (filePaths.length) {
        const trackIds = []
        for (const fp of filePaths) {
          const t = addTrackDeduped({
            title: path.basename(fp, path.extname(fp)),
            path: fp,
            filename: path.basename(fp),
            missing: false,
          })
          trackIds.push(t.id)
        }
        combinedPlaylists.push({
          id: `pl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name: `Imported Tracks (${new Date().toLocaleDateString()})`,
          folder_id: null,
          trackIds,
          track_count: trackIds.length,
          source: 'tracks',
          created_at: new Date().toISOString(),
        })
      }
    } else if (source === 'dropped') {
      const AUDIO_EXTS = new Set(['.mp3', '.wav', '.flac', '.m4a', '.aac', '.aiff', '.aif', '.ogg', '.alac', '.opus'])
      const DJ_LIB_EXTS = new Set(['.xml', '.nml', '.crate', '.m3u', '.m3u8', '.plist'])
      const inputPaths = (droppedPaths.length ? droppedPaths : filePaths).filter(Boolean)
      const looseTrackIds = []

      const walkDroppedDir = async (rootDir) => {
        const bySubdir = new Map()
        const walk = async (dir) => {
          let entries = []
          try {
            entries = await fs.readdir(dir, { withFileTypes: true })
          } catch {
            return
          }
          for (const entry of entries) {
            if (entry.name.startsWith('.')) continue
            const full = path.join(dir, entry.name)
            if (entry.isDirectory()) {
              await walk(full)
            } else if (entry.isFile() && AUDIO_EXTS.has(path.extname(entry.name).toLowerCase())) {
              const relDir = path.relative(rootDir, dir).replace(/\\/g, '/')
              if (!bySubdir.has(relDir)) bySubdir.set(relDir, [])
              bySubdir.get(relDir).push(full)
            }
          }
        }
        await walk(rootDir)

        const rootName = path.basename(rootDir) || 'Dropped Folder'
        if (payload.preserveSubfolders !== false && bySubdir.size > 1) {
          const rootFolderId = `folder-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
          combinedFolders.push({ id: rootFolderId, name: rootName, parent_id: null })
          for (const [relDir, files] of bySubdir.entries()) {
            const trackIds = []
            for (const fp of files) {
              const t = addTrackDeduped({
                title: path.basename(fp, path.extname(fp)),
                path: fp,
                filename: path.basename(fp),
                missing: false,
              })
              trackIds.push(t.id)
            }
            const plName = relDir ? relDir.split('/').join(' / ') : rootName
            combinedPlaylists.push({
              id: `pl-${Date.now()}-${combinedPlaylists.length + 1}-${Math.random().toString(36).slice(2, 6)}`,
              name: plName,
              folder_id: rootFolderId,
              trackIds,
              track_count: trackIds.length,
              source: 'dropped',
              created_at: new Date().toISOString(),
            })
          }
        } else {
          const trackIds = []
          for (const files of bySubdir.values()) {
            for (const fp of files) {
              const t = addTrackDeduped({
                title: path.basename(fp, path.extname(fp)),
                path: fp,
                filename: path.basename(fp),
                missing: false,
              })
              trackIds.push(t.id)
            }
          }
          if (trackIds.length) {
            combinedPlaylists.push({
              id: `pl-${Date.now()}-${combinedPlaylists.length + 1}-${Math.random().toString(36).slice(2, 6)}`,
              name: rootName,
              folder_id: null,
              trackIds,
              track_count: trackIds.length,
              source: 'dropped',
              created_at: new Date().toISOString(),
            })
          }
        }
      }

      for (const p of inputPaths) {
        if (activeImportCancelled) break
        let st = null
        try {
          st = await fs.stat(p)
        } catch {
          warnings.push(`Path not accessible: ${p}`)
          continue
        }
        if (st.isDirectory()) {
          writeLog(`Scanning dropped folder: ${p}`)
          await walkDroppedDir(p)
        } else if (st.isFile()) {
          const ext = path.extname(p).toLowerCase()
          if (AUDIO_EXTS.has(ext)) {
            const t = addTrackDeduped({
              title: path.basename(p, ext),
              path: p,
              filename: path.basename(p),
              missing: false,
            })
            looseTrackIds.push(t.id)
          } else if (DJ_LIB_EXTS.has(ext)) {
            try {
              const lib = await formatsMod.importLibraryPath(p, { readMetadata: false, enrichTags: false })
              mergeParsedLibrary(lib)
            } catch (err) {
              warnings.push(`Failed to parse ${path.basename(p)}: ${err.message}`)
            }
          } else {
            warnings.push(`Unsupported dropped file: ${path.basename(p)}`)
          }
        }
      }

      if (looseTrackIds.length && combinedPlaylists.length === 0) {
        combinedPlaylists.push({
          id: `pl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name: `Dropped Tracks (${new Date().toLocaleDateString()})`,
          folder_id: null,
          trackIds: looseTrackIds,
          track_count: looseTrackIds.length,
          source: 'dropped',
          created_at: new Date().toISOString(),
        })
      }
    } else {
      for (const fp of filePaths) {
        if (activeImportCancelled) break
        writeLog(`Parsing ${source} file: ${fp}`)
        try {
          const lib = await formatsMod.importLibraryPath(fp, { readMetadata: false, enrichTags: false })
          mergeParsedLibrary(lib)
        } catch (err) {
          warnings.push(`Failed to parse ${path.basename(fp)}: ${err.message}`)
          writeLog(`ERROR parsing ${fp}: ${err.message}`)
        }
      }
    }

    const total = combinedTracks.length
    writeLog(`Parsed ${total} unique track(s) across ${combinedPlaylists.length} playlist(s)`)

    sendProgress('local-import-progress', {
      stage: 'save',
      status: 'complete',
      message: `Saved ${total} tracks and ${combinedPlaylists.length} playlists`,
      analyzed: 0,
      total,
      failed: 0,
      speed: 0,
      etaSeconds: null,
      recentTracks: [],
    })

    // Analyze local audio metadata (BPM, Key, Duration, Artist, Album, Genre, Year)
    let analyzed = 0
    let failed = 0
    const recentTracks = []
    let musicMetadata = null
    if (analyzeAudio && total > 0) {
      try {
        musicMetadata = await import('music-metadata')
      } catch (err) {
        writeLog(`music-metadata unavailable: ${err.message}`)
      }
    }

    const analysisStart = Date.now()
    if (analyzeAudio && musicMetadata && total > 0) {
      const BATCH_SIZE = 12
      for (let i = 0; i < combinedTracks.length; i += BATCH_SIZE) {
        if (activeImportCancelled) {
          writeLog('Import cancelled by user during analysis.')
          break
        }
        const batch = combinedTracks.slice(i, i + BATCH_SIZE)
        await Promise.all(
          batch.map(async (track) => {
            if (!track.path) {
              analyzed += 1
              return
            }
            try {
              const exists = await fs.pathExists(track.path)
              track.missing = !exists
              if (!exists) {
                analyzed += 1
                return
              }
              // Read full ID3/native tags (including TKEY/TBPM/initialkey) + Serato GEOB beatgrid/cues
              const needsTags = !track.bpm || !track.duration || !track.artist || !track.key
              if (needsTags) {
                const parsed = await musicMetadata.parseFile(track.path, { skipCovers: true })
                const c = parsed.common || {}
                if (!track.title && c.title) track.title = c.title
                if (!track.artist && c.artist) track.artist = c.artist
                if (!track.album && c.album) track.album = c.album
                if (!track.genre && c.genre?.length) track.genre = c.genre[0]
                if (!track.year && c.year) track.year = c.year
                if (!track.duration && parsed.format?.duration) track.duration = Math.round(parsed.format.duration)

                // Extract BPM from common or native TBPM/BPM frames
                let rawBpm = c.bpm
                let rawKey = c.key
                if (parsed.native) {
                  for (const frames of Object.values(parsed.native)) {
                    if (!Array.isArray(frames)) continue
                    for (const frame of frames) {
                      const fid = String(frame.id || '').toUpperCase()
                      if (!rawBpm && (fid === 'TBPM' || fid === 'BPM' || fid === 'TMPO')) {
                        const n = parseFloat(String(frame.value || ''))
                        if (Number.isFinite(n) && n > 30 && n < 260) rawBpm = n
                      }
                      if (!rawKey && (fid === 'TKEY' || fid === 'INITIALKEY' || fid === 'KEY' || fid === 'TXXX:INITIALKEY' || fid === 'TXXX:KEY')) {
                        const v = typeof frame.value === 'string' ? frame.value.trim() : ''
                        if (v) rawKey = v
                      }
                    }
                  }
                }
                if (!track.bpm && rawBpm) track.bpm = Math.round(Number(rawBpm) * 10) / 10
                if (!track.key && rawKey) track.key = rawKey
              }

              // Read Serato embedded BeatGrid & Hot Cues/Loops if available (MP3/AIFF)
              if (seratoMod?.readSeratoPerformanceTags && (!track.bpm || !track.cues?.length)) {
                try {
                  const ext = path.extname(track.path).toLowerCase()
                  if (['.mp3', '.aiff', '.aif'].includes(ext)) {
                    const perf = await seratoMod.readSeratoPerformanceTags(track.path)
                    if (perf) {
                      if (perf.beatgrid?.bpm && !track.bpm) {
                        track.bpm = Math.round(Number(perf.beatgrid.bpm) * 10) / 10
                      }
                      if (perf.beatgrid) track.beatgrid = perf.beatgrid
                      if (perf.cues?.length && !track.cues?.length) track.cues = perf.cues
                      if (perf.loops?.length && !track.loops?.length) track.loops = perf.loops
                    }
                  }
                } catch {
                  // non-fatal
                }
              }
              analyzed += 1
              recentTracks.unshift(track.title || track.filename)
              if (recentTracks.length > 25) recentTracks.length = 25
            } catch (err) {
              failed += 1
              analyzed += 1
              writeLog(`Analysis failed for ${track.path}: ${err.message}`)
            }
          }),
        )

        const elapsedMin = Math.max((Date.now() - analysisStart) / 60000, 0.01)
        const speed = Math.round(analyzed / elapsedMin)
        const remaining = total - analyzed
        const etaSeconds = speed > 0 ? Math.round((remaining / speed) * 60) : null

        sendProgress('local-import-progress', {
          stage: 'analyze',
          status: 'running',
          analyzed,
          total,
          failed,
          speed,
          etaSeconds,
          recentTracks: [...recentTracks],
        })
      }
    }

    await fs.writeFile(logFile, logLines.join('\n'), 'utf8')

    sendProgress('local-import-progress', {
      stage: 'complete',
      status: activeImportCancelled ? 'cancelled' : 'complete',
      analyzed,
      total,
      failed,
      speed: 0,
      etaSeconds: 0,
      recentTracks: [...recentTracks],
      logFile,
    })

    return {
      success: !activeImportCancelled,
      cancelled: activeImportCancelled,
      tracks: combinedTracks,
      playlists: combinedPlaylists,
      folders: combinedFolders,
      warnings,
      stats: {
        tracks: combinedTracks.length,
        playlists: combinedPlaylists.length,
        folders: combinedFolders.length,
        analyzed,
        failed,
        durationMs: Date.now() - startedAt,
        logFile,
      },
    }
  } catch (error) {
    writeLog(`FATAL: ${error.message}`)
    await fs.writeFile(logFile, logLines.join('\n'), 'utf8').catch(() => {})
    sendProgress('local-import-progress', {
      stage: 'error',
      status: 'error',
      error: error.message,
      logFile,
    })
    return { success: false, error: error.message, logFile }
  }
})

// ── Profile Isolation (Account vs Local Offline) & Persistent Analysis Jobs ─

let activeProfileId = 'local-offline'
let activeEntitlement = null
let localAnalysisCacheInstance = null

const MAX_OFFLINE_ENTITLEMENT_MS = 7 * 24 * 60 * 60 * 1000

function getEntitlementCachePath(profileId = activeProfileId) {
  return path.join(getProfileDir(profileId), 'entitlement.json')
}

function isEntitlementRecordValid(ent, profileId = activeProfileId) {
  if (!sanitizeProfileIdSync(profileId).startsWith('account-')) return false
  if (!ent || ent.allowed !== true) return false
  const now = Date.now()
  if (ent.expiresAt) {
    const expMs = new Date(ent.expiresAt).getTime()
    if (!Number.isFinite(expMs) || expMs <= now) return false
  }
  if (ent.verifiedAt) {
    const verMs = new Date(ent.verifiedAt).getTime()
    if (!Number.isFinite(verMs) || now - verMs > MAX_OFFLINE_ENTITLEMENT_MS) return false
  }
  return true
}

function loadCachedEntitlementSync(profileId = activeProfileId) {
  try {
    if (!sanitizeProfileIdSync(profileId).startsWith('account-')) return null
    const fp = getEntitlementCachePath(profileId)
    if (!fs.existsSync(fp)) return null
    const parsed = fs.readJsonSync(fp)
    return isEntitlementRecordValid(parsed, profileId) ? parsed : null
  } catch {
    return null
  }
}

function requireElectronEntitlement() {
  const current = activeEntitlement && isEntitlementRecordValid(activeEntitlement)
    ? activeEntitlement
    : loadCachedEntitlementSync()
  if (current) {
    activeEntitlement = current
    return { ok: true, entitlement: current }
  }
  return {
    ok: false,
    code: 'SUBSCRIPTION_REQUIRED',
    error: 'Active Sound It DJ subscription ($7.90/mo or $79/yr) or 14-day free trial required. Subscribe on sounditdj.cloud to use Export, Convert, and Tools.',
  }
}

function sanitizeProfileIdSync(rawProfileId) {
  const raw = String(rawProfileId || '').trim()
  if (!raw || raw === 'local-offline') return 'local-offline'
  if (raw === 'signed-out') return 'signed-out'
  const withoutPrefix = raw.startsWith('account-') ? raw.slice('account-'.length) : raw
  const cleaned = withoutPrefix.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '')
  if (!cleaned) return 'local-offline'
  return `account-${cleaned}`
}

function getProfileDir(profileId = activeProfileId) {
  const safeId = sanitizeProfileIdSync(profileId)
  const dir = path.join(app.getPath('userData'), 'profiles', safeId)
  fs.ensureDirSync(dir)
  return dir
}

ipcMain.handle('set-active-profile', async (_event, profileId) => {
  const nextId = sanitizeProfileIdSync(profileId)
  activeProfileId = nextId
  localAnalysisCacheInstance = null
  activeEntitlement = loadCachedEntitlementSync(nextId)
  const profileDir = getProfileDir(nextId)
  return { success: true, profileId: nextId, profileDir, entitlement: activeEntitlement }
})

ipcMain.handle('get-entitlement-status', async () => {
  const cached = activeEntitlement && isEntitlementRecordValid(activeEntitlement)
    ? activeEntitlement
    : loadCachedEntitlementSync()
  if (cached) {
    activeEntitlement = cached
    return cached
  }
  return {
    allowed: false,
    status: activeProfileId.startsWith('account-') ? 'free' : 'offline',
    reason: 'Subscribe or sign in with an active sounditdj.cloud account.',
  }
})

ipcMain.handle('sync-entitlement', async (_event, { token = null, apiBaseUrl = 'https://sounditdj.cloud' } = {}) => {
  if (!token || !activeProfileId.startsWith('account-')) {
    activeEntitlement = null
    return { allowed: false, status: 'offline' }
  }
  const cleanBase = String(apiBaseUrl || 'https://sounditdj.cloud').replace(/\/+$/, '')
  try {
    const res = await fetch(`${cleanBase}/api/billing/status`, {
      headers: {
        Authorization: `Bearer ${token}`,
        'x-soundit-client': 'electron-desktop',
      },
    })
    if (res.ok) {
      const data = await res.json().catch(() => null)
      if (data?.entitlement) {
        const record = {
          ...data.entitlement,
          verifiedAt: new Date().toISOString(),
        }
        activeEntitlement = record
        await fs.writeJson(getEntitlementCachePath(), record, { spaces: 2 }).catch(() => {})
        return record
      }
    } else if (res.status === 401 || res.status === 403) {
      activeEntitlement = null
      await fs.remove(getEntitlementCachePath()).catch(() => {})
      return { allowed: false, status: 'unauthenticated' }
    }
  } catch {
    // Offline fallback only uses server-verified cache still within expiry & 7-day grace
  }
  const cached = loadCachedEntitlementSync()
  if (cached) {
    activeEntitlement = cached
    return cached
  }
  return { allowed: false, status: 'free' }
})

ipcMain.handle('load-analysis-job', async () => {
  try {
    if (activeProfileId === 'signed-out') return null
    const jobMod = await loadBackendModule('library/analysisJobStore.js')
    if (!jobMod?.loadAnalysisJob) return null
    return await jobMod.loadAnalysisJob(getProfileDir())
  } catch {
    return null
  }
})

ipcMain.handle('save-analysis-job', async (_event, jobState = {}) => {
  try {
    if (activeProfileId === 'signed-out') return null
    const jobMod = await loadBackendModule('library/analysisJobStore.js')
    if (!jobMod?.saveAnalysisJobCheckpoint) return null
    return await jobMod.saveAnalysisJobCheckpoint(getProfileDir(), {
      ...jobState,
      profileId: activeProfileId,
    })
  } catch (err) {
    return { error: err.message }
  }
})

ipcMain.handle('clear-analysis-job', async () => {
  try {
    if (activeProfileId === 'signed-out') return { cleared: true }
    const jobMod = await loadBackendModule('library/analysisJobStore.js')
    if (!jobMod?.clearAnalysisJob) return { cleared: true }
    return await jobMod.clearAnalysisJob(getProfileDir())
  } catch {
    return { cleared: false }
  }
})

// ── Local Library Persistence (Profile-Isolated Offline + Instant Load) ──────

function getLocalLibraryFile() {
  return path.join(getProfileDir(), 'sounditdj-library.json')
}

ipcMain.handle('load-local-library', async () => {
  try {
    const file = getLocalLibraryFile()
    if (!(await fs.pathExists(file))) {
      return { tracks: [], playlists: [], folders: [] }
    }
    const data = await fs.readJson(file)
    return {
      tracks: Array.isArray(data?.tracks) ? data.tracks : [],
      playlists: Array.isArray(data?.playlists) ? data.playlists : [],
      folders: Array.isArray(data?.folders) ? data.folders : [],
    }
  } catch (err) {
    console.warn('Failed to load local library:', err.message)
    return { tracks: [], playlists: [], folders: [] }
  }
})

ipcMain.handle('save-local-library', async (_event, data) => {
  try {
    const file = getLocalLibraryFile()
    await fs.ensureDir(path.dirname(file))
    await fs.writeJson(file, {
      tracks: data?.tracks || [],
      playlists: data?.playlists || [],
      folders: data?.folders || [],
      updatedAt: new Date().toISOString(),
    })
    return { success: true }
  } catch (err) {
    return { success: false, error: err.message }
  }
})

// ── Audio Folder Scanner & Missing Track Relocation ──────────────────────────

const SCAN_AUDIO_EXTS = new Set(['.mp3', '.wav', '.flac', '.m4a', '.aac', '.aiff', '.aif', '.ogg', '.alac', '.opus'])

ipcMain.handle('scan-audio-folder', async (_event, folderPath) => {
  if (!folderPath || !(await fs.pathExists(folderPath))) {
    return { totalFiles: 0, subfolders: 0, sampleFiles: [] }
  }
  const subdirs = new Set()
  const sampleFiles = []
  let totalFiles = 0

  const walk = async (dir) => {
    let entries = []
    try {
      entries = await fs.readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        await walk(full)
      } else if (entry.isFile() && SCAN_AUDIO_EXTS.has(path.extname(entry.name).toLowerCase())) {
        totalFiles += 1
        subdirs.add(path.relative(folderPath, dir))
        if (sampleFiles.length < 10) sampleFiles.push(entry.name)
      }
    }
  }
  await walk(folderPath)
  return { totalFiles, subfolders: subdirs.size, sampleFiles }
})

async function listSystemVolumeRoots() {
  const roots = []
  if (process.platform === 'darwin') {
    try {
      const names = await fs.readdir('/Volumes')
      for (const n of names) {
        if (!n || n.startsWith('.')) continue
        const full = path.join('/Volumes', n)
        try {
          const st = await fs.lstat(full)
          if (st.isDirectory() && !st.isSymbolicLink()) roots.push(full)
        } catch {
          // ignore
        }
      }
    } catch {
      // ignore
    }
  } else if (process.platform === 'win32') {
    for (const letter of 'CDEFGHIJKLMNOPQRSTUVWXYZ') {
      const d = `${letter}:\\`
      if (await fs.pathExists(d)) roots.push(d)
    }
  }
  return roots
}

ipcMain.handle('recheck-local-tracks', async (_event, tracks = []) => {
  const volumeRoots = await listSystemVolumeRoots()
  const updated = []
  let relinkedCount = 0
  let missingCount = 0

  for (const t of tracks) {
    if (!t?.path || t.path.startsWith('http') || t.path.startsWith('/uploads/')) {
      updated.push(t)
      continue
    }
    if (await fs.pathExists(t.path)) {
      updated.push({ ...t, missing: false })
      continue
    }
    // Try auto-resolving Serato/external-volume relative path across all mounted drives!
    const rel = String(t.path).replace(/^[\\/]+/, '')
    let foundPath = null
    for (const root of volumeRoots) {
      const candidate = path.join(root, rel)
      if (await fs.pathExists(candidate)) {
        foundPath = candidate
        break
      }
    }
    if (foundPath) {
      relinkedCount += 1
      updated.push({ ...t, path: foundPath, missing: false })
    } else {
      missingCount += 1
      updated.push({ ...t, missing: true })
    }
  }
  return { tracks: updated, relinkedCount, missingCount }
})

ipcMain.handle('relocate-missing-tracks', async (_event, { tracks = [], searchDir }) => {
  const guard = requireElectronEntitlement()
  if (!guard.ok) return { success: false, code: guard.code, error: guard.error }
  if (!searchDir || !(await fs.pathExists(searchDir))) {
    return { success: false, error: 'Selected search folder does not exist.' }
  }
  // Build fast lowercase filename -> fullPath index inside searchDir
  const fileIndex = new Map()
  const walk = async (dir) => {
    let entries = []
    try {
      entries = await fs.readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        await walk(full)
      } else if (entry.isFile() && SCAN_AUDIO_EXTS.has(path.extname(entry.name).toLowerCase())) {
        const key = entry.name.toLowerCase()
        if (!fileIndex.has(key)) fileIndex.set(key, full)
      }
    }
  }
  await walk(searchDir)

  let relinkedCount = 0
  let stillMissingCount = 0
  const updated = []

  for (const t of tracks) {
    if (!t.missing && t.path && (await fs.pathExists(t.path))) {
      updated.push(t)
      continue
    }
    const base = path.basename(t.path || t.filename || '').toLowerCase()
    const match = base ? fileIndex.get(base) : null
    if (match) {
      relinkedCount += 1
      updated.push({ ...t, path: match, filename: path.basename(match), missing: false })
    } else {
      stillMissingCount += 1
      updated.push({ ...t, missing: true })
    }
  }

  return {
    success: true,
    tracks: updated,
    relinkedCount,
    stillMissingCount,
    indexedFiles: fileIndex.size,
  }
})

// ── Local Exports (DJ Software & USB Drives) ─────────────────────────────────

function sanitizeFileName(name) {
  return String(name || 'Playlist').replace(/[<>:"/\\|?*]+/g, '_').trim() || 'Playlist'
}

function buildPlaylistPathPrefix(playlist, foldersById) {
  const segments = []
  let current = playlist.folder_id || playlist.parentId
  let guard = 0
  while (current && foldersById.has(String(current)) && guard < 10) {
    const folder = foldersById.get(String(current))
    segments.unshift(folder.name)
    current = folder.parent_id || folder.parentId
    guard += 1
  }
  segments.push(playlist.name || 'Playlist')
  return segments.join('%%')
}

function normalizeLibraryForExport(payload) {
  const tracks = (payload.tracks || []).map((t) => ({
    ...t,
    sourceId: String(t.sourceId || t.source_id || t.id),
    id: String(t.id || t.sourceId || t.source_id),
    path: t.path || t.filePath || '',
    filename: t.filename || (t.path ? path.basename(t.path) : `${t.title || 'Track'}.mp3`),
    cues: t.cues || [],
    loops: t.loops || [],
    beatgrid: t.beatgrid || (t.bpm ? { bpm: Number(t.bpm), anchor: 0 } : null),
  }))

  const folders = (payload.folders || []).map((f) => ({
    sourceId: String(f.id),
    id: String(f.id),
    name: f.name,
    parentId: f.parent_id ? String(f.parent_id) : null,
    isFolder: true,
    trackIds: [],
    children: [],
  }))

  const playlists = (payload.playlists || []).map((p) => {
    const rawIds =
      Array.isArray(p.trackIds) && p.trackIds.length
        ? p.trackIds
        : Array.isArray(p.tracks)
        ? p.tracks.map((t) => (typeof t === 'object' ? (t.sourceId || t.id) : t))
        : []
    return {
      sourceId: String(p.id || p.sourceId || `pl-${Date.now()}`),
      id: String(p.id || p.sourceId || `pl-${Date.now()}`),
      name: p.name || 'Sound It DJ Playlist',
      parentId: p.folder_id || p.parentId ? String(p.folder_id || p.parentId) : null,
      folder_id: p.folder_id || p.parentId ? String(p.folder_id || p.parentId) : null,
      isFolder: Boolean(p.isFolder),
      trackIds: rawIds.filter(Boolean).map(String),
      children: [],
    }
  })

  return {
    source: 'sounditdj',
    tracks,
    playlists: [...folders, ...playlists],
    rawFolders: payload.folders || [],
    rawPlaylists: playlists,
    warnings: [],
  }
}

function runRekordboxBridge(request) {
  return new Promise((resolve, reject) => {
    const bridgeRoot = app.isPackaged
      ? path.join(process.resourcesPath, 'rekordbox-bridge')
      : path.join(__dirname, 'rekordbox-bridge')
    const bridgePath = path.join(bridgeRoot, 'bridge.py')
    const executableName = process.platform === 'win32'
      ? 'sounditdj-rekordbox-bridge.exe'
      : 'sounditdj-rekordbox-bridge'
    const bundledExecutable = path.join(bridgeRoot, 'bin', executableName)
    const candidates = fs.existsSync(bundledExecutable)
      ? [[bundledExecutable, []]]
      : (process.platform === 'win32'
        ? [['py', ['-3.11', bridgePath]], ['py', ['-3.9', bridgePath]]]
        : [['python3.11', [bridgePath]], ['python3', [bridgePath]]])
    let index = 0
    const attempt = () => {
      const [python, args] = candidates[index++]
      const child = spawn(python, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
      let stdout = ''
      let stderr = ''
      let spawnFailed = false
      child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk })
      child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk })
      child.on('error', (error) => {
        spawnFailed = true
        if (error.code === 'ENOENT' && index < candidates.length) return attempt()
        reject(new Error(`Could not start the Rekordbox bridge. Build the bundled adapter with python3 electron/rekordbox-bridge/build.py. Details: ${error.message}`))
      })
      child.on('close', (code) => {
        if (spawnFailed) return
        let response
        try { response = JSON.parse(stdout) } catch {
          return reject(new Error(stderr.trim() || `Rekordbox bridge exited with code ${code} without a valid response.`))
        }
        if (code !== 0 || !response.success) return reject(new Error(response.error || stderr.trim() || 'Rekordbox bridge failed.'))
        resolve(response)
      })
      child.stdin.end(JSON.stringify(request))
    }
    attempt()
  })
}

async function createRekordboxBackup(dbPath) {
  const dbDir = path.dirname(dbPath)
  const dateTag = new Date().toISOString().replace(/[:.]/g, '-')
  const backupDir = path.join(app.getPath('documents'), 'Sound It DJ Backups', 'Rekordbox', dateTag)
  await fs.ensureDir(backupDir)
  const names = ['master.db', 'masterPlaylists6.xml', 'master.db-wal', 'master.db-shm']
  const files = []
  for (const name of names) {
    const source = path.join(dbDir, name)
    if (!(await fs.pathExists(source))) continue
    const destination = path.join(backupDir, name)
    await fs.copyFile(source, destination, fs.constants.COPYFILE_EXCL)
    const [srcStat, dstStat] = await Promise.all([fs.stat(source), fs.stat(destination)])
    const [srcHash, dstHash] = await Promise.all([hashFile(source), hashFile(destination)])
    if (srcStat.size !== dstStat.size || srcHash !== dstHash) {
      throw new Error(`Backup verification failed for ${name}. The library has not been changed.`)
    }
    files.push(destination)
  }
  if (!files.some((p) => path.basename(p) === 'master.db')) throw new Error('Rekordbox master.db was not included in the backup.')
  return backupDir
}

function hashFile(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256')
    const stream = fs.createReadStream(filePath)
    stream.on('error', reject)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('end', () => resolve(hash.digest('hex')))
  })
}

async function restoreRekordboxBackup(dbPath, backupDir) {
  const dbDir = path.dirname(dbPath)
  for (const name of ['master.db', 'masterPlaylists6.xml', 'master.db-wal', 'master.db-shm']) {
    const backup = path.join(backupDir, name)
    if (await fs.pathExists(backup)) await fs.copyFile(backup, path.join(dbDir, name))
    else if (name === 'master.db-wal' || name === 'master.db-shm') await fs.remove(path.join(dbDir, name))
  }
}

function isRekordboxRunning() {
  if (process.platform === 'darwin' || process.platform === 'linux') {
    const appProcess = spawnSync('pgrep', ['-ix', 'rekordbox'], { encoding: 'utf8' })
    const agentProcess = spawnSync('pgrep', ['-if', 'rekordboxAgent'], { encoding: 'utf8' })
    return appProcess.status !== 1 || agentProcess.status !== 1
      || Boolean(appProcess.error || agentProcess.error || appProcess.stderr?.trim() || agentProcess.stderr?.trim())
  }
  if (process.platform === 'win32') {
    const result = spawnSync('tasklist', ['/FI', 'IMAGENAME eq rekordbox.exe'], { encoding: 'utf8' })
    return /rekordbox\.exe/i.test(result.stdout || '')
  }
  return true
}

function getRekordboxMasterPath() {
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Pioneer', 'rekordbox', 'master.db')
  if (process.platform === 'win32') return path.join(os.homedir(), 'AppData', 'Roaming', 'Pioneer', 'rekordbox', 'master.db')
  return ''
}

function getFolderAncestry(folderId, foldersById) {
  const parts = []
  let current = folderId
  let guard = 0
  while (current && foldersById.has(String(current)) && guard++ < 32) {
    const folder = foldersById.get(String(current))
    parts.unshift(folder.name)
    current = folder.parent_id || folder.parentId
  }
  return parts
}

function generateSimpleM3u(tracks) {
  const lines = ['#EXTM3U']
  for (const t of tracks) {
    lines.push(`#EXTINF:${Math.round(Number(t.duration || 0))},${t.artist || 'Unknown'} - ${t.title || t.filename || 'Track'}`)
    if (t.path) lines.push(t.path)
  }
  return `${lines.join('\n')}\n`
}

ipcMain.handle('export-local-software', async (_event, payload = {}) => {
  const guard = requireElectronEntitlement()
  if (!guard.ok) return { success: false, code: guard.code, error: guard.error }
  const { target, outputDir, options = {} } = payload
  const lib = normalizeLibraryForExport(payload)
  const targetDir = outputDir || getDefaultPaths(target).exportDir

  try {
    if (target === 'rekordbox') {
      const dbPath = options.dbPath || getRekordboxMasterPath()
      if (!dbPath || !(await fs.pathExists(dbPath))) {
        throw new Error('Could not find the local Rekordbox master.db. Open Rekordbox once to create its library, then try again.')
      }
      const trackIdSet = new Set(lib.tracks.flatMap((track) => [String(track.id), String(track.sourceId)]))
      const missingMediaCount = lib.tracks.filter((track) => !track.path || !fs.existsSync(track.path)).length
      const unresolvedMembershipCount = lib.rawPlaylists.reduce((count, playlist) => (
        count + (playlist.trackIds || []).filter((id) => !trackIdSet.has(String(id))).length
      ), 0)
      if (missingMediaCount || unresolvedMembershipCount) {
        throw new Error(
          `Rekordbox was not changed. Preflight found ${missingMediaCount} track file(s) missing at their saved paths and ${unresolvedMembershipCount} playlist reference(s) with no matching Sound It DJ track record. Reconnect or relocate the missing music, then re-import the affected Serato crates before exporting.`
        )
      }
      if (isRekordboxRunning()) {
        throw new Error('Quit Rekordbox completely before syncing. Sound It DJ will not write to an open library.')
      }
      const backupDir = await createRekordboxBackup(dbPath)
      const foldersById = new Map((lib.rawFolders || []).map((folder) => [String(folder.id), folder]))
      const bridgeFolders = (lib.rawFolders || []).map((folder) => ({
        id: String(folder.id),
        path: getFolderAncestry(folder.id, foldersById),
      }))
      let result
      try {
        result = await runRekordboxBridge({
          action: 'sync',
          dbPath,
          tracks: lib.tracks.map((track) => ({
            id: track.id,
            path: track.path,
            filename: track.filename,
            title: track.title,
            artist: track.artist,
            bpm: track.bpm,
          })),
          playlists: lib.rawPlaylists.map((playlist) => ({
            id: playlist.id,
            name: playlist.name,
            parentId: playlist.parentId,
            trackIds: playlist.trackIds,
          })),
          folders: bridgeFolders,
        })
      } catch (error) {
        await restoreRekordboxBackup(dbPath, backupDir).catch((restoreError) => {
          throw new Error(`${error.message} Automatic restore also failed: ${restoreError.message}. Backup: ${backupDir}`)
        })
        throw new Error(`${error.message} The backup was restored. Backup: ${backupDir}`)
      }
      sendProgress('local-export-progress', { stage: 'complete', progress: 100, message: 'Synced and verified Rekordbox library.' })
      return {
        success: true,
        target,
        outputPath: dbPath,
        backupPath: backupDir,
        filesWritten: result.playlistCount,
        trackCount: result.addedTracks + result.reusedTracks,
        playlistCount: result.playlistCount,
        addedTracks: result.addedTracks,
        reusedTracks: result.reusedTracks,
        addedMemberships: result.addedMemberships,
        verifiedTrackCount: result.verifiedTrackCount,
        verifiedMemberships: result.verifiedMemberships,
        warnings: [
          ...(result.missingPaths || []).map((p) => `Track file not found: ${p}`),
          ...(result.missingMemberships ? [`${result.missingMemberships} playlist track references could not be matched.`] : []),
        ],
      }
    }
    await fs.ensureDir(targetDir)
    sendProgress('local-export-progress', { stage: 'preparing', progress: 10, message: `Preparing ${target} export...` })

    let outputPath = targetDir
    let filesWritten = 0
    const warnings = []

    if (target === 'serato') {
      const seratoMod = await loadBackendModule('library/formats/serato.js')
      if (!seratoMod) throw new Error('Serato format exporter unavailable')
      const foldersById = new Map((lib.rawFolders || []).map((f) => [String(f.id), f]))
      const trackById = new Map(lib.tracks.map((t) => [String(t.id), t]))
      const playlistsToWrite = lib.rawPlaylists.length
        ? lib.rawPlaylists
        : [{ id: 'all', name: 'Sound It DJ Library', trackIds: lib.tracks.map((t) => t.id) }]

      for (let i = 0; i < playlistsToWrite.length; i += 1) {
        const pl = playlistsToWrite[i]
        const resolvedIds = Array.isArray(pl.trackIds) && pl.trackIds.length
          ? pl.trackIds
          : (playlistsToWrite.length === 1 ? lib.tracks.map((t) => t.id) : [])
        const paths = resolvedIds
          .map((id) => trackById.get(String(id))?.path)
          .filter(Boolean)
          .map((p) => (process.platform === 'darwin' ? p.replace(/^\/+/, '') : p))
        const crateName = options.preserveHierarchy !== false
          ? buildPlaylistPathPrefix(pl, foldersById)
          : pl.name
        const fileName = `${sanitizeFileName(crateName)}.crate`
        await fs.writeFile(path.join(targetDir, fileName), seratoMod.generateSeratoCrate(paths))
        filesWritten += 1
        sendProgress('local-export-progress', {
          stage: 'writing',
          progress: 15 + Math.round(((i + 1) / playlistsToWrite.length) * 75),
          message: `Wrote ${fileName} (${paths.length} tracks)`,
        })
      }

      if (options.writeSeratoTags) {
        for (const track of lib.tracks) {
          if (!track.path || !(await fs.pathExists(track.path))) continue
          try {
            await seratoMod.writeSeratoTags(track.path, track)
          } catch (err) {
            warnings.push(`Tag write skipped for ${track.filename}: ${err.message}`)
          }
        }
      }
      outputPath = targetDir
    } else if (target === 'rekordbox-xml' || target === 'djxml') {
      const rbMod = await loadBackendModule('library/formats/rekordboxXml.js')
      if (!rbMod) throw new Error('Rekordbox XML exporter unavailable')
      const fileName = target === 'djxml' ? 'sounditdj-djxml.xml' : 'rekordbox.xml'
      outputPath = path.join(targetDir, fileName)
      await fs.writeFile(outputPath, rbMod.generateRekordboxXml(lib), 'utf8')
      filesWritten = 1
    } else if (target === 'traktor') {
      const simpleMod = await loadBackendModule('library/formats/simple.js')
      if (!simpleMod?.generateTraktorNml) throw new Error('Traktor NML exporter unavailable')
      outputPath = path.join(targetDir, 'collection.nml')
      await fs.writeFile(outputPath, simpleMod.generateTraktorNml(lib), 'utf8')
      filesWritten = 1
    } else if (target === 'virtualdj') {
      const vdjMod = await loadBackendModule('library/formats/virtualdj.js')
      if (!vdjMod) throw new Error('VirtualDJ exporter unavailable')
      outputPath = path.join(targetDir, 'database.xml')
      await fs.writeFile(outputPath, vdjMod.generateVirtualDjXml(lib), 'utf8')
      filesWritten = 1
    } else if (target === 'itunes') {
      const appleMod = await loadBackendModule('library/formats/appleMusic.js')
      if (!appleMod?.generateAppleMusicXml) throw new Error('Apple Music / iTunes exporter unavailable')
      outputPath = path.join(targetDir, 'iTunes Music Library.xml')
      await fs.writeFile(outputPath, appleMod.generateAppleMusicXml(lib), 'utf8')
      filesWritten = 1
    } else if (target === 'engine-dj' || target === 'djay-pro') {
      const trackById = new Map(lib.tracks.map((t) => [String(t.id), t]))
      const playlistsToWrite = lib.rawPlaylists.length
        ? lib.rawPlaylists
        : [{ id: 'all', name: 'Sound It DJ Library', trackIds: lib.tracks.map((t) => t.id) }]
      for (const pl of playlistsToWrite) {
        const plTracks = (pl.trackIds || []).map((id) => trackById.get(String(id))).filter(Boolean)
        const fileName = `${sanitizeFileName(pl.name)}.m3u8`
        await fs.writeFile(path.join(targetDir, fileName), generateSimpleM3u(plTracks), 'utf8')
        filesWritten += 1
      }
      // Also write a Rekordbox-compatible XML sidecar (Engine DJ & djay Pro both import it natively!)
      const rbMod = await loadBackendModule('library/formats/rekordboxXml.js')
      if (rbMod) {
        await fs.writeFile(path.join(targetDir, 'SoundItDJ-Library.xml'), rbMod.generateRekordboxXml(lib), 'utf8')
        filesWritten += 1
      }
      outputPath = targetDir
    } else if (target === 'track-tags') {
      const seratoMod = await loadBackendModule('library/formats/serato.js')
      if (!seratoMod) throw new Error('Track tag writer unavailable')
      for (let i = 0; i < lib.tracks.length; i += 1) {
        const track = lib.tracks[i]
        if (!track.path || !(await fs.pathExists(track.path))) continue
        try {
          const ok = await seratoMod.writeSeratoTags(track.path, track)
          if (ok) filesWritten += 1
        } catch (err) {
          warnings.push(`${track.filename}: ${err.message}`)
        }
        sendProgress('local-export-progress', {
          stage: 'writing',
          progress: 15 + Math.round(((i + 1) / Math.max(lib.tracks.length, 1)) * 80),
          message: `Writing tags: ${track.title || track.filename}`,
        })
      }
    } else {
      outputPath = path.join(targetDir, 'sounditdj-export.m3u8')
      await fs.writeFile(outputPath, generateSimpleM3u(lib.tracks), 'utf8')
      filesWritten = 1
    }

    sendProgress('local-export-progress', { stage: 'complete', progress: 100, message: 'Export complete!' })
    return {
      success: true,
      target,
      outputPath,
      filesWritten,
      trackCount: lib.tracks.length,
      playlistCount: lib.rawPlaylists.length,
      warnings,
    }
  } catch (error) {
    sendProgress('local-export-progress', { stage: 'error', progress: 0, error: error.message })
    return { success: false, error: error.message }
  }
})

ipcMain.handle('check-export-compatibility', async (_event, payload = {}) => {
  try {
    const compatMod = await loadBackendModule('library/compatibilityEngine.js')
    if (!compatMod?.evaluateExportCompatibility) return null
    return compatMod.evaluateExportCompatibility(payload)
  } catch (err) {
    return { error: err.message }
  }
})

ipcMain.handle('export-local-usb', async (_event, payload = {}) => {
  const guard = requireElectronEntitlement()
  if (!guard.ok) return { success: false, code: guard.code, error: guard.error }
  const { target = 'rekordbox-usb', mountPoint, options = {} } = payload
  if (!mountPoint) return { success: false, error: 'Please select a destination USB drive or folder.' }

  try {
    if (!(await fs.pathExists(mountPoint))) {
      return { success: false, error: `Destination path does not exist: ${mountPoint}` }
    }

    // Verify destination is writable (catches macOS read-only NTFS drives immediately)
    try {
      await fs.access(mountPoint, fs.constants.W_OK)
    } catch {
      return {
        success: false,
        error: `Destination "${mountPoint}" is read-only (for example, an NTFS drive on macOS). Format as FAT32/exFAT or choose another writable drive/folder.`,
      }
    }

    const usbMod = await loadBackendModule('library/pioneer/usbExport.js')
    if (!usbMod) throw new Error('USB export engine could not be loaded.')

    const lib = normalizeLibraryForExport(payload)
    if (!lib.tracks.length) {
      return { success: false, error: 'No tracks selected for export.' }
    }
    if (options.exportCues === false) {
      lib.tracks = lib.tracks.map((t) => ({ ...t, cues: [], loops: [] }))
    }
    if (options.exportBeatgrid === false) {
      lib.tracks = lib.tracks.map((t) => ({ ...t, beatgrid: null }))
    }

    const profileMap = {
      'rekordbox-usb': 'rekordbox-usb',
      'engine-dj-usb': 'generic-usb',
      'engine-dj': 'generic-usb',
      'virtualdj-usb': 'generic-usb',
      virtualdj: 'generic-usb',
      serato: 'generic-usb',
      traktor: 'generic-usb',
      'generic-usb': 'generic-usb',
      'standard-usb': 'generic-usb',
    }
    const profile = profileMap[target] || 'rekordbox-usb'

    const folderMap = {
      'artist-album': 'artist-album-title',
      'artist-album-title': 'artist-album-title',
      playlist: 'artist-title',
      'artist-title': 'artist-title',
      flat: 'flat',
      title: 'title',
    }
    const resolvedStructure = folderMap[options.folderStructure] || 'artist-album-title'

    sendProgress('local-export-progress', {
      stage: 'planning',
      progress: 5,
      message: `Planning ${target} export to ${mountPoint}...`,
    })

    const report = await usbMod.exportLibraryToUsb(lib, mountPoint, {
      profile,
      folderStructure: resolvedStructure,
      duplicatePolicy: options.duplicatePolicy || 'skip',
      backup: Boolean(options.backup),
      onProgress: (event) => {
        const pct = event.phase === 'copy' && event.total
          ? 10 + Math.round(((event.index + 1) / event.total) * 65)
          : event.phase === 'analysis'
            ? 80
            : event.phase === 'database'
              ? 92
              : 15
        sendProgress('local-export-progress', {
          stage: event.phase,
          progress: Math.min(98, pct),
          currentFile: event.entry?.title || event.file || '',
          completed: (event.index || 0) + (event.phase === 'copy' ? 1 : 0),
          total: event.total || lib.tracks.length,
          message: event.phase === 'copy'
            ? `Copying ${(event.index || 0) + 1}/${event.total || lib.tracks.length}: ${event.entry?.title || ''}`
            : event.phase === 'analysis'
              ? 'Generating Pioneer ANLZ waveform & beatgrid files...'
              : 'Writing DJ hardware database...',
        })
      },
    })

    // Build USB-rewritten library (with paths pointing to copied or verified existing audio files on USB!)
    const copiedMap = new Map()
    const expectedTracksForVerify = []
    for (const entry of report.tracks || []) {
      if (entry.destination && (entry.status === 'copied' || entry.status === 'exported' || entry.status === 'skipped')) {
        copiedMap.set(String(entry.id), entry.destination)
        expectedTracksForVerify.push(entry)
      }
    }
    const usbLib = {
      ...lib,
      tracks: lib.tracks
        .filter((t) => copiedMap.has(String(t.id)))
        .map((t) => ({ ...t, path: copiedMap.get(String(t.id)) })),
    }

    // Write target-specific USB database / crates / playlists onto the USB drive
    let extraFiles = 0
    if (usbLib.tracks.length > 0) {
      if (target === 'virtualdj-usb' || target === 'virtualdj') {
        const vdjMod = await loadBackendModule('library/formats/virtualdj.js')
        if (vdjMod) {
          const vdjDir = path.join(mountPoint, 'VirtualDJ')
          await fs.ensureDir(vdjDir)
          await fs.writeFile(path.join(vdjDir, 'database.xml'), vdjMod.generateVirtualDjXml(usbLib), 'utf8')
          extraFiles += 1
        }
      } else if (target === 'engine-dj-usb' || target === 'engine-dj') {
        const rbMod = await loadBackendModule('library/formats/rekordboxXml.js')
        const engineDir = path.join(mountPoint, 'Engine Library')
        await fs.ensureDir(engineDir)
        if (rbMod) {
          await fs.writeFile(path.join(engineDir, 'SoundItDJ-Engine.xml'), rbMod.generateRekordboxXml(usbLib), 'utf8')
          extraFiles += 1
        }
        await fs.writeFile(path.join(engineDir, 'SoundItDJ-Playlist.m3u8'), generateSimpleM3u(usbLib.tracks), 'utf8')
        extraFiles += 1
      } else if (target === 'serato') {
        const seratoMod = await loadBackendModule('library/formats/serato.js')
        if (seratoMod) {
          const cratesDir = path.join(mountPoint, '_Serato_', 'Subcrates')
          await fs.ensureDir(cratesDir)
          const relPaths = usbLib.tracks.map((t) => path.relative(mountPoint, t.path).replace(/\\/g, '/'))
          await fs.writeFile(path.join(cratesDir, 'Sound It DJ Export.crate'), seratoMod.generateSeratoCrate(relPaths))
          extraFiles += 1
        }
      } else if (target === 'traktor') {
        const simpleMod = await loadBackendModule('library/formats/simple.js')
        if (simpleMod?.generateTraktorNml) {
          const trDir = path.join(mountPoint, 'Traktor')
          await fs.ensureDir(trDir)
          await fs.writeFile(path.join(trDir, 'collection.nml'), simpleMod.generateTraktorNml(usbLib), 'utf8')
          extraFiles += 1
        }
      } else if (target === 'generic-usb' || target === 'standard-usb' || target === 'm3u8') {
        const simpleMod = await loadBackendModule('library/formats/simple.js')
        if (simpleMod?.generateM3u) {
          const playlistsDir = path.join(mountPoint, 'Playlists')
          await fs.ensureDir(playlistsDir)
          const trackById = new Map(usbLib.tracks.map((t) => [String(t.sourceId || t.id), t]))
          const playlistsToWrite = (usbLib.playlists || []).length
            ? usbLib.playlists
            : [{ id: 'default', name: 'Sound It DJ Export', trackIds: usbLib.tracks.map((t) => t.sourceId || t.id) }]
          for (const pl of playlistsToWrite) {
            const plTracks = (pl.trackIds || [])
              .map((id) => trackById.get(String(id)))
              .filter(Boolean)
              .map((t) => ({
                ...t,
                path: path.relative(playlistsDir, t.path).replace(/\\/g, '/'),
              }))
            if (!plTracks.length) continue
            const safeName = String(pl.name || 'Playlist').replace(/[<>:"/\\|?*]+/g, '_').trim() || 'Playlist'
            await fs.writeFile(
              path.join(playlistsDir, `${safeName}.m3u8`),
              simpleMod.generateM3u({ tracks: plTracks }, { playlistName: pl.name }),
              'utf8'
            )
            extraFiles += 1
          }
        }
      }
    }

    const copiedCount = report?.counts?.copied || 0
    const skippedCount = report?.counts?.skipped || 0
    const missingCount = (report?.tracks || []).filter((t) => t.status === 'missing').length
    const firstErr = report?.errors?.[0]?.error || report?.errors?.[0]?.message || null

    if (!report?.ok || (copiedCount === 0 && skippedCount === 0 && lib.tracks.length > 0)) {
      const errMsg = firstErr
        || (missingCount > 0
          ? `0 of ${lib.tracks.length} tracks could be exported because ${missingCount} source audio file(s) were not found on disk. Make sure the original audio files exist on your Mac or external drive.`
          : `0 of ${lib.tracks.length} tracks were copied to ${mountPoint}.`)
      sendProgress('local-export-progress', { stage: 'error', status: 'failed', progress: 0, error: errMsg })
      return {
        success: false,
        error: errMsg,
        report,
        outputPath: mountPoint,
      }
    }

    // Run real post-export USB verification (files, broken links, target DB/playlists)
    let verification = null
    const verifierMod = await loadBackendModule('library/usbVerifier.js')
    if (verifierMod?.verifyUsbExport) {
      sendProgress('local-export-progress', {
        stage: 'verify',
        progress: 96,
        message: 'Verifying exported audio files, playlists, and DJ database integrity...',
      })
      verification = await verifierMod.verifyUsbExport(mountPoint, target, {
        expectedTracks: expectedTracksForVerify,
        expectedPlaylists: usbLib.playlists || [],
      })
    }

    if (verification && !verification.verified) {
      const verifyErr = (verification.errors || []).join('; ') || 'Post-export USB verification failed'
      sendProgress('local-export-progress', {
        stage: 'error',
        status: 'failed',
        progress: 0,
        error: verifyErr,
      })
      return {
        success: false,
        error: verifyErr,
        report,
        verification,
        outputPath: mountPoint,
      }
    }

    const doneMsg = copiedCount > 0
      ? `Exported ${copiedCount} track(s) to ${mountPoint}${skippedCount ? ` (${skippedCount} duplicate(s) skipped)` : ''}!`
      : `All ${skippedCount} track(s) were already present on ${mountPoint} (database & playlists updated).`
    const combinedWarnings = [
      ...(report.warnings || []),
      ...((verification && verification.warnings) || []),
    ]
    sendProgress('local-export-progress', {
      stage: 'complete',
      status: 'completed',
      progress: 100,
      completed: copiedCount,
      total: copiedCount + skippedCount,
      message: doneMsg,
    })

    return {
      success: true,
      report,
      verification,
      filesWritten: copiedCount + extraFiles,
      skippedCount,
      outputPath: mountPoint,
      warnings: combinedWarnings,
    }
  } catch (error) {
    sendProgress('local-export-progress', { stage: 'error', status: 'failed', progress: 0, error: error.message })
    return { success: false, error: error.message }
  }
})

// ── USB Device Detection & Browsing ──────────────────────────────────────────

async function getDevicesModule() {
  const mod = await loadBackendModule('library/devices.js')
  return mod || {
    listDevices: async () => [],
    browseDevice: async () => [],
    browseDeviceTracks: async () => [],
    inspectDeviceLibrary: async () => ({ detected: [], markers: [] }),
    ejectDevice: async () => ({ ejected: true }),
    startDeviceWatcher: () => () => {},
  }
}

ipcMain.handle('get-usb-devices', async () => {
  try {
    const { listDevices } = await getDevicesModule()
    return await listDevices()
  } catch (error) {
    console.error('USB enumeration failed:', error)
    return []
  }
})

ipcMain.handle('browse-usb-device', async (_event, mountPoint, relativePath = '') => {
  const { browseDevice } = await getDevicesModule()
  return browseDevice(mountPoint, relativePath)
})

ipcMain.handle('browse-usb-device-tracks', async (_event, mountPoint) => {
  const { browseDeviceTracks } = await getDevicesModule()
  return browseDeviceTracks(mountPoint)
})

ipcMain.handle('browse-usb-device-library', async (_event, mountPoint) => {
  const { browseDeviceLibrary, browseDeviceTracks } = await getDevicesModule()
  if (typeof browseDeviceLibrary === 'function') {
    return browseDeviceLibrary(mountPoint)
  }
  const tracks = await browseDeviceTracks(mountPoint)
  return { tracks, playlists: [], format: 'folder' }
})

ipcMain.handle('save-usb-device-playlists', async (_event, payload = {}) => {
  const guard = requireElectronEntitlement()
  if (!guard.ok) return { success: false, code: guard.code, error: guard.error }
  const { mountPoint, playlists = [], tracks = [] } = payload
  if (!mountPoint) return { success: false, error: 'mountPoint is required' }
  try {
    const { saveDevicePlaylists } = await getDevicesModule()
    if (typeof saveDevicePlaylists !== 'function') {
      return { success: false, error: 'USB playlist writer unavailable' }
    }
    return await saveDevicePlaylists(mountPoint, playlists, tracks)
  } catch (error) {
    return { success: false, error: error.message }
  }
})

ipcMain.handle('inspect-usb-device', async (_event, mountPoint) => {
  const { inspectDeviceLibrary } = await getDevicesModule()
  return inspectDeviceLibrary(mountPoint)
})

ipcMain.handle('eject-usb-device', async (_event, identifier) => {
  const { ejectDevice } = await getDevicesModule()
  return ejectDevice(identifier)
})

async function getTransferEngineModule() {
  return loadBackendModule('library/transferEngine.js')
}

ipcMain.handle('cancel-local-transfer', async (_event, jobId) => {
  const engine = await getTransferEngineModule()
  if (engine?.cancelTransferJob) {
    return { cancelled: engine.cancelTransferJob(jobId) }
  }
  return { cancelled: false }
})

ipcMain.handle('import-local-from-usb', async (_event, payload = {}) => {
  const { filePaths = [], copyAudio = true, jobId = `usb-import-${Date.now()}` } = payload
  if (!Array.isArray(filePaths) || !filePaths.length) {
    return { success: false, error: 'filePaths array is required', tracks: [] }
  }

  const destTracksDir = path.join(getProfileDir(), 'imported-usb')
  const artworkDir = path.join(getProfileDir(), 'artwork')
  if (copyAudio) await fs.ensureDir(destTracksDir)
  await fs.ensureDir(artworkDir)

  const sendProgress = (jobState) => {
    if (!mainWindow || mainWindow.isDestroyed()) return
    const totalBytes = Number(jobState.totalBytes) || 0
    const bytesTransferred = Number(jobState.bytesTransferred) || 0
    const progress = totalBytes > 0
      ? Math.round((bytesTransferred / totalBytes) * 100)
      : jobState.totalCount > 0
      ? Math.round((jobState.completedCount / jobState.totalCount) * 100)
      : 0

    mainWindow.webContents.send('local-export-progress', {
      id: jobId,
      status: jobState.status === 'completed' ? 'completed' : jobState.status === 'cancelled' ? 'cancelled' : jobState.status === 'failed' ? 'failed' : 'running',
      stage: jobState.status === 'completed' ? 'complete' : jobState.status === 'failed' ? 'error' : 'copying',
      progress,
      currentFile: jobState.currentFile,
      completed: jobState.completedCount,
      total: jobState.totalCount,
      error: jobState.errors?.[0] || null,
    })
  }

  let copiedPathMap = new Map()
  if (copyAudio) {
    const engine = await getTransferEngineModule()
    if (engine?.executeVerifiedTransfer) {
      const transferResult = await engine.executeVerifiedTransfer({
        jobId,
        operation: 'import-from-usb',
        sourcePaths: filePaths,
        destinationDir: destTracksDir,
        onProgress: sendProgress,
      })
      if (transferResult.status === 'failed' || transferResult.status === 'cancelled') {
        return {
          success: false,
          cancelled: transferResult.status === 'cancelled',
          error: transferResult.errors?.[0] || 'Transfer aborted',
          tracks: [],
        }
      }
      for (const item of transferResult.transferredFiles || []) {
        copiedPathMap.set(item.srcPath, item.destPath)
      }
    }
  }

  let mm = null
  try {
    mm = await import('music-metadata')
  } catch {
    mm = null
  }

  const imported = []
  for (const srcPath of filePaths) {
    if (!srcPath || !(await fs.pathExists(srcPath))) continue
    const ext = path.extname(srcPath).toLowerCase()
    const baseFilename = path.basename(srcPath)
    let finalPath = srcPath

    if (copyAudio) {
      if (copiedPathMap.has(srcPath)) {
        finalPath = copiedPathMap.get(srcPath)
      } else {
        let targetPath = path.join(destTracksDir, baseFilename)
        if (await fs.pathExists(targetPath)) {
          const stem = path.basename(baseFilename, ext)
          targetPath = path.join(destTracksDir, `${stem}-${Date.now().toString(36)}${ext}`)
        }
        await fs.copy(srcPath, targetPath)
        finalPath = targetPath
      }
    }

    let stat = null
    try {
      stat = await fs.stat(finalPath)
    } catch {
      stat = null
    }

    let title = path.basename(baseFilename, ext)
    let artist = null
    let album = null
    let genre = null
    let bpm = null
    let key = null
    let duration = null
    let bitrate = null
    let sampleRate = null
    let artwork = null

    if (mm?.parseFile) {
      try {
        const parsed = await mm.parseFile(srcPath)
        const c = parsed.common || {}
        title = c.title || title
        artist = c.artist || null
        album = c.album || null
        genre = Array.isArray(c.genre) ? c.genre[0] : c.genre || null
        bpm = c.bpm ? Number(c.bpm) : null
        key = c.key || null
        duration = parsed.format?.duration || null
        bitrate = parsed.format?.bitrate ? Math.round(parsed.format.bitrate / 1000) : null
        sampleRate = parsed.format?.sampleRate || null

        if (c.picture?.length) {
          const pic = c.picture[0]
          const { nativeImage } = require('electron')
          let thumbData = pic.data
          let thumbExt = /png/i.test(pic.format || '') ? '.png' : /webp/i.test(pic.format || '') ? '.webp' : '.jpg'
          try {
            const img = nativeImage.createFromBuffer(pic.data)
            if (img && !img.isEmpty()) {
              thumbData = img.resize({ width: 64, height: 64 }).toJPEG(82)
              thumbExt = '.jpg'
            }
          } catch {
            // fallback to original picture buffer
          }
          const thumbMod = await loadBackendModule('library/thumbnailCache.js')
          let artFile
          if (thumbMod?.ArtworkThumbnailCache) {
            const thumbCache = new thumbMod.ArtworkThumbnailCache(artworkDir)
            artFile = await thumbCache.getOrCreateThumbnail({
              keySource: pic.data,
              imageBuffer: thumbData,
              ext: thumbExt,
            })
          } else {
            artFile = path.join(artworkDir, `usb-art-${Date.now()}-${Math.random().toString(36).slice(2, 7)}${thumbExt}`)
            await fs.writeFile(artFile, thumbData)
          }
          artwork = `soundit-media://local?path=${encodeURIComponent(artFile)}`
        }
      } catch {
        // non-fatal metadata read failure
      }
    }

    imported.push({
      id: `local-usb-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      title,
      artist,
      album,
      genre,
      bpm,
      key,
      duration,
      bitrate,
      sampleRate,
      artwork,
      path: finalPath,
      filename: path.basename(finalPath),
      fileSize: stat?.size || null,
      format: ext.replace('.', '').toUpperCase(),
      source: copyAudio ? 'usb-copy' : 'usb-link',
      missing: false,
      created_at: new Date().toISOString(),
    })
  }

  return { success: true, importedCount: imported.length, tracks: imported }
})

let stopDeviceWatcher = null
app.whenReady().then(async () => {
  try {
    const { startDeviceWatcher } = await getDevicesModule()
    stopDeviceWatcher = startDeviceWatcher((devices, error) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('usb-devices-changed', {
          devices,
          error: error ? error.message : null,
        })
      }
    })
  } catch (error) {
    console.error('USB watcher failed to start:', error)
  }
})

app.on('before-quit', () => {
  if (stopDeviceWatcher) stopDeviceWatcher()
})

// ── System Folders & App Info ────────────────────────────────────────────────

ipcMain.handle('open-folder', (_event, folderType) => {
  let targetPath = app.getPath('userData')
  switch (folderType) {
    case 'logs':
      targetPath = path.join(app.getPath('userData'), 'logs')
      break
    case 'downloads':
      targetPath = path.join(app.getPath('downloads'), 'SoundItDJ')
      break
    case 'backups':
      targetPath = path.join(getProfileDir(), 'backups')
      break
    case 'appdata':
    default:
      targetPath = app.getPath('userData')
      break
  }
  fs.ensureDirSync(targetPath)
  shell.openPath(targetPath)
  return targetPath
})

ipcMain.handle('open-external', async (_event, targetUrl) => {
  try {
    const parsed = new URL(String(targetUrl || ''))
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return { success: false, error: 'Unsupported URL scheme' }
    }
    await shell.openExternal(parsed.toString())
    return { success: true }
  } catch (err) {
    return { success: false, error: err?.message || 'Invalid URL' }
  }
})

// ── Local Cloud Drives (iCloud Drive, Dropbox, Google Drive) & Snapshot Backups ─

function getCloudDriveConfigFile() {
  return path.join(getProfileDir(), 'cloud-drives.json')
}

async function loadCloudDriveConfig() {
  try {
    const file = getCloudDriveConfigFile()
    if (await fs.pathExists(file)) return await fs.readJson(file)
  } catch {
    // ignore
  }
  return {}
}

async function saveCloudDriveConfig(cfg) {
  const file = getCloudDriveConfigFile()
  await fs.ensureDir(path.dirname(file))
  await fs.writeJson(file, cfg, { spaces: 2 })
}

async function resolveDefaultCloudPaths() {
  const home = os.homedir()
  const candidates = {
    icloud: [
      path.join(home, 'Library/Mobile Documents/com~apple~CloudDocs'),
      path.join(home, 'iCloudDrive'),
    ],
    dropbox: [path.join(home, 'Dropbox')],
    googledrive: [
      path.join(home, 'Google Drive'),
      path.join(home, 'My Drive'),
    ],
  }

  // Inspect Dropbox info.json if present
  try {
    const dbInfoPath = path.join(home, '.dropbox/info.json')
    if (await fs.pathExists(dbInfoPath)) {
      const info = await fs.readJson(dbInfoPath)
      if (info?.personal?.path) candidates.dropbox.unshift(info.personal.path)
      if (info?.business?.path) candidates.dropbox.unshift(info.business.path)
    }
  } catch {
    // ignore
  }

  // Inspect macOS CloudStorage providers (Google Drive Desktop, OneDrive, etc.)
  try {
    const cloudStorageDir = path.join(home, 'Library/CloudStorage')
    if (await fs.pathExists(cloudStorageDir)) {
      const entries = await fs.readdir(cloudStorageDir)
      for (const entry of entries) {
        if (/^GoogleDrive/i.test(entry)) {
          const full = path.join(cloudStorageDir, entry)
          const myDrive = path.join(full, 'My Drive')
          candidates.googledrive.unshift((await fs.pathExists(myDrive)) ? myDrive : full)
        }
      }
    }
  } catch {
    // ignore
  }

  const found = {}
  for (const [id, paths] of Object.entries(candidates)) {
    found[id] = null
    for (const p of paths) {
      if (await fs.pathExists(p)) {
        found[id] = p
        break
      }
    }
  }
  return found
}

ipcMain.handle('detect-cloud-drives', async () => {
  const saved = await loadCloudDriveConfig()
  const detected = await resolveDefaultCloudPaths()
  const meta = [
    { id: 'icloud', name: 'Apple iCloud Drive' },
    { id: 'dropbox', name: 'Dropbox' },
    { id: 'googledrive', name: 'Google Drive' },
  ]
  const drives = []
  for (const m of meta) {
    const connectedPath = saved[m.id]?.path || null
    const detectedPath = detected[m.id] || null
    const activePath = connectedPath || (detectedPath ? path.join(detectedPath, 'Sound It DJ') : null)
    const connected = Boolean(connectedPath && (await fs.pathExists(connectedPath)))
    const snapshotFile = connected ? path.join(connectedPath, 'sounditdj-cloud-snapshot.json') : null
    const hasSnapshot = Boolean(snapshotFile && (await fs.pathExists(snapshotFile)))
    drives.push({
      id: m.id,
      name: m.name,
      installed: Boolean(detectedPath),
      detectedPath,
      connected,
      path: connectedPath || activePath,
      lastSyncedAt: saved[m.id]?.lastSyncedAt || null,
      hasSnapshot,
    })
  }
  return { drives }
})

ipcMain.handle('connect-cloud-drive', async (_event, payload = {}) => {
  const { driveId, customPath = null } = payload
  if (!['icloud', 'dropbox', 'googledrive'].includes(driveId)) {
    return { success: false, error: 'Unsupported cloud drive provider' }
  }
  const detected = await resolveDefaultCloudPaths()
  let targetFolder = customPath

  if (!targetFolder && detected[driveId]) {
    targetFolder = path.join(detected[driveId], 'Sound It DJ')
  }

  if (!targetFolder) {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: `Select your ${driveId === 'icloud' ? 'iCloud Drive' : driveId === 'dropbox' ? 'Dropbox' : 'Google Drive'} folder`,
      properties: ['openDirectory', 'createDirectory'],
    })
    if (res.canceled || !res.filePaths.length) {
      return { success: false, cancelled: true }
    }
    const chosen = res.filePaths[0]
    targetFolder = path.basename(chosen) === 'Sound It DJ' ? chosen : path.join(chosen, 'Sound It DJ')
  }

  await fs.ensureDir(targetFolder)
  const saved = await loadCloudDriveConfig()
  saved[driveId] = {
    ...(saved[driveId] || {}),
    path: targetFolder,
    connectedAt: new Date().toISOString(),
  }
  await saveCloudDriveConfig(saved)
  return { success: true, path: targetFolder }
})

ipcMain.handle('disconnect-cloud-drive', async (_event, driveId) => {
  const saved = await loadCloudDriveConfig()
  delete saved[driveId]
  await saveCloudDriveConfig(saved)
  return { success: true }
})

ipcMain.handle('sync-to-cloud-drive', async (_event, payload = {}) => {
  const { driveId, backupData } = payload
  const saved = await loadCloudDriveConfig()
  const folder = saved[driveId]?.path
  if (!folder) return { success: false, error: 'Cloud drive folder not connected' }
  await fs.ensureDir(folder)
  const snapshotPath = path.join(folder, 'sounditdj-cloud-snapshot.json')
  await fs.writeJson(snapshotPath, backupData, { spaces: 2 })
  const lastSyncedAt = new Date().toISOString()
  saved[driveId].lastSyncedAt = lastSyncedAt
  await saveCloudDriveConfig(saved)
  return { success: true, path: snapshotPath, lastSyncedAt }
})

ipcMain.handle('restore-from-cloud-drive', async (_event, driveId) => {
  const saved = await loadCloudDriveConfig()
  const folder = saved[driveId]?.path
  if (!folder) return { success: false, error: 'Cloud drive folder not connected' }
  const snapshotPath = path.join(folder, 'sounditdj-cloud-snapshot.json')
  if (!(await fs.pathExists(snapshotPath))) {
    return { success: false, error: 'No synced snapshot found in this cloud folder yet' }
  }
  const backup = await fs.readJson(snapshotPath)
  return { success: true, backup }
})

ipcMain.handle('list-local-backups', async () => {
  const backupsDir = path.join(getProfileDir(), 'backups')
  await fs.ensureDir(backupsDir)
  const entries = await fs.readdir(backupsDir, { withFileTypes: true })
  const items = []
  for (const e of entries) {
    if (!e.isFile() || !e.name.endsWith('.json')) continue
    const full = path.join(backupsDir, e.name)
    const st = await fs.stat(full).catch(() => null)
    if (!st) continue
    items.push({
      name: e.name,
      path: full,
      size: st.size,
      createdAt: st.mtime.toISOString(),
    })
  }
  items.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
  return { backups: items, folder: backupsDir }
})

ipcMain.handle('save-backup-snapshot', async (_event, payload = {}) => {
  const { backupData, promptSaveAs = true } = payload
  const backupsDir = path.join(getProfileDir(), 'backups')
  await fs.ensureDir(backupsDir)
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
  const fileName = `sounditdj-backup-${stamp}.json`
  const internalPath = path.join(backupsDir, fileName)
  await fs.writeJson(internalPath, backupData, { spaces: 2 })

  let exportedPath = null
  if (promptSaveAs) {
    const res = await dialog.showSaveDialog(mainWindow, {
      title: 'Export Sound It DJ Backup',
      defaultPath: path.join(app.getPath('downloads'), fileName),
      filters: [{ name: 'Sound It DJ Backup', extensions: ['json'] }],
    })
    if (!res.canceled && res.filePath) {
      await fs.writeJson(res.filePath, backupData, { spaces: 2 })
      exportedPath = res.filePath
    }
  }
  return { success: true, internalPath, exportedPath, fileName }
})

ipcMain.handle('load-backup-snapshot', async (_event, filePath = null) => {
  let target = filePath
  if (!target) {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Select Sound It DJ Backup File',
      properties: ['openFile'],
      filters: [{ name: 'Sound It DJ Backup', extensions: ['json'] }],
    })
    if (res.canceled || !res.filePaths.length) return { success: false, cancelled: true }
    target = res.filePaths[0]
  }
  if (!(await fs.pathExists(target))) return { success: false, error: 'Backup file not found' }
  const backup = await fs.readJson(target)
  return { success: true, backup, filePath: target }
})

ipcMain.handle('delete-backup-snapshot', async (_event, filePath) => {
  const backupsDir = path.resolve(getProfileDir(), 'backups')
  const resolved = path.resolve(String(filePath || ''))
  if (!resolved.startsWith(backupsDir + path.sep)) {
    return { success: false, error: 'Refused to delete file outside backups folder' }
  }
  await fs.remove(resolved)
  return { success: true }
})

ipcMain.handle('get-app-version', () => app.getVersion())
ipcMain.handle('get-platform', () => process.platform)

ipcMain.on('drag-start', (event, filePath) => {
  event.sender.startDrag({
    file: filePath,
    icon: path.join(__dirname, 'build/icon.png'),
  })
})

// ── Intelligent Duplicate Management & Safe Consolidation ────────────────────

async function discoverLocalDjExternalSources() {
  const home = os.homedir()
  const seratoDirs = []
  const rekordboxXmlPaths = []
  const rekordboxDbPaths = []
  const virtualDjXmlPaths = []
  const engineDbPaths = []

  const seratoCandidates = [path.join(home, 'Music', '_Serato_')]
  if (process.platform === 'darwin' && (await fs.pathExists('/Volumes'))) {
    const vols = await fs.readdir('/Volumes').catch(() => [])
    for (const v of vols) {
      seratoCandidates.push(path.join('/Volumes', v, '_Serato_'))
    }
  }
  for (const s of seratoCandidates) {
    if (await fs.pathExists(s)) seratoDirs.push(s)
  }

  for (const p of [
    path.join(home, 'Documents', 'rekordbox', 'rekordbox.xml'),
    path.join(home, 'Music', 'PioneerDJ', 'rekordbox', 'rekordbox.xml'),
    path.join(home, 'Desktop', 'rekordbox.xml'),
  ]) {
    if (await fs.pathExists(p)) rekordboxXmlPaths.push(p)
  }

  for (const p of [
    path.join(home, 'Library', 'Pioneer', 'rekordbox', 'master.db'),
    path.join(home, 'AppData', 'Roaming', 'Pioneer', 'rekordbox', 'master.db'),
  ]) {
    if (await fs.pathExists(p)) rekordboxDbPaths.push(p)
  }

  for (const p of [
    path.join(home, 'Documents', 'VirtualDJ', 'database.xml'),
    path.join(home, 'Library', 'Application Support', 'VirtualDJ', 'database.xml'),
  ]) {
    if (await fs.pathExists(p)) virtualDjXmlPaths.push(p)
  }

  for (const p of [
    path.join(home, 'Music', 'Engine Library', 'Database2', 'm.db'),
  ]) {
    if (await fs.pathExists(p)) engineDbPaths.push(p)
  }

  return { seratoDirs, rekordboxXmlPaths, rekordboxDbPaths, virtualDjXmlPaths, engineDbPaths }
}

function getConsolidationMetaPath() {
  return path.join(getProfileDir(), 'sounditdj-consolidation.json')
}

async function readConsolidationMeta() {
  const metaPath = getConsolidationMetaPath()
  if (await fs.pathExists(metaPath)) {
    return await fs.readJson(metaPath).catch(() => ({ jobs: [] }))
  }
  return { jobs: [] }
}

async function writeConsolidationMeta(data) {
  const metaPath = getConsolidationMetaPath()
  await fs.ensureDir(path.dirname(metaPath))
  await fs.writeJson(metaPath, data, { spaces: 2 })
}

function getLocalLibraryPath() {
  return getLocalLibraryFile()
}

async function readLocalLibrarySafe() {
  try {
    const file = getLocalLibraryFile()
    if (!(await fs.pathExists(file))) {
      return { tracks: [], playlists: [], folders: [] }
    }
    const data = await fs.readJson(file)
    return {
      tracks: Array.isArray(data?.tracks) ? data.tracks : [],
      playlists: Array.isArray(data?.playlists) ? data.playlists : [],
      folders: Array.isArray(data?.folders) ? data.folders : [],
    }
  } catch {
    return { tracks: [], playlists: [], folders: [] }
  }
}

ipcMain.handle('scan-duplicates-local', async (_event, payload = {}) => {
  const guard = requireElectronEntitlement()
  if (!guard.ok) throw new Error(guard.error)
  const dupMod = await loadBackendModule('library/duplicates.js')
  if (!dupMod) throw new Error('Duplicate detection module unavailable')

  const lib = await readLocalLibrarySafe()
  const detectedExternal = await discoverLocalDjExternalSources()
  const externalSources = payload.externalSources || detectedExternal

  return await dupMod.detectDuplicateGroups({
    tracks: payload.tracks || lib.tracks || [],
    playlists: payload.playlists || lib.playlists || [],
    externalSources,
    computeHashes: payload.computeHashes !== false,
    computeFingerprints: payload.computeFingerprints !== false,
  })
})

ipcMain.handle('preview-consolidation-local', async (_event, payload = {}) => {
  const guard = requireElectronEntitlement()
  if (!guard.ok) throw new Error(guard.error)
  const consMod = await loadBackendModule('library/duplicateConsolidation.js')
  if (!consMod) throw new Error('Duplicate consolidation module unavailable')
  return await consMod.previewConsolidation(payload)
})

ipcMain.handle('consolidate-duplicates-local', async (_event, payload = {}) => {
  const guard = requireElectronEntitlement()
  if (!guard.ok) throw new Error(guard.error)
  const consMod = await loadBackendModule('library/duplicateConsolidation.js')
  if (!consMod) throw new Error('Duplicate consolidation module unavailable')

  const lib = await readLocalLibrarySafe()
  const quarantineRoot = path.join(getProfileDir(), 'quarantine')
  const backupRoot = path.join(getProfileDir(), 'consolidation-backups')
  await fs.ensureDir(quarantineRoot)
  await fs.ensureDir(backupRoot)

  const { report, nextLibrary } = await consMod.executeConsolidation({
    ...payload,
    quarantineRoot,
    backupRoot,
    librarySnapshot: lib,
  })

  if (nextLibrary) {
    await fs.writeJson(getLocalLibraryPath(), nextLibrary, { spaces: 2 })
  }

  const meta = await readConsolidationMeta()
  meta.jobs = [report, ...(meta.jobs || [])].slice(0, 50)
  await writeConsolidationMeta(meta)

  return { success: report.status !== 'failed', report, nextLibrary }
})

ipcMain.handle('undo-consolidation-local', async (_event, jobId) => {
  const guard = requireElectronEntitlement()
  if (!guard.ok) throw new Error(guard.error)
  const consMod = await loadBackendModule('library/duplicateConsolidation.js')
  if (!consMod) throw new Error('Duplicate consolidation module unavailable')

  const meta = await readConsolidationMeta()
  const report = (meta.jobs || []).find((j) => j.jobId === jobId)
  if (!report) throw new Error('Consolidation job not found')

  const res = await consMod.undoConsolidation({ report })
  if (res.restoredLibrary) {
    await fs.writeJson(getLocalLibraryPath(), res.restoredLibrary, { spaces: 2 })
  }
  report.status = 'undone'
  await writeConsolidationMeta(meta)
  return res
})

ipcMain.handle('get-quarantine-local', async () => {
  const meta = await readConsolidationMeta()
  const jobs = meta.jobs || []
  const entries = jobs.flatMap((j) => j.quarantined || [])
  const pending = jobs.flatMap((j) => j.pendingOffline || []).filter((p) => p.status === 'pending_offline')
  return { jobs, entries, pending }
})

ipcMain.handle('purge-quarantine-local', async (_event, payload = {}) => {
  const consMod = await loadBackendModule('library/duplicateConsolidation.js')
  if (!consMod) throw new Error('Duplicate consolidation module unavailable')

  const meta = await readConsolidationMeta()
  const report = (meta.jobs || []).find((j) => j.jobId === payload.jobId)
  if (!report) throw new Error('Consolidation job not found')

  const res = await consMod.purgeQuarantineJob({ report, force: Boolean(payload.force) })
  await writeConsolidationMeta(meta)
  return res
})

// ── Native Audio PCM Decoder (bypasses Electron 28 Chromium decodeAudioData crash) ──

function parseWavPcmBuffer(buf) {
  if (!buf || buf.length < 44) throw new Error('Invalid WAV buffer')
  if (buf.subarray(0, 4).toString('ascii') !== 'RIFF' || buf.subarray(8, 12).toString('ascii') !== 'WAVE') {
    throw new Error('Not a valid RIFF/WAVE file')
  }
  let offset = 12
  let audioFormat = 1
  let channels = 1
  let sampleRate = 44100
  let bitsPerSample = 16
  let dataStart = -1
  let dataSize = 0

  while (offset + 8 <= buf.length) {
    const chunkId = buf.subarray(offset, offset + 4).toString('ascii')
    const chunkSize = buf.readUInt32LE(offset + 4)
    const bodyStart = offset + 8
    if (chunkId === 'fmt ' && bodyStart + 16 <= buf.length) {
      audioFormat = buf.readUInt16LE(bodyStart)
      channels = Math.max(1, buf.readUInt16LE(bodyStart + 2))
      sampleRate = buf.readUInt32LE(bodyStart + 4) || 44100
      bitsPerSample = buf.readUInt16LE(bodyStart + 14) || 16
    } else if (chunkId === 'data') {
      dataStart = bodyStart
      dataSize = Math.min(chunkSize, buf.length - bodyStart)
      break
    }
    offset = bodyStart + chunkSize + (chunkSize % 2)
  }

  if (dataStart < 0 || dataSize <= 0) throw new Error('WAV data chunk not found')
  const bytesPerSample = Math.max(1, bitsPerSample >> 3)
  const totalFrames = Math.floor(dataSize / (bytesPerSample * channels))
  const mono = new Float32Array(totalFrames)

  for (let i = 0; i < totalFrames; i += 1) {
    let sum = 0
    for (let ch = 0; ch < channels; ch += 1) {
      const pos = dataStart + (i * channels + ch) * bytesPerSample
      if (pos + bytesPerSample > buf.length) break
      if (audioFormat === 3 && bitsPerSample === 32) {
        sum += buf.readFloatLE(pos)
      } else if (bitsPerSample === 16) {
        sum += buf.readInt16LE(pos) / 32768
      } else if (bitsPerSample === 24) {
        const b0 = buf[pos]
        const b1 = buf[pos + 1]
        const b2 = buf[pos + 2]
        const val = (b0 | (b1 << 8) | ((b2 << 24) >> 8))
        sum += val / 8388608
      } else if (bitsPerSample === 32) {
        sum += buf.readInt32LE(pos) / 2147483648
      } else {
        sum += (buf[pos] - 128) / 128
      }
    }
    mono[i] = sum / channels
  }

  return {
    sampleRate,
    duration: sampleRate > 0 ? totalFrames / sampleRate : 0,
    pcm: mono,
  }
}

async function getLocalAnalysisCache() {
  if (!localAnalysisCacheInstance) {
    const mod = await loadBackendModule('library/analysisCache.js')
    if (mod?.LocalAnalysisCache) {
      localAnalysisCacheInstance = new mod.LocalAnalysisCache(
        path.join(getProfileDir(), 'sounditdj-analysis-cache.json')
      )
    }
  }
  return localAnalysisCacheInstance
}

ipcMain.handle('lookup-analysis-cache', async (_event, tracks = []) => {
  try {
    const cache = await getLocalAnalysisCache()
    if (!cache) return {}
    return await cache.lookupBatch(Array.isArray(tracks) ? tracks : [])
  } catch {
    return {}
  }
})

ipcMain.handle('save-analysis-cache', async (_event, entries = []) => {
  try {
    const cache = await getLocalAnalysisCache()
    if (!cache) return { updated: 0 }
    const updated = await cache.upsertBatch(Array.isArray(entries) ? entries : [])
    return { updated }
  } catch (err) {
    return { updated: 0, error: err.message }
  }
})

ipcMain.handle('decode-audio-local', async (_event, payload = {}) => {
  try {
    let filePath = payload?.path || ''
    if (!filePath && payload?.url && String(payload.url).startsWith('soundit-media://')) {
      try {
        filePath = new URL(payload.url).searchParams.get('path') || ''
      } catch {
        filePath = ''
      }
    }
    if (!filePath || !(await fs.pathExists(filePath))) {
      return { ok: false, error: 'Audio file not found on disk' }
    }

    const ext = path.extname(filePath).toLowerCase()
    if (ext === '.wav') {
      const wavBuf = await fs.readFile(filePath)
      const parsed = parseWavPcmBuffer(wavBuf)
      return { ok: true, ...parsed }
    }

    const { execFile } = require('child_process')
    const execAsync = (cmd, args) => new Promise((resolve, reject) => {
      execFile(cmd, args, { timeout: 60000, maxBuffer: 64 * 1024 * 1024 }, (err, stdout, stderr) => {
        if (err) reject(new Error(stderr || err.message))
        else resolve(stdout)
      })
    })

    if (process.platform === 'darwin') {
      const tmpWav = path.join(os.tmpdir(), `sidj-pcm-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.wav`)
      try {
        await execAsync('/usr/bin/afconvert', [
          filePath,
          '-o', tmpWav,
          '-f', 'WAVE',
          '-d', 'LEF32@22050',
          '-c', '1',
          '--mix',
        ])
        const wavBuf = await fs.readFile(tmpWav)
        const parsed = parseWavPcmBuffer(wavBuf)
        // Downsample long sets (>15 min) so IPC transfer remains lightweight
        const maxSamples = 22050 * 900
        if (parsed.pcm.length > maxSamples) {
          const factor = Math.ceil(parsed.pcm.length / maxSamples)
          const reduced = new Float32Array(Math.floor(parsed.pcm.length / factor))
          for (let i = 0; i < reduced.length; i += 1) {
            reduced[i] = parsed.pcm[i * factor]
          }
          return {
            ok: true,
            sampleRate: Math.round(parsed.sampleRate / factor),
            duration: parsed.duration,
            pcm: reduced,
          }
        }
        return { ok: true, ...parsed }
      } finally {
        await fs.remove(tmpWav).catch(() => {})
      }
    }

    // Fallback for Windows / Linux if ffmpeg is on PATH
    const ffmpegCmd = process.env.FFMPEG_PATH || 'ffmpeg'
    const tmpWav = path.join(os.tmpdir(), `sidj-pcm-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.wav`)
    try {
      await execAsync(ffmpegCmd, ['-y', '-i', filePath, '-ac', '1', '-ar', '22050', '-c:a', 'pcm_f32le', tmpWav])
      const wavBuf = await fs.readFile(tmpWav)
      return { ok: true, ...parseWavPcmBuffer(wavBuf) }
    } finally {
      await fs.remove(tmpWav).catch(() => {})
    }
  } catch (err) {
    return { ok: false, error: err.message || 'PCM decode failed' }
  }
})
