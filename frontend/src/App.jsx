import React, { Suspense, lazy, useState, useEffect, useCallback, useRef } from 'react'
import { Routes, Route, Navigate, useLocation, useNavigate } from 'react-router-dom'
import { FolderInput } from 'lucide-react'
import toast from 'react-hot-toast'

import TopNav from '@components/TopNav'
import Sidebar from '@components/Sidebar'
import GlobalAudioPlayer from '@components/GlobalAudioPlayer'
import LibraryView from '@pages/LibraryView'

// Defer secondary screens and public routes so startup pays for the library only.
const ImportView = lazy(() => import('@pages/ImportView'))
const ExportView = lazy(() => import('@pages/ExportView'))
const ToolsView = lazy(() => import('@pages/ToolsView'))
const IntegrationView = lazy(() => import('@pages/IntegrationView'))
const SettingsView = lazy(() => import('@pages/SettingsView'))
const Auth = lazy(() => import('@pages/Auth'))
const AdminControlPanel = lazy(() => import('@pages/AdminControlPanel'))
const LandingPage = lazy(() => import('@pages/LandingPage'))
const DownloadPage = lazy(() => import('@pages/DownloadPage'))
const PricingPage = lazy(() => import('@pages/PricingPage'))
const VerifyEmailPage = lazy(() => import('@pages/VerifyEmailPage'))
const AboutPage = lazy(() => import('@pages/AboutPage'))
const FAQPage = lazy(() => import('@pages/FAQPage'))
const ContactPage = lazy(() => import('@pages/ContactPage'))
const GuidesPage = lazy(() => import('@pages/GuidesPage'))
const WebPortal = lazy(() => import('@pages/WebPortal'))

function ScreenLoading({ label = 'Loading workspace…' }) {
  return <div className="h-full min-h-0 w-full flex items-center justify-center bg-background-primary text-brand-accent text-xs">{label}</div>
}

import useAuthStore from '@store/authStore'
import useAdminStore from '@store/adminStore'
import useLibraryStore, { needsDspAnalysis } from '@store/libraryStore'
import { trackPageVisit } from './utils/telemetry'
import axios from './config/axios.js'

class AppErrorBoundary extends React.Component {
  constructor(props) {
    super(props)
    this.state = { error: null }
  }
  static getDerivedStateFromError(error) {
    return { error }
  }
  componentDidCatch(error, info) {
    console.error('UI ErrorBoundary caught:', error, info)
  }
  render() {
    if (this.state.error) {
      return (
        <div className="h-screen w-screen bg-[#00101D] text-[#e8e8e8] flex flex-col items-center justify-center p-6 text-center gap-4">
          <div className="text-lg font-bold text-[#FAE1AF] uppercase tracking-wider">
            Something went wrong in this view
          </div>
          <div className="max-w-lg text-xs font-mono bg-[#051626] border border-[#1a3a5c] rounded-lg p-3 text-red-300 break-all">
            {this.state.error?.message || 'Unexpected UI error'}
          </div>
          <button
            onClick={() => this.setState({ error: null })}
            className="px-5 py-2 rounded-lg bg-[#FAE1AF] text-[#00101D] text-xs font-bold uppercase tracking-wider"
          >
            Recover View
          </button>
        </div>
      )
    }
    return this.props.children
  }
}

function FullScreenLoader({ label = 'LOADING SOUND IT DJ' }) {
  const [showLabel, setShowLabel] = React.useState(false)
  
  React.useEffect(() => {
    const t = setTimeout(() => setShowLabel(true), 800)
    return () => clearTimeout(t)
  }, [])

  return (
    <div className="h-screen w-screen bg-[#00101D] flex flex-col items-center justify-center gap-6 select-none">
      <div className="flex flex-col items-center gap-4">
        <img 
          src="./brandmark.png" 
          alt="Sound It DJ Emblem" 
          className="h-24 w-auto object-contain animate-pulse drop-shadow-[0_0_20px_rgba(250,225,175,0.35)]" 
        />
        <img 
          src="./logo.png" 
          alt="SOUND IT DJ" 
          className="h-7 w-auto object-contain" 
        />
      </div>
      <div className="flex items-center gap-2">
        <div className="w-1.5 h-1.5 rounded-full bg-[#FAE1AF] animate-ping" />
        <div className={`text-[#FAE1AF] font-mono text-[11px] tracking-[0.35em] uppercase font-semibold transition-opacity duration-700 ${showLabel ? 'opacity-100' : 'opacity-0'}`}>
          {label}
        </div>
      </div>
    </div>
  )
}

function MainApp() {
  const [activeTab, setActiveTab] = useState('library')
  const [activeSubItem, setActiveSubItem] = useState('all-tracks')
  const [importSection, setImportSection] = useState('serato')
  const [showHealthPanel, setShowHealthPanel] = useState(false)
  const [externalExportRequest, setExternalExportRequest] = useState(null)
  const [isExternalDragOver, setIsExternalDragOver] = useState(false)

  const [pendingDropDuplicates, setPendingDropDuplicates] = useState(null)

  const commitDroppedImport = useCallback(async ({
    result,
    tracksToImport,
    targetPlaylistId,
    targetPlaylistName,
    allowDuplicate = false,
    skippedCount = 0,
  }) => {
    const {
      mergeImportedLibrary,
      addTrackToPlaylist,
      autoAnalyzeOnImport,
      enqueueAnalysis,
    } = useLibraryStore.getState()

    if (!tracksToImport.length) {
      toast(`Skipped ${skippedCount} duplicate track(s) — nothing new to add.`)
      return
    }

    // Merge into library (for playlists, omit auto-generated folder playlists when dropping directly into a chosen playlist)
    await mergeImportedLibrary({
      tracks: tracksToImport,
      playlists: targetPlaylistId ? [] : (result?.playlists || []),
      folders: targetPlaylistId ? [] : (result?.folders || []),
    })

    // Resolve final track IDs from the store (matching either by path or ID)
    const latestTracks = useLibraryStore.getState().tracks || []
    const byPath = new Map(latestTracks.map((t) => [String(t.path || '').toLowerCase(), t]))
    const byId = new Map(latestTracks.map((t) => [String(t.id), t]))
    const resolvedTracks = tracksToImport
      .map((t) => byPath.get(String(t.path || '').toLowerCase()) || byId.get(String(t.id)) || t)
      .filter(Boolean)

    if (targetPlaylistId) {
      for (const tr of resolvedTracks) {
        await addTrackToPlaylist(targetPlaylistId, tr.id, { allowDuplicate }).catch(() => {})
      }
    }

    if (autoAnalyzeOnImport) {
      const needDsp = resolvedTracks.filter(needsDspAnalysis).map((t) => t.id)
      if (needDsp.length) enqueueAnalysis(needDsp)
    }

    const skipSuffix = skippedCount > 0 ? ` (${skippedCount} duplicate(s) skipped)` : ''
    if (targetPlaylistId) {
      const plLabel = targetPlaylistName || useLibraryStore.getState().playlists.find((p) => String(p.id) === String(targetPlaylistId))?.name || 'playlist'
      toast.success(`Added ${resolvedTracks.length} track(s) to "${plLabel}"${skipSuffix}`)
    } else {
      toast.success(
        `Imported ${resolvedTracks.length} track(s)${result?.playlists?.length ? ` across ${result.playlists.length} playlist(s)` : ''}${skipSuffix}`
      )
    }
  }, [])

  const handleDroppedFilePaths = useCallback(async (paths = [], explicitPlaylistId = null, explicitPlaylistName = null) => {
    const cleanPaths = (paths || []).filter(Boolean)
    if (!cleanPaths.length) return

    const store = useLibraryStore.getState()
    const { setImportProgress } = store

    // Target playlist: either the sidebar playlist dropped onto, OR the currently open playlist view
    const openPlaylistId = activeSubItem?.startsWith('playlist-')
      ? activeSubItem.replace('playlist-', '')
      : null
    const targetPlaylistId = explicitPlaylistId || openPlaylistId || null
    const targetPlaylistObj = targetPlaylistId
      ? (store.playlists || []).find((p) => String(p.id) === String(targetPlaylistId)) || null
      : null
    const targetPlaylistName = explicitPlaylistName || targetPlaylistObj?.name || null

    if (window.electronAPI?.importDroppedPaths) {
      const toastId = toast.loading(
        targetPlaylistName
          ? `Scanning ${cleanPaths.length} dropped item(s) for "${targetPlaylistName}"...`
          : `Importing ${cleanPaths.length} dropped item(s)...`
      )
      setImportProgress({
        active: true,
        status: 'running',
        stage: 'parse',
        source: 'Drag & Drop',
        message: `Scanning ${cleanPaths.length} dropped item(s)...`,
        analyzed: 0,
        total: 0,
        failed: 0,
      })
      try {
        const result = await window.electronAPI.importDroppedPaths({
          droppedPaths: cleanPaths,
          analyzeAudio: true,
          preserveSubfolders: !targetPlaylistId,
        })
        if (result?.tracks?.length) {
          const latestStore = useLibraryStore.getState()
          const existingByPath = new Map(
            (latestStore.tracks || []).map((t) => [String(t.path || '').toLowerCase(), t])
          )
          const existingBySig = new Set(
            (latestStore.tracks || []).map((t) =>
              `${String(t.title || '').trim().toLowerCase()}|${String(t.artist || '').trim().toLowerCase()}|${String(t.filename || '').trim().toLowerCase()}`
            )
          )
          const playlistTrackIdSet = new Set(
            (targetPlaylistObj?.trackIds || []).map(String)
          )

          const newTracks = []
          const duplicateTracks = []

          for (const tr of result.tracks) {
            const pKey = String(tr.path || '').toLowerCase()
            const sig = `${String(tr.title || '').trim().toLowerCase()}|${String(tr.artist || '').trim().toLowerCase()}|${String(tr.filename || '').trim().toLowerCase()}`
            const existingInLib = (pKey && existingByPath.get(pKey)) || null
            const isDupInLib = Boolean(existingInLib || existingBySig.has(sig))
            const isDupInPlaylist = Boolean(
              targetPlaylistId && existingInLib && playlistTrackIdSet.has(String(existingInLib.id))
            )

            // If dropping into a playlist: flag as duplicate if already in that playlist OR already in library
            if (targetPlaylistId ? (isDupInPlaylist || isDupInLib) : isDupInLib) {
              duplicateTracks.push({
                ...tr,
                _existingInPlaylist: isDupInPlaylist,
                _existingInLibrary: isDupInLib,
              })
            } else {
              newTracks.push(tr)
            }
          }

          toast.dismiss(toastId)

          if (duplicateTracks.length > 0) {
            setPendingDropDuplicates({
              result,
              newTracks,
              duplicateTracks,
              targetPlaylistId,
              targetPlaylistName,
            })
          } else {
            await commitDroppedImport({
              result,
              tracksToImport: newTracks,
              targetPlaylistId,
              targetPlaylistName,
              allowDuplicate: false,
            })
          }
        } else {
          toast('No supported audio or DJ library files found in dropped item(s).', { id: toastId })
        }
      } catch (err) {
        toast.error(err?.message || 'Failed to import dropped files', { id: toastId })
      } finally {
        setImportProgress({ active: false, status: 'complete', stage: 'complete' })
      }
    }
  }, [activeSubItem, commitDroppedImport])

  // Resume unfinished analysis jobs cleanly after system sleep / laptop lid wake
  useEffect(() => {
    if (!window.electronAPI?.onSystemPowerEvent) return undefined
    return window.electronAPI.onSystemPowerEvent((evt) => {
      if (evt?.type === 'resume') {
        useLibraryStore.getState().resumePersistedAnalysisJob({ includeAutoScan: false }).catch(() => {})
      }
    })
  }, [])

  // Listen to Electron preload global file/folder drop event
  useEffect(() => {
    const onFilesDropped = (e) => {
      setIsExternalDragOver(false)
      const detail = e.detail
      const paths = Array.isArray(detail)
        ? detail.map((f) => f?.path).filter(Boolean)
        : (detail?.paths || [])
      const targetPlaylistId = detail?.targetPlaylistId || null
      const targetPlaylistName = detail?.targetPlaylistName || null
      if (paths.length) {
        handleDroppedFilePaths(paths, targetPlaylistId, targetPlaylistName)
      }
    }
    const onWindowDragEnter = (e) => {
      if (e.dataTransfer?.types && Array.from(e.dataTransfer.types).includes('Files')) {
        setIsExternalDragOver(true)
      }
    }
    const onWindowDragOver = (e) => {
      if (e.dataTransfer?.types && Array.from(e.dataTransfer.types).includes('Files')) {
        e.preventDefault()
        setIsExternalDragOver(true)
      }
    }
    const onWindowDragLeave = (e) => {
      if (e.clientX <= 0 || e.clientY <= 0 || e.relatedTarget === null) {
        setIsExternalDragOver(false)
      }
    }
    const clearDrag = () => setIsExternalDragOver(false)

    window.addEventListener('files-dropped', onFilesDropped)
    window.addEventListener('dragenter', onWindowDragEnter)
    window.addEventListener('dragover', onWindowDragOver)
    window.addEventListener('dragleave', onWindowDragLeave)
    window.addEventListener('blur', clearDrag)
    return () => {
      window.removeEventListener('files-dropped', onFilesDropped)
      window.removeEventListener('dragenter', onWindowDragEnter)
      window.removeEventListener('dragover', onWindowDragOver)
      window.removeEventListener('dragleave', onWindowDragLeave)
      window.removeEventListener('blur', clearDrag)
    }
  }, [handleDroppedFilePaths])

  // Browser fallback drop (uploads audio files / walked folder entries when not running inside Electron)
  const handleBrowserDrop = async (e) => {
    setIsExternalDragOver(false)
    if (window.electronAPI?.isElectron) return
    const items = Array.from(e.dataTransfer?.items || [])
    const rawFiles = Array.from(e.dataTransfer?.files || [])
    if (!rawFiles.length && !items.length) return
    e.preventDefault()

    const AUDIO_RE = /\.(mp3|wav|flac|aiff|aif|m4a|aac|ogg|alac|opus)$/i
    const gathered = []
    const walkEntry = (entry) => new Promise((resolve) => {
      if (!entry) return resolve()
      if (entry.isFile) {
        entry.file((file) => {
          if (AUDIO_RE.test(file.name)) gathered.push(file)
          resolve()
        }, () => resolve())
      } else if (entry.isDirectory) {
        const reader = entry.createReader()
        const readBatch = () => {
          reader.readEntries(async (entries) => {
            if (!entries.length) return resolve()
            for (const child of entries) await walkEntry(child)
            readBatch()
          }, () => resolve())
        }
        readBatch()
      } else {
        resolve()
      }
    })

    if (items.some((it) => typeof it.webkitGetAsEntry === 'function')) {
      for (const it of items) await walkEntry(it.webkitGetAsEntry())
    } else {
      for (const f of rawFiles) {
        if (AUDIO_RE.test(f.name)) gathered.push(f)
      }
    }

    if (!gathered.length) {
      toast('Drop MP3, WAV, FLAC, AIFF, or M4A audio files to import.')
      return
    }
    const toastId = toast.loading(`Uploading ${gathered.length} audio file(s)...`)
    let uploaded = 0
    for (const file of gathered) {
      const fd = new FormData()
      fd.append('audio', file)
      try {
        await axios.post('/api/library/upload', fd, { headers: { 'Content-Type': 'multipart/form-data' } })
        uploaded += 1
      } catch {
        // continue remaining
      }
    }
    await useLibraryStore.getState().fetchTracks()
    toast.success(`Imported ${uploaded} of ${gathered.length} audio file(s)`, { id: toastId })
  }

  const handleTabChange = (tab) => {
    setActiveTab(tab)
    switch (tab) {
      case 'library':
        if (!activeSubItem || ['converter', 'shazam', 'account'].includes(activeSubItem)) {
          setActiveSubItem('all-tracks')
        }
        break
      case 'import':
        break
      case 'export':
        break
      case 'tools':
        setActiveSubItem('converter')
        break
      case 'integration':
        setActiveSubItem('shazam')
        break
      case 'settings':
        setActiveSubItem('account')
        break
    }
  }

  const handleSidebarSubItem = (subItem) => {
    setActiveSubItem(subItem)
    if (activeTab === 'import' || activeTab === 'export') {
      setActiveTab('library')
    }
  }

  const renderMainContent = () => {
    switch (activeTab) {
      case 'library':
        return (
          <LibraryView
            activeSubItem={activeSubItem}
            showHealthPanel={showHealthPanel}
            onCloseHealth={() => setShowHealthPanel(false)}
            externalExportRequest={externalExportRequest}
            onConsumeExportRequest={() => setExternalExportRequest(null)}
          />
        )
      case 'import':
        return (
          <ImportView
            initialSection={importSection}
            onGoToLibrary={() => {
              setActiveSubItem('all-tracks')
              setActiveTab('library')
            }}
          />
        )
      case 'export':
        return <ExportView />
      case 'tools':
        return <ToolsView activeSubItem={activeSubItem} />
      case 'integration':
        return <IntegrationView activeSubItem={activeSubItem} />
      case 'settings':
        return <SettingsView activeSubItem={activeSubItem} />
      default:
        return <LibraryView activeSubItem={activeSubItem} />
    }
  }

  return (
    <div
      onDrop={handleBrowserDrop}
      className="h-screen w-screen flex flex-col bg-background-primary overflow-hidden relative"
    >
      {isExternalDragOver && (
        <div className="fixed inset-0 z-[90] bg-background-primary/50 border-2 border-dashed border-brand-accent flex flex-col items-center justify-center gap-2 pointer-events-none animate-fade-in">
          <div className="px-6 py-4 rounded-2xl bg-background-secondary/95 border border-brand-accent/60 shadow-2xl flex flex-col items-center gap-2">
            <div className="w-12 h-12 rounded-xl bg-brand-accent/20 border border-brand-accent/50 flex items-center justify-center">
              <FolderInput className="w-6 h-6 text-brand-accent" />
            </div>
            <div className="text-sm font-bold text-text-primary">Drop onto a Playlist or anywhere in Library</div>
            <div className="text-[11px] text-text-secondary">
              Songs &amp; folders dropped on a playlist will be added straight into that playlist
            </div>
          </div>
        </div>
      )}

      {/* Duplicate Tracks Prompt Modal (Add Anyway vs Skip Duplicates) */}
      {pendingDropDuplicates && (
        <div className="fixed inset-0 z-[100] bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-[#181f28] border border-border rounded-xl shadow-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-border/70">
              <h3 className="text-sm font-bold text-text-primary">
                Already Added — {pendingDropDuplicates.duplicateTracks.length} Track(s) Found
              </h3>
              <p className="text-xs text-text-secondary mt-1">
                {pendingDropDuplicates.targetPlaylistName
                  ? `Some dropped songs are already in your library or "${pendingDropDuplicates.targetPlaylistName}".`
                  : 'Some dropped songs are already in your Sound It DJ library.'}
              </p>
            </div>

            <div className="px-5 py-3 max-h-48 overflow-y-auto space-y-1.5 bg-background-primary/40">
              {pendingDropDuplicates.duplicateTracks.slice(0, 10).map((t, i) => (
                <div key={`${t.path || t.id}-${i}`} className="flex items-center justify-between gap-2 text-xs">
                  <span className="text-text-primary truncate">
                    {t.title || t.filename || 'Unknown Track'}
                  </span>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 shrink-0">
                    {t._existingInPlaylist ? 'In Playlist' : 'In Library'}
                  </span>
                </div>
              ))}
              {pendingDropDuplicates.duplicateTracks.length > 10 && (
                <div className="text-[11px] text-text-muted italic pt-1">
                  +{pendingDropDuplicates.duplicateTracks.length - 10} more duplicate track(s)
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-border/70 flex flex-wrap items-center justify-end gap-2 bg-[#141a22]">
              <button
                onClick={() => setPendingDropDuplicates(null)}
                className="px-3 py-1.5 rounded-lg text-xs font-medium text-text-secondary hover:text-text-primary hover:bg-background-tertiary transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={async () => {
                  const ctx = pendingDropDuplicates
                  setPendingDropDuplicates(null)
                  await commitDroppedImport({
                    result: ctx.result,
                    tracksToImport: ctx.newTracks,
                    targetPlaylistId: ctx.targetPlaylistId,
                    targetPlaylistName: ctx.targetPlaylistName,
                    allowDuplicate: false,
                    skippedCount: ctx.duplicateTracks.length,
                  })
                }}
                className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-background-tertiary hover:bg-background-elevated text-text-primary border border-border transition-colors"
              >
                Skip Duplicates{pendingDropDuplicates.newTracks.length > 0 ? ` (Add ${pendingDropDuplicates.newTracks.length} New)` : ''}
              </button>
              <button
                onClick={async () => {
                  const ctx = pendingDropDuplicates
                  setPendingDropDuplicates(null)
                  await commitDroppedImport({
                    result: ctx.result,
                    tracksToImport: [...ctx.newTracks, ...ctx.duplicateTracks],
                    targetPlaylistId: ctx.targetPlaylistId,
                    targetPlaylistName: ctx.targetPlaylistName,
                    allowDuplicate: true,
                    skippedCount: 0,
                  })
                }}
                className="px-3.5 py-1.5 rounded-lg text-xs font-bold bg-brand-accent hover:bg-brand-accent-hover text-brand-primary transition-colors"
              >
                Add Anyway ({pendingDropDuplicates.newTracks.length + pendingDropDuplicates.duplicateTracks.length})
              </button>
            </div>
          </div>
        </div>
      )}
      <GlobalAudioPlayer />
      <TopNav
        activeTab={activeTab}
        onTabChange={handleTabChange}
        onOpenImportProgress={() => setImportSection('progress')}
      />

      <div className="flex-1 flex min-h-0">
        {activeTab !== 'settings' && (
          <Sidebar
            activeTab={activeTab}
            activeSubItem={activeSubItem}
            onSubItemChange={handleSidebarSubItem}
            onHealthClick={() => {
              setActiveTab('library')
              setShowHealthPanel(true)
            }}
            onOpenExportModal={(droppedTracks, targetDevice, playlistObj = null) => {
              setActiveTab('library')
              setExternalExportRequest({
                tracks: droppedTracks,
                device: targetDevice,
                playlist: playlistObj,
                key: Date.now(),
              })
            }}
          />
        )}

        <main className="flex-1 min-w-0 overflow-x-hidden overflow-y-hidden">
          <Suspense fallback={<ScreenLoading />}>{renderMainContent()}</Suspense>
        </main>
      </div>
    </div>
  )
}

function App() {
  const location = useLocation()
  const navigate = useNavigate()
  const isAdminHost = typeof window !== 'undefined' && window.location.hostname === 'admin.sounditdj.cloud'
  const isAdminRoute = isAdminHost || location.pathname.startsWith('/admin')

  const { isAuthenticated, isCloudConnected, isInitializing, initializeAuth, exchangeDesktopCode, refreshEntitlement } = useAuthStore((state) => ({
    isAuthenticated: state.isAuthenticated,
    isCloudConnected: state.isCloudConnected,
    isInitializing: state.isInitializing,
    initializeAuth: state.initializeAuth,
    exchangeDesktopCode: state.exchangeDesktopCode,
    refreshEntitlement: state.refreshEntitlement,
  }))

  const handledCallbackRef = useRef('')

  const handleDesktopCallback = useCallback(async (payload) => {
    if (!payload || typeof payload !== 'object') return
    const key = `${payload.type || ''}:${payload.code || ''}:${payload.url || ''}:${payload.receivedAt || ''}`
    if (handledCallbackRef.current === key) return
    handledCallbackRef.current = key

    try {
      if (payload.code) {
        const res = await exchangeDesktopCode(payload.code)
        toast.success(
          payload.type === 'billing' || res?.purpose === 'billing'
            ? 'Payment synced from sounditdj.cloud! Pro features are now unlocked.'
            : `Signed in as ${res?.user?.email || 'your Sound It DJ account'}!`
        )
        if (window.location.hash.includes('/auth')) {
          navigate('/', { replace: true })
        }
        return
      }
      if (payload.type === 'billing') {
        await refreshEntitlement?.()
        toast.success('Subscription status synced from sounditdj.cloud!')
      }
    } catch (err) {
      toast.error(err?.message || 'Could not complete sounditdj:// web callback')
    }
  }, [exchangeDesktopCode, refreshEntitlement, navigate])

  const isAdminAuthenticated = useAdminStore((state) => state.isAuthenticated)
  const isAdminInitializing = useAdminStore((state) => state.isInitializing)
  const initializeAdmin = useAdminStore((state) => state.initializeAdmin)

  useEffect(() => {
    initializeAuth()
    initializeAdmin()
  }, [initializeAuth, initializeAdmin])

  useEffect(() => {
    if (!window.electronAPI?.isElectron) return undefined
    let active = true
    window.electronAPI.consumePendingCallback?.()
      .then((pending) => {
        if (active && pending) handleDesktopCallback(pending)
      })
      .catch(() => {})
    const unsub = window.electronAPI.onDesktopCallback?.((payload) => {
      if (active && payload) handleDesktopCallback(payload)
    })
    return () => {
      active = false
      unsub?.()
    }
  }, [handleDesktopCallback])

  useEffect(() => {
    if (!isAdminRoute) {
      trackPageVisit(location.pathname)
    }
  }, [isAdminRoute, location.pathname])

  if (isAdminRoute) {
    if (isAdminInitializing) {
      return <FullScreenLoader label="ADMIN" />
    }

    return (
      <AppErrorBoundary>
        <Suspense fallback={<FullScreenLoader label="ADMIN" />}><Routes>
          <Route path="/admin/*" element={<AdminControlPanel key={isAdminAuthenticated ? 'admin-authenticated' : 'admin-guest'} />} />
          {isAdminHost ? (
            <Route path="*" element={<AdminControlPanel key={isAdminAuthenticated ? 'admin-authenticated' : 'admin-guest'} />} />
          ) : (
            <Route path="*" element={<Navigate to="/admin" replace />} />
          )}
        </Routes></Suspense>
      </AppErrorBoundary>
    )
  }

  if (isInitializing) {
    return <FullScreenLoader />
  }

  const isDesktop = window.electronAPI?.isElectron

  if (!isDesktop) {
    return (
      <Suspense fallback={<FullScreenLoader />}><Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="/pricing" element={<PricingPage />} />
        <Route path="/download" element={<DownloadPage />} />
        <Route path="/login" element={<Auth initialMode="login" />} />
        <Route path="/signup" element={<Auth initialMode="signup" />} />
        <Route path="/verify-email" element={<VerifyEmailPage />} />
        <Route path="/auth" element={<Auth />} />
        <Route path="/dashboard" element={isCloudConnected ? <WebPortal /> : <Navigate to="/login" replace />} />
        <Route path="/about" element={<AboutPage />} />
        <Route path="/faq" element={<FAQPage />} />
        <Route path="/contact" element={<ContactPage />} />
        <Route path="/guides" element={<GuidesPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes></Suspense>
    )
  }

  if (!isAuthenticated) {
    return (
      <AppErrorBoundary>
        <Suspense fallback={<FullScreenLoader />}><Routes>
          <Route path="/auth" element={<Auth initialMode="login" />} />
          <Route path="*" element={<Navigate to="/auth" replace state={{ from: location.pathname }} />} />
        </Routes></Suspense>
      </AppErrorBoundary>
    )
  }

  return (
    <AppErrorBoundary>
      <MainApp key={useAuthStore.getState().user?.id || 'session'} />
    </AppErrorBoundary>
  )
}

export default App
