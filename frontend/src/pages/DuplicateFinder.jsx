import React, { useState, useEffect, useCallback } from 'react'
import {
  Copy,
  Trash2,
  Music,
  AlertTriangle,
  CheckCircle2,
  Play,
  Pause,
  Sparkles,
  ShieldCheck,
  FolderOpen,
  ChevronDown,
  ChevronRight,
  HardDrive,
  RotateCcw,
  Eye,
  Archive,
  RefreshCw,
  Loader2,
  X,
  Lock,
} from 'lucide-react'
import axios from '../config/axios'
import useLibraryStore from '@store/libraryStore'
import usePlayerStore from '@store/playerStore'
import { resolveArtworkUrl } from '../utils/audioUrl'
import toast from 'react-hot-toast'

const CATEGORY_BADGES = {
  exact: { label: 'A · Exact Match', cls: 'bg-red-500/20 text-red-300 border-red-500/30' },
  quality_variant: { label: 'B · Quality Variant', cls: 'bg-brand-accent-dim text-brand-accent border-brand-accent/40' },
  metadata_duplicate: { label: 'C · Metadata Duplicate', cls: 'bg-brand-sky-dim text-brand-sky border-brand-sky/40' },
  similar_version: { label: 'D · Similar Version (Protected)', cls: 'bg-amber-500/20 text-amber-300 border-amber-500/30' },
}

const STRATEGIES = [
  { id: 'keep_all', label: 'Option A · Keep All', desc: 'Keep all physical files and link logical duplicates' },
  { id: 'consolidate_folder', label: 'Option B · Consolidate Into Folder', desc: 'Move Master to chosen folder & repair references' },
  { id: 'keep_best', label: 'Option C · Keep Best Version', desc: 'Retain best Master in place, repair refs & quarantine copies' },
  { id: 'library_wide', label: 'Option D · Library-Wide Organise', desc: 'Consolidate into central <Artist>/<Track> library' },
]

function formatBytes(bytes = 0) {
  if (!bytes || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB']
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)))
  return `${(bytes / 1024 ** idx).toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`
}

function DuplicateFinder() {
  const { tracks, playlists, fetchTracks } = useLibraryStore()
  const { currentTrack, isPlaying, playTrack, togglePlay } = usePlayerStore()

  const [activeView, setActiveView] = useState('groups') // 'groups' | 'quarantine'
  const [scanResult, setScanResult] = useState({ groups: [], summary: null })
  const [isScanning, setIsScanning] = useState(false)
  const [computeFingerprints, setComputeFingerprints] = useState(true)
  const [expandedGroups, setExpandedGroups] = useState(new Set())
  const [selectedGroupIds, setSelectedGroupIds] = useState(new Set())
  const [masterOverrides, setMasterOverrides] = useState({})

  // Consolidation options
  const [strategy, setStrategy] = useState('keep_best')
  const [redirectionMode, setRedirectionMode] = useState('reference_repair')
  const [destinationDir, setDestinationDir] = useState('')
  const [previewData, setPreviewData] = useState(null)
  const [isPreviewing, setIsPreviewing] = useState(false)
  const [isConsolidating, setIsConsolidating] = useState(false)

  // Quarantine & history
  const [quarantineData, setQuarantineData] = useState({ jobs: [], entries: [], pending: [] })

  const isElectron = Boolean(window.electronAPI?.scanDuplicatesLocal)

  const loadQuarantine = useCallback(async () => {
    try {
      if (window.electronAPI?.getQuarantineLocal) {
        const res = await window.electronAPI.getQuarantineLocal()
        setQuarantineData(res || { jobs: [], entries: [], pending: [] })
      } else {
        const res = await axios.get('/api/duplicates/quarantine')
        setQuarantineData(res.data || { jobs: [], entries: [], pending: [] })
      }
    } catch {
      // ignore initial offline fetch errors
    }
  }, [])

  const runDeepScan = useCallback(async () => {
    setIsScanning(true)
    try {
      let data
      if (window.electronAPI?.scanDuplicatesLocal) {
        data = await window.electronAPI.scanDuplicatesLocal({
          tracks,
          playlists,
          computeHashes: true,
          computeFingerprints,
        })
      } else {
        const res = await axios.post('/api/duplicates/scan', {
          computeHashes: true,
          computeFingerprints,
        })
        data = res.data
      }

      const groups = data?.groups || []
      setScanResult({ groups, summary: data?.summary || null })
      setExpandedGroups(new Set(groups.slice(0, 5).map((g) => g.id)))
      setSelectedGroupIds(new Set(groups.filter((g) => g.autoMergeAllowed).map((g) => g.id)))
      toast.success(`Scan complete: ${groups.length} duplicate/version group(s) found`)
    } catch (err) {
      toast.error(err?.response?.data?.error || err.message || 'Duplicate scan failed')
    } finally {
      setIsScanning(false)
    }
  }, [tracks, playlists, computeFingerprints])

  useEffect(() => {
    loadQuarantine()
  }, [loadQuarantine])

  const handlePickDestination = async () => {
    if (window.electronAPI?.selectDirectory) {
      const dir = await window.electronAPI.selectDirectory(destinationDir || undefined)
      if (dir) setDestinationDir(dir)
    }
  }

  const toggleGroupExpand = (id) => {
    setExpandedGroups((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const toggleGroupSelect = (id) => {
    setSelectedGroupIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const handlePreviewConsolidation = async () => {
    const selectedGroups = scanResult.groups.filter((g) => selectedGroupIds.has(g.id))
    if (!selectedGroups.length) {
      toast.error('Select at least one duplicate group to consolidate')
      return
    }
    if ((strategy === 'consolidate_folder' || strategy === 'library_wide') && !destinationDir.trim()) {
      toast.error('Choose a destination folder first')
      return
    }

    setIsPreviewing(true)
    try {
      const payload = {
        groups: selectedGroups,
        strategy,
        redirectionMode,
        destinationDir: destinationDir.trim() || null,
        masterOverrides,
      }
      const preview = isElectron
        ? await window.electronAPI.previewConsolidationLocal(payload)
        : (await axios.post('/api/duplicates/preview', payload)).data
      setPreviewData(preview)
    } catch (err) {
      toast.error(err?.response?.data?.error || err.message || 'Preview failed')
    } finally {
      setIsPreviewing(false)
    }
  }

  const handleConfirmConsolidation = async () => {
    const selectedGroups = scanResult.groups.filter((g) => selectedGroupIds.has(g.id))
    if (!selectedGroups.length) return

    setIsConsolidating(true)
    try {
      const payload = {
        groups: selectedGroups,
        strategy,
        redirectionMode,
        destinationDir: destinationDir.trim() || null,
        masterOverrides,
      }
      const res = isElectron
        ? await window.electronAPI.consolidateDuplicatesLocal(payload)
        : (await axios.post('/api/duplicates/consolidate', payload)).data

      setPreviewData(null)
      await fetchTracks()
      await loadQuarantine()

      const report = res?.report
      if (report?.status === 'completed') {
        toast.success(`Consolidated safely! ${report.quarantined?.length || 0} copy(s) moved to quarantine.`)
      } else if (report?.status === 'completed_with_pending') {
        toast.success(`Consolidated with ${report.pendingOffline?.length || 0} offline & ${report.retainedManual?.length || 0} manual item(s) safely retained.`)
      } else {
        toast.error(`Consolidation finished with status: ${report?.status || 'partial'}`)
      }
      await runDeepScan()
    } catch (err) {
      toast.error(err?.response?.data?.error || err.message || 'Consolidation failed')
    } finally {
      setIsConsolidating(false)
    }
  }

  const handleUndoJob = async (jobId) => {
    if (!window.confirm('Restore all quarantined files and backed-up DJ software databases from this job?')) return
    try {
      const res = isElectron
        ? await window.electronAPI.undoConsolidationLocal(jobId)
        : (await axios.post(`/api/duplicates/undo/${jobId}`)).data
      await fetchTracks()
      await loadQuarantine()
      toast.success(`Restored ${res.restoredFiles?.length || 0} file(s) and ${res.restoredDatabases?.length || 0} DB backup(s)`)
    } catch (err) {
      toast.error(err?.response?.data?.error || err.message || 'Undo failed')
    }
  }

  const handlePurgeJob = async (jobId) => {
    if (!window.confirm('Permanently delete quarantined duplicate files for this verified job? Original location logs will be kept.')) return
    try {
      const res = isElectron
        ? await window.electronAPI.purgeQuarantineLocal({ jobId })
        : (await axios.post(`/api/duplicates/quarantine/${jobId}/purge`, {})).data
      await loadQuarantine()
      toast.success(`Purged ${res.purgedCount || 0} quarantined file(s)`)
    } catch (err) {
      toast.error(err?.response?.data?.error || err.message || 'Purge failed')
    }
  }

  const summary = scanResult.summary || {
    totalGroups: scanResult.groups.length,
    exactCount: 0,
    qualityVariantCount: 0,
    metadataDuplicateCount: 0,
    similarVersionCount: 0,
    totalReclaimableBytes: 0,
  }

  return (
    <div className="h-full p-6 overflow-auto bg-background-primary">
      <div className="max-w-6xl mx-auto space-y-5">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-brand-accent-dim border border-brand-accent/30 flex items-center justify-center">
              <Copy className="w-5 h-5 text-brand-accent" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-text-primary uppercase tracking-wide">
                Intelligent Duplicate Consolidation
              </h1>
              <p className="text-xs text-text-secondary">
                Hash, audio fingerprint &amp; quality scoring with non-destructive DJ reference repair &amp; quarantine recovery
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setActiveView('groups')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                activeView === 'groups'
                  ? 'bg-brand-accent text-brand-primary border-brand-accent'
                  : 'bg-background-secondary text-text-secondary border-border hover:text-text-primary'
              }`}
            >
              Duplicate Groups ({scanResult.groups.length})
            </button>
            <button
              onClick={() => {
                setActiveView('quarantine')
                loadQuarantine()
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border flex items-center gap-1.5 transition-colors ${
                activeView === 'quarantine'
                  ? 'bg-brand-accent text-brand-primary border-brand-accent'
                  : 'bg-background-secondary text-text-secondary border-border hover:text-text-primary'
              }`}
            >
              <Archive className="w-3.5 h-3.5" />
              <span>Quarantine &amp; Reports ({quarantineData.jobs.length})</span>
            </button>
          </div>
        </div>

        {activeView === 'groups' ? (
          <>
            {/* Scan Toolbar & Summary */}
            <div className="bg-background-secondary border border-border rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-4">
                <button
                  onClick={runDeepScan}
                  disabled={isScanning || tracks.length === 0}
                  className="flex items-center gap-2 px-4 py-2 rounded-lg bg-brand-accent hover:bg-brand-accent-hover disabled:opacity-50 text-brand-primary text-xs font-bold uppercase tracking-wider transition-colors"
                >
                  {isScanning ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
                  <span>{isScanning ? 'Scanning Hashes & Audio...' : 'Deep Scan Library'}</span>
                </button>

                <label className="inline-flex items-center gap-1.5 text-xs text-text-secondary cursor-pointer">
                  <input
                    type="checkbox"
                    checked={computeFingerprints}
                    onChange={(e) => setComputeFingerprints(e.target.checked)}
                    className="rounded accent-brand-accent"
                  />
                  <span>Audio Content Fingerprinting (WAV vs MP3)</span>
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                <span className="px-2 py-1 rounded bg-red-500/15 text-red-300">Exact: {summary.exactCount}</span>
                <span className="px-2 py-1 rounded bg-brand-accent-dim text-brand-accent">Quality: {summary.qualityVariantCount}</span>
                <span className="px-2 py-1 rounded bg-brand-sky-dim text-brand-sky">Metadata: {summary.metadataDuplicateCount}</span>
                <span className="px-2 py-1 rounded bg-amber-500/15 text-amber-300">Protected Versions: {summary.similarVersionCount}</span>
                <span className="px-2 py-1 rounded bg-emerald-500/15 text-emerald-300">
                  Reclaimable: {formatBytes(summary.totalReclaimableBytes)}
                </span>
              </div>
            </div>

            {/* Consolidation Strategy Controls */}
            {scanResult.groups.length > 0 && (
              <div className="bg-background-secondary border border-border rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-xs font-semibold text-text-primary uppercase tracking-wider">
                    <ShieldCheck className="w-4 h-4 text-emerald-400" />
                    <span>Safe Consolidation Strategy ({selectedGroupIds.size} group(s) selected)</span>
                  </div>
                  <span className="text-[11px] text-text-muted">
                    Files are quarantined with full DB backups &amp; Undo — never permanently deleted
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                  {STRATEGIES.map((s) => (
                    <button
                      key={s.id}
                      onClick={() => setStrategy(s.id)}
                      className={`text-left p-3 rounded-lg border transition-colors ${
                        strategy === s.id
                          ? 'bg-brand-accent-dim border-brand-accent text-text-primary'
                          : 'bg-background-primary border-border text-text-secondary hover:border-border-light'
                      }`}
                    >
                      <div className="text-xs font-bold text-brand-accent">{s.label}</div>
                      <div className="text-[11px] text-text-muted mt-0.5">{s.desc}</div>
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-3 pt-1">
                  {(strategy === 'consolidate_folder' || strategy === 'library_wide') && (
                    <div className="flex-1 min-w-[260px] flex items-center gap-2">
                      <input
                        type="text"
                        value={destinationDir}
                        onChange={(e) => setDestinationDir(e.target.value)}
                        placeholder="Select destination music library folder..."
                        className="flex-1 bg-background-primary border border-border rounded-lg px-3 py-1.5 text-xs text-text-primary focus:outline-none focus:border-brand-accent"
                      />
                      <button
                        onClick={handlePickDestination}
                        className="px-3 py-1.5 bg-background-tertiary hover:bg-background-elevated border border-border rounded-lg text-xs text-text-primary flex items-center gap-1.5"
                      >
                        <FolderOpen className="w-3.5 h-3.5 text-brand-accent" />
                        <span>Browse</span>
                      </button>
                    </div>
                  )}

                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-text-muted">Redirection:</span>
                    <select
                      value={redirectionMode}
                      onChange={(e) => setRedirectionMode(e.target.value)}
                      className="bg-background-primary border border-border rounded-lg px-2.5 py-1.5 text-xs text-text-primary focus:outline-none"
                    >
                      <option value="reference_repair">Repair DJ Software References (Recommended)</option>
                      <option value="hardlink">Same-Volume Hard Link (Exact Matches)</option>
                      <option value="symlink">Symbolic Link + Reference Repair</option>
                    </select>
                  </div>

                  <button
                    onClick={handlePreviewConsolidation}
                    disabled={isPreviewing || selectedGroupIds.size === 0}
                    className="ml-auto flex items-center gap-2 px-4 py-2 rounded-lg bg-brand-accent hover:bg-brand-accent-hover disabled:opacity-50 text-brand-primary text-xs font-bold uppercase tracking-wider transition-colors"
                  >
                    {isPreviewing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Eye className="w-4 h-4" />}
                    <span>Preview &amp; Consolidate</span>
                  </button>
                </div>
              </div>
            )}

            {/* Duplicate Groups List */}
            {scanResult.groups.length === 0 ? (
              <div className="bg-background-secondary border border-border rounded-xl p-12 text-center">
                <Sparkles className="w-10 h-10 text-brand-accent mx-auto mb-3" />
                <h3 className="text-base font-semibold text-text-primary mb-1">
                  {isScanning ? 'Scanning library...' : 'Ready to Analyze Duplicates'}
                </h3>
                <p className="text-xs text-text-secondary max-w-lg mx-auto">
                  Click &ldquo;Deep Scan Library&rdquo; to inspect SHA-256 hashes, audio fingerprints, quality scores,
                  original folders, playlists, and DJ software references across Rekordbox, Serato, VirtualDJ, and Engine DJ.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {scanResult.groups.map((group) => {
                  const isExpanded = expandedGroups.has(group.id)
                  const isSelected = selectedGroupIds.has(group.id)
                  const cat = CATEGORY_BADGES[group.category] || CATEGORY_BADGES.quality_variant
                  const activeMasterId = masterOverrides[group.id] || group.masterTrackId || group.recommendedMasterId
                  const artworkUrl = resolveArtworkUrl(group.artwork)

                  return (
                    <div key={group.id} className="bg-background-secondary border border-border rounded-xl overflow-hidden">
                      {/* Group Header */}
                      <div
                        onClick={() => toggleGroupExpand(group.id)}
                        className="px-4 py-3 bg-background-tertiary/60 hover:bg-background-tertiary flex items-center gap-3 cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={isSelected}
                          disabled={!group.autoMergeAllowed && strategy !== 'keep_all'}
                          onClick={(e) => e.stopPropagation()}
                          onChange={() => toggleGroupSelect(group.id)}
                          className="rounded accent-brand-accent cursor-pointer"
                        />
                        {isExpanded ? (
                          <ChevronDown className="w-4 h-4 text-text-muted shrink-0" />
                        ) : (
                          <ChevronRight className="w-4 h-4 text-text-muted shrink-0" />
                        )}
                        <div className="w-9 h-9 rounded bg-background-primary border border-border/50 overflow-hidden flex items-center justify-center shrink-0">
                          {artworkUrl ? (
                            <img src={artworkUrl} alt="" className="w-full h-full object-cover" />
                          ) : (
                            <Music className="w-4 h-4 text-text-muted" />
                          )}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-text-primary truncate">{group.title}</span>
                            <span className="text-xs text-text-secondary truncate">— {group.artist}</span>
                            <span className={`text-[10px] px-2 py-0.5 rounded border font-semibold ${cat.cls}`}>
                              {cat.label}
                            </span>
                          </div>
                          <div className="text-[11px] text-text-muted mt-0.5 flex items-center gap-2">
                            <span>{group.copyCount} copies</span>
                            {group.reclaimableBytes > 0 && (
                              <>
                                <span>·</span>
                                <span className="text-emerald-300 font-mono">Save {formatBytes(group.reclaimableBytes)}</span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Expanded Copy Inspection */}
                      {isExpanded && (
                        <div className="divide-y divide-border/50">
                          {group.copies.map((copy) => {
                            const isMaster = String(copy.trackId) === String(activeMasterId)
                            const isRecommended = String(copy.trackId) === String(group.recommendedMasterId)
                            const isCurrent = currentTrack?.id === copy.trackId
                            const isPlayingCurrent = isCurrent && isPlaying

                            return (
                              <div
                                key={copy.trackId}
                                className={`px-4 py-3 flex flex-wrap items-center gap-3 ${
                                  isMaster ? 'bg-emerald-500/5 border-l-2 border-l-emerald-400' : ''
                                }`}
                              >
                                <button
                                  onClick={() => (isCurrent ? togglePlay() : playTrack(copy.track))}
                                  disabled={!copy.isOnline}
                                  className="w-8 h-8 rounded-full bg-background-primary border border-border flex items-center justify-center text-brand-accent hover:bg-brand-accent hover:text-brand-primary disabled:opacity-40 transition-colors shrink-0"
                                  title={copy.isOnline ? 'Preview audio' : 'Drive disconnected'}
                                >
                                  {isPlayingCurrent ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 ml-0.5" />}
                                </button>

                                <div className="flex-1 min-w-[240px]">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="text-xs font-semibold text-text-primary">{copy.originalFilename}</span>
                                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-background-primary border border-border text-brand-sky">
                                      {copy.format}
                                      {copy.bitrate ? ` · ${copy.bitrate}kbps` : ''}
                                      {copy.sampleRate ? ` · ${(copy.sampleRate / 1000).toFixed(1)}kHz` : ''}
                                      {copy.bitDepth ? ` · ${copy.bitDepth}bit` : ''}
                                    </span>
                                    <span className="text-[10px] font-mono text-text-muted">{formatBytes(copy.fileSize)}</span>
                                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-background-tertiary text-brand-accent">
                                      {copy.qualityTier} (Score {Math.round(copy.qualityScore)})
                                    </span>
                                    {isRecommended && (
                                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-brand-accent-dim text-brand-accent font-semibold">
                                        Recommended
                                      </span>
                                    )}
                                    {isMaster && (
                                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-bold">
                                        Master
                                      </span>
                                    )}
                                    {!copy.isOnline && (
                                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-red-500/20 text-red-300 font-semibold">
                                        Drive Disconnected
                                      </span>
                                    )}
                                  </div>

                                  <div className="text-[11px] font-mono text-text-muted mt-1 flex items-center gap-2 truncate">
                                    <HardDrive className="w-3 h-3 shrink-0" />
                                    <span className="text-text-secondary">[{copy.deviceName}]</span>
                                    <span className="truncate">{copy.originalFolder || copy.originalPath}</span>
                                  </div>

                                  <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                                    {(copy.playlists || []).map((pl) => (
                                      <span key={pl.id} className="text-[10px] px-1.5 py-0.5 rounded bg-background-primary border border-border text-text-secondary">
                                        Playlist: {pl.name}
                                      </span>
                                    ))}
                                    {(copy.djReferences || []).map((ref, rIdx) => (
                                      <span
                                        key={rIdx}
                                        className={`text-[10px] px-1.5 py-0.5 rounded border ${
                                          ref.repairable
                                            ? 'bg-brand-sky-dim text-brand-sky border-brand-sky/30'
                                            : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                                        }`}
                                      >
                                        {ref.label}
                                      </span>
                                    ))}
                                    {(copy.cues || []).length > 0 && (
                                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-background-primary text-brand-accent">
                                        {copy.cues.length} cue(s)
                                      </span>
                                    )}
                                  </div>
                                </div>

                                <div className="shrink-0">
                                  {!isMaster && copy.isOnline && (
                                    <button
                                      onClick={() => setMasterOverrides((prev) => ({ ...prev, [group.id]: copy.trackId }))}
                                      className="px-2.5 py-1 rounded bg-background-primary hover:bg-brand-accent-dim border border-border hover:border-brand-accent text-xs text-text-secondary hover:text-brand-accent transition-colors"
                                    >
                                      Set as Master
                                    </button>
                                  )}
                                  {!group.autoMergeAllowed && (
                                    <span className="inline-flex items-center gap-1 text-[10px] text-amber-300 ml-2">
                                      <Lock className="w-3 h-3" /> Protected
                                    </span>
                                  )}
                                </div>
                              </div>
                            )
                          })}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </>
        ) : (
          /* Quarantine & Consolidation Reports View */
          <div className="space-y-4">
            {quarantineData.pending?.length > 0 && (
              <div className="bg-amber-500/10 border border-amber-500/30 rounded-xl p-4">
                <div className="flex items-center gap-2 text-xs font-bold text-amber-300 uppercase mb-2">
                  <AlertTriangle className="w-4 h-4" />
                  <span>Pending Offline Drive Operations ({quarantineData.pending.length})</span>
                </div>
                <div className="space-y-1 text-xs text-text-secondary font-mono">
                  {quarantineData.pending.map((p) => (
                    <div key={p.id}>
                      [{p.device_name || p.deviceName}] {p.original_path || p.originalPath} → {p.master_path || p.masterPath}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {quarantineData.jobs.length === 0 ? (
              <div className="bg-background-secondary border border-border rounded-xl p-12 text-center">
                <Archive className="w-10 h-10 text-text-muted mx-auto mb-3" />
                <h3 className="text-base font-semibold text-text-primary mb-1">Quarantine Empty</h3>
                <p className="text-xs text-text-secondary">No consolidation jobs or quarantined files yet.</p>
              </div>
            ) : (
              quarantineData.jobs.map((job) => {
                const rep = job.report || job
                const jobId = rep.jobId || job.id
                const quarantinedCount = rep.quarantined?.length || 0
                const repairedCount = rep.repairedDatabases?.length || 0
                const activeQuarantined = (rep.quarantined || []).some((q) => q.status === 'quarantined')

                return (
                  <div key={jobId} className="bg-background-secondary border border-border rounded-xl p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-text-primary uppercase">{rep.strategy}</span>
                          <span className={`text-[10px] px-2 py-0.5 rounded font-mono uppercase ${
                            rep.status === 'undone'
                              ? 'bg-background-tertiary text-text-muted'
                              : rep.verified
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : 'bg-amber-500/20 text-amber-300'
                          }`}>
                            {rep.status}
                          </span>
                        </div>
                        <div className="text-[11px] font-mono text-text-muted mt-0.5">
                          Job {jobId.slice(0, 8)} · {quarantinedCount} quarantined · {repairedCount} DB(s) repaired ·{' '}
                          {rep.pendingOffline?.length || 0} pending offline · {rep.retainedManual?.length || 0} retained manual
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        {rep.status !== 'undone' && (
                          <button
                            onClick={() => handleUndoJob(jobId)}
                            className="px-3 py-1.5 rounded-lg bg-background-tertiary hover:bg-background-elevated border border-border text-xs text-brand-sky flex items-center gap-1.5"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>Undo &amp; Restore</span>
                          </button>
                        )}
                        {activeQuarantined && rep.status !== 'undone' && (
                          <button
                            onClick={() => handlePurgeJob(jobId)}
                            className="px-3 py-1.5 rounded-lg bg-red-500/15 hover:bg-red-500/25 border border-red-500/30 text-xs text-red-300 flex items-center gap-1.5"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Purge Quarantine</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {rep.quarantined?.length > 0 && (
                      <div className="bg-background-primary border border-border/60 rounded-lg p-3 max-h-48 overflow-auto space-y-1 text-[11px] font-mono">
                        {rep.quarantined.map((q) => (
                          <div key={q.id} className="flex items-center justify-between gap-2 text-text-secondary">
                            <span className="truncate">{q.originalPath}</span>
                            <span className="text-text-muted shrink-0">[{q.status}]</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )
              })
            )}
          </div>
        )}
      </div>

      {/* Dry-Run Consolidation Preview Modal */}
      {previewData && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4 backdrop-blur-xs">
          <div className="bg-background-secondary border border-border rounded-xl w-full max-w-3xl max-h-[88vh] flex flex-col shadow-2xl animate-fade-in">
            <div className="flex items-center justify-between px-6 py-4 border-b border-border">
              <div>
                <h2 className="text-base font-bold text-text-primary">Consolidation Safety Preview</h2>
                <p className="text-xs text-text-secondary">
                  Review all file operations, database backups, and reference repairs before committing
                </p>
              </div>
              <button
                onClick={() => setPreviewData(null)}
                className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-background-tertiary text-text-muted hover:text-text-primary"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-auto p-6 space-y-4">
              {previewData.warnings?.length > 0 && (
                <div className="bg-amber-500/10 border border-amber-500/30 rounded-lg p-3 space-y-1 text-xs text-amber-200">
                  {previewData.warnings.map((w, i) => (
                    <div key={i} className="flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400" />
                      <span>{w}</span>
                    </div>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-3 gap-3 text-xs">
                <div className="bg-background-primary border border-border rounded-lg p-3">
                  <div className="text-text-muted">Strategy</div>
                  <div className="font-semibold text-brand-accent mt-0.5 uppercase">{previewData.strategy}</div>
                </div>
                <div className="bg-background-primary border border-border rounded-lg p-3">
                  <div className="text-text-muted">Space Reclaimed (Quarantined)</div>
                  <div className="font-semibold text-emerald-300 font-mono mt-0.5">
                    {formatBytes(previewData.estimatedReclaimBytes)}
                  </div>
                </div>
                <div className="bg-background-primary border border-border rounded-lg p-3">
                  <div className="text-text-muted">Groups Planned</div>
                  <div className="font-semibold text-text-primary font-mono mt-0.5">{previewData.items?.length || 0}</div>
                </div>
              </div>

              <div className="space-y-2">
                {(previewData.items || []).map((item) => (
                  <div key={item.groupId} className="bg-background-primary border border-border rounded-lg p-3 space-y-2 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-text-primary">
                        {item.title} {item.artist ? `— ${item.artist}` : ''}
                      </span>
                      <span className="text-[10px] font-mono text-brand-sky">{item.masterQualityTier || item.action}</span>
                    </div>
                    {item.masterTargetPath && (
                      <div className="text-[11px] font-mono text-emerald-300 truncate">
                        Master: {item.masterTargetPath}
                      </div>
                    )}
                    {(item.duplicateActions || []).map((act) => (
                      <div key={act.trackId} className="pl-3 border-l border-border text-[11px] text-text-secondary">
                        <div className="font-mono truncate">{act.originalPath}</div>
                        <div className="text-text-muted">{act.reason}</div>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </div>

            <div className="px-6 py-4 border-t border-border flex items-center justify-end gap-2 bg-background-primary/40">
              <button
                onClick={() => setPreviewData(null)}
                className="px-4 py-2 rounded-lg text-xs text-text-secondary hover:text-text-primary"
              >
                Cancel
              </button>
              <button
                onClick={handleConfirmConsolidation}
                disabled={isConsolidating || (previewData.spaceCheck && !previewData.spaceCheck.ok)}
                className="flex items-center gap-2 px-5 py-2 rounded-lg bg-brand-accent hover:bg-brand-accent-hover disabled:opacity-50 text-brand-primary text-xs font-bold uppercase tracking-wider"
              >
                {isConsolidating ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                <span>{isConsolidating ? 'Consolidating Safely...' : 'Commit Safe Consolidation'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default DuplicateFinder
