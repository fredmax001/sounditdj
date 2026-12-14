import './lib/loadEnv.js'
import express from 'express'
import bcrypt from 'bcryptjs'
import cors from 'cors'
import path from 'path'
import { fileURLToPath } from 'url'
import fs from 'fs-extra'
import { createRequire } from 'module'
import { v4 as uuidv4 } from 'uuid'

import adminRoutes from './routes/admin.js'
import authRoutes from './routes/auth.js'
import libraryRoutes from './routes/library.js'
import playlistRoutes from './routes/playlist.js'
import analyzeRoutes from './routes/analyze.js'
import convertRoutes from './routes/convert.js'
import visualizeRoutes from './routes/visualize.js'
import usbRoutes from './routes/usb.js'
import exportRoutes from './routes/export.js'
import importRoutes from './routes/import.js'
import integrationRoutes from './routes/integration.js'
import settingsRoutes from './routes/settings.js'
import agentRoutes from './routes/agent.js'
import mixesRoutes from './routes/mixes.js'
import transferRoutes from './routes/transfer.js'
import mediaRoutes from './routes/media.js'
import duplicateRoutes from './routes/duplicates.js'
import syncRoutes from './routes/sync.js'
import telemetryRoutes from './routes/telemetry.js'
import billingRoutes from './routes/billing.js'
import { ensureMigrationSchema } from './library/db.js'
import { ensureAdminSchema } from './lib/adminSchema.js'
import { requireActiveSubscription } from './lib/entitlements.js'

import { authenticateToken } from './security/auth.js'
import { enforceHttps, secureHeaders } from './security/hardening.js'
import { addRequestContext, getLogPaths, requestLogger } from './security/logging.js'
import {
  authRateLimiter,
  getRateLimitStatus,
  globalRateLimiter,
  integrationRateLimiter,
  uploadRateLimiter,
} from './security/rateLimit.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

const app = express()
const PORT = process.env.PORT || 3001

if (process.env.NODE_ENV === 'production' && (!process.env.JWT_SECRET || process.env.JWT_SECRET === 'ricks-dj-secret-key')) {
  throw new Error('JWT_SECRET must be set to a strong value in production')
}

app.disable('x-powered-by')
app.set('trust proxy', 1)

function normalizeOrigin(origin = '') {
  return String(origin || '').trim().replace(/\/+$/, '')
}

function getSameOriginFromRequest(req) {
  const requestHost = String(req.headers.host || '')
    .split(',')[0]
    .trim()
  if (!requestHost) {
    return null
  }

  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http')
    .split(',')[0]
    .trim()
  return normalizeOrigin(`${proto}://${requestHost}`)
}

const configuredCorsOrigins = (
  process.env.CORS_ORIGINS
    ? process.env.CORS_ORIGINS.split(',').map((origin) => origin.trim())
    : [
      'http://localhost:5173',
      'http://localhost:3001',
      'https://sounditmuzik.com',
      'https://www.sounditmuzik.com',
    ]
)
  .map((origin) => normalizeOrigin(origin))
  .filter(Boolean)

app.use(
  cors((req, callback) => {
    const requestOrigin = normalizeOrigin(req.headers.origin)
    const sameOrigin = getSameOriginFromRequest(req)
    const isAllowed = !requestOrigin
      || configuredCorsOrigins.includes(requestOrigin)
      || (sameOrigin && requestOrigin === sameOrigin)

    callback(isAllowed ? null : new Error('CORS origin denied'), {
      origin: isAllowed,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-Id'],
    })
  })
)

app.use(addRequestContext)
app.use(secureHeaders)
app.use(enforceHttps)
app.use(requestLogger)

app.use(express.json({ limit: process.env.JSON_BODY_LIMIT || '1mb' }))
app.use(express.urlencoded({ extended: true, limit: process.env.URLENCODED_BODY_LIMIT || '1mb' }))

const uploadsDir = path.join(__dirname, '../uploads')
const tempDir = path.join(__dirname, '../temp')
fs.ensureDirSync(uploadsDir)
fs.ensureDirSync(tempDir)

// Protect private uploaded media behind authentication (supports Bearer or ?token=)
app.use('/uploads', authenticateToken, express.static(uploadsDir))

// Serve packaged desktop installers safely via allowlisted extensions
const installerDistDir = path.resolve(__dirname, '../../electron/dist')
app.get('/downloads/:filename', async (req, res) => {
  const safeName = path.basename(String(req.params.filename || ''))
  if (!safeName || !/\.(dmg|exe|AppImage|zip)$/i.test(safeName)) {
    return res.status(400).json({ error: 'Invalid installer file' })
  }
  const fullPath = path.join(installerDistDir, safeName)
  if (!(await fs.pathExists(fullPath))) {
    return res.status(404).json({ error: 'Installer not found' })
  }
  return res.download(fullPath, safeName)
})

const dbPath = process.env.SOUNDIT_DB_PATH
  ? path.resolve(process.env.SOUNDIT_DB_PATH)
  : path.join(__dirname, '../database/ricks.db')
fs.ensureDirSync(path.dirname(dbPath))

const require = createRequire(import.meta.url)

function openDatabaseWrapper(targetPath) {
  try {
    const sqlite3 = require('sqlite3')
    const db = new sqlite3.Database(targetPath)
    return {
      prepare(sql) {
        return {
          get(...params) {
            return new Promise((resolve, reject) => {
              db.get(sql, params, (err, row) => {
                if (err) reject(err)
                else resolve(row)
              })
            })
          },
          run(...params) {
            return new Promise((resolve, reject) => {
              db.run(sql, params, function onRun(err) {
                if (err) reject(err)
                else resolve({ lastID: this.lastID, changes: this.changes })
              })
            })
          },
          all(...params) {
            return new Promise((resolve, reject) => {
              db.all(sql, params, (err, rows) => {
                if (err) reject(err)
                else resolve(rows)
              })
            })
          },
        }
      },
      exec(sql) {
        return new Promise((resolve, reject) => {
          db.exec(sql, (err) => {
            if (err) reject(err)
            else resolve()
          })
        })
      },
    }
  } catch (err) {
    // Fallback to Node 22 built-in node:sqlite when native sqlite3 addon has an arch mismatch
    const { DatabaseSync } = require('node:sqlite')
    const syncDb = new DatabaseSync(targetPath)
    const sanitize = (params) => params.map((p) => (p === undefined ? null : p))
    return {
      prepare(sql) {
        return {
          async get(...params) {
            return syncDb.prepare(sql).get(...sanitize(params))
          },
          async run(...params) {
            const res = syncDb.prepare(sql).run(...sanitize(params))
            return { lastID: Number(res.lastInsertRowid || 0), changes: res.changes || 0 }
          },
          async all(...params) {
            return syncDb.prepare(sql).all(...sanitize(params))
          },
        }
      },
      async exec(sql) {
        syncDb.exec(sql)
      },
    }
  }
}

const dbWrapper = openDatabaseWrapper(dbPath)

async function getTableColumns(tableName) {
  const rows = await dbWrapper.prepare(`PRAGMA table_info(${tableName})`).all()
  return rows.map((row) => row.name)
}

async function ensureColumn(tableName, columnName, definition) {
  const columns = await getTableColumns(tableName)
  if (!columns.includes(columnName)) {
    await dbWrapper.exec(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${definition}`)
  }
}

async function ensureDefaultAdmin() {
  const isProduction = process.env.NODE_ENV === 'production'
  const defaultEmail = (process.env.ADMIN_EMAIL || (isProduction ? '' : 'admin@sounditdj.com')).trim().toLowerCase()
  const defaultPassword = process.env.ADMIN_PASSWORD || (isProduction ? null : 'Admin12345!')
  const defaultName = process.env.ADMIN_NAME || 'Sound It DJ Super Admin'
  const defaultRole = process.env.ADMIN_ROLE || 'super_admin'
  const defaultTotpSecret = process.env.ADMIN_TOTP_SECRET || (isProduction ? null : '3132333435363738393031323334353637383930')

  const existingAdmin = defaultEmail
    ? await dbWrapper.prepare('SELECT id, password FROM admin_users WHERE email = ?').get(defaultEmail)
    : await dbWrapper.prepare('SELECT id, password FROM admin_users LIMIT 1').get()

  if (existingAdmin) {
    if (defaultPassword && defaultEmail) {
      const matches = await bcrypt.compare(defaultPassword, existingAdmin.password).catch(() => false)
      if (!matches) {
        const nextHash = await bcrypt.hash(defaultPassword, 12)
        await dbWrapper
          .prepare('UPDATE admin_users SET password = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
          .run(nextHash, existingAdmin.id)
        console.log(`Synchronized seeded admin credentials for ${defaultEmail}`)
      }
    }
    return
  }

  if (!defaultEmail || !defaultPassword || !defaultTotpSecret) {
    console.warn('No admin seed credentials found. Set ADMIN_EMAIL, ADMIN_PASSWORD, and ADMIN_TOTP_SECRET to create one.')
    return
  }

  const hashedPassword = await bcrypt.hash(defaultPassword, 12)

  await dbWrapper
    .prepare(
      `INSERT INTO admin_users (id, email, password, name, role, account_status, two_factor_secret, two_factor_enabled)
       VALUES (?, ?, ?, ?, ?, 'active', ?, 0)`
    )
    .run(uuidv4(), defaultEmail, hashedPassword, defaultName, defaultRole, defaultTotpSecret)

  console.log(`Seeded default admin account for ${defaultEmail}`)
}

async function ensureDefaultAdminSettings() {
  const existingSettings = await dbWrapper.prepare('SELECT id FROM admin_system_settings LIMIT 1').get()
  if (existingSettings) {
    return
  }

  const defaultSettings = {
    security: {
      requireAdmin2fa: true,
      ipMonitoring: true,
      sessionTimeoutMinutes: 30,
    },
    platform: {
      registrationsOpen: true,
      maintenanceMode: false,
      releaseChannel: 'stable',
    },
    api: {
      publicApiEnabled: true,
      webhookDelivery: true,
      requestsPerMinute: Number(process.env.RATE_LIMIT_PER_MINUTE || 100),
    },
    support: {
      priorityQueue: true,
      incidentMode: false,
      slaTargetMinutes: 45,
    },
  }

  await dbWrapper
    .prepare(
      `INSERT INTO admin_system_settings (id, settings, updated_at)
       VALUES (?, ?, CURRENT_TIMESTAMP)`
    )
    .run(uuidv4(), JSON.stringify(defaultSettings))
}

async function initDatabase() {
  await dbWrapper.exec('PRAGMA foreign_keys = ON')
  await dbWrapper.exec('PRAGMA journal_mode = WAL')
  await dbWrapper.exec('PRAGMA synchronous = NORMAL')
  await dbWrapper.exec('PRAGMA cache_size = -64000')
  await dbWrapper.exec('PRAGMA temp_store = MEMORY')

  await dbWrapper.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL,
      name TEXT,
      dj_name TEXT,
      bio TEXT,
      profile_photo TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `)

  await dbWrapper.exec(`
    CREATE TABLE IF NOT EXISTS tracks (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      filename TEXT NOT NULL,
      original_name TEXT NOT NULL,
      path TEXT NOT NULL,
      title TEXT,
      artist TEXT,
      album TEXT,
      bpm REAL,
      key TEXT,
      duration REAL,
      artwork TEXT,
      metadata TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id)
    )
  `)

  await dbWrapper.exec(`
    CREATE TABLE IF NOT EXISTS playlists (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      name TEXT NOT NULL,
      description TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id)
    )
  `)

  await dbWrapper.exec(`
    CREATE TABLE IF NOT EXISTS playlist_tracks (
      playlist_id TEXT,
      track_id TEXT,
      position INTEGER,
      added_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (playlist_id, track_id),
      FOREIGN KEY (playlist_id) REFERENCES playlists(id) ON DELETE CASCADE,
      FOREIGN KEY (track_id) REFERENCES tracks(id) ON DELETE CASCADE
    )
  `)

  await dbWrapper.exec(`
    CREATE TABLE IF NOT EXISTS cue_points (
      id TEXT PRIMARY KEY,
      track_id TEXT NOT NULL,
      user_id TEXT,
      name TEXT,
      position REAL NOT NULL,
      color TEXT DEFAULT '#EDC61E',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (track_id) REFERENCES tracks(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id)
    )
  `)

  await dbWrapper.exec(`
    CREATE TABLE IF NOT EXISTS playlist_folders (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      parent_id TEXT,
      name TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id),
      FOREIGN KEY (parent_id) REFERENCES playlist_folders(id) ON DELETE CASCADE
    )
  `)

  await dbWrapper.exec(`
    CREATE TABLE IF NOT EXISTS analysis_results (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      file_name TEXT NOT NULL,
      file_path TEXT NOT NULL,
      bpm REAL,
      key TEXT,
      duration REAL,
      tracklist TEXT,
      segments TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id)
    )
  `)

  await dbWrapper.exec(`
    CREATE TABLE IF NOT EXISTS usb_exports (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      playlist_id TEXT,
      device_name TEXT,
      export_date DATETIME DEFAULT CURRENT_TIMESTAMP,
      status TEXT DEFAULT 'pending',
      FOREIGN KEY (playlist_id) REFERENCES playlists(id),
      FOREIGN KEY (user_id) REFERENCES users(id)
    )
  `)

  await dbWrapper.exec(`
    CREATE TABLE IF NOT EXISTS visual_presets (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      name TEXT NOT NULL,
      settings TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id)
    )
  `)

  await dbWrapper.exec(`
    CREATE TABLE IF NOT EXISTS user_settings (
      id TEXT PRIMARY KEY,
      user_id TEXT UNIQUE,
      settings TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id)
    )
  `)

  await dbWrapper.exec(`
    CREATE TABLE IF NOT EXISTS dj_mixes (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      title TEXT NOT NULL,
      artist TEXT NOT NULL,
      description TEXT,
      file_path TEXT NOT NULL,
      duration REAL,
      artwork TEXT,
      genre TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id)
    )
  `)

  await ensureColumn('users', 'country', 'TEXT')
  await ensureColumn('users', 'account_status', "TEXT DEFAULT 'active'")
  await ensureColumn('users', 'is_verified', 'INTEGER DEFAULT 0')
  await ensureColumn('users', 'email_verified', 'INTEGER DEFAULT 0')
  await ensureColumn('users', 'verification_token', 'TEXT')
  await ensureColumn('users', 'verification_expires_at', 'DATETIME')
  await ensureColumn('users', 'welcome_email_sent', 'INTEGER DEFAULT 0')
  await ensureColumn('users', 'verified_at', 'DATETIME')
  await ensureColumn('users', 'last_login_ip', 'TEXT')
  await ensureColumn('users', 'last_login_at', 'DATETIME')
  await ensureColumn('users', 'suspended_at', 'DATETIME')
  await ensureColumn('users', 'suspended_reason', 'TEXT')
  // Backfill legacy pre-verification accounts that have no pending token
  await dbWrapper.exec('UPDATE users SET email_verified = 1 WHERE email_verified = 0 AND verification_token IS NULL')

  // Mixo-style track columns
  await ensureColumn('tracks', 'tags', 'TEXT')
  await ensureColumn('tracks', 'genre', 'TEXT')
  await ensureColumn('tracks', 'rating', 'INTEGER DEFAULT 0')
  await ensureColumn('tracks', 'waveform_data', 'TEXT')
  await ensureColumn('tracks', 'analyzed_at', 'DATETIME')
  await ensureColumn('tracks', 'energy', 'REAL')
  await ensureColumn('tracks', 'loudness', 'REAL')
  await ensureColumn('tracks', 'intro_end', 'REAL')
  await ensureColumn('tracks', 'outro_start', 'REAL')
  await ensureColumn('tracks', 'silence_ranges', 'TEXT')
  await ensureColumn('tracks', 'structure', 'TEXT')
  await ensureColumn('tracks', 'file_hash', 'TEXT')
  await ensureColumn('tracks', 'last_played_at', 'DATETIME')
  await ensureColumn('tracks', 'is_favorite', 'INTEGER DEFAULT 0')

  // Mixo-style playlist folders
  await ensureColumn('playlists', 'folder_id', 'TEXT')

  await dbWrapper.exec(`
    CREATE TABLE IF NOT EXISTS admin_users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL,
      account_status TEXT DEFAULT 'active',
      two_factor_secret TEXT NOT NULL,
      last_login_at DATETIME,
      last_login_ip TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `)

  await dbWrapper.exec(`
    CREATE TABLE IF NOT EXISTS admin_system_settings (
      id TEXT PRIMARY KEY,
      settings TEXT NOT NULL,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `)

  await dbWrapper.exec('CREATE INDEX IF NOT EXISTS idx_tracks_user_id ON tracks(user_id)')
  await dbWrapper.exec('CREATE INDEX IF NOT EXISTS idx_tracks_user_created ON tracks(user_id, created_at DESC)')
  await dbWrapper.exec('CREATE INDEX IF NOT EXISTS idx_playlists_user_id ON playlists(user_id)')
  await dbWrapper.exec('CREATE INDEX IF NOT EXISTS idx_playlists_folder_id ON playlists(folder_id)')
  await dbWrapper.exec('CREATE INDEX IF NOT EXISTS idx_playlist_tracks_track ON playlist_tracks(track_id)')
  await dbWrapper.exec('CREATE INDEX IF NOT EXISTS idx_cue_points_track_id ON cue_points(track_id)')
  await dbWrapper.exec('CREATE INDEX IF NOT EXISTS idx_cue_points_user_id ON cue_points(user_id)')
  await dbWrapper.exec('CREATE INDEX IF NOT EXISTS idx_analysis_user_id ON analysis_results(user_id)')
  await dbWrapper.exec('CREATE INDEX IF NOT EXISTS idx_users_account_status ON users(account_status)')
  await dbWrapper.exec('CREATE INDEX IF NOT EXISTS idx_admin_users_email ON admin_users(email)')

  await ensureAdminSchema(dbWrapper)
  await ensureDefaultAdmin()
  await ensureDefaultAdminSettings()

  console.log('Database initialized successfully')
}

app.locals.db = dbWrapper
app.locals.runtime = {
  dbPath,
  uploadsDir,
  tempDir,
  startedAt: Date.now(),
}

app.get('/api/health', async (req, res) => {
  let dbHealthy = false
  let maintenanceMode = false
  try {
    await dbWrapper.prepare('SELECT 1 AS ok').get()
    dbHealthy = true
    const sysRow = await dbWrapper.prepare('SELECT settings FROM admin_system_settings LIMIT 1').get()
    if (sysRow?.settings) {
      const parsed = JSON.parse(sysRow.settings)
      maintenanceMode = parsed?.platform?.maintenanceMode === true
    }
  } catch {
    dbHealthy = false
  }
  res.status(dbHealthy ? 200 : 503).json({
    status: dbHealthy ? (maintenanceMode ? 'maintenance' : 'ok') : 'degraded',
    database: dbHealthy ? 'ok' : 'error',
    maintenanceMode,
    uptimeSeconds: Math.floor((Date.now() - app.locals.runtime.startedAt) / 1000),
    timestamp: new Date().toISOString(),
    rateLimit: getRateLimitStatus(),
  })
})

// Enforce admin platform maintenance mode on non-admin/non-auth API routes
app.use('/api', async (req, res, next) => {
  if (req.path === '/health' || req.path.startsWith('/auth') || req.path.startsWith('/admin')) {
    return next()
  }
  try {
    const sysRow = await dbWrapper.prepare('SELECT settings FROM admin_system_settings LIMIT 1').get()
    if (sysRow?.settings) {
      const parsed = JSON.parse(sysRow.settings)
      if (parsed?.platform?.maintenanceMode === true) {
        return res.status(503).json({ error: 'Platform is temporarily in maintenance mode' })
      }
    }
  } catch {
    // non-fatal if table not initialized yet
  }
  return next()
})

app.use('/api', globalRateLimiter)
app.use('/api/telemetry', telemetryRoutes)
app.use('/api/auth', authRateLimiter, authRoutes)
app.use('/api/billing', billingRoutes)
app.use('/api/admin', adminRoutes)

// All non-auth API routes require JWT auth.
app.use('/api/library', authenticateToken, uploadRateLimiter, libraryRoutes)
app.use('/api/playlist', authenticateToken, playlistRoutes)
app.use('/api/analyze', authenticateToken, requireActiveSubscription, uploadRateLimiter, analyzeRoutes)
app.use('/api/convert', authenticateToken, requireActiveSubscription, uploadRateLimiter, convertRoutes)
app.use('/api/visualize', authenticateToken, requireActiveSubscription, uploadRateLimiter, visualizeRoutes)
app.use('/api/usb', authenticateToken, usbRoutes)
app.use('/api/export', authenticateToken, requireActiveSubscription, exportRoutes)
app.use('/api/import', authenticateToken, uploadRateLimiter, importRoutes)
app.use('/api/integration', authenticateToken, integrationRateLimiter, integrationRoutes)
app.use('/api/settings', authenticateToken, settingsRoutes)
app.use('/api/agent', authenticateToken, requireActiveSubscription, agentRoutes)
app.use('/api/mixes', authenticateToken, requireActiveSubscription, uploadRateLimiter, mixesRoutes)
app.use('/api/transfer', authenticateToken, transferRoutes)
app.use('/api/media', authenticateToken, mediaRoutes)
app.use('/api/duplicates', authenticateToken, requireActiveSubscription, duplicateRoutes)
app.use('/api/sync', authenticateToken, syncRoutes)

app.use((err, req, res, next) => {
  console.error('Error:', err)
  const statusCode = err.statusCode || 500
  res.status(statusCode).json({
    error: statusCode === 500 ? 'Internal server error' : err.message,
    requestId: req.requestId,
    stack: process.env.NODE_ENV === 'development' ? err.stack : undefined,
  })
})

const candidateDistPaths = [
  path.resolve(__dirname, '../dist'),
  path.resolve(__dirname, '../public'),
  path.resolve(__dirname, '../../frontend/dist'),
]

const distPath = candidateDistPaths.find((candidatePath) => fs.existsSync(candidatePath))

if (distPath) {
  app.use(express.static(distPath))

  app.get('/', (req, res) => {
    res.sendFile(path.join(distPath, 'index.html'))
  })

  app.get('*', (req, res) => {
    if (!req.path.startsWith('/api/') && !req.path.startsWith('/uploads/')) {
      res.sendFile(path.join(distPath, 'index.html'))
      return
    }
    res.status(404).json({ error: 'Endpoint not found', path: req.path })
  })
} else {
  app.use((req, res) => {
    res.status(404).json({ error: 'Endpoint not found', path: req.path })
  })
}

export async function bootstrapDatabase() {
  await initDatabase()
  await ensureMigrationSchema(dbWrapper)
  await syncRoutes.ensureSchema(dbWrapper)
  return dbWrapper
}

if (process.env.SOUNDIT_NO_LISTEN !== '1') {
  bootstrapDatabase()
    .then(() => {
      const logPaths = getLogPaths()
      app.listen(PORT, () => {
        console.log(`Sound It DJ Backend running on port ${PORT}`)
        console.log(`Uploads directory: ${uploadsDir}`)
        console.log(`Database: ${dbPath}`)
        console.log(`Security log: ${logPaths.securityLogPath}`)
        console.log(`Audit log: ${logPaths.auditLogPath}`)
      })
    })
    .catch((err) => {
      console.error('Failed to initialize database:', err)
      process.exit(1)
    })
}

export default app
