import React, { useState, useEffect, useRef, useMemo } from 'react'
import {
  Play,
  Pause,
  Music,
  Star,
  Pencil,
  X,
  Plus,
  HardDrive,
  BarChart3,
  ListPlus,
  FolderInput,
  Trash2,
  Copy,
  Loader2,
  SlidersHorizontal,
  ArrowUp,
  ArrowDown,
  AlertTriangle,
  CheckCircle2,
} from 'lucide-react'
import usePlayerStore from '@store/playerStore'
import useLibraryStore from '@store/libraryStore'
import { resolveArtworkUrl } from '../utils/audioUrl'
import toast from 'react-hot-toast'

const ROW_HEIGHT = 44
const OVERSCAN = 10

function formatTrackDuration(seconds) {
  if (!seconds || isNaN(seconds)) return '--:--'
  const mins = Math.floor(seconds / 60)
  const secs = Math.floor(seconds % 60)
  return `${mins}:${secs.toString().padStart(2, '0')}`
}

const TrackStars = React.memo(function TrackStars({ rating = 0 }) {
  return (
    <div className="flex items-center gap-0.5 justify-center">
      {[1, 2, 3, 4, 5].map((star) => (
        <Star
          key={star}
          className={`w-3 h-3 ${star <= rating ? 'text-brand-accent fill-brand-accent' : 'text-text-muted/40'}`}
        />
      ))}
    </div>
  )
})

const TrackTableRow = React.memo(function TrackTableRow({
  track,
  index,
  isSelected,
  isPlayingCurrent,
  isAnalyzing,
  visibleCols,
  isUsbView,
  canReorderPlaylist,
  onToggleCheckbox,
  onPlay,
  onRowClick,
  onContextMenu,
  onDragStart,
  onReorderPlaylistTrack,
  onEdit,
}) {
  const artworkUrl = resolveArtworkUrl(track.artwork)

  return (
    <tr
      style={{ height: ROW_HEIGHT }}
      draggable={true}
      onDragStart={(e) => onDragStart(track, e)}
      onDragOver={(e) => {
        if (canReorderPlaylist) e.preventDefault()
      }}
      onDrop={(e) => {
        if (!canReorderPlaylist || !onReorderPlaylistTrack) return
        try {
          const raw = e.dataTransfer.getData('application/json')
          if (!raw) return
          const parsed = JSON.parse(raw)
          if (parsed.type === 'sounditdj/tracks' && Number.isInteger(parsed.sourceIndex)) {
            e.preventDefault()
            onReorderPlaylistTrack(parsed.sourceIndex, index)
          }
        } catch {
          // ignore invalid drag payload
        }
      }}
      onClick={(e) => onRowClick(track, index, e)}
      onContextMenu={(e) => onContextMenu(track, e)}
      className={`border-b border-border/40 cursor-pointer transition-colors group ${
        isSelected
          ? 'bg-brand-accent-dim/60 border-l-2 border-l-brand-accent'
          : index % 2 === 0
          ? 'bg-background-primary'
          : 'bg-background-secondary/30'
      } hover:bg-background-tertiary`}
    >
      <td className="px-2 py-1 text-center" onClick={(e) => e.stopPropagation()}>
        <input
          type="checkbox"
          checked={isSelected}
          onChange={(e) => onToggleCheckbox(track.id, e.target.checked)}
          className="rounded accent-brand-accent cursor-pointer"
        />
      </td>

      <td className="px-1 py-1 text-center">
        <button
          onClick={(e) => onPlay(track, e)}
          className={`w-6 h-6 flex items-center justify-center rounded transition-colors ${
            isPlayingCurrent
              ? 'text-brand-accent'
              : 'text-text-muted opacity-0 group-hover:opacity-100'
          }`}
        >
          {isPlayingCurrent ? (
            <Pause className="w-3.5 h-3.5 fill-current" />
          ) : (
            <Play className="w-3.5 h-3.5 fill-current" />
          )}
        </button>
      </td>

      <td className="px-2 py-1 text-[11px] text-text-muted font-mono text-center">
        {index + 1}
      </td>

      {visibleCols.art && (
        <td className="px-2 py-1 text-center">
          <div className="w-8 h-8 bg-background-tertiary rounded overflow-hidden flex items-center justify-center mx-auto border border-border/40">
            {artworkUrl ? (
              <img src={artworkUrl} alt="" className="w-full h-full object-cover" loading="lazy" />
            ) : (
              <Music className="w-3.5 h-3.5 text-text-muted" />
            )}
          </div>
        </td>
      )}

      <td className={`px-2 py-1 text-[12px] font-medium truncate overflow-hidden ${
        isSelected ? 'text-brand-accent' : 'text-text-primary'
      }`}>
        <div className="truncate flex items-center gap-1.5 min-w-0">
          <span className="truncate">{track.title || track.filename || 'Unknown Title'}</span>
          {isAnalyzing && (
            <Loader2 className="w-3 h-3 text-brand-accent animate-spin shrink-0" />
          )}
        </div>
      </td>

      <td className="px-2 py-1 text-[12px] text-text-secondary truncate overflow-hidden">
        {track.artist || 'Unknown Artist'}
      </td>

      {visibleCols.album && (
        <td className="px-2 py-1 text-[12px] text-text-muted truncate overflow-hidden">
          {track.album || ''}
        </td>
      )}

      {visibleCols.year && (
        <td className="px-2 py-1 text-[11px] font-mono text-text-muted text-center">
          {track.year || '--'}
        </td>
      )}

      {visibleCols.time && (
        <td className="px-2 py-1 text-[11px] text-text-secondary font-mono text-center">
          {formatTrackDuration(track.duration)}
        </td>
      )}

      {visibleCols.bpm && (
        <td className="px-2 py-1 text-[11px] font-mono text-center">
          {track.bpm ? (
            <span className="text-brand-accent font-medium">{Math.round(track.bpm)}</span>
          ) : (
            <span className="text-text-muted/60">--</span>
          )}
        </td>
      )}

      {visibleCols.key && (
        <td className="px-2 py-1 text-[11px] font-mono text-center text-brand-sky">
          {track.key || '--'}
        </td>
      )}

      {visibleCols.rating && (
        <td className="px-2 py-1 text-center">
          <TrackStars rating={track.rating} />
        </td>
      )}

      {visibleCols.genre && (
        <td className="px-2 py-1 text-[11px] text-text-secondary truncate max-w-[120px]">
          {track.genre || ''}
        </td>
      )}

      {visibleCols.energy && (
        <td className="px-2 py-1 text-[11px] font-mono text-center text-emerald-300">
          {track.energy || '--'}
        </td>
      )}

      {visibleCols.plays && (
        <td className="px-2 py-1 text-[11px] font-mono text-center text-text-muted">
          {track.play_count || 0}
        </td>
      )}

      <td className="px-1 py-1 text-[10px] font-mono text-center whitespace-nowrap overflow-hidden text-ellipsis">
        {(() => {
          const cues = Array.isArray(track.cues) ? track.cues : []
          const hot = cues.filter((c) => (c.kind || c.type || 'hot') === 'hot').length
          const mem = cues.filter((c) => (c.kind || c.type) === 'memory').length
          const loops = Array.isArray(track.loops) ? track.loops.length : 0
          if (!hot && !mem && !loops) return <span className="text-text-muted/50">--</span>
          return (
            <span className="px-1.5 py-0.5 rounded bg-[#16202E] text-[#CBD5E1] border border-[#1E293B]">
              {[hot ? `${hot}H` : null, mem ? `${mem}M` : null, loops ? `${loops}L` : null].filter(Boolean).join(' • ')}
            </span>
          )
        })()}
      </td>

      <td className="px-1 py-1 text-center text-[10px] font-mono text-[#94A3B8] uppercase whitespace-nowrap overflow-hidden text-ellipsis" title={track.format || (track.path ? String(track.path).split('.').pop()?.toUpperCase() : 'AUDIO')}>
        {track.format || (track.path ? String(track.path).split('.').pop()?.toUpperCase() : 'AUDIO')}
      </td>

      <td className="px-1 py-1 text-center text-[10px] font-medium whitespace-nowrap overflow-hidden text-ellipsis" title={track.missing ? 'Missing' : 'CDJ Ready'}>
        {track.missing ? (
          <span className="inline-flex items-center justify-center gap-1 text-[#F59E0B]">
            <AlertTriangle className="w-3 h-3 shrink-0" strokeWidth={2} />
            <span>Missing</span>
          </span>
        ) : (
          <span className="inline-flex items-center justify-center gap-1 text-[#22C55E]">
            <CheckCircle2 className="w-3 h-3 shrink-0" strokeWidth={2} />
            <span>CDJ Ready</span>
          </span>
        )}
      </td>

      <td className="px-2 py-1 text-right">
        {!isUsbView && (
          <button
            onClick={(e) => onEdit(track, e)}
            className="w-6 h-6 flex items-center justify-center rounded text-text-muted hover:text-brand-accent transition-colors opacity-0 group-hover:opacity-100"
          >
            <Pencil className="w-3 h-3" />
          </button>
        )}
      </td>
    </tr>
  )
})

const DEFAULT_COLUMNS = {
  art: true,
  album: false,
  year: false,
  time: true,
  bpm: true,
  key: true,
  rating: true,
  genre: false,
  energy: false,
  plays: false,
}

function parseTrackTags(raw) {
  if (Array.isArray(raw)) return raw
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw)
      return Array.isArray(parsed) ? parsed : []
    } catch {
      return []
    }
  }
  return []
}

export default function TrackTable({
  tracks = [],
  selectedTrackId,
  onSelectTrack,
  onPlayTrack,
  onOpenExportModal,
  isUsbView = false,
  canReorderPlaylist = false,
  onReorderPlaylistTrack,
}) {
  const { currentTrack, isPlaying, togglePlay } = usePlayerStore()
  const {
    updateTrack,
    deleteTracksBatch,
    playlists,
    addTrackToPlaylist,
    analyzeTracksBatch,
    analyzingTrackIds,
    importLocalFromUsb,
    sortBy,
    sortOrder,
    setSortBy,
    setSortOrder,
  } = useLibraryStore()

  const handleSort = (columnKey) => {
    if (sortBy === columnKey) {
      setSortOrder(sortOrder === 'asc' ? 'desc' : 'asc')
      return
    }
    const numericDescCols = new Set(['bpm', 'rating', 'year', 'energy', 'plays', 'dateAdded', 'duration'])
    setSortBy(columnKey)
    setSortOrder(numericDescCols.has(columnKey) ? 'desc' : 'asc')
  }

  const SortHeader = ({ columnKey, label, align = 'left', className = '' }) => {
    const active = sortBy === columnKey
    return (
      <th
        onClick={() => handleSort(columnKey)}
        title={`Sort by ${label}`}
        className={`px-2 py-2 cursor-pointer select-none transition-colors hover:text-text-primary ${
          active ? 'text-brand-accent' : ''
        } ${align === 'center' ? 'text-center' : ''} ${className}`}
      >
        <span className={`inline-flex items-center gap-1 ${align === 'center' ? 'justify-center' : ''}`}>
          <span>{label}</span>
          {active && (sortOrder === 'asc' ? <ArrowUp className="w-2.5 h-2.5 shrink-0" /> : <ArrowDown className="w-2.5 h-2.5 shrink-0" />)}
        </span>
      </th>
    )
  }

  const [selectedIds, setSelectedIds] = useState(new Set())
  const [lastSelectedIndex, setLastSelectedIndex] = useState(null)
  const [editingTrack, setEditingTrack] = useState(null)
  const [editForm, setEditForm] = useState({})
  const [newTag, setNewTag] = useState('')
  const [showColumnMenu, setShowColumnMenu] = useState(false)
  const [visibleCols, setVisibleCols] = useState(() => {
    try {
      const saved = localStorage.getItem('soundit_table_columns')
      return saved ? { ...DEFAULT_COLUMNS, ...JSON.parse(saved) } : DEFAULT_COLUMNS
    } catch {
      return DEFAULT_COLUMNS
    }
  })

  // Virtualization scroll state
  const scrollContainerRef = useRef(null)
  const scrollRafRef = useRef(null)
  const [scrollState, setScrollState] = useState({ scrollTop: 0, viewportHeight: 600 })

  // Context menu state
  const [contextMenu, setContextMenu] = useState(null)
  const [playlistSubmenuOpen, setPlaylistSubmenuOpen] = useState(false)
  const contextMenuRef = useRef(null)

  const toggleColumn = (colKey) => {
    setVisibleCols((prev) => {
      const next = { ...prev, [colKey]: !prev[colKey] }
      try {
        localStorage.setItem('soundit_table_columns', JSON.stringify(next))
      } catch {
        // ignore storage quota
      }
      return next
    })
  }

  // Observe scroll container size
  useEffect(() => {
    const el = scrollContainerRef.current
    if (!el) return undefined
    const measure = () => {
      const nextHeight = Math.max(200, el.clientHeight || 600)
      setScrollState((prev) => {
        if (prev.viewportHeight === nextHeight) return prev
        return { ...prev, viewportHeight: nextHeight }
      })
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => {
      ro.disconnect()
      if (scrollRafRef.current) cancelAnimationFrame(scrollRafRef.current)
    }
  }, [])

  // Clamp scroll position if track list shrinks (e.g., switching to a smaller playlist)
  useEffect(() => {
    const el = scrollContainerRef.current
    if (!el) return
    const maxScroll = Math.max(0, tracks.length * ROW_HEIGHT - (el.clientHeight || 600))
    if (el.scrollTop > maxScroll + ROW_HEIGHT) {
      el.scrollTop = 0
      setScrollState((prev) => (prev.scrollTop === 0 ? prev : { ...prev, scrollTop: 0 }))
    }
  }, [tracks.length])

  // Sync selectedTrackId prop if given
  useEffect(() => {
    if (selectedTrackId && selectedIds.size <= 1) {
      setSelectedIds(new Set([selectedTrackId]))
    }
  }, [selectedTrackId])

  // Close context menu on outside click or escape
  useEffect(() => {
    const handleOutside = (e) => {
      if (contextMenuRef.current && !contextMenuRef.current.contains(e.target)) {
        setContextMenu(null)
        setPlaylistSubmenuOpen(false)
      }
    }
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        setContextMenu(null)
        setPlaylistSubmenuOpen(false)
        setShowColumnMenu(false)
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a') {
        const tag = (e.target?.tagName || '').toLowerCase()
        if (tag === 'input' || tag === 'textarea') return
        e.preventDefault()
        setSelectedIds(new Set(tracks.map((t) => t.id)))
      }
    }
    window.addEventListener('mousedown', handleOutside)
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('mousedown', handleOutside)
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [tracks])

  const { startIndex, endIndex, topSpacer, bottomSpacer, visibleTracks } = useMemo(() => {
    if (tracks.length === 0) {
      return { startIndex: 0, endIndex: 0, topSpacer: 0, bottomSpacer: 0, visibleTracks: [] }
    }
    const start = Math.max(0, Math.floor(scrollState.scrollTop / ROW_HEIGHT) - OVERSCAN)
    const visibleCount = Math.ceil(scrollState.viewportHeight / ROW_HEIGHT) + OVERSCAN * 2
    const end = Math.min(tracks.length, start + visibleCount)
    return {
      startIndex: start,
      endIndex: end,
      topSpacer: start * ROW_HEIGHT,
      bottomSpacer: Math.max(0, (tracks.length - end) * ROW_HEIGHT),
      visibleTracks: tracks.slice(start, end),
    }
  }, [tracks, scrollState.scrollTop, scrollState.viewportHeight])

  const handleRowClick = (track, index, e) => {
    e.stopPropagation()
    onSelectTrack?.(track)

    let newSet = new Set(selectedIds)

    if (e.shiftKey && lastSelectedIndex !== null) {
      const start = Math.min(lastSelectedIndex, index)
      const end = Math.max(lastSelectedIndex, index)
      const range = tracks.slice(start, end + 1).map((t) => t.id)
      newSet = new Set([...selectedIds, ...range])
    } else if (e.metaKey || e.ctrlKey) {
      if (newSet.has(track.id)) newSet.delete(track.id)
      else newSet.add(track.id)
      setLastSelectedIndex(index)
    } else {
      newSet = new Set([track.id])
      setLastSelectedIndex(index)
    }

    setSelectedIds(newSet)
  }

  const handleContextMenu = (track, e) => {
    e.preventDefault()
    e.stopPropagation()

    if (!selectedIds.has(track.id)) {
      setSelectedIds(new Set([track.id]))
      onSelectTrack?.(track)
    }

    setContextMenu({
      x: Math.min(e.clientX, window.innerWidth - 240),
      y: Math.min(e.clientY, window.innerHeight - 300),
      track,
      isBulk: selectedIds.size > 1 && selectedIds.has(track.id),
    })
    setPlaylistSubmenuOpen(false)
  }

  const getSelectedTracks = () => tracks.filter((t) => selectedIds.has(t.id))

  const handlePlay = (track, e) => {
    e.stopPropagation()
    if (currentTrack?.id === track.id) {
      togglePlay()
    } else {
      onPlayTrack?.(track)
    }
  }

  const handleDragStart = (track, e) => {
    const draggingTracks = selectedIds.has(track.id) ? getSelectedTracks() : [track]
    const payload = {
      type: 'sounditdj/tracks',
      isUsb: isUsbView,
      sourceIndex: tracks.findIndex((t) => String(t.id) === String(track.id)),
      trackIds: draggingTracks.map((t) => t.id),
      filePaths: draggingTracks.map((t) => t.path || t.filePath).filter(Boolean),
    }
    e.dataTransfer.setData('application/json', JSON.stringify(payload))
    e.dataTransfer.effectAllowed = 'copyMove'
  }

  const handleExportSelected = () => {
    const selected = getSelectedTracks()
    if (!selected.length) return
    onOpenExportModal?.(selected)
    setContextMenu(null)
  }

  const handleAnalyzeSelected = async () => {
    const selected = getSelectedTracks()
    if (!selected.length) return
    setContextMenu(null)
    toast.promise(
      analyzeTracksBatch(selected.map((t) => t.id)),
      {
        loading: `Analyzing ${selected.length} track${selected.length === 1 ? '' : 's'} in background...`,
        success: `Analyzed ${selected.length} track${selected.length === 1 ? '' : 's'}!`,
        error: 'Track analysis encountered an issue',
      }
    )
  }

  const handleImportLocally = async () => {
    const selected = getSelectedTracks()
    const paths = selected.map((t) => t.path).filter(Boolean)
    if (!paths.length) return
    setContextMenu(null)
    toast.promise(
      importLocalFromUsb(paths, true),
      {
        loading: `Importing ${paths.length} track${paths.length === 1 ? '' : 's'} into library...`,
        success: `Imported ${paths.length} track${paths.length === 1 ? '' : 's'}!`,
        error: 'Local import failed',
      }
    )
  }

  const handleAddToPlaylist = async (playlistId) => {
    const selected = getSelectedTracks()
    setContextMenu(null)
    setPlaylistSubmenuOpen(false)
    for (const t of selected) {
      await addTrackToPlaylist(playlistId, t.id).catch(() => {})
    }
    toast.success(`Added ${selected.length} track${selected.length === 1 ? '' : 's'} to playlist`)
  }

  const handleDeleteSelected = async () => {
    const selected = getSelectedTracks()
    if (!selected.length) return
    if (!window.confirm(`Delete ${selected.length} track${selected.length === 1 ? '' : 's'} from Sound It DJ library?`)) return
    setContextMenu(null)
    await deleteTracksBatch(selected.map((t) => t.id))
    setSelectedIds(new Set())
    toast.success('Track(s) removed from library')
  }

  const handleCopyPath = (track) => {
    if (track?.path) {
      navigator.clipboard.writeText(track.path)
      toast.success('File path copied to clipboard')
    }
    setContextMenu(null)
  }

  const handleEdit = (track, e) => {
    e.stopPropagation()
    setEditingTrack(track)
    setEditForm({
      title: track.title || '',
      artist: track.artist || '',
      album: track.album || '',
      year: track.year || '',
      bpm: track.bpm || '',
      key: track.key || '',
      genre: track.genre || '',
      rating: track.rating || 0,
      tags: parseTrackTags(track.tags),
    })
    setNewTag('')
    setContextMenu(null)
  }

  const handleAddTag = () => {
    const clean = newTag.trim()
    if (!clean) return
    const existing = Array.isArray(editForm.tags) ? editForm.tags : []
    if (!existing.includes(clean)) {
      setEditForm({ ...editForm, tags: [...existing, clean] })
    }
    setNewTag('')
  }

  const handleSaveEdit = async () => {
    if (!editingTrack) return
    try {
      await updateTrack(editingTrack.id, {
        title: editForm.title,
        artist: editForm.artist,
        album: editForm.album,
        year: editForm.year ? Number(editForm.year) : null,
        bpm: editForm.bpm ? Number(editForm.bpm) : null,
        key: editForm.key,
        genre: editForm.genre,
        rating: Number(editForm.rating) || 0,
        tags: Array.isArray(editForm.tags) ? editForm.tags : [],
      })
      setEditingTrack(null)
      toast.success('Track metadata updated')
    } catch (err) {
      toast.error(err?.message || 'Failed to update metadata')
    }
  }

  const formatDuration = (seconds) => {
    if (!seconds || isNaN(seconds)) return '--:--'
    const mins = Math.floor(seconds / 60)
    const secs = Math.floor(seconds % 60)
    return `${mins}:${secs.toString().padStart(2, '0')}`
  }

  const renderStars = (rating = 0) => (
    <div className="flex items-center gap-0.5 justify-center">
      {[1, 2, 3, 4, 5].map((star) => (
        <Star
          key={star}
          className={`w-3 h-3 ${star <= rating ? 'text-brand-accent fill-brand-accent' : 'text-text-muted/40'}`}
        />
      ))}
    </div>
  )

  const selectedCount = selectedIds.size
  const tableColumns = [
    ['select', 2.4], ['play', 2.4], ['number', 3.2],
    ...(visibleCols.art ? [['art', 4.4]] : []),
    ['title', 18], ['artist', 13],
    ...(visibleCols.album ? [['album', 9]] : []),
    ...(visibleCols.year ? [['year', 3.5]] : []),
    ...(visibleCols.time ? [['time', 4.2]] : []),
    ...(visibleCols.bpm ? [['bpm', 4]] : []),
    ...(visibleCols.key ? [['key', 3.4]] : []),
    ...(visibleCols.rating ? [['rating', 6.2]] : []),
    ...(visibleCols.genre ? [['genre', 8]] : []),
    ...(visibleCols.energy ? [['energy', 3.6]] : []),
    ...(visibleCols.plays ? [['plays', 3.6]] : []),
    ['cues', 7.5], ['format', 5.5], ['health', 8.5], ['edit', 2.5],
  ]
  const totalWeight = tableColumns.reduce((sum, [, weight]) => sum + weight, 0)
  const totalColSpan = tableColumns.length

  return (
    <div className="flex-1 flex flex-col min-h-0 relative select-none">
      {/* Bulk Selection Bar */}
      {selectedCount > 1 && (
        <div className="px-4 py-2 bg-brand-secondary border-b border-border flex items-center justify-between z-20 shrink-0 animate-fade-in">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-brand-accent font-mono">
              {selectedCount} tracks selected
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={handleExportSelected}
              className="px-2.5 py-1 bg-brand-accent hover:bg-brand-accent-hover text-brand-primary text-xs font-semibold rounded flex items-center gap-1.5 transition-colors shadow-sm"
            >
              <HardDrive className="w-3.5 h-3.5" />
              <span>Export to USB</span>
            </button>

            <button
              onClick={handleAnalyzeSelected}
              className="px-2.5 py-1 bg-background-tertiary hover:bg-background-elevated text-text-primary text-xs font-medium rounded flex items-center gap-1.5 transition-colors border border-border"
            >
              <BarChart3 className="w-3.5 h-3.5 text-brand-sky" />
              <span>Analyze</span>
            </button>

            {isUsbView && (
              <button
                onClick={handleImportLocally}
                className="px-2.5 py-1 bg-background-tertiary hover:bg-background-elevated text-text-primary text-xs font-medium rounded flex items-center gap-1.5 transition-colors border border-border"
              >
                <FolderInput className="w-3.5 h-3.5 text-green-400" />
                <span>Import Locally</span>
              </button>
            )}

            <button
              onClick={() => setSelectedIds(new Set())}
              className="text-xs text-text-muted hover:text-text-primary px-2 py-1 transition-colors"
            >
              Clear
            </button>
          </div>
        </div>
      )}

      {/* Main Virtualized Track Table */}
      <div
        ref={scrollContainerRef}
        style={{ overflowAnchor: 'none' }}
        onScroll={(e) => {
          const nextTop = e.currentTarget.scrollTop
          if (scrollRafRef.current) return
          scrollRafRef.current = requestAnimationFrame(() => {
            scrollRafRef.current = null
            setScrollState((prev) => {
              if (Math.abs(prev.scrollTop - nextTop) < 1) return prev
              return { ...prev, scrollTop: nextTop }
            })
          })
        }}
        className="flex-1 overflow-y-auto overflow-x-hidden relative min-w-0"
      >
        <table className="w-full table-fixed text-left border-collapse">
          <colgroup>
            {tableColumns.map(([id, weight]) => (
              <col key={id} style={{ width: `${(weight / totalWeight) * 100}%` }} />
            ))}
          </colgroup>
          <thead className="sticky top-0 z-10">
            <tr className="bg-background-secondary border-b border-border text-[10px] font-semibold text-text-muted uppercase tracking-wider">
              <th className="px-2 py-2 w-7 text-center">
                <input
                  type="checkbox"
                  checked={tracks.length > 0 && selectedCount === tracks.length}
                  onChange={(e) => {
                    if (e.target.checked) setSelectedIds(new Set(tracks.map((t) => t.id)))
                    else setSelectedIds(new Set())
                  }}
                  className="rounded accent-brand-accent cursor-pointer"
                />
              </th>
              <th className="px-1 py-2 w-7"></th>
              <SortHeader columnKey="number" label="#" align="center" className="w-10" />
              {visibleCols.art && <th className="px-2 py-2 w-11 text-center">Art</th>}
              <SortHeader columnKey="title" label="Title" className="w-[24%]" />
              <SortHeader columnKey="artist" label="Artist" className="w-[17%]" />
              {visibleCols.album && <SortHeader columnKey="album" label="Album" className="w-[14%]" />}
              {visibleCols.year && <SortHeader columnKey="year" label="Year" align="center" className="w-12" />}
              {visibleCols.time && <SortHeader columnKey="duration" label="Time" align="center" className="w-14" />}
              {visibleCols.bpm && <SortHeader columnKey="bpm" label="BPM" align="center" className="w-14" />}
              {visibleCols.key && <SortHeader columnKey="key" label="Key" align="center" className="w-12" />}
              {visibleCols.rating && <SortHeader columnKey="rating" label="Rating" align="center" className="w-20" />}
              {visibleCols.genre && <SortHeader columnKey="genre" label="Genre" className="w-24" />}
              {visibleCols.energy && <SortHeader columnKey="energy" label="Energy" align="center" className="w-12" />}
              {visibleCols.plays && <SortHeader columnKey="plays" label="Plays" align="center" className="w-12" />}
              <th className="px-2 py-2 text-center w-24">Cues</th>
              <SortHeader columnKey="format" label="Format" align="center" className="w-16" />
              <th className="px-2 py-2 text-center w-24">Health</th>
              <th className="px-2 py-2 w-8 text-right relative">
                <button
                  onClick={() => setShowColumnMenu((s) => !s)}
                  title="Customize columns"
                  className="p-1 rounded hover:bg-background-tertiary text-text-muted hover:text-brand-accent"
                >
                  <SlidersHorizontal className="w-3 h-3" />
                </button>
                {showColumnMenu && (
                  <div className="absolute right-2 top-8 w-40 bg-background-secondary border border-border rounded-lg shadow-xl p-2 z-30 text-left font-normal normal-case tracking-normal">
                    <div className="text-[10px] font-semibold text-text-muted uppercase mb-1.5 px-1">Visible Columns</div>
                    {[
                      ['art', 'Artwork'],
                      ['album', 'Album'],
                      ['year', 'Year'],
                      ['time', 'Time'],
                      ['bpm', 'BPM'],
                      ['key', 'Key'],
                      ['rating', 'Rating'],
                      ['genre', 'Genre'],
                      ['energy', 'Energy'],
                      ['plays', 'Plays'],
                    ].map(([k, label]) => (
                      <label key={k} className="flex items-center gap-2 px-1.5 py-1 text-xs text-text-secondary hover:text-text-primary cursor-pointer rounded hover:bg-background-tertiary">
                        <input
                          type="checkbox"
                          checked={Boolean(visibleCols[k])}
                          onChange={() => toggleColumn(k)}
                          className="rounded accent-brand-accent"
                        />
                        <span>{label}</span>
                      </label>
                    ))}
                  </div>
                )}
              </th>
            </tr>
          </thead>

          <tbody>
            {tracks.length === 0 ? (
              <tr>
                <td colSpan={totalColSpan} className="text-center py-20">
                  <Music className="w-10 h-10 text-text-muted/60 mx-auto mb-3" />
                  <p className="text-sm font-medium text-text-secondary">No tracks to display</p>
                  <p className="text-xs text-text-muted mt-1">
                    {isUsbView ? 'This USB directory contains no supported audio files' : 'Drop audio files or connect a DJ USB drive'}
                  </p>
                </td>
              </tr>
            ) : (
              <>
                {topSpacer > 0 && (
                  <tr aria-hidden="true">
                    <td colSpan={totalColSpan} style={{ height: topSpacer, padding: 0, border: 0 }} />
                  </tr>
                )}
                {visibleTracks.map((track, relIdx) => {
                  const index = startIndex + relIdx
                  const isSelected = selectedIds.has(track.id)
                  const isCurrent = currentTrack?.id === track.id
                  const isPlayingCurrent = isCurrent && isPlaying
                  const isAnalyzing = analyzingTrackIds?.has(track.id)

                  return (
                    <TrackTableRow
                      key={track.id}
                      track={track}
                      index={index}
                      isSelected={isSelected}
                      isPlayingCurrent={isPlayingCurrent}
                      isAnalyzing={isAnalyzing}
                      visibleCols={visibleCols}
                      isUsbView={isUsbView}
                      canReorderPlaylist={canReorderPlaylist}
                      onToggleCheckbox={(id, checked) => {
                        const newSet = new Set(selectedIds)
                        if (checked) newSet.add(id)
                        else newSet.delete(id)
                        setSelectedIds(newSet)
                      }}
                      onPlay={handlePlay}
                      onRowClick={handleRowClick}
                      onContextMenu={handleContextMenu}
                      onDragStart={handleDragStart}
                      onReorderPlaylistTrack={onReorderPlaylistTrack}
                      onEdit={handleEdit}
                    />
                  )
                })}
                {bottomSpacer > 0 && (
                  <tr aria-hidden="true">
                    <td colSpan={totalColSpan} style={{ height: bottomSpacer, padding: 0, border: 0 }} />
                  </tr>
                )}
              </>
            )}
          </tbody>
        </table>
      </div>

      {/* Floating Right-Click Context Menu */}
      {contextMenu && (
        <div
          ref={contextMenuRef}
          style={{ top: `${contextMenu.y}px`, left: `${contextMenu.x}px` }}
          className="fixed z-50 w-56 bg-background-secondary border border-border rounded-lg shadow-2xl py-1 text-xs text-text-secondary animate-fade-in"
        >
          <div className="px-3 py-1.5 border-b border-border text-[10px] font-semibold text-text-muted uppercase tracking-wider truncate">
            {contextMenu.isBulk ? `${selectedCount} Tracks Selected` : (contextMenu.track.title || 'Track Options')}
          </div>

          <button
            onClick={handleExportSelected}
            className="w-full px-3 py-2 text-left hover:bg-brand-accent-dim hover:text-brand-accent flex items-center gap-2 transition-colors"
          >
            <HardDrive className="w-3.5 h-3.5" />
            <span>Export to USB...</span>
          </button>

          <button
            onClick={handleAnalyzeSelected}
            className="w-full px-3 py-2 text-left hover:bg-background-tertiary hover:text-text-primary flex items-center gap-2 transition-colors"
          >
            <BarChart3 className="w-3.5 h-3.5 text-brand-sky" />
            <span>Analyze Track(s)</span>
          </button>

          {/* Add to Playlist Submenu */}
          <div
            className="relative"
            onMouseEnter={() => setPlaylistSubmenuOpen(true)}
            onMouseLeave={() => setPlaylistSubmenuOpen(false)}
          >
            <button className="w-full px-3 py-2 text-left hover:bg-background-tertiary hover:text-text-primary flex items-center justify-between transition-colors">
              <span className="flex items-center gap-2">
                <ListPlus className="w-3.5 h-3.5" />
                <span>Add to Playlist</span>
              </span>
              <span className="text-[10px]">›</span>
            </button>

            {playlistSubmenuOpen && (
              <div className="absolute left-full top-0 ml-0.5 w-48 bg-background-secondary border border-border rounded-lg shadow-xl py-1 max-h-48 overflow-y-auto">
                {playlists.length === 0 ? (
                  <div className="px-3 py-2 text-[11px] text-text-muted italic">No playlists yet</div>
                ) : (
                  playlists.map((pl) => (
                    <button
                      key={pl.id}
                      onClick={() => handleAddToPlaylist(pl.id)}
                      className="w-full px-3 py-1.5 text-left hover:bg-brand-accent-dim hover:text-brand-accent text-xs truncate transition-colors"
                    >
                      {pl.name}
                    </button>
                  ))
                )}
              </div>
            )}
          </div>

          {isUsbView && (
            <button
              onClick={handleImportLocally}
              className="w-full px-3 py-2 text-left hover:bg-background-tertiary hover:text-green-400 flex items-center gap-2 transition-colors"
            >
              <FolderInput className="w-3.5 h-3.5 text-green-400" />
              <span>Import Locally</span>
            </button>
          )}

          <div className="my-1 border-t border-border" />

          <button
            onClick={() => handleCopyPath(contextMenu.track)}
            className="w-full px-3 py-1.5 text-left hover:bg-background-tertiary hover:text-text-primary flex items-center gap-2 transition-colors"
          >
            <Copy className="w-3.5 h-3.5 text-text-muted" />
            <span>Copy File Path</span>
          </button>

          {!isUsbView && (
            <>
              <button
                onClick={(e) => handleEdit(contextMenu.track, e)}
                className="w-full px-3 py-1.5 text-left hover:bg-background-tertiary hover:text-text-primary flex items-center gap-2 transition-colors"
              >
                <Pencil className="w-3.5 h-3.5 text-text-muted" />
                <span>Edit Metadata...</span>
              </button>

              <button
                onClick={handleDeleteSelected}
                className="w-full px-3 py-1.5 text-left hover:bg-red-500/10 text-red-400 hover:text-red-300 flex items-center gap-2 transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete Track{selectedCount > 1 ? 's' : ''}</span>
              </button>
            </>
          )}
        </div>
      )}

      {/* Edit Track Modal */}
      {editingTrack && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 backdrop-blur-xs">
          <div className="bg-background-secondary border border-border rounded-xl w-full max-w-lg max-h-[90vh] overflow-auto shadow-2xl animate-fade-in">
            <div className="flex items-center justify-between px-6 py-4 border-b border-border">
              <h2 className="text-base font-semibold text-text-primary">Edit Track Metadata</h2>
              <button
                onClick={() => setEditingTrack(null)}
                className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-background-tertiary text-text-muted hover:text-text-primary transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[10px] text-text-muted uppercase mb-1 block">Title</label>
                  <input
                    type="text"
                    value={editForm.title}
                    onChange={(e) => setEditForm({ ...editForm, title: e.target.value })}
                    className="w-full bg-background-primary border border-border text-xs text-text-primary rounded px-3 py-2 focus:outline-none focus:border-brand-accent/50"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-text-muted uppercase mb-1 block">Artist</label>
                  <input
                    type="text"
                    value={editForm.artist}
                    onChange={(e) => setEditForm({ ...editForm, artist: e.target.value })}
                    className="w-full bg-background-primary border border-border text-xs text-text-primary rounded px-3 py-2 focus:outline-none focus:border-brand-accent/50"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[10px] text-text-muted uppercase mb-1 block">Album</label>
                  <input
                    type="text"
                    value={editForm.album}
                    onChange={(e) => setEditForm({ ...editForm, album: e.target.value })}
                    className="w-full bg-background-primary border border-border text-xs text-text-primary rounded px-3 py-2 focus:outline-none focus:border-brand-accent/50"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-text-muted uppercase mb-1 block">Genre</label>
                  <input
                    type="text"
                    value={editForm.genre}
                    onChange={(e) => setEditForm({ ...editForm, genre: e.target.value })}
                    className="w-full bg-background-primary border border-border text-xs text-text-primary rounded px-3 py-2 focus:outline-none focus:border-brand-accent/50"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="text-[10px] text-text-muted uppercase mb-1 block">BPM</label>
                  <input
                    type="number"
                    step="0.1"
                    value={editForm.bpm}
                    onChange={(e) => setEditForm({ ...editForm, bpm: e.target.value })}
                    className="w-full bg-background-primary border border-border text-xs text-text-primary rounded px-3 py-2 focus:outline-none focus:border-brand-accent/50"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-text-muted uppercase mb-1 block">Musical Key</label>
                  <input
                    type="text"
                    value={editForm.key}
                    onChange={(e) => setEditForm({ ...editForm, key: e.target.value })}
                    className="w-full bg-background-primary border border-border text-xs text-text-primary rounded px-3 py-2 focus:outline-none focus:border-brand-accent/50"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-text-muted uppercase mb-1 block">Year</label>
                  <input
                    type="number"
                    min="1900"
                    max="2100"
                    value={editForm.year}
                    onChange={(e) => setEditForm({ ...editForm, year: e.target.value })}
                    className="w-full bg-background-primary border border-border text-xs text-text-primary rounded px-3 py-2 focus:outline-none focus:border-brand-accent/50"
                  />
                </div>
              </div>

              <div>
                <label className="text-[10px] text-text-muted uppercase mb-1 block">Rating</label>
                <div className="flex items-center gap-1.5">
                  {[1, 2, 3, 4, 5].map((star) => (
                    <button
                      key={star}
                      type="button"
                      onClick={() => setEditForm({ ...editForm, rating: editForm.rating === star ? 0 : star })}
                      className="p-1 rounded hover:bg-background-tertiary"
                    >
                      <Star
                        className={`w-4 h-4 ${star <= (editForm.rating || 0) ? 'text-brand-accent fill-brand-accent' : 'text-text-muted/40'}`}
                      />
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="text-[10px] text-text-muted uppercase mb-1 block">Tags</label>
                <div className="flex flex-wrap gap-1.5 mb-2">
                  {(editForm.tags || []).map((tag) => (
                    <span key={tag} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-brand-accent-dim text-brand-accent text-[11px]">
                      {tag}
                      <button
                        type="button"
                        onClick={() => setEditForm({ ...editForm, tags: editForm.tags.filter((t) => t !== tag) })}
                        className="hover:text-white"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newTag}
                    onChange={(e) => setNewTag(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), handleAddTag())}
                    placeholder="Add tag..."
                    className="flex-1 bg-background-primary border border-border text-xs text-text-primary rounded px-3 py-1.5 focus:outline-none focus:border-brand-accent/50"
                  />
                  <button
                    type="button"
                    onClick={handleAddTag}
                    className="px-3 py-1.5 bg-background-tertiary hover:bg-background-elevated text-text-primary text-xs rounded border border-border flex items-center gap-1"
                  >
                    <Plus className="w-3 h-3" />
                    Add
                  </button>
                </div>
              </div>
            </div>

            <div className="px-6 py-4 border-t border-border flex justify-end gap-2 bg-background-primary/40">
              <button
                onClick={() => setEditingTrack(null)}
                className="px-4 py-1.5 text-xs font-medium text-text-secondary hover:text-text-primary rounded-lg"
              >
                Cancel
              </button>
              <button
                onClick={handleSaveEdit}
                className="px-4 py-1.5 text-xs font-semibold bg-brand-accent hover:bg-brand-accent-hover text-brand-primary rounded-lg transition-colors"
              >
                Save Changes
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
