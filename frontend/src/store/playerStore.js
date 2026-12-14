import { create } from 'zustand'

const MAX_HISTORY_ITEMS = 100
const WAVEFORM_COLOR_STORAGE_KEY = 'soundit_waveform_color_mode'

function loadInitialWaveformColor() {
  try {
    const saved = localStorage.getItem(WAVEFORM_COLOR_STORAGE_KEY)
    if (saved === 'blue' || saved === 'rgb' || saved === '3band' || saved === 'orange') return saved
  } catch {
    // ignore storage failures
  }
  return 'rgb'
}

const usePlayerStore = create((set, get) => ({
  currentTrack: null,
  isPlaying: false,
  currentTime: 0,
  duration: 0,
  volume: 0.85,
  trackGain: 1.0, // 0.25 .. 1.25 trim multiplier
  isMuted: false,
  playbackRate: 1.0, // 0.84 .. 1.16 (±16% pitch/tempo)
  preservesPitch: true, // Key Lock
  outputDeviceId: 'default',
  availableOutputDevices: [],
  audioError: null,
  audioEl: null,
  pendingSeekTime: null,

  // Deck waveform & performance display preferences
  waveformColorMode: loadInitialWaveformColor(), // 'blue' | 'rgb' | '3band' | 'orange'
  waveformFollowMode: 'follow', // 'follow' | 'static'
  beatJumpBeats: 4, // 1 | 2 | 4 | 8 | 16
  autoLoopBeats: 2, // 1 | 2 | 4 | 8 | 16
  showGrid: true,

  // Loop controls (seconds)
  loopIn: null,
  loopOut: null,
  loopActive: false,

  // Playback history (most recent first)
  playHistory: [],

  queue: [],
  currentIndex: 0,
  shuffle: false,
  repeat: 'none', // 'none' | 'one' | 'all'

  registerAudioElement: (el) => set({ audioEl: el }),
  clearPendingSeek: () => set({ pendingSeekTime: null }),

  setWaveformColorMode: (mode) => {
    const valid = mode === 'blue' || mode === 'rgb' || mode === '3band' || mode === 'orange' ? mode : 'rgb'
    try {
      localStorage.setItem(WAVEFORM_COLOR_STORAGE_KEY, valid)
    } catch {
      // ignore storage failures
    }
    set({ waveformColorMode: valid })
  },

  setWaveformFollowMode: (mode) => {
    set({ waveformFollowMode: mode === 'static' ? 'static' : 'follow' })
  },

  toggleWaveformFollowMode: () => {
    set((s) => ({ waveformFollowMode: s.waveformFollowMode === 'static' ? 'follow' : 'static' }))
  },

  setBeatJumpBeats: (beats) => {
    const n = Number(beats)
    if ([1, 2, 4, 8, 16, 32].includes(n)) set({ beatJumpBeats: n })
  },

  setAutoLoopBeats: (beats) => {
    const n = Number(beats)
    if ([1, 2, 4, 8, 16].includes(n)) set({ autoLoopBeats: n })
  },

  toggleGrid: () => set((s) => ({ showGrid: !s.showGrid })),

  beatJump: (direction = 1, bpmOverride = null) => {
    const { currentTrack, audioEl, currentTime, beatJumpBeats, seek } = get()
    const effectiveBpm = Number(bpmOverride || currentTrack?.bpm || currentTrack?.beatgrid?.bpm || 120)
    const beatSec = 60 / Math.max(50, Math.min(220, effectiveBpm))
    const baseTime = audioEl && Number.isFinite(audioEl.currentTime) ? audioEl.currentTime : currentTime
    const delta = (direction >= 0 ? 1 : -1) * beatJumpBeats * beatSec
    seek(baseTime + delta)
  },

  unloadTrack: () => {
    const { audioEl } = get()
    if (audioEl) {
      audioEl.pause()
      audioEl.removeAttribute('src')
    }
    set({
      currentTrack: null,
      isPlaying: false,
      currentTime: 0,
      duration: 0,
      audioError: null,
      loopIn: null,
      loopOut: null,
      loopActive: false,
      pendingSeekTime: null,
    })
  },

  recordPlayback: (track) => {
    if (!track) return
    set((state) => {
      const entry = {
        id: track.id,
        title: track.title || track.filename || 'Unknown Track',
        artist: track.artist || 'Unknown Artist',
        bpm: track.bpm || null,
        key: track.key || '',
        playedAt: new Date().toISOString(),
        track,
      }
      const deduped = state.playHistory.filter((h) => String(h.id) !== String(track.id))
      return { playHistory: [entry, ...deduped].slice(0, MAX_HISTORY_ITEMS) }
    })
  },

  setCurrentTrack: (track) => {
    const { queue } = get()
    const idx = track ? queue.findIndex((t) => String(t.id) === String(track.id)) : -1
    set({
      currentTrack: track,
      currentIndex: idx >= 0 ? idx : 0,
      currentTime: 0,
      duration: track?.duration || 0,
      audioError: null,
      loopIn: null,
      loopOut: null,
      loopActive: false,
      pendingSeekTime: null,
    })
  },

  playTrack: (track, newQueue = null, startTime = null) => {
    const queue = Array.isArray(newQueue) ? newQueue : get().queue
    const idx = track ? queue.findIndex((t) => String(t.id) === String(track.id)) : -1
    const isSameTrack = track && get().currentTrack && String(get().currentTrack.id) === String(track.id)
    set({
      currentTrack: track,
      queue,
      currentIndex: idx >= 0 ? idx : 0,
      currentTime: startTime !== null ? startTime : (isSameTrack ? get().currentTime : 0),
      duration: track?.duration || 0,
      isPlaying: true,
      audioError: null,
      pendingSeekTime: startTime !== null ? Math.max(0, startTime) : null,
      ...(isSameTrack ? {} : { loopIn: null, loopOut: null, loopActive: false }),
    })
    if (track && !isSameTrack) {
      get().recordPlayback(track)
    }
  },

  togglePlay: () => {
    const { currentTrack, isPlaying } = get()
    if (!currentTrack) return
    set({ isPlaying: !isPlaying })
  },

  stop: () => {
    const { audioEl } = get()
    if (audioEl) {
      audioEl.pause()
      try {
        audioEl.currentTime = 0
      } catch {
        // ignore if not loaded
      }
    }
    set({ isPlaying: false, currentTime: 0, loopActive: false, pendingSeekTime: null })
  },

  setIsPlaying: (isPlaying) => set({ isPlaying }),
  setCurrentTime: (time) => set({ currentTime: time }),
  setDuration: (duration) => set({ duration }),
  setAudioError: (audioError) => set({ audioError }),

  setVolume: (volume) => {
    const clamped = Math.max(0, Math.min(1, Number(volume)))
    const { audioEl, trackGain } = get()
    if (audioEl) {
      audioEl.volume = Math.max(0, Math.min(1, clamped * trackGain))
      if (clamped > 0 && audioEl.muted) audioEl.muted = false
    }
    set({ volume: clamped, isMuted: clamped === 0 })
  },

  setTrackGain: (gain) => {
    const clamped = Math.max(0.25, Math.min(1.25, Number(gain) || 1.0))
    const { audioEl, volume } = get()
    if (audioEl) {
      audioEl.volume = Math.max(0, Math.min(1, volume * clamped))
    }
    set({ trackGain: clamped })
  },

  toggleMute: () => {
    const { isMuted, audioEl } = get()
    const next = !isMuted
    if (audioEl) audioEl.muted = next
    set({ isMuted: next })
  },

  setPlaybackRate: (rate) => {
    const clamped = Math.max(0.84, Math.min(1.16, Number(rate) || 1.0))
    const rounded = Math.round(clamped * 1000) / 1000
    const { audioEl } = get()
    if (audioEl) {
      audioEl.playbackRate = rounded
    }
    set({ playbackRate: rounded })
  },

  resetPlaybackRate: () => {
    const { audioEl } = get()
    if (audioEl) audioEl.playbackRate = 1.0
    set({ playbackRate: 1.0 })
  },

  toggleKeyLock: () => {
    const next = !get().preservesPitch
    const { audioEl } = get()
    if (audioEl) {
      audioEl.preservesPitch = next
      audioEl.mozPreservesPitch = next
      audioEl.webkitPreservesPitch = next
    }
    set({ preservesPitch: next })
  },

  refreshOutputDevices: async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
      return []
    }
    try {
      const devices = await navigator.mediaDevices.enumerateDevices()
      const outputs = devices
        .filter((d) => d.kind === 'audiooutput')
        .map((d, idx) => ({
          deviceId: d.deviceId || 'default',
          label: d.label || (d.deviceId === 'default' ? 'System Default Output' : `Audio Output ${idx + 1}`),
        }))
      set({ availableOutputDevices: outputs })
      return outputs
    } catch {
      return []
    }
  },

  setOutputDevice: async (deviceId) => {
    const targetId = deviceId || 'default'
    const { audioEl } = get()
    if (audioEl && typeof audioEl.setSinkId === 'function') {
      await audioEl.setSinkId(targetId)
    }
    set({ outputDeviceId: targetId })
  },

  // Loop Controls
  setLoopIn: (time = null) => {
    const pos = time !== null ? Number(time) : get().currentTime
    const { loopOut } = get()
    set({
      loopIn: Math.max(0, pos),
      loopOut: loopOut !== null && loopOut <= pos ? null : loopOut,
      loopActive: loopOut !== null && loopOut > pos ? get().loopActive : false,
    })
  },

  setLoopOut: (time = null) => {
    const pos = time !== null ? Number(time) : get().currentTime
    const { loopIn } = get()
    const start = loopIn !== null ? loopIn : Math.max(0, pos - 4)
    if (pos > start + 0.05) {
      set({ loopIn: start, loopOut: pos, loopActive: true })
    }
  },

  setAutoLoop: (beats = 4, bpm = null, targetTrack = null) => {
    const state = get()
    const cleanBeats = Math.max(0.25, Number(beats) || 4)

    if (targetTrack && state.currentTrack?.id !== targetTrack.id) {
      const effectiveBpm = Number(bpm || targetTrack?.bpm || 120)
      const beatSec = 60 / Math.max(50, Math.min(220, effectiveBpm))
      const dur = Number(targetTrack?.duration || 0)
      const end = dur > 0 ? Math.min(dur, cleanBeats * beatSec) : cleanBeats * beatSec
      state.playTrack(targetTrack)
      set({
        autoLoopBeats: cleanBeats,
        loopIn: 0,
        loopOut: end,
        loopActive: true,
      })
      return
    }

    const { audioEl, currentTime, currentTrack, duration, isPlaying } = get()
    const liveTime = audioEl && Number.isFinite(audioEl.currentTime) ? audioEl.currentTime : currentTime
    const liveDuration = (audioEl && Number.isFinite(audioEl.duration) && audioEl.duration > 0)
      ? audioEl.duration
      : duration
    const effectiveBpm = Number(bpm || currentTrack?.bpm || 120)
    const beatSec = 60 / Math.max(50, Math.min(220, effectiveBpm))

    // Snap start lightly to nearest beatgrid mark if within half a beat
    let start = Math.max(0, liveTime)
    const grid = Array.isArray(currentTrack?.beatgrid) ? currentTrack.beatgrid : null
    if (grid?.length) {
      const offset = Number(currentTrack?.beat_offset || grid[0] || 0)
      const n = Math.round((liveTime - offset) / beatSec)
      const snapped = offset + n * beatSec
      if (snapped >= 0 && Math.abs(snapped - liveTime) <= beatSec * 0.4) {
        start = snapped
      }
    }

    const rawEnd = start + cleanBeats * beatSec
    const end = liveDuration > 0 ? Math.min(liveDuration, rawEnd) : rawEnd
    if (end > start + 0.05) {
      set({
        autoLoopBeats: cleanBeats,
        loopIn: start,
        loopOut: end,
        loopActive: true,
      })
      if (!isPlaying && currentTrack) {
        set({ isPlaying: true })
      }
    }
  },

  resizeActiveLoop: (nextBeats) => {
    const state = get()
    const cleanBeats = Math.max(0.25, Number(nextBeats) || 4)
    set({ autoLoopBeats: cleanBeats })
    if (!state.loopActive || state.loopIn === null) return
    const effectiveBpm = Number(state.currentTrack?.bpm || 120)
    const beatSec = 60 / Math.max(50, Math.min(220, effectiveBpm))
    const liveDuration = (state.audioEl && Number.isFinite(state.audioEl.duration) && state.audioEl.duration > 0)
      ? state.audioEl.duration
      : state.duration
    const rawEnd = state.loopIn + cleanBeats * beatSec
    const end = liveDuration > 0 ? Math.min(liveDuration, rawEnd) : rawEnd
    if (end > state.loopIn + 0.05) {
      set({ loopOut: end })
      if (state.audioEl && state.audioEl.currentTime >= end) {
        state.audioEl.currentTime = state.loopIn
      }
    }
  },

  toggleLoop: () => {
    const { loopIn, loopOut, loopActive } = get()
    if (loopIn !== null && loopOut !== null && loopOut > loopIn) {
      set({ loopActive: !loopActive })
    }
  },

  clearLoop: () => set({ loopIn: null, loopOut: null, loopActive: false }),

  setQueue: (queue) => {
    const { currentTrack } = get()
    const idx = currentTrack ? queue.findIndex((t) => String(t.id) === String(currentTrack.id)) : 0
    set({ queue, currentIndex: idx >= 0 ? idx : 0 })
  },

  addToQueue: (track) => set((state) => ({ queue: [...state.queue, track] })),

  removeFromQueue: (index) => set((state) => ({
    queue: state.queue.filter((_, i) => i !== index),
  })),

  nextTrack: () => {
    const { queue, currentIndex, shuffle, repeat } = get()
    if (!queue.length) return

    let nextIndex
    if (shuffle) {
      nextIndex = Math.floor(Math.random() * queue.length)
    } else {
      nextIndex = currentIndex + 1
      if (nextIndex >= queue.length) {
        if (repeat === 'all') nextIndex = 0
        else {
          set({ isPlaying: false })
          return
        }
      }
    }

    const next = queue[nextIndex]
    set({
      currentTrack: next,
      currentIndex: nextIndex,
      currentTime: 0,
      duration: next?.duration || 0,
      isPlaying: true,
      audioError: null,
      loopIn: null,
      loopOut: null,
      loopActive: false,
      pendingSeekTime: null,
    })
    get().recordPlayback(next)
  },

  previousTrack: () => {
    const { queue, currentIndex, currentTime, seek } = get()
    if (currentTime > 3) {
      seek(0)
      return
    }
    if (!queue.length) return
    const prevIndex = currentIndex > 0 ? currentIndex - 1 : queue.length - 1
    const prev = queue[prevIndex]
    set({
      currentTrack: prev,
      currentIndex: prevIndex,
      currentTime: 0,
      duration: prev?.duration || 0,
      isPlaying: true,
      audioError: null,
      loopIn: null,
      loopOut: null,
      loopActive: false,
      pendingSeekTime: null,
    })
    get().recordPlayback(prev)
  },

  toggleShuffle: () => set((state) => ({ shuffle: !state.shuffle })),

  toggleRepeat: () => set((state) => ({
    repeat: state.repeat === 'none' ? 'all' : state.repeat === 'all' ? 'one' : 'none',
  })),

  seek: (time) => {
    const { audioEl, duration, loopActive, loopIn, loopOut } = get()
    const maxDur = (audioEl && Number.isFinite(audioEl.duration) && audioEl.duration > 0)
      ? audioEl.duration
      : duration || 0
    const safeUpper = maxDur > 0.05 ? maxDur - 0.02 : maxDur
    const clamped = Math.max(0, maxDur > 0 ? Math.min(safeUpper, time) : Math.max(0, time))
    const outsideActiveLoop =
      loopActive && loopIn !== null && loopOut !== null && (clamped < loopIn - 0.05 || clamped > loopOut + 0.05)

    if (audioEl && Number.isFinite(clamped)) {
      if (audioEl.readyState >= 1) {
        try {
          audioEl.currentTime = clamped
          set({
            currentTime: clamped,
            pendingSeekTime: null,
            ...(outsideActiveLoop ? { loopActive: false } : {}),
          })
          return
        } catch {
          // fall through to pending seek
        }
      }
      set({
        currentTime: clamped,
        pendingSeekTime: clamped,
        ...(outsideActiveLoop ? { loopActive: false } : {}),
      })
      return
    }
    set({
      currentTime: clamped,
      ...(outsideActiveLoop ? { loopActive: false } : {}),
    })
  },

  resetPlayer: () => {
    const { audioEl } = get()
    if (audioEl) {
      try {
        audioEl.pause()
        audioEl.removeAttribute('src')
        audioEl.load()
      } catch {
        // ignore audio reset errors
      }
    }
    set({
      currentTrack: null,
      isPlaying: false,
      currentTime: 0,
      duration: 0,
      audioError: null,
      pendingSeekTime: null,
      loopIn: null,
      loopOut: null,
      loopActive: false,
      playHistory: [],
      queue: [],
      currentIndex: 0,
    })
  },
}))

export default usePlayerStore
