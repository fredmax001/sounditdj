import express from 'express'
import multer from 'multer'
import { v4 as uuidv4 } from 'uuid'
import path from 'path'
import fs from 'fs-extra'
import { fileURLToPath } from 'url'
import musicMetadata from 'music-metadata'
import { spawn } from 'child_process'
import axios from 'axios'

import { createFileFilter, createUploadScanner } from '../security/uploadSecurity.js'
import { ValidationError, assertArray, assertUUID, assertUrl, sendValidationError } from '../security/validation.js'
import { fetchShazamRecognition, fetchYouTubeSearch, fetchShazamRawRecognition } from './integration.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

const router = express.Router()

const activeJobs = new Map()
const JOB_TTL_MS = 60 * 60 * 1000

function pruneExpiredJobs() {
  const cutoff = Date.now() - JOB_TTL_MS
  for (const [id, job] of activeJobs.entries()) {
    if (new Date(job.createdAt).getTime() < cutoff) {
      activeJobs.delete(id)
    }
  }
}

function resolveFfmpegPath() {
  if (process.env.FFMPEG_PATH) return process.env.FFMPEG_PATH
  if (fs.existsSync('/opt/homebrew/bin/ffmpeg')) return '/opt/homebrew/bin/ffmpeg'
  return 'ffmpeg'
}

const AUDIO_MIME_TYPES = ['audio/mpeg', 'audio/wav', 'audio/flac', 'audio/aac', 'audio/ogg', 'audio/x-m4a', 'audio/mp4']
const AUDIO_EXTENSIONS = ['.mp3', '.wav', '.flac', '.aac', '.ogg', '.m4a']

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const uploadsDir = path.join(__dirname, '../../uploads/mixes')
    fs.ensureDirSync(uploadsDir)
    cb(null, uploadsDir)
  },
  filename: (req, file, cb) => {
    const uniqueName = `${uuidv4()}${path.extname(file.originalname).toLowerCase()}`
    cb(null, uniqueName)
  },
})

const upload = multer({
  storage,
  limits: { fileSize: 500 * 1024 * 1024 },
  fileFilter: createFileFilter({
    allowedMimeTypes: AUDIO_MIME_TYPES,
    allowedExtensions: AUDIO_EXTENSIONS,
  }),
})

const scanMixUpload = createUploadScanner({
  fieldName: 'mix',
  allowedMagicMime: AUDIO_MIME_TYPES,
})

async function detectTracks(filePath, key, onProgress) {
  try {
    let duration = 3600 // fallback 1 hour
    try {
      const metadata = await musicMetadata.parseFile(filePath)
      if (metadata.format.duration) {
        duration = metadata.format.duration
      }
    } catch (err) {
      console.error('Failed to parse metadata duration:', err)
    }

    const interval = 180 // 3 minutes
    const offsets = []
    for (let t = 0; t < duration - 6; t += interval) {
      offsets.push(t)
    }
    if (offsets.length === 0) {
      offsets.push(0)
    }

    const tracklist = []
    const ffmpegPath = resolveFfmpegPath()

    const tempDir = path.join(__dirname, '../../temp')
    fs.ensureDirSync(tempDir)

    for (let i = 0; i < offsets.length; i += 1) {
      const offset = offsets[i]
      const minutes = Math.floor(offset / 60)
      const seconds = offset % 60
      const timestampStr = `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`

      if (onProgress) {
        const pct = 25 + Math.round((i / offsets.length) * 50)
        onProgress(pct)
      }

      const pcmFilePath = path.join(tempDir, `${uuidv4()}.wav`)

      try {
        await new Promise((resolve, reject) => {
          const proc = spawn(ffmpegPath, [
            '-y',
            '-ss', String(offset),
            '-t', '6',
            '-i', filePath,
            '-ar', '44100',
            '-ac', '1',
            '-f', 'wav',
            '-acodec', 'pcm_s16le',
            pcmFilePath,
          ])

          proc.on('close', (code) => {
            if (code === 0) resolve()
            else reject(new Error(`FFmpeg slice exited with code ${code}`))
          })
          proc.on('error', reject)
        })

        if (!fs.existsSync(pcmFilePath)) {
          throw new Error(`WAV file not generated at ${pcmFilePath}`)
        }

        const rawBuffer = await fs.readFile(pcmFilePath)
        await fs.remove(pcmFilePath)

        let title = null
        let artist = null
        let confidence = 0
        let bpm = null
        let identified = false
        let artworkUrl = null
        let shazamUrl = null
        let reason = key ? 'No fingerprint match returned for slice' : 'Track recognition service is not configured'

        if (key) {
          try {
            const shazamResponse = await fetchShazamRawRecognition(key, rawBuffer)
            const result = shazamResponse?.result
            if (result && result.title && result.artist) {
              title = result.title
              artist = result.artist
              confidence = 100
              identified = true
              reason = null
              artworkUrl = result.artworkUrl || null
              shazamUrl = result.shazamUrl || null

              const trackData = result.payload?.track || result.payload?.result || result.payload
              if (trackData?.bpm) {
                bpm = trackData.bpm
              }
            }
          } catch (shazamError) {
            reason = shazamError.message
            console.error(`Shazam slice recognition failed at t=${offset}:`, shazamError.message)
          }
        }

        tracklist.push({
          timestamp: timestampStr,
          timestampSeconds: offset,
          title: title || 'Unidentified Track',
          artist: artist || 'Unknown Artist',
          bpm,
          confidence,
          identified,
          reason,
          artworkUrl,
          shazamUrl,
        })
      } catch (err) {
        console.error(`Error processing slice at t=${offset}:`, err.message)
        try {
          if (fs.existsSync(pcmFilePath)) {
            await fs.remove(pcmFilePath)
          }
        } catch {
          // ignore
        }

        tracklist.push({
          timestamp: timestampStr,
          timestampSeconds: offset,
          title: 'Unidentified Track',
          artist: 'Unknown Artist',
          bpm: null,
          confidence: 0,
          identified: false,
          reason: err.message,
        })
      }
    }

    return {
      bpm: tracklist.find((t) => t.identified && t.bpm)?.bpm || null,
      key: null,
      duration,
      tracklist,
      segments: [],
    }
  } catch (error) {
    console.error('Detection error:', error)
    throw error
  }
}

router.post('/', upload.single('mix'), scanMixUpload, async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No file uploaded' })
    }

    const jobId = uuidv4()
    const filePath = req.file.path
    const userId = req.user.id
    const db = req.app.locals.db

    pruneExpiredJobs()
    activeJobs.set(jobId, {
      id: jobId,
      userId,
      status: 'processing',
      progress: 0,
      stage: 'uploading',
      filePath,
      fileName: req.file.originalname,
      results: null,
      createdAt: new Date().toISOString(),
    })

    analyzeMix({ jobId, filePath, userId, db })

    res.json({ jobId })
  } catch (error) {
    console.error('Analysis start error:', error)
    res.status(500).json({ error: 'Failed to start analysis' })
  }
})

router.post('/url', async (req, res) => {
  try {
    const audioUrl = req.body.audioUrl
    if (!audioUrl) return res.status(400).json({ error: 'No URL provided' })
    assertUrl(audioUrl, 'audioUrl')

    const key = process.env.RAPIDAPI_KEY
    if (!key) return res.status(503).json({ error: 'Music integration is not configured' })

    const jobId = uuidv4()
    const userId = req.user.id
    const db = req.app.locals.db

    pruneExpiredJobs()
    activeJobs.set(jobId, {
      id: jobId,
      userId,
      status: 'processing',
      progress: 0,
      stage: 'analyzing',
      audioUrl,
      fileName: audioUrl.split('/').pop() || 'Shazam URL',
      results: null,
      createdAt: new Date().toISOString(),
    })

    analyzeMixUrl({ jobId, audioUrl, userId, db, key })

    res.json({ jobId })
  } catch (error) {
    if (error instanceof ValidationError) {
      return sendValidationError(res, error)
    }
    console.error('Analysis start error:', error)
    res.status(500).json({ error: 'Failed to start analysis' })
  }
})

async function analyzeMix({ jobId, filePath, userId, db }) {
  const job = activeJobs.get(jobId)
  if (!job) return

  try {
    const key = process.env.RAPIDAPI_KEY
    job.stage = 'analyzing'
    job.progress = 10
    activeJobs.set(jobId, job)

    job.stage = 'detecting'
    activeJobs.set(jobId, job)

    const results = await detectTracks(filePath, key, (pct) => {
      job.progress = pct
      activeJobs.set(jobId, job)
    })

    job.stage = 'generating'
    job.progress = 90
    activeJobs.set(jobId, job)

    job.status = 'completed'
    job.progress = 100
    job.results = {
      ...results,
      fileName: job.fileName,
      createdAt: job.createdAt,
    }
    activeJobs.set(jobId, job)

    await db
      .prepare(
        `INSERT INTO analysis_results (
          id, user_id, file_name, file_path, bpm, key, duration, tracklist, segments
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        uuidv4(),
        userId,
        job.fileName,
        filePath,
        results.bpm,
        results.key,
        results.duration,
        JSON.stringify(results.tracklist || []),
        JSON.stringify(results.segments || [])
      )
  } catch (error) {
    console.error('analyzeMix error:', error)
    job.status = 'error'
    job.results = { error: error.message }
    activeJobs.set(jobId, job)
  }
}

async function analyzeMixUrl({ jobId, audioUrl, userId, db, key }) {
  const job = activeJobs.get(jobId)
  if (!job) return

  try {
    job.stage = 'detecting'
    job.progress = 25
    activeJobs.set(jobId, job)

    let result = null
    let title = 'Unidentified Track'
    let artist = 'Unknown Artist'
    let bpm = null
    let identified = false

    result = await fetchShazamRecognition(key, audioUrl)
    if (result && result.result && result.result.title) {
      title = result.result.title
      artist = result.result.artist || 'Unknown Artist'
      bpm = result.result.bpm || null
      identified = true
    } else {
      throw new Error('Shazam could not identify a track at this URL')
    }

    job.stage = 'generating'
    job.progress = 75
    activeJobs.set(jobId, job)

    let hasCopyright = false
    if (identified) {
      try {
        const query = `${title} ${artist}`
        const ytResult = await fetchYouTubeSearch(key, query)

        if (ytResult && ytResult.contents && ytResult.contents.length > 0) {
          const isOfficial = ytResult.contents.some((item) =>
            item.video && item.video.author &&
            (item.video.author.title.toLowerCase().includes('vevo') || item.video.author.title.toLowerCase().includes('official'))
          )
          hasCopyright = isOfficial || ytResult.contents.length > 5
        }
      } catch (ytError) {
        console.log('YouTube copyright check failed:', ytError.message)
      }
    }

    const tracklist = [{
      timestamp: '00:00',
      timestampSeconds: 0,
      title,
      artist,
      bpm,
      confidence: identified ? 100 : 0,
      identified,
      hasCopyright,
    }]

    job.status = 'completed'
    job.progress = 100
    job.results = {
      bpm: tracklist[0].bpm,
      key: null,
      duration: null,
      tracklist,
      segments: [],
      fileName: job.fileName,
      createdAt: job.createdAt,
    }
    activeJobs.set(jobId, job)

    await db
      .prepare(
        `INSERT INTO analysis_results (
          id, user_id, file_name, file_path, bpm, key, duration, tracklist, segments
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        uuidv4(),
        userId,
        job.fileName,
        audioUrl,
        job.results.bpm,
        job.results.key,
        job.results.duration,
        JSON.stringify(tracklist),
        JSON.stringify(job.results.segments)
      )
  } catch (error) {
    job.status = 'error'
    job.results = { error: error.message || 'Failed to detect track via Shazam.' }
    activeJobs.set(jobId, job)
  }
}

router.get('/status/:jobId', (req, res) => {
  try {
    assertUUID(req.params.jobId, 'jobId')

    const jobId = req.params.jobId
    const job = activeJobs.get(jobId)

    if (!job || job.userId !== req.user.id) {
      return res.status(404).json({ error: 'Job not found' })
    }

    res.json({
      status: job.status,
      progress: job.progress,
      stage: job.stage,
      results: job.results,
    })
  } catch (error) {
    if (error instanceof ValidationError) {
      return sendValidationError(res, error)
    }

    console.error('Status error:', error)
    res.status(500).json({ error: 'Failed to get status' })
  }
})

router.get('/history', async (req, res) => {
  try {
    const db = req.app.locals.db
    const userId = req.user.id

    const history = await db
      .prepare(
        `SELECT * FROM analysis_results
         WHERE user_id = ?
         ORDER BY created_at DESC
         LIMIT 20`
      )
      .all(userId)

    res.json({
      history: history.map((item) => ({
        ...item,
        tracklist: JSON.parse(item.tracklist || '[]'),
      })),
    })
  } catch (error) {
    console.error('History error:', error)
    res.status(500).json({ error: 'Failed to get history' })
  }
})

/**
 * Compute real PCM waveform peaks, RMS loudness (dBFS), energy (1..10), and intro/outro silence markers via FFmpeg.
 * Returns null fields cleanly if FFmpeg is unavailable rather than fabricating synthetic curves.
 */
async function analyzeAudioPcmWithFfmpeg(filePath, binCount = 128) {
  const ffmpegPath = resolveFfmpegPath()
  return new Promise((resolve) => {
    const chunks = []
    const proc = spawn(ffmpegPath, [
      '-v', 'error',
      '-i', filePath,
      '-ac', '1',
      '-ar', '8000',
      '-f', 's16le',
      'pipe:1',
    ])

    proc.stdout.on('data', (chunk) => chunks.push(chunk))
    proc.on('error', () => resolve(null))
    proc.on('close', (code) => {
      if (code !== 0 || chunks.length === 0) {
        resolve(null)
        return
      }
      const pcm = Buffer.concat(chunks)
      const totalSamples = Math.floor(pcm.length / 2)
      if (totalSamples < binCount) {
        resolve(null)
        return
      }

      const samplesPerBin = Math.max(1, Math.floor(totalSamples / binCount))
      const binRms = []
      let maxBinPeak = 1e-4
      let sumSqAll = 0

      for (let b = 0; b < binCount; b += 1) {
        const start = b * samplesPerBin
        const end = Math.min(totalSamples, start + samplesPerBin)
        const stride = Math.max(1, Math.floor((end - start) / 256))
        let peak = 0
        let sq = 0
        let count = 0
        for (let i = start; i < end; i += stride) {
          const sample = pcm.readInt16LE(i * 2) / 32768
          const abs = Math.abs(sample)
          if (abs > peak) peak = abs
          sq += sample * sample
          sumSqAll += sample * sample
          count += 1
        }
        const rms = count > 0 ? Math.sqrt(sq / count) : 0
        if (peak > maxBinPeak) maxBinPeak = peak
        binRms.push({ peak, rms })
      }

      const totalCounted = binCount * Math.min(256, samplesPerBin)
      const globalRms = totalCounted > 0 ? Math.sqrt(sumSqAll / totalCounted) : 0
      const loudnessDb = globalRms > 1e-6 ? Number((20 * Math.log10(globalRms)).toFixed(2)) : -60
      const energy = Math.min(10, Math.max(1, Math.round(((loudnessDb + 32) / 24) * 9) + 1))

      const waveformPeaks = binRms.map((b) => ({
        height: Math.min(100, Math.max(4, Math.round((b.peak / maxBinPeak) * 98))),
        bass: 40,
        mid: 40,
        high: 20,
      }))

      // Silence ranges (bins below -46 dBFS)
      const silenceThresh = Math.pow(10, -46 / 20)
      const totalSec = totalSamples / 8000
      const binSec = totalSec / binCount
      let introEnd = 0
      for (let i = 0; i < binRms.length; i += 1) {
        if (binRms[i].rms >= silenceThresh) {
          introEnd = Number((i * binSec).toFixed(2))
          break
        }
      }
      let outroStart = Number(totalSec.toFixed(2))
      for (let i = binRms.length - 1; i >= 0; i -= 1) {
        if (binRms[i].rms >= silenceThresh) {
          outroStart = Number(((i + 1) * binSec).toFixed(2))
          break
        }
      }

      resolve({
        waveformPeaks,
        loudnessDb,
        energy,
        introEnd,
        outroStart,
        silenceRanges: [
          ...(introEnd > 0.5 ? [{ start: 0, end: introEnd, kind: 'intro-silence' }] : []),
          ...(outroStart < totalSec - 0.5 ? [{ start: outroStart, end: Number(totalSec.toFixed(2)), kind: 'outro-silence' }] : []),
        ],
      })
    })
  })
}

router.put('/history/:id', async (req, res) => {
  try {
    assertUUID(req.params.id, 'id')
    const tracklist = assertArray(req.body.tracklist, 'tracklist', { min: 0, max: 500 })
    const db = req.app.locals.db
    const userId = req.user.id

    const result = await db
      .prepare('UPDATE analysis_results SET tracklist = ? WHERE id = ? AND user_id = ?')
      .run(JSON.stringify(tracklist), req.params.id, userId)

    if (!result.changes) {
      return res.status(404).json({ error: 'Analysis record not found' })
    }

    const updated = await db.prepare('SELECT * FROM analysis_results WHERE id = ? AND user_id = ?').get(req.params.id, userId)
    res.json({
      success: true,
      item: {
        ...updated,
        tracklist: JSON.parse(updated.tracklist || '[]'),
      },
    })
  } catch (error) {
    if (error instanceof ValidationError) return sendValidationError(res, error)
    res.status(500).json({ error: 'Failed to update analysis history' })
  }
})

/**
 * Individual track analysis (BPM, Key, Duration, Loudness, Energy, Silence & Waveform extraction)
 */
async function analyzeTrackRecord(db, trackId, userId) {
  const track = await db.prepare('SELECT * FROM tracks WHERE id = ? AND user_id = ?').get(trackId, userId)
  if (!track) throw new Error('Track not found')
  if (!track.path || !(await fs.pathExists(track.path))) {
    throw new Error('Track audio file not found on disk')
  }

  let duration = track.duration
  let bpm = track.bpm
  let key = track.key
  let genre = track.genre

  try {
    const parsed = await musicMetadata.parseFile(track.path)
    if (parsed.format?.duration) duration = parsed.format.duration
    if (parsed.common?.bpm) bpm = Math.round(parsed.common.bpm * 10) / 10
    if (parsed.common?.key) key = parsed.common.key
    if (parsed.common?.genre) {
      genre = Array.isArray(parsed.common.genre) ? parsed.common.genre[0] : parsed.common.genre
    }
    if (parsed.native) {
      for (const frames of Object.values(parsed.native)) {
        if (!Array.isArray(frames)) continue
        for (const frame of frames) {
          const fid = String(frame.id || '').toUpperCase()
          if (!bpm && (fid === 'TBPM' || fid === 'BPM' || fid === 'TMPO')) {
            const n = parseFloat(String(frame.value || ''))
            if (Number.isFinite(n) && n > 30 && n < 260) bpm = Math.round(n * 10) / 10
          }
          if (!key && (fid === 'TKEY' || fid === 'INITIALKEY' || fid === 'KEY')) {
            const v = typeof frame.value === 'string' ? frame.value.trim() : ''
            if (v) key = v
          }
        }
      }
    }
  } catch (err) {
    console.warn(`Could not parse ID3 for ${track.path}:`, err.message)
  }

  const pcmStats = await analyzeAudioPcmWithFfmpeg(track.path, 128)
  const waveformData = pcmStats ? JSON.stringify(pcmStats.waveformPeaks) : track.waveform_data || null
  const loudness = pcmStats ? pcmStats.loudnessDb : track.loudness ?? null
  const energy = pcmStats ? pcmStats.energy : track.energy ?? null
  const introEnd = pcmStats ? pcmStats.introEnd : track.intro_end ?? null
  const outroStart = pcmStats ? pcmStats.outroStart : track.outro_start ?? null
  const silenceRanges = pcmStats ? JSON.stringify(pcmStats.silenceRanges) : track.silence_ranges || null

  await db.prepare(
    `UPDATE tracks SET
      bpm = ?,
      key = ?,
      duration = COALESCE(?, duration),
      genre = COALESCE(?, genre),
      waveform_data = ?,
      loudness = ?,
      energy = ?,
      intro_end = ?,
      outro_start = ?,
      silence_ranges = ?,
      analyzed_at = datetime('now')
     WHERE id = ? AND user_id = ?`
  ).run(bpm, key, duration, genre, waveformData, loudness, energy, introEnd, outroStart, silenceRanges, trackId, userId)

  return await db.prepare('SELECT * FROM tracks WHERE id = ? AND user_id = ?').get(trackId, userId)
}

router.post('/track/:id', async (req, res) => {
  try {
    assertUUID(req.params.id, 'id')
    const db = req.app.locals.db
    const updated = await analyzeTrackRecord(db, req.params.id, req.user.id)
    res.json({ success: true, track: updated })
  } catch (error) {
    if (error instanceof ValidationError) return sendValidationError(res, error)
    res.status(error.message === 'Track not found' ? 404 : 400).json({ error: error.message })
  }
})

router.post('/batch', async (req, res) => {
  try {
    const db = req.app.locals.db
    const trackIds = assertArray(req.body.trackIds, 'trackIds', { min: 1, max: 1000 })
    for (const id of trackIds) {
      assertUUID(id, 'trackId')
    }

    const results = []
    for (const id of trackIds) {
      try {
        const updated = await analyzeTrackRecord(db, id, req.user.id)
        results.push({ id, success: true, track: updated })
      } catch (err) {
        results.push({ id, success: false, error: err.message })
      }
    }

    res.json({ success: true, count: results.length, results })
  } catch (error) {
    if (error instanceof ValidationError) return sendValidationError(res, error)
    res.status(500).json({ error: error.message })
  }
})

export default router
