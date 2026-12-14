import crypto from 'crypto'
import path from 'path'
import fs from 'fs-extra'
import { spawn } from 'child_process'
import musicMetadata from 'music-metadata'
import { XMLParser } from 'fast-xml-parser'
import { v4 as uuidv4 } from 'uuid'
import { parseSeratoDatabase, parseSeratoCrate, listSeratoCrates } from './formats/serato.js'
import { locationToPath } from './formats/rekordboxXml.js'

export const DUPLICATE_CATEGORIES = {
  EXACT: 'exact', // A: Identical SHA-256 content
  QUALITY_VARIANT: 'quality_variant', // B: Same recording, different encoding/quality
  METADATA_DUPLICATE: 'metadata_duplicate', // C: Same audio, differing metadata/artwork
  SIMILAR_VERSION: 'similar_version', // D: Radio edit, remix, live, clean, explicit, etc.
}

const LOSSLESS_EXTS = new Set(['.wav', '.aiff', '.aif', '.flac', '.alac'])
const VERSION_PATTERNS = [
  { key: 'extended', re: /\b(extended(\s+mix|\s+edit)?|club\s+mix|original\s+mix)\b/i },
  { key: 'radio', re: /\b(radio\s+edit|radio\s+mix|short\s+edit)\b/i },
  { key: 'remix', re: /\b(remix|rework|bootleg|flip|refix|edit)\b/i },
  { key: 'live', re: /\b(live|concert|session)\b/i },
  { key: 'clean', re: /\b(clean|censored)\b/i },
  { key: 'explicit', re: /\b(explicit|dirty)\b/i },
  { key: 'instrumental', re: /\b(instrumental|dub(\s+mix)?)\b/i },
  { key: 'acapella', re: /\b(acapella|a\s*cappella)\b/i },
  { key: 'vip', re: /\b(vip(\s+mix)?)\b/i },
  { key: 'acoustic', re: /\b(acoustic|unplugged)\b/i },
]

function resolveFfmpegPath() {
  if (process.env.FFMPEG_PATH) return process.env.FFMPEG_PATH
  if (fs.existsSync('/opt/homebrew/bin/ffmpeg')) return '/opt/homebrew/bin/ffmpeg'
  return 'ffmpeg'
}

export function normalizeText(value = '') {
  return String(value || '')
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

export function stripVersionTags(title = '') {
  return String(title || '')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\([^)]*\b(extended|radio|remix|rework|bootleg|flip|refix|edit|live|clean|explicit|dirty|instrumental|dub|acapella|vip|acoustic|original\s+mix|club\s+mix)\b[^)]*\)/gi, ' ')
    .replace(/\s+-\s*(extended|radio\s+edit|live|clean|explicit|instrumental|acapella|vip).*$/i, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function extractVersionTags(title = '', filename = '') {
  const combined = `${title || ''} ${filename || ''}`
  const found = []
  for (const { key, re } of VERSION_PATTERNS) {
    if (re.test(combined)) found.push(key)
  }
  return found.sort()
}

export function detectDeviceInfo(filePath = '') {
  const p = String(filePath || '')
  if (!p) return { deviceName: 'Unknown', isExternal: false, volumeRoot: null }
  if (p.startsWith('/Volumes/')) {
    const parts = p.split('/').filter(Boolean)
    const vol = parts[1] || 'External Drive'
    return {
      deviceName: vol,
      isExternal: true,
      volumeRoot: `/Volumes/${vol}`,
    }
  }
  if (/^[A-Za-z]:[\\/]/.test(p)) {
    const drive = p.slice(0, 2).toUpperCase()
    const isSystem = drive === 'C:'
    return {
      deviceName: isSystem ? 'Internal (C:)' : `Drive (${drive})`,
      isExternal: !isSystem,
      volumeRoot: `${drive}\\`,
    }
  }
  if (p.startsWith('/media/') || p.startsWith('/mnt/')) {
    const parts = p.split('/').filter(Boolean)
    return {
      deviceName: parts[2] || parts[1] || 'External Drive',
      isExternal: true,
      volumeRoot: `/${parts.slice(0, 3).join('/')}`,
    }
  }
  return {
    deviceName: 'Internal Storage',
    isExternal: false,
    volumeRoot: '/',
  }
}

export async function computeFileSha256(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256')
    const stream = fs.createReadStream(filePath)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('end', () => resolve(hash.digest('hex')))
    stream.on('error', reject)
  })
}

/**
 * Pure-JS WAV PCM reader fallback (used when FFmpeg isn't installed or for instant WAV checks).
 */
async function readWavPcmSamples(filePath, maxSeconds = 60) {
  const buf = await fs.readFile(filePath)
  if (buf.length < 44) return null
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    return null
  }
  let offset = 12
  let audioFormat = 1
  let channels = 1
  let sampleRate = 44100
  let bitsPerSample = 16
  let dataStart = -1
  let dataSize = 0

  while (offset + 8 <= buf.length) {
    const chunkId = buf.toString('ascii', offset, offset + 4)
    const chunkSize = buf.readUInt32LE(offset + 4)
    const bodyStart = offset + 8
    if (chunkId === 'fmt ' && bodyStart + 16 <= buf.length) {
      audioFormat = buf.readUInt16LE(bodyStart)
      channels = buf.readUInt16LE(bodyStart + 2)
      sampleRate = buf.readUInt32LE(bodyStart + 4)
      bitsPerSample = buf.readUInt16LE(bodyStart + 14)
    } else if (chunkId === 'data') {
      dataStart = bodyStart
      dataSize = Math.min(chunkSize, buf.length - bodyStart)
      break
    }
    offset = bodyStart + chunkSize + (chunkSize % 2)
  }

  if (dataStart < 0 || dataSize < 4 || audioFormat !== 1 || bitsPerSample !== 16) return null
  const frameBytes = channels * 2
  const maxFrames = Math.min(Math.floor(dataSize / frameBytes), Math.floor(sampleRate * maxSeconds))
  const step = Math.max(1, Math.round(sampleRate / 8000))
  const out = new Float32Array(Math.floor(maxFrames / step))
  for (let i = 0; i < out.length; i += 1) {
    const frameOffset = dataStart + i * step * frameBytes
    let sum = 0
    for (let c = 0; c < channels; c += 1) {
      sum += buf.readInt16LE(frameOffset + c * 2) / 32768
    }
    out[i] = sum / channels
  }
  return { samples: out, sampleRate: sampleRate / step }
}

async function decodeMonoPcmForFingerprint(filePath) {
  const ffmpegPath = resolveFfmpegPath()
  const pcmFromFfmpeg = await new Promise((resolve) => {
    const chunks = []
    const proc = spawn(ffmpegPath, [
      '-v', 'error',
      '-t', '60',
      '-i', filePath,
      '-ac', '1',
      '-ar', '8000',
      '-f', 's16le',
      'pipe:1',
    ])
    proc.stdout.on('data', (c) => chunks.push(c))
    proc.on('error', () => resolve(null))
    proc.on('close', (code) => {
      if (code !== 0 || chunks.length === 0) {
        resolve(null)
        return
      }
      const raw = Buffer.concat(chunks)
      const count = Math.floor(raw.length / 2)
      if (count < 100) {
        resolve(null)
        return
      }
      const samples = new Float32Array(count)
      for (let i = 0; i < count; i += 1) {
        samples[i] = raw.readInt16LE(i * 2) / 32768
      }
      resolve({ samples, sampleRate: 8000 })
    })
  })

  if (pcmFromFfmpeg) return pcmFromFfmpeg
  return readWavPcmSamples(filePath, 60)
}

/**
 * Compute normalized audio content fingerprint combining:
 * - 32 temporal RMS envelope bins (dynamic rhythm/arrangement shape)
 * - 16 spectral energy bins (80Hz..3200Hz via Goertzel DFT, pitch/timbre invariant across sample rates & codecs)
 * - Clipping ratio check
 */
export async function computeAudioFingerprint(filePath) {
  try {
    const decoded = await decodeMonoPcmForFingerprint(filePath)
    if (!decoded || !decoded.samples || decoded.samples.length < 256) {
      return { vector: null, hash: null, clippingRatio: 0 }
    }
    const { samples, sampleRate } = decoded
    const envBins = 32
    const binLen = Math.max(1, Math.floor(samples.length / envBins))
    const rawRms = new Array(envBins).fill(0)
    let maxRms = 1e-6
    let clipped = 0

    for (let b = 0; b < envBins; b += 1) {
      const start = b * binLen
      const end = Math.min(samples.length, start + binLen)
      let sq = 0
      let count = 0
      for (let i = start; i < end; i += 1) {
        const s = samples[i]
        if (Math.abs(s) >= 0.995) clipped += 1
        sq += s * s
        count += 1
      }
      const rms = count > 0 ? Math.sqrt(sq / count) : 0
      rawRms[b] = rms
      if (rms > maxRms) maxRms = rms
    }

    // 16 log-spaced spectral probe frequencies (80 Hz .. 3200 Hz)
    const freqs = [80, 110, 150, 200, 260, 330, 440, 523, 660, 880, 1100, 1400, 1800, 2200, 2700, 3200]
    const specN = Math.min(samples.length, 4096)
    const specStart = Math.max(0, Math.floor((samples.length - specN) / 2))
    const rawSpec = new Array(freqs.length).fill(0)
    let maxSpec = 1e-6

    for (let f = 0; f < freqs.length; f += 1) {
      const targetFreq = freqs[f]
      if (targetFreq >= sampleRate * 0.45) continue
      const k = (specN * targetFreq) / sampleRate
      const omega = (2 * Math.PI * k) / specN
      const coeff = 2 * Math.cos(omega)
      let q1 = 0
      let q2 = 0
      for (let i = 0; i < specN; i += 1) {
        const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (specN - 1)))
        const q0 = coeff * q1 - q2 + samples[specStart + i] * w
        q2 = q1
        q1 = q0
      }
      const mag = Math.sqrt(Math.max(0, q1 * q1 + q2 * q2 - q1 * q2 * coeff))
      rawSpec[f] = mag
      if (mag > maxSpec) maxSpec = mag
    }

    const envVec = rawRms.map((v) => Math.round((v / maxRms) * 100))
    const specVec = rawSpec.map((v) => Math.round((v / maxSpec) * 100))
    const vector = [...envVec, ...specVec]
    const clippingRatio = Number((clipped / samples.length).toFixed(4))
    const bucket = vector.map((v) => Math.min(9, Math.floor(v / 10))).join('')
    const hash = crypto.createHash('sha1').update(bucket).digest('hex').slice(0, 16)
    return { vector, hash, clippingRatio }
  } catch {
    return { vector: null, hash: null, clippingRatio: 0 }
  }
}

export function fingerprintSimilarity(vecA, vecB) {
  if (!Array.isArray(vecA) || !Array.isArray(vecB) || vecA.length !== vecB.length || vecA.length === 0) {
    return 0
  }
  const envLen = 32
  const cosineSlice = (start, end) => {
    let dot = 0
    let normA = 0
    let normB = 0
    for (let i = start; i < end; i += 1) {
      dot += vecA[i] * vecB[i]
      normA += vecA[i] * vecA[i]
      normB += vecB[i] * vecB[i]
    }
    const denom = Math.sqrt(normA) * Math.sqrt(normB)
    return denom > 0 ? dot / denom : 0
  }
  const envSim = cosineSlice(0, Math.min(envLen, vecA.length))
  const specSim = vecA.length > envLen ? cosineSlice(envLen, vecA.length) : envSim
  return 0.4 * envSim + 0.6 * specSim
}

/**
 * Assess audio file quality, integrity, lossless status, metadata completeness, and artwork quality.
 */
export async function assessTrackQuality(track, options = {}) {
  const filePath = track.path || ''
  const ext = path.extname(filePath || track.filename || '').toLowerCase()
  const reasons = []

  let exists = false
  let fileSize = Number(track.file_size || track.fileSize || 0)
  let bitrate = Number(track.bitrate || 0)
  let sampleRate = Number(track.sample_rate || track.sampleRate || 0)
  let bitDepth = Number(track.bit_depth || track.bitDepth || 0)
  let duration = Number(track.duration || 0)
  let isLossless = LOSSLESS_EXTS.has(ext)
  let isValid = false
  let hasArtwork = Boolean(track.artwork)
  let artworkBytes = 0
  let fileHash = track.file_hash || null
  let fingerprint = null
  let clippingRatio = 0

  if (filePath && !filePath.startsWith('streaming://') && !filePath.startsWith('imported://')) {
    exists = await fs.pathExists(filePath)
    if (exists) {
      const stat = await fs.stat(filePath)
      fileSize = stat.size
      if (fileSize > 128) {
        try {
          if (options.computeHashes !== false && !fileHash) {
            fileHash = await computeFileSha256(filePath)
          }
        } catch {
          // ignore hash read errors
        }

        try {
          const parsed = await musicMetadata.parseFile(filePath, { duration: true })
          isValid = true
          if (parsed.format?.bitrate) bitrate = Math.round(parsed.format.bitrate / 1000)
          if (parsed.format?.sampleRate) sampleRate = parsed.format.sampleRate
          if (parsed.format?.bitsPerSample) bitDepth = parsed.format.bitsPerSample
          if (parsed.format?.duration) duration = parsed.format.duration
          if (typeof parsed.format?.lossless === 'boolean') isLossless = parsed.format.lossless
          if (parsed.common?.picture?.length > 0) {
            hasArtwork = true
            artworkBytes = parsed.common.picture[0].data?.length || 0
          }
        } catch {
          // Fallback integrity check for raw minimal WAV buffers
          if (ext === '.wav') {
            const wav = await readWavPcmSamples(filePath, 10)
            if (wav) {
              isValid = true
              sampleRate = sampleRate || Math.round(wav.sampleRate)
              bitDepth = bitDepth || 16
            }
          }
        }

        if (options.computeFingerprints !== false && isValid) {
          fingerprint = await computeAudioFingerprint(filePath)
          clippingRatio = fingerprint.clippingRatio || 0
        }
      }
    }
  }

  let score = 0
  if (!exists) {
    score -= 1000
    reasons.push('File missing or drive disconnected')
  } else if (!isValid) {
    score -= 500
    reasons.push('Unreadable or corrupted audio header')
  } else {
    if (isLossless) {
      score += 400
      reasons.push(`Lossless ${ext.replace('.', '').toUpperCase() || 'audio'}`)
    } else if (bitrate >= 300) {
      score += 240
      reasons.push(`High bitrate (${bitrate} kbps)`)
    } else if (bitrate >= 192) {
      score += 170
      reasons.push(`Standard bitrate (${bitrate} kbps)`)
    } else if (bitrate > 0) {
      score += 90
      reasons.push(`Low bitrate (${bitrate} kbps)`)
    } else {
      score += 140
    }

    if (sampleRate >= 96000) score += 60
    else if (sampleRate >= 48000) score += 45
    else if (sampleRate >= 44100) score += 30

    if (bitDepth >= 24) {
      score += 40
      reasons.push(`${bitDepth}-bit depth`)
    } else if (bitDepth >= 16) {
      score += 20
    }

    if (clippingRatio > 0.02) {
      score -= 80
      reasons.push(`Clipping detected (${(clippingRatio * 100).toFixed(1)}%)`)
    }
  }

  // Metadata completeness (0..45)
  let metadataScore = 0
  if (track.title) metadataScore += 10
  if (track.artist) metadataScore += 10
  if (track.album) metadataScore += 5
  if (track.bpm) metadataScore += 8
  if (track.key) metadataScore += 7
  if (track.genre) metadataScore += 5
  score += metadataScore
  if (metadataScore >= 35) reasons.push('Complete DJ metadata')

  // Artwork quality (0..25)
  if (hasArtwork) {
    score += artworkBytes > 50000 ? 25 : 15
    reasons.push('Artwork present')
  }

  // Cue / loop / analysis bonus (preserve prepared track work)
  const cuesCount = Array.isArray(track.cues) ? track.cues.length : 0
  if (cuesCount > 0) {
    score += Math.min(20, cuesCount * 4)
    reasons.push(`${cuesCount} cue(s)`)
  }

  const tier = !exists
    ? 'Offline'
    : !isValid
    ? 'Corrupted'
    : isLossless
    ? 'Master Lossless'
    : bitrate >= 300
    ? 'High Quality'
    : bitrate >= 192
    ? 'Standard'
    : 'Low Bitrate'

  return {
    exists,
    isValid,
    isLossless,
    format: ext.replace('.', '').toUpperCase() || 'AUDIO',
    bitrate: bitrate || null,
    sampleRate: sampleRate || null,
    bitDepth: bitDepth || null,
    duration: duration || track.duration || 0,
    fileSize,
    fileHash,
    fingerprint: fingerprint?.vector || null,
    fingerprintHash: fingerprint?.hash || null,
    clippingRatio,
    hasArtwork,
    artworkBytes,
    metadataScore,
    score,
    tier,
    reasons,
  }
}

/**
 * Scan external DJ software databases/XMLs for references to track file paths.
 */
export async function discoverExternalReferences(pathsToCheck = [], externalSources = {}) {
  const normalizedTargetSet = new Set(
    pathsToCheck.filter(Boolean).map((p) => path.resolve(String(p)).toLowerCase())
  )
  const refsByPath = new Map()
  for (const p of pathsToCheck) {
    if (p) refsByPath.set(path.resolve(String(p)).toLowerCase(), [])
  }

  const recordRef = (filePath, ref) => {
    if (!filePath) return
    const key = path.resolve(String(filePath)).toLowerCase()
    if (!normalizedTargetSet.has(key)) return
    const list = refsByPath.get(key) || []
    list.push(ref)
    refsByPath.set(key, list)
  }

  // 1. Rekordbox XML
  for (const xmlPath of externalSources.rekordboxXmlPaths || []) {
    if (!xmlPath || !(await fs.pathExists(xmlPath))) continue
    try {
      const xmlText = await fs.readFile(xmlPath, 'utf8')
      const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_' })
      const parsed = parser.parse(xmlText)
      const col = parsed?.DJ_PLAYLISTS?.COLLECTION?.TRACK
      const items = Array.isArray(col) ? col : col ? [col] : []
      for (const item of items) {
        const loc = item['@_Location']
        if (!loc) continue
        const resolved = locationToPath(loc)
        recordRef(resolved, {
          software: 'rekordbox-xml',
          label: 'Rekordbox XML',
          dbPath: xmlPath,
          trackId: item['@_TrackID'] || null,
          repairable: true,
        })
      }
    } catch {
      // ignore unreadable xml
    }
  }

  // 2. Rekordbox proprietary master.db detection (cannot safely mutate SQLCipher directly)
  for (const dbPath of externalSources.rekordboxDbPaths || []) {
    if (dbPath && (await fs.pathExists(dbPath))) {
      for (const key of refsByPath.keys()) {
        // Flag presence of active Rekordbox desktop DB requiring XML re-import
        refsByPath.get(key).push({
          software: 'rekordbox-db',
          label: 'Rekordbox master.db (XML Sync)',
          dbPath,
          repairable: false,
          note: 'Rekordbox encrypted database requires XML import/relink',
        })
      }
    }
  }

  // 3. Serato DJ (_Serato_/database V2 and crates)
  for (const seratoDir of externalSources.seratoDirs || []) {
    if (!seratoDir || !(await fs.pathExists(seratoDir))) continue
    const dbV2 = path.join(seratoDir, 'database V2')
    if (await fs.pathExists(dbV2)) {
      try {
        const lib = parseSeratoDatabase(await fs.readFile(dbV2))
        for (const t of lib.tracks) {
          recordRef(t.path, {
            software: 'serato',
            label: 'Serato database V2',
            dbPath: dbV2,
            seratoDir,
            repairable: true,
          })
        }
      } catch {
        // ignore parse errors
      }
    }
    const crateFiles = await listSeratoCrates(seratoDir)
    for (const crateFile of crateFiles) {
      try {
        const crate = parseSeratoCrate(await fs.readFile(crateFile))
        const cratePaths = Array.isArray(crate) ? crate : (crate?.trackPaths || [])
        for (const p of cratePaths) {
          recordRef(p, {
            software: 'serato-crate',
            label: `Serato Crate: ${path.basename(crateFile, '.crate')}`,
            dbPath: crateFile,
            seratoDir,
            repairable: true,
          })
        }
      } catch {
        // ignore unreadable crate
      }
    }
  }

  // 4. VirtualDJ XML
  for (const vdjXmlPath of externalSources.virtualDjXmlPaths || []) {
    if (!vdjXmlPath || !(await fs.pathExists(vdjXmlPath))) continue
    try {
      const xmlText = await fs.readFile(vdjXmlPath, 'utf8')
      const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_' })
      const parsed = parser.parse(xmlText)
      const songs = parsed?.VirtualDJ_Database?.Song
      const list = Array.isArray(songs) ? songs : songs ? [songs] : []
      for (const song of list) {
        if (!song['@_FilePath']) continue
        recordRef(song['@_FilePath'], {
          software: 'virtualdj',
          label: 'VirtualDJ Database',
          dbPath: vdjXmlPath,
          repairable: true,
        })
      }
    } catch {
      // ignore
    }
  }

  // 5. Engine DJ (Database2/m.db)
  for (const engineDbPath of externalSources.engineDbPaths || []) {
    if (!engineDbPath || !(await fs.pathExists(engineDbPath))) continue
    try {
      const { DatabaseSync } = await import('node:sqlite')
      const edb = new DatabaseSync(engineDbPath, { open: true })
      const rows = edb.prepare('SELECT id, path, filename FROM Track').all()
      const engineRoot = path.dirname(path.dirname(engineDbPath))
      for (const row of rows) {
        if (!row.path) continue
        const full = path.isAbsolute(row.path) ? row.path : path.resolve(engineRoot, row.path)
        recordRef(full, {
          software: 'engine-dj',
          label: 'Engine DJ m.db',
          dbPath: engineDbPath,
          engineTrackId: row.id,
          repairable: true,
        })
      }
      edb.close()
    } catch {
      // ignore if node:sqlite unavailable or non-standard m.db
    }
  }

  return refsByPath
}

function areVersionsCompatibleForAutoMerge(a, b) {
  const tagsA = extractVersionTags(a.title, a.filename)
  const tagsB = extractVersionTags(b.title, b.filename)
  if (tagsA.join('|') !== tagsB.join('|')) return false
  const durA = Number(a.duration || 0)
  const durB = Number(b.duration || 0)
  if (durA > 0 && durB > 0 && Math.abs(durA - durB) > 3.5) return false
  return true
}

/**
 * Full Duplicate Detection Engine:
 * - Detects Exact (A), Different-Quality (B), Metadata Duplicates (C), and Similar Versions (D)
 * - Assesses quality, maps original locations, playlists, cues, devices & DJ software references
 */
export async function detectDuplicateGroups({
  tracks = [],
  playlists = [],
  cuesByTrackId = new Map(),
  externalSources = {},
  computeHashes = true,
  computeFingerprints = true,
} = {}) {
  const assessed = []
  for (const track of tracks) {
    const quality = await assessTrackQuality(track, { computeHashes, computeFingerprints })
    const device = detectDeviceInfo(track.path)
    const trackPlaylists = playlists
      .filter((pl) => Array.isArray(pl.trackIds) && pl.trackIds.some((id) => String(id) === String(track.id)))
      .map((pl) => ({ id: pl.id, name: pl.name }))
    const trackCues = cuesByTrackId.get(String(track.id)) || track.cues || []
    assessed.push({
      track,
      quality,
      device,
      playlists: trackPlaylists,
      cues: trackCues,
    })
  }

  const refsByPath = await discoverExternalReferences(
    assessed.map((item) => item.track.path).filter(Boolean),
    externalSources
  )

  // Union-Find grouping with explicit separation of Similar Versions (Category D)
  const n = assessed.length
  const parent = Array.from({ length: n }, (_, i) => i)
  const find = (x) => (parent[x] === x ? x : (parent[x] = find(parent[x])))
  const union = (a, b) => {
    const ra = find(a)
    const rb = find(b)
    if (ra !== rb) parent[rb] = ra
  }

  const pairReason = new Map()
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      const A = assessed[i]
      const B = assessed[j]

      // 1. Exact file hash match
      if (A.quality.fileHash && B.quality.fileHash && A.quality.fileHash === B.quality.fileHash) {
        union(i, j)
        const metaDiffer =
          normalizeText(A.track.title) !== normalizeText(B.track.title) ||
          normalizeText(A.track.artist) !== normalizeText(B.track.artist)
        pairReason.set(`${i}:${j}`, metaDiffer ? DUPLICATE_CATEGORIES.METADATA_DUPLICATE : DUPLICATE_CATEGORIES.EXACT)
        continue
      }

      // 2. Audio fingerprint similarity (>= 0.94 cosine similarity & duration within 3.5s)
      const sim = fingerprintSimilarity(A.quality.fingerprint, B.quality.fingerprint)
      const durDiff = Math.abs((A.quality.duration || 0) - (B.quality.duration || 0))
      if (sim >= 0.94 && (A.quality.duration === 0 || B.quality.duration === 0 || durDiff <= 3.5)) {
        union(i, j)
        const tagsA = extractVersionTags(A.track.title, A.track.filename)
        const tagsB = extractVersionTags(B.track.title, B.track.filename)
        if (tagsA.join('|') !== tagsB.join('|')) {
          pairReason.set(`${i}:${j}`, DUPLICATE_CATEGORIES.SIMILAR_VERSION)
        } else {
          const extSame =
            A.quality.format === B.quality.format &&
            A.quality.bitrate === B.quality.bitrate &&
            A.quality.sampleRate === B.quality.sampleRate
          pairReason.set(
            `${i}:${j}`,
            extSame ? DUPLICATE_CATEGORIES.METADATA_DUPLICATE : DUPLICATE_CATEGORIES.QUALITY_VARIANT
          )
        }
        continue
      }

      // 3. Metadata / Title + Artist + Duration matching
      const titleA = normalizeText(stripVersionTags(A.track.title || A.track.filename))
      const titleB = normalizeText(stripVersionTags(B.track.title || B.track.filename))
      const artistA = normalizeText(A.track.artist)
      const artistB = normalizeText(B.track.artist)

      if (!titleA || titleA !== titleB) continue
      if (artistA && artistB && artistA !== artistB) continue

      const sameVersion = areVersionsCompatibleForAutoMerge(A.track, B.track)
      if (sameVersion) {
        union(i, j)
        pairReason.set(`${i}:${j}`, DUPLICATE_CATEGORIES.QUALITY_VARIANT)
      } else {
        // Similar title/artist, but different version (e.g. Radio Edit vs Extended Mix, Clean vs Explicit)
        union(i, j)
        pairReason.set(`${i}:${j}`, DUPLICATE_CATEGORIES.SIMILAR_VERSION)
      }
    }
  }

  const clusters = new Map()
  for (let i = 0; i < n; i += 1) {
    const r = find(i)
    if (!clusters.has(r)) clusters.set(r, [])
    clusters.get(r).push(i)
  }

  const groups = []
  for (const indices of clusters.values()) {
    if (indices.length < 2) continue

    // Determine group category conservatively: if any pair is SIMILAR_VERSION, classify group as SIMILAR_VERSION (do not auto-merge)
    let hasSimilar = false
    let hasVariant = false
    let hasMetadata = false
    let hasExact = false

    for (let x = 0; x < indices.length; x += 1) {
      for (let y = x + 1; y < indices.length; y += 1) {
        const a = Math.min(indices[x], indices[y])
        const b = Math.max(indices[x], indices[y])
        const reason = pairReason.get(`${a}:${b}`)
        if (reason === DUPLICATE_CATEGORIES.SIMILAR_VERSION) hasSimilar = true
        else if (reason === DUPLICATE_CATEGORIES.QUALITY_VARIANT) hasVariant = true
        else if (reason === DUPLICATE_CATEGORIES.METADATA_DUPLICATE) hasMetadata = true
        else if (reason === DUPLICATE_CATEGORIES.EXACT) hasExact = true
      }
    }

    const onlineHashes = new Set(
      indices.map((idx) => assessed[idx].quality.fileHash).filter(Boolean)
    )
    const allOnlineShareHash = onlineHashes.size === 1 && hasExact

    const category = hasSimilar
      ? DUPLICATE_CATEGORIES.SIMILAR_VERSION
      : allOnlineShareHash && !hasMetadata
      ? DUPLICATE_CATEGORIES.EXACT
      : hasMetadata && allOnlineShareHash
      ? DUPLICATE_CATEGORIES.METADATA_DUPLICATE
      : hasVariant
      ? DUPLICATE_CATEGORIES.QUALITY_VARIANT
      : hasMetadata
      ? DUPLICATE_CATEGORIES.METADATA_DUPLICATE
      : hasExact
      ? DUPLICATE_CATEGORIES.EXACT
      : DUPLICATE_CATEGORIES.QUALITY_VARIANT

    const autoMergeAllowed = category !== DUPLICATE_CATEGORIES.SIMILAR_VERSION

    const copies = indices
      .map((idx) => {
        const item = assessed[idx]
        const resolvedPath = item.track.path ? path.resolve(String(item.track.path)).toLowerCase() : ''
        const djRefs = refsByPath.get(resolvedPath) || []
        return {
          locationId: uuidv4(),
          trackId: item.track.id,
          track: item.track,
          originalPath: item.track.path || '',
          originalFilename: item.track.filename || path.basename(item.track.path || ''),
          originalFolder: item.track.path ? path.dirname(item.track.path) : '',
          fileHash: item.quality.fileHash,
          audioFingerprint: item.quality.fingerprintHash,
          fileSize: item.quality.fileSize,
          format: item.quality.format,
          bitrate: item.quality.bitrate,
          sampleRate: item.quality.sampleRate,
          bitDepth: item.quality.bitDepth,
          duration: item.quality.duration,
          qualityScore: item.quality.score,
          qualityTier: item.quality.tier,
          qualityReasons: item.quality.reasons,
          isValid: item.quality.isValid,
          isLossless: item.quality.isLossless,
          hasArtwork: item.quality.hasArtwork,
          deviceName: item.device.deviceName,
          isExternal: item.device.isExternal,
          isOnline: item.quality.exists,
          djReferences: djRefs,
          playlists: item.playlists,
          cues: item.cues,
        }
      })
      .sort((a, b) => b.qualityScore - a.qualityScore)

    const recommendedMaster = copies.find((c) => c.isOnline && c.isValid) || copies[0]
    const totalBytes = copies.reduce((sum, c) => sum + (c.fileSize || 0), 0)
    const reclaimableBytes = autoMergeAllowed
      ? Math.max(0, totalBytes - (recommendedMaster?.fileSize || 0))
      : 0

    groups.push({
      id: uuidv4(),
      category,
      autoMergeAllowed,
      title: recommendedMaster?.track?.title || recommendedMaster?.originalFilename || 'Unknown Title',
      artist: recommendedMaster?.track?.artist || 'Unknown Artist',
      artwork: recommendedMaster?.track?.artwork || copies.find((c) => c.track?.artwork)?.track?.artwork || null,
      recommendedMasterId: recommendedMaster?.trackId || null,
      masterTrackId: recommendedMaster?.trackId || null,
      copyCount: copies.length,
      reclaimableBytes,
      copies,
    })
  }

  return {
    groups: groups.sort((a, b) => b.reclaimableBytes - a.reclaimableBytes),
    summary: {
      totalGroups: groups.length,
      exactCount: groups.filter((g) => g.category === DUPLICATE_CATEGORIES.EXACT).length,
      qualityVariantCount: groups.filter((g) => g.category === DUPLICATE_CATEGORIES.QUALITY_VARIANT).length,
      metadataDuplicateCount: groups.filter((g) => g.category === DUPLICATE_CATEGORIES.METADATA_DUPLICATE).length,
      similarVersionCount: groups.filter((g) => g.category === DUPLICATE_CATEGORIES.SIMILAR_VERSION).length,
      totalReclaimableBytes: groups.reduce((s, g) => s + g.reclaimableBytes, 0),
    },
  }
}
