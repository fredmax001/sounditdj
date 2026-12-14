import React, { useState, useEffect, useRef, useMemo } from 'react'
import { AnalysisProgressLeaf } from '../ui/components/IsolatedStatusLeaves'
import {
  Play,
  Pause,
  Square,
  SkipBack,
  SkipForward,
  Repeat,
  Repeat1,
  Shuffle,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  RotateCw,
  Info,
  Star,
  Volume2,
  VolumeX,
  Music,
  X,
  AlertTriangle,
  ImageOff,
  Activity,
  Plus,
  HardDrive,
  Usb,
  FolderInput,
  Sparkles,
  Loader2,
  Lock,
  Unlock,
  Headphones,
  RotateCcw,
} from 'lucide-react'
import TrackTable from '@components/TrackTable'
import TrackGrid from '@components/TrackGrid'
import InteractiveWaveform, { WAVEFORM_COLOR_MODES } from '@components/InteractiveWaveform'
import ExportToUsbModal from '@components/ExportToUsbModal'
import TransferProgressDrawer from '@components/TransferProgressDrawer'
import SubscriptionGate from '@components/SubscriptionGate'
import MissingTracks from '@pages/MissingTracks'
import DuplicateFinder from '@pages/DuplicateFinder'
import useLibraryStore, { needsDspAnalysis, sortTrackList } from '@store/libraryStore'
import usePlayerStore from '@store/playerStore'
import { resolveArtworkUrl } from '../utils/audioUrl'
import toast from 'react-hot-toast'

function EjectIcon({ className = 'w-3.5 h-3.5' }) {
  return (
    <svg viewBox="0 0 16 16" fill="currentColor" className={className} aria-hidden="true">
      <path d="M8 3L2.5 9.5h11L8 3zm-5.5 8.5h11V13h-11v-1.5z" />
    </svg>
  )
}

function DeckHeaderBar({
  displayTrack,
  displayArtwork,
  isPlaying,
  isAnalyzingDisplay,
  onTogglePlay,
  onAnalyze,
  onUpdateTrack,
  showMixerStrip,
  onToggleMixerStrip,
}) {
  const [showLayoutMenu, setShowLayoutMenu] = useState(false)
  const [showInfoCard, setShowInfoCard] = useState(false)
  const layoutRef = useRef(null)

  const previousTrack = usePlayerStore((s) => s.previousTrack)
  const nextTrack = usePlayerStore((s) => s.nextTrack)
  const shuffle = usePlayerStore((s) => s.shuffle)
  const toggleShuffle = usePlayerStore((s) => s.toggleShuffle)
  const beatJumpBeats = usePlayerStore((s) => s.beatJumpBeats)
  const setBeatJumpBeats = usePlayerStore((s) => s.setBeatJumpBeats)
  const beatJump = usePlayerStore((s) => s.beatJump)
  const autoLoopBeats = usePlayerStore((s) => s.autoLoopBeats)
  const setAutoLoopBeats = usePlayerStore((s) => s.setAutoLoopBeats)
  const loopActive = usePlayerStore((s) => s.loopActive)
  const setAutoLoop = usePlayerStore((s) => s.setAutoLoop)
  const resizeActiveLoop = usePlayerStore((s) => s.resizeActiveLoop)
  const clearLoop = usePlayerStore((s) => s.clearLoop)
  const unloadTrack = usePlayerStore((s) => s.unloadTrack)
  const volume = usePlayerStore((s) => s.volume)
  const isMuted = usePlayerStore((s) => s.isMuted)
  const setVolume = usePlayerStore((s) => s.setVolume)
  const toggleMute = usePlayerStore((s) => s.toggleMute)
  const waveformColorMode = usePlayerStore((s) => s.waveformColorMode)
  const setWaveformColorMode = usePlayerStore((s) => s.setWaveformColorMode)

  useEffect(() => {
    if (!showLayoutMenu) return undefined
    const onDocClick = (e) => {
      if (layoutRef.current && !layoutRef.current.contains(e.target)) {
        setShowLayoutMenu(false)
      }
    }
    document.addEventListener('mousedown', onDocClick)
    return () => document.removeEventListener('mousedown', onDocClick)
  }, [showLayoutMenu])

  const rating = Number(displayTrack?.rating || 0)

  const cycleBeatJumpSize = () => {
    const opts = [1, 2, 4, 8, 16]
    const idx = opts.indexOf(beatJumpBeats)
    setBeatJumpBeats(opts[(idx + 1) % opts.length])
  }

  const loopSizes = [0.5, 1, 2, 4, 8, 16]

  const stepAutoLoopSize = (dir) => {
    const idx = loopSizes.indexOf(autoLoopBeats)
    const baseIdx = idx >= 0 ? idx : loopSizes.indexOf(4)
    const nextIdx = Math.max(0, Math.min(loopSizes.length - 1, baseIdx + dir))
    const next = loopSizes[nextIdx]
    if (resizeActiveLoop) resizeActiveLoop(next)
    else setAutoLoopBeats(next)
  }

  const handleToggleAutoLoop = () => {
    if (loopActive) {
      clearLoop()
    } else {
      setAutoLoop(autoLoopBeats, displayTrack?.bpm, displayTrack)
    }
  }

  return (
    <div className="bg-[#181f28] border-b border-border/80 px-3 py-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {/* Left: Artwork + Title/Artist + Compact Transport Controls */}
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <div className="w-12 h-12 rounded bg-[#232b36] border border-border/60 overflow-hidden flex items-center justify-center shrink-0">
            {displayArtwork ? (
              <img src={displayArtwork} alt="" className="w-full h-full object-cover" />
            ) : (
              <Music className="w-5 h-5 text-text-muted" />
            )}
          </div>

          <div className="min-w-0 flex-1 space-y-1.5">
            {/* Title + Artist */}
            <div className="flex items-baseline gap-2 min-w-0">
              <span className="text-[11px] font-mono text-text-secondary shrink-0">
                {isPlaying ? '▶' : '||'}
              </span>
              <span className="text-xs font-bold text-text-primary truncate">
                {displayTrack.title || displayTrack.filename || 'Unknown Title'}
              </span>
              <span className="text-[11px] italic text-text-secondary truncate">
                {displayTrack.artist || 'Unknown Artist'}
              </span>
            </div>

            {/* Compact Single-Deck Transport Bar (MIXO-inspired) */}
            <div className="flex flex-wrap items-center gap-1.5">
              {/* Circular Ring Play / Pause */}
              <button
                onClick={onTogglePlay}
                title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
                className={`w-7 h-7 rounded-full border-2 flex items-center justify-center transition-all ${
                  isPlaying
                    ? 'border-[#FF5E3A] bg-[#FF5E3A]/15 text-[#FF5E3A] shadow-[0_0_10px_rgba(255,94,58,0.3)]'
                    : 'border-[#FF5E3A] text-[#FF5E3A] hover:bg-[#FF5E3A]/15'
                }`}
              >
                {isPlaying ? (
                  <Pause className="w-3.5 h-3.5 fill-current" />
                ) : (
                  <Play className="w-3.5 h-3.5 ml-0.5 fill-current" />
                )}
              </button>

              <button
                onClick={previousTrack}
                title="Previous / Restart Track"
                className="w-7 h-7 rounded bg-[#222a35] hover:bg-[#2c3645] border border-border/50 text-text-primary flex items-center justify-center transition-colors"
              >
                <SkipBack className="w-3.5 h-3.5 fill-current" />
              </button>

              <button
                onClick={nextTrack}
                title="Next Track"
                className="w-7 h-7 rounded bg-[#222a35] hover:bg-[#2c3645] border border-border/50 text-text-primary flex items-center justify-center transition-colors"
              >
                <SkipForward className="w-3.5 h-3.5 fill-current" />
              </button>

              <button
                onClick={toggleShuffle}
                title={shuffle ? 'Shuffle ON' : 'Shuffle OFF'}
                className={`w-7 h-7 rounded border flex items-center justify-center transition-colors ${
                  shuffle
                    ? 'bg-brand-accent/20 border-brand-accent/60 text-brand-accent'
                    : 'bg-[#1c232d] border-border/50 text-text-muted hover:text-text-primary'
                }`}
              >
                <Shuffle className="w-3.5 h-3.5" />
              </button>

              {/* Beat Jump < [4] > */}
              <div className="flex items-center rounded bg-[#141a22] border border-border/60 overflow-hidden ml-1">
                <button
                  onClick={() => beatJump(-1, displayTrack?.bpm)}
                  title={`Jump back ${beatJumpBeats} beats`}
                  className="w-7 h-7 bg-[#222a35] hover:bg-[#2c3645] text-text-primary flex items-center justify-center transition-colors"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={cycleBeatJumpSize}
                  title="Click to cycle beat jump size (1 / 2 / 4 / 8 / 16)"
                  className="px-2.5 h-7 text-[11px] font-mono font-semibold text-text-primary hover:bg-[#222a35] transition-colors"
                >
                  {beatJumpBeats}
                </button>
                <button
                  onClick={() => beatJump(1, displayTrack?.bpm)}
                  title={`Jump forward ${beatJumpBeats} beats`}
                  className="w-7 h-7 bg-[#222a35] hover:bg-[#2c3645] text-text-primary flex items-center justify-center transition-colors"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Auto-Loop Controls: Halve / Active Toggle / Double */}
              <div className="flex items-center rounded bg-[#141a22] border border-border/60 overflow-hidden">
                <button
                  onClick={() => stepAutoLoopSize(-1)}
                  title="Halve loop length (/2)"
                  className="w-6 h-7 bg-[#222a35] hover:bg-[#2c3645] text-text-secondary hover:text-text-primary text-[11px] font-mono flex items-center justify-center transition-colors"
                >
                  ÷2
                </button>
                <button
                  onClick={handleToggleAutoLoop}
                  title={loopActive ? `Exit active ${autoLoopBeats}-beat loop` : `Activate ${autoLoopBeats}-beat loop (L)`}
                  className={`h-7 px-2.5 flex items-center gap-1.5 text-[11px] font-mono font-bold transition-colors ${
                    loopActive
                      ? 'bg-emerald-500 text-[#08121d] shadow-[0_0_10px_rgba(16,185,129,0.45)]'
                      : 'bg-[#222a35] hover:bg-[#2c3645] text-text-secondary hover:text-text-primary'
                  }`}
                >
                  <RotateCw className={`w-3 h-3 ${loopActive ? 'animate-spin' : ''}`} />
                  <span>{loopActive ? `LOOP ${autoLoopBeats}` : `${autoLoopBeats}B LOOP`}</span>
                </button>
                <button
                  onClick={() => stepAutoLoopSize(1)}
                  title="Double loop length (×2)"
                  className="w-6 h-7 bg-[#222a35] hover:bg-[#2c3645] text-text-secondary hover:text-text-primary text-[11px] font-mono flex items-center justify-center transition-colors"
                >
                  ×2
                </button>
              </div>

              {/* Track Info (i) */}
              <button
                onClick={() => setShowInfoCard((v) => !v)}
                title="Track Details & DSP Analysis"
                className={`w-7 h-7 rounded border flex items-center justify-center transition-colors ${
                  showInfoCard
                    ? 'bg-brand-sky/20 border-brand-sky text-brand-sky'
                    : 'bg-[#222a35] hover:bg-[#2c3645] border-border/50 text-text-secondary hover:text-text-primary'
                }`}
              >
                <Info className="w-3.5 h-3.5" />
              </button>

              {/* Eject Track */}
              <button
                onClick={unloadTrack}
                title="Eject Track from Deck"
                className="w-7 h-7 rounded bg-[#222a35] hover:bg-red-500/20 border border-border/50 text-text-secondary hover:text-red-300 flex items-center justify-center transition-colors"
              >
                <EjectIcon className="w-3.5 h-3.5" />
              </button>

              {/* Inline Volume Slider */}
              <div className="flex items-center gap-1.5 pl-1.5">
                <button
                  onClick={toggleMute}
                  title={isMuted ? 'Unmute' : 'Mute'}
                  className="text-text-secondary hover:text-text-primary"
                >
                  {isMuted || volume === 0 ? (
                    <VolumeX className="w-3.5 h-3.5 text-red-400" />
                  ) : (
                    <Volume2 className="w-3.5 h-3.5" />
                  )}
                </button>
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.02"
                  value={isMuted ? 0 : volume}
                  onChange={(e) => setVolume(parseFloat(e.target.value))}
                  className="w-20 accent-[#e8e8e8] cursor-pointer"
                  title={`Volume: ${Math.round((isMuted ? 0 : volume) * 100)}%`}
                />
              </div>
            </div>
          </div>
        </div>

        {/* Right: Segmented Star Rating + BPM + Key + Layout Menu */}
        <div className="flex items-stretch rounded border border-border/80 bg-[#1e2631] divide-x divide-border/70 shrink-0 self-start">
          {/* Interactive 5-Star Rating */}
          <div className="flex items-center gap-0.5 px-2.5 h-8" title="Click to rate track">
            {[1, 2, 3, 4, 5].map((star) => (
              <button
                key={star}
                onClick={() => onUpdateTrack?.({ rating: rating === star ? 0 : star })}
                className="p-0.5 text-text-muted hover:text-brand-accent transition-colors"
              >
                <Star
                  className={`w-3.5 h-3.5 ${
                    star <= rating ? 'fill-brand-accent text-brand-accent' : 'text-text-muted'
                  }`}
                />
              </button>
            ))}
          </div>

          {/* BPM Pill (click runs/refreshes DSP analysis) */}
          <button
            onClick={onAnalyze}
            disabled={isAnalyzingDisplay}
            className="px-3 h-8 text-xs font-mono font-semibold text-text-primary hover:bg-[#273140] transition-colors flex items-center gap-1.5"
            title="Click to run/refresh DSP BPM, Key & Energy analysis"
          >
            {isAnalyzingDisplay && <Loader2 className="w-3 h-3 animate-spin text-brand-sky" />}
            <span>{displayTrack.bpm ? `${Math.round(Number(displayTrack.bpm) * 10) / 10} BPM` : '-- BPM'}</span>
          </button>

          {/* Musical Key Pill */}
          <div
            className="px-3 h-8 text-xs font-mono font-semibold flex items-center justify-center min-w-[68px] text-text-primary"
            title="Musical Key"
          >
            {displayTrack.key || <span className="text-text-muted font-normal">no key</span>}
          </div>

          {/* Layout & Waveform Color Dropdown */}
          <div className="relative" ref={layoutRef}>
            <button
              onClick={() => setShowLayoutMenu((v) => !v)}
              className="px-3 h-8 text-xs font-medium text-text-primary hover:bg-[#273140] flex items-center gap-1.5 transition-colors bg-[#151b23]"
              title="Waveform Color & Deck Layout Options"
            >
              <ChevronDown className="w-3 h-3 text-text-muted" />
              <span>Layout</span>
            </button>

            {showLayoutMenu && (
              <div className="absolute right-0 top-9 z-50 w-64 bg-background-secondary border border-border rounded-lg shadow-2xl p-3 space-y-3 text-xs">
                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-text-muted mb-1.5">
                    Waveform Color Mode
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {WAVEFORM_COLOR_MODES.map((m) => (
                      <button
                        key={m.id}
                        onClick={() => setWaveformColorMode(m.id)}
                        className={`py-1.5 rounded font-semibold text-[11px] border transition-colors ${
                          waveformColorMode === m.id
                            ? 'bg-brand-accent text-brand-primary border-brand-accent'
                            : 'bg-background-primary border-border text-text-secondary hover:text-text-primary'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="pt-2 border-t border-border/60 flex items-center justify-between">
                  <span className="text-text-secondary">Tempo, Key-Lock & Output</span>
                  <button
                    onClick={onToggleMixerStrip}
                    className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                      showMixerStrip ? 'bg-brand-sky text-brand-primary' : 'bg-background-tertiary text-text-secondary'
                    }`}
                  >
                    {showMixerStrip ? 'Shown' : 'Hidden'}
                  </button>
                </div>

                <div className="pt-2 border-t border-border/60">
                  <button
                    onClick={() => {
                      setShowLayoutMenu(false)
                      onAnalyze?.()
                    }}
                    disabled={isAnalyzingDisplay}
                    className="w-full py-1.5 rounded bg-brand-accent-dim hover:bg-brand-accent text-brand-accent hover:text-brand-primary border border-brand-accent/40 font-semibold flex items-center justify-center gap-1.5 transition-colors"
                  >
                    {isAnalyzingDisplay ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                    <span>{isAnalyzingDisplay ? 'Analysing Track...' : 'Analyse Track DSP'}</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Expandable Track Metadata & Audio Details Bar (toggled via Info button) */}
      {showInfoCard && (
        <div className="mt-2 pt-2 border-t border-border/60 flex flex-wrap items-center justify-between gap-2 text-[11px] text-text-secondary">
          <div className="flex flex-wrap items-center gap-3 min-w-0">
            {displayTrack.album && <span>Album: <strong className="text-text-primary">{displayTrack.album}</strong></span>}
            {displayTrack.genre && <span>Genre: <strong className="text-text-primary">{displayTrack.genre}</strong></span>}
            {displayTrack.energy && (
              <span>Energy: <strong className="text-emerald-300">E{displayTrack.energy}</strong>{displayTrack.loudness !== undefined && displayTrack.loudness !== null ? ` (${displayTrack.loudness} dB)` : ''}</span>
            )}
            {displayTrack.path && (
              <span className="font-mono text-[10px] text-text-muted truncate max-w-md" title={displayTrack.path}>
                {displayTrack.path}
              </span>
            )}
          </div>
          <button
            onClick={onAnalyze}
            disabled={isAnalyzingDisplay}
            className="flex items-center gap-1 px-2.5 py-1 rounded bg-brand-accent-dim hover:bg-brand-accent text-brand-accent hover:text-brand-primary text-[10px] font-semibold transition-colors"
          >
            {isAnalyzingDisplay ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}
            <span>{isAnalyzingDisplay ? 'Analysing...' : 'Analyse Track'}</span>
          </button>
        </div>
      )}
    </div>
  )
}

function AdvancedMixerStrip({ displayTrack }) {
  const stop = usePlayerStore((s) => s.stop)
  const repeat = usePlayerStore((s) => s.repeat)
  const toggleRepeat = usePlayerStore((s) => s.toggleRepeat)
  const trackGain = usePlayerStore((s) => s.trackGain)
  const setTrackGain = usePlayerStore((s) => s.setTrackGain)
  const playbackRate = usePlayerStore((s) => s.playbackRate)
  const setPlaybackRate = usePlayerStore((s) => s.setPlaybackRate)
  const resetPlaybackRate = usePlayerStore((s) => s.resetPlaybackRate)
  const preservesPitch = usePlayerStore((s) => s.preservesPitch)
  const toggleKeyLock = usePlayerStore((s) => s.toggleKeyLock)
  const outputDeviceId = usePlayerStore((s) => s.outputDeviceId)
  const availableOutputDevices = usePlayerStore((s) => s.availableOutputDevices)
  const setOutputDevice = usePlayerStore((s) => s.setOutputDevice)
  const loopIn = usePlayerStore((s) => s.loopIn)
  const loopOut = usePlayerStore((s) => s.loopOut)
  const loopActive = usePlayerStore((s) => s.loopActive)
  const setLoopIn = usePlayerStore((s) => s.setLoopIn)
  const setLoopOut = usePlayerStore((s) => s.setLoopOut)
  const setAutoLoop = usePlayerStore((s) => s.setAutoLoop)
  const toggleLoop = usePlayerStore((s) => s.toggleLoop)
  const clearLoop = usePlayerStore((s) => s.clearLoop)

  const pitchPct = ((playbackRate - 1) * 100).toFixed(1)
  const effectiveBpm = displayTrack?.bpm ? (Number(displayTrack.bpm) * playbackRate).toFixed(1) : null

  const handleOutputChange = async (e) => {
    try {
      await setOutputDevice(e.target.value)
    } catch (err) {
      toast.error(err?.message || 'Could not switch audio output device')
    }
  }

  return (
    <div className="px-3 py-1.5 bg-[#121820] border-b border-border/70 flex flex-wrap items-center justify-between gap-2 text-xs">
      <div className="flex items-center gap-1.5">
        <button
          onClick={stop}
          title="Stop & Return to Start"
          className="px-2 py-1 flex items-center gap-1 bg-background-tertiary hover:bg-background-elevated rounded text-[10px] text-text-secondary hover:text-red-400 transition-colors"
        >
          <Square className="w-2.5 h-2.5 fill-current" />
          <span>Stop</span>
        </button>
        <button
          onClick={toggleRepeat}
          title={`Repeat: ${repeat}`}
          className={`px-2 py-1 flex items-center gap-1 rounded text-[10px] transition-colors ${
            repeat !== 'none'
              ? 'bg-brand-accent-dim text-brand-accent border border-brand-accent/40'
              : 'bg-background-tertiary hover:bg-background-elevated text-text-secondary hover:text-text-primary'
          }`}
        >
          {repeat === 'one' ? <Repeat1 className="w-3 h-3" /> : <Repeat className="w-3 h-3" />}
          <span className="capitalize">{repeat}</span>
        </button>

        {/* Manual Loop In/Out */}
        <div className="flex items-center gap-1 bg-background-primary/70 border border-border/70 rounded px-1.5 py-0.5 ml-1">
          <span className="text-[9px] font-mono text-text-muted uppercase mr-0.5">Loop</span>
          <button
            onClick={() => setLoopIn()}
            className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold ${
              loopIn !== null ? 'bg-brand-sky/20 text-brand-sky' : 'text-text-secondary hover:text-text-primary'
            }`}
          >
            IN
          </button>
          <button
            onClick={() => setLoopOut()}
            className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold ${
              loopOut !== null ? 'bg-emerald-500/20 text-emerald-300' : 'text-text-secondary hover:text-text-primary'
            }`}
          >
            OUT
          </button>
          <button
            onClick={() => setAutoLoop(4, displayTrack?.bpm)}
            className="px-1.5 py-0.5 rounded text-[10px] font-mono text-brand-accent hover:bg-brand-accent-dim"
          >
            4B
          </button>
          {loopIn !== null && loopOut !== null && (
            <>
              <button
                onClick={toggleLoop}
                className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold ${
                  loopActive ? 'bg-emerald-500 text-black' : 'bg-background-tertiary text-text-secondary'
                }`}
              >
                {loopActive ? 'ON' : 'OFF'}
              </button>
              <button onClick={clearLoop} className="p-0.5 text-text-muted hover:text-red-400">
                <X className="w-3 h-3" />
              </button>
            </>
          )}
        </div>
      </div>

      {/* Pitch / Tempo & Key Lock */}
      <div className="flex items-center gap-2 bg-background-primary/70 border border-border/70 rounded px-2 py-0.5">
        <span className="text-[9px] font-mono text-text-muted uppercase">Tempo</span>
        <input
          type="range"
          min="0.84"
          max="1.16"
          step="0.005"
          value={playbackRate}
          onChange={(e) => setPlaybackRate(parseFloat(e.target.value))}
          className="w-20 accent-[#FAE1AF] cursor-pointer"
        />
        <span className="text-[10px] font-mono text-brand-accent w-12 text-right">
          {Number(pitchPct) >= 0 ? `+${pitchPct}` : pitchPct}%
        </span>
        {effectiveBpm && Math.abs(playbackRate - 1) > 0.001 && (
          <span className="text-[10px] font-mono text-brand-sky">{effectiveBpm}</span>
        )}
        <button onClick={resetPlaybackRate} title="Reset Tempo" className="text-text-muted hover:text-text-primary p-0.5">
          <RotateCcw className="w-3 h-3" />
        </button>
        <button
          onClick={toggleKeyLock}
          className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-semibold flex items-center gap-1 ${
            preservesPitch ? 'bg-brand-sky-dim text-brand-sky' : 'text-text-muted hover:text-text-primary'
          }`}
        >
          {preservesPitch ? <Lock className="w-2.5 h-2.5" /> : <Unlock className="w-2.5 h-2.5" />}
          <span>KEY</span>
        </button>
      </div>

      {/* Trim Gain & Audio Output */}
      <div className="flex items-center gap-2">
        <span className="text-[9px] font-mono text-text-muted uppercase">Gain</span>
        <input
          type="range"
          min="0.25"
          max="1.25"
          step="0.05"
          value={trackGain}
          onChange={(e) => setTrackGain(parseFloat(e.target.value))}
          className="w-14 accent-[#95CDFB] cursor-pointer"
        />
        {availableOutputDevices.length > 0 && (
          <div className="flex items-center gap-1 bg-background-primary border border-border rounded px-1.5 py-0.5 max-w-[160px]">
            <Headphones className="w-3 h-3 text-brand-sky shrink-0" />
            <select
              value={outputDeviceId}
              onChange={handleOutputChange}
              className="bg-transparent text-[10px] text-text-secondary focus:outline-none truncate max-w-[130px] cursor-pointer"
            >
              {availableOutputDevices.map((dev) => (
                <option key={dev.deviceId} value={dev.deviceId} className="bg-background-secondary text-text-primary">
                  {dev.label}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
    </div>
  )
}

function CuePointStrip({ track, cues = [], onCuesChange }) {
  const createCuePoint = useLibraryStore((s) => s.createCuePoint)
  const deleteCuePoint = useLibraryStore((s) => s.deleteCuePoint)
  const createLoopPoint = useLibraryStore((s) => s.createLoopPoint)
  const deleteLoopPoint = useLibraryStore((s) => s.deleteLoopPoint)

  const [cueMode, setCueMode] = useState('hot') // 'hot' | 'memory' | 'loops'
  const [padBank, setPadBank] = useState('1-8') // '1-8' | '9-16'

  const seek = usePlayerStore((s) => s.seek)
  const playTrack = usePlayerStore((s) => s.playTrack)
  const loopIn = usePlayerStore((s) => s.loopIn)
  const loopOut = usePlayerStore((s) => s.loopOut)
  const loopActive = usePlayerStore((s) => s.loopActive)

  const savedLoops = Array.isArray(track?.loops) ? track.loops : []
  const filteredCues = cues.filter((c) => (cueMode === 'memory' ? c.kind === 'memory' : c.kind !== 'memory'))
  const bankOffset = padBank === '1-8' ? 0 : 8

  const padColors = ['#FF5E3A', '#F59E0B', '#22C55E', '#38BDF8', '#A855F7', '#EC4899', '#FAE1AF', '#95CDFB']

  const formatCueTime = (sec) => {
    const s = Math.max(0, Math.floor(Number(sec) || 0))
    return `${Math.floor(s / 60)}:${(s % 60).toString().padStart(2, '0')}`
  }

  const getLivePlayheadSeconds = () => {
    const state = usePlayerStore.getState()
    if (String(state.currentTrack?.id) !== String(track?.id)) return 0
    const el = state.audioEl
    return el && Number.isFinite(el.currentTime) ? el.currentTime : (state.currentTime || 0)
  }

  const handleJumpToCue = (cue) => {
    const pos = Number(cue.position) || 0
    const curId = usePlayerStore.getState().currentTrack?.id
    if (String(curId) !== String(track?.id)) {
      playTrack(track, null, pos)
    } else {
      seek(pos)
    }
  }

  const handleSetPadCue = async (slotNum) => {
    if (!track?.id) return
    const pos = getLivePlayheadSeconds()
    const kind = cueMode === 'memory' ? 'memory' : 'hot'
    const label = kind === 'memory' ? `MEM ${slotNum}` : `CUE ${slotNum}`
    const cue = await createCuePoint(track.id, {
      name: label,
      position: pos,
      kind,
      slot: slotNum,
      color: kind === 'memory' ? '#95CDFB' : padColors[(slotNum - 1) % padColors.length],
    })
    onCuesChange?.([...cues, cue])
  }

  const handleDeleteCue = async (e, id) => {
    e.stopPropagation()
    await deleteCuePoint(id, track?.id)
    onCuesChange?.(cues.filter((c) => c.id !== id))
  }

  const handleJumpToLoop = (loop) => {
    const start = Number(loop.start_position ?? loop.start ?? 0)
    const end = Number(loop.end_position ?? loop.end ?? 0)
    const curId = usePlayerStore.getState().currentTrack?.id
    if (String(curId) !== String(track?.id)) {
      playTrack(track, null, start)
    } else {
      seek(start)
    }
    if (end > start) {
      usePlayerStore.setState({ loopIn: start, loopOut: end, loopActive: true })
    }
  }

  const handleSaveActiveLoop = async () => {
    if (loopIn === null || loopOut === null || loopOut <= loopIn) return
    await createLoopPoint(track.id, {
      name: `Loop ${savedLoops.length + 1}`,
      start_position: loopIn,
      end_position: loopOut,
      color: '#22C55E',
    })
    toast.success('Loop saved to track')
  }

  useEffect(() => {
    const onTriggerHotCue = (e) => {
      if (!track?.id) return
      const keyNum = Number(e.detail)
      if (!Number.isFinite(keyNum) || keyNum < 1 || keyNum > 8) return
      const slotNum = bankOffset + keyNum
      const existing = filteredCues.find((c) => Number(c.slot) === slotNum) || filteredCues[slotNum - 1]
      if (existing) {
        handleJumpToCue(existing)
      } else {
        handleSetPadCue(slotNum)
      }
    }
    window.addEventListener('trigger-hot-cue', onTriggerHotCue)
    return () => window.removeEventListener('trigger-hot-cue', onTriggerHotCue)
  }, [track?.id, bankOffset, filteredCues])

  return (
    <div className="px-2 py-1.5 bg-[#131a23] border-b border-border flex items-center gap-1.5 select-none">
      {/* Left: Cues Selector + 1-8 / 9-16 Bank Toggle */}
      <div className="flex items-center gap-1 shrink-0">
        <select
          value={cueMode}
          onChange={(e) => setCueMode(e.target.value)}
          className="h-8 px-2 rounded bg-[#18202b] border border-border/80 text-[11px] font-medium text-text-primary focus:outline-none cursor-pointer"
          title="Cue / Loop View"
        >
          <option value="hot">Cues</option>
          <option value="memory">Memory</option>
          <option value="loops">Loops</option>
        </select>

        {cueMode !== 'loops' && (
          <div className="flex flex-col border border-border/80 rounded overflow-hidden bg-[#18202b] h-8 w-8">
            <button
              onClick={() => setPadBank('1-8')}
              className={`flex-1 text-[9px] font-mono leading-none ${
                padBank === '1-8' ? 'text-[#FF5E3A] font-bold bg-[#212a38]' : 'text-text-muted hover:text-text-primary'
              }`}
            >
              1-8
            </button>
            <button
              onClick={() => setPadBank('9-16')}
              className={`flex-1 text-[9px] font-mono leading-none border-t border-border/60 ${
                padBank === '9-16' ? 'text-[#FF5E3A] font-bold bg-[#212a38]' : 'text-text-muted hover:text-text-primary'
              }`}
            >
              9-16
            </button>
          </div>
        )}
      </div>

      {/* 8-Pad Performance Bar */}
      {cueMode === 'loops' ? (
        <div className="flex-1 grid grid-cols-8 gap-1.5 h-8">
          {Array.from({ length: 8 }, (_, idx) => {
            const loop = savedLoops[idx]
            if (loop) {
              return (
                <div
                  key={loop.id}
                  onClick={() => handleJumpToLoop(loop)}
                  className="group relative h-8 px-2 rounded bg-[#1a222d] hover:bg-[#232e3d] border border-emerald-500/50 cursor-pointer flex items-center justify-between text-[10px]"
                  title={`${loop.name || 'Loop'}: ${formatCueTime(loop.start_position ?? loop.start)} - ${formatCueTime(loop.end_position ?? loop.end)}`}
                >
                  <span className="truncate font-semibold text-emerald-300">{loop.name || `L${idx + 1}`}</span>
                  <button
                    onClick={(e) => {
                      e.stopPropagation()
                      deleteLoopPoint(loop.id, track?.id)
                    }}
                    className="opacity-0 group-hover:opacity-100 text-text-muted hover:text-red-400"
                  >
                    <X className="w-2.5 h-2.5" />
                  </button>
                </div>
              )
            }
            return (
              <button
                key={`empty-loop-${idx}`}
                onClick={handleSaveActiveLoop}
                disabled={!loopActive || loopIn === null || loopOut === null}
                title={loopActive ? 'Save active loop to pad' : 'Engage a loop first to save'}
                className="h-8 rounded bg-[#181f29] border border-border/70 text-text-muted hover:text-text-primary hover:border-border disabled:opacity-50 flex items-center justify-center"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            )
          })}
        </div>
      ) : (
        <div className="flex-1 grid grid-cols-8 gap-1.5 h-8">
          {Array.from({ length: 8 }, (_, idx) => {
            const slotNum = bankOffset + idx + 1
            const cue = filteredCues.find((c) => Number(c.slot) === slotNum) || filteredCues[bankOffset + idx]
            if (cue) {
              const color = cue.color || padColors[(slotNum - 1) % padColors.length]
              return (
                <div
                  key={cue.id}
                  onClick={() => handleJumpToCue(cue)}
                  style={{ borderTopColor: color }}
                  className="group relative h-8 px-2 rounded bg-[#1b232e] hover:bg-[#253040] border border-border/70 border-t-2 cursor-pointer flex items-center justify-between gap-1 overflow-hidden transition-colors"
                  title={`${cue.name} @ ${formatCueTime(cue.position)} (Click to jump)`}
                >
                  <div className="min-w-0 leading-tight">
                    <div className="text-[10px] font-semibold text-text-primary truncate">{cue.name}</div>
                    <div className="text-[9px] font-mono text-text-muted">{formatCueTime(cue.position)}</div>
                  </div>
                  <button
                    onClick={(e) => handleDeleteCue(e, cue.id)}
                    className="opacity-0 group-hover:opacity-100 text-text-muted hover:text-red-400 shrink-0"
                    title="Delete cue"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              )
            }
            return (
              <button
                key={`pad-${slotNum}`}
                onClick={() => handleSetPadCue(slotNum)}
                className="h-8 rounded bg-[#181f28] hover:bg-[#222c38] border border-border/70 text-text-muted hover:text-text-primary flex items-center justify-center transition-colors"
                title={`Set ${cueMode === 'memory' ? 'Memory' : 'Hot'} Cue ${slotNum} at playhead`}
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

function CollectionHealthPanel({ onClose }) {
  const health = useLibraryStore((state) => state.getCollectionHealth())

  const formatDuration = (seconds) => {
    if (!seconds) return '0:00'
    const hrs = Math.floor(seconds / 3600)
    const mins = Math.floor((seconds % 3600) / 60)
    return hrs > 0 ? `${hrs}h ${mins}m` : `${mins}m`
  }

  const statCards = [
    { label: 'Total Tracks', value: health.totalTracks, icon: Music, color: 'text-brand-tertiary' },
    { label: 'Unanalyzed', value: health.unanalyzed, icon: AlertTriangle, color: 'text-yellow-400', warn: health.unanalyzed > 0 },
    { label: 'Missing Artwork', value: health.missingArtwork, icon: ImageOff, color: 'text-orange-400', warn: health.missingArtwork > 0 },
    { label: 'Duplicates', value: health.duplicates, icon: Activity, color: 'text-red-400', warn: health.duplicates > 0 },
  ]

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4 sm:p-8 backdrop-blur-xs">
      <div className="bg-background-secondary border border-border rounded-xl w-full max-w-2xl max-h-[85vh] overflow-auto shadow-2xl animate-fade-in">
        <div className="flex items-center justify-between px-6 py-4 border-b border-border">
          <div className="flex items-center gap-2">
            <Activity className="w-5 h-5 text-brand-accent" />
            <h2 className="text-base font-semibold text-text-primary">Collection Health Dashboard</h2>
          </div>
          <button onClick={onClose} className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-background-tertiary text-text-muted hover:text-text-primary transition-colors">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-6">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {statCards.map((card) => {
              const Icon = card.icon
              return (
                <div key={card.label} className={`bg-background-primary border border-border rounded-lg p-3 ${card.warn ? 'border-red-500/30' : ''}`}>
                  <div className="flex items-center gap-2 mb-2">
                    <Icon className={`w-4 h-4 ${card.color}`} />
                    <span className="text-[11px] text-text-muted">{card.label}</span>
                  </div>
                  <div className={`text-2xl font-bold ${card.warn ? card.color : 'text-text-primary'}`}>
                    {card.value}
                  </div>
                </div>
              )
            })}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="bg-background-primary border border-border rounded-lg p-3">
              <div className="text-[11px] text-text-muted mb-1">Total Collection Duration</div>
              <div className="text-xl font-bold text-text-primary">{formatDuration(health.totalDuration)}</div>
            </div>
            <div className="bg-background-primary border border-border rounded-lg p-3">
              <div className="text-[11px] text-text-muted mb-1">Average Tempo</div>
              <div className="text-xl font-bold text-brand-accent">
                {health.avgBpm ? `${Math.round(health.avgBpm)} BPM` : '--'}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

export default function LibraryView({
  activeSubItem,
  showHealthPanel,
  onCloseHealth,
  externalExportRequest,
  onConsumeExportRequest,
}) {
  const [selectedTrack, setSelectedTrack] = useState(null)
  const [currentPlaylist, setCurrentPlaylist] = useState(null)
  const [isLoadingPlaylist, setIsLoadingPlaylist] = useState(false)
  const [trackCues, setTrackCues] = useState([])
  const searchInputRef = useRef(null)

  // Export to USB Modal State
  const [exportModalOpen, setExportModalOpen] = useState(false)
  const [exportModalTracks, setExportModalTracks] = useState([])
  const [exportModalPlaylist, setExportModalPlaylist] = useState(null)
  const [exportModalDevice, setExportModalDevice] = useState(null)
  const [showMixerStrip, setShowMixerStrip] = useState(false)

  // Active Transfer Job
  const [activeTransferJob, setActiveTransferJob] = useState(null)

  const {
    tracks,
    fetchTracks,
    updateTrack,
    getFilteredTracks,
    viewMode,
    fetchPlaylistTracks,
    fetchCuePoints,
    connectedDevices,
    activeDevice,
    deviceTracks,
    devicePlaylists,
    activeDevicePlaylistId,
    selectDevicePlaylist,
    importLocalFromUsb,
    ejectConnectedDevice,
    analyzeTrack,
    analyzingTrackIds,
    enqueueAnalysis,
    analysisFailures,
    retryFailedAnalysis,
    autoAnalyzeOnImport,
    setAutoAnalyzeOnImport,
    sortBy,
    sortOrder,
    searchQuery,
    setSearchQuery,
    reorderPlaylistTracks,
    activeTransferJob: storeTransferJob,
  } = useLibraryStore()

  const [localSearchInput, setLocalSearchInput] = useState(searchQuery || '')
  useEffect(() => {
    const timer = setTimeout(() => {
      if ((searchQuery || '') !== localSearchInput) {
        setSearchQuery(localSearchInput)
      }
    }, 150)
    return () => clearTimeout(timer)
  }, [localSearchInput, searchQuery, setSearchQuery])

  const currentTrack = usePlayerStore((s) => s.currentTrack)
  const isPlaying = usePlayerStore((s) => s.isPlaying)
  const playTrack = usePlayerStore((s) => s.playTrack)
  const togglePlay = usePlayerStore((s) => s.togglePlay)

  const isPlaylistView = activeSubItem?.startsWith('playlist-')
  const playlistId = isPlaylistView ? activeSubItem.replace('playlist-', '') : null
  const isDeviceView = activeSubItem?.startsWith('device-')

  useEffect(() => {
    fetchTracks()
  }, [fetchTracks])

  useEffect(() => {
    if (isPlaylistView && playlistId) {
      let active = true
      setIsLoadingPlaylist(true)
      fetchPlaylistTracks(playlistId).then((pl) => {
        if (!active) return
        setCurrentPlaylist(pl)
        setIsLoadingPlaylist(false)
      }).catch(() => {
        if (active) setIsLoadingPlaylist(false)
      })
      return () => { active = false }
    } else {
      setCurrentPlaylist(null)
      setIsLoadingPlaylist(false)
    }
  }, [isPlaylistView, playlistId, fetchPlaylistTracks])

  useEffect(() => {
    const onFocusSearch = () => {
      searchInputRef.current?.focus()
    }
    window.addEventListener('focus-library-search', onFocusSearch)
    return () => window.removeEventListener('focus-library-search', onFocusSearch)
  }, [])

  // Always resolve the freshest version of the selected/playing track from the store (local library OR USB)
  const rawDisplay = selectedTrack || currentTrack
  const displayTrack = rawDisplay
    ? (tracks.find((t) => String(t.id) === String(rawDisplay.id)) ||
      (deviceTracks || []).find((t) => String(t.id) === String(rawDisplay.id)) ||
      rawDisplay)
    : null
  const isAnalyzingDisplay = displayTrack ? analyzingTrackIds?.has(displayTrack.id) : false

  // Fetch cues whenever displayTrack changes
  useEffect(() => {
    if (displayTrack?.id) {
      fetchCuePoints(displayTrack.id).then((cues) => {
        setTrackCues(Array.isArray(cues) ? cues : [])
      })
    } else {
      setTrackCues([])
    }
  }, [displayTrack?.id, fetchCuePoints])

  const activeDevicePlaylist = useMemo(() => {
    if (!isDeviceView || !activeDevicePlaylistId) return null
    return (devicePlaylists || []).find((pl) => String(pl.id) === String(activeDevicePlaylistId)) || null
  }, [isDeviceView, activeDevicePlaylistId, devicePlaylists])

  const activeDeviceTracks = useMemo(() => {
    if (!isDeviceView) return []
    if (!activeDevicePlaylist) return sortTrackList(deviceTracks, sortBy, sortOrder)
    const byId = new Map((deviceTracks || []).map((t) => [String(t.id), t]))
    const ordered = (activeDevicePlaylist.trackIds || []).map((id) => byId.get(String(id))).filter(Boolean)
    return sortBy === 'dateAdded' ? ordered : sortTrackList(ordered, sortBy, sortOrder)
  }, [isDeviceView, activeDevicePlaylist, deviceTracks, sortBy, sortOrder])

  const filteredTracks = useMemo(() => {
    if (isDeviceView) {
      return activeDeviceTracks
    }
    if (isPlaylistView) {
      return sortBy === 'dateAdded' ? (currentPlaylist?.tracks || []) : sortTrackList(currentPlaylist?.tracks || [], sortBy, sortOrder)
    }
    const base = getFilteredTracks()
    if (activeSubItem === 'favorites') {
      return base.filter((t) => (t.rating || 0) >= 4 || Boolean(t.is_favorite))
    }
    if (activeSubItem === 'recently-played') {
      return base
        .filter((t) => Boolean(t.last_played_at) || (Number(t.play_count) || 0) > 0)
        .sort((a, b) => new Date(b.last_played_at || 0) - new Date(a.last_played_at || 0))
    }
    if (activeSubItem === 'recently-added') {
      const weekAgo = new Date()
      weekAgo.setDate(weekAgo.getDate() - 7)
      return base.filter((t) => new Date(t.createdAt || t.created_at || 0) > weekAgo)
    }
    return base
  }, [
    isDeviceView,
    activeDeviceTracks,
    sortBy,
    sortOrder,
    isPlaylistView,
    currentPlaylist,
    getFilteredTracks,
    tracks,
    searchQuery,
    activeSubItem,
  ])

  useEffect(() => {
    if (!externalExportRequest) return
    setExportModalTracks(externalExportRequest.tracks?.length ? externalExportRequest.tracks : filteredTracks)
    setExportModalPlaylist(externalExportRequest.playlist || null)
    setExportModalDevice(externalExportRequest.device || null)
    setExportModalOpen(true)
    onConsumeExportRequest?.()
  }, [externalExportRequest, filteredTracks, onConsumeExportRequest])

  if (activeSubItem === 'missing-tracks') {
    return (
      <div className="h-full flex bg-background-primary relative overflow-hidden">
        <div className="flex-1 min-w-0 h-full overflow-hidden">
          {showHealthPanel && <CollectionHealthPanel onClose={onCloseHealth} />}
          <SubscriptionGate featureName="Smart File Relinker (Tools)">
            <MissingTracks />
          </SubscriptionGate>
        </div>
      </div>
    )
  }

  if (activeSubItem === 'duplicates') {
    return (
      <div className="h-full flex bg-background-primary relative overflow-hidden">
        <div className="flex-1 min-w-0 h-full overflow-auto">
          {showHealthPanel && <CollectionHealthPanel onClose={onCloseHealth} />}
          <SubscriptionGate featureName="Duplicate Merger (Tools)">
            <DuplicateFinder />
          </SubscriptionGate>
        </div>
      </div>
    )
  }

  const triggerAutoAnalyzeIfNeeded = (track) => {
    if (!track || !autoAnalyzeOnImport || isDeviceView) return
    if (needsDspAnalysis(track) && !analyzingTrackIds?.has(track.id)) {
      enqueueAnalysis([track.id], { force: false }).catch(() => {})
    }
  }

  const handleSelectTrack = (track) => {
    setSelectedTrack(track)
    triggerAutoAnalyzeIfNeeded(track)
  }

  const handlePlayTrack = (track) => {
    setSelectedTrack(track)
    playTrack(track, filteredTracks)
    triggerAutoAnalyzeIfNeeded(track)
  }

  const handleAnalyzeDisplayTrack = async () => {
    if (!displayTrack) return
    try {
      const updated = await analyzeTrack(displayTrack.id)
      if (updated) {
        setSelectedTrack(updated)
        toast.success(`Analyzed: ${updated.bpm ? `${updated.bpm} BPM` : '--'} · ${updated.key || '--'}`)
      }
    } catch (err) {
      toast.error(err.message || 'Audio analysis failed')
    }
  }

  const handleAnalyzeAllVisible = () => {
    if (!filteredTracks.length) return
    const unanalyzedIds = filteredTracks.filter((t) => !t.bpm || !t.key || !t.waveform_data).map((t) => t.id)
    const ids = unanalyzedIds.length > 0 ? unanalyzedIds : filteredTracks.map((t) => t.id)
    enqueueAnalysis(ids, { force: unanalyzedIds.length === 0 })
    toast.success(`Queued ${ids.length} track(s) for background DSP analysis`)
  }

  // Open Export to USB modal
  const handleTriggerExport = (tracksToExport, targetDevice = null) => {
    setExportModalTracks(tracksToExport || filteredTracks)
    setExportModalPlaylist(currentPlaylist)
    setExportModalDevice(targetDevice)
    setExportModalOpen(true)
  }

  const handleImportAllFromDevice = async () => {
    const sourceTracks = activeDevicePlaylist ? activeDeviceTracks : deviceTracks
    const paths = sourceTracks.map((t) => t.path).filter(Boolean)
    if (!paths.length) return
    toast.promise(
      importLocalFromUsb(paths, true),
      {
        loading: `Importing ${paths.length} tracks into local library...`,
        success: `Successfully imported ${paths.length} tracks!`,
        error: 'Import failed',
      }
    )
  }

  const handleEjectDevice = async () => {
    if (!activeDevice) return
    if (!window.confirm(`Safely eject "${activeDevice.name}"?`)) return
    try {
      await ejectConnectedDevice(activeDevice.id)
      toast.success(`${activeDevice.name} ejected safely`)
    } catch {
      toast.error('Failed to eject device')
    }
  }

  const detectedFormats = activeDevice?.library?.detected || []
  const displayArtwork = resolveArtworkUrl(displayTrack?.artwork)

  return (
    <div className="h-full w-full min-w-0 flex bg-background-primary relative overflow-x-hidden overflow-y-hidden">
      <div className="flex-1 flex flex-col min-w-0 overflow-x-hidden">
        {showHealthPanel && <CollectionHealthPanel onClose={onCloseHealth} />}

        {/* Selected Track Preview Banner & Single-Deck Waveform Console */}
        {displayTrack && (
          <div className="shrink-0">
            <DeckHeaderBar
              displayTrack={displayTrack}
              displayArtwork={displayArtwork}
              isPlaying={isPlaying && currentTrack?.id === displayTrack?.id}
              isAnalyzingDisplay={isAnalyzingDisplay}
              onTogglePlay={() => {
                if (currentTrack?.id === displayTrack?.id) togglePlay()
                else handlePlayTrack(displayTrack)
              }}
              onAnalyze={handleAnalyzeDisplayTrack}
              onUpdateTrack={(updates) => updateTrack(displayTrack.id, updates)}
              showMixerStrip={showMixerStrip}
              onToggleMixerStrip={() => setShowMixerStrip((v) => !v)}
            />

            {showMixerStrip && <AdvancedMixerStrip displayTrack={displayTrack} />}

            <InteractiveWaveform
              track={displayTrack}
              cues={trackCues}
              onUpdateBeatgrid={(updates) => updateTrack(displayTrack.id, updates)}
            />

            <CuePointStrip
              track={displayTrack}
              cues={trackCues}
              onCuesChange={setTrackCues}
            />
          </div>
        )}

        {/* Isolated Background Analysis Queue Status Bar */}
        <AnalysisProgressLeaf />
        {analysisFailures.length > 0 && (
          <div className="px-4 py-1.5 bg-brand-secondary border-b border-border flex items-center justify-between text-[11px] gap-3">
            <span className="text-amber-300 font-mono">
              {analysisFailures.length} track(s) failed analysis
            </span>
            <button
              onClick={retryFailedAnalysis}
              className="px-2 py-0.5 rounded bg-brand-accent-dim text-brand-accent hover:bg-brand-accent hover:text-brand-primary text-[10px] font-semibold"
            >
              Retry Failed
            </button>
          </div>
        )}

        {/* Subheader info bar */}
        <div className="px-4 py-1.5 bg-background-secondary border-b border-border flex items-center justify-between text-[11px] text-text-muted gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <span className="truncate">
              {isDeviceView ? (
                <>
                  <span className="font-medium text-text-secondary">{activeDevice?.name}</span>
                  {' · '}{filteredTracks.length} audio tracks
                </>
              ) : isPlaylistView && currentPlaylist ? (
                <>
                  <span className="font-medium text-text-secondary">{currentPlaylist.name}</span>
                  {' · '}{filteredTracks.length} tracks
                </>
              ) : isPlaylistView && isLoadingPlaylist ? (
                <span>Loading playlist...</span>
              ) : (
                <>
                  {filteredTracks.length} of {tracks.length} tracks
                  {filteredTracks.length !== tracks.length && ' (filtered)'}
                </>
              )}
            </span>

            {!isDeviceView && (
              <div className="relative flex items-center">
                <input
                  ref={searchInputRef}
                  type="text"
                  value={localSearchInput}
                  onChange={(e) => setLocalSearchInput(e.target.value)}
                  placeholder="Search title, artist, BPM, key..."
                  className="w-48 lg:w-64 px-2.5 py-1 rounded bg-background-primary border border-border/80 text-[11px] text-text-primary placeholder:text-text-muted focus:outline-none focus:border-brand-accent"
                />
                {localSearchInput && (
                  <button
                    onClick={() => {
                      setLocalSearchInput('')
                      setSearchQuery('')
                    }}
                    title="Clear search"
                    className="ml-1 text-text-muted hover:text-text-primary"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center gap-3">
            {!isDeviceView && (
              <>
                <label className="inline-flex items-center gap-1 cursor-pointer text-[10px] text-text-muted hover:text-text-secondary">
                  <input
                    type="checkbox"
                    checked={autoAnalyzeOnImport}
                    onChange={(e) => setAutoAnalyzeOnImport(e.target.checked)}
                    className="rounded accent-brand-accent cursor-pointer"
                  />
                  <span>Auto-Analyse</span>
                </label>
                <button
                  onClick={handleAnalyzeAllVisible}
                  disabled={filteredTracks.length === 0}
                  className="hover:text-brand-sky flex items-center gap-1 transition-colors disabled:opacity-40"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Analyse {isPlaylistView ? 'Playlist' : 'Library'}</span>
                </button>
                <button
                  onClick={() => handleTriggerExport(filteredTracks)}
                  disabled={filteredTracks.length === 0}
                  className="hover:text-brand-accent flex items-center gap-1 transition-colors"
                >
                  <HardDrive className="w-3.5 h-3.5" />
                  <span>Export Collection to USB</span>
                </button>
              </>
            )}
            {viewMode === 'grid' && <span>Grid View</span>}
          </div>
        </div>

        {/* Table or Grid */}
        {viewMode === 'table' ? (
          <TrackTable
            tracks={filteredTracks}
            selectedTrackId={selectedTrack?.id}
            onSelectTrack={handleSelectTrack}
            onPlayTrack={handlePlayTrack}
            onOpenExportModal={handleTriggerExport}
            isUsbView={isDeviceView}
            canReorderPlaylist={Boolean(isPlaylistView && playlistId && sortBy === 'dateAdded')}
            onReorderPlaylistTrack={async (fromIdx, toIdx) => {
              if (!playlistId || fromIdx === toIdx) return
              const ids = filteredTracks.map((t) => String(t.id))
              if (fromIdx < 0 || toIdx < 0 || fromIdx >= ids.length || toIdx >= ids.length) return
              const [moved] = ids.splice(fromIdx, 1)
              ids.splice(toIdx, 0, moved)
              await reorderPlaylistTracks(playlistId, ids)
            }}
          />
        ) : (
          <TrackGrid
            tracks={filteredTracks}
            selectedTrackId={selectedTrack?.id}
            onSelectTrack={handleSelectTrack}
            onPlayTrack={handlePlayTrack}
            onOpenExportModal={handleTriggerExport}
          />
        )}

        {/* Bottom Persistent Status Bar (Isolated Leaf for Analysis + USB Sync + Totals) */}
        <div className="h-7 px-4 bg-[#0A1018] border-t border-[#1E293B] flex items-center justify-between text-[11px] text-[#94A3B8] shrink-0 gap-4">
          <div className="min-w-0 flex items-center gap-3">
            <AnalysisProgressLeaf compact={true} />
          </div>
          <div className="flex items-center gap-4 shrink-0 font-mono text-[11px]">
            <span>
              USB Status:{' '}
              <span className={connectedDevices.length > 0 ? 'text-[#22C55E]' : 'text-[#7A8DA8]'}>
                {connectedDevices.length > 0
                  ? `${connectedDevices[0].name} Ready`
                  : 'No USB Connected'}
              </span>
            </span>
            <span className="text-[#CBD5E1]">{tracks.length.toLocaleString()} tracks</span>
          </div>
        </div>
      </div>

      {/* Export to USB Modal */}
      <ExportToUsbModal
        isOpen={exportModalOpen}
        onClose={() => {
          setExportModalOpen(false)
          setExportModalDevice(null)
        }}
        tracks={exportModalTracks}
        playlist={exportModalPlaylist}
        devices={connectedDevices}
        initialDevice={exportModalDevice}
        onStartExport={(job) => setActiveTransferJob(job)}
      />

      {/* Persistent Transfer Progress Drawer */}
      {(activeTransferJob || storeTransferJob) && (
        <TransferProgressDrawer
          job={activeTransferJob || storeTransferJob}
          onDismiss={() => {
            setActiveTransferJob(null)
            useLibraryStore.setState({ activeTransferJob: null })
          }}
        />
      )}
    </div>
  )
}
