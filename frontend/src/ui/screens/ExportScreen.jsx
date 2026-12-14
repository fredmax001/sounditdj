import React, { useState, useMemo, useEffect } from 'react'
import {
  HardDrive,
  RefreshCw,
  FolderOpen,
  CheckCircle2,
  AlertTriangle,
  Search,
  Disc,
  Loader2,
} from 'lucide-react'
import toast from 'react-hot-toast'
import useLibraryStore from '@store/libraryStore'
import { BrandLogo } from '../components/icons/BrandLogo'

const EXPORT_PROFILES = [
  { id: 'rekordbox-usb', sub: 'Device Library USB', label: 'Rekordbox USB' },
  { id: 'engine-dj-usb', sub: 'Engine Library USB', label: 'Engine DJ USB' },
  { id: 'virtualdj-usb', sub: 'database.xml USB', label: 'VirtualDJ USB' },
  { id: 'rekordbox-xml', sub: 'DJ_PLAYLISTS XML', label: 'Rekordbox XML' },
  { id: 'serato', sub: 'Binary .crate Export', label: 'Serato Crate' },
  { id: 'traktor', sub: 'collection.nml XML', label: 'Traktor NML' },
]

export default function ExportScreen({ initialTarget = 'rekordbox-usb' }) {
  const tracks = useLibraryStore((s) => s.tracks)
  const playlists = useLibraryStore((s) => s.playlists)
  const folders = useLibraryStore((s) => s.folders)
  const connectedDevices = useLibraryStore((s) => s.connectedDevices)
  const fetchConnectedDevices = useLibraryStore((s) => s.fetchConnectedDevices)

  const [selectedProfile, setSelectedProfile] = useState(initialTarget)
  const [selectedDevice, setSelectedDevice] = useState(null)
  const [customMountPath, setCustomMountPath] = useState('')
  const [folderLayout, setFolderLayout] = useState('artist-album')
  const [duplicatePolicy, setDuplicatePolicy] = useState('skip')
  const [backupExistingDb, setBackupExistingDb] = useState(true)
  const [contentMode, setContentMode] = useState('playlists') // 'playlists' | 'all'
  const [playlistSearch, setPlaylistSearch] = useState('')
  // CRITICAL: Always start with 0 playlists checked by default!
  const [checkedPlaylistIds, setCheckedPlaylistIds] = useState(() => new Set())
  const [isExporting, setIsExporting] = useState(false)
  const [lastVerification, setLastVerification] = useState(null)
  const [compatCheck, setCompatCheck] = useState(null)

  useEffect(() => {
    setLastVerification(null)
  }, [selectedProfile, selectedDevice?.mountPoint, checkedPlaylistIds, contentMode])

  useEffect(() => {
    if (!selectedDevice && connectedDevices.length > 0) {
      setSelectedDevice(connectedDevices.find((d) => d.writable !== false) || connectedDevices[0])
    }
  }, [connectedDevices, selectedDevice])

  const filteredPlaylists = useMemo(() => {
    const q = playlistSearch.trim().toLowerCase()
    if (!q) return playlists
    return playlists.filter((p) => String(p.name || '').toLowerCase().includes(q))
  }, [playlists, playlistSearch])

  const selectedTrackList = useMemo(() => {
    if (contentMode === 'all') return tracks
    if (checkedPlaylistIds.size === 0) return []
    const trackById = new Map(tracks.map((t) => [String(t.id), t]))
    const picked = new Map()
    for (const pl of playlists) {
      if (!checkedPlaylistIds.has(String(pl.id))) continue
      for (const rawId of pl.trackIds || []) {
        const id = String(typeof rawId === 'object' ? rawId.id : rawId)
        const tr = trackById.get(id)
        if (tr && !picked.has(id)) picked.set(id, tr)
      }
    }
    return Array.from(picked.values())
  }, [contentMode, checkedPlaylistIds, playlists, tracks])

  const totalBytes = useMemo(
    () => selectedTrackList.reduce((acc, t) => acc + (Number(t.fileSize) || Number(t.file_size) || 12 * 1024 * 1024), 0),
    [selectedTrackList]
  )
  const selectedGb = (totalBytes / 1024 ** 3).toFixed(2)
  const freeBytes = Number(selectedDevice?.freeBytes) || 0
  const totalDevBytes = Number(selectedDevice?.totalBytes) || 1
  const freeGb = (freeBytes / 1024 ** 3).toFixed(1)
  const totalGb = (totalDevBytes / 1024 ** 3).toFixed(1)
  const usagePct = Math.min(100, Math.round((totalBytes / Math.max(1, freeBytes || totalDevBytes)) * 100))

  const flacCount = useMemo(
    () => selectedTrackList.filter((t) => /\.flac$/i.test(t.path || t.filename || '')).length,
    [selectedTrackList]
  )
  const missingCount = useMemo(
    () => selectedTrackList.filter((t) => Boolean(t.missing)).length,
    [selectedTrackList]
  )

  useEffect(() => {
    let active = true
    if (!selectedTrackList.length || !window.electronAPI?.checkExportCompatibility) {
      setCompatCheck(null)
      return undefined
    }
    window.electronAPI
      .checkExportCompatibility({
        target: selectedProfile,
        tracks: selectedTrackList,
        playlists: playlists.filter((p) => checkedPlaylistIds.has(String(p.id))),
        filesystem: selectedDevice?.filesystem || '',
      })
      .then((res) => {
        if (active && res) setCompatCheck(res)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [selectedProfile, selectedTrackList, checkedPlaylistIds, playlists, selectedDevice?.filesystem])

  const handleBrowseFolder = async () => {
    const dir = await window.electronAPI?.selectDirectory?.()
    if (dir) {
      setCustomMountPath(dir)
      setSelectedDevice({ id: 'custom-dir', name: dir.split(/[/\\]/).pop() || 'Folder', mountPoint: dir, writable: true, freeBytes: 100 * 1024 ** 3, totalBytes: 100 * 1024 ** 3 })
    }
  }

  const handleExport = async () => {
    const destination = customMountPath || selectedDevice?.mountPoint
    if (!destination && selectedProfile.includes('usb')) {
      toast.error('Select a destination USB drive or folder')
      return
    }
    if (selectedTrackList.length === 0) {
      toast.error('Select at least one playlist (or All Tracks) to export')
      return
    }
    setIsExporting(true)
    try {
      const selectedPlaylists = playlists.filter((p) => checkedPlaylistIds.has(String(p.id)))
      if (window.electronAPI?.exportLocalUsb && (selectedProfile.includes('usb') || destination)) {
        const res = await window.electronAPI.exportLocalUsb({
          target: selectedProfile,
          mountPoint: destination,
          tracks: selectedTrackList,
          playlists: selectedPlaylists,
          folders,
          options: {
            folderStructure: folderLayout,
            duplicatePolicy,
            backup: backupExistingDb,
          },
        })
        if (res?.verification) setLastVerification(res.verification)
        if (res?.success) {
          toast.success(
            res?.verification?.verified
              ? `Exported & verified ${selectedTrackList.length} tracks on ${selectedDevice?.name || destination}!`
              : `Exported ${selectedTrackList.length} tracks to ${selectedDevice?.name || destination}!`
          )
        } else {
          toast.error(res?.error || 'USB export failed')
        }
      } else if (window.electronAPI?.exportLocalSoftware) {
        const res = await window.electronAPI.exportLocalSoftware({
          format: selectedProfile,
          tracks: selectedTrackList,
          playlists: selectedPlaylists,
          folders,
        })
        if (res?.success) toast.success(`Exported ${selectedProfile} file!`)
        else toast.error(res?.error || 'Export failed')
      }
    } catch (err) {
      toast.error(err?.message || 'Export failed')
    } finally {
      setIsExporting(false)
    }
  }

  const activeProfileObj = EXPORT_PROFILES.find((p) => p.id === selectedProfile) || EXPORT_PROFILES[0]

  return (
    <div className="h-full min-w-0 overflow-x-hidden flex flex-col bg-[#0A1018] text-[#F1F5F9] overflow-y-hidden p-4 md:p-5 gap-4">
      {/* Header */}
      <div className="min-w-0">
        <h1 className="text-base font-bold uppercase tracking-wide text-[#F1F5F9] truncate">
          USB &amp; Software Export Engine
        </h1>
        <p className="text-xs text-[#94A3B8] mt-0.5 truncate">
          Prepare and transfer music collections, playlists, cue points, and performance metadata to hardware USBs and DJ software.
        </p>
      </div>

      {/* Top Target Profile Software Cards with Authentic Brand Logos */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 shrink-0 min-w-0">
        {EXPORT_PROFILES.map((p) => {
          const active = selectedProfile === p.id
          return (
            <button
              key={p.id}
              onClick={() => setSelectedProfile(p.id)}
              className={`min-w-0 overflow-hidden p-2.5 rounded-xl border text-center flex flex-col items-center justify-between min-h-[82px] transition-all relative ${
                active
                  ? 'bg-[#E6C78A]/15 border-[#E6C78A] text-[#E6C78A]'
                  : 'bg-[#111924] border-[#1E293B] text-[#94A3B8] hover:text-[#F1F5F9] hover:border-[#334155]'
              }`}
            >
              {active && <CheckCircle2 className="w-3.5 h-3.5 shrink-0 absolute top-2 right-2 text-[#E6C78A]" />}
              <div className="h-7 w-full flex items-center justify-center px-1 min-w-0">
                <BrandLogo
                  brand={p.id}
                  alt={p.label}
                  presentation="card"
                  surface="dark"
                  className="h-7 max-w-full"
                />
              </div>
              <div className="mt-1.5 min-w-0 w-full">
                <div className="text-[11px] font-semibold text-[#F1F5F9] leading-tight truncate">{p.label}</div>
                <div className="text-[10px] text-[#7A8DA8] truncate mt-0.5">{p.sub}</div>
              </div>
            </button>
          )
        })}
      </div>

      {/* Main Grid */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left 8 Columns: Step 1 Drive + Step 2 Content */}
        <div className="lg:col-span-8 flex flex-col gap-4 min-h-0">
          {/* Step 1: Select Destination USB Drive */}
          <div className="bg-[#111924] border border-[#1E293B] rounded-xl p-4 space-y-3 shrink-0">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-[#F1F5F9]">
                1. Select Destination USB Drive
              </span>
              <div className="flex items-center gap-2">
                <button
                  onClick={handleBrowseFolder}
                  className="px-2.5 py-1 rounded-md bg-[#16202E] hover:bg-[#1B2738] border border-[#1E293B] text-[11px] text-[#E2E8F0] flex items-center gap-1.5"
                >
                  <FolderOpen className="w-3 h-3 text-[#38BDF8]" />
                  <span>Browse Drive / Folder</span>
                </button>
                <button
                  onClick={fetchConnectedDevices}
                  className="px-2.5 py-1 rounded-md bg-[#16202E] hover:bg-[#1B2738] border border-[#1E293B] text-[11px] text-[#E2E8F0] flex items-center gap-1.5"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Refresh Drives</span>
                </button>
              </div>
            </div>

            {selectedDevice ? (
              <div className="p-3 rounded-lg bg-[#0A1018] border border-[#1E293B] space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2">
                    <HardDrive className="w-4 h-4 text-[#38BDF8]" />
                    <span className="font-semibold text-[#F1F5F9]">{selectedDevice.name}</span>
                    <span className="text-[11px] text-[#7A8DA8] font-mono">{selectedDevice.mountPoint}</span>
                  </div>
                  <span className="text-[11px] font-mono text-[#38BDF8]">{freeGb} GB Free of {totalGb} GB</span>
                </div>
                <div className="h-2 rounded-full bg-[#16202E] overflow-hidden">
                  <div className="h-full bg-[#38BDF8] transition-all" style={{ width: `${usagePct}%` }} />
                </div>
                <div className="text-[11px] font-mono text-[#94A3B8]">
                  {selectedGb} GB Selected • {selectedDevice.filesystem || 'FAT32 / exFAT'}
                </div>
              </div>
            ) : (
              <div className="p-3 rounded-lg bg-[#0A1018] border border-dashed border-[#1E293B] text-xs text-[#7A8DA8] text-center">
                No USB drive selected. Connect a USB stick or click &ldquo;Browse Drive / Folder&rdquo;.
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs pt-1">
              <div>
                <label className="block text-[10px] uppercase text-[#7A8DA8] mb-1">Folder Layout</label>
                <select
                  value={folderLayout}
                  onChange={(e) => setFolderLayout(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-[#0A1018] border border-[#1E293B] text-xs text-[#F1F5F9]"
                >
                  <option value="artist-album">Artist / Album</option>
                  <option value="artist-title">Artist / Title</option>
                  <option value="flat">Flat Folder</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] uppercase text-[#7A8DA8] mb-1">Duplicate Audio</label>
                <select
                  value={duplicatePolicy}
                  onChange={(e) => setDuplicatePolicy(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-[#0A1018] border border-[#1E293B] text-xs text-[#F1F5F9]"
                >
                  <option value="skip">Skip Existing (Fast Sync)</option>
                  <option value="overwrite">Overwrite Existing</option>
                </select>
              </div>
              <label className="flex items-center gap-2 pt-4 cursor-pointer text-xs text-[#CBD5E1]">
                <input
                  type="checkbox"
                  checked={backupExistingDb}
                  onChange={(e) => setBackupExistingDb(e.target.checked)}
                  className="rounded accent-[#E6C78A]"
                />
                <span>Backup existing USB DB</span>
              </label>
            </div>
          </div>

          {/* Step 2: Select Content to Export (0 playlists checked by default!) */}
          <div className="flex-1 min-h-0 bg-[#111924] border border-[#1E293B] rounded-xl flex flex-col overflow-hidden">
            <div className="px-4 py-3 border-b border-[#1E293B] flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-3">
                <span className="text-xs font-bold uppercase tracking-wider text-[#F1F5F9]">
                  2. Select Content to Export
                </span>
                <div className="flex items-center bg-[#0A1018] border border-[#1E293B] rounded-lg p-0.5 text-[11px]">
                  <button
                    onClick={() => setContentMode('all')}
                    className={`px-2.5 py-0.5 rounded-md ${contentMode === 'all' ? 'bg-[#E6C78A] text-[#0A1018] font-semibold' : 'text-[#94A3B8]'}`}
                  >
                    All Tracks ({tracks.length})
                  </button>
                  <button
                    onClick={() => setContentMode('playlists')}
                    className={`px-2.5 py-0.5 rounded-md ${contentMode === 'playlists' ? 'bg-[#E6C78A] text-[#0A1018] font-semibold' : 'text-[#94A3B8]'}`}
                  >
                    Playlists ({playlists.length})
                  </button>
                </div>
              </div>

              {contentMode === 'playlists' && (
                <div className="flex items-center gap-2">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-[#7A8DA8] absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={playlistSearch}
                      onChange={(e) => setPlaylistSearch(e.target.value)}
                      placeholder="Filter playlists..."
                      className="pl-8 pr-2.5 py-1 rounded-lg bg-[#0A1018] border border-[#1E293B] text-xs text-[#F1F5F9] placeholder:text-[#7A8DA8]"
                    />
                  </div>
                  <button
                    onClick={() => setCheckedPlaylistIds(new Set(filteredPlaylists.map((p) => String(p.id))))}
                    className="px-2 py-1 rounded bg-[#16202E] text-[11px] text-[#E6C78A]"
                  >
                    All
                  </button>
                  <button
                    onClick={() => setCheckedPlaylistIds(new Set())}
                    className="px-2 py-1 rounded bg-[#16202E] text-[11px] text-[#94A3B8]"
                  >
                    None
                  </button>
                </div>
              )}
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-[#1E293B]/60">
              {contentMode === 'all' ? (
                <div className="p-6 text-center text-xs text-[#94A3B8]">
                  All <span className="text-[#E6C78A] font-bold">{tracks.length}</span> library tracks selected for export.
                </div>
              ) : filteredPlaylists.length === 0 ? (
                <div className="p-6 text-center text-xs text-[#7A8DA8]">No playlists match filter.</div>
              ) : (
                filteredPlaylists.slice(0, 120).map((pl) => {
                  const id = String(pl.id)
                  const checked = checkedPlaylistIds.has(id)
                  const count = pl.trackCount ?? pl.trackIds?.length ?? 0
                  return (
                    <label
                      key={id}
                      className={`px-4 py-2 flex items-center justify-between cursor-pointer text-xs ${
                        checked ? 'bg-[#E6C78A]/10' : 'hover:bg-[#16202E]'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            const next = new Set(checkedPlaylistIds)
                            if (e.target.checked) next.add(id)
                            else next.delete(id)
                            setCheckedPlaylistIds(next)
                          }}
                          className="rounded accent-[#E6C78A]"
                        />
                        <span className="text-[#F1F5F9] truncate">{pl.name}</span>
                      </div>
                      <span className="text-[11px] font-mono text-[#7A8DA8]">{count} tracks</span>
                    </label>
                  )
                })
              )}
            </div>

            <div className="px-4 py-2 border-t border-[#1E293B] bg-[#0A1018]/60 text-[11px] text-[#94A3B8] flex items-center justify-between">
              <span>
                Ready to export <strong className="text-[#F1F5F9]">{selectedTrackList.length}</strong> track(s) across{' '}
                <strong className="text-[#F1F5F9]">{contentMode === 'all' ? 'All Tracks' : `${checkedPlaylistIds.size} playlist(s)`}</strong>
              </span>
              <span className="font-mono text-[#38BDF8]">Total: {selectedGb} GB</span>
            </div>
          </div>
        </div>

        {/* Right 4 Columns: Hardware Compatibility Report */}
        <div className="lg:col-span-4 bg-[#111924] border border-[#1E293B] rounded-xl p-4 flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="text-xs font-bold uppercase tracking-wider text-[#F1F5F9]">
              Hardware Compatibility Report
            </div>

            <div className="space-y-2 text-xs">
              <div className={`p-2.5 rounded-lg bg-[#0A1018] border flex items-start gap-2.5 ${missingCount > 0 ? 'border-[#E05B62]/40' : 'border-[#1E293B]'}`}>
                {missingCount > 0 ? (
                  <AlertTriangle className="w-4 h-4 text-[#E05B62] shrink-0 mt-0.5" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-[#22C55E] shrink-0 mt-0.5" />
                )}
                <div className="min-w-0">
                  <div className="font-semibold text-[#F1F5F9]">Source Audio Files</div>
                  <div className="text-[11px] text-[#94A3B8]">
                    {selectedTrackList.length === 0
                      ? 'Select playlists or tracks to run pre-flight validation'
                      : missingCount > 0
                      ? `${missingCount} track(s) marked Missing — run Smart File Relinker first`
                      : `${selectedTrackList.length} track(s) queued (${selectedGb} GB)`}
                  </div>
                </div>
              </div>

              <div className={`p-2.5 rounded-lg bg-[#0A1018] border flex items-start gap-2.5 ${flacCount > 0 && selectedProfile.includes('rekordbox') ? 'border-[#F59E0B]/40' : 'border-[#1E293B]'}`}>
                {flacCount > 0 && selectedProfile.includes('rekordbox') ? (
                  <AlertTriangle className="w-4 h-4 text-[#F59E0B] shrink-0 mt-0.5" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-[#22C55E] shrink-0 mt-0.5" />
                )}
                <div className="min-w-0">
                  <div className="font-semibold text-[#F1F5F9]">Target Output Format</div>
                  <div className="text-[11px] text-[#94A3B8]">
                    {selectedProfile === 'rekordbox-usb'
                      ? flacCount > 0
                        ? `Device Library (export.pdb + USBANLZ) • ${flacCount} FLAC track(s) require CDJ-3000/NXS2 or AIFF conversion for older CDJs`
                        : 'Device Library (export.pdb + USBANLZ waveforms/cues) • Legacy CDJ-2000NXS2 & XDJ ready'
                      : selectedProfile === 'engine-dj-usb'
                      ? 'Engine Library interchange XML + M3U8 (requires Engine DJ desktop sync for proprietary m.db)'
                      : `${activeProfileObj.label} metadata & playlist format`}
                  </div>
                </div>
              </div>

              {Array.isArray(compatCheck?.warnings) && compatCheck.warnings.length > 0 && (
                <div className="p-2.5 rounded-lg bg-[#0A1018] border border-[#F59E0B]/40 space-y-1">
                  <div className="font-semibold text-[#F59E0B] text-[11px]">Pre-Flight Warnings ({compatCheck.warnings.length})</div>
                  {compatCheck.warnings.slice(0, 3).map((w, i) => (
                    <div key={i} className="text-[11px] text-[#CBD5E1] leading-snug">
                      {typeof w === 'string' ? w : w.message || w.reason}
                    </div>
                  ))}
                </div>
              )}

              {lastVerification && (
                <div className={`p-2.5 rounded-lg bg-[#0A1018] border space-y-1 ${lastVerification.verified ? 'border-[#22C55E]/40' : 'border-[#E05B62]/40'}`}>
                  <div className={`font-semibold text-[11px] flex items-center gap-1.5 ${lastVerification.verified ? 'text-[#22C55E]' : 'text-[#E05B62]'}`}>
                    {lastVerification.verified ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : <AlertTriangle className="w-3.5 h-3.5 shrink-0" />}
                    <span>{lastVerification.verified ? 'Post-Export USB Verification Passed' : 'Post-Export Verification Failed'}</span>
                  </div>
                  {(lastVerification.checks || []).map((c, idx) => (
                    <div key={idx} className="text-[11px] text-[#94A3B8]">
                      {c.ok ? 'Pass:' : 'Fail:'} {c.detail}
                    </div>
                  ))}
                  {(lastVerification.warnings || []).map((w, idx) => (
                    <div key={idx} className="text-[11px] text-[#F59E0B]">{w}</div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <button
            onClick={handleExport}
            disabled={isExporting || selectedTrackList.length === 0}
            className="w-full py-2.5 rounded-lg bg-[#E6C78A] hover:bg-[#F0D7A5] text-[#0A1018] text-xs font-bold flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
          >
            {isExporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Disc className="w-4 h-4" />}
            <span>{isExporting ? 'Exporting...' : `Export to ${activeProfileObj.label}`}</span>
          </button>
        </div>
      </div>
    </div>
  )
}
