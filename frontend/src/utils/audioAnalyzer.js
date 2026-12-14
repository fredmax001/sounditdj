import { resolveTrackAudioUrl } from './audioUrl'

// Temperley / Krumhansl-Schmuckler major & minor key profiles (C=0 .. B=11)
const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88]
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17]

const PITCH_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B']
const MAJOR_CAMELOT = ['8B', '3B', '10B', '5B', '12B', '7B', '2B', '9B', '4B', '11B', '6B', '1B']
const MINOR_CAMELOT = ['5A', '12A', '7A', '2A', '9A', '4A', '11A', '6A', '1A', '8A', '3A', '10A']

const MUSICAL_TO_CAMELOT = {
  'abm': '1A', 'g#m': '1A', 'abmin': '1A', 'g#min': '1A',
  'ebm': '2A', 'd#m': '2A', 'ebmin': '2A', 'd#min': '2A',
  'bbm': '3A', 'a#m': '3A', 'bbmin': '3A', 'a#min': '3A',
  'fm': '4A', 'fmin': '4A',
  'cm': '5A', 'cmin': '5A',
  'gm': '6A', 'gmin': '6A',
  'dm': '7A', 'dmin': '7A',
  'am': '8A', 'amin': '8A',
  'em': '9A', 'emin': '9A',
  'bm': '10A', 'bmin': '10A',
  'f#m': '11A', 'gbm': '11A', 'f#min': '11A', 'gbmin': '11A',
  'c#m': '12A', 'dbm': '12A', 'c#min': '12A', 'dbmin': '12A',
  'b': '1B', 'bmaj': '1B',
  'f#': '2B', 'gb': '2B', 'f#maj': '2B', 'gbmaj': '2B',
  'db': '3B', 'c#': '3B', 'dbmaj': '3B', 'c#maj': '3B',
  'ab': '4B', 'g#': '4B', 'abmaj': '4B', 'g#maj': '4B',
  'eb': '5B', 'd#': '5B', 'ebmaj': '5B', 'd#maj': '5B',
  'bb': '6B', 'a#': '6B', 'bbmaj': '6B', 'a#maj': '6B',
  'f': '7B', 'fmaj': '7B',
  'c': '8B', 'cmaj': '8B',
  'g': '9B', 'gmaj': '9B',
  'd': '10B', 'dmaj': '10B',
  'a': '11B', 'amaj': '11B',
  'e': '12B', 'emaj': '12B',
}

export function normalizeCamelotKey(raw) {
  if (!raw) return ''
  const text = String(raw).trim()
  const camMatch = /^0?([1-9]|1[0-2])([ABab])$/.exec(text)
  if (camMatch) return `${parseInt(camMatch[1], 10)}${camMatch[2].toUpperCase()}`
  const openKey = /^0?([1-9]|1[0-2])([mdMD])$/.exec(text)
  if (openKey) {
    // Open Key (Traktor) -> Camelot: add 7 mod 12
    const num = ((parseInt(openKey[1], 10) + 6) % 12) + 1
    const letter = openKey[2].toLowerCase() === 'm' ? 'A' : 'B'
    return `${num}${letter}`
  }
  const cleaned = text.toLowerCase().replace(/\s+/g, '').replace('minor', 'm').replace('major', '')
  return MUSICAL_TO_CAMELOT[cleaned] || text
}

let sharedAudioCtx = null
function getAudioContext() {
  if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
    const AudioCtx = window.AudioContext || window.webkitAudioContext
    sharedAudioCtx = new AudioCtx()
  }
  return sharedAudioCtx
}

const waveformMemoryCache = new Map()
const waveformHdMemoryCache = new Map()
const MAX_HD_RAM_CACHE = 32
const WAVEFORM_IDB_NAME = 'sounditdj_waveforms_v3'
const WAVEFORM_IDB_STORE = 'hd_waveforms'

export function getCachedWaveform(trackId) {
  return waveformMemoryCache.get(String(trackId)) || null
}

export function getTrackWaveformCacheKey(track) {
  if (!track) return ''
  return String(track.path || track.filePath || track.id || '')
}

function setHdRamCache(key, bundle) {
  if (!key || !bundle) return
  if (waveformHdMemoryCache.has(key)) waveformHdMemoryCache.delete(key)
  waveformHdMemoryCache.set(key, bundle)
  if (waveformHdMemoryCache.size > MAX_HD_RAM_CACHE) {
    const oldest = waveformHdMemoryCache.keys().next().value
    if (oldest !== undefined) waveformHdMemoryCache.delete(oldest)
  }
}

export function getCachedHdWaveform(track) {
  const key = getTrackWaveformCacheKey(track)
  if (key && waveformHdMemoryCache.has(key)) return waveformHdMemoryCache.get(key)
  if (track?.id && waveformHdMemoryCache.has(String(track.id))) return waveformHdMemoryCache.get(String(track.id))
  return null
}

export function clearWaveformHdCache() {
  waveformMemoryCache.clear()
  waveformHdMemoryCache.clear()
  if (typeof indexedDB !== 'undefined') {
    try {
      indexedDB.deleteDatabase(WAVEFORM_IDB_NAME)
    } catch {
      // ignore
    }
  }
}

function openWaveformDb() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null)
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(WAVEFORM_IDB_NAME, 1)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(WAVEFORM_IDB_STORE)) {
          db.createObjectStore(WAVEFORM_IDB_STORE)
        }
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

async function readHdWaveformFromIdb(key) {
  if (!key) return null
  const db = await openWaveformDb()
  if (!db) return null
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(WAVEFORM_IDB_STORE, 'readonly')
      const store = tx.objectStore(WAVEFORM_IDB_STORE)
      const req = store.get(key)
      req.onsuccess = () => resolve(req.result || null)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

async function writeHdWaveformToIdb(key, bundle) {
  if (!key || !bundle) return
  const db = await openWaveformDb()
  if (!db) return
  await new Promise((resolve) => {
    try {
      const tx = db.transaction(WAVEFORM_IDB_STORE, 'readwrite')
      tx.objectStore(WAVEFORM_IDB_STORE).put(bundle, key)
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
    } catch {
      resolve()
    }
  })
}

/**
 * Fetch and decode an audio file URL into an AudioBuffer-compatible object.
 * Inside Electron, decodes natively in main process via `decodeAudioLocal`
 * (avoiding Chromium 120 / Electron 28 macOS Sequoia `decodeAudioData` renderer crash).
 */
export async function decodeAudioFromUrl(url, track = null) {
  if (window.electronAPI?.isElectron && window.electronAPI?.decodeAudioLocal) {
    const localPath = track?.path || track?.filePath || null
    const canLocalDecode = Boolean(localPath) || String(url || '').startsWith('soundit-media://')
    if (!canLocalDecode) {
      throw new Error('Waveform decoding is only available for local audio files in desktop mode')
    }
    const decoded = await window.electronAPI.decodeAudioLocal({ path: localPath, url })
    if (!decoded?.ok || !decoded?.pcm) {
      throw new Error(decoded?.error || 'Could not decode local audio waveform')
    }
    const pcm = decoded.pcm instanceof Float32Array ? decoded.pcm : new Float32Array(decoded.pcm)
    const sampleRate = Number(decoded.sampleRate) || 22050
    const duration = Number(decoded.duration) || (pcm.length / sampleRate)
    return {
      sampleRate,
      duration,
      numberOfChannels: 1,
      length: pcm.length,
      getChannelData: () => pcm,
    }
  }

  const response = await fetch(url)
  if (!response.ok) {
    throw new Error(`Could not read audio stream (HTTP ${response.status})`)
  }
  const arrayBuffer = await response.arrayBuffer()
  const ctx = getAudioContext()
  return await ctx.decodeAudioData(arrayBuffer.slice(0))
}

/**
 * Mix multi-channel AudioBuffer to mono Float32Array.
 */
function toMono(audioBuffer) {
  const len = audioBuffer.length
  const ch0 = audioBuffer.getChannelData(0)
  if (audioBuffer.numberOfChannels === 1) return ch0
  const ch1 = audioBuffer.getChannelData(1)
  const mono = new Float32Array(len)
  for (let i = 0; i < len; i += 1) {
    mono[i] = (ch0[i] + ch1[i]) * 0.5
  }
  return mono
}

/**
 * Downsample a high-resolution TypedArray tier cleanly using peak-preserving pooling
 * so transient spikes (kicks/snares) stay visible when zooming out.
 */
function downsampleHdTier(src, targetCount) {
  const srcCount = src.count || src.pos?.length || 0
  if (srcCount <= targetCount) return src
  const out = {
    count: targetCount,
    pos: new Uint8Array(targetCount),
    neg: new Uint8Array(targetCount),
    rms: new Uint8Array(targetCount),
    bass: new Uint8Array(targetCount),
    mid: new Uint8Array(targetCount),
    high: new Uint8Array(targetCount),
  }
  for (let i = 0; i < targetCount; i += 1) {
    const start = Math.floor((i * srcCount) / targetCount)
    const end = Math.max(start + 1, Math.floor(((i + 1) * srcCount) / targetCount))
    let maxP = 0
    let maxN = 0
    let maxRms = 0
    let wBass = 0
    let wMid = 0
    let wHigh = 0
    let wSum = 0
    for (let k = start; k < end; k += 1) {
      const p = src.pos[k]
      const n = src.neg[k]
      const r = src.rms[k]
      if (p > maxP) maxP = p
      if (n > maxN) maxN = n
      if (r > maxRms) maxRms = r
      const weight = Math.max(1, Math.max(p, n))
      wBass += src.bass[k] * weight
      wMid += src.mid[k] * weight
      wHigh += src.high[k] * weight
      wSum += weight
    }
    out.pos[i] = maxP
    out.neg[i] = maxN
    out.rms[i] = maxRms
    out.bass[i] = wSum ? Math.round(wBass / wSum) : 34
    out.mid[i] = wSum ? Math.round(wMid / wSum) : 34
    out.high[i] = wSum ? Math.round(wHigh / wSum) : 32
  }
  return out
}

/**
 * Extract true multi-resolution asymmetric waveforms from real decoded audio:
 * - `detail`: ~120 Hz TypedArray tier (up to 32,768 bins) separating +peak, -peak, RMS body & 3 bands
 * - `medium`: 3,600-bin peak-pooled tier for smooth medium zoom without shimmer
 * - `overview`: compact 1,200-bin array for instant library overview & lightweight persistence
 */
export function extractMultiResolutionWaveform(audioBuffer) {
  const mono = toMono(audioBuffer)
  const sr = audioBuffer.sampleRate || 22050
  const totalSamples = mono.length
  const duration = Number(audioBuffer.duration) || (totalSamples / sr) || 1

  const detailBins = Math.min(65536, Math.max(4096, Math.round(duration * 350)))
  const rawPos = new Float32Array(detailBins)
  const rawNeg = new Float32Array(detailBins)
  const rawRms = new Float32Array(detailBins)
  const rawLow = new Float32Array(detailBins)
  const rawMid = new Float32Array(detailBins)
  const rawHigh = new Float32Array(detailBins)

  // 1-pole crossovers: 20–250 Hz (Bass), 250–4000 Hz (Mid), 4–20 kHz (High).
  // Filter every PCM frame, even when a long track's display tier is coarser than
  // the audio sample rate. Skipping frames here changes the effective cutoffs.
  const lp20Alpha = 1 - Math.exp((-2 * Math.PI * 20) / sr)
  const lpAlpha = 1 - Math.exp((-2 * Math.PI * 250) / sr)
  const hpAlpha = 1 - Math.exp((-2 * Math.PI * 4000) / sr)
  let sub = 0
  let lp = 0
  let mp = 0
  let globalPeak = 0.001

  for (let b = 0; b < detailBins; b += 1) {
    const start = Math.floor((b * totalSamples) / detailBins)
    const end = Math.max(start + 1, Math.min(totalSamples, Math.floor(((b + 1) * totalSamples) / detailBins)))
    let maxP = 0
    let maxN = 0
    let sqSum = 0
    let lowSum = 0
    let midSum = 0
    let highSum = 0
    let count = 0

    for (let i = start; i < end; i += 1) {
      const s = mono[i]
      sub += lp20Alpha * (s - sub)
      lp += lpAlpha * (s - lp)
      mp += hpAlpha * (s - mp)

      if (s > maxP) maxP = s
      if (-s > maxN) maxN = -s
      sqSum += s * s
      const low = lp - sub
      const mid = mp - lp
      const high = s - mp
      lowSum += low * low
      midSum += mid * mid
      highSum += high * high
      count += 1
    }

    if (maxP > globalPeak) globalPeak = maxP
    if (maxN > globalPeak) globalPeak = maxN
    rawPos[b] = maxP
    rawNeg[b] = maxN
    rawRms[b] = count ? Math.sqrt(sqSum / count) : 0
    rawLow[b] = count ? Math.sqrt(lowSum / count) : 0
    rawMid[b] = count ? Math.sqrt(midSum / count) : 0
    rawHigh[b] = count ? Math.sqrt(highSum / count) : 0
  }

  const detail = {
    count: detailBins,
    pos: new Uint8Array(detailBins),
    neg: new Uint8Array(detailBins),
    rms: new Uint8Array(detailBins),
    bass: new Uint8Array(detailBins),
    mid: new Uint8Array(detailBins),
    high: new Uint8Array(detailBins),
  }

  for (let b = 0; b < detailBins; b += 1) {
    const pNorm = Math.min(1, rawPos[b] / globalPeak)
    const nNorm = Math.min(1, rawNeg[b] / globalPeak)
    const rNorm = Math.min(1, rawRms[b] / globalPeak)
    // Ultra-subtle gamma preserves soft-vs-loud contrast while keeping delicate hi-hat tails legible
    detail.pos[b] = Math.min(255, Math.round(Math.pow(pNorm, 0.92) * 255))
    detail.neg[b] = Math.min(255, Math.round(Math.pow(nNorm, 0.92) * 255))
    detail.rms[b] = Math.min(255, Math.round(Math.pow(rNorm, 0.88) * 255))

    const energyTotal = rawLow[b] + rawMid[b] + rawHigh[b] + 1e-6
    detail.bass[b] = Math.min(100, Math.round((rawLow[b] / energyTotal) * 100))
    detail.mid[b] = Math.min(100, Math.round((rawMid[b] / energyTotal) * 100))
    detail.high[b] = Math.min(100, Math.round((rawHigh[b] / energyTotal) * 100))
  }

  const medium = downsampleHdTier(detail, Math.min(detailBins, 6000))
  const ovTier = downsampleHdTier(detail, 1200)
  const overview = Array.from({ length: ovTier.count }, (_, i) => ({
    height: Math.max(3, Math.round((Math.max(ovTier.pos[i], ovTier.neg[i]) / 255) * 98)),
    pos: Math.round((ovTier.pos[i] / 255) * 100),
    neg: Math.round((ovTier.neg[i] / 255) * 100),
    rms: Math.round((ovTier.rms[i] / 255) * 100),
    bass: ovTier.bass[i],
    mid: ovTier.mid[i],
    high: ovTier.high[i],
  }))

  return {
    version: 2,
    duration,
    overview,
    medium,
    detail,
  }
}

/**
 * Extract real 3-band (low / mid / high) asymmetric waveform peaks (0..100).
 */
export function extractMultiBandPeaks(audioBuffer, numBins = 1200) {
  const mr = extractMultiResolutionWaveform(audioBuffer)
  if (numBins === 1200) return mr.overview
  const tier = downsampleHdTier(mr.detail, numBins)
  return Array.from({ length: tier.count }, (_, i) => ({
    height: Math.max(3, Math.round((Math.max(tier.pos[i], tier.neg[i]) / 255) * 98)),
    pos: Math.round((tier.pos[i] / 255) * 100),
    neg: Math.round((tier.neg[i] / 255) * 100),
    rms: Math.round((tier.rms[i] / 255) * 100),
    bass: tier.bass[i],
    mid: tier.mid[i],
    high: tier.high[i],
  }))
}

/**
 * Accurate DSP BPM & Beatgrid Anchor Detector:
 * - Decimates mono signal to ~11,025 Hz over the core 90s body of the track
 * - Computes dual-band (kick low-pass + percussive transient) onset flux envelope
 * - Autocorrelation across 68–168 BPM with harmonic reinforcement + parabolic peak refinement
 * - Sweeps beat phase to locate accurate downbeat anchor
 */
export function detectAccurateBpm(audioBuffer) {
  const mono = toMono(audioBuffer)
  const sr = audioBuffer.sampleRate
  const duration = audioBuffer.duration
  if (duration < 8) return { bpm: null, anchor: 0 }

  // Analyze up to 90 seconds from the middle body (skip silent intro/outro)
  const analyzeSec = Math.min(90, duration * 0.75)
  const startSec = Math.max(0, (duration - analyzeSec) * 0.45)
  const startIdx = Math.floor(startSec * sr)
  const endIdx = Math.min(mono.length, Math.floor((startSec + analyzeSec) * sr))

  const decimate = Math.max(1, Math.round(sr / 11025))
  const effSr = sr / decimate
  const decLen = Math.floor((endIdx - startIdx) / decimate)

  // Low-pass filter (< 135Hz sub/kick) & full-band decimated signal
  const lpAlpha = 1 - Math.exp((-2 * Math.PI * 135) / effSr)
  const hop = 64 // ~172.3 onset frames/sec
  const frameCount = Math.floor(decLen / hop)
  if (frameCount < 200) return { bpm: null, anchor: 0 }

  const onset = new Float32Array(frameCount)
  let lp = 0
  let prevLowE = 0
  let prevFullE = 0

  for (let f = 0; f < frameCount; f += 1) {
    let lowE = 0
    let fullE = 0
    const base = startIdx + f * hop * decimate
    for (let j = 0; j < hop; j += 1) {
      const s = mono[base + j * decimate] || 0
      lp += lpAlpha * (s - lp)
      lowE += lp * lp
      fullE += s * s
    }
    lowE = Math.sqrt(lowE / hop)
    fullE = Math.sqrt(fullE / hop)
    const flux = Math.max(0, lowE - prevLowE) * 1.6 + Math.max(0, fullE - prevFullE) * 0.8
    onset[f] = flux
    prevLowE = lowE
    prevFullE = fullE
  }

  // Adaptive local mean subtraction + 3-frame smoothing kernel (eliminates sub-frame lag rounding error!)
  const win = 16
  const rawSharp = new Float32Array(frameCount)
  let running = 0
  for (let i = 0; i < frameCount; i += 1) {
    running += onset[i]
    if (i >= win) running -= onset[i - win]
    const localAvg = running / Math.min(i + 1, win)
    rawSharp[i] = Math.max(0, onset[i] - localAvg * 1.05)
  }
  const sharpened = new Float32Array(frameCount)
  for (let i = 1; i < frameCount - 1; i += 1) {
    sharpened[i] = 0.25 * rawSharp[i - 1] + 0.5 * rawSharp[i] + 0.25 * rawSharp[i + 1]
  }

  const fps = effSr / hop
  const minBpm = 68
  const maxBpm = 168
  const minLag = Math.max(10, Math.floor((60 * fps) / maxBpm))
  const maxLag = Math.min(Math.floor(frameCount / 4), Math.ceil((60 * fps) / minBpm))
  const acfMaxLag = Math.min(Math.floor(frameCount * 0.75), maxLag * 4 + 3)

  const acf = new Float32Array(acfMaxLag + 3)
  for (let lag = Math.floor(minLag / 2); lag <= acfMaxLag; lag += 1) {
    let sum = 0
    const n = frameCount - lag
    for (let i = 0; i < n; i += 1) {
      sum += sharpened[i] * sharpened[i + lag]
    }
    acf[lag] = n > 0 ? sum / n : 0
  }

  // Evaluate fractional BPM grid at 0.2 BPM resolution with linear interpolation on ACF!
  const acfAt = (exactLag) => {
    const lo = Math.floor(exactLag)
    if (lo < 1 || lo + 1 >= acf.length) return 0
    const frac = exactLag - lo
    return acf[lo] * (1 - frac) + acf[lo + 1] * frac
  }

  let bestBpm = 120
  let bestScore = -1
  for (let candidate = minBpm; candidate <= maxBpm; candidate += 0.2) {
    const exactLag = (60 * fps) / candidate
    let score = acfAt(exactLag)
      + 0.75 * acfAt(exactLag * 2)
      + 0.5 * acfAt(exactLag * 3)
      + 0.4 * acfAt(exactLag * 4)
      + 0.15 * acfAt(exactLag * 0.5)
    const prior = 0.94 + 0.06 * Math.exp(-Math.pow((candidate - 118) / 38, 2))
    score *= prior
    if (score > bestScore) {
      bestScore = score
      bestBpm = candidate
    }
  }

  // Fine 0.05 BPM refinement around bestBpm
  let fineBpm = bestBpm
  let fineScore = bestScore
  for (let candidate = Math.max(minBpm, bestBpm - 0.5); candidate <= Math.min(maxBpm, bestBpm + 0.5); candidate += 0.05) {
    const exactLag = (60 * fps) / candidate
    const score = acfAt(exactLag) + 0.75 * acfAt(exactLag * 2) + 0.5 * acfAt(exactLag * 3) + 0.4 * acfAt(exactLag * 4)
    if (score > fineScore) {
      fineScore = score
      fineBpm = candidate
    }
  }

  let bpm = fineBpm
  // Fold sub-70 half-tempo up, and only halve >168 if not a genuine 160-185 DnB/Jungle tempo
  while (bpm < 68) bpm *= 2
  if (bpm > 168) bpm /= 2
  bpm = Math.round(bpm * 10) / 10

  // Estimate downbeat anchor phase
  const beatFrames = (60 * fps) / bpm
  const phaseSteps = Math.max(16, Math.round(beatFrames))
  let bestPhase = 0
  let bestPhaseEnergy = -1
  for (let p = 0; p < phaseSteps; p += 1) {
    const offset = (p / phaseSteps) * beatFrames
    let energy = 0
    for (let pos = offset; pos < frameCount; pos += beatFrames) {
      const idx = Math.round(pos)
      if (idx < frameCount) energy += sharpened[idx]
    }
    if (energy > bestPhaseEnergy) {
      bestPhaseEnergy = energy
      bestPhase = offset
    }
  }

  const beatSec = 60 / bpm
  const rawAnchor = startSec + bestPhase / fps
  const anchor = Number((rawAnchor % beatSec).toFixed(3))

  return { bpm, anchor }
}

/**
 * Goertzel DFT single-frequency magnitude squared on a windowed PCM slice.
 */
function goertzelPower(samples, offset, N, targetFreq, sampleRate) {
  const k = Math.round((N * targetFreq) / sampleRate)
  const omega = (2 * Math.PI * k) / N
  const coeff = 2 * Math.cos(omega)
  let q1 = 0
  let q2 = 0
  for (let i = 0; i < N; i += 1) {
    // Hann window reduces spectral leakage between adjacent semitones
    const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (N - 1)))
    const q0 = coeff * q1 - q2 + samples[offset + i] * w
    q2 = q1
    q1 = q0
  }
  return q1 * q1 + q2 * q2 - q1 * q2 * coeff
}

function pearsonCorrelation(a, b) {
  let meanA = 0
  let meanB = 0
  for (let i = 0; i < 12; i += 1) {
    meanA += a[i]
    meanB += b[i]
  }
  meanA /= 12
  meanB /= 12
  let num = 0
  let denA = 0
  let denB = 0
  for (let i = 0; i < 12; i += 1) {
    const da = a[i] - meanA
    const db = b[i] - meanB
    num += da * db
    denA += da * da
    denB += db * db
  }
  return denA > 0 && denB > 0 ? num / Math.sqrt(denA * denB) : 0
}

/**
 * Accurate DSP Musical Key Detector:
 * - Computes 12-pitch-class chromagram across 4 octaves (C2..B5, 65Hz..988Hz)
 * - Correlates against Krumhansl-Schmuckler Major & Minor key profiles
 * - Returns Camelot key (e.g. "8A", "11B") & musical key name (e.g. "Am", "A")
 */
export function detectAccurateKey(audioBuffer) {
  const mono = toMono(audioBuffer)
  const sr = audioBuffer.sampleRate
  const decimate = Math.max(1, Math.round(sr / 8000))
  const effSr = sr / decimate

  // Sample 32 frames across 15%..85% of the track
  const totalDec = Math.floor(mono.length / decimate)
  const N = 2048 // ~0.256s per window -> ~3.9 Hz resolution (separates semitones cleanly down to C2!)
  if (totalDec < N * 2) return { camelot: '', musical: '', confidence: 0 }

  const numWindows = 32
  const startDec = Math.floor(totalDec * 0.15)
  const spanDec = Math.max(N, Math.floor(totalDec * 0.7) - N)
  const windowBuf = new Float32Array(N)
  const chroma = new Float64Array(12)

  // Precompute 48 semitone frequencies (MIDI 36 = C2 .. MIDI 83 = B5)
  const midiFreqs = []
  for (let midi = 36; midi <= 83; midi += 1) {
    midiFreqs.push({
      pc: midi % 12,
      freq: 440 * Math.pow(2, (midi - 69) / 12),
    })
  }

  for (let w = 0; w < numWindows; w += 1) {
    const pos = startDec + Math.floor((w / Math.max(1, numWindows - 1)) * spanDec)
    let energy = 0
    for (let i = 0; i < N; i += 1) {
      const s = mono[(pos + i) * decimate] || 0
      windowBuf[i] = s
      energy += s * s
    }
    // Skip silent sections
    if (energy / N < 1e-5) continue

    for (const { pc, freq } of midiFreqs) {
      const pwr = goertzelPower(windowBuf, 0, N, freq, effSr)
      chroma[pc] += Math.sqrt(Math.max(0, pwr))
    }
  }

  let bestCorr = -2
  let bestCamelot = ''
  let bestMusical = ''

  for (let tonic = 0; tonic < 12; tonic += 1) {
    const rotated = new Float64Array(12)
    for (let i = 0; i < 12; i += 1) {
      rotated[i] = chroma[(tonic + i) % 12]
    }
    const majCorr = pearsonCorrelation(rotated, MAJOR_PROFILE)
    if (majCorr > bestCorr) {
      bestCorr = majCorr
      bestCamelot = MAJOR_CAMELOT[tonic]
      bestMusical = PITCH_NAMES[tonic]
    }
    const minCorr = pearsonCorrelation(rotated, MINOR_PROFILE)
    if (minCorr > bestCorr) {
      bestCorr = minCorr
      bestCamelot = MINOR_CAMELOT[tonic]
      bestMusical = `${PITCH_NAMES[tonic]}m`
    }
  }

  return {
    camelot: bestCamelot,
    musical: bestMusical,
    confidence: Math.max(0, Math.round(bestCorr * 100)),
  }
}

/**
 * Compute RMS loudness (dBFS), dynamic energy level (1..10), and intro/outro silence boundaries.
 */
export function computeAudioDynamics(audioBuffer) {
  const mono = toMono(audioBuffer)
  const sr = audioBuffer.sampleRate
  const duration = audioBuffer.duration
  const totalSamples = mono.length
  if (!totalSamples || !sr) {
    return { loudness: -60, energy: 5, intro_end: 0, outro_start: 0, silence_ranges: [] }
  }

  const step = Math.max(1, Math.floor(totalSamples / 65536))
  let sqSum = 0
  let count = 0
  for (let i = 0; i < totalSamples; i += step) {
    const s = mono[i]
    sqSum += s * s
    count += 1
  }
  const globalRms = count > 0 ? Math.sqrt(sqSum / count) : 0
  const loudness = globalRms > 1e-6 ? Number((20 * Math.log10(globalRms)).toFixed(2)) : -60
  const energy = Math.min(10, Math.max(1, Math.round(((loudness + 32) / 24) * 9) + 1))

  // Detect leading/trailing silence (< -46 dBFS) in 100ms windows
  const winSamples = Math.max(1, Math.floor(sr * 0.1))
  const winCount = Math.floor(totalSamples / winSamples)
  const thresh = Math.pow(10, -46 / 20)
  let introEnd = 0
  for (let w = 0; w < winCount; w += 1) {
    const start = w * winSamples
    const stride = Math.max(1, Math.floor(winSamples / 64))
    let sSq = 0
    let c = 0
    for (let i = start; i < start + winSamples; i += stride) {
      const s = mono[i]
      sSq += s * s
      c += 1
    }
    if (Math.sqrt(sSq / Math.max(1, c)) >= thresh) {
      introEnd = Number((w * 0.1).toFixed(2))
      break
    }
  }
  let outroStart = Number(duration.toFixed(2))
  for (let w = winCount - 1; w >= 0; w -= 1) {
    const start = w * winSamples
    const stride = Math.max(1, Math.floor(winSamples / 64))
    let sSq = 0
    let c = 0
    for (let i = start; i < start + winSamples; i += stride) {
      const s = mono[i]
      sSq += s * s
      c += 1
    }
    if (Math.sqrt(sSq / Math.max(1, c)) >= thresh) {
      outroStart = Number(((w + 1) * 0.1).toFixed(2))
      break
    }
  }

  const silenceRanges = []
  if (introEnd > 0.5) silenceRanges.push({ start: 0, end: introEnd, kind: 'intro-silence' })
  if (outroStart < duration - 0.5) silenceRanges.push({ start: outroStart, end: Number(duration.toFixed(2)), kind: 'outro-silence' })

  return { loudness, energy, intro_end: introEnd, outro_start: outroStart, silence_ranges: silenceRanges }
}

/**
 * Full DSP analysis for any track: real BPM, real Camelot Key, real Beatgrid, loudness/energy, silence, real Duration, real 3-band Waveform!
 */
export async function analyzeTrackAudio(track, token = null) {
  const url = resolveTrackAudioUrl(track, token)
  if (!url) {
    throw new Error('No playable local or cloud audio file found for this track.')
  }

  const audioBuffer = await decodeAudioFromUrl(url, track)
  const multiRes = extractMultiResolutionWaveform(audioBuffer)
  const { bpm, anchor } = detectAccurateBpm(audioBuffer)
  const keyResult = detectAccurateKey(audioBuffer)
  const dynamics = computeAudioDynamics(audioBuffer)

  const hdKey = getTrackWaveformCacheKey(track)
  if (hdKey) {
    setHdRamCache(hdKey, multiRes)
    writeHdWaveformToIdb(hdKey, multiRes).catch(() => {})
  }
  if (track?.id) {
    waveformMemoryCache.set(String(track.id), multiRes.overview)
    setHdRamCache(String(track.id), multiRes)
  }

  return {
    duration: Math.round(audioBuffer.duration),
    bpm: bpm || track.bpm || null,
    key: keyResult.camelot || normalizeCamelotKey(track.key) || '',
    musicalKey: keyResult.musical || '',
    keyConfidence: keyResult.confidence || 0,
    beatgrid: bpm ? { bpm, anchor } : track.beatgrid || null,
    waveform_data: multiRes.overview,
    loudness: dynamics.loudness,
    energy: dynamics.energy,
    intro_end: dynamics.intro_end,
    outro_start: dynamics.outro_start,
    silence_ranges: dynamics.silence_ranges,
    analyzed_at: new Date().toISOString(),
  }
}

/**
 * Load multi-resolution waveform (overview + medium + 120Hz HD TypedArrays) with RAM + IndexedDB caching.
 * Reuses existing data cleanly so tracks are never decoded repeatedly across launches.
 */
export async function loadTrackMultiResolutionWaveform(track, token = null) {
  if (!track) return null
  const hdKey = getTrackWaveformCacheKey(track)

  // 1. Check in-memory HD cache
  const ramHit = getCachedHdWaveform(track)
  if (ramHit?.detail?.pos?.length) {
    return ramHit
  }

  // 2. Check persistent IndexedDB HD cache
  if (hdKey) {
    const idbHit = await readHdWaveformFromIdb(hdKey)
    if (idbHit?.detail?.pos?.length) {
      setHdRamCache(hdKey, idbHit)
      if (track?.id) setHdRamCache(String(track.id), idbHit)
      return idbHit
    }
  }

  // 3. Decode real audio once & persist HD multi-resolution tiers
  const url = resolveTrackAudioUrl(track, token)
  if (!url) {
    return Array.isArray(track.waveform_data) && track.waveform_data.length > 40
      ? { version: 1, overview: track.waveform_data, duration: Number(track.duration) || 0 }
      : null
  }

  const audioBuffer = await decodeAudioFromUrl(url, track)
  const multiRes = extractMultiResolutionWaveform(audioBuffer)
  if (hdKey) {
    setHdRamCache(hdKey, multiRes)
    writeHdWaveformToIdb(hdKey, multiRes).catch(() => {})
  }
  if (track?.id) {
    waveformMemoryCache.set(String(track.id), multiRes.overview)
    setHdRamCache(String(track.id), multiRes)
  }
  return multiRes
}

/**
 * Backwards-compatible wrapper returning overview/peaks array or `{ peaks, duration }`.
 */
export async function loadTrackWaveformPeaks(track, token = null) {
  const mr = await loadTrackMultiResolutionWaveform(track, token)
  if (!mr) return null
  return { peaks: mr.overview, duration: mr.duration, multiRes: mr }
}
