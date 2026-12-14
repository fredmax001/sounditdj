import React, { useState, useEffect, useMemo } from 'react'
import {
  X,
  HardDrive,
  CheckCircle2,
  AlertTriangle,
  FolderTree,
  Sliders,
  ArrowRight,
  Disc,
  Info,
  Layers,
  Sparkles,
} from 'lucide-react'
import {
  RekordboxIcon,
  SeratoIcon,
  EngineDjIcon,
  TraktorIcon,
  VirtualDjIcon,
  UsbStorageIcon,
} from '@components/icons/DjLogos'
import axios from '../config/axios'
import useAuthStore from '@store/authStore'
import useLibraryStore from '@store/libraryStore'
import SubscriptionGate from '@components/SubscriptionGate'
import toast from 'react-hot-toast'

const PROFILES = [
  {
    id: 'generic-usb',
    name: 'Standard Audio + M3U8',
    icon: UsbStorageIcon,
    desc: 'Universal folder hierarchy + relative .m3u8 playlists for any media player or DJ setup.',
    compatibility: {
      audio: 'MP3, WAV, AIFF, FLAC, M4A, AAC, OGG, OPUS',
      playlist: 'Relative .m3u8 playlists',
      cues: 'Not stored in M3U8 (audio tags untouched)',
      grids: 'Not stored in M3U8',
      hardware: 'Universal USB media players & DJ decks',
    },
  },
  {
    id: 'virtualdj',
    name: 'VirtualDJ (database.xml)',
    icon: VirtualDjIcon,
    desc: 'Valid VirtualDJ database.xml entries with Hot Cues, Memory Cues, Loops, Beatgrid, BPM & Key.',
    compatibility: {
      audio: 'MP3, WAV, AIFF, FLAC, M4A, AAC, OGG, OPUS, WMA',
      playlist: 'VirtualDJ database.xml + playlists',
      cues: 'Hot Cues (8) & Memory Cues (8)',
      grids: 'Loops, Beatgrid, BPM & Key',
      hardware: 'VirtualDJ laptop & supported controllers',
    },
  },
  {
    id: 'traktor',
    name: 'Native Instruments Traktor',
    icon: TraktorIcon,
    desc: 'Valid Traktor collection.nml XML with Hot Cues, Loops, Beatgrid, BPM & Key.',
    compatibility: {
      audio: 'MP3, WAV, AIFF, FLAC, M4A, AAC, OGG',
      playlist: 'Traktor collection.nml COLLECTION + PLAYLISTS',
      cues: 'Hot Cues (8) & Grid Cues (No Memory Cues)',
      grids: 'Loops, AutoGrid, BPM & Key',
      hardware: 'Traktor Pro 3/4 & Kontrol hardware',
    },
  },
]

export default function ExportToUsbModal({
  isOpen,
  onClose,
  tracks = [],
  playlist = null,
  devices = [],
  initialDevice = null,
  onStartExport,
}) {
  const entitlement = useAuthStore((s) => s.entitlement)
  const [selectedDevice, setSelectedDevice] = useState(null)
  const [selectedProfile, setSelectedProfile] = useState('generic-usb')
  const [compatReport, setCompatReport] = useState(null)
  const [folderStructure, setFolderStructure] = useState('artist-album')
  const [copyAudio, setCopyAudio] = useState(true)
  const [exportCues, setExportCues] = useState(true)
  const [exportBeatgrid, setExportBeatgrid] = useState(true)
  const [overwriteDuplicates, setOverwriteDuplicates] = useState(false)
  const [isExporting, setIsExporting] = useState(false)

  // Default to dropped device or first writable device
  useEffect(() => {
    if (isOpen && initialDevice) {
      setSelectedDevice(initialDevice)
      return
    }
    if (devices.length > 0 && !selectedDevice) {
      const preferred = devices.find((d) => d.writable !== false) || devices[0]
      setSelectedDevice(preferred)
    }
  }, [isOpen, initialDevice, devices, selectedDevice])

  // Evaluate 3-layer compatibility when modal opens or profile changes
  useEffect(() => {
    if (!isOpen) return
    let active = true
    const runCheck = async () => {
      if (window.electronAPI?.checkExportCompatibility) {
        const res = await window.electronAPI.checkExportCompatibility({
          tracks,
          playlists: playlist ? [playlist] : [],
          profileId: selectedProfile,
        }).catch(() => null)
        if (active && res && !res.error) {
          setCompatReport(res)
          return
        }
      }
      if (active) setCompatReport(null)
    }
    runCheck()
    return () => { active = false }
  }, [isOpen, tracks, playlist, selectedProfile])

  // Calculate required disk space
  const totalRequiredBytes = useMemo(() => {
    return tracks.reduce((sum, t) => sum + (Number(t.fileSize) || Number(t.file_size) || 12 * 1024 * 1024), 0)
  }, [tracks])

  const formatSize = (bytes) => {
    const val = Number(bytes) || 0
    if (val <= 0) return '0 MB'
    const mb = val / (1024 * 1024)
    if (mb < 1000) return `${mb.toFixed(1)} MB`
    return `${(mb / 1024).toFixed(2)} GB`
  }

  const freeBytes = selectedDevice?.freeBytes || 0
  const hasEnoughSpace = freeBytes > totalRequiredBytes
  const currentProfileObj = PROFILES.find((p) => p.id === selectedProfile) || PROFILES[0]

  if (!isOpen) return null

  const handleExecuteExport = async () => {
    if (!entitlement?.allowed) {
      toast.error('Active Pro subscription or 14-day trial required to export')
      return
    }
    if (!selectedDevice) {
      toast.error('Please select a destination USB device')
      return
    }
    if (!hasEnoughSpace && freeBytes > 0) {
      toast.error('Destination device does not have enough free space')
      return
    }

    setIsExporting(true)
    try {
      // Desktop Electron local USB export (writes directly to the mounted USB drive!)
      if (window.electronAPI?.exportLocalUsb) {
        const localJob = {
          id: `local-usb-${Date.now()}`,
          isLocal: true,
          status: 'running',
          progress: 5,
          profile: selectedProfile,
          destination: selectedDevice.mountPoint,
          label: `Exporting to ${selectedDevice.name}...`,
          totalFiles: tracks.length,
          completedFiles: 0,
        }
        onStartExport?.(localJob)
        onClose()
        const storeState = useLibraryStore.getState()
        const exportTrackIdSet = new Set(tracks.map((t) => String(t.id)))
        let exportPlaylists = []
        let exportFolders = []
        if (playlist) {
          exportPlaylists = [{
            ...playlist,
            trackIds: tracks.map((t) => String(t.id)),
          }]
          exportFolders = storeState.folders || []
        } else {
          const matchingPlaylists = (storeState.playlists || [])
            .map((pl) => {
              const ids = (pl.trackIds || pl.tracks || [])
                .map((x) => (typeof x === 'object' ? String(x.id) : String(x)))
                .filter((id) => exportTrackIdSet.has(id))
              return ids.length > 0 ? { ...pl, trackIds: ids } : null
            })
            .filter(Boolean)
          if (matchingPlaylists.length > 0) {
            exportPlaylists = matchingPlaylists
            exportFolders = storeState.folders || []
          } else if (tracks.length > 0) {
            exportPlaylists = [{
              id: `soundit-export-${Date.now()}`,
              name: 'Sound It DJ Export',
              trackIds: tracks.map((t) => String(t.id)),
            }]
          }
        }
        const res = await window.electronAPI.exportLocalUsb({
          target: selectedProfile,
          mountPoint: selectedDevice.mountPoint,
          tracks,
          playlists: exportPlaylists,
          folders: exportFolders,
          options: {
            folderStructure,
            duplicatePolicy: overwriteDuplicates ? 'overwrite' : 'skip',
            copyAudio,
            exportCues,
            exportBeatgrid,
          },
        })
        if (res?.success) {
          const copied = res.filesWritten ?? res.report?.counts?.copied ?? 0
          const skipped = res.skippedCount || 0
          toast.success(
            copied > 0
              ? `Exported ${copied} file(s) to ${selectedDevice.name}!`
              : `Synced ${skipped} existing track(s) on ${selectedDevice.name}.`
          )
        } else {
          toast.error(res?.error || 'USB export failed')
        }
        return
      }

      const payload = {
        deviceId: selectedDevice.id,
        mountPoint: selectedDevice.mountPoint,
        profile: selectedProfile,
        trackIds: tracks.map((t) => t.id),
        playlistIds: playlist?.id ? [playlist.id] : [],
        options: {
          folderStructure,
          copyAudio,
          exportCues,
          exportBeatgrid,
          overwriteDuplicates,
        },
      }

      const res = await axios.post('/api/transfer/export', payload)
      const job = res.data?.job || res.data
      toast.success(`Export job queued for ${selectedDevice.name}!`)
      onStartExport?.(job)
      onClose()
    } catch (err) {
      console.error('Export error:', err)
      toast.error(err.response?.data?.error || err.message || 'Export failed')
    } finally {
      setIsExporting(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-background-secondary border border-border rounded-xl w-full max-w-3xl max-h-[92vh] flex flex-col shadow-2xl overflow-hidden animate-fade-in">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-border bg-background-primary/40">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-brand-accent-dim flex items-center justify-center text-brand-accent">
              <UsbStorageIcon className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-text-primary flex items-center gap-2">
                Export to DJ USB / External Device
              </h2>
              <p className="text-xs text-text-muted">
                {playlist ? `Exporting playlist "${playlist.name}"` : `Exporting ${tracks.length} tracks`}
                {' · '}
                Estimated size: <span className="font-mono text-brand-accent">{formatSize(totalRequiredBytes)}</span>
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-background-tertiary text-text-muted hover:text-text-primary transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {!entitlement?.allowed ? (
          <div className="flex-1 overflow-y-auto">
            <SubscriptionGate featureName="USB & DJ Playlist Export" inline />
          </div>
        ) : (
        <>
        {/* Content Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* Step 1: Destination Device */}
          <div>
            <label className="text-[11px] font-semibold text-brand-accent uppercase tracking-wider block mb-2 flex items-center justify-between">
              <span>1. Destination USB Drive</span>
              <span className="text-text-muted text-[10px] font-normal">
                {devices.length} drive{devices.length === 1 ? '' : 's'} connected
              </span>
            </label>

            {devices.length === 0 ? (
              <div className="border border-dashed border-border rounded-lg p-5 text-center bg-background-primary/40">
                <AlertTriangle className="w-6 h-6 text-yellow-400 mx-auto mb-2" />
                <p className="text-xs font-medium text-text-secondary">No USB Drives Detected</p>
                <p className="text-[11px] text-text-muted mt-0.5">
                  Connect a FAT32, exFAT, or APFS formatted USB drive to export music.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {devices.map((device) => {
                  const isSelected = selectedDevice?.id === device.id
                  const isWritable = device.writable !== false

                  return (
                    <div
                      key={device.id}
                      onClick={() => setSelectedDevice(device)}
                      className={`p-3.5 rounded-lg border cursor-pointer transition-all ${
                        isSelected
                          ? 'border-brand-accent bg-brand-accent-dim/40 shadow-sm'
                          : 'border-border bg-background-primary hover:border-border-light'
                      } ${!isWritable ? 'opacity-60 cursor-not-allowed' : ''}`}
                    >
                      <div className="flex items-center justify-between mb-1.5">
                        <div className="flex items-center gap-2">
                          <HardDrive className={`w-4 h-4 ${isSelected ? 'text-brand-accent' : 'text-text-muted'}`} />
                          <span className="text-xs font-semibold text-text-primary truncate max-w-[170px]">
                            {device.name || 'Removable Device'}
                          </span>
                        </div>
                        {isSelected && <CheckCircle2 className="w-4 h-4 text-brand-accent" />}
                      </div>

                      <div className="text-[11px] text-text-muted font-mono truncate">{device.mountPoint}</div>

                      <div className="mt-2.5 flex items-center justify-between text-[11px]">
                        <span className="text-text-secondary">
                          <span className="text-brand-accent font-medium">{device.free || formatSize(device.freeBytes)}</span> free
                        </span>
                        <span className="text-text-muted text-[10px] uppercase font-mono">
                          {device.filesystem || 'exFAT'}
                        </span>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          {/* Step 2: Target DJ Profile */}
          <div>
            <label className="text-[11px] font-semibold text-brand-accent uppercase tracking-wider block mb-2">
              2. Target DJ Hardware & Software Profile
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {PROFILES.map((profile) => {
                const isSelected = selectedProfile === profile.id
                const Icon = profile.icon

                return (
                  <div
                    key={profile.id}
                    onClick={() => setSelectedProfile(profile.id)}
                    className={`p-3 rounded-lg border cursor-pointer transition-all flex items-start gap-3 ${
                      isSelected
                        ? 'border-brand-accent bg-brand-accent-dim/40 shadow-sm'
                        : 'border-border bg-background-primary hover:border-border-light'
                    }`}
                  >
                    <div className={`p-2 rounded-md ${isSelected ? 'bg-brand-accent text-brand-primary' : 'bg-background-tertiary text-text-muted'}`}>
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="text-xs font-semibold text-text-primary flex items-center justify-between">
                        <span>{profile.name}</span>
                        {isSelected && <span className="w-2 h-2 rounded-full bg-brand-accent" />}
                      </div>
                      <p className="text-[11px] text-text-muted mt-0.5 line-clamp-2 leading-relaxed">
                        {profile.desc}
                      </p>
                    </div>
                  </div>
                )
              })}
            </div>
          </div>

          {/* Step 3: Performance Metadata & Options */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Folder Organization */}
            <div className="p-4 rounded-lg bg-background-primary border border-border space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-text-primary">
                <FolderTree className="w-4 h-4 text-brand-tertiary" />
                <span>Folder Organization</span>
              </div>

              <div className="space-y-2">
                {[
                  { id: 'artist-album', label: 'Artist / Album / Title.ext' },
                  { id: 'artist-title', label: 'Artist / Title.ext' },
                  { id: 'playlist', label: 'Playlist Name / Title.ext' },
                  { id: 'flat', label: 'Flat (Contents Root Folder)' },
                ].map((opt) => (
                  <label key={opt.id} className="flex items-center gap-2 cursor-pointer text-xs text-text-secondary hover:text-text-primary">
                    <input
                      type="radio"
                      name="folderStructure"
                      checked={folderStructure === opt.id}
                      onChange={() => setFolderStructure(opt.id)}
                      className="accent-brand-accent"
                    />
                    <span>{opt.label}</span>
                  </label>
                ))}
              </div>
            </div>

            {/* Performance Metadata */}
            <div className="p-4 rounded-lg bg-background-primary border border-border space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-text-primary">
                <Sliders className="w-4 h-4 text-brand-tertiary" />
                <span>Performance Data</span>
              </div>

              <div className="space-y-2 text-xs text-text-secondary">
                <label className="flex items-center gap-2 cursor-pointer hover:text-text-primary">
                  <input
                    type="checkbox"
                    checked={exportCues}
                    onChange={(e) => setExportCues(e.target.checked)}
                    className="rounded accent-brand-accent"
                  />
                  <span>Hot Cues & Memory Cues</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer hover:text-text-primary">
                  <input
                    type="checkbox"
                    checked={exportBeatgrid}
                    onChange={(e) => setExportBeatgrid(e.target.checked)}
                    className="rounded accent-brand-accent"
                  />
                  <span>Beatgrids & BPM Anchors</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer hover:text-text-primary">
                  <input
                    type="checkbox"
                    checked={copyAudio}
                    onChange={(e) => setCopyAudio(e.target.checked)}
                    className="rounded accent-brand-accent"
                  />
                  <span>Copy Audio Files to USB</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer hover:text-text-primary">
                  <input
                    type="checkbox"
                    checked={overwriteDuplicates}
                    onChange={(e) => setOverwriteDuplicates(e.target.checked)}
                    className="rounded accent-brand-accent"
                  />
                  <span>Overwrite existing tracks</span>
                </label>
              </div>
            </div>
          </div>

          {/* Compatibility Breakdown Card (Audio, Playlist, Performance Metadata + Warnings) */}
          <div className="p-4 rounded-lg bg-background-tertiary/40 border border-border/80 space-y-3">
            <div className="flex items-center justify-between gap-2 text-xs font-semibold text-text-primary">
              <span className="flex items-center gap-2">
                <Info className="w-3.5 h-3.5 text-brand-sky" />
                <span>Compatibility Report ({currentProfileObj.name})</span>
              </span>
              {compatReport && (
                <span className={`text-[10px] px-2 py-0.5 rounded font-mono ${compatReport.compatible ? 'bg-green-500/15 text-green-400' : 'bg-amber-500/15 text-amber-300'}`}>
                  {compatReport.audioPlayback?.supportedCount ?? tracks.length}/{compatReport.audioPlayback?.totalCount ?? tracks.length} Audio OK
                </span>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-[11px]">
              <div className="p-2 rounded bg-background-primary/50 border border-border/50">
                <span className="text-text-muted block text-[10px] uppercase">1. Audio Playback</span>
                <span className="text-text-secondary">{currentProfileObj.compatibility.audio}</span>
              </div>
              <div className="p-2 rounded bg-background-primary/50 border border-border/50">
                <span className="text-text-muted block text-[10px] uppercase">2. Playlist Format</span>
                <span className="text-text-secondary">{currentProfileObj.compatibility.playlist}</span>
              </div>
              <div className="p-2 rounded bg-background-primary/50 border border-border/50">
                <span className="text-text-muted block text-[10px] uppercase">3. Performance Metadata</span>
                <span className="text-text-secondary">{currentProfileObj.compatibility.cues} • {currentProfileObj.compatibility.grids}</span>
              </div>
            </div>
            {compatReport?.allWarnings?.length > 0 && (
              <div className="p-2.5 rounded bg-amber-500/10 border border-amber-500/30 space-y-1">
                <div className="text-[11px] font-semibold text-amber-300 flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>Metadata / Compatibility Warnings</span>
                </div>
                <ul className="list-disc list-inside text-[11px] text-amber-200/90 space-y-0.5">
                  {compatReport.allWarnings.map((w, idx) => (
                    <li key={idx}>{w}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-border bg-background-primary/50 flex items-center justify-between">
          <div className="text-xs">
            {selectedDevice && !hasEnoughSpace ? (
              <span className="text-red-400 flex items-center gap-1.5 font-medium">
                <AlertTriangle className="w-3.5 h-3.5" />
                Insufficient space on {selectedDevice.name} (Need {formatSize(totalRequiredBytes)})
              </span>
            ) : selectedDevice ? (
              <span className="text-green-400 flex items-center gap-1.5 font-medium">
                <CheckCircle2 className="w-3.5 h-3.5" />
                Ready to transfer {tracks.length} track{tracks.length === 1 ? '' : 's'} ({formatSize(totalRequiredBytes)})
              </span>
            ) : (
              <span className="text-text-muted">Select a destination device to continue</span>
            )}
          </div>

          <div className="flex items-center gap-3">
            <button
              onClick={onClose}
              disabled={isExporting}
              className="px-4 py-2 text-xs font-medium rounded-lg text-text-secondary hover:text-text-primary hover:bg-background-tertiary transition-colors"
            >
              Cancel
            </button>
            <button
              onClick={handleExecuteExport}
              disabled={!selectedDevice || !hasEnoughSpace || isExporting}
              className={`px-5 py-2 text-xs font-semibold rounded-lg flex items-center gap-2 transition-all ${
                !selectedDevice || !hasEnoughSpace || isExporting
                  ? 'bg-brand-accent/30 text-brand-primary/50 cursor-not-allowed'
                  : 'bg-brand-accent hover:bg-brand-accent-hover text-brand-primary shadow-md hover:shadow-lg'
              }`}
            >
              {isExporting ? (
                <>
                  <div className="w-3.5 h-3.5 border-2 border-brand-primary border-t-transparent rounded-full animate-spin" />
                  <span>Preparing Export...</span>
                </>
              ) : (
                <>
                  <span>Export to USB</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </>
              )}
            </button>
          </div>
        </div>
        </>
        )}
      </div>
    </div>
  )
}
