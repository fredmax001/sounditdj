import express from 'express'
import multer from 'multer'
import path from 'path'
import { v4 as uuidv4 } from 'uuid'
import musicMetadata from 'music-metadata'
import fs from 'fs-extra'
import { fileURLToPath } from 'url'

import { createFileFilter, createUploadScanner } from '../security/uploadSecurity.js'
import {
  ValidationError,
  assertArray,
  assertNumber,
  assertOptionalNumber,
  assertOptionalString,
  assertString,
  assertUUID,
  sendValidationError,
} from '../security/validation.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const UPLOADS_ROOT = path.resolve(__dirname, '../../uploads')

const router = express.Router()

function artworkExtFromMime(format = '') {
  const mime = String(format).toLowerCase()
  if (mime.includes('png')) return '.png'
  if (mime.includes('webp')) return '.webp'
  if (mime.includes('gif')) return '.gif'
  return '.jpg'
}

function isPathInsideUploads(targetPath) {
  if (!targetPath) return false
  const resolved = path.resolve(targetPath)
  return resolved.startsWith(`${UPLOADS_ROOT}${path.sep}`)
}

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

async function resolveAudioUrl(track) {
  try {
    const uploadsPath = path.join(__dirname, '../../uploads/tracks', track.filename || '')
    const inUploads = await fs.pathExists(uploadsPath)
    if (inUploads) return `/uploads/tracks/${track.filename}`

    // If track.path points to an absolute/local file and exists, expose via media endpoint
    if (track.path && (track.path.startsWith('/') || /^[A-Za-z]:\\/.test(track.path))) {
      const exists = await fs.pathExists(track.path)
      if (exists) return `/api/media/track/${track.id}`
    }

    return null
  } catch (err) {
    console.error('resolveAudioUrl error:', err)
    return null
  }
}

const AUDIO_MIME_TYPES = ['audio/mpeg', 'audio/wav', 'audio/flac', 'audio/aac', 'audio/ogg', 'audio/x-m4a', 'audio/mp4']
const AUDIO_EXTENSIONS = ['.mp3', '.wav', '.flac', '.aac', '.ogg', '.m4a']

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const uploadsDir = path.join(__dirname, '../../uploads/tracks')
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

const scanAudioUpload = createUploadScanner({
  fieldName: 'audio',
  allowedMagicMime: AUDIO_MIME_TYPES,
})

router.post('/upload', upload.single('audio'), scanAudioUpload, async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No file uploaded' })
    }

    const db = req.app.locals.db
    const filePath = req.file.path
    const userId = req.user.id

    let metadata = {}
    let bpm = null
    let key = null
    let duration = null
    let artwork = null
    let genre = null
    let year = null
    let bitrate = null
    let sampleRate = null
    let fileSize = req.file.size || null
    let comment = null

    try {
      const parsed = await musicMetadata.parseFile(filePath)
      metadata = parsed.common
      duration = parsed.format.duration || null
      bitrate = parsed.format.bitrate ? Math.round(parsed.format.bitrate / 1000) : null
      sampleRate = parsed.format.sampleRate || null

      if (parsed.common.bpm) {
        bpm = parsed.common.bpm
      }

      if (parsed.common.key) {
        key = parsed.common.key
      }

      if (parsed.common.genre) {
        genre = Array.isArray(parsed.common.genre) ? parsed.common.genre[0] : parsed.common.genre
      }

      if (parsed.common.year) {
        year = parsed.common.year
      }

      if (Array.isArray(parsed.common.comment) && parsed.common.comment.length > 0) {
        const firstComment = parsed.common.comment[0]
        comment = typeof firstComment === 'string' ? firstComment : firstComment?.text || null
      }

      if (parsed.common.picture && parsed.common.picture.length > 0) {
        const picture = parsed.common.picture[0]
        const ext = artworkExtFromMime(picture.format)
        const artworkPath = path.join(__dirname, '../../uploads/artwork', `${uuidv4()}${ext}`)
        fs.ensureDirSync(path.dirname(artworkPath))
        await fs.writeFile(artworkPath, picture.data)
        artwork = `/uploads/artwork/${path.basename(artworkPath)}`
      }
    } catch (err) {
      console.log('Metadata extraction failed:', err.message)
    }

    const trackId = uuidv4()
    await db
      .prepare(
        `INSERT INTO tracks (
          id, user_id, filename, original_name, path, title, artist, album, bpm, key, duration, artwork, metadata, genre, year, bitrate, sample_rate, file_size, comment
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        trackId,
        userId,
        req.file.filename,
        req.file.originalname,
        filePath,
        metadata.title || null,
        metadata.artist || null,
        metadata.album || null,
        bpm,
        key,
        duration,
        artwork,
        JSON.stringify(metadata),
        genre,
        year,
        bitrate,
        sampleRate,
        fileSize,
        comment
      )

    const track = await db.prepare('SELECT * FROM tracks WHERE id = ? AND user_id = ?').get(trackId, userId)
    const audioUrl = await resolveAudioUrl(track)
    res.json({
      message: 'Track uploaded successfully',
      track: {
        ...track,
        audioUrl,
      },
    })
  } catch (error) {
    console.error('Upload error:', error)
    res.status(500).json({ error: 'Failed to upload track' })
  }
})

router.get('/missing-files', async (req, res) => {
  try {
    const db = req.app.locals.db
    const userId = req.user.id

    const tracks = await db.prepare('SELECT * FROM tracks WHERE user_id = ?').all(userId)

    const missing = []
    for (const track of tracks) {
      const exists = await fs.pathExists(track.path)
      if (!exists) {
        const audioUrl = await resolveAudioUrl(track)
        missing.push({
          ...track,
          audioUrl: audioUrl || `/uploads/tracks/${track.filename}`,
        })
      }
    }

    res.json({ missing })
  } catch (error) {
    console.error('Missing files error:', error)
    res.status(500).json({ error: 'Failed to check missing files' })
  }
})

router.get('/list', async (req, res) => {
  try {
    const db = req.app.locals.db
    const userId = req.user.id

    const hasLimit = req.query.limit !== undefined
    const limit = hasLimit ? Math.min(2000, Math.max(1, parseInt(req.query.limit, 10) || 100)) : null
    const offset = hasLimit ? Math.max(0, parseInt(req.query.offset, 10) || 0) : 0
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : ''

    let whereClause = 'WHERE user_id = ?'
    const params = [userId]
    if (search) {
      whereClause += ' AND (LOWER(COALESCE(title, \'\')) LIKE ? OR LOWER(COALESCE(artist, \'\')) LIKE ? OR LOWER(COALESCE(album, \'\')) LIKE ? OR LOWER(COALESCE(genre, \'\')) LIKE ?)'
      const like = `%${search}%`
      params.push(like, like, like, like)
    }

    const sql = limit !== null
      ? `SELECT * FROM tracks ${whereClause} ORDER BY created_at DESC LIMIT ? OFFSET ?`
      : `SELECT * FROM tracks ${whereClause} ORDER BY created_at DESC`

    const tracks = limit !== null
      ? await db.prepare(sql).all(...params, limit, offset)
      : await db.prepare(sql).all(...params)

    const tracksWithAudioCheck = await Promise.all(
      tracks.map(async (track) => {
        const audioUrl = await resolveAudioUrl(track)
        const hasAudioFile = !!audioUrl
        return {
          ...track,
          audioUrl,
          hasAudioFile,
        }
      })
    )

    if (limit !== null) {
      const countRow = await db.prepare(`SELECT COUNT(*) AS total FROM tracks ${whereClause}`).get(...params)
      return res.json({
        tracks: tracksWithAudioCheck,
        total: countRow?.total || 0,
        limit,
        offset,
      })
    }

    res.json({ tracks: tracksWithAudioCheck })
  } catch (error) {
    console.error('List tracks error:', error)
    res.status(500).json({ error: 'Failed to list tracks' })
  }
})

router.put('/update/:id', async (req, res) => {
  try {
    assertUUID(req.params.id, 'id')

    const id = req.params.id
    const db = req.app.locals.db
    const userId = req.user.id

    const existing = await db.prepare('SELECT * FROM tracks WHERE id = ? AND user_id = ?').get(id, userId)
    if (!existing) {
      return res.status(404).json({ error: 'Track not found' })
    }

    const has = (k) => Object.prototype.hasOwnProperty.call(req.body, k)

    const title = has('title') ? assertOptionalString(req.body.title, 'title', { max: 160 }) : existing.title
    const artist = has('artist') ? assertOptionalString(req.body.artist, 'artist', { max: 160 }) : existing.artist
    const album = has('album') ? assertOptionalString(req.body.album, 'album', { max: 160 }) : existing.album
    const bpm = has('bpm') ? assertOptionalNumber(req.body.bpm, 'bpm', { min: 0, max: 400 }) : existing.bpm
    const key = has('key') ? assertOptionalString(req.body.key, 'key', { max: 32 }) : existing.key
    const genre = has('genre') ? assertOptionalString(req.body.genre, 'genre', { max: 80 }) : existing.genre
    const comment = has('comment') ? assertOptionalString(req.body.comment, 'comment', { max: 500 }) : existing.comment
    const color = has('color') ? assertOptionalString(req.body.color, 'color', { max: 32 }) : existing.color
    const duration = has('duration') ? assertOptionalNumber(req.body.duration, 'duration', { min: 0, max: 86400 }) : existing.duration
    const energy = has('energy') ? assertOptionalNumber(req.body.energy, 'energy', { min: 0, max: 100 }) : existing.energy
    const loudness = has('loudness') ? assertOptionalNumber(req.body.loudness, 'loudness', { min: -120, max: 20 }) : existing.loudness
    const introEnd = has('intro_end') ? assertOptionalNumber(req.body.intro_end, 'intro_end', { min: 0 }) : existing.intro_end
    const outroStart = has('outro_start') ? assertOptionalNumber(req.body.outro_start, 'outro_start', { min: 0 }) : existing.outro_start
    const rating = has('rating') ? assertOptionalNumber(req.body.rating, 'rating', { min: 0, max: 5 }) : existing.rating
    const isFavorite = has('is_favorite') ? (req.body.is_favorite ? 1 : 0) : existing.is_favorite

    let tagsValue = existing.tags
    if (has('tags')) {
      if (req.body.tags === null) {
        tagsValue = null
      } else if (Array.isArray(req.body.tags)) {
        tagsValue = JSON.stringify(req.body.tags.map((t) => String(t).slice(0, 60)))
      } else if (typeof req.body.tags === 'string') {
        tagsValue = req.body.tags
      } else {
        throw new ValidationError('tags must be an array or JSON string', 'tags')
      }
    }

    const waveformValue = has('waveform_data')
      ? (req.body.waveform_data === null ? null : typeof req.body.waveform_data === 'string' ? req.body.waveform_data : JSON.stringify(req.body.waveform_data))
      : existing.waveform_data
    const beatgridValue = has('beatgrid')
      ? (req.body.beatgrid === null ? null : typeof req.body.beatgrid === 'string' ? req.body.beatgrid : JSON.stringify(req.body.beatgrid))
      : existing.beatgrid
    const analyzedAt = has('analyzed_at') ? assertOptionalString(req.body.analyzed_at, 'analyzed_at', { max: 64 }) : existing.analyzed_at

    await db
      .prepare(
        `UPDATE tracks
         SET title = ?, artist = ?, album = ?, bpm = ?, key = ?, genre = ?, tags = ?, rating = ?,
             comment = ?, color = ?, duration = ?, waveform_data = ?, beatgrid = ?, analyzed_at = ?,
             energy = ?, loudness = ?, intro_end = ?, outro_start = ?, is_favorite = ?
         WHERE id = ? AND user_id = ?`
      )
      .run(
        title ?? null,
        artist ?? null,
        album ?? null,
        bpm ?? null,
        key ?? null,
        genre ?? null,
        tagsValue ?? null,
        rating ?? 0,
        comment ?? null,
        color ?? null,
        duration ?? null,
        waveformValue ?? null,
        beatgridValue ?? null,
        analyzedAt ?? null,
        energy ?? null,
        loudness ?? null,
        introEnd ?? null,
        outroStart ?? null,
        isFavorite ?? 0,
        id,
        userId
      )

    const track = await db.prepare('SELECT * FROM tracks WHERE id = ? AND user_id = ?').get(id, userId)
    const audioUrl = await resolveAudioUrl(track)

    res.json({
      message: 'Track updated successfully',
      track: {
        ...track,
        audioUrl,
      },
    })
  } catch (error) {
    if (error instanceof ValidationError) {
      return sendValidationError(res, error)
    }

    console.error('Update track error:', error)
    res.status(500).json({ error: 'Failed to update track' })
  }
})

router.post('/tracks/:id/play', async (req, res) => {
  try {
    assertUUID(req.params.id, 'id')
    const id = req.params.id
    const db = req.app.locals.db
    const userId = req.user.id

    const result = await db
      .prepare(
        `UPDATE tracks
         SET play_count = COALESCE(play_count, 0) + 1,
             last_played_at = CURRENT_TIMESTAMP
         WHERE id = ? AND user_id = ?`
      )
      .run(id, userId)

    if (!result.changes) {
      return res.status(404).json({ error: 'Track not found' })
    }

    const track = await db.prepare('SELECT id, play_count, last_played_at FROM tracks WHERE id = ?').get(id)
    res.json({ success: true, track })
  } catch (error) {
    if (error instanceof ValidationError) {
      return sendValidationError(res, error)
    }
    res.status(500).json({ error: 'Failed to record playback' })
  }
})

router.delete('/:id', async (req, res) => {
  try {
    assertUUID(req.params.id, 'id')

    const id = req.params.id
    const db = req.app.locals.db
    const userId = req.user.id

    const track = await db.prepare('SELECT * FROM tracks WHERE id = ? AND user_id = ?').get(id, userId)
    if (!track) {
      return res.status(404).json({ error: 'Track not found' })
    }

    await db.exec('BEGIN')
    try {
      await db.prepare('DELETE FROM cue_points WHERE track_id = ?').run(id)
      await db.prepare('DELETE FROM track_loops WHERE track_id = ?').run(id)
      await db.prepare('DELETE FROM playlist_tracks WHERE track_id = ?').run(id)
      await db.prepare('DELETE FROM tracks WHERE id = ? AND user_id = ?').run(id, userId)
      await db.exec('COMMIT')
    } catch (txErr) {
      await db.exec('ROLLBACK').catch(() => {})
      throw txErr
    }

    // Never unlink external local user music files outside managed uploads/
    try {
      if (isPathInsideUploads(track.path) && await fs.pathExists(track.path)) {
        await fs.unlink(track.path)
      }
      if (track.artwork && track.artwork.startsWith('/uploads/')) {
        const artworkPath = path.join(__dirname, '../..', track.artwork.replace(/^\/+/, ''))
        if (isPathInsideUploads(artworkPath) && await fs.pathExists(artworkPath)) {
          await fs.unlink(artworkPath)
        }
      }
    } catch (err) {
      console.log('File deletion warning:', err.message)
    }

    res.json({ message: 'Track deleted successfully' })
  } catch (error) {
    if (error instanceof ValidationError) {
      return sendValidationError(res, error)
    }

    console.error('Delete track error:', error)
    res.status(500).json({ error: 'Failed to delete track' })
  }
})

router.get('/:id', async (req, res) => {
  try {
    assertUUID(req.params.id, 'id')

    const id = req.params.id
    const db = req.app.locals.db
    const userId = req.user.id

    const track = await db.prepare('SELECT * FROM tracks WHERE id = ? AND user_id = ?').get(id, userId)
    if (!track) {
      return res.status(404).json({ error: 'Track not found' })
    }

    const audioUrl = await resolveAudioUrl(track)

    res.json({
      track: {
        ...track,
        audioUrl,
      },
    })
  } catch (error) {
    if (error instanceof ValidationError) {
      return sendValidationError(res, error)
    }

    console.error('Get track error:', error)
    res.status(500).json({ error: 'Failed to get track' })
  }
})

// ─── Cue Points ─────────────────────────────────────────────────────────────

router.get('/cues/:trackId', async (req, res) => {
  try {
    assertUUID(req.params.trackId, 'trackId')

    const db = req.app.locals.db
    const userId = req.user.id
    const trackId = req.params.trackId

    const track = await db.prepare('SELECT id FROM tracks WHERE id = ? AND user_id = ?').get(trackId, userId)
    if (!track) {
      return res.status(404).json({ error: 'Track not found' })
    }

    const cues = await db
      .prepare('SELECT * FROM cue_points WHERE track_id = ? AND user_id = ? ORDER BY position ASC')
      .all(trackId, userId)

    res.json({ cues })
  } catch (error) {
    if (error instanceof ValidationError) {
      return sendValidationError(res, error)
    }

    console.error('List cues error:', error)
    res.status(500).json({ error: 'Failed to list cue points' })
  }
})

router.post('/cues', async (req, res) => {
  try {
    assertUUID(req.body.trackId, 'trackId')
    const name = assertOptionalString(req.body.name, 'name', { max: 120 })
    const position = assertNumber(req.body.position, 'position', { min: 0 })
    const color = assertOptionalString(req.body.color, 'color', { max: 32 })
    const kind = req.body.kind === 'memory' ? 'memory' : 'hot'
    const slot = req.body.slot !== undefined ? assertOptionalNumber(req.body.slot, 'slot', { min: 0, max: 32 }) : null
    const comment = assertOptionalString(req.body.comment, 'comment', { max: 240 })

    const db = req.app.locals.db
    const userId = req.user.id
    const trackId = req.body.trackId

    const track = await db.prepare('SELECT id FROM tracks WHERE id = ? AND user_id = ?').get(trackId, userId)
    if (!track) {
      return res.status(404).json({ error: 'Track not found' })
    }

    const cueId = uuidv4()
    await db
      .prepare(
        'INSERT INTO cue_points (id, track_id, user_id, name, position, color, kind, slot, comment) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run(cueId, trackId, userId, name, position, color || '#EDC61E', kind, slot ?? null, comment ?? null)

    const cue = await db.prepare('SELECT * FROM cue_points WHERE id = ?').get(cueId)
    res.json({ message: 'Cue point created', cue })
  } catch (error) {
    if (error instanceof ValidationError) {
      return sendValidationError(res, error)
    }

    console.error('Create cue error:', error)
    res.status(500).json({ error: 'Failed to create cue point' })
  }
})

router.put('/cues/:id', async (req, res) => {
  try {
    assertUUID(req.params.id, 'id')

    const id = req.params.id
    const name = assertOptionalString(req.body.name, 'name', { max: 120 })
    const position = assertOptionalNumber(req.body.position, 'position', { min: 0 })
    const color = assertOptionalString(req.body.color, 'color', { max: 32 })
    const kind = req.body.kind !== undefined ? (req.body.kind === 'memory' ? 'memory' : 'hot') : undefined
    const slot = req.body.slot !== undefined ? assertOptionalNumber(req.body.slot, 'slot', { min: 0, max: 32 }) : undefined
    const comment = req.body.comment !== undefined ? assertOptionalString(req.body.comment, 'comment', { max: 240 }) : undefined

    const db = req.app.locals.db
    const userId = req.user.id

    const existing = await db.prepare('SELECT * FROM cue_points WHERE id = ? AND user_id = ?').get(id, userId)
    if (!existing) {
      return res.status(404).json({ error: 'Cue point not found' })
    }

    await db
      .prepare('UPDATE cue_points SET name = ?, position = ?, color = ?, kind = ?, slot = ?, comment = ? WHERE id = ? AND user_id = ?')
      .run(
        name ?? existing.name,
        position ?? existing.position,
        color ?? existing.color,
        kind ?? existing.kind ?? 'hot',
        slot ?? existing.slot ?? null,
        comment ?? existing.comment ?? null,
        id,
        userId
      )

    const cue = await db.prepare('SELECT * FROM cue_points WHERE id = ?').get(id)
    res.json({ message: 'Cue point updated', cue })
  } catch (error) {
    if (error instanceof ValidationError) {
      return sendValidationError(res, error)
    }

    console.error('Update cue error:', error)
    res.status(500).json({ error: 'Failed to update cue point' })
  }
})

// ─── Loops ───────────────────────────────────────────────────────────────────

router.get('/loops/:trackId', async (req, res) => {
  try {
    assertUUID(req.params.trackId, 'trackId')
    const db = req.app.locals.db
    const userId = req.user.id
    const trackId = req.params.trackId

    const track = await db.prepare('SELECT id FROM tracks WHERE id = ? AND user_id = ?').get(trackId, userId)
    if (!track) {
      return res.status(404).json({ error: 'Track not found' })
    }

    const loops = await db
      .prepare('SELECT * FROM track_loops WHERE track_id = ? AND user_id = ? ORDER BY start_position ASC')
      .all(trackId, userId)

    res.json({ loops })
  } catch (error) {
    if (error instanceof ValidationError) return sendValidationError(res, error)
    console.error('List loops error:', error)
    res.status(500).json({ error: 'Failed to list loops' })
  }
})

router.post('/loops', async (req, res) => {
  try {
    assertUUID(req.body.trackId, 'trackId')
    const name = assertOptionalString(req.body.name, 'name', { max: 120 })
    const startPosition = assertNumber(req.body.start_position ?? req.body.start, 'start_position', { min: 0 })
    const endPosition = assertNumber(req.body.end_position ?? req.body.end, 'end_position', { min: 0 })
    if (endPosition <= startPosition) {
      throw new ValidationError('end_position must be greater than start_position', 'end_position')
    }
    const color = assertOptionalString(req.body.color, 'color', { max: 32 })
    const slot = req.body.slot !== undefined ? assertOptionalNumber(req.body.slot, 'slot', { min: 0, max: 32 }) : null

    const db = req.app.locals.db
    const userId = req.user.id
    const trackId = req.body.trackId

    const track = await db.prepare('SELECT id FROM tracks WHERE id = ? AND user_id = ?').get(trackId, userId)
    if (!track) {
      return res.status(404).json({ error: 'Track not found' })
    }

    const loopId = uuidv4()
    await db
      .prepare(
        'INSERT INTO track_loops (id, track_id, user_id, slot, name, start_position, end_position, color) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run(loopId, trackId, userId, slot ?? null, name || 'Loop', startPosition, endPosition, color || '#95CDFB')

    const loop = await db.prepare('SELECT * FROM track_loops WHERE id = ?').get(loopId)
    res.json({ message: 'Loop created', loop })
  } catch (error) {
    if (error instanceof ValidationError) return sendValidationError(res, error)
    console.error('Create loop error:', error)
    res.status(500).json({ error: 'Failed to create loop' })
  }
})

router.delete('/loops/:id', async (req, res) => {
  try {
    assertUUID(req.params.id, 'id')
    const db = req.app.locals.db
    const userId = req.user.id
    const result = await db.prepare('DELETE FROM track_loops WHERE id = ? AND user_id = ?').run(req.params.id, userId)
    if (!result.changes) {
      return res.status(404).json({ error: 'Loop not found' })
    }
    res.json({ message: 'Loop deleted' })
  } catch (error) {
    if (error instanceof ValidationError) return sendValidationError(res, error)
    console.error('Delete loop error:', error)
    res.status(500).json({ error: 'Failed to delete loop' })
  }
})

router.delete('/cues/:id', async (req, res) => {
  try {
    assertUUID(req.params.id, 'id')

    const id = req.params.id
    const db = req.app.locals.db
    const userId = req.user.id

    const result = await db.prepare('DELETE FROM cue_points WHERE id = ? AND user_id = ?').run(id, userId)
    if (!result.changes) {
      return res.status(404).json({ error: 'Cue point not found' })
    }

    res.json({ message: 'Cue point deleted' })
  } catch (error) {
    if (error instanceof ValidationError) {
      return sendValidationError(res, error)
    }

    console.error('Delete cue error:', error)
    res.status(500).json({ error: 'Failed to delete cue point' })
  }
})

// ─── Find & Replace ─────────────────────────────────────────────────────────

router.post('/bulk-replace', async (req, res) => {
  try {
    const field = assertString(req.body.field, 'field', { min: 1, max: 40 })
    const search = assertString(req.body.search, 'search', { min: 1, max: 255 })
    const replace = assertOptionalString(req.body.replace, 'replace', { max: 255 }) || ''

    if (!['title', 'artist', 'album', 'genre'].includes(field)) {
      throw new ValidationError("field must be one of: 'title', 'artist', 'album', 'genre'", 'field')
    }

    const db = req.app.locals.db
    const userId = req.user.id

    let trackIds = null
    if (req.body.trackIds !== undefined) {
      trackIds = assertArray(req.body.trackIds, 'trackIds', { min: 1, max: 10000 })
      for (const id of trackIds) {
        assertUUID(id, 'trackId')
      }
    }

    let tracks
    if (trackIds) {
      const placeholders = trackIds.map(() => '?').join(',')
      tracks = await db
        .prepare(`SELECT * FROM tracks WHERE user_id = ? AND id IN (${placeholders})`)
        .all(userId, ...trackIds)
    } else {
      tracks = await db.prepare('SELECT * FROM tracks WHERE user_id = ?').all(userId)
    }

    const caseSensitive = Boolean(req.body.caseSensitive)
    const matcher = new RegExp(escapeRegExp(search), caseSensitive ? 'g' : 'gi')

    let updatedCount = 0
    await db.exec('BEGIN')
    try {
      for (const track of tracks) {
        const currentValue = track[field] || ''
        if (currentValue) {
          const newValue = currentValue.replace(matcher, replace)
          if (newValue !== currentValue) {
            await db.prepare(`UPDATE tracks SET ${field} = ? WHERE id = ? AND user_id = ?`).run(newValue, track.id, userId)
            updatedCount += 1
          }
        }
      }
      await db.exec('COMMIT')
    } catch (txErr) {
      await db.exec('ROLLBACK').catch(() => {})
      throw txErr
    }

    res.json({ message: 'Bulk replace completed', updatedCount })
  } catch (error) {
    if (error instanceof ValidationError) {
      return sendValidationError(res, error)
    }

    console.error('Bulk replace error:', error)
    res.status(500).json({ error: 'Failed to perform bulk replace' })
  }
})

// ─── Related Tracks ─────────────────────────────────────────────────────────

function parseMusicalKey(key) {
  const match = String(key || '').trim().match(/^(\d{1,2})([A-B])$/i)
  if (!match) return null
  return { number: parseInt(match[1], 10), letter: match[2].toUpperCase() }
}

function isCompatibleKey(key1, key2) {
  const k1 = parseMusicalKey(key1)
  const k2 = parseMusicalKey(key2)
  if (!k1 || !k2) return false
  if (k1.letter !== k2.letter) return false
  const diff = Math.abs(k1.number - k2.number)
  return diff === 0 || diff === 1 || diff === 11
}

router.get('/related/:trackId', async (req, res) => {
  try {
    assertUUID(req.params.trackId, 'trackId')

    const db = req.app.locals.db
    const userId = req.user.id
    const trackId = req.params.trackId

    const source = await db.prepare('SELECT * FROM tracks WHERE id = ? AND user_id = ?').get(trackId, userId)
    if (!source) {
      return res.status(404).json({ error: 'Track not found' })
    }

    const tracks = await db.prepare('SELECT * FROM tracks WHERE user_id = ? AND id != ?').all(userId, trackId)

    const scored = await Promise.all(tracks.map(async (track) => {
      let score = 0
      if (source.artist && track.artist && track.artist.toLowerCase() === source.artist.toLowerCase()) {
        score += 4
      }
      if (source.key && track.key && isCompatibleKey(source.key, track.key)) {
        score += 3
      }
      if (source.bpm && track.bpm) {
        const diff = Math.abs(source.bpm - track.bpm) / source.bpm
        if (diff <= 0.05) {
          score += 2
        }
      }
      if (source.genre && track.genre && track.genre.toLowerCase() === source.genre.toLowerCase()) {
        score += 1
      }
      const audioUrl = await resolveAudioUrl(track)
      return { ...track, score, audioUrl }
    }))
    scored.sort((a, b) => b.score - a.score)

    const sourceAudio = await resolveAudioUrl(source)

    const relatedTracks = scored.filter((t) => t.score > 0)
    res.json({
      source: {
        ...source,
        audioUrl: sourceAudio,
      },
      related: relatedTracks,
      tracks: relatedTracks, // legacy key for frontend compatibility
    })
  } catch (error) {
    if (error instanceof ValidationError) {
      return sendValidationError(res, error)
    }

    console.error('Related tracks error:', error)
    res.status(500).json({ error: 'Failed to get related tracks' })
  }
})

export default router
