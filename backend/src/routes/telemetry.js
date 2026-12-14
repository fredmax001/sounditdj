import express from 'express'
import crypto from 'crypto'
import { v4 as uuidv4 } from 'uuid'
import { getTrustedClientIp } from '../security/logging.js'

const router = express.Router()

const BOT_UA_RE = /(bot|crawler|spider|slurp|bingpreview|headlesschrome|curl\/|wget\/|python-requests|go-http-client|uptime|pingdom|ahrefs|semrush)/i

function parseBody(req) {
  if (req.body && typeof req.body === 'object') return req.body
  if (typeof req.body === 'string' && req.body.trim()) {
    try {
      return JSON.parse(req.body)
    } catch {
      return {}
    }
  }
  return {}
}

function detectPlatform(ua = '') {
  const s = String(ua || '')
  if (/iphone|ipad|ipod/i.test(s)) return 'iOS'
  if (/android/i.test(s)) return 'Android'
  if (/macintosh|mac os x/i.test(s)) return 'macOS'
  if (/windows/i.test(s)) return 'Windows'
  if (/linux/i.test(s)) return 'Linux'
  return 'Other'
}

function makeVisitorHash(req) {
  const ip = getTrustedClientIp(req)
  const ua = String(req.headers['user-agent'] || '').slice(0, 200)
  return crypto.createHash('sha256').update(`${ip}|${ua}`).digest('hex').slice(0, 24)
}

function sanitizeText(val, maxLen = 256) {
  return String(val || '').replace(/[\r\n\t]/g, ' ').trim().slice(0, maxLen)
}

// Accept both JSON and sendBeacon text/plain payloads
router.use(express.text({ type: 'text/plain', limit: '16kb' }))

router.post('/visit', async (req, res) => {
  try {
    const ua = String(req.headers['user-agent'] || '')
    if (BOT_UA_RE.test(ua)) {
      return res.json({ recorded: false, ignored: 'bot' })
    }
    const db = req.app.locals.db
    if (!db) return res.status(503).json({ error: 'Database unavailable' })

    const body = parseBody(req)
    const rawPath = sanitizeText(body.path || '/', 200)
    const normalizedPath = rawPath.startsWith('/') ? rawPath.split('?')[0] : `/${rawPath.split('?')[0]}`
    if (normalizedPath.startsWith('/admin')) {
      return res.json({ recorded: false, ignored: 'admin' })
    }

    const referrer = sanitizeText(body.referrer || req.headers.referer || '', 300)
    const visitorHash = makeVisitorHash(req)
    const platform = detectPlatform(ua)

    await db
      .prepare(
        `INSERT INTO site_visits (id, visitor_hash, path, referrer, user_agent, platform)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(uuidv4(), visitorHash, normalizedPath, referrer || null, ua.slice(0, 300), platform)

    return res.json({ recorded: true })
  } catch (error) {
    console.error('Telemetry visit error:', error.message)
    return res.status(200).json({ recorded: false })
  }
})

router.post('/download', async (req, res) => {
  try {
    const db = req.app.locals.db
    if (!db) return res.status(503).json({ error: 'Database unavailable' })

    const body = parseBody(req)
    const filename = sanitizeText(body.filename || '', 180)
    if (!filename) {
      return res.status(400).json({ error: 'filename is required' })
    }

    let platform = sanitizeText(body.platform || '', 40).toLowerCase()
    if (!['mac-arm64', 'mac-x64', 'windows', 'linux'].includes(platform)) {
      if (/arm64/i.test(filename)) platform = 'mac-arm64'
      else if (/\.dmg$/i.test(filename)) platform = 'mac-x64'
      else if (/\.exe$/i.test(filename)) platform = 'windows'
      else platform = 'other'
    }

    const sourcePage = sanitizeText(body.sourcePage || '/', 120)
    const referrer = sanitizeText(body.referrer || req.headers.referer || '', 300)
    const ua = String(req.headers['user-agent'] || '').slice(0, 300)
    const visitorHash = makeVisitorHash(req)

    await db
      .prepare(
        `INSERT INTO app_downloads (id, visitor_hash, platform, filename, source_page, referrer, user_agent)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(uuidv4(), visitorHash, platform, filename, sourcePage, referrer || null, ua)

    return res.json({ recorded: true })
  } catch (error) {
    console.error('Telemetry download error:', error.message)
    return res.status(200).json({ recorded: false })
  }
})

export default router
