import React, { useRef, useEffect, useState, useCallback } from 'react'
import { Loader2, Minus, Plus, RotateCcw, Maximize2, Minimize2 } from 'lucide-react'
import usePlayerStore from '@store/playerStore'
import useAuthStore from '@store/authStore'
import { getCachedHdWaveform, loadTrackMultiResolutionWaveform } from '../utils/audioAnalyzer'

function formatTime(seconds) {
  if (!seconds || !Number.isFinite(seconds) || seconds < 0) return '0:00'
  const m = Math.floor(seconds / 60)
  const s = Math.floor(seconds % 60)
  return `${m}:${s.toString().padStart(2, '0')}`
}

export const WAVEFORM_COLOR_MODES = [
  { id: 'rgb', label: 'Spectral RGB' },
  { id: '3band', label: '3-Band' },
  { id: 'blue', label: 'BLUE' },
  { id: 'orange', label: 'Orange/Red' },
]

const ZOOM_WINDOWS = [2, 4, 8, 16, 32, 64]

/**
 * Sample peak-pooled asymmetrical (+pos, -neg, rms, 3-band) waveform slice for `[t0, t1]`.
 * Pools all samples spanning `[t0, t1]` so sharp drum transients are never dropped when zoomed out,
 * and smoothly interpolates when zoomed tightly below sample spacing.
 */
function sampleTierRange(tier, t0, t1, duration) {
  if (!tier || duration <= 0) return null

  // TypedArray HD tier (`detail` or `medium`)
  if (tier.pos && tier.neg && tier.count) {
    const count = tier.count
    const f0 = Math.max(0, Math.min(count - 1, (t0 / duration) * (count - 1)))
    const f1 = Math.max(0, Math.min(count - 1, (t1 / duration) * (count - 1)))
    const iStart = Math.floor(Math.min(f0, f1))
    const iEnd = Math.floor(Math.max(f0, f1))

    if (iEnd <= iStart) {
      const i0 = iStart
      const i1 = Math.min(count - 1, i0 + 1)
      const frac = Math.max(0, Math.min(1, f0 - i0))
      const lerp = (arr) => (arr[i0] + (arr[i1] - arr[i0]) * frac)
      return {
        pos: lerp(tier.pos) / 255,
        neg: lerp(tier.neg) / 255,
        rms: lerp(tier.rms) / 255,
        bass: lerp(tier.bass),
        mid: lerp(tier.mid),
        high: lerp(tier.high),
      }
    }

    let maxPos = 0
    let maxNeg = 0
    let maxRms = 0
    let wBass = 0
    let wMid = 0
    let wHigh = 0
    let wTotal = 0
    for (let i = iStart; i <= iEnd; i += 1) {
      const p = tier.pos[i]
      const n = tier.neg[i]
      const r = tier.rms[i]
      if (p > maxPos) maxPos = p
      if (n > maxNeg) maxNeg = n
      if (r > maxRms) maxRms = r
      const weight = Math.max(1, p + n)
      wBass += tier.bass[i] * weight
      wMid += tier.mid[i] * weight
      wHigh += tier.high[i] * weight
      wTotal += weight
    }
    return {
      pos: maxPos / 255,
      neg: maxNeg / 255,
      rms: maxRms / 255,
      bass: wTotal ? wBass / wTotal : 34,
      mid: wTotal ? wMid / wTotal : 34,
      high: wTotal ? wHigh / wTotal : 32,
    }
  }

  // Fallback legacy overview array (`[{ height, pos, neg, rms, bass, mid, high }]`)
  if (Array.isArray(tier) && tier.length > 0) {
    const count = tier.length
    const f0 = Math.max(0, Math.min(count - 1, (t0 / duration) * (count - 1)))
    const f1 = Math.max(0, Math.min(count - 1, (t1 / duration) * (count - 1)))
    const iStart = Math.floor(Math.min(f0, f1))
    const iEnd = Math.floor(Math.max(f0, f1))
    const getBin = (idx) => {
      const b = tier[idx]
      if (typeof b === 'number') {
        const v = b / 100
        return { pos: v, neg: v * 0.96, rms: v * 0.65, bass: 40, mid: 36, high: 24 }
      }
      const h = (Number(b?.height) || 5) / 100
      return {
        pos: b?.pos !== undefined ? b.pos / 100 : h,
        neg: b?.neg !== undefined ? b.neg / 100 : h * 0.96,
        rms: b?.rms !== undefined ? b.rms / 100 : h * 0.65,
        bass: Number(b?.bass ?? 35),
        mid: Number(b?.mid ?? 35),
        high: Number(b?.high ?? 30),
      }
    }

    if (iEnd <= iStart) {
      const a = getBin(iStart)
      const b = getBin(Math.min(count - 1, iStart + 1))
      const frac = Math.max(0, Math.min(1, f0 - iStart))
      return {
        pos: a.pos + (b.pos - a.pos) * frac,
        neg: a.neg + (b.neg - a.neg) * frac,
        rms: a.rms + (b.rms - a.rms) * frac,
        bass: a.bass + (b.bass - a.bass) * frac,
        mid: a.mid + (b.mid - a.mid) * frac,
        high: a.high + (b.high - a.high) * frac,
      }
    }

    let maxPos = 0
    let maxNeg = 0
    let maxRms = 0
    let wBass = 0
    let wMid = 0
    let wHigh = 0
    let wTotal = 0
    for (let i = iStart; i <= iEnd; i += 1) {
      const bin = getBin(i)
      if (bin.pos > maxPos) maxPos = bin.pos
      if (bin.neg > maxNeg) maxNeg = bin.neg
      if (bin.rms > maxRms) maxRms = bin.rms
      const weight = Math.max(0.05, bin.pos + bin.neg)
      wBass += bin.bass * weight
      wMid += bin.mid * weight
      wHigh += bin.high * weight
      wTotal += weight
    }
    return {
      pos: maxPos,
      neg: maxNeg,
      rms: maxRms,
      bass: wTotal ? wBass / wTotal : 35,
      mid: wTotal ? wMid / wTotal : 35,
      high: wTotal ? wHigh / wTotal : 30,
    }
  }

  return null
}

const FOLLOW_PLAYHEAD_RATIO = 0.35

const SPECTRAL_PALETTE = [
  [56, 217, 245],  // Cyan #38D9F5
  [37, 137, 232],  // Blue #2589E8
  [245, 212, 67],  // Yellow #F5D443
  [243, 154, 66],  // Orange #F39A42
  [240, 82, 82],   // Red #F05252
  [54, 213, 138],  // Green #36D58A
  [146, 86, 237],  // Purple #9256ED
  [223, 85, 198],  // Magenta #DF55C6
]

function getRgbSpectrumColors(s, isPast, sectionPos = 0) {
  const total = s.bass + s.mid + s.high + 1e-5
  const bN = s.bass / total
  const mN = s.mid / total
  const hN = s.high / total

  // Stable musical phrase color from the 8-color spectral palette, gently modulated by frequency balance
  const baseIdx = Math.floor(Math.max(0, sectionPos)) % SPECTRAL_PALETTE.length
  const nextIdx = (baseIdx + 1) % SPECTRAL_PALETTE.length
  const subFrac = Math.max(0, Math.min(1, sectionPos - Math.floor(sectionPos)))
  const smoothFrac = subFrac * subFrac * (3 - 2 * subFrac) * 0.32

  const pA = SPECTRAL_PALETTE[baseIdx]
  const pB = SPECTRAL_PALETTE[nextIdx]
  const freqR = bN * 240 + mN * 140 + hN * 56
  const freqG = bN * 82 + mN * 213 + hN * 217
  const freqB = bN * 66 + mN * 110 + hN * 245

  const secR = pA[0] + (pB[0] - pA[0]) * smoothFrac
  const secG = pA[1] + (pB[1] - pA[1]) * smoothFrac
  const secB = pA[2] + (pB[2] - pA[2]) * smoothFrac

  const cl = (v) => Math.max(0, Math.min(255, Math.round(v)))
  const cr = cl(secR * 0.74 + freqR * 0.26)
  const cg = cl(secG * 0.74 + freqG * 0.26)
  const cb = cl(secB * 0.74 + freqB * 0.26)

  // Keep peaks vivid and sharp; inner RMS body uses controlled deeper saturation (no washed-out white blowout)
  const peakAlpha = isPast ? 0.66 : 0.94
  const coreAlpha = isPast ? 0.56 : 0.88
  return {
    peak: `rgba(${cr}, ${cg}, ${cb}, ${peakAlpha})`,
    core: `rgba(${cl(cr * 0.66)}, ${cl(cg * 0.66)}, ${cl(cb * 0.66)}, ${coreAlpha})`,
  }
}

/**
 * Render a pixel-aligned high-definition asymmetrical waveform slice with crisp RMS body & transient peaks.
 */
function drawHdColumn(ctx, x, colW, midY, maxHalfH, s, mode, isPast, sectionPos = 0) {
  const upH = Math.max(1, s.pos * maxHalfH)
  const downH = Math.max(1, s.neg * maxHalfH)
  const rmsUp = Math.max(0.7, Math.min(upH, s.rms * maxHalfH * 1.12))
  const rmsDown = Math.max(0.7, Math.min(downH, s.rms * maxHalfH * 1.12))
  const alpha = isPast ? 0.68 : 0.92

  if (mode === '3band') {
    const bNorm = Math.min(1, s.bass / 52)
    const mNorm = Math.min(1, s.mid / 52)
    const hNorm = Math.min(1, s.high / 46)

    // Low band (20Hz-250Hz, bass/kicks) -> Warm Red / Orange (#F05252 / #F39A42)
    ctx.fillStyle = isPast ? 'rgba(240, 82, 82, 0.68)' : 'rgba(243, 154, 66, 0.92)'
    ctx.fillRect(x, midY - upH, colW, upH + downH)

    // Mid band (250Hz-4kHz, vocals/synths) -> Emerald Green / Amber (#36D58A / #F5D443)
    const midRatio = Math.min(0.84, 0.42 + mNorm * 0.38 - bNorm * 0.10)
    const mUp = upH * midRatio
    const mDn = downH * midRatio
    ctx.fillStyle = isPast ? 'rgba(54, 213, 138, 0.72)' : 'rgba(245, 212, 67, 0.90)'
    ctx.fillRect(x, midY - mUp, colW, mUp + mDn)

    // High band (4kHz-20kHz, hi-hats/percussion) -> Electric Cyan / Blue (#38D9F5 / #2589E8)
    const highRatio = Math.min(0.66, 0.26 + hNorm * 0.42)
    const hUp = Math.min(mUp, Math.max(rmsUp * 0.55, mUp * highRatio))
    const hDn = Math.min(mDn, Math.max(rmsDown * 0.55, mDn * highRatio))
    ctx.fillStyle = isPast ? 'rgba(37, 137, 232, 0.78)' : 'rgba(56, 217, 245, 0.94)'
    ctx.fillRect(x, midY - hUp, colW, hUp + hDn)
    return
  }

  if (mode === 'orange') {
    ctx.fillStyle = `rgba(240, 82, 82, ${alpha})`
    ctx.fillRect(x, midY - upH, colW, upH + downH)

    ctx.fillStyle = isPast ? 'rgba(243, 154, 66, 0.70)' : 'rgba(245, 212, 67, 0.90)'
    ctx.fillRect(x, midY - rmsUp, colW, rmsUp + rmsDown)
    return
  }

  if (mode === 'blue') {
    ctx.fillStyle = `rgba(37, 137, 232, ${alpha})`
    ctx.fillRect(x, midY - upH, colW, upH + downH)

    ctx.fillStyle = isPast ? 'rgba(56, 217, 245, 0.72)' : 'rgba(56, 217, 245, 0.94)'
    ctx.fillRect(x, midY - rmsUp, colW, rmsUp + rmsDown)
    return
  }

  // RGB Spectrum: 8-color spectral palette + controlled saturated RMS inner body
  const { peak, core } = getRgbSpectrumColors(s, isPast, sectionPos)
  ctx.fillStyle = peak
  ctx.fillRect(x, midY - upH, colW, upH + downH)

  ctx.fillStyle = core
  ctx.fillRect(x, midY - rmsUp, colW, rmsUp + rmsDown)
}

/**
 * Pro High-Resolution Multi-Resolution Single-Deck Waveform Engine:
 * - Reads ~120 Hz asymmetric TypedArray peak/RMS/3-band tiers cached in RAM + IndexedDB
 * - Renders razor-sharp 1-CSS-px pooled transients (ZERO rectangular blocks or stepping)
 * - Supports 3-Band, RGB, BLUE & Orange/Red themes, phrase/bar beatgrid, drag scrubbing & wheel zoom
 */
export default function InteractiveWaveform({ track, cues = [], onUpdateBeatgrid }) {
  const overviewCanvasRef = useRef(null)
  const zoomedCanvasRef = useRef(null)
  const overviewWrapRef = useRef(null)
  const zoomedWrapRef = useRef(null)
  const elapsedLabelRef = useRef(null)
  const durationLabelRef = useRef(null)
  const multiResRef = useRef(null)
  const hoverRatioRef = useRef(null)
  const zoomedDragRef = useRef(null)
  const staticStartSecRef = useRef(0)
  const lastDragSeekAtRef = useRef(0)
  const windowInfoRef = useRef({ startSec: 0, endSec: 16 })

  const [renderRevision, setRenderRevision] = useState(0)
  const [decodedDuration, setDecodedDuration] = useState(0)
  const [isDecoding, setIsDecoding] = useState(false)
  const [decodeError, setDecodeError] = useState(null)
  const [isScrubbingOverview, setIsScrubbingOverview] = useState(false)
  const [isDraggingZoomed, setIsDraggingZoomed] = useState(false)
  const [canvasSize, setCanvasSize] = useState({ ovW: 800, ovH: 32, zmW: 800, zmH: 92 })
  const [zoomIndex, setZoomIndex] = useState(3) // default 16s in [2, 4, 8, 16, 32, 64]
  const [showGridMenu, setShowGridMenu] = useState(false)
  const [isExpandedHeight, setIsExpandedHeight] = useState(false)

  const windowSec = ZOOM_WINDOWS[zoomIndex] || 16

  const token = useAuthStore((s) => s.token)
  const currentTrackId = usePlayerStore((s) => s.currentTrack?.id)
  const isPlaying = usePlayerStore((s) => s.isPlaying)
  const storeDuration = usePlayerStore((s) => s.duration)
  const loopIn = usePlayerStore((s) => s.loopIn)
  const loopOut = usePlayerStore((s) => s.loopOut)
  const loopActive = usePlayerStore((s) => s.loopActive)
  const colorMode = usePlayerStore((s) => s.waveformColorMode)
  const followMode = usePlayerStore((s) => s.waveformFollowMode)
  const setWaveformFollowMode = usePlayerStore((s) => s.setWaveformFollowMode)
  const showGrid = usePlayerStore((s) => s.showGrid)
  const toggleGrid = usePlayerStore((s) => s.toggleGrid)
  const seek = usePlayerStore((s) => s.seek)
  const playTrack = usePlayerStore((s) => s.playTrack)

  const isCurrentTrack = Boolean(currentTrackId && track && String(currentTrackId) === String(track.id))
  const activeDuration =
    (isCurrentTrack && storeDuration > 0 ? storeDuration : 0) ||
    decodedDuration ||
    multiResRef.current?.duration ||
    Number(track?.duration) ||
    0

  // Progressive load: show overview immediately if saved, upgrade cleanly from RAM/IndexedDB/Decode
  useEffect(() => {
    let cancelled = false
    setDecodeError(null)
    setDecodedDuration(0)

    if (!track) {
      multiResRef.current = null
      setRenderRevision((r) => r + 1)
      return undefined
    }

    const hdCached = getCachedHdWaveform(track)
    if (hdCached?.detail?.pos?.length) {
      multiResRef.current = hdCached
      if (hdCached.duration) setDecodedDuration(hdCached.duration)
      setIsDecoding(false)
      setRenderRevision((r) => r + 1)
      return undefined
    }

    // Immediate overview fallback while IndexedDB / HD decode loads asynchronously
    let hasInstantOverview = false
    if (track.waveform_data) {
      try {
        const parsed = typeof track.waveform_data === 'string'
          ? JSON.parse(track.waveform_data)
          : track.waveform_data
        if (Array.isArray(parsed) && parsed.length > 40) {
          multiResRef.current = { version: 1, overview: parsed, duration: Number(track.duration) || 0 }
          hasInstantOverview = true
          setRenderRevision((r) => r + 1)
        }
      } catch {
        hasInstantOverview = false
      }
    }

    if (!hasInstantOverview) {
      multiResRef.current = null
      setRenderRevision((r) => r + 1)
    }
    setIsDecoding(!hasInstantOverview)

    loadTrackMultiResolutionWaveform(track, token)
      .then((bundle) => {
        if (cancelled) return
        if (bundle) {
          multiResRef.current = bundle
          if (bundle.duration) setDecodedDuration(bundle.duration)
          setRenderRevision((r) => r + 1)
        } else if (!hasInstantOverview) {
          setDecodeError('Audio file unavailable for waveform decoding')
        }
      })
      .catch((err) => {
        if (!cancelled && !hasInstantOverview) {
          setDecodeError(err.message || 'Could not decode waveform')
        }
      })
      .finally(() => {
        if (!cancelled) setIsDecoding(false)
      })

    return () => {
      cancelled = true
    }
  }, [track?.id, track?.path, token])

  // Track exact container pixel size cleanly with ResizeObserver
  useEffect(() => {
    const updateSizes = () => {
      const ov = overviewWrapRef.current?.getBoundingClientRect()
      const zm = zoomedWrapRef.current?.getBoundingClientRect()
      setCanvasSize({
        ovW: Math.max(120, Math.floor(ov?.width || 800)),
        ovH: Math.max(24, Math.floor(ov?.height || 32)),
        zmW: Math.max(120, Math.floor(zm?.width || 800)),
        zmH: Math.max(48, Math.floor(zm?.height || 92)),
      })
    }
    updateSizes()
    const ro = new ResizeObserver(updateSizes)
    if (overviewWrapRef.current) ro.observe(overviewWrapRef.current)
    if (zoomedWrapRef.current) ro.observe(zoomedWrapRef.current)
    return () => ro.disconnect()
  }, [])

  // High-frequency imperative canvas renderer (runs outside React render tree at display refresh rate)
  const renderFrame = useCallback(() => {
    const state = usePlayerStore.getState()
    const el = state.audioEl
    const liveTime = isCurrentTrack
      ? (el && state.pendingSeekTime === null && Number.isFinite(el.currentTime) && el.readyState >= 1
          ? el.currentTime
          : state.currentTime)
      : 0

    const dur = activeDuration
    const progressRatio = dur > 0 ? Math.min(1, Math.max(0, liveTime / dur)) : 0
    const mr = multiResRef.current

    if (elapsedLabelRef.current) {
      elapsedLabelRef.current.textContent = formatTime(liveTime)
    }
    if (durationLabelRef.current) {
      durationLabelRef.current.textContent = dur > 0 ? formatTime(dur) : '0:00'
    }

    // 1. Overview Canvas (Peak-pooled per 1px slice)
    const ovCanvas = overviewCanvasRef.current
    if (ovCanvas) {
      const dpr = window.devicePixelRatio || 1
      const w = canvasSize.ovW
      const h = canvasSize.ovH
      if (ovCanvas.width !== Math.round(w * dpr) || ovCanvas.height !== Math.round(h * dpr)) {
        ovCanvas.width = Math.round(w * dpr)
        ovCanvas.height = Math.round(h * dpr)
      }
      const ctx = ovCanvas.getContext('2d')
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, w, h)

      const midY = h / 2
      ctx.strokeStyle = 'rgba(149, 205, 251, 0.14)'
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(0, midY)
      ctx.lineTo(w, midY)
      ctx.stroke()

      const ovTier = mr?.medium?.pos?.length ? mr.medium : mr?.overview
      const bpmVal = Number(track?.bpm || track?.beatgrid?.bpm || 0)
      const phraseSec = bpmVal >= 50 && bpmVal <= 220 ? (60 / bpmVal) * 8 : 8
      if (ovTier && dur > 0) {
        const pxStep = 1 / Math.min(2, dpr)
        const dt = (dur * pxStep) / w
        for (let x = 0; x < w; x += pxStep) {
          const t0 = (x / w) * dur
          const t1 = t0 + dt
          const sample = sampleTierRange(ovTier, t0, t1, dur)
          if (!sample) continue
          drawHdColumn(ctx, x, pxStep + 0.15, midY, h * 0.46, sample, colorMode, t0 <= liveTime, t0 / phraseSec)
        }
      }

      // Intro/outro regions subtly tinted on overview when analyzed
      if (dur > 0 && Number(track?.intro_end) > 0.5) {
        const ix = Math.min(w, (Number(track.intro_end) / dur) * w)
        ctx.fillStyle = 'rgba(149, 205, 251, 0.08)'
        ctx.fillRect(0, 0, ix, h)
      }

      if (isCurrentTrack && dur > 0 && loopIn !== null) {
        const lx1 = Math.min(1, Math.max(0, loopIn / dur)) * w
        if (loopOut !== null && loopOut > loopIn) {
          const lx2 = Math.min(1, Math.max(0, loopOut / dur)) * w
          ctx.fillStyle = loopActive ? 'rgba(34, 197, 94, 0.22)' : 'rgba(149, 205, 251, 0.15)'
          ctx.fillRect(lx1, 0, Math.max(2, lx2 - lx1), h)
          ctx.strokeStyle = loopActive ? '#22C55E' : '#95CDFB'
          ctx.lineWidth = 1.5
          ctx.strokeRect(lx1, 0.5, Math.max(2, lx2 - lx1), h - 1)
        }
      }

      if (dur > 0) {
        const winStart = followMode === 'static'
          ? staticStartSecRef.current
          : Math.max(0, liveTime - FOLLOW_PLAYHEAD_RATIO * windowSec)
        const zoomSpan = Math.min(1, windowSec / dur)
        const winW = Math.max(8, zoomSpan * w)
        const winX = Math.max(0, Math.min(w - winW, (winStart / dur) * w))
        ctx.fillStyle = 'rgba(255, 255, 255, 0.08)'
        ctx.fillRect(winX, 0, winW, h)
        ctx.strokeStyle = 'rgba(243, 217, 159, 0.55)'
        ctx.lineWidth = 1
        ctx.strokeRect(winX + 0.5, 0.5, winW - 1, h - 1)
      }

      if (Array.isArray(cues) && dur > 0) {
        for (const cue of cues) {
          const cx = Math.min(1, Math.max(0, (Number(cue.position) || 0) / dur)) * w
          ctx.fillStyle = cue.color || (cue.kind === 'memory' ? '#95CDFB' : '#FF5E3A')
          ctx.fillRect(cx - 1, 0, 2, h)
        }
      }

      if (hoverRatioRef.current !== null) {
        const hx = hoverRatioRef.current * w
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)'
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.moveTo(hx, 0)
        ctx.lineTo(hx, h)
        ctx.stroke()
      }

      const px = progressRatio * w
      ctx.strokeStyle = '#FFFFFF'
      ctx.lineWidth = 1.8
      ctx.beginPath()
      ctx.moveTo(px, 0)
      ctx.lineTo(px, h)
      ctx.stroke()
    }

    // 2. Main High-Resolution Zoomed Waveform Canvas
    const zmCanvas = zoomedCanvasRef.current
    if (zmCanvas) {
      const dpr = window.devicePixelRatio || 1
      const w = canvasSize.zmW
      const h = canvasSize.zmH
      if (zmCanvas.width !== Math.round(w * dpr) || zmCanvas.height !== Math.round(h * dpr)) {
        zmCanvas.width = Math.round(w * dpr)
        zmCanvas.height = Math.round(h * dpr)
      }
      const ctx = zmCanvas.getContext('2d')
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, w, h)

      const midY = h / 2
      const startSec = followMode === 'static'
        ? Math.max(0, Math.min(Math.max(0, dur - windowSec), staticStartSecRef.current))
        : liveTime - FOLLOW_PLAYHEAD_RATIO * windowSec
      const endSec = startSec + windowSec
      windowInfoRef.current = { startSec, endSec }

      // Zero-crossing horizontal reference axis
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)'
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(0, midY)
      ctx.lineTo(w, midY)
      ctx.stroke()

      // Saved Loop markers on timeline
      const savedLoops = Array.isArray(track?.loops) ? track.loops : []
      for (const lp of savedLoops) {
        const ls = Number(lp.start_position ?? lp.start)
        const le = Number(lp.end_position ?? lp.end)
        if (!Number.isFinite(ls) || !Number.isFinite(le) || le <= ls) continue
        const x1 = ((ls - startSec) / windowSec) * w
        const x2 = ((le - startSec) / windowSec) * w
        if (x2 >= 0 && x1 <= w) {
          ctx.fillStyle = 'rgba(54, 213, 138, 0.10)'
          ctx.fillRect(x1, 0, Math.max(2, x2 - x1), h)
          ctx.strokeStyle = 'rgba(54, 213, 138, 0.55)'
          ctx.lineWidth = 1
          ctx.strokeRect(x1 + 0.5, 0.5, Math.max(2, x2 - x1 - 1), h - 1)
        }
      }

      // Active deck loop highlight + IN/OUT markers
      if (isCurrentTrack && loopIn !== null) {
        const lx1 = ((loopIn - startSec) / windowSec) * w
        if (loopOut !== null && loopOut > loopIn) {
          const lx2 = ((loopOut - startSec) / windowSec) * w
          if (lx2 >= 0 && lx1 <= w) {
            ctx.fillStyle = loopActive ? 'rgba(54, 213, 138, 0.20)' : 'rgba(56, 217, 245, 0.12)'
            ctx.fillRect(lx1, 0, lx2 - lx1, h)
            ctx.strokeStyle = loopActive ? '#36D58A' : '#38D9F5'
            ctx.lineWidth = 1.6
            ctx.beginPath()
            ctx.moveTo(lx1, 0)
            ctx.lineTo(lx1, h)
            ctx.moveTo(lx2, 0)
            ctx.lineTo(lx2, h)
            ctx.stroke()
            ctx.fillStyle = loopActive ? '#36D58A' : '#38D9F5'
            ctx.font = 'bold 8px SF Mono, Menlo, monospace'
            if (lx1 >= -12 && lx1 <= w) ctx.fillText('IN', Math.max(2, lx1 + 3), h - 4)
            if (lx2 >= 0 && lx2 <= w + 12) ctx.fillText('OUT', Math.min(w - 22, lx2 - 20), h - 4)
          }
        } else if (lx1 >= 0 && lx1 <= w) {
          ctx.strokeStyle = '#38D9F5'
          ctx.lineWidth = 1.5
          ctx.beginPath()
          ctx.moveTo(lx1, 0)
          ctx.lineTo(lx1, h)
          ctx.stroke()
        }
      }

      // Select sharpest multi-resolution tier for active zoom level cleanly aligned to pixels
      const detailTier = windowSec <= 20
        ? (mr?.detail?.pos?.length ? mr.detail : mr?.medium?.pos?.length ? mr.medium : mr?.overview)
        : (mr?.medium?.pos?.length ? mr.medium : mr?.detail?.pos?.length ? mr.detail : mr?.overview)

      if (detailTier && dur > 0) {
        const bpmVal = Number(track?.bpm || track?.beatgrid?.bpm || 0)
        const phraseSec = bpmVal >= 50 && bpmVal <= 220 ? (60 / bpmVal) * 8 : 8
        const pxStep = 1 / Math.min(2, dpr)
        const dtPerSlice = (windowSec * pxStep) / w
        for (let x = 0; x < w; x += pxStep) {
          const t0 = startSec + (x / w) * windowSec
          const t1 = t0 + dtPerSlice
          if (t1 < 0 || t0 > dur) continue
          const sample = sampleTierRange(detailTier, Math.max(0, t0), Math.min(dur, t1), dur)
          if (!sample) continue
          drawHdColumn(ctx, x, pxStep, midY, h * 0.44, sample, colorMode, t0 <= liveTime, Math.max(0, t0) / phraseSec)
        }
      }

      // Beatgrid + Bar Numbers + 16-Bar Phrase Boundary Markers
      if (showGrid) {
        const bpm = Number(track?.bpm || track?.beatgrid?.bpm || 0)
        if (bpm >= 50 && bpm <= 220) {
          const beatSec = 60 / bpm
          const anchor = Number(track?.beatgrid?.anchor || 0)
          const firstBeatIndex = Math.floor((startSec - anchor) / beatSec)
          const lastBeatIndex = Math.ceil((endSec - anchor) / beatSec)
          ctx.font = '600 9px SF Mono, Menlo, monospace'
          for (let b = firstBeatIndex; b <= lastBeatIndex; b += 1) {
            const beatTime = anchor + b * beatSec
            if (beatTime < 0) continue
            const x = ((beatTime - startSec) / windowSec) * w
            const isDownbeat = ((b % 4) + 4) % 4 === 0
            const barNum = Math.floor(b / 4) + 1
            const isPhrase = isDownbeat && barNum >= 1 && (barNum - 1) % 16 === 0

            ctx.strokeStyle = isPhrase
              ? 'rgba(243, 217, 159, 0.92)'
              : isDownbeat
              ? 'rgba(240, 82, 82, 0.88)'
              : 'rgba(148, 163, 184, 0.24)'
            ctx.lineWidth = isPhrase ? 1.6 : isDownbeat ? 1.2 : 1
            ctx.beginPath()
            ctx.moveTo(x, 0)
            ctx.lineTo(x, h)
            ctx.stroke()

            if (isDownbeat && barNum >= 1) {
              if (isPhrase) {
                const phraseIdx = Math.floor((barNum - 1) / 16) + 1
                ctx.fillStyle = 'rgba(243, 217, 159, 0.92)'
                ctx.fillText(`${barNum} (P${phraseIdx})`, x + 4, 11)
              } else {
                ctx.fillStyle = 'rgba(226, 232, 240, 0.78)'
                ctx.fillText(String(barNum), x + 3, 10)
              }
            }
          }
        }
      }

      // Cue markers (Hot Cue flags A-H + Memory Cues, handling both 0-based and 1-based slots)
      if (Array.isArray(cues)) {
        const hasZeroSlot = cues.some((c) => c.kind !== 'memory' && Number(c.slot) === 0)
        cues.forEach((cue, idx) => {
          const pos = Number(cue.position) || 0
          if (pos < startSec || pos > endSec) return
          const cx = ((pos - startSec) / windowSec) * w
          const color = cue.color || (cue.kind === 'memory' ? '#38D9F5' : '#F05252')
          ctx.strokeStyle = color
          ctx.lineWidth = 2
          ctx.beginPath()
          ctx.moveTo(cx, 0)
          ctx.lineTo(cx, h)
          ctx.stroke()

          const rawSlot = Number.isFinite(Number(cue.slot)) ? Number(cue.slot) : idx
          const normalizedIdx = hasZeroSlot ? rawSlot : Math.max(0, rawSlot - 1)
          const letter = cue.kind === 'memory' ? 'M' : String.fromCharCode(65 + Math.max(0, Math.min(7, normalizedIdx)))
          const label = cue.name ? `${letter}: ${cue.name}` : letter

          ctx.fillStyle = color
          ctx.fillRect(cx, 2, 48, 13)
          ctx.fillStyle = '#07111B'
          ctx.font = 'bold 9px SF Mono, Menlo, monospace'
          ctx.fillText(label.slice(0, 8), cx + 3, 11)
        })
      }

      // Playhead Marker: fixed in Follow Mode, travels across window in Static Mode
      const rawPlayX = followMode === 'static'
        ? ((liveTime - startSec) / windowSec) * w
        : w * FOLLOW_PLAYHEAD_RATIO
      if (rawPlayX >= 0 && rawPlayX <= w) {
        ctx.strokeStyle = '#FFFFFF'
        ctx.lineWidth = 1.8
        ctx.beginPath()
        ctx.moveTo(rawPlayX, 0)
        ctx.lineTo(rawPlayX, h)
        ctx.stroke()
      } else if (followMode === 'static') {
        const isAhead = rawPlayX > w
        ctx.fillStyle = 'rgba(243, 217, 159, 0.90)'
        ctx.font = 'bold 9px SF Mono, Menlo, monospace'
        ctx.fillText(isAhead ? 'PLAYING ▶' : '◀ PLAYING', isAhead ? Math.max(4, w - 62) : 6, 12)
      }
    }
  }, [
    renderRevision,
    activeDuration,
    cues,
    track?.bpm,
    track?.beatgrid,
    track?.intro_end,
    track?.loops,
    canvasSize,
    windowSec,
    colorMode,
    followMode,
    showGrid,
    isCurrentTrack,
    loopIn,
    loopOut,
    loopActive,
  ])

  // Redraw immediately when parameters or paused/seek time change
  useEffect(() => {
    renderFrame()
    const unsub = usePlayerStore.subscribe((state, prev) => {
      if (
        state.currentTime !== prev.currentTime ||
        state.pendingSeekTime !== prev.pendingSeekTime
      ) {
        if (!state.isPlaying || !isCurrentTrack) {
          renderFrame()
        }
      }
    })
    return unsub
  }, [renderFrame, isCurrentTrack])

  // Continuous RAF rendering synced to `audioEl.currentTime` while playing
  useEffect(() => {
    if (!isPlaying || !isCurrentTrack) return undefined
    let rafId
    const animate = () => {
      renderFrame()
      rafId = requestAnimationFrame(animate)
    }
    rafId = requestAnimationFrame(animate)
    return () => cancelAnimationFrame(rafId)
  }, [isPlaying, isCurrentTrack, renderFrame])

  const seekOverviewFromEvent = useCallback((e) => {
    if (!overviewWrapRef.current || activeDuration <= 0) return
    const rect = overviewWrapRef.current.getBoundingClientRect()
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width))
    const targetSec = ratio * activeDuration
    if (followMode === 'static') {
      staticStartSecRef.current = Math.max(0, Math.min(Math.max(0, activeDuration - windowSec), targetSec - FOLLOW_PLAYHEAD_RATIO * windowSec))
    }
    if (!isCurrentTrack && track) {
      playTrack(track, null, targetSec)
    } else {
      seek(targetSec)
    }
    renderFrame()
  }, [activeDuration, isCurrentTrack, track, playTrack, seek, followMode, windowSec, renderFrame])

  const handleZoomedMouseDown = useCallback((e) => {
    if (!zoomedWrapRef.current || activeDuration <= 0) return
    const el = usePlayerStore.getState().audioEl
    const startLive = isCurrentTrack
      ? (el && Number.isFinite(el.currentTime) && el.readyState >= 1 ? el.currentTime : usePlayerStore.getState().currentTime)
      : 0
    zoomedDragRef.current = {
      startX: e.clientX,
      startTime: startLive,
      startWindowStart: windowInfoRef.current.startSec,
      moved: false,
      rect: zoomedWrapRef.current.getBoundingClientRect(),
    }
    setIsDraggingZoomed(true)
  }, [activeDuration, isCurrentTrack])

  useEffect(() => {
    if (!isDraggingZoomed) return undefined
    const onMove = (e) => {
      const drag = zoomedDragRef.current
      if (!drag || activeDuration <= 0) return
      const dx = e.clientX - drag.startX
      if (Math.abs(dx) > 3) drag.moved = true
      if (!drag.moved) return
      const dt = (-dx / drag.rect.width) * windowSec
      if (followMode === 'static') {
        staticStartSecRef.current = Math.max(0, Math.min(Math.max(0, activeDuration - windowSec), drag.startWindowStart + dt))
        renderFrame()
        return
      }
      // Follow Mode drag: throttle audio seeks cleanly so playback/seeking never stutters
      const targetSec = Math.max(0, Math.min(activeDuration, drag.startTime + dt))
      const now = performance.now()
      if (now - lastDragSeekAtRef.current >= 70) {
        lastDragSeekAtRef.current = now
        if (!isCurrentTrack && track) {
          playTrack(track, null, targetSec)
        } else {
          seek(targetSec)
        }
      }
    }
    const onUp = (e) => {
      const drag = zoomedDragRef.current
      zoomedDragRef.current = null
      setIsDraggingZoomed(false)
      if (!drag || activeDuration <= 0) return
      if (!drag.moved) {
        const clickRatio = Math.max(0, Math.min(1, (e.clientX - drag.rect.left) / drag.rect.width))
        const targetSec = Math.max(0, Math.min(activeDuration, drag.startWindowStart + clickRatio * windowSec))
        if (!isCurrentTrack && track) {
          playTrack(track, null, targetSec)
        } else {
          seek(targetSec)
        }
      } else if (followMode !== 'static') {
        const dt = (-(e.clientX - drag.startX) / drag.rect.width) * windowSec
        const targetSec = Math.max(0, Math.min(activeDuration, drag.startTime + dt))
        if (!isCurrentTrack && track) {
          playTrack(track, null, targetSec)
        } else {
          seek(targetSec)
        }
      }
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    return () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
  }, [isDraggingZoomed, activeDuration, windowSec, isCurrentTrack, track, playTrack, seek, followMode, renderFrame])

  useEffect(() => {
    if (!isScrubbingOverview) return undefined
    const onMove = (e) => seekOverviewFromEvent(e)
    const onUp = () => setIsScrubbingOverview(false)
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    return () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
  }, [isScrubbingOverview, seekOverviewFromEvent])

  useEffect(() => {
    const el = zoomedWrapRef.current
    if (!el) return undefined
    const onWheel = (e) => {
      if (Math.abs(e.deltaY) < 4) return
      e.preventDefault()
      if (e.deltaY < 0) {
        setZoomIndex((z) => Math.max(0, z - 1))
      } else {
        setZoomIndex((z) => Math.min(ZOOM_WINDOWS.length - 1, z + 1))
      }
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    const onKeyZoom = (e) => {
      if (e.detail === 'in') setZoomIndex((z) => Math.max(0, z - 1))
      else if (e.detail === 'out') setZoomIndex((z) => Math.min(ZOOM_WINDOWS.length - 1, z + 1))
    }
    window.addEventListener('waveform-zoom', onKeyZoom)
    return () => {
      el.removeEventListener('wheel', onWheel)
      window.removeEventListener('waveform-zoom', onKeyZoom)
    }
  }, [])

  const nudgeBeatgrid = (deltaAnchor, multiplier = 1) => {
    if (!track || !onUpdateBeatgrid) return
    const curBpm = Number(track.bpm || track.beatgrid?.bpm || 120)
    const nextBpm = Math.round(Math.max(50, Math.min(220, curBpm * multiplier)) * 10) / 10
    const curAnchor = Number(track.beatgrid?.anchor || 0)
    const nextAnchor = deltaAnchor === 'reset' ? 0 : Math.max(0, Number((curAnchor + deltaAnchor).toFixed(3)))
    onUpdateBeatgrid({ bpm: nextBpm, beatgrid: { bpm: nextBpm, anchor: nextAnchor } })
  }

  return (
    <div className="w-full min-w-0 overflow-hidden bg-[#0A1018] border-b border-[#1E293B] select-none">
      {/* Row 1: GRID Button | Full-Track Overview Waveform | Circular - / + Zoom Buttons */}
      <div className="h-9 flex items-center gap-1.5 px-2 bg-[#131b26] border-b border-border/60 relative">
        <div className="relative">
          <button
            onClick={() => setShowGridMenu((v) => !v)}
            className={`px-2.5 h-6 rounded border text-[10px] font-semibold tracking-wider uppercase transition-colors ${
              showGridMenu || !showGrid
                ? 'bg-brand-accent/15 border-brand-accent text-brand-accent'
                : 'bg-[#1a2432] border-border hover:border-text-muted text-text-secondary hover:text-text-primary'
            }`}
            title="Beatgrid Controls (Nudge, x2 / /2, Show/Hide)"
          >
            GRID
          </button>

          {showGridMenu && (
            <div className="absolute left-0 top-8 z-40 w-60 bg-background-secondary border border-border rounded-lg shadow-2xl p-3 space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-text-primary">Beatgrid Tools</span>
                <button
                  onClick={toggleGrid}
                  className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                    showGrid ? 'bg-brand-accent text-brand-primary' : 'bg-background-tertiary text-text-secondary'
                  }`}
                >
                  {showGrid ? 'Visible' : 'Hidden'}
                </button>
              </div>
              {onUpdateBeatgrid && (
                <>
                  <div className="flex items-center justify-between gap-1.5">
                    <button
                      onClick={() => nudgeBeatgrid(0, 0.5)}
                      className="flex-1 py-1 rounded bg-background-tertiary hover:bg-background-elevated text-[11px] font-mono text-text-primary"
                    >
                      ÷2 BPM
                    </button>
                    <button
                      onClick={() => nudgeBeatgrid(0, 2)}
                      className="flex-1 py-1 rounded bg-background-tertiary hover:bg-background-elevated text-[11px] font-mono text-text-primary"
                    >
                      ×2 BPM
                    </button>
                  </div>
                  <div className="flex items-center justify-between gap-1.5">
                    <button
                      onClick={() => nudgeBeatgrid(-0.015)}
                      className="flex-1 py-1 rounded bg-background-tertiary hover:bg-background-elevated text-[11px] font-mono text-text-primary"
                    >
                      ◀ -15ms
                    </button>
                    <button
                      onClick={() => nudgeBeatgrid(0.015)}
                      className="flex-1 py-1 rounded bg-background-tertiary hover:bg-background-elevated text-[11px] font-mono text-text-primary"
                    >
                      +15ms ▶
                    </button>
                    <button
                      onClick={() => nudgeBeatgrid('reset')}
                      title="Reset downbeat anchor"
                      className="p-1.5 rounded bg-background-tertiary hover:bg-background-elevated text-text-muted hover:text-text-primary"
                    >
                      <RotateCcw className="w-3 h-3" />
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        <div
          ref={overviewWrapRef}
          onMouseDown={(e) => {
            setIsScrubbingOverview(true)
            seekOverviewFromEvent(e)
          }}
          onMouseMove={(e) => {
            if (!overviewWrapRef.current) return
            const rect = overviewWrapRef.current.getBoundingClientRect()
            hoverRatioRef.current = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width))
            if (!isPlaying) renderFrame()
          }}
          onMouseLeave={() => {
            hoverRatioRef.current = null
            if (!isPlaying) renderFrame()
          }}
          className="flex-1 min-w-0 h-7 relative cursor-pointer rounded bg-[#0c131d] border border-border/50 overflow-hidden"
          title="Click or drag anywhere to seek"
        >
          <canvas ref={overviewCanvasRef} className="w-full h-full block" />
        </div>

        {/* Follow / Static Toggle + Circular - / + Zoom & Expand Controls */}
        <div className="flex items-center gap-1 shrink-0">
          <div className="flex items-center rounded-md border border-border bg-[#0A1018] overflow-hidden mr-1">
            <button
              onClick={() => setWaveformFollowMode('follow')}
              className={`px-2 h-6 text-[10px] font-semibold transition-colors ${
                followMode !== 'static'
                  ? 'bg-[#E6C78A] text-[#07111B]'
                  : 'text-[#94A3B8] hover:text-[#F4F6F8]'
              }`}
              title="Follow Mode (playhead anchored while waveform scrolls continuously, shortcut: F)"
            >
              Follow
            </button>
            <button
              onClick={() => {
                const state = usePlayerStore.getState()
                const el = state.audioEl
                const live = isCurrentTrack && el && Number.isFinite(el.currentTime) ? el.currentTime : state.currentTime
                staticStartSecRef.current = Math.max(0, Math.min(Math.max(0, activeDuration - windowSec), live - FOLLOW_PLAYHEAD_RATIO * windowSec))
                setWaveformFollowMode('static')
              }}
              className={`px-2 h-6 text-[10px] font-semibold transition-colors ${
                followMode === 'static'
                  ? 'bg-[#E6C78A] text-[#07111B]'
                  : 'text-[#94A3B8] hover:text-[#F4F6F8]'
              }`}
              title="Static Mode (stationary waveform page, playhead travels across window, shortcut: F)"
            >
              Static
            </button>
          </div>
          <button
            onClick={() => setZoomIndex((z) => Math.min(ZOOM_WINDOWS.length - 1, z + 1))}
            disabled={zoomIndex === ZOOM_WINDOWS.length - 1}
            className="w-6 h-6 rounded-full border border-border bg-[#1a2432] hover:border-text-muted text-text-secondary hover:text-text-primary disabled:opacity-35 flex items-center justify-center transition-colors"
            title={`Zoom out (${windowSec}s)`}
          >
            <Minus className="w-3 h-3" />
          </button>
          <button
            onClick={() => setZoomIndex((z) => Math.max(0, z - 1))}
            disabled={zoomIndex === 0}
            className="w-6 h-6 rounded-full border border-border bg-[#1a2432] hover:border-text-muted text-text-secondary hover:text-text-primary disabled:opacity-35 flex items-center justify-center transition-colors"
            title={`Zoom in (${windowSec}s)`}
          >
            <Plus className="w-3 h-3" />
          </button>
          <button
            onClick={() => setIsExpandedHeight((v) => !v)}
            className={`w-6 h-6 rounded-full border flex items-center justify-center transition-colors ${
              isExpandedHeight
                ? 'border-brand-accent bg-brand-accent/15 text-brand-accent'
                : 'border-border bg-[#1a2432] hover:border-text-muted text-text-secondary hover:text-text-primary'
            }`}
            title={isExpandedHeight ? 'Collapse waveform height' : 'Expand waveform height'}
          >
            {isExpandedHeight ? <Minimize2 className="w-3 h-3" /> : <Maximize2 className="w-3 h-3" />}
          </button>
        </div>
      </div>

      {/* Row 2: High-Resolution Detailed Scrolling Beatgrid Waveform */}
      <div
        ref={zoomedWrapRef}
        onMouseDown={handleZoomedMouseDown}
        className={`${isExpandedHeight ? 'h-[168px]' : 'h-[92px]'} transition-[height] duration-150 relative bg-[#0b1118] overflow-hidden ${isDraggingZoomed ? 'cursor-grabbing' : 'cursor-grab'}`}
        title="Click to jump, drag to scrub, scroll to zoom"
      >
        <canvas ref={zoomedCanvasRef} className="w-full h-full block" />

        <div
          ref={elapsedLabelRef}
          className="absolute left-2 bottom-1 text-[10px] font-mono text-text-secondary pointer-events-none bg-[#0b1118]/75 px-1 rounded"
        >
          0:00
        </div>
        <div
          ref={durationLabelRef}
          className="absolute right-2 bottom-1 text-[10px] font-mono text-text-secondary pointer-events-none bg-[#0b1118]/75 px-1 rounded"
        >
          {formatTime(activeDuration)}
        </div>

        {isDecoding && (
          <div className="absolute inset-0 flex items-center justify-center gap-2 bg-[#0b1118]/75 text-xs text-brand-accent font-mono pointer-events-none">
            <Loader2 className="w-4 h-4 animate-spin text-brand-sky" />
            <span>Decoding HD multi-resolution waveform...</span>
          </div>
        )}

        {!isDecoding && decodeError && !multiResRef.current && (
          <div className="absolute inset-0 flex items-center justify-center text-[11px] text-text-muted font-mono px-4 text-center pointer-events-none">
            {decodeError}
          </div>
        )}
      </div>
    </div>
  )
}
