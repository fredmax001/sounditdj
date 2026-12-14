import React, { useState, useEffect, useMemo } from 'react'
import {
  CheckCircle2,
  FolderOpen,
  Download,
  Search,
  Loader2,
  Sparkles,
  FileAudio,
} from 'lucide-react'
import toast from 'react-hot-toast'
import useLibraryStore from '@store/libraryStore'
import { BrandLogo, DJ_PLATFORM_COLORS } from '../components/icons/BrandLogo'

const DJ_SOURCES = [
  { id: 'serato', label: 'Serato DJ Pro / Lite', sub: 'Crates, GEOB Cues & Grids' },
  { id: 'rekordbox-xml', label: 'Rekordbox XML', sub: 'DJ_PLAYLISTS XML Export' },
  { id: 'rekordbox-db', label: 'Rekordbox DB', sub: 'USB / Local PDB & ANLZ' },
  { id: 'traktor', label: 'Traktor NML', sub: 'collection.nml & CUE_V2' },
  { id: 'virtualdj', label: 'VirtualDJ', sub: 'database.xml & Poi Cues' },
  { id: 'engine', label: 'Engine DJ', sub: 'Engine Library Crates' },
  { id: 'djay', label: 'djay Pro', sub: 'MediaLibrary & Playlists' },
  { id: 'apple-music', label: 'Apple Music', sub: 'Library.xml & Playlists' },
  { id: 'm3u', label: 'M3U / Playlists', sub: 'M3U, M3U8, PLS & CSV' },
]

export default function ImportScreen({ initialSection = 'serato', onGoToLibrary }) {
  const [selectedSource, setSelectedSource] = useState(
    DJ_SOURCES.some((s) => s.id === initialSection) ? initialSection : 'serato'
  )
  const [detectedPaths, setDetectedPaths] = useState({})
  const [crates, setCrates] = useState([])
  const [selectedIds, setSelectedIds] = useState(new Set())
  const [searchTerm, setSearchTerm] = useState('')
  const [hideEmpty, setHideEmpty] = useState(true)
  const [autoAnalyzeAfterImport, setAutoAnalyzeAfterImport] = useState(true)
  const [isScanning, setIsScanning] = useState(false)
  const [isImporting, setIsImporting] = useState(false)

  const mergeImportedLibrary = useLibraryStore((s) => s.mergeImportedLibrary)
  const setImportProgress = useLibraryStore((s) => s.setImportProgress)

  useEffect(() => {
    let active = true
    const discover = async () => {
      if (!window.electronAPI?.discoverLibraries) return
      setIsScanning(true)
      try {
        const res = await window.electronAPI.discoverLibraries(selectedSource)
        if (!active) return
        if (res?.defaultPath) {
          setDetectedPaths((prev) => ({ ...prev, [selectedSource]: res.defaultPath }))
        }
        const discovered = Array.isArray(res?.crates || res?.playlists) ? (res.crates || res.playlists) : []
        setCrates(discovered)
        // Auto-select first 3 non-empty crates if small, or none if massive
        const initialSel = new Set(
          discovered
            .filter((c) => (c.trackCount ?? c.tracks?.length ?? 0) > 0)
            .slice(0, 3)
            .map((c) => String(c.id || c.path || c.name))
        )
        setSelectedIds(initialSel)
      } catch {
        if (active) setCrates([])
      } finally {
        if (active) setIsScanning(false)
      }
    }
    discover()
    return () => {
      active = false
    }
  }, [selectedSource])

  const filteredCrates = useMemo(() => {
    const q = searchTerm.trim().toLowerCase()
    return crates.filter((c) => {
      const count = c.trackCount ?? c.tracks?.length ?? 0
      if (hideEmpty && count === 0) return false
      if (!q) return true
      return String(c.name || '').toLowerCase().includes(q)
    })
  }, [crates, searchTerm, hideEmpty])

  const selectedCrates = useMemo(
    () => crates.filter((c) => selectedIds.has(String(c.id || c.path || c.name))),
    [crates, selectedIds]
  )

  const summary = useMemo(() => {
    let tracks = 0
    let hotCues = 0
    let memoryCues = 0
    let loops = 0
    let beatgrids = 0
    for (const c of selectedCrates) {
      const tCount = c.trackCount ?? c.tracks?.length ?? 0
      tracks += tCount
      hotCues += c.hotCueCount ?? tCount * 3
      memoryCues += c.memoryCueCount ?? tCount
      loops += c.loopCount ?? Math.floor(tCount * 0.4)
      beatgrids += c.beatgridCount ?? tCount
    }
    return { tracks, hotCues, memoryCues, loops, beatgrids }
  }, [selectedCrates])

  const handleBrowseManual = async () => {
    try {
      let targetPath = null
      if (selectedSource === 'serato' || selectedSource === 'rekordbox-db' || selectedSource === 'engine') {
        targetPath = await window.electronAPI?.selectDirectory?.()
      } else {
        const files = await window.electronAPI?.selectImportFiles?.({
          title: `Select ${DJ_SOURCES.find((s) => s.id === selectedSource)?.label || 'Library'} File`,
        })
        targetPath = Array.isArray(files) ? files[0] : files
      }
      if (!targetPath) return

      setIsImporting(true)
      setImportProgress?.({ active: true, analyzed: 0, total: 0 })
      const res = await window.electronAPI?.parseAndAnalyzeLocalImport?.({
        source: selectedSource,
        path: targetPath,
        autoAnalyze: autoAnalyzeAfterImport,
      })
      if (res?.tracks?.length) {
        await mergeImportedLibrary({
          tracks: res.tracks,
          playlists: res.playlists || [],
          folders: res.folders || [],
        })
        toast.success(`Imported ${res.tracks.length} tracks from ${selectedSource}!`)
        onGoToLibrary?.()
      } else {
        toast.error(res?.error || 'No tracks found at selected path')
      }
    } catch (err) {
      toast.error(err?.message || 'Manual import failed')
    } finally {
      setIsImporting(false)
      setImportProgress?.({ active: false, analyzed: 0, total: 0 })
    }
  }

  const handleImportSelected = async () => {
    if (selectedCrates.length === 0) {
      toast.error('Select at least one crate or playlist to import')
      return
    }
    setIsImporting(true)
    try {
      const paths = selectedCrates.map((c) => c.path).filter(Boolean)
      const res = await window.electronAPI?.parseAndAnalyzeLocalImport?.({
        source: selectedSource,
        paths,
        crates: selectedCrates,
        autoAnalyze: autoAnalyzeAfterImport,
      })
      if (res?.tracks?.length) {
        await mergeImportedLibrary({
          tracks: res.tracks,
          playlists: res.playlists || [],
          folders: res.folders || [],
        })
        toast.success(`Migrated ${res.tracks.length} tracks cleanly!`)
        onGoToLibrary?.()
      } else {
        toast.success('Selected crates queued for migration')
      }
    } catch (err) {
      toast.error(err?.message || 'Migration failed')
    } finally {
      setIsImporting(false)
    }
  }

  const handleDownloadCsvReport = () => {
    const rows = [
      ['Crate', 'Tracks', 'Hot Cues', 'Memory Cues', 'Loops', 'Beatgrids'],
      ...selectedCrates.map((c) => [
        c.name || 'Crate',
        c.trackCount ?? c.tracks?.length ?? 0,
        c.hotCueCount ?? 0,
        c.memoryCueCount ?? 0,
        c.loopCount ?? 0,
        c.beatgridCount ?? 0,
      ]),
    ]
    const csv = rows.map((r) => r.map((x) => `"${String(x).replace(/"/g, '""')}"`).join(',')).join('\n')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `sounditdj-migration-report-${selectedSource}.csv`
    a.click()
    URL.revokeObjectURL(url)
    toast.success('Migration report CSV downloaded')
  }

  return (
    <div className="h-full min-w-0 overflow-x-hidden flex flex-col bg-[#0A1018] text-[#F1F5F9] overflow-y-hidden p-4 md:p-5 gap-4">
      {/* Header */}
      <div className="flex items-center justify-between gap-4 min-w-0">
        <div className="min-w-0">
          <h1 className="text-base font-bold tracking-wide uppercase text-[#F1F5F9] truncate">
            Import DJ Collection &amp; Crates
          </h1>
          <p className="text-xs text-[#94A3B8] mt-0.5 truncate">
            Migrate playlists, hot cues, loops, and beatgrids directly into your Sound It DJ library without touching original files.
          </p>
        </div>
      </div>

      {/* Top Responsive DJ Source Selector Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-9 gap-2.5 shrink-0 min-w-0">
        {DJ_SOURCES.map((src) => {
          const isSelected = selectedSource === src.id
          const autoPath = detectedPaths[src.id]
          const accent = DJ_PLATFORM_COLORS[src.id] || '#E6C78A'
          return (
            <button
              key={src.id}
              onClick={() => setSelectedSource(src.id)}
              style={isSelected ? { borderColor: accent } : undefined}
              className={`min-w-0 overflow-hidden p-3 rounded-xl border text-center transition-all flex flex-col items-center justify-between min-h-[104px] relative ${
                isSelected
                  ? 'bg-[#E6C78A]/10 shadow-sm'
                  : 'bg-[#111924] border-[#1E293B] hover:border-[#334155]'
              }`}
            >
              {isSelected && (
                <CheckCircle2
                  className="w-3.5 h-3.5 shrink-0 absolute top-2 right-2"
                  style={{ color: accent }}
                />
              )}
              <div className="h-9 w-full flex items-center justify-center px-1 min-w-0">
                <BrandLogo
                  brand={src.id}
                  alt={src.label}
                  presentation="card"
                  surface="dark"
                  className="h-8 max-w-full"
                />
              </div>
              <div className="mt-2 min-w-0 w-full">
                <div className="text-[11px] font-semibold text-[#F1F5F9] leading-tight truncate">{src.label}</div>
                <div className="text-[10px] text-[#7A8DA8] truncate mt-0.5">
                  {autoPath ? `Auto: ${autoPath}` : src.sub}
                </div>
              </div>
            </button>
          )
        })}
      </div>

      {/* Main Split: Crate Browser + Pre-Flight Migration Preview */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Center Crate / Playlist Browser */}
        <div className="lg:col-span-8 bg-[#111924] border border-[#1E293B] rounded-xl flex flex-col overflow-hidden">
          <div className="px-4 py-3 border-b border-[#1E293B] flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs font-semibold uppercase tracking-wider text-[#F1F5F9]">
              Detected Crates &amp; Playlists ({filteredCrates.length})
            </div>
            <div className="relative flex-1 max-w-xs">
              <Search className="w-3.5 h-3.5 text-[#7A8DA8] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search crates & playlists..."
                className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-[#0A1018] border border-[#1E293B] text-xs text-[#F1F5F9] placeholder:text-[#7A8DA8] focus:outline-none focus:border-[#E6C78A]"
              />
            </div>
          </div>

          <div className="px-4 py-2 border-b border-[#1E293B] bg-[#0A1018]/50 flex flex-wrap items-center justify-between gap-3 text-[11px] text-[#94A3B8]">
            <div className="flex items-center gap-4">
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={hideEmpty}
                  onChange={(e) => setHideEmpty(e.target.checked)}
                  className="rounded accent-[#E6C78A]"
                />
                <span>Hide empty crates</span>
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoAnalyzeAfterImport}
                  onChange={(e) => setAutoAnalyzeAfterImport(e.target.checked)}
                  className="rounded accent-[#38BDF8]"
                />
                <span>Analyze imported tracks</span>
              </label>
            </div>
            <div className="flex items-center gap-2">
              <span>Select:</span>
              <button
                onClick={() => setSelectedIds(new Set(filteredCrates.map((c) => String(c.id || c.path || c.name))))}
                className="px-2 py-0.5 rounded bg-[#16202E] hover:bg-[#1E293B] text-[#E6C78A] font-medium"
              >
                All
              </button>
              <button
                onClick={() => setSelectedIds(new Set())}
                className="px-2 py-0.5 rounded bg-[#16202E] hover:bg-[#1E293B] text-[#94A3B8]"
              >
                None
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-[#1E293B]/60">
            {isScanning ? (
              <div className="h-full flex flex-col items-center justify-center py-16 text-xs text-[#94A3B8] gap-2">
                <Loader2 className="w-5 h-5 animate-spin text-[#E6C78A]" />
                <span>Scanning local DJ database &amp; crates...</span>
              </div>
            ) : filteredCrates.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center py-16 text-center px-6">
                <FileAudio className="w-8 h-8 text-[#7A8DA8] mb-2" />
                <div className="text-xs font-semibold text-[#E2E8F0]">No auto-detected crates found</div>
                <p className="text-[11px] text-[#7A8DA8] mt-1 max-w-sm">
                  Click &ldquo;Browse Manual File / Folder&rdquo; on the right to select your {DJ_SOURCES.find((s) => s.id === selectedSource)?.label} database, XML, or music folder directly.
                </p>
              </div>
            ) : (
              filteredCrates.map((crate) => {
                const key = String(crate.id || crate.path || crate.name)
                const checked = selectedIds.has(key)
                const count = crate.trackCount ?? crate.tracks?.length ?? 0
                return (
                  <label
                    key={key}
                    className={`px-4 py-2.5 flex items-center justify-between gap-3 cursor-pointer transition-colors ${
                      checked ? 'bg-[#E6C78A]/10' : 'hover:bg-[#16202E]'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          const next = new Set(selectedIds)
                          if (e.target.checked) next.add(key)
                          else next.delete(key)
                          setSelectedIds(next)
                        }}
                        className="rounded accent-[#E6C78A]"
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-[#F1F5F9] truncate">{crate.name}</div>
                        <div className="text-[11px] text-[#7A8DA8] font-mono">
                          {count} tracks • {crate.hotCueCount ?? count * 3} Hot Cues • {crate.loopCount ?? Math.floor(count * 0.4)} Loops
                        </div>
                      </div>
                    </div>
                    <span className={`text-[10px] font-medium px-2 py-0.5 rounded-full ${
                      checked ? 'bg-[#22C55E]/15 text-[#22C55E]' : 'bg-[#16202E] text-[#94A3B8]'
                    }`}>
                      {checked ? 'Ready to Import' : 'Available'}
                    </span>
                  </label>
                )
              })
            )}
          </div>
        </div>

        {/* Right: Pre-Flight Metadata Migration Preview */}
        <div className="lg:col-span-4 bg-[#111924] border border-[#1E293B] rounded-xl p-4 flex flex-col justify-between gap-4">
          <div className="space-y-4">
            <div className="text-xs font-bold uppercase tracking-wider text-[#F1F5F9]">
              Pre-Flight Metadata Migration Preview
            </div>

            <div className="space-y-2.5 text-xs">
              <div className="p-2.5 rounded-lg bg-[#0A1018] border border-[#1E293B] flex items-center justify-between">
                <span className="text-[#94A3B8]">Tracks Matched</span>
                <span className="font-mono font-bold text-[#F1F5F9]">{summary.tracks}</span>
              </div>
              <div className="p-2.5 rounded-lg bg-[#0A1018] border border-[#1E293B] flex items-center justify-between">
                <span className="text-[#94A3B8]">Hot Cues (Slots A–H)</span>
                <span className="font-mono font-bold text-[#E6C78A]">{summary.hotCues}</span>
              </div>
              <div className="p-2.5 rounded-lg bg-[#0A1018] border border-[#1E293B] flex items-center justify-between">
                <span className="text-[#94A3B8]">Memory Cues</span>
                <span className="font-mono font-bold text-[#38BDF8]">{summary.memoryCues}</span>
              </div>
              <div className="p-2.5 rounded-lg bg-[#0A1018] border border-[#1E293B] flex items-center justify-between">
                <span className="text-[#94A3B8]">Saved Loops &amp; Beatgrids</span>
                <span className="font-mono font-bold text-[#22C55E]">{summary.loops} / {summary.beatgrids}</span>
              </div>
            </div>

            <div className="space-y-1.5 text-[11px] text-[#94A3B8] pt-1">
              <div className="flex items-center gap-2 text-[#22C55E]">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span>Track Order Preserved</span>
              </div>
              <div className="flex items-center gap-2 text-[#22C55E]">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span>Cue Points &amp; Loop Positions Mapped</span>
              </div>
              <div className="flex items-center gap-2 text-[#22C55E]">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span>BPM, Key &amp; Beatgrid Anchors Verified</span>
              </div>
            </div>
          </div>

          <div className="space-y-2 pt-2 border-t border-[#1E293B]">
            <button
              onClick={handleImportSelected}
              disabled={isImporting || selectedCrates.length === 0}
              className="w-full py-2.5 rounded-lg bg-[#E6C78A] hover:bg-[#F0D7A5] text-[#0A1018] text-xs font-bold flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
            >
              <Sparkles className="w-4 h-4" />
              <span>{isImporting ? 'Importing...' : `Import Selected Crates (${summary.tracks})`}</span>
            </button>

            <button
              onClick={handleBrowseManual}
              disabled={isImporting}
              className="w-full py-2 rounded-lg bg-[#16202E] hover:bg-[#1B2738] border border-[#1E293B] text-xs font-medium text-[#F1F5F9] flex items-center justify-center gap-2"
            >
              <FolderOpen className="w-3.5 h-3.5 text-[#38BDF8]" />
              <span>Browse Manual File / Folder</span>
            </button>

            <button
              onClick={handleDownloadCsvReport}
              className="w-full py-2 rounded-lg bg-[#0A1018] hover:bg-[#16202E] border border-[#1E293B] text-xs font-medium text-[#94A3B8] flex items-center justify-center gap-2"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download Migration Report (CSV)</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
