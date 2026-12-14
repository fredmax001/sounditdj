import express from 'express'
import multer from 'multer'
import { v4 as uuidv4 } from 'uuid'
import path from 'path'
import fs from 'fs-extra'
import { fileURLToPath } from 'url'
import musicMetadata from 'music-metadata'

import { createFileFilter, createUploadScanner } from '../security/uploadSecurity.js'
import { ValidationError, assertUUID, sendValidationError } from '../security/validation.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

const router = express.Router()

const AUDIO_MIME_TYPES = ['audio/mpeg', 'audio/wav', 'audio/flac', 'audio/aac', 'audio/ogg', 'audio/x-m4a', 'audio/mp4']
const AUDIO_EXTENSIONS = ['.mp3', '.wav', '.flac', '.aac', '.ogg', '.m4a']

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const uploadsDir = path.join(__dirname, '../../uploads/mixes_public')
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

router.get('/', async (req, res) => {
  try {
    const db = req.app.locals.db
    await ensureMixColumns(db)
    const mixes = await db
      .prepare(
        `SELECT m.*, u.dj_name, u.name as user_name 
         FROM dj_mixes m
         LEFT JOIN users u ON m.user_id = u.id
         WHERE COALESCE(m.status, 'published') = 'published'
         ORDER BY m.created_at DESC`
      )
      .all()
    
    res.json(mixes)
  } catch (error) {
    console.error('Failed to fetch mixes:', error)
    res.status(500).json({ error: 'Failed to fetch mixes' })
  }
})

router.post('/upload', upload.single('mix'), scanMixUpload, async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No mix file uploaded' })
    }

    const { title, genre, description } = req.body
    if (!title) {
       return res.status(400).json({ error: 'Title is required' })
    }

    const db = req.app.locals.db
    const userId = req.user.id
    const filePath = `/uploads/mixes_public/${req.file.filename}`

    // Fetch user's real name since JWT only carries { id }
    const userRow = await db.prepare('SELECT name, dj_name FROM users WHERE id = ?').get(userId)
    const artistName = userRow?.dj_name || userRow?.name || 'Unknown DJ'

    // Calculate duration
    let duration = 0
    try {
      const metadata = await musicMetadata.parseFile(req.file.path)
      duration = metadata.format.duration || 0
    } catch (e) {
      console.error('Metadata parse error', e)
    }

    const mixId = uuidv4()

    await db
      .prepare(
        `INSERT INTO dj_mixes (id, user_id, title, artist, description, file_path, duration, genre)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        mixId,
        userId,
        title,
        artistName,
        description || '',
        filePath,
        duration,
        genre || 'Electronic'
      )

    res.json({ success: true, mixId })
  } catch (error) {
    console.error('Upload error:', error)
    res.status(500).json({ error: 'Failed to upload mix' })
  }
})

async function ensureMixColumns(db) {
  for (const colSql of [
    'ALTER TABLE dj_mixes ADD COLUMN plays INTEGER DEFAULT 0',
    'ALTER TABLE dj_mixes ADD COLUMN likes INTEGER DEFAULT 0',
    "ALTER TABLE dj_mixes ADD COLUMN status TEXT DEFAULT 'published'",
  ]) {
    try {
      await db.prepare(colSql).run()
    } catch {
      // Column already exists
    }
  }
}

function xmlEsc(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

router.get('/rss', async (req, res) => {
  try {
    const db = req.app.locals.db
    const mixes = await db.prepare('SELECT * FROM dj_mixes ORDER BY created_at DESC LIMIT 50').all()
    const baseUrl = `${req.protocol}://${req.get('host')}`
    const items = mixes.map((m) => `    <item>
      <title>${xmlEsc(m.title)}</title>
      <description>${xmlEsc(m.description || `${m.artist || 'DJ Mix'} - ${m.genre || 'Electronic'}`)}</description>
      <guid isPermaLink="false">${xmlEsc(m.id)}</guid>
      <enclosure url="${xmlEsc(`${baseUrl}${m.file_path}`)}" type="audio/mpeg"/>
      <pubDate>${new Date(m.created_at || Date.now()).toUTCString()}</pubDate>
    </item>`).join('\n')

    const rss = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
  <channel>
    <title>Sound It DJ Mixes</title>
    <link>${xmlEsc(baseUrl)}</link>
    <description>DJ sets and mixes syndicated from Sound It DJ</description>
    <language>en-us</language>
${items}
  </channel>
</rss>`
    res.type('application/rss+xml').send(rss)
  } catch (error) {
    console.error('RSS feed error:', error)
    res.status(500).json({ error: 'Failed to generate RSS feed' })
  }
})

router.post('/:id/play', async (req, res) => {
  try {
    const id = req.params.id
    assertUUID(id, 'id')
    const db = req.app.locals.db
    await ensureMixColumns(db)
    await db.prepare('UPDATE dj_mixes SET plays = COALESCE(plays, 0) + 1 WHERE id = ?').run(id)
    const row = await db.prepare('SELECT plays FROM dj_mixes WHERE id = ?').get(id)
    res.json({ success: true, plays: row?.plays || 0 })
  } catch (error) {
    if (error instanceof ValidationError) return sendValidationError(res, error)
    res.status(500).json({ error: 'Failed to record play' })
  }
})

router.post('/:id/like', async (req, res) => {
  try {
    const id = req.params.id
    assertUUID(id, 'id')
    const db = req.app.locals.db
    await ensureMixColumns(db)
    await db.prepare('UPDATE dj_mixes SET likes = COALESCE(likes, 0) + 1 WHERE id = ?').run(id)
    const row = await db.prepare('SELECT likes FROM dj_mixes WHERE id = ?').get(id)
    res.json({ success: true, likes: row?.likes || 0 })
  } catch (error) {
    if (error instanceof ValidationError) return sendValidationError(res, error)
    res.status(500).json({ error: 'Failed to like mix' })
  }
})

router.delete('/:id', async (req, res) => {
  try {
    const id = req.params.id
    assertUUID(id, 'id')
    const db = req.app.locals.db
    const mix = await db.prepare('SELECT * FROM dj_mixes WHERE id = ? AND user_id = ?').get(id, req.user.id)
    if (!mix) return res.status(404).json({ error: 'Mix not found' })

    if (mix.file_path && mix.file_path.startsWith('/uploads/mixes_public/')) {
      const absPath = path.join(__dirname, '../..', mix.file_path.replace(/^\/+/, ''))
      await fs.remove(absPath).catch(() => {})
    }
    await db.prepare('DELETE FROM dj_mixes WHERE id = ? AND user_id = ?').run(id, req.user.id)
    res.json({ success: true })
  } catch (error) {
    if (error instanceof ValidationError) return sendValidationError(res, error)
    console.error('Delete mix error:', error)
    res.status(500).json({ error: 'Failed to delete mix' })
  }
})

export default router
