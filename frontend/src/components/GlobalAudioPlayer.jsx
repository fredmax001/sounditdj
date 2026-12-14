import React, { useEffect, useRef } from 'react'
import toast from 'react-hot-toast'
import usePlayerStore from '@store/playerStore'
import useAuthStore from '@store/authStore'
import useLibraryStore from '@store/libraryStore'
import { resolveTrackAudioUrl } from '../utils/audioUrl'

/**
 * Persistent global single-deck HTML5 audio engine mounted once at the top level of MainApp.
 * - Streams local Mac/Windows files via `soundit-media://` with full Range seeking
 * - Streams cloud files via authenticated HTTP URLs
 * - Drives 60fps playhead updates, loop enforcement, pitch/tempo/key-lock, output device routing,
 *   gapless next-track preloading, and playback history tracking.
 */
export default function GlobalAudioPlayer() {
  const audioRef = useRef(null)
  const preloadRef = useRef(null)
  const loadedUrlRef = useRef(null)
  const isLoadingSourceRef = useRef(false)
  const lastRecordedTrackIdRef = useRef(null)
  const token = useAuthStore((s) => s.token)
  const recordTrackPlay = useLibraryStore((s) => s.recordTrackPlay)

  const {
    currentTrack,
    isPlaying,
    volume,
    trackGain,
    isMuted,
    playbackRate,
    preservesPitch,
    outputDeviceId,
    queue,
    currentIndex,
    registerAudioElement,
    setIsPlaying,
    setCurrentTime,
    setDuration,
    setAudioError,
    nextTrack,
    refreshOutputDevices,
    clearPendingSeek,
  } = usePlayerStore()

  // Register audio element once & enumerate audio outputs
  useEffect(() => {
    const el = audioRef.current
    if (!el) return
    el.volume = Math.max(0, Math.min(1, volume * trackGain))
    el.muted = isMuted
    el.playbackRate = playbackRate
    el.preservesPitch = preservesPitch
    el.mozPreservesPitch = preservesPitch
    el.webkitPreservesPitch = preservesPitch
    registerAudioElement(el)
    refreshOutputDevices()

    const handleDeviceChange = () => refreshOutputDevices()
    navigator.mediaDevices?.addEventListener?.('devicechange', handleDeviceChange)
    return () => {
      navigator.mediaDevices?.removeEventListener?.('devicechange', handleDeviceChange)
      registerAudioElement(null)
    }
  }, [registerAudioElement, refreshOutputDevices])

  // Load new track URL whenever currentTrack changes
  useEffect(() => {
    const el = audioRef.current
    if (!el) return

    if (!currentTrack) {
      el.pause()
      el.removeAttribute('src')
      loadedUrlRef.current = null
      lastRecordedTrackIdRef.current = null
      return
    }

    const url = resolveTrackAudioUrl(currentTrack, token)
    if (!url) {
      setAudioError('No audio file path available for this track.')
      setIsPlaying(false)
      toast.error('Audio file path is missing for this track.')
      return
    }

    if (loadedUrlRef.current !== url) {
      loadedUrlRef.current = url
      isLoadingSourceRef.current = true
      setAudioError(null)
      el.src = url
      el.playbackRate = usePlayerStore.getState().playbackRate
      const lock = usePlayerStore.getState().preservesPitch
      el.preservesPitch = lock
      el.mozPreservesPitch = lock
      el.webkitPreservesPitch = lock
      el.load()
    }

    if (String(lastRecordedTrackIdRef.current) !== String(currentTrack.id)) {
      lastRecordedTrackIdRef.current = currentTrack.id
      recordTrackPlay?.(currentTrack.id)
    }

    if (usePlayerStore.getState().isPlaying && !isLoadingSourceRef.current && el.paused) {
      el.play().catch((err) => {
        if (err.name !== 'AbortError') {
          console.error('Audio play failed:', err)
          setAudioError(`Playback failed: ${err.message}`)
          setIsPlaying(false)
        }
      })
    }
  }, [currentTrack?.id, currentTrack?.path, currentTrack?.audioUrl, token, recordTrackPlay])

  // Preload next track in queue for smooth/gapless transitions
  useEffect(() => {
    const preloadEl = preloadRef.current
    if (!preloadEl) return
    const nextItem = Array.isArray(queue) && queue.length > 1
      ? queue[(currentIndex + 1) % queue.length]
      : null
    const nextUrl = nextItem && nextItem.id !== currentTrack?.id ? resolveTrackAudioUrl(nextItem, token) : null
    if (nextUrl) {
      if (preloadEl.getAttribute('src') !== nextUrl) {
        preloadEl.src = nextUrl
      }
    } else {
      preloadEl.removeAttribute('src')
    }
  }, [queue, currentIndex, currentTrack?.id, token])

  // Sync play / pause state
  useEffect(() => {
    const el = audioRef.current
    if (!el || !loadedUrlRef.current) return

    if (isPlaying) {
      if (isLoadingSourceRef.current && el.readyState < 1) {
        // Wait for loadedmetadata / canplay so pendingSeekTime settles before play()
        return
      }
      if (el.paused) {
        el.play().catch((err) => {
          if (err.name !== 'AbortError') {
            console.error('Play error:', err)
            setAudioError(`Could not play audio: ${err.message}`)
            setIsPlaying(false)
          }
        })
      }
    } else if (!el.paused) {
      el.pause()
    }
  }, [isPlaying])

  // Sync volume, gain, mute, pitch/tempo & key lock
  useEffect(() => {
    const el = audioRef.current
    if (!el) return
    el.volume = Math.max(0, Math.min(1, volume * trackGain))
    el.muted = isMuted
    el.playbackRate = playbackRate
    el.preservesPitch = preservesPitch
    el.mozPreservesPitch = preservesPitch
    el.webkitPreservesPitch = preservesPitch
  }, [volume, trackGain, isMuted, playbackRate, preservesPitch])

  // Sync selected audio output device (`setSinkId`)
  useEffect(() => {
    const el = audioRef.current
    if (!el || typeof el.setSinkId !== 'function') return
    if (!outputDeviceId) return
    el.setSinkId(outputDeviceId).catch(() => {
      // ignore if device disconnected
    })
  }, [outputDeviceId])

  // Background RAF loop: enforces tight loop-in/out wrap at 60fps while throttling
  // Zustand `currentTime` React state updates (~12Hz) so waveforms scroll cleanly
  // directly off `audioEl.currentTime` without causing 60fps React re-render skipping.
  useEffect(() => {
    if (!isPlaying) return undefined
    let rafId
    let lastUiSyncMs = 0
    const tick = (now) => {
      const el = audioRef.current
      if (el && !el.paused && !el.seeking) {
        const { loopActive, loopIn, loopOut } = usePlayerStore.getState()
        if (
          loopActive &&
          loopIn !== null &&
          loopOut !== null &&
          loopOut > loopIn + 0.05 &&
          el.currentTime >= loopOut - 0.015 &&
          el.currentTime <= loopOut + 0.35
        ) {
          el.currentTime = loopIn
          setCurrentTime(loopIn)
          lastUiSyncMs = now
        } else if (now - lastUiSyncMs >= 80) {
          setCurrentTime(el.currentTime)
          lastUiSyncMs = now
        }
      }
      rafId = requestAnimationFrame(tick)
    }
    rafId = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(rafId)
  }, [isPlaying, setCurrentTime])

  // Full Pro DJ Keyboard Shortcuts (ignored when typing inside inputs/modals)
  useEffect(() => {
    const onKeyDown = (e) => {
      const tag = (e.target?.tagName || '').toLowerCase()
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target?.isContentEditable) return

      const state = usePlayerStore.getState()
      const mod = e.metaKey || e.ctrlKey

      if (mod && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        window.dispatchEvent(new CustomEvent('focus-library-search'))
        return
      }
      if (mod && e.key.toLowerCase() === 'e' && state.currentTrack) {
        e.preventDefault()
        state.unloadTrack()
        return
      }
      if (mod || e.altKey) return

      if (e.code === 'Space' && state.currentTrack) {
        e.preventDefault()
        state.togglePlay()
        return
      }
      if (!state.currentTrack) return

      if (e.key === 'ArrowLeft') {
        e.preventDefault()
        if (e.shiftKey) state.seek((audioRef.current?.currentTime ?? state.currentTime) - 5)
        else state.beatJump(-1)
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        if (e.shiftKey) state.seek((audioRef.current?.currentTime ?? state.currentTime) + 5)
        else state.beatJump(1)
      } else if (e.key === 'ArrowUp') {
        e.preventDefault()
        state.previousTrack()
      } else if (e.key === 'ArrowDown') {
        e.preventDefault()
        state.nextTrack()
      } else if (/^[1-8]$/.test(e.key)) {
        e.preventDefault()
        window.dispatchEvent(new CustomEvent('trigger-hot-cue', { detail: Number(e.key) }))
      } else if (e.key.toLowerCase() === 'l') {
        e.preventDefault()
        if (state.loopActive) state.clearLoop()
        else state.setAutoLoop(state.autoLoopBeats || 2, state.currentTrack?.bpm)
      } else if (e.key.toLowerCase() === 'i') {
        e.preventDefault()
        state.setLoopIn(audioRef.current?.currentTime ?? state.currentTime)
      } else if (e.key.toLowerCase() === 'o') {
        e.preventDefault()
        state.setLoopOut(audioRef.current?.currentTime ?? state.currentTime)
      } else if (e.key.toLowerCase() === 'm') {
        e.preventDefault()
        state.toggleMute()
      } else if (e.key === '=' || e.key === '+') {
        e.preventDefault()
        window.dispatchEvent(new CustomEvent('waveform-zoom', { detail: 'in' }))
      } else if (e.key === '-') {
        e.preventDefault()
        window.dispatchEvent(new CustomEvent('waveform-zoom', { detail: 'out' }))
      } else if (e.key.toLowerCase() === 'f') {
        e.preventDefault()
        state.toggleWaveformFollowMode?.()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const applyPendingSeekIfReady = (el) => {
    const pending = usePlayerStore.getState().pendingSeekTime
    if (pending !== null && Number.isFinite(pending) && el.readyState >= 1) {
      try {
        const clamped = Number.isFinite(el.duration) && el.duration > 0
          ? Math.min(el.duration, Math.max(0, pending))
          : Math.max(0, pending)
        el.currentTime = clamped
        setCurrentTime(clamped)
        clearPendingSeek()
      } catch {
        // retry on canplay
      }
    }
  }

  const handleLoadedMetadata = () => {
    const el = audioRef.current
    if (!el) return
    isLoadingSourceRef.current = false
    if (Number.isFinite(el.duration) && el.duration > 0) {
      setDuration(el.duration)
    }
    applyPendingSeekIfReady(el)
    if (usePlayerStore.getState().isPlaying && el.paused) {
      el.play().catch((err) => {
        if (err.name !== 'AbortError') {
          console.error('Audio play after load failed:', err)
          setAudioError(`Could not play audio: ${err.message}`)
          setIsPlaying(false)
        }
      })
    }
  }

  const handleCanPlay = () => {
    const el = audioRef.current
    if (!el) return
    isLoadingSourceRef.current = false
    applyPendingSeekIfReady(el)
    if (usePlayerStore.getState().isPlaying && el.paused) {
      el.play().catch((err) => {
        if (err.name !== 'AbortError') {
          console.error('Audio play on canplay failed:', err)
        }
      })
    }
  }

  const handleDurationChange = () => {
    const el = audioRef.current
    if (el && Number.isFinite(el.duration) && el.duration > 0) {
      setDuration(el.duration)
    }
  }

  const handleTimeUpdate = () => {
    const el = audioRef.current
    if (!el || el.seeking) return
    const { loopActive, loopIn, loopOut } = usePlayerStore.getState()
    if (
      !el.paused &&
      loopActive &&
      loopIn !== null &&
      loopOut !== null &&
      loopOut > loopIn + 0.05 &&
      el.currentTime >= loopOut - 0.015 &&
      el.currentTime <= loopOut + 0.35
    ) {
      el.currentTime = loopIn
      setCurrentTime(loopIn)
      return
    }
    if (el.paused) setCurrentTime(el.currentTime)
  }

  const handleSeeked = () => {
    const el = audioRef.current
    if (!el) return
    setCurrentTime(el.currentTime)
    clearPendingSeek()
  }

  const handleStalled = () => {
    const el = audioRef.current
    if (!el || isLoadingSourceRef.current) return
    if (usePlayerStore.getState().isPlaying && el.paused && el.readyState >= 2) {
      el.play().catch(() => {})
    }
  }

  const handlePlaying = () => {
    isLoadingSourceRef.current = false
    setAudioError(null)
    if (!usePlayerStore.getState().isPlaying) {
      setIsPlaying(true)
    }
  }

  const handlePause = () => {
    const el = audioRef.current
    if (!el || isLoadingSourceRef.current || el.seeking || el.ended) return
    // Sync external/OS media-key pauses without disturbing track swaps or seeks
    if (loadedUrlRef.current && usePlayerStore.getState().isPlaying) {
      setIsPlaying(false)
    }
  }

  const handleEnded = () => {
    const el = audioRef.current
    const state = usePlayerStore.getState()
    // Guard against spurious ended events when buffer didn't reach EOF cleanly
    if (el && Number.isFinite(el.duration) && el.duration > 2 && el.currentTime < el.duration - 1.2) {
      el.play().catch(() => {})
      return
    }
    if (state.repeat === 'one' && el) {
      el.currentTime = 0
      setCurrentTime(0)
      el.play().catch(() => {})
    } else {
      nextTrack()
    }
  }

  const handleError = () => {
    const el = audioRef.current
    const code = el?.error?.code
    const msg = code === 4
      ? 'Audio file not found or format unsupported on this system.'
      : 'Audio playback error — check that the local file exists on disk.'
    isLoadingSourceRef.current = false
    setAudioError(msg)
    setIsPlaying(false)
    toast.error(msg)
  }

  return (
    <>
      <audio
        ref={audioRef}
        preload="auto"
        crossOrigin="anonymous"
        onLoadedMetadata={handleLoadedMetadata}
        onDurationChange={handleDurationChange}
        onCanPlay={handleCanPlay}
        onTimeUpdate={handleTimeUpdate}
        onSeeked={handleSeeked}
        onPlaying={handlePlaying}
        onStalled={handleStalled}
        onPause={handlePause}
        onEnded={handleEnded}
        onError={handleError}
        style={{ display: 'none' }}
      />
      <audio ref={preloadRef} preload="auto" crossOrigin="anonymous" muted style={{ display: 'none' }} />
    </>
  )
}
