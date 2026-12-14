import React, { useState, useEffect, useRef, useMemo } from 'react'
import {
  Search,
  ChevronRight,
  ChevronDown,
  Folder,
  FolderOpen,
  Play,
  Music,
  ListMusic,
  Clock,
  Disc3,
  User,
  HardDrive,
  Repeat,
  Radio,
  Usb,
  Settings,
  Plus,
  Cloud,
  Zap,
  BarChart3,
  Heart,
  Flame,
  Snowflake,
  AlertTriangle,
  ImageOff,
  LayoutGrid,
  List,
  X,
  Tag,
  Activity,
  Copy,
  SearchCheck,
  FileX,
  Link2,
  Download,
  Video,
  Image as ImageIcon,
  BarChart2,
  Settings2,
  History,
  HelpCircle,
  Keyboard,
  RefreshCcw,
  Sparkles,
  Trash2,
  Edit3,
  FolderPlus,
  FolderInput,
  ArrowUpDown,
} from 'lucide-react'
import useLibraryStore from '@store/libraryStore'
import toast from 'react-hot-toast'
import { BrandLogo } from '../ui/components/icons/BrandLogo'

function EjectIcon({ className = 'w-3.5 h-3.5' }) {
  return (
    <svg viewBox="0 0 16 16" fill="currentColor" className={className} aria-hidden="true">
      <path d="M8 3L2.5 9.5h11L8 3zm-5.5 8.5h11V13h-11v-1.5z" />
    </svg>
  )
}

const libraryNavItems = [
  { id: 'all-tracks', label: 'All Tracks', icon: Music },
  { id: 'recently-added', label: 'Recently Added', icon: Clock },
  { id: 'recently-played', label: 'Recently Played', icon: History },
  { id: 'favorites', label: 'Favorites', icon: Heart },
  { id: 'duplicates', label: 'Duplicates', icon: Copy },
  { id: 'missing-tracks', label: 'Missing Tracks', icon: FileX },
]

const toolsNavItems = [
  { id: 'converter', label: 'Audio Converter', icon: Repeat },
  { id: 'analyzer', label: 'Mix Analyzer', icon: BarChart3 },
  { id: 'identifier', label: 'Track Identifier', icon: Zap },
  { id: 'find-replace', label: 'Find & Replace', icon: SearchCheck },
  { id: 'usb-export', label: 'USB Export', icon: Usb },
  { id: 'dj-mixes', label: 'DJ Mixes', icon: Radio },
  { id: 'visualizer', label: 'Visualizer Studio', icon: Video },
  { id: 'cover-art', label: 'Cover Art', icon: ImageIcon },
]

const integrationNavItems = [
  { id: 'shazam', label: 'Shazam Recognition', brand: 'shazam' },
  { id: 'soundcloud', label: 'SoundCloud Search', brand: 'soundcloud' },
  { id: 'audiomack', label: 'Audiomack', brand: 'audiomack' },
  { id: 'boomplay', label: 'Boomplay Search', brand: 'boomplay' },
]

const settingsNavItems = [
  { id: 'account', label: 'Account', icon: User },
  { id: 'stats', label: 'Stats', icon: BarChart2 },
  { id: 'advanced', label: 'Advanced', icon: Settings2 },
  { id: 'cloud', label: 'Cloud', icon: Cloud },
  { id: 'downloads', label: 'Downloads', icon: Download },
  { id: 'backups', label: 'Backups', icon: History },
  { id: 'support', label: 'Support', icon: HelpCircle },
  { id: 'keyboard', label: 'Keyboard', icon: Keyboard },
  { id: 'reset-tools', label: 'Reset Tools', icon: RefreshCcw },
]

const smartPlaylists = [
  { id: 'high-energy', label: 'High Energy', icon: Flame, desc: 'BPM ≥ 128' },
  { id: 'warm-up', label: 'Warm Up', icon: Snowflake, desc: 'BPM < 120' },
  { id: 'favorites', label: 'Favorites', icon: Heart, desc: '4-5 stars' },
  { id: 'unanalyzed', label: 'Unanalyzed', icon: AlertTriangle, desc: 'Missing BPM/Key' },
  { id: 'missing-artwork', label: 'No Artwork', icon: ImageOff, desc: 'Missing cover' },
  { id: 'recent', label: 'Recent', icon: Clock, desc: 'Last 7 days' },
]

export default function Sidebar({
  activeTab,
  activeSubItem,
  onSubItemChange,
  onHealthClick,
  onOpenExportModal,
}) {
  const [searchQuery, setSearchQuery] = useState('')
  const [showFilters, setShowFilters] = useState(false)
  const [dragOverTarget, setDragOverTarget] = useState(null)
  const [expandedFolders, setExpandedFolders] = useState(new Set())
  const [creatingKind, setCreatingKind] = useState(null) // 'playlist' | 'folder' | null
  const [creatingScope, setCreatingScope] = useState('library') // 'library' | 'usb'
  const [creatingParentId, setCreatingParentId] = useState(null)
  const [creatingDevice, setCreatingDevice] = useState(null)
  const [newName, setNewName] = useState('')
  const [playlistSortAsc, setPlaylistSortAsc] = useState(true)
  const [ctxMenu, setCtxMenu] = useState(null) // { x, y, scope: 'library-folder'|'library-playlist'|'library-root'|'usb-device'|'usb-folder'|'usb-playlist', item, device }
  const [exportSubmenuOpen, setExportSubmenuOpen] = useState(false)
  const ctxMenuRef = useRef(null)

  useEffect(() => {
    if (!ctxMenu) return undefined
    const close = (e) => {
      if (ctxMenuRef.current && !ctxMenuRef.current.contains(e.target)) {
        setCtxMenu(null)
        setExportSubmenuOpen(false)
      }
    }
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setCtxMenu(null)
        setExportSubmenuOpen(false)
      }
    }
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [ctxMenu])

  const openContextMenu = (e, payload) => {
    e.preventDefault()
    e.stopPropagation()
    setExportSubmenuOpen(false)
    setCtxMenu({
      x: Math.min(e.clientX, window.innerWidth - 230),
      y: Math.min(e.clientY, window.innerHeight - 280),
      ...payload,
    })
  }

  const startCreateItem = ({ kind, scope = 'library', parentId = null, device = null }) => {
    setCtxMenu(null)
    setCreatingKind(kind)
    setCreatingScope(scope)
    setCreatingParentId(parentId)
    setCreatingDevice(device)
    setNewName('')
    if (scope === 'library' && parentId) {
      setExpandedFolders((prev) => new Set([...prev, String(parentId)]))
    }
    if (scope === 'usb' && parentId) {
      setExpandedUsbFolders((prev) => ({ ...prev, [String(parentId)]: true }))
    }
  }

  const handleSubmitNewItem = async (e) => {
    e?.preventDefault?.()
    const clean = newName.trim()
    if (!clean) return
    try {
      const store = useLibraryStore.getState()
      if (creatingScope === 'usb') {
        await store.createUsbItem({
          name: clean,
          isFolder: creatingKind === 'folder',
          parentId: creatingParentId,
          device: creatingDevice || activeDevice,
        })
        toast.success(`USB ${creatingKind === 'folder' ? 'folder' : 'playlist'} "${clean}" created`)
      } else if (creatingKind === 'folder') {
        await store.createFolder(clean, creatingParentId)
        toast.success(`Folder "${clean}" created`)
      } else {
        const pl = await store.createPlaylist(clean, creatingParentId)
        toast.success(`Playlist "${clean}" created`)
        if (pl?.id) {
          handleNavClick(`playlist-${pl.id}`)
        }
      }
      setNewName('')
      setCreatingKind(null)
      setCreatingParentId(null)
      setCreatingDevice(null)
      setCreatingScope('library')
    } catch (err) {
      toast.error(err?.message || 'Failed to create')
    }
  }

  const toggleFolder = (folderId) => {
    setExpandedFolders((prev) => {
      const next = new Set(prev)
      if (next.has(folderId)) next.delete(folderId)
      else next.add(folderId)
      return next
    })
  }

  const {
    tracks,
    playlists,
    folders,
    fetchPlaylists,
    fetchFolders,
    smartFilter,
    setSmartFilter,
    filterBpm,
    setFilterBpm,
    filterKey,
    setFilterKey,
    filterGenre,
    setFilterGenre,
    filterTags,
    setFilterTags,
    filterRating,
    setFilterRating,
    clearAllFilters,
    getAllTags,
    getAllGenres,
    viewMode,
    setViewMode,
    getCollectionHealth,
    connectedDevices,
    activeDevice,
    deviceTracks,
    devicePlaylists,
    activeDevicePlaylistId,
    fetchConnectedDevices,
    selectDevice,
    selectDevicePlaylist,
    isLoadingDevice,
    ejectConnectedDevice,
    addTrackToPlaylist,
  } = useLibraryStore()

  const [expandedUsbFolders, setExpandedUsbFolders] = useState({})
  const toggleUsbFolder = (folderId, e) => {
    e.stopPropagation()
    setExpandedUsbFolders((prev) => ({ ...prev, [folderId]: !prev[folderId] }))
  }

  useEffect(() => {
    fetchPlaylists()
    fetchFolders()
    fetchConnectedDevices()

    let cleanup = null
    if (window.electronAPI?.onUsbDevicesChanged) {
      cleanup = window.electronAPI.onUsbDevicesChanged((payload) => {
        const list = Array.isArray(payload) ? payload : (payload?.devices || [])
        useLibraryStore.getState().syncConnectedDevices(list)
      })
    }

    const interval = setInterval(() => {
      fetchConnectedDevices()
    }, 5000)

    return () => {
      if (cleanup) cleanup()
      clearInterval(interval)
    }
  }, [fetchPlaylists, fetchFolders, fetchConnectedDevices])

  const sidebarStats = useMemo(() => {
    const weekAgoMs = Date.now() - 7 * 24 * 60 * 60 * 1000
    let recentlyAdded = 0
    let recentlyPlayed = 0
    let favorites = 0
    let missing = 0
    let highEnergy = 0
    let warmUp = 0
    let unanalyzed = 0
    let missingArtwork = 0
    let duplicates = 0
    const seen = new Set()

    for (const t of tracks) {
      const createdMs = new Date(t.createdAt || t.created_at || 0).getTime()
      if (createdMs > weekAgoMs) recentlyAdded += 1
      if (t.last_played_at || (Number(t.play_count) || 0) > 0) recentlyPlayed += 1
      const rating = Number(t.rating) || 0
      if (rating >= 4 || t.is_favorite) favorites += 1
      if (t.missing) missing += 1
      const bpm = Number(t.bpm) || 0
      if (bpm >= 128) highEnergy += 1
      if (bpm > 0 && bpm < 120) warmUp += 1
      if (!bpm || !t.key) unanalyzed += 1
      if (!t.artwork) missingArtwork += 1
      const key = `${(t.title || '').toLowerCase()}-${(t.artist || '').toLowerCase()}`
      if (seen.has(key)) duplicates += 1
      else seen.add(key)
    }

    return {
      recentlyAdded,
      recentlyPlayed,
      favorites,
      duplicates,
      missing,
      highEnergy,
      warmUp,
      unanalyzed,
      missingArtwork,
    }
  }, [tracks])

  const hasActiveFilters = smartFilter || filterBpm || filterKey || filterGenre || filterTags.length > 0 || filterRating
  const [playlistWindowLimit, setPlaylistWindowLimit] = useState(60)

  const getItemCount = (id) => {
    switch (id) {
      case 'all-tracks':
        return tracks.length
      case 'recently-added':
        return sidebarStats.recentlyAdded
      case 'recently-played':
        return sidebarStats.recentlyPlayed
      case 'favorites':
        return sidebarStats.favorites
      case 'duplicates':
        return sidebarStats.duplicates
      case 'missing-tracks':
        return sidebarStats.missing
      default:
        return null
    }
  }

  const getSmartPlaylistCount = (id) => {
    switch (id) {
      case 'high-energy':
        return sidebarStats.highEnergy
      case 'warm-up':
        return sidebarStats.warmUp
      case 'favorites':
        return sidebarStats.favorites
      case 'unanalyzed':
        return sidebarStats.unanalyzed
      case 'missing-artwork':
        return sidebarStats.missingArtwork
      case 'recent':
        return sidebarStats.recentlyAdded
      default:
        return 0
    }
  }

  const handleNavClick = (id) => {
    setSmartFilter(null)
    selectDevice(null)
    onSubItemChange(id)
  }

  const handleDeviceClick = (device) => {
    setSmartFilter(null)
    selectDevice(device)
    onSubItemChange(`device-${device.id}`)
  }

  const handleEject = async (device, e) => {
    e.stopPropagation()
    if (!window.confirm(`Eject USB device "${device.name}"?`)) return
    try {
      await ejectConnectedDevice(device.id)
      toast.success(`Device ${device.name} safely ejected`)
    } catch (err) {
      toast.error('Failed to eject device')
    }
  }

  // Drag and Drop handlers for dropping tracks onto Playlists or USB Devices
  const handleDragOver = (targetId, e) => {
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
    setDragOverTarget(targetId)
  }

  const handleDragLeave = () => {
    setDragOverTarget(null)
  }

  const handleDropOnPlaylist = async (playlist, e) => {
    // If OS files/folders are dropped, let Electron preload's window drop handler pick up data-drop-playlist-id
    if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
      setDragOverTarget(null)
      return
    }
    e.preventDefault()
    setDragOverTarget(null)
    try {
      const dataStr = e.dataTransfer.getData('application/json')
      if (!dataStr) return
      const data = JSON.parse(dataStr)
      if (data.isUsb && Array.isArray(data.filePaths) && data.filePaths.length > 0) {
        const importRes = await useLibraryStore.getState().importLocalFromUsb(data.filePaths, true)
        const importedIds = (importRes?.tracks || []).map((t) => t.id).filter(Boolean)
        for (const tid of importedIds) {
          await addTrackToPlaylist(playlist.id, tid, { allowDuplicate: false }).catch(() => {})
        }
        if (importedIds.length > 0) {
          toast.success(`Imported ${importedIds.length} USB track(s) into "${playlist.displayName || playlist.name}"`)
        }
        return
      }
      if (Array.isArray(data.trackIds) && data.trackIds.length > 0) {
        const existingSet = new Set((playlist.trackIds || []).map(String))
        const dupIds = data.trackIds.filter((tid) => existingSet.has(String(tid)))
        const newIds = data.trackIds.filter((tid) => !existingSet.has(String(tid)))

        let allowDup = false
        if (dupIds.length > 0) {
          allowDup = window.confirm(
            `${dupIds.length} of ${data.trackIds.length} track(s) are already in "${playlist.displayName || playlist.name}".\n\nClick OK to Add Anyway, or Cancel to Skip duplicates.`
          )
        }

        const toAdd = allowDup ? data.trackIds : newIds
        for (const tid of toAdd) {
          await addTrackToPlaylist(playlist.id, tid, { allowDuplicate: allowDup }).catch(() => {})
        }
        if (toAdd.length > 0) {
          toast.success(
            `Added ${toAdd.length} track(s) to "${playlist.displayName || playlist.name}"${!allowDup && dupIds.length > 0 ? ` (${dupIds.length} duplicate(s) skipped)` : ''}`
          )
        } else {
          toast(`Skipped ${dupIds.length} duplicate track(s) already in "${playlist.displayName || playlist.name}"`)
        }
      }
    } catch (err) {
      console.warn('Drop error:', err)
    }
  }

  const resolvePlaylistTracks = async (playlist) => {
    if (!playlist) return []
    const store = useLibraryStore.getState()
    const trackById = new Map((store.tracks || []).map((t) => [String(t.id), t]))
    if (Array.isArray(playlist.trackIds) && playlist.trackIds.length > 0) {
      const resolved = playlist.trackIds.map((id) => trackById.get(String(id))).filter(Boolean)
      if (resolved.length > 0) return resolved
    }
    try {
      const full = await store.fetchPlaylistTracks(playlist.id)
      if (Array.isArray(full?.tracks) && full.tracks.length > 0) return full.tracks
    } catch {
      // ignore
    }
    return []
  }

  const resolveFolderTracks = async (folder) => {
    if (!folder) return []
    const store = useLibraryStore.getState()
    const folderIds = new Set([String(folder.id)])
    let changed = true
    while (changed) {
      changed = false
      for (const f of store.folders || []) {
        if (f.parent_id && folderIds.has(String(f.parent_id)) && !folderIds.has(String(f.id))) {
          folderIds.add(String(f.id))
          changed = true
        }
      }
    }
    const matchingPlaylists = (store.playlists || []).filter((pl) => {
      if (pl.folder_id && folderIds.has(String(pl.folder_id))) return true
      if (String(folder.id).startsWith('vfolder:')) {
        const prefix = String(folder.id).replace('vfolder:', '').replace(/\//g, '%%')
        return String(pl.name || '').startsWith(`${prefix}%%`)
      }
      return false
    })
    const seen = new Set()
    const collected = []
    for (const pl of matchingPlaylists) {
      const plTracks = await resolvePlaylistTracks(pl)
      for (const t of plTracks) {
        if (!seen.has(String(t.id))) {
          seen.add(String(t.id))
          collected.push(t)
        }
      }
    }
    return collected
  }

  const handleExportPlaylistToDevice = async (playlist, device) => {
    setCtxMenu(null)
    setExportSubmenuOpen(false)
    const plTracks = await resolvePlaylistTracks(playlist)
    if (!plTracks.length) {
      toast.error(`Playlist "${playlist.displayName || playlist.name}" has no tracks to export`)
      return
    }
    onOpenExportModal?.(plTracks, device, {
      ...playlist,
      name: playlist.displayName || playlist.name,
      trackIds: plTracks.map((t) => String(t.id)),
    })
  }

  const handleExportFolderToDevice = async (folder, device) => {
    setCtxMenu(null)
    setExportSubmenuOpen(false)
    const folderTracks = await resolveFolderTracks(folder)
    if (!folderTracks.length) {
      toast.error(`Folder "${folder.name}" has no tracks to export`)
      return
    }
    onOpenExportModal?.(folderTracks, device, {
      id: folder.id,
      name: folder.name,
      trackIds: folderTracks.map((t) => String(t.id)),
    })
  }

  const handleDropOnDevice = async (device, e) => {
    e.preventDefault()
    e.stopPropagation()
    setDragOverTarget(null)
    try {
      const dataStr = e.dataTransfer.getData('application/json')
      if (!dataStr) return
      const data = JSON.parse(dataStr)
      if (data.type === 'playlist' && data.playlistId) {
        const pl = playlists.find((p) => String(p.id) === String(data.playlistId))
        if (pl) await handleExportPlaylistToDevice(pl, device)
        return
      }
      if (data.type === 'folder' && data.folderId) {
        const folder =
          folders.find((f) => String(f.id) === String(data.folderId)) ||
          { id: data.folderId, name: data.folderName || 'Folder' }
        await handleExportFolderToDevice(folder, device)
        return
      }
      if (Array.isArray(data.trackIds)) {
        const droppedTracks = tracks.filter((t) => data.trackIds.includes(t.id))
        onOpenExportModal?.(droppedTracks, device)
      }
    } catch (err) {
      console.warn('Device drop error:', err)
    }
  }

  const renderNavItems = (items) => (
    <div className="space-y-0.5 px-3 py-2">
      {items.map((item) => {
        const Icon = item.icon
        const count = getItemCount(item.id)
        const isActive = activeSubItem === item.id && !smartFilter && !activeSubItem.startsWith('device-')

        return (
          <button
            key={item.id}
            onClick={() => handleNavClick(item.id)}
            className={`w-full flex items-center gap-2.5 px-2.5 py-1.5 text-[12px] font-medium rounded-lg transition-colors ${
              isActive
                ? 'bg-brand-accent text-brand-primary shadow-xs'
                : 'text-text-secondary hover:text-text-primary hover:bg-background-tertiary'
            }`}
          >
            {item.brand ? (
              <BrandLogo
                brand={item.brand}
                alt={item.label}
                presentation="icon"
                surface={isActive ? 'light' : 'dark'}
                className="h-3.5 max-w-[56px]"
              />
            ) : Icon ? (
              <Icon className="w-3.5 h-3.5 shrink-0" />
            ) : null}
            <span className="flex-1 text-left truncate">{item.label}</span>
            {item.id === 'missing-tracks' && (
              <span className="text-[9px] font-semibold px-1.5 py-0.5 rounded bg-[#F59E0B]/20 text-[#F59E0B] border border-[#F59E0B]/30 shrink-0">
                Auto-Relink
              </span>
            )}
            {count !== null && (
              <span className={`text-[11px] font-mono ${isActive ? 'text-brand-primary/80' : 'text-text-muted'}`}>
                {count}
              </span>
            )}
          </button>
        )
      })}
    </div>
  )

  return (
    <div className="w-64 bg-background-secondary border-r border-border flex flex-col h-full select-none shrink-0 overflow-hidden">
      {activeTab !== 'settings' && (
        <>
          {/* View Mode Toggle */}
          <div className="px-3 pt-3 pb-1 flex items-center justify-between">
            <span className="text-[10px] font-semibold text-text-muted uppercase tracking-wider px-1">
              View
            </span>
            <div className="flex items-center gap-0.5 bg-background-primary p-0.5 rounded border border-border">
              <button
                onClick={() => setViewMode('table')}
                className={`p-1 rounded transition-colors ${viewMode === 'table' ? 'bg-brand-accent text-brand-primary' : 'text-text-muted hover:text-text-primary'}`}
                title="Table View"
              >
                <List className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => setViewMode('grid')}
                className={`p-1 rounded transition-colors ${viewMode === 'grid' ? 'bg-brand-accent text-brand-primary' : 'text-text-muted hover:text-text-primary'}`}
                title="Grid View"
              >
                <LayoutGrid className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Standard Library Collections */}
          {renderNavItems(libraryNavItems)}

          {/* Connected Devices (DJ USB Drives) */}
          <div className="px-3 py-2 border-t border-border/50">
            <div className="flex items-center justify-between px-2 mb-1.5">
              <span className="text-[10px] font-semibold text-brand-accent uppercase tracking-wider flex items-center gap-1.5">
                <Usb className="w-3 h-3 text-brand-accent" />
                <span>Connected Devices</span>
              </span>
              <span className="text-[10px] text-text-muted font-mono">{connectedDevices.length}</span>
            </div>

            <div className="space-y-1">
              {connectedDevices.length === 0 ? (
                <div className="px-2 py-2 text-[11px] text-text-muted italic bg-background-primary/30 rounded border border-border/40 text-center">
                  No USB drives connected
                </div>
              ) : (
                connectedDevices.map((device) => {
                  const isActive = activeSubItem === `device-${device.id}`
                  const isSelectedDevice = activeDevice?.id === device.id
                  const isDragTarget = dragOverTarget === `device-${device.id}`
                  const detected = device.library?.detected || []

                  const renderUsbPlaylistTree = (parentId = null, depth = 0) => {
                    const items = (devicePlaylists || []).filter(
                      (pl) => (pl.parentId || null) === parentId
                    )
                    if (!items.length) return null
                    return items.map((pl) => {
                      if (pl.isFolder) {
                        const isOpen = Boolean(expandedUsbFolders[pl.id])
                        return (
                          <div key={pl.id}>
                            <button
                              onClick={(e) => toggleUsbFolder(pl.id, e)}
                              onContextMenu={(e) => {
                                if (!isSelectedDevice) selectDevice(device)
                                openContextMenu(e, { scope: 'usb-folder', item: pl, device })
                              }}
                              onDragOver={(e) => handleDragOver(`device-${device.id}`, e)}
                              onDragLeave={handleDragLeave}
                              onDrop={(e) => handleDropOnDevice(device, e)}
                              style={{ paddingLeft: `${8 + depth * 12}px` }}
                              className="w-full flex items-center gap-1.5 pr-2 py-1 text-[11px] font-medium text-text-secondary hover:text-text-primary hover:bg-background-tertiary rounded transition-colors"
                            >
                              {isOpen ? (
                                <ChevronDown className="w-3 h-3 shrink-0 text-text-muted" />
                              ) : (
                                <ChevronRight className="w-3 h-3 shrink-0 text-text-muted" />
                              )}
                              <Folder className="w-3 h-3 shrink-0 text-amber-400/90" />
                              <span className="flex-1 text-left truncate">{pl.name}</span>
                            </button>
                            {isOpen && renderUsbPlaylistTree(pl.id, depth + 1)}
                          </div>
                        )
                      }
                      const isPlActive = isActive && activeDevicePlaylistId === pl.id
                      return (
                        <button
                          key={pl.id}
                          onClick={(e) => {
                            e.stopPropagation()
                            setSmartFilter(null)
                            if (!isSelectedDevice) selectDevice(device)
                            selectDevicePlaylist(pl.id)
                            onSubItemChange(`device-${device.id}`)
                          }}
                          onContextMenu={(e) => {
                            if (!isSelectedDevice) selectDevice(device)
                            openContextMenu(e, { scope: 'usb-playlist', item: pl, device })
                          }}
                          onDragOver={(e) => handleDragOver(`device-${device.id}`, e)}
                          onDragLeave={handleDragLeave}
                          onDrop={(e) => handleDropOnDevice(device, e)}
                          style={{ paddingLeft: `${12 + depth * 12}px` }}
                          className={`w-full flex items-center gap-1.5 pr-2 py-1 text-[11px] rounded transition-colors ${
                            isPlActive
                              ? 'bg-brand-accent text-brand-primary font-semibold'
                              : 'text-text-secondary hover:text-text-primary hover:bg-background-tertiary'
                          }`}
                        >
                          <List className="w-3 h-3 shrink-0 opacity-80" />
                          <span className="flex-1 text-left truncate">{pl.name}</span>
                          <span className={`text-[10px] font-mono ${isPlActive ? 'text-brand-primary/80' : 'text-text-muted'}`}>
                            {pl.trackCount ?? pl.trackIds?.length ?? 0}
                          </span>
                        </button>
                      )
                    })
                  }

                  return (
                    <div key={device.id} className="space-y-1">
                      <div
                        onDragOver={(e) => handleDragOver(`device-${device.id}`, e)}
                        onDragLeave={handleDragLeave}
                        onDrop={(e) => handleDropOnDevice(device, e)}
                        onClick={() => handleDeviceClick(device)}
                        onContextMenu={(e) => {
                          if (!isSelectedDevice) selectDevice(device)
                          openContextMenu(e, { scope: 'usb-device', item: device, device })
                        }}
                        className={`group w-full p-2 rounded-lg cursor-pointer transition-all border ${
                          isDragTarget
                            ? 'border-brand-accent bg-brand-accent-dim/80 ring-2 ring-brand-accent/50'
                            : isActive && !activeDevicePlaylistId
                            ? 'border-brand-accent/70 bg-brand-accent-dim text-brand-accent shadow-xs'
                            : isActive
                            ? 'border-brand-accent/40 bg-brand-accent-dim/40 text-text-primary'
                            : 'border-border/40 bg-background-primary/40 hover:bg-background-tertiary text-text-secondary hover:text-text-primary'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <div className="flex items-center gap-1.5 truncate">
                            <HardDrive className={`w-3.5 h-3.5 shrink-0 ${isActive ? 'text-brand-accent' : 'text-brand-tertiary'}`} />
                            <span className="text-xs font-semibold truncate max-w-[130px]">
                              {device.name}
                            </span>
                          </div>

                          {/* Always-visible Eject Icon */}
                          <button
                            onClick={(e) => handleEject(device, e)}
                            title={`Eject ${device.name}`}
                            className="p-1 rounded hover:bg-red-500/20 text-text-muted hover:text-red-400 transition-colors shrink-0"
                          >
                            <EjectIcon className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        <div className="mt-1 flex items-center justify-between text-[10px] text-text-muted font-mono">
                          <span className="truncate">
                            {device.free
                              ? `${device.free} free${device.size ? ` / ${device.size}` : ''}`
                              : (device.size || 'Ready')}
                          </span>
                          {detected.length > 0 && (
                            <span className="text-[9px] uppercase tracking-wider text-brand-accent bg-brand-accent-dim px-1 rounded">
                              {detected[0].replace('-usb', '')}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Inline USB New Folder / Playlist Form */}
                      {creatingKind && creatingScope === 'usb' && (creatingDevice?.id === device.id || (!creatingDevice && isSelectedDevice)) && (
                        <form onSubmit={handleSubmitNewItem} className="ml-2 px-1 flex items-center gap-1">
                          <input
                            type="text"
                            autoFocus
                            value={newName}
                            onChange={(e) => setNewName(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Escape') {
                                setCreatingKind(null)
                                setNewName('')
                              }
                            }}
                            placeholder={creatingKind === 'folder' ? 'USB folder name...' : 'USB playlist name...'}
                            className="flex-1 min-w-0 px-2 py-1 rounded bg-background-primary border border-brand-accent/60 text-xs text-text-primary placeholder:text-text-muted focus:outline-none"
                          />
                          <button
                            type="submit"
                            className="px-2 py-1 rounded bg-brand-accent text-brand-primary text-[11px] font-bold hover:bg-brand-accent-hover shrink-0"
                          >
                            Add
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setCreatingKind(null)
                              setNewName('')
                            }}
                            className="p-1 text-text-muted hover:text-text-primary shrink-0"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </form>
                      )}

                      {/* USB Playlists Tree when this device is selected */}
                      {isSelectedDevice && (
                        <div className="ml-2 pl-2 border-l border-border/60 space-y-0.5 max-h-64 overflow-y-auto">
                          <button
                            onClick={() => {
                              selectDevicePlaylist(null)
                              onSubItemChange(`device-${device.id}`)
                            }}
                            className={`w-full flex items-center gap-1.5 px-2 py-1 text-[11px] rounded transition-colors ${
                              isActive && !activeDevicePlaylistId
                                ? 'bg-brand-accent/20 text-brand-accent font-semibold'
                                : 'text-text-secondary hover:text-text-primary hover:bg-background-tertiary'
                            }`}
                          >
                            <Music className="w-3 h-3 shrink-0" />
                            <span className="flex-1 text-left truncate">All USB Tracks</span>
                            <span className="text-[10px] font-mono text-text-muted">
                              {isLoadingDevice ? '...' : deviceTracks.length}
                            </span>
                          </button>
                          {isLoadingDevice ? (
                            <div className="px-2 py-1 text-[10px] text-text-muted italic">
                              Loading USB playlists...
                            </div>
                          ) : devicePlaylists.length > 0 ? (
                            renderUsbPlaylistTree(null, 0)
                          ) : null}
                        </div>
                      )}
                    </div>
                  )
                })
              )}
            </div>
          </div>

          {/* User Playlists & Crates (MIXO Hierarchical Folder Tree) */}
          <div
            className="flex-1 overflow-y-auto px-3 py-1 border-t border-border/50"
            onContextMenu={(e) => {
              if (e.target === e.currentTarget) {
                openContextMenu(e, { scope: 'library-root', item: null })
              }
            }}
          >
            <div
              className={`flex items-center justify-between px-2 py-0.5 mb-1 rounded transition-colors ${
                dragOverTarget === 'library-root' ? 'bg-brand-accent-dim ring-1 ring-brand-accent' : ''
              }`}
              onDragOver={(e) => handleDragOver('library-root', e)}
              onDragLeave={handleDragLeave}
              onDrop={async (e) => {
                e.preventDefault()
                setDragOverTarget(null)
                try {
                  const dataStr = e.dataTransfer.getData('application/json')
                  if (!dataStr) return
                  const data = JSON.parse(dataStr)
                  if (data.type === 'playlist' && data.playlistId) {
                    const moved = await useLibraryStore.getState().movePlaylistToFolder(data.playlistId, null)
                    if (moved) toast.success(`Moved "${data.playlistName || 'Playlist'}" to Root Playlists`)
                  }
                } catch {}
              }}
              onContextMenu={(e) => openContextMenu(e, { scope: 'library-root', item: null })}
            >
              <span className="text-[10px] font-semibold text-text-muted uppercase tracking-wider">
                Playlists ({playlists.length})
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => startCreateItem({ kind: 'folder', scope: 'library', parentId: null })}
                  className="text-text-muted hover:text-brand-sky transition-colors"
                  title="New Folder"
                >
                  <Folder className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => startCreateItem({ kind: 'playlist', scope: 'library', parentId: null })}
                  className="text-text-muted hover:text-brand-accent transition-colors"
                  title="New Playlist"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {creatingKind && creatingScope === 'library' && (
              <form onSubmit={handleSubmitNewItem} className="mb-2 px-1 flex items-center gap-1">
                <input
                  type="text"
                  autoFocus
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      setCreatingKind(null)
                      setNewName('')
                    }
                  }}
                  placeholder={creatingKind === 'folder' ? 'Folder name...' : 'Playlist name...'}
                  className="flex-1 min-w-0 px-2 py-1 rounded bg-background-primary border border-brand-accent/60 text-xs text-text-primary placeholder:text-text-muted focus:outline-none"
                />
                <button
                  type="submit"
                  className="px-2 py-1 rounded bg-brand-accent text-brand-primary text-[11px] font-bold hover:bg-brand-accent-hover shrink-0"
                >
                  Add
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCreatingKind(null)
                    setNewName('')
                  }}
                  className="p-1 text-text-muted hover:text-text-primary shrink-0"
                >
                  <X className="w-3 h-3" />
                </button>
              </form>
            )}

            <div className="space-y-0.5">
              {playlists.length === 0 && folders.length === 0 ? (
                <div className="px-2 py-1.5 text-[11px] text-text-muted italic">No playlists yet</div>
              ) : (
                (() => {
                  // Build canonical single-parent folder tree from folders + %% Serato naming
                  const virtualFolders = new Map()
                  const rootPlaylists = []
                  const byFolder = new Map()
                  const seenPlaylistIds = new Set()

                  for (const f of folders) {
                    virtualFolders.set(String(f.id), { id: String(f.id), name: f.name, parentId: f.parent_id ? String(f.parent_id) : null })
                  }

                  for (const pl of playlists) {
                    const pid = String(pl.id)
                    if (seenPlaylistIds.has(pid)) continue
                    seenPlaylistIds.add(pid)
                    if (pl.folder_id && virtualFolders.has(String(pl.folder_id))) {
                      const fid = String(pl.folder_id)
                      if (!byFolder.has(fid)) byFolder.set(fid, [])
                      byFolder.get(fid).push(pl)
                    } else if (pl.name && pl.name.includes('%%')) {
                      const parts = pl.name.split('%%').map((s) => s.trim()).filter(Boolean)
                      let parentId = null
                      for (let i = 0; i < parts.length - 1; i += 1) {
                        const fid = `vfolder:${parts.slice(0, i + 1).join('/')}`
                        if (!virtualFolders.has(fid)) {
                          virtualFolders.set(fid, { id: fid, name: parts[i], parentId })
                        }
                        parentId = fid
                      }
                      const leaf = { ...pl, displayName: parts[parts.length - 1] }
                      if (parentId) {
                        if (!byFolder.has(parentId)) byFolder.set(parentId, [])
                        byFolder.get(parentId).push(leaf)
                      } else {
                        rootPlaylists.push(leaf)
                      }
                    } else {
                      rootPlaylists.push(pl)
                    }
                  }

                  const childFoldersByParent = new Map()
                  for (const f of virtualFolders.values()) {
                    const key = f.parentId || 'root'
                    if (!childFoldersByParent.has(key)) childFoldersByParent.set(key, [])
                    childFoldersByParent.get(key).push(f)
                  }

                  const sortDir = playlistSortAsc ? 1 : -1

                  const renderPlaylistRow = (playlist, depth = 0) => {
                    const isActive = activeSubItem === `playlist-${playlist.id}` && !smartFilter
                    const isDragTarget = dragOverTarget === `playlist-${playlist.id}`
                    const count = playlist.track_count ?? playlist.trackIds?.length

                    return (
                      <button
                        key={playlist.id}
                        data-drop-playlist-id={playlist.id}
                        data-drop-playlist-name={playlist.displayName || playlist.name}
                        draggable={true}
                        onDragStart={(e) => {
                          e.stopPropagation()
                          e.dataTransfer.setData(
                            'application/json',
                            JSON.stringify({
                              type: 'playlist',
                              playlistId: playlist.id,
                              playlistName: playlist.displayName || playlist.name,
                            })
                          )
                          e.dataTransfer.effectAllowed = 'copy'
                        }}
                        onDragOver={(e) => handleDragOver(`playlist-${playlist.id}`, e)}
                        onDragLeave={handleDragLeave}
                        onDrop={(e) => handleDropOnPlaylist(playlist, e)}
                        onClick={() => handleNavClick(`playlist-${playlist.id}`)}
                        onContextMenu={(e) => openContextMenu(e, { scope: 'library-playlist', item: playlist })}
                        style={{ paddingLeft: `${10 + depth * 12}px` }}
                        className={`w-full flex items-center gap-2 pr-2 py-1 text-[12px] rounded-md transition-colors ${
                          isDragTarget
                            ? 'border border-brand-accent bg-brand-accent-dim ring-1 ring-brand-accent'
                            : isActive
                            ? 'bg-brand-accent-dim text-brand-accent font-medium'
                            : 'text-text-secondary hover:text-text-primary hover:bg-background-tertiary'
                        }`}
                      >
                        <ListMusic className="w-3.5 h-3.5 shrink-0 opacity-80" />
                        <span className="flex-1 text-left truncate">{playlist.displayName || playlist.name}</span>
                        {count !== undefined && (
                          <span className="text-text-muted text-[10px] font-mono">({count})</span>
                        )}
                      </button>
                    )
                  }

                  const renderFolderBranch = (folder, depth = 0) => {
                    const isOpen = expandedFolders.has(folder.id)
                    const isFolderDragTarget = dragOverTarget === `folder-${folder.id}`
                    const isRealFolder = !String(folder.id).startsWith('vfolder:')
                    const subFolders = (childFoldersByParent.get(folder.id) || []).sort((a, b) => sortDir * a.name.localeCompare(b.name))
                    const subPlaylists = (byFolder.get(folder.id) || []).sort((a, b) => sortDir * (a.displayName || a.name).localeCompare(b.displayName || b.name))

                    return (
                      <div key={folder.id}>
                        <button
                          draggable={true}
                          onDragStart={(e) => {
                            e.stopPropagation()
                            e.dataTransfer.setData(
                              'application/json',
                              JSON.stringify({
                                type: 'folder',
                                folderId: folder.id,
                                folderName: folder.name,
                              })
                            )
                            e.dataTransfer.effectAllowed = 'copy'
                          }}
                          onDragOver={(e) => {
                            if (!isRealFolder) return
                            handleDragOver(`folder-${folder.id}`, e)
                          }}
                          onDragLeave={handleDragLeave}
                          onDrop={async (e) => {
                            if (!isRealFolder) return
                            e.preventDefault()
                            setDragOverTarget(null)
                            try {
                              const dataStr = e.dataTransfer.getData('application/json')
                              if (!dataStr) return
                              const data = JSON.parse(dataStr)
                              if (data.type === 'playlist' && data.playlistId) {
                                const moved = await useLibraryStore.getState().movePlaylistToFolder(data.playlistId, folder.id)
                                if (moved) {
                                  setExpandedFolders((prev) => {
                                    const next = new Set(prev)
                                    next.add(folder.id)
                                    return next
                                  })
                                  toast.success(`Moved "${data.playlistName || 'Playlist'}" into "${folder.name}"`)
                                }
                              }
                            } catch {}
                          }}
                          onClick={() => toggleFolder(folder.id)}
                          onContextMenu={(e) => openContextMenu(e, { scope: 'library-folder', item: folder })}
                          style={{ paddingLeft: `${6 + depth * 12}px` }}
                          className={`w-full flex items-center gap-1.5 pr-2 py-1 text-[12px] text-text-primary/90 hover:bg-background-tertiary rounded-md transition-colors ${
                            isFolderDragTarget ? 'border border-brand-accent bg-brand-accent-dim ring-1 ring-brand-accent' : ''
                          }`}
                        >
                          {isOpen ? (
                            <ChevronDown className="w-3 h-3 shrink-0 text-text-muted" />
                          ) : (
                            <ChevronRight className="w-3 h-3 shrink-0 text-text-muted" />
                          )}
                          {isOpen ? (
                            <FolderOpen className="w-3.5 h-3.5 shrink-0 text-brand-accent/85" />
                          ) : (
                            <Folder className="w-3.5 h-3.5 shrink-0 text-brand-accent/85" />
                          )}
                          <span className="flex-1 text-left truncate font-medium">{folder.name}</span>
                          <span className="text-[10px] font-mono text-text-muted">
                            {subPlaylists.length + subFolders.length}
                          </span>
                        </button>
                        {isOpen && (
                          <div className="space-y-0.5 mt-0.5">
                            {subFolders.map((sf) => renderFolderBranch(sf, depth + 1))}
                            {subPlaylists.map((pl) => renderPlaylistRow(pl, depth + 1))}
                          </div>
                        )}
                      </div>
                    )
                  }

                  const topFolders = (childFoldersByParent.get('root') || []).sort((a, b) => sortDir * a.name.localeCompare(b.name))
                  const sortedRootPlaylists = [...rootPlaylists].sort((a, b) => sortDir * (a.displayName || a.name).localeCompare(b.displayName || b.name))
                  const visibleRootPlaylists = sortedRootPlaylists.slice(0, playlistWindowLimit)
                  const remainingPlaylists = sortedRootPlaylists.length - visibleRootPlaylists.length

                  return (
                    <>
                      {topFolders.map((f) => renderFolderBranch(f, 0))}
                      {visibleRootPlaylists.map((pl) => renderPlaylistRow(pl, 0))}
                      {remainingPlaylists > 0 && (
                        <button
                          onClick={() => setPlaylistWindowLimit((n) => n + 100)}
                          className="w-full py-1.5 px-2 mt-1 text-[11px] font-medium text-brand-accent hover:bg-background-tertiary rounded transition-colors text-center"
                        >
                          Show {Math.min(100, remainingPlaylists)} more playlists ({remainingPlaylists} left)
                        </button>
                      )}
                    </>
                  )
                })()
              )}
            </div>
          </div>

          {/* New Playlist Action Footer */}
          <div className="p-3 border-t border-border">
            <button
              onClick={() => startCreateItem({ kind: 'playlist', scope: 'library', parentId: null })}
              className="w-full flex items-center justify-center gap-2 px-3 py-2 bg-background-tertiary hover:bg-background-elevated text-text-secondary hover:text-brand-accent text-[12px] font-medium rounded-lg transition-colors border border-border/40"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New Playlist</span>
            </button>
          </div>
        </>
      )}

      {activeTab === 'tools' && renderNavItems(toolsNavItems)}
      {activeTab === 'integration' && renderNavItems(integrationNavItems)}
      {activeTab === 'settings' && renderNavItems(settingsNavItems)}

      {/* Rekordbox-style Right-Click Context Menu for Library & USB */}
      {ctxMenu && (
        <div
          ref={ctxMenuRef}
          style={{ left: ctxMenu.x, top: ctxMenu.y }}
          className="fixed z-50 w-52 bg-[#1b222c] border border-border rounded-lg shadow-2xl py-1 text-xs text-text-primary select-none"
        >
          {/* LIBRARY FOLDER OR PLAYLIST: Export submenu -> Connected USBs */}
          {(ctxMenu.scope === 'library-folder' || ctxMenu.scope === 'library-playlist') && (
            <div
              className="relative"
              onMouseEnter={() => setExportSubmenuOpen(true)}
              onMouseLeave={() => setExportSubmenuOpen(false)}
            >
              <button
                onClick={() => {
                  if (connectedDevices.length === 1) {
                    if (ctxMenu.scope === 'library-folder') {
                      handleExportFolderToDevice(ctxMenu.item, connectedDevices[0])
                    } else {
                      handleExportPlaylistToDevice(ctxMenu.item, connectedDevices[0])
                    }
                  } else if (connectedDevices.length === 0) {
                    toast.error('Connect a USB drive to export')
                    setCtxMenu(null)
                  } else {
                    setExportSubmenuOpen((v) => !v)
                  }
                }}
                className="w-full px-3 py-1.5 text-left flex items-center justify-between hover:bg-brand-accent hover:text-brand-primary transition-colors"
              >
                <span className="flex items-center gap-2 font-medium">
                  <Usb className="w-3.5 h-3.5" />
                  <span>{ctxMenu.scope === 'library-folder' ? 'Export Folder' : 'Export Playlist'}</span>
                </span>
                <ChevronRight className="w-3.5 h-3.5 opacity-80" />
              </button>

              {exportSubmenuOpen && (
                <div className="absolute left-full top-0 ml-0.5 w-48 bg-[#1b222c] border border-border rounded-lg shadow-2xl py-1">
                  {connectedDevices.length === 0 ? (
                    <div className="px-3 py-1.5 text-[11px] text-text-muted italic">No USB drives connected</div>
                  ) : (
                    connectedDevices.map((dev) => (
                      <button
                        key={dev.id}
                        onClick={() => {
                          if (ctxMenu.scope === 'library-folder') {
                            handleExportFolderToDevice(ctxMenu.item, dev)
                          } else {
                            handleExportPlaylistToDevice(ctxMenu.item, dev)
                          }
                        }}
                        className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-brand-accent hover:text-brand-primary transition-colors truncate"
                      >
                        <HardDrive className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{dev.name}</span>
                      </button>
                    ))
                  )}
                </div>
              )}
              <div className="my-1 border-t border-border/60" />
            </div>
          )}

          {/* LIBRARY MENU ACTIONS */}
          {(ctxMenu.scope === 'library-root' || ctxMenu.scope === 'library-folder' || ctxMenu.scope === 'library-playlist') && (
            <>
              <button
                onClick={() =>
                  startCreateItem({
                    kind: 'playlist',
                    scope: 'library',
                    parentId:
                      ctxMenu.scope === 'library-folder' && !String(ctxMenu.item?.id).startsWith('vfolder:')
                        ? ctxMenu.item.id
                        : null,
                  })
                }
                className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-background-tertiary transition-colors"
              >
                <Plus className="w-3.5 h-3.5 text-brand-accent" />
                <span>Create New Playlist</span>
              </button>
              <button
                onClick={() =>
                  startCreateItem({
                    kind: 'folder',
                    scope: 'library',
                    parentId:
                      ctxMenu.scope === 'library-folder' && !String(ctxMenu.item?.id).startsWith('vfolder:')
                        ? ctxMenu.item.id
                        : null,
                  })
                }
                className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-background-tertiary transition-colors"
              >
                <FolderPlus className="w-3.5 h-3.5 text-brand-sky" />
                <span>Create New Folder</span>
              </button>

              {(ctxMenu.scope === 'library-folder' || ctxMenu.scope === 'library-playlist') && (
                <>
                  <div className="my-1 border-t border-border/60" />
                  <button
                    onClick={async () => {
                      const currentName = ctxMenu.item?.displayName || ctxMenu.item?.name || ''
                      setCtxMenu(null)
                      const nextName = window.prompt('Rename to:', currentName)
                      if (!nextName || nextName.trim() === currentName) return
                      const store = useLibraryStore.getState()
                      if (ctxMenu.scope === 'library-folder') {
                        await store.renameFolder(ctxMenu.item.id, nextName)
                      } else {
                        await store.renamePlaylist(ctxMenu.item.id, nextName)
                      }
                      toast.success(`Renamed to "${nextName.trim()}"`)
                    }}
                    className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-background-tertiary transition-colors"
                  >
                    <Edit3 className="w-3.5 h-3.5 text-text-muted" />
                    <span>{ctxMenu.scope === 'library-folder' ? 'Rename Folder' : 'Rename Playlist'}</span>
                  </button>
                  <button
                    onClick={async () => {
                      const target = ctxMenu.item
                      const label = target?.displayName || target?.name || 'item'
                      setCtxMenu(null)
                      const confirmMsg = ctxMenu.scope === 'library-folder'
                        ? `Delete folder "${label}"? Any playlists inside will be safely moved to Root Playlists (no tracks will be deleted).`
                        : `Delete playlist "${label}"?`
                      if (!window.confirm(confirmMsg)) return
                      const store = useLibraryStore.getState()
                      if (ctxMenu.scope === 'library-folder') {
                        await store.deleteFolder(target.id)
                      } else {
                        await store.deletePlaylist(target.id)
                        if (activeSubItem === `playlist-${target.id}`) {
                          onSubItemChange('all-tracks')
                        }
                      }
                      toast.success(
                        ctxMenu.scope === 'library-folder'
                          ? `Deleted folder "${label}" and moved playlists to Root`
                          : `Deleted "${label}"`
                      )
                    }}
                    className="w-full px-3 py-1.5 text-left flex items-center gap-2 text-red-400 hover:bg-red-500/15 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{ctxMenu.scope === 'library-folder' ? 'Delete Folder' : 'Delete Playlist'}</span>
                  </button>
                </>
              )}

              <div className="my-1 border-t border-border/60" />
              <button
                onClick={() => {
                  setPlaylistSortAsc((v) => !v)
                  setCtxMenu(null)
                }}
                className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-background-tertiary transition-colors"
              >
                <ArrowUpDown className="w-3.5 h-3.5 text-text-muted" />
                <span>Sort Items ({playlistSortAsc ? 'Z → A' : 'A → Z'})</span>
              </button>
            </>
          )}

          {/* USB DEVICE / USB FOLDER / USB PLAYLIST MENU ACTIONS */}
          {(ctxMenu.scope === 'usb-device' || ctxMenu.scope === 'usb-folder' || ctxMenu.scope === 'usb-playlist') && (
            <>
              <button
                onClick={() =>
                  startCreateItem({
                    kind: 'playlist',
                    scope: 'usb',
                    parentId: ctxMenu.scope === 'usb-folder' ? ctxMenu.item.id : null,
                    device: ctxMenu.device,
                  })
                }
                className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-background-tertiary transition-colors"
              >
                <Plus className="w-3.5 h-3.5 text-brand-accent" />
                <span>Create New Playlist</span>
              </button>
              <button
                onClick={() =>
                  startCreateItem({
                    kind: 'folder',
                    scope: 'usb',
                    parentId: ctxMenu.scope === 'usb-folder' ? ctxMenu.item.id : null,
                    device: ctxMenu.device,
                  })
                }
                className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-background-tertiary transition-colors"
              >
                <FolderPlus className="w-3.5 h-3.5 text-brand-sky" />
                <span>Create New Folder</span>
              </button>

              {(ctxMenu.scope === 'usb-folder' || ctxMenu.scope === 'usb-playlist') && (
                <>
                  <div className="my-1 border-t border-border/60" />
                  <button
                    onClick={async () => {
                      const target = ctxMenu.item
                      setCtxMenu(null)
                      const nextName = window.prompt('Rename USB item to:', target.name)
                      if (!nextName || nextName.trim() === target.name) return
                      try {
                        await useLibraryStore.getState().renameUsbItem(target.id, nextName)
                        toast.success(`Renamed to "${nextName.trim()}" on USB`)
                      } catch (err) {
                        toast.error(err?.message || 'Rename failed')
                      }
                    }}
                    className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-background-tertiary transition-colors"
                  >
                    <Edit3 className="w-3.5 h-3.5 text-text-muted" />
                    <span>{ctxMenu.scope === 'usb-folder' ? 'Rename Folder' : 'Rename Playlist'}</span>
                  </button>
                  <button
                    onClick={async () => {
                      const target = ctxMenu.item
                      setCtxMenu(null)
                      if (!window.confirm(`Delete "${target.name}" from USB? (Audio files will not be deleted)`)) return
                      try {
                        await useLibraryStore.getState().deleteUsbItem(target.id)
                        toast.success(`Removed "${target.name}" from USB`)
                      } catch (err) {
                        toast.error(err?.message || 'Delete failed')
                      }
                    }}
                    className="w-full px-3 py-1.5 text-left flex items-center gap-2 text-red-400 hover:bg-red-500/15 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{ctxMenu.scope === 'usb-folder' ? 'Delete Folder' : 'Delete Playlist'}</span>
                  </button>
                </>
              )}

              {ctxMenu.scope === 'usb-device' && (
                <>
                  <div className="my-1 border-t border-border/60" />
                  <button
                    onClick={() => {
                      const dev = ctxMenu.device
                      setCtxMenu(null)
                      handleDeviceClick(dev)
                    }}
                    className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-background-tertiary transition-colors"
                  >
                    <HardDrive className="w-3.5 h-3.5 text-brand-accent" />
                    <span>Open</span>
                  </button>
                  <button
                    onClick={() => {
                      const dev = ctxMenu.device
                      setCtxMenu(null)
                      const formats = (dev.library?.detected || []).join(', ') || 'Standard Audio'
                      toast(
                        `${dev.name} • ${dev.mountPath || dev.mountPoint || 'Unknown path'}\n` +
                        `FS: ${dev.filesystem || 'Unknown'} • Free: ${dev.free || '?'} / ${dev.size || '?'}\n` +
                        `Formats: ${formats}`,
                        { duration: 5000 }
                      )
                    }}
                    className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-background-tertiary transition-colors"
                  >
                    <List className="w-3.5 h-3.5 text-brand-sky" />
                    <span>View Details</span>
                  </button>
                  <button
                    onClick={async () => {
                      const dev = ctxMenu.device
                      setCtxMenu(null)
                      const store = useLibraryStore.getState()
                      await store.fetchConnectedDevices()
                      await store.selectDevice(dev)
                      toast.success(`Refreshed ${dev.name}`)
                    }}
                    className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-background-tertiary transition-colors"
                  >
                    <ArrowUpDown className="w-3.5 h-3.5 text-text-muted" />
                    <span>Refresh</span>
                  </button>
                  <button
                    onClick={async () => {
                      const dev = ctxMenu.device
                      setCtxMenu(null)
                      const store = useLibraryStore.getState()
                      const paths = (store.deviceTracks || []).map((t) => t.path).filter(Boolean)
                      if (!paths.length) {
                        toast.error('No tracks loaded from this USB yet')
                        return
                      }
                      toast.promise(store.importLocalFromUsb(paths, true), {
                        loading: `Importing ${paths.length} tracks from ${dev.name}...`,
                        success: `Imported ${paths.length} tracks!`,
                        error: 'Import failed',
                      })
                    }}
                    className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-background-tertiary transition-colors"
                  >
                    <FolderInput className="w-3.5 h-3.5 text-green-400" />
                    <span>Import All Tracks</span>
                  </button>
                  <button
                    onClick={(e) => {
                      const dev = ctxMenu.device
                      setCtxMenu(null)
                      handleEject(dev, e)
                    }}
                    className="w-full px-3 py-1.5 text-left flex items-center gap-2 text-red-400 hover:bg-red-500/15 transition-colors"
                  >
                    <EjectIcon className="w-3.5 h-3.5" />
                    <span>Eject {ctxMenu.device?.name}</span>
                  </button>
                </>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}
