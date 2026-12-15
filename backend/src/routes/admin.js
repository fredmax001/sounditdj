import crypto from 'crypto'
import bcrypt from 'bcryptjs'
import express from 'express'
import { v4 as uuidv4 } from 'uuid'

import {
  clearLoginFailures,
  isLoginLocked,
  issueAccessToken,
  registerLoginFailure,
} from '../security/auth.js'
import {
  ADMIN_ROLES,
  ADMIN_ROLE_LABELS,
  getAdminPermissions,
  requireAdminAuth,
  requireAdminPermission,
} from '../security/admin.js'
import { getTrustedClientIp, logSecurityEvent } from '../security/logging.js'
import { authRateLimiter } from '../security/rateLimit.js'
import {
  ValidationError,
  assertEmail,
  assertEnum,
  assertOptionalString,
  assertString,
  assertUUID,
  sendValidationError,
} from '../security/validation.js'
import {
  buildDashboardData,
  buildLibraryOverview,
  buildStorageOverview,
  formatBytes,
} from '../lib/adminAnalytics.js'
import { recordAdminAudit, sanitizeFileNameOnly, toCsv } from '../lib/adminAudit.js'
import { grantAdminSubscription } from '../lib/entitlements.js'
import { isSmtpConfigured, sendVerificationEmail } from '../lib/mailer.js'

const router = express.Router()

const pendingAdminChallenges = new Map()
const CHALLENGE_TTL_MS = 5 * 60 * 1000
const DEVELOPMENT_TOTP_SECRET = '3132333435363738393031323334353637383930'

const DEFAULT_SYSTEM_SETTINGS = {
  security: {
    requireAdmin2fa: false,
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
    requestsPerMinute: 100,
  },
  support: {
    priorityQueue: true,
    incidentMode: false,
    slaTargetMinutes: 45,
  },
}

const VERIFIED_COMPATIBILITY_MATRIX = [
  { platform: 'AlphaTheta / Pioneer Rekordbox', importSupported: true, exportSupported: true, targets: 'XML, DeviceSQL USB (export.pdb + ANLZ)', verified: true },
  { platform: 'Serato DJ Pro / Lite', importSupported: true, exportSupported: true, targets: 'Crates & Subcrates Database V2', verified: true },
  { platform: 'Engine DJ (Denon / Numark)', importSupported: true, exportSupported: true, targets: 'm.db / Performance Data SQLite', verified: true },
  { platform: 'Native Instruments Traktor', importSupported: true, exportSupported: true, targets: 'collection.nml playlists & cue grids', verified: true },
  { platform: 'VirtualDJ', importSupported: true, exportSupported: true, targets: 'database.xml & M3U playlists', verified: true },
  { platform: 'Algoriddim djay Pro / iTunes / M3U', importSupported: true, exportSupported: true, targets: 'Library XML & standard M3U/M3U8', verified: true },
]

function cleanupExpiredChallenges() {
  const now = Date.now()
  for (const [k, v] of pendingAdminChallenges.entries()) {
    if (v.expiresAt <= now) pendingAdminChallenges.delete(k)
  }
}

function cloneDefaultSettings() {
  return JSON.parse(JSON.stringify(DEFAULT_SYSTEM_SETTINGS))
}

function hotp(secretHex, counter) {
  const rawSecret = String(secretHex || '').trim()
  const normalizedSecret = rawSecret || (process.env.NODE_ENV === 'production' ? '' : DEVELOPMENT_TOTP_SECRET)
  if (!normalizedSecret) return ''
  const key = Buffer.from(normalizedSecret, 'hex')
  const counterBuffer = Buffer.alloc(8)
  counterBuffer.writeBigUInt64BE(BigInt(counter))
  const digest = crypto.createHmac('sha1', key).update(counterBuffer).digest()
  const offset = digest[digest.length - 1] & 0x0f
  const binaryCode = (
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff)
  )
  return String(binaryCode % 1_000_000).padStart(6, '0')
}

function generateTotpCode(secretHex, stepOffset = 0) {
  const counter = Math.floor(Date.now() / 30000) + stepOffset
  return hotp(secretHex, counter)
}

function verifyTotpCode(secretHex, submittedCode) {
  const sanitized = String(submittedCode || '').replace(/\D/g, '')
  if (sanitized.length !== 6) return false
  const submittedBuf = Buffer.from(sanitized, 'utf8')
  for (let offset = -1; offset <= 1; offset += 1) {
    const expected = generateTotpCode(secretHex, offset)
    if (expected.length === 6 && crypto.timingSafeEqual(Buffer.from(expected, 'utf8'), submittedBuf)) {
      return true
    }
  }
  return false
}

function base32Encode(hexString) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  const buf = Buffer.from(hexString, 'hex')
  let bits = 0
  let value = 0
  let output = ''
  for (const byte of buf) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      output += alphabet[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) output += alphabet[(value << (5 - bits)) & 31]
  return output
}

function normalizeSystemSettings(payload = {}, currentSettings = cloneDefaultSettings()) {
  const next = cloneDefaultSettings()
  next.security.requireAdmin2fa = typeof payload?.security?.requireAdmin2fa === 'boolean'
    ? payload.security.requireAdmin2fa
    : currentSettings.security.requireAdmin2fa
  next.security.ipMonitoring = typeof payload?.security?.ipMonitoring === 'boolean'
    ? payload.security.ipMonitoring
    : currentSettings.security.ipMonitoring
  next.security.sessionTimeoutMinutes = Number.isFinite(Number(payload?.security?.sessionTimeoutMinutes))
    ? Math.min(Math.max(Number(payload.security.sessionTimeoutMinutes), 5), 240)
    : currentSettings.security.sessionTimeoutMinutes

  next.platform.registrationsOpen = typeof payload?.platform?.registrationsOpen === 'boolean'
    ? payload.platform.registrationsOpen
    : currentSettings.platform.registrationsOpen
  next.platform.maintenanceMode = typeof payload?.platform?.maintenanceMode === 'boolean'
    ? payload.platform.maintenanceMode
    : currentSettings.platform.maintenanceMode
  next.platform.releaseChannel = ['stable', 'canary'].includes(payload?.platform?.releaseChannel)
    ? payload.platform.releaseChannel
    : currentSettings.platform.releaseChannel

  next.api.publicApiEnabled = typeof payload?.api?.publicApiEnabled === 'boolean'
    ? payload.api.publicApiEnabled
    : currentSettings.api.publicApiEnabled
  next.api.webhookDelivery = typeof payload?.api?.webhookDelivery === 'boolean'
    ? payload.api.webhookDelivery
    : currentSettings.api.webhookDelivery
  next.api.requestsPerMinute = Number.isFinite(Number(payload?.api?.requestsPerMinute))
    ? Math.min(Math.max(Number(payload.api.requestsPerMinute), 20), 1000)
    : currentSettings.api.requestsPerMinute

  next.support.priorityQueue = typeof payload?.support?.priorityQueue === 'boolean'
    ? payload.support.priorityQueue
    : currentSettings.support.priorityQueue
  next.support.incidentMode = typeof payload?.support?.incidentMode === 'boolean'
    ? payload.support.incidentMode
    : currentSettings.support.incidentMode
  next.support.slaTargetMinutes = Number.isFinite(Number(payload?.support?.slaTargetMinutes))
    ? Math.min(Math.max(Number(payload.support.slaTargetMinutes), 5), 240)
    : currentSettings.support.slaTargetMinutes

  return next
}

async function ensureSystemSettings(db) {
  const existing = await db.prepare('SELECT id, settings FROM admin_system_settings LIMIT 1').get()
  if (existing) {
    try {
      return {
        id: existing.id,
        settings: normalizeSystemSettings(JSON.parse(existing.settings || '{}'), cloneDefaultSettings()),
      }
    } catch {
      return { id: existing.id, settings: cloneDefaultSettings() }
    }
  }
  const settingsId = uuidv4()
  const settings = cloneDefaultSettings()
  await db
    .prepare('INSERT INTO admin_system_settings (id, settings, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)')
    .run(settingsId, JSON.stringify(settings))
  return { id: settingsId, settings }
}

async function completeAdminSession(db, req, admin, ipAddress) {
  const permissions = getAdminPermissions(admin.role)
  const trustedIp = !admin.last_login_ip || admin.last_login_ip === ipAddress

  await db
    .prepare(
      `UPDATE admin_users
       SET last_login_at = CURRENT_TIMESTAMP,
           last_login_ip = ?,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    )
    .run(ipAddress, admin.id)

  await recordAdminAudit(db, req, {
    action: 'admin_login_success',
    targetType: 'admin_user',
    targetId: admin.id,
    after: { trustedIp, twoFactorEnabled: Boolean(admin.two_factor_enabled) },
    adminOverride: { id: admin.id, email: admin.email, role: admin.role },
  })

  const token = issueAccessToken(
    { id: admin.id },
    'admin',
    {
      adminId: admin.id,
      role: admin.role,
      permissions,
      email: admin.email,
      name: admin.name,
    }
  )

  return {
    token,
    admin: {
      id: admin.id,
      name: admin.name,
      email: admin.email,
      role: admin.role,
      roleLabel: ADMIN_ROLE_LABELS[admin.role] || admin.role,
      permissions,
      twoFactorEnabled: Boolean(admin.two_factor_enabled),
      lastLoginAt: new Date().toISOString(),
      currentIp: ipAddress,
      trustedIp,
    },
  }
}

// ── Authentication & 2FA ──────────────────────────────────────────────────────

router.post('/login', authRateLimiter, async (req, res) => {
  cleanupExpiredChallenges()
  try {
    const email = assertEmail(req.body.email)
    const password = assertString(req.body.password, 'password', { min: 8, max: 128 })
    const db = req.app.locals.db
    const ipAddress = getTrustedClientIp(req)
    const lockKey = `admin:${email}:${ipAddress}`
    const lockState = isLoginLocked(lockKey)
    if (lockState.locked) {
      const retryAfterSeconds = Math.ceil(lockState.retryAfterMs / 1000)
      res.setHeader('Retry-After', retryAfterSeconds)
      return res.status(423).json({
        error: 'Admin login temporarily locked due to repeated failed attempts',
        retryAfterSeconds,
      })
    }

    const admin = await db.prepare('SELECT * FROM admin_users WHERE email = ?').get(email)
    if (!admin) {
      registerLoginFailure(lockKey)
      logSecurityEvent('admin_failed_login', { email, reason: 'admin_not_found' }, req)
      return res.status(401).json({ error: 'Invalid admin credentials' })
    }
    if (admin.account_status === 'suspended') {
      logSecurityEvent('admin_failed_login', { adminId: admin.id, email, reason: 'admin_suspended' }, req)
      return res.status(403).json({ error: 'Admin account is suspended' })
    }

    const isValidPassword = await bcrypt.compare(password, admin.password)
    if (!isValidPassword) {
      const failState = registerLoginFailure(lockKey)
      logSecurityEvent('admin_failed_login', { adminId: admin.id, email, reason: 'invalid_password' }, req)
      if (failState.lockedUntil) {
        const retryAfterSeconds = Math.ceil((failState.lockedUntil - Date.now()) / 1000)
        res.setHeader('Retry-After', retryAfterSeconds)
        return res.status(423).json({
          error: 'Admin login temporarily locked due to repeated failed attempts',
          retryAfterSeconds,
        })
      }
      return res.status(401).json({ error: 'Invalid admin credentials' })
    }

    clearLoginFailures(lockKey)

    const { settings } = await ensureSystemSettings(db)
    const enforceTwoFactor = Boolean(admin.two_factor_enabled) && settings.security.requireAdmin2fa !== false

    if (!enforceTwoFactor) {
      const session = await completeAdminSession(db, req, admin, ipAddress)
      return res.json({ requiresTwoFactor: false, ...session })
    }

    const challengeToken = crypto.randomUUID()
    const expiresAt = Date.now() + CHALLENGE_TTL_MS
    pendingAdminChallenges.set(challengeToken, {
      adminId: admin.id,
      email: admin.email,
      role: admin.role,
      ipAddress,
      expiresAt,
    })

    logSecurityEvent('admin_password_verified', { adminId: admin.id, email, role: admin.role }, req)

    return res.json({
      requiresTwoFactor: true,
      challengeToken,
      expiresAt: new Date(expiresAt).toISOString(),
      admin: {
        name: admin.name,
        email: admin.email,
        role: admin.role,
        roleLabel: ADMIN_ROLE_LABELS[admin.role] || admin.role,
      },
      ipMonitoring: {
        currentIp: ipAddress,
        lastIp: admin.last_login_ip || null,
        trusted: !admin.last_login_ip || admin.last_login_ip === ipAddress,
      },
      developmentCode: process.env.NODE_ENV === 'production'
        ? undefined
        : generateTotpCode(admin.two_factor_secret || DEVELOPMENT_TOTP_SECRET),
    })
  } catch (error) {
    if (error instanceof ValidationError) return sendValidationError(res, error)
    console.error('Admin login error:', error)
    return res.status(500).json({ error: 'Failed to login as admin' })
  }
})

router.post('/verify-2fa', authRateLimiter, async (req, res) => {
  cleanupExpiredChallenges()
  try {
    const challengeToken = assertString(req.body.challengeToken, 'challengeToken', { min: 8, max: 200 })
    const code = assertString(req.body.code, 'code', { min: 6, max: 6 })
    const challenge = pendingAdminChallenges.get(challengeToken)

    if (!challenge || challenge.expiresAt <= Date.now()) {
      pendingAdminChallenges.delete(challengeToken)
      return res.status(401).json({ error: '2FA challenge expired. Please login again.' })
    }

    const ipAddress = getTrustedClientIp(req)
    if (challenge.ipAddress !== ipAddress) {
      pendingAdminChallenges.delete(challengeToken)
      logSecurityEvent('admin_challenge_ip_mismatch', { adminId: challenge.adminId }, req)
      return res.status(401).json({ error: 'IP changed during verification. Please login again.' })
    }

    const db = req.app.locals.db
    const admin = await db.prepare('SELECT * FROM admin_users WHERE id = ?').get(challenge.adminId)
    if (!admin) {
      pendingAdminChallenges.delete(challengeToken)
      return res.status(404).json({ error: 'Admin account not found' })
    }

    const secretHex = process.env.NODE_ENV === 'production'
      ? admin.two_factor_secret
      : (admin.two_factor_secret || DEVELOPMENT_TOTP_SECRET)
    if (!verifyTotpCode(secretHex, code)) {
      logSecurityEvent('admin_failed_2fa', { adminId: admin.id, email: admin.email }, req)
      return res.status(401).json({ error: 'Invalid verification code' })
    }

    pendingAdminChallenges.delete(challengeToken)
    const session = await completeAdminSession(db, req, admin, ipAddress)
    return res.json(session)
  } catch (error) {
    if (error instanceof ValidationError) return sendValidationError(res, error)
    console.error('Admin verify 2FA error:', error)
    return res.status(500).json({ error: 'Failed to verify admin code' })
  }
})

router.get('/profile', requireAdminAuth, async (req, res) => {
  try {
    const db = req.app.locals.db
    const admin = await db
      .prepare('SELECT id, name, email, role, two_factor_enabled, last_login_at, last_login_ip, created_at FROM admin_users WHERE id = ?')
      .get(req.admin.id)

    if (!admin) return res.status(404).json({ error: 'Admin not found' })

    return res.json({
      admin: {
        id: admin.id,
        name: admin.name,
        email: admin.email,
        role: admin.role,
        roleLabel: ADMIN_ROLE_LABELS[admin.role] || admin.role,
        permissions: req.admin.permissions,
        twoFactorEnabled: Boolean(admin.two_factor_enabled),
        lastLoginAt: admin.last_login_at,
        lastLoginIp: admin.last_login_ip,
        currentIp: getTrustedClientIp(req),
        createdAt: admin.created_at,
      },
    })
  } catch (error) {
    console.error('Admin profile error:', error)
    return res.status(500).json({ error: 'Failed to load admin profile' })
  }
})

router.post('/2fa/setup', requireAdminAuth, async (req, res) => {
  try {
    const secretHex = crypto.randomBytes(20).toString('hex')
    const db = req.app.locals.db
    await db
      .prepare('UPDATE admin_users SET two_factor_secret = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
      .run(secretHex, req.admin.id)

    const base32 = base32Encode(secretHex)
    const otpauthUrl = `otpauth://totp/SoundItDJ:${encodeURIComponent(req.admin.email)}?secret=${base32}&issuer=SoundItDJ`
    return res.json({ secretBase32: base32, otpauthUrl })
  } catch (error) {
    console.error('Admin 2FA setup error:', error)
    return res.status(500).json({ error: 'Failed to generate 2FA secret' })
  }
})

router.post('/2fa/enable', requireAdminAuth, async (req, res) => {
  try {
    const code = assertString(req.body.code, 'code', { min: 6, max: 6 })
    const db = req.app.locals.db
    const admin = await db.prepare('SELECT id, two_factor_secret FROM admin_users WHERE id = ?').get(req.admin.id)
    if (!admin || !verifyTotpCode(admin.two_factor_secret, code)) {
      return res.status(400).json({ error: 'Invalid 6-digit authenticator code' })
    }
    await db.prepare('UPDATE admin_users SET two_factor_enabled = 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(req.admin.id)
    await recordAdminAudit(db, req, { action: 'admin_2fa_enabled', targetType: 'admin_user', targetId: req.admin.id })
    return res.json({ success: true, twoFactorEnabled: true })
  } catch (error) {
    if (error instanceof ValidationError) return sendValidationError(res, error)
    return res.status(500).json({ error: 'Failed to enable 2FA' })
  }
})

router.post('/2fa/disable', requireAdminAuth, async (req, res) => {
  try {
    const db = req.app.locals.db
    await db.prepare('UPDATE admin_users SET two_factor_enabled = 0, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(req.admin.id)
    await recordAdminAudit(db, req, { action: 'admin_2fa_disabled', targetType: 'admin_user', targetId: req.admin.id })
    return res.json({ success: true, twoFactorEnabled: false })
  } catch {
    return res.status(500).json({ error: 'Failed to disable 2FA' })
  }
})

// ── Dashboard & Reports ───────────────────────────────────────────────────────

router.get('/dashboard', requireAdminAuth, requireAdminPermission('dashboard.read'), async (req, res) => {
  try {
    const range = ['24h', '7d', '30d', '1y'].includes(req.query.range) ? req.query.range : '7d'
    const payload = await buildDashboardData(req.app.locals.db, req.app.locals.runtime, range)
    return res.json(payload)
  } catch (error) {
    console.error('Admin dashboard error:', error)
    return res.status(500).json({ error: 'Failed to load admin dashboard' })
  }
})

router.get('/reports/export', requireAdminAuth, requireAdminPermission('reports.export'), async (req, res) => {
  try {
    const db = req.app.locals.db
    const type = String(req.query.type || 'users').toLowerCase()
    let csv = ''
    let filename = `sounditdj-${type}-${new Date().toISOString().slice(0, 10)}.csv`

    if (type === 'users') {
      const rows = await db
        .prepare('SELECT id, email, name, dj_name, account_status, is_verified, email_verified, subscription_tier, created_at, last_login_at FROM users ORDER BY created_at DESC LIMIT 5000')
        .all()
      csv = toCsv(['id', 'email', 'name', 'dj_name', 'account_status', 'is_verified', 'email_verified', 'subscription_tier', 'created_at', 'last_login_at'], rows)
    } else if (type === 'library-summary' || type === 'tracks') {
      const ov = await buildLibraryOverview(db)
      const summaryRows = [
        { metric: 'total_tracks', count: ov.totals.totalTracks },
        { metric: 'with_bpm', count: ov.totals.withBpm },
        { metric: 'with_key', count: ov.totals.withKey },
        { metric: 'with_artwork', count: ov.totals.withArtwork },
        { metric: 'analyzed', count: ov.totals.analyzed },
        { metric: 'missing_bpm', count: ov.missingMetadata.bpm },
        { metric: 'missing_key', count: ov.missingMetadata.key },
        { metric: 'duplicate_groups', count: ov.duplicates.totalGroups },
      ]
      csv = toCsv(['metric', 'count'], summaryRows)
    } else if (type === 'transactions') {
      const rows = await db
        .prepare('SELECT id, user_id, amount_cents, currency, tx_type, status, reference, notes, created_at FROM billing_transactions ORDER BY created_at DESC LIMIT 5000')
        .all()
      csv = toCsv(['id', 'user_id', 'amount_cents', 'currency', 'tx_type', 'status', 'reference', 'notes', 'created_at'], rows)
    } else if (type === 'audit') {
      const rows = await db
        .prepare('SELECT id, admin_email, admin_role, action, target_type, target_id, ip_address, result, created_at FROM admin_audit_logs ORDER BY created_at DESC LIMIT 5000')
        .all()
      csv = toCsv(['id', 'admin_email', 'admin_role', 'action', 'target_type', 'target_id', 'ip_address', 'result', 'created_at'], rows)
    } else {
      return res.status(400).json({ error: 'Invalid report type' })
    }

    await recordAdminAudit(db, req, { action: 'admin_report_exported', targetType: 'report', targetId: type })
    res.setHeader('Content-Type', 'text/csv; charset=utf-8')
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`)
    return res.send(csv)
  } catch (error) {
    console.error('Export report error:', error)
    return res.status(500).json({ error: 'Failed to export report' })
  }
})

// ── User Management ───────────────────────────────────────────────────────────

router.get('/users', requireAdminAuth, requireAdminPermission('users.read'), async (req, res) => {
  try {
    const db = req.app.locals.db
    const search = assertOptionalString(req.query.search, 'search', { max: 80 })
    const status = String(req.query.status || 'all').toLowerCase()
    const verified = String(req.query.verified || 'all').toLowerCase()
    const subscription = String(req.query.subscription || 'all').toLowerCase()
    const page = Math.max(1, Number(req.query.page || 1))
    const limit = Math.min(100, Math.max(5, Number(req.query.limit || 25)))
    const offset = (page - 1) * limit

    const where = ['1=1']
    const params = []

    if (search) {
      const like = `%${search.toLowerCase()}%`
      where.push("(lower(u.email) LIKE ? OR lower(COALESCE(u.name, '')) LIKE ? OR lower(COALESCE(u.dj_name, '')) LIKE ? OR lower(u.id) LIKE ?)")
      params.push(like, like, like, like)
    }
    if (status === 'active' || status === 'suspended') {
      where.push("COALESCE(u.account_status, 'active') = ?")
      params.push(status)
    }
    if (verified === 'verified') {
      where.push('(u.is_verified = 1 OR u.email_verified = 1)')
    } else if (verified === 'unverified') {
      where.push('(COALESCE(u.is_verified, 0) = 0 AND COALESCE(u.email_verified, 0) = 0)')
    }
    if (subscription !== 'all') {
      where.push("COALESCE(u.subscription_tier, 'free') = ?")
      params.push(subscription)
    }

    const whereSql = where.join(' AND ')
    const totalRow = await db.prepare(`SELECT COUNT(*) AS count FROM users u WHERE ${whereSql}`).get(...params)

    const rows = await db
      .prepare(
        `SELECT u.id, u.name, u.dj_name, u.email, u.country, u.account_status, u.is_verified, u.email_verified,
                u.dj_verified, u.subscription_tier, u.created_at, u.last_login_ip, u.last_login_at,
                (SELECT COUNT(*) FROM tracks t WHERE t.user_id = u.id) AS track_count,
                (SELECT COUNT(*) FROM playlists p WHERE p.user_id = u.id) AS playlist_count,
                (SELECT COUNT(*) FROM dj_mixes m WHERE m.user_id = u.id) AS mix_count
         FROM users u
         WHERE ${whereSql}
         ORDER BY u.created_at DESC
         LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset)

    return res.json({
      total: Number(totalRow?.count || 0),
      page,
      limit,
      users: rows.map((u) => ({
        id: u.id,
        name: u.name || 'Unnamed User',
        djName: u.dj_name || null,
        email: u.email,
        country: u.country || 'Unknown',
        ipAddress: u.last_login_ip || 'Unknown',
        accountStatus: u.account_status || 'active',
        isVerified: Boolean(u.is_verified || u.email_verified),
        djVerified: Boolean(u.dj_verified),
        subscriptionTier: u.subscription_tier || 'free',
        trackCount: Number(u.track_count || 0),
        playlistCount: Number(u.playlist_count || 0),
        mixCount: Number(u.mix_count || 0),
        registrationDate: u.created_at,
        lastActiveAt: u.last_login_at || null,
      })),
    })
  } catch (error) {
    if (error instanceof ValidationError) return sendValidationError(res, error)
    console.error('Admin users error:', error)
    return res.status(500).json({ error: 'Failed to load platform users' })
  }
})

router.get('/users/:id', requireAdminAuth, requireAdminPermission('users.read'), async (req, res) => {
  try {
    const userId = req.params.id
    assertUUID(userId, 'id')
    const db = req.app.locals.db

    const user = await db
      .prepare('SELECT id, email, name, dj_name, bio, profile_photo, country, account_status, is_verified, email_verified, dj_verified, subscription_tier, created_at, last_login_ip, last_login_at, suspended_at, suspended_reason FROM users WHERE id = ?')
      .get(userId)

    if (!user) return res.status(404).json({ error: 'User not found' })

    const [
      trackCount,
      playlistCount,
      mixCount,
      subscriptions,
      transactions,
      tickets,
      auditTimeline,
      syncState,
    ] = await Promise.all([
      db.prepare('SELECT COUNT(*) AS count FROM tracks WHERE user_id = ?').get(userId),
      db.prepare('SELECT COUNT(*) AS count FROM playlists WHERE user_id = ?').get(userId),
      db.prepare('SELECT COUNT(*) AS count FROM dj_mixes WHERE user_id = ?').get(userId),
      db.prepare('SELECT us.*, sp.name AS plan_name, sp.code AS plan_code FROM user_subscriptions us LEFT JOIN subscription_plans sp ON sp.id = us.plan_id WHERE us.user_id = ? ORDER BY us.started_at DESC LIMIT 10').all(userId),
      db.prepare('SELECT id, amount_cents, currency, tx_type, status, reference, notes, created_at FROM billing_transactions WHERE user_id = ? ORDER BY created_at DESC LIMIT 15').all(userId),
      db.prepare('SELECT id, subject, status, priority, created_at FROM support_tickets WHERE user_id = ? ORDER BY created_at DESC LIMIT 10').all(userId).catch(() => []),
      db.prepare('SELECT id, admin_email, action, after_json, ip_address, created_at FROM admin_audit_logs WHERE target_id = ? ORDER BY created_at DESC LIMIT 20').all(userId),
      db.prepare('SELECT revision, last_synced_at, conflict_policy FROM sync_state WHERE user_id = ?').get(userId).catch(() => null),
    ])

    return res.json({
      user: {
        ...user,
        isVerified: Boolean(user.is_verified || user.email_verified),
        djVerified: Boolean(user.dj_verified),
      },
      stats: {
        tracks: Number(trackCount?.count || 0),
        playlists: Number(playlistCount?.count || 0),
        mixes: Number(mixCount?.count || 0),
      },
      syncState,
      subscriptions,
      transactions,
      tickets,
      timeline: auditTimeline,
    })
  } catch (error) {
    if (error instanceof ValidationError) return sendValidationError(res, error)
    console.error('Get user detail error:', error)
    return res.status(500).json({ error: 'Failed to load user details' })
  }
})

router.put('/users/:id/suspend', requireAdminAuth, requireAdminPermission('users.suspend'), async (req, res) => {
  try {
    const userId = req.params.id
    assertUUID(userId, 'id')
    const db = req.app.locals.db
    const user = await db.prepare('SELECT id, email, account_status FROM users WHERE id = ?').get(userId)
    if (!user) return res.status(404).json({ error: 'User not found' })

    const suspended = typeof req.body.suspended === 'boolean' ? req.body.suspended : user.account_status !== 'suspended'
    const reason = assertOptionalString(req.body.reason, 'reason', { max: 160 })

    await db
      .prepare(
        `UPDATE users
         SET account_status = ?,
             suspended_at = CASE WHEN ? THEN CURRENT_TIMESTAMP ELSE NULL END,
             suspended_reason = CASE WHEN ? THEN ? ELSE NULL END,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`
      )
      .run(suspended ? 'suspended' : 'active', suspended ? 1 : 0, suspended ? 1 : 0, reason, userId)

    await recordAdminAudit(db, req, {
      action: suspended ? 'admin_user_suspended' : 'admin_user_reactivated',
      targetType: 'user',
      targetId: userId,
      before: { accountStatus: user.account_status },
      after: { accountStatus: suspended ? 'suspended' : 'active', reason },
    })

    return res.json({ success: true, userId, accountStatus: suspended ? 'suspended' : 'active' })
  } catch (error) {
    if (error instanceof ValidationError) return sendValidationError(res, error)
    return res.status(500).json({ error: 'Failed to update user status' })
  }
})

router.put('/users/:id/verify', requireAdminAuth, requireAdminPermission('users.verify'), async (req, res) => {
  try {
    const userId = req.params.id
    assertUUID(userId, 'id')
    const verified = typeof req.body.verified === 'boolean' ? req.body.verified : true
    const db = req.app.locals.db
    const user = await db.prepare('SELECT id, email, is_verified, email_verified FROM users WHERE id = ?').get(userId)
    if (!user) return res.status(404).json({ error: 'User not found' })

    await db
      .prepare(
        `UPDATE users
         SET is_verified = ?,
             email_verified = ?,
             verified_at = CASE WHEN ? THEN CURRENT_TIMESTAMP ELSE NULL END,
             verification_token = CASE WHEN ? THEN NULL ELSE verification_token END,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`
      )
      .run(verified ? 1 : 0, verified ? 1 : 0, verified ? 1 : 0, verified ? 1 : 0, userId)

    await recordAdminAudit(db, req, {
      action: verified ? 'admin_user_verified' : 'admin_user_unverified',
      targetType: 'user',
      targetId: userId,
      before: { isVerified: Boolean(user.is_verified || user.email_verified) },
      after: { isVerified: verified },
    })

    return res.json({ success: true, userId, isVerified: verified })
  } catch (error) {
    if (error instanceof ValidationError) return sendValidationError(res, error)
    return res.status(500).json({ error: 'Failed to update verification status' })
  }
})

router.post('/users/:id/grant-lifetime', requireAdminAuth, requireAdminPermission('billing.write'), async (req, res) => {
  try {
    const userId = req.params.id
    assertUUID(userId, 'id')
    const notes = assertOptionalString(req.body?.notes, 'notes', { max: 240 })
    const db = req.app.locals.db

    const granted = await grantAdminSubscription(db, {
      userId,
      planCode: 'pro_lifetime',
      status: 'active',
      lifetime: true,
      txType: 'adjustment',
      amountCents: 0,
      notes,
      adminId: req.admin.id,
    })

    await recordAdminAudit(db, req, {
      action: 'admin_lifetime_subscription_granted',
      targetType: 'subscription',
      targetId: granted.subscriptionId,
      before: { subscriptionTier: granted.user.subscription_tier },
      after: { userId, planCode: granted.planCode, status: 'active', isLifetime: true, notes },
    })

    return res.status(201).json({
      success: true,
      subscriptionId: granted.subscriptionId,
      planCode: granted.planCode,
      isLifetime: true,
      entitlement: granted.entitlement,
    })
  } catch (error) {
    if (error instanceof ValidationError) return sendValidationError(res, error)
    console.error('Grant lifetime subscription error:', error)
    return res.status(error.statusCode || 500).json({ error: error.message || 'Failed to grant lifetime subscription' })
  }
})

router.post('/users/:id/reset-password', requireAdminAuth, requireAdminPermission('users.reset_password'), async (req, res) => {
  try {
    const userId = req.params.id
    assertUUID(userId, 'id')
    const db = req.app.locals.db
    const user = await db.prepare('SELECT id, email, name FROM users WHERE id = ?').get(userId)
    if (!user) return res.status(404).json({ error: 'User not found' })

    const verificationToken = crypto.randomBytes(32).toString('hex')
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
    await db
      .prepare('UPDATE users SET verification_token = ?, verification_expires_at = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
      .run(verificationToken, expiresAt, userId)

    let emailSent = false
    if (isSmtpConfigured()) {
      try {
        const resMail = await sendVerificationEmail({ to: user.email, name: user.name, token: verificationToken })
        emailSent = Boolean(resMail.sent)
      } catch {
        emailSent = false
      }
    }

    await recordAdminAudit(db, req, {
      action: 'admin_user_verification_reset_dispatched',
      targetType: 'user',
      targetId: userId,
      after: { emailSent },
    })

    return res.json({
      success: true,
      emailSent,
      message: emailSent ? 'Verification link dispatched to user email.' : 'Token generated (SMTP not configured on server).',
    })
  } catch (error) {
    if (error instanceof ValidationError) return sendValidationError(res, error)
    return res.status(500).json({ error: 'Failed to initiate reset workflow' })
  }
})

router.delete('/users/:id', requireAdminAuth, requireAdminPermission('users.delete'), async (req, res) => {
  try {
    const userId = req.params.id
    assertUUID(userId, 'id')
    const db = req.app.locals.db
    const user = await db.prepare('SELECT id, email, name FROM users WHERE id = ?').get(userId)
    if (!user) return res.status(404).json({ error: 'User not found' })

    await db.prepare('DELETE FROM playlist_tracks WHERE playlist_id IN (SELECT id FROM playlists WHERE user_id = ?)').run(userId)
    await db.prepare('DELETE FROM cue_points WHERE user_id = ?').run(userId)
    await db.prepare('DELETE FROM track_loops WHERE user_id = ?').run(userId).catch(() => {})
    await db.prepare('DELETE FROM usb_exports WHERE user_id = ?').run(userId)
    await db.prepare('DELETE FROM analysis_results WHERE user_id = ?').run(userId)
    await db.prepare('DELETE FROM visual_presets WHERE user_id = ?').run(userId)
    await db.prepare('DELETE FROM user_settings WHERE user_id = ?').run(userId)
    await db.prepare('DELETE FROM user_subscriptions WHERE user_id = ?').run(userId)
    await db.prepare('DELETE FROM dj_mixes WHERE user_id = ?').run(userId)
    await db.prepare('DELETE FROM tracks WHERE user_id = ?').run(userId)
    await db.prepare('DELETE FROM playlists WHERE user_id = ?').run(userId)
    await db.prepare('DELETE FROM playlist_folders WHERE user_id = ?').run(userId)
    await db.prepare('DELETE FROM users WHERE id = ?').run(userId)

    await recordAdminAudit(db, req, {
      action: 'admin_user_deleted',
      targetType: 'user',
      targetId: userId,
      before: { email: user.email, name: user.name },
    })

    return res.json({ success: true, userId })
  } catch (error) {
    if (error instanceof ValidationError) return sendValidationError(res, error)
    console.error('Delete user error:', error)
    return res.status(500).json({ error: 'Failed to delete user' })
  }
})

// ── DJ Management & Mix Moderation ────────────────────────────────────────────

router.get('/djs', requireAdminAuth, requireAdminPermission('djs.read'), async (req, res) => {
  try {
    const db = req.app.locals.db
    const search = assertOptionalString(req.query.search, 'search', { max: 80 })
    const where = ["(COALESCE(TRIM(u.dj_name), '') != '' OR EXISTS (SELECT 1 FROM dj_mixes m WHERE m.user_id = u.id) OR u.dj_verified = 1)"]
    const params = []
    if (search) {
      const like = `%${search.toLowerCase()}%`
      where.push("(lower(COALESCE(u.dj_name, '')) LIKE ? OR lower(COALESCE(u.name, '')) LIKE ? OR lower(u.email) LIKE ?)")
      params.push(like, like, like)
    }

    const djs = await db
      .prepare(
        `SELECT u.id, u.name, u.dj_name, u.email, u.bio, u.country, u.account_status, u.is_verified, u.dj_verified, u.created_at,
                (SELECT COUNT(*) FROM dj_mixes m WHERE m.user_id = u.id) AS mix_count,
                (SELECT COALESCE(SUM(m.plays), 0) FROM dj_mixes m WHERE m.user_id = u.id) AS total_plays,
                (SELECT COUNT(*) FROM tracks t WHERE t.user_id = u.id) AS track_count
         FROM users u
         WHERE ${where.join(' AND ')}
         ORDER BY total_plays DESC, u.created_at DESC
         LIMIT 100`
      )
      .all(...params)

    return res.json({ djs })
  } catch (error) {
    if (error instanceof ValidationError) return sendValidationError(res, error)
    return res.status(500).json({ error: 'Failed to load DJs' })
  }
})

router.put('/djs/:id/badge', requireAdminAuth, requireAdminPermission('djs.manage'), async (req, res) => {
  try {
    const userId = req.params.id
    assertUUID(userId, 'id')
    const djVerified = Boolean(req.body.djVerified)
    const db = req.app.locals.db
    const user = await db.prepare('SELECT id, dj_verified FROM users WHERE id = ?').get(userId)
    if (!user) return res.status(404).json({ error: 'DJ not found' })

    await db.prepare('UPDATE users SET dj_verified = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(djVerified ? 1 : 0, userId)
    await recordAdminAudit(db, req, {
      action: djVerified ? 'admin_dj_badge_granted' : 'admin_dj_badge_revoked',
      targetType: 'dj_profile',
      targetId: userId,
      before: { djVerified: Boolean(user.dj_verified) },
      after: { djVerified },
    })
    return res.json({ success: true, userId, djVerified })
  } catch (error) {
    if (error instanceof ValidationError) return sendValidationError(res, error)
    return res.status(500).json({ error: 'Failed to update DJ badge' })
  }
})

router.get('/mixes', requireAdminAuth, requireAdminPermission('content.read'), async (req, res) => {
  try {
    const db = req.app.locals.db
    const rows = await db
      .prepare(
        `SELECT m.id, m.user_id, m.title, m.artist, m.genre, m.duration, COALESCE(m.plays, 0) AS plays, COALESCE(m.likes, 0) AS likes,
                COALESCE(m.status, 'published') AS status, m.moderation_note, m.created_at, u.email AS owner_email
         FROM dj_mixes m
         LEFT JOIN users u ON u.id = m.user_id
         ORDER BY m.created_at DESC
         LIMIT 100`
      )
      .all()
    return res.json({ mixes: rows })
  } catch {
    return res.status(500).json({ error: 'Failed to load mixes' })
  }
})

router.put('/mixes/:id/status', requireAdminAuth, requireAdminPermission('content.manage'), async (req, res) => {
  try {
    const mixId = req.params.id
    const status = assertEnum(req.body.status, 'status', ['published', 'hidden', 'flagged'])
    const note = assertOptionalString(req.body.note, 'note', { max: 200 })
    const db = req.app.locals.db
    const mix = await db.prepare('SELECT id, status FROM dj_mixes WHERE id = ?').get(mixId)
    if (!mix) return res.status(404).json({ error: 'Mix not found' })

    await db.prepare('UPDATE dj_mixes SET status = ?, moderation_note = ? WHERE id = ?').run(status, note, mixId)
    await recordAdminAudit(db, req, {
      action: 'admin_mix_moderated',
      targetType: 'dj_mix',
      targetId: mixId,
      before: { status: mix.status || 'published' },
      after: { status, note },
    })
    return res.json({ success: true, id: mixId, status })
  } catch (error) {
    if (error instanceof ValidationError) return sendValidationError(res, error)
    return res.status(500).json({ error: 'Failed to update mix status' })
  }
})

// ── Music Library & Non-Destructive Duplicate Audit ───────────────────────────

router.get('/library/overview', requireAdminAuth, requireAdminPermission('library.read'), async (req, res) => {
  try {
    const overview = await buildLibraryOverview(req.app.locals.db)
    return res.json(overview)
  } catch (error) {
    console.error('Admin library overview error:', error)
    return res.status(500).json({ error: 'Failed to load library overview' })
  }
})

router.get('/library/tracks', requireAdminAuth, requireAdminPermission('library.read'), async (req, res) => {
  try {
    const overview = await buildLibraryOverview(req.app.locals.db)
    return res.json({
      privacyMode: 'aggregate_only',
      total: overview.totals.totalTracks,
      overview,
      tracks: [],
    })
  } catch {
    return res.status(500).json({ error: 'Failed to load aggregate track telemetry' })
  }
})

router.get('/library/duplicates', requireAdminAuth, requireAdminPermission('library.read'), async (req, res) => {
  try {
    const db = req.app.locals.db
    const summaryRow = await db
      .prepare(
        `SELECT COUNT(*) AS total_groups,
                SUM(CASE WHEN status = 'resolved' THEN 1 ELSE 0 END) AS resolved_groups
         FROM duplicate_groups`
      )
      .get()
      .catch(() => ({ total_groups: 0, resolved_groups: 0 }))
    const locRow = await db.prepare('SELECT COUNT(*) AS count FROM duplicate_locations').get().catch(() => ({ count: 0 }))
    return res.json({
      totalGroups: Number(summaryRow?.total_groups || 0),
      resolvedGroups: Number(summaryRow?.resolved_groups || 0),
      unresolvedGroups: Math.max(0, Number(summaryRow?.total_groups || 0) - Number(summaryRow?.resolved_groups || 0)),
      totalCopies: Number(locRow?.count || 0),
      safetyPolicy: 'Non-destructive aggregate metrics only: User folder structures, track titles, and audio paths remain strictly private.',
    })
  } catch {
    return res.status(500).json({ error: 'Failed to load duplicate metrics' })
  }
})

// ── Audio Processing & Jobs ───────────────────────────────────────────────────

router.get('/jobs', requireAdminAuth, requireAdminPermission('jobs.read'), async (req, res) => {
  try {
    const db = req.app.locals.db
    const includePaths = req.admin.role === 'super_admin'

    const [audioJobs, migrationJobs, mixAnalyses] = await Promise.all([
      db.prepare('SELECT id, user_id, job_type, target_label, status, attempts, duration_ms, error_message, created_at, updated_at FROM audio_jobs ORDER BY created_at DESC LIMIT 50').all().catch(() => []),
      db.prepare('SELECT id, user_id, kind AS job_type, source AS target_label, status, progress, error AS error_message, created_at, completed_at FROM migration_jobs ORDER BY created_at DESC LIMIT 50').all().catch(() => []),
      db.prepare('SELECT id, user_id, file_name, bpm, key, duration, created_at FROM analysis_results ORDER BY created_at DESC LIMIT 30').all().catch(() => []),
    ])

    const combined = [
      ...audioJobs.map((j) => ({ ...j, sourceTable: 'audio_jobs' })),
      ...migrationJobs.map((j) => ({ ...j, sourceTable: 'migration_jobs' })),
      ...mixAnalyses.map((a) => ({
        id: a.id,
        user_id: a.user_id,
        job_type: 'mix_analysis',
        target_label: sanitizeFileNameOnly(a.file_name, includePaths),
        status: 'completed',
        duration_ms: a.duration ? Math.round(a.duration * 1000) : null,
        error_message: null,
        created_at: a.created_at,
        sourceTable: 'analysis_results',
      })),
    ].sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0))

    return res.json({
      jobs: combined.slice(0, 100),
      summary: {
        queued: combined.filter((j) => j.status === 'queued' || j.status === 'pending').length,
        processing: combined.filter((j) => j.status === 'processing' || j.status === 'running').length,
        completed: combined.filter((j) => j.status === 'completed').length,
        failed: combined.filter((j) => j.status === 'failed').length,
      },
    })
  } catch {
    return res.status(500).json({ error: 'Failed to load processing jobs' })
  }
})

router.post('/jobs/:id/retry', requireAdminAuth, requireAdminPermission('jobs.manage'), async (req, res) => {
  try {
    const db = req.app.locals.db
    const id = req.params.id
    const audioJob = await db.prepare('SELECT id, status FROM audio_jobs WHERE id = ?').get(id).catch(() => null)
    if (audioJob) {
      await db.prepare("UPDATE audio_jobs SET status = 'queued', attempts = attempts + 1, error_message = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(id)
    } else {
      const migJob = await db.prepare('SELECT id, status FROM migration_jobs WHERE id = ?').get(id).catch(() => null)
      if (!migJob) return res.status(404).json({ error: 'Job not found' })
      await db.prepare("UPDATE migration_jobs SET status = 'queued', error = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(id)
    }
    await recordAdminAudit(db, req, { action: 'admin_job_retried', targetType: 'job', targetId: id })
    return res.json({ success: true, id, status: 'queued' })
  } catch {
    return res.status(500).json({ error: 'Failed to retry job' })
  }
})

router.post('/jobs/:id/cancel', requireAdminAuth, requireAdminPermission('jobs.manage'), async (req, res) => {
  try {
    const db = req.app.locals.db
    const id = req.params.id
    const audioJob = await db.prepare('SELECT id FROM audio_jobs WHERE id = ?').get(id).catch(() => null)
    if (audioJob) {
      await db.prepare("UPDATE audio_jobs SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(id)
    } else {
      const migJob = await db.prepare('SELECT id FROM migration_jobs WHERE id = ?').get(id).catch(() => null)
      if (!migJob) return res.status(404).json({ error: 'Job not found' })
      await db.prepare("UPDATE migration_jobs SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(id)
    }
    await recordAdminAudit(db, req, { action: 'admin_job_cancelled', targetType: 'job', targetId: id })
    return res.json({ success: true, id, status: 'cancelled' })
  } catch {
    return res.status(500).json({ error: 'Failed to cancel job' })
  }
})

// ── Playlists, Crates & Device Compatibility ──────────────────────────────────

router.get('/playlists', requireAdminAuth, requireAdminPermission('content.read'), async (req, res) => {
  try {
    const db = req.app.locals.db
    const [plRow, folderRow, entryRow] = await Promise.all([
      db.prepare('SELECT COUNT(*) AS count FROM playlists').get(),
      db.prepare('SELECT COUNT(*) AS count FROM playlist_folders').get().catch(() => ({ count: 0 })),
      db.prepare('SELECT COUNT(*) AS count FROM playlist_tracks').get().catch(() => ({ count: 0 })),
    ])
    const totalPlaylists = Number(plRow?.count || 0)
    const totalFolders = Number(folderRow?.count || 0)
    const totalPlaylistEntries = Number(entryRow?.count || 0)
    return res.json({
      totals: {
        totalPlaylists,
        totalFolders,
        totalPlaylistEntries,
        avgTracksPerPlaylist: totalPlaylists > 0 ? Math.round((totalPlaylistEntries / totalPlaylists) * 10) / 10 : 0,
      },
    })
  } catch {
    return res.status(500).json({ error: 'Failed to load playlist totals' })
  }
})

router.get('/devices', requireAdminAuth, requireAdminPermission('devices.read'), async (req, res) => {
  try {
    const db = req.app.locals.db
    const [sourcesByFormat, usbSummary] = await Promise.all([
      db.prepare('SELECT LOWER(COALESCE(format, \'unknown\')) AS format, COUNT(*) AS count FROM library_sources GROUP BY LOWER(COALESCE(format, \'unknown\')) ORDER BY count DESC').all().catch(() => []),
      db.prepare(`
        SELECT COUNT(*) AS total,
               SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed,
               SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed,
               COALESCE(SUM(exported_tracks), 0) AS exported_tracks
        FROM usb_exports
      `).get().catch(() => ({ total: 0, completed: 0, failed: 0, exported_tracks: 0 })),
    ])
    return res.json({
      sourcesByFormat,
      usbExportsSummary: {
        total: Number(usbSummary?.total || 0),
        completed: Number(usbSummary?.completed || 0),
        failed: Number(usbSummary?.failed || 0),
        exportedTracks: Number(usbSummary?.exported_tracks || 0),
      },
      compatibility: VERIFIED_COMPATIBILITY_MATRIX,
    })
  } catch {
    return res.status(500).json({ error: 'Failed to load device summary' })
  }
})

// ── Subscriptions & Billing ───────────────────────────────────────────────────

router.get('/billing/overview', requireAdminAuth, requireAdminPermission('billing.read'), async (req, res) => {
  try {
    const db = req.app.locals.db
    const [plans, subCounts, revRow, transactions] = await Promise.all([
      db.prepare('SELECT * FROM subscription_plans ORDER BY price_cents ASC').all(),
      db.prepare(`
        SELECT
          SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) AS active,
          SUM(CASE WHEN status = 'trial' THEN 1 ELSE 0 END) AS trial,
          SUM(CASE WHEN status = 'expired' THEN 1 ELSE 0 END) AS expired,
          SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled
        FROM user_subscriptions
      `).get(),
      db.prepare(`
        SELECT
          COALESCE(SUM(CASE WHEN status = 'paid' AND tx_type != 'refund' THEN amount_cents ELSE 0 END), 0) AS gross_cents,
          COALESCE(SUM(CASE WHEN tx_type = 'refund' THEN amount_cents ELSE 0 END), 0) AS refund_cents,
          SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed_count
        FROM billing_transactions
      `).get(),
      db.prepare(`
        SELECT bt.*, u.email AS user_email
        FROM billing_transactions bt
        LEFT JOIN users u ON u.id = bt.user_id
        ORDER BY bt.created_at DESC
        LIMIT 50
      `).all(),
    ])
    return res.json({
      plans: plans.map((p) => ({
        ...p,
        features: p.features_json ? JSON.parse(p.features_json) : [],
      })),
      counts: {
        active: Number(subCounts?.active || 0),
        trial: Number(subCounts?.trial || 0),
        expired: Number(subCounts?.expired || 0),
        cancelled: Number(subCounts?.cancelled || 0),
      },
      revenue: {
        grossCents: Number(revRow?.gross_cents || 0),
        refundCents: Number(revRow?.refund_cents || 0),
        netCents: Number(revRow?.gross_cents || 0) - Number(revRow?.refund_cents || 0),
        failedPayments: Number(revRow?.failed_count || 0),
      },
      transactions,
    })
  } catch (error) {
    console.error('Billing overview error:', error)
    return res.status(500).json({ error: 'Failed to load billing overview' })
  }
})

router.get('/billing/subscriptions', requireAdminAuth, requireAdminPermission('billing.read'), async (req, res) => {
  try {
    const db = req.app.locals.db
    const subscriptions = await db
      .prepare(
        `SELECT us.*, sp.name AS plan_name, sp.code AS plan_code, sp.price_cents, u.email AS user_email, u.name AS user_name
         FROM user_subscriptions us
         LEFT JOIN subscription_plans sp ON sp.id = us.plan_id
         LEFT JOIN users u ON u.id = us.user_id
         ORDER BY us.updated_at DESC
         LIMIT 100`
      )
      .all()
    return res.json({ subscriptions })
  } catch {
    return res.status(500).json({ error: 'Failed to load subscriptions' })
  }
})

router.post('/billing/subscriptions', requireAdminAuth, requireAdminPermission('billing.write'), async (req, res) => {
  try {
    const userId = req.body.userId
    assertUUID(userId, 'userId')
    const planCode = assertString(req.body.planCode, 'planCode', { min: 2, max: 40 })
    const status = assertEnum(req.body.status || 'active', 'status', ['active', 'trial', 'expired', 'cancelled'])
    const notes = assertOptionalString(req.body.notes, 'notes', { max: 240 })
    const amountCents = Number.isFinite(Number(req.body.amountCents)) ? Math.round(Number(req.body.amountCents)) : null
    const txType = assertEnum(req.body.txType || 'adjustment', 'txType', ['charge', 'adjustment', 'refund'])
    const lifetime = Boolean(req.body.lifetime)

    const db = req.app.locals.db
    const granted = await grantAdminSubscription(db, {
      userId,
      planCode,
      status,
      lifetime,
      amountCents,
      txType,
      notes,
      adminId: req.admin.id,
    })

    await recordAdminAudit(db, req, {
      action: granted.isLifetime ? 'admin_lifetime_subscription_granted' : 'admin_subscription_updated',
      targetType: 'subscription',
      targetId: granted.subscriptionId,
      before: { subscriptionTier: granted.user.subscription_tier },
      after: {
        userId,
        planCode: granted.planCode,
        status,
        isLifetime: granted.isLifetime,
        amountCents: granted.recordedAmount,
        txType,
        notes,
      },
    })

    return res.status(201).json({
      success: true,
      subscriptionId: granted.subscriptionId,
      planCode: granted.planCode,
      status,
      isLifetime: granted.isLifetime,
      entitlement: granted.entitlement,
    })
  } catch (error) {
    if (error instanceof ValidationError) return sendValidationError(res, error)
    console.error('Update subscription error:', error)
    return res.status(error.statusCode || 500).json({ error: error.message || 'Failed to update subscription' })
  }
})

// ── Storage & Cloud ───────────────────────────────────────────────────────────

router.get('/storage', requireAdminAuth, requireAdminPermission('storage.read'), async (req, res) => {
  try {
    const overview = await buildStorageOverview(req.app.locals.db, req.app.locals.runtime)
    return res.json(overview)
  } catch (error) {
    console.error('Admin storage error:', error)
    return res.status(500).json({ error: 'Failed to load storage telemetry' })
  }
})

// ── Notifications & Support Queue ─────────────────────────────────────────────

router.get('/announcements', requireAdminAuth, requireAdminPermission('notifications.read'), async (req, res) => {
  try {
    const rows = await req.app.locals.db
      .prepare('SELECT * FROM platform_announcements ORDER BY created_at DESC LIMIT 50')
      .all()
    return res.json({ announcements: rows })
  } catch {
    return res.status(500).json({ error: 'Failed to load announcements' })
  }
})

router.post('/announcements', requireAdminAuth, requireAdminPermission('notifications.write'), async (req, res) => {
  try {
    const title = assertString(req.body.title, 'title', { min: 2, max: 120 })
    const body = assertString(req.body.body, 'body', { min: 2, max: 1000 })
    const level = assertEnum(req.body.level || 'info', 'level', ['info', 'warning', 'feature', 'maintenance'])
    const targetSegment = assertEnum(req.body.targetSegment || 'all', 'targetSegment', ['all', 'free', 'pro', 'verified_djs'])
    const db = req.app.locals.db
    const id = uuidv4()

    await db
      .prepare(
        `INSERT INTO platform_announcements (id, title, body, level, target_segment, is_active, created_by)
         VALUES (?, ?, ?, ?, ?, 1, ?)`
      )
      .run(id, title, body, level, targetSegment, req.admin.email || req.admin.id)

    await recordAdminAudit(db, req, {
      action: 'admin_announcement_created',
      targetType: 'announcement',
      targetId: id,
      after: { title, level, targetSegment },
    })

    return res.status(201).json({ success: true, id })
  } catch (error) {
    if (error instanceof ValidationError) return sendValidationError(res, error)
    return res.status(500).json({ error: 'Failed to create announcement' })
  }
})

router.patch('/announcements/:id', requireAdminAuth, requireAdminPermission('notifications.write'), async (req, res) => {
  try {
    const id = req.params.id
    const isActive = Boolean(req.body.isActive)
    const db = req.app.locals.db
    await db.prepare('UPDATE platform_announcements SET is_active = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(isActive ? 1 : 0, id)
    await recordAdminAudit(db, req, { action: 'admin_announcement_toggled', targetType: 'announcement', targetId: id, after: { isActive } })
    return res.json({ success: true, id, isActive })
  } catch {
    return res.status(500).json({ error: 'Failed to update announcement' })
  }
})

router.get('/tickets', requireAdminAuth, requireAdminPermission('support.read'), async (req, res) => {
  try {
    const rows = await req.app.locals.db
      .prepare(
        `SELECT st.*, u.email AS user_email, u.name AS user_name
         FROM support_tickets st
         LEFT JOIN users u ON u.id = st.user_id
         ORDER BY CASE WHEN st.status = 'open' THEN 0 WHEN st.status = 'in_progress' THEN 1 ELSE 2 END, st.created_at DESC
         LIMIT 100`
      )
      .all()
      .catch(() => [])
    return res.json({ tickets: rows })
  } catch {
    return res.status(500).json({ error: 'Failed to load support tickets' })
  }
})

router.patch('/tickets/:id', requireAdminAuth, requireAdminPermission('support.write'), async (req, res) => {
  try {
    const id = req.params.id
    const status = assertEnum(req.body.status || 'in_progress', 'status', ['open', 'in_progress', 'resolved', 'closed'])
    const priority = assertEnum(req.body.priority || 'normal', 'priority', ['low', 'normal', 'high', 'urgent'])
    const adminNotes = assertOptionalString(req.body.adminNotes, 'adminNotes', { max: 1000 })
    const db = req.app.locals.db

    const ticket = await db.prepare('SELECT id, status FROM support_tickets WHERE id = ?').get(id)
    if (!ticket) return res.status(404).json({ error: 'Support ticket not found' })

    await db
      .prepare('UPDATE support_tickets SET status = ?, priority = ?, admin_notes = COALESCE(?, admin_notes), assigned_admin_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
      .run(status, priority, adminNotes, req.admin.id, id)

    await recordAdminAudit(db, req, {
      action: 'admin_ticket_updated',
      targetType: 'support_ticket',
      targetId: id,
      before: { status: ticket.status },
      after: { status, priority },
    })
    return res.json({ success: true, id, status, priority })
  } catch (error) {
    if (error instanceof ValidationError) return sendValidationError(res, error)
    return res.status(500).json({ error: 'Failed to update ticket' })
  }
})

// ── Admin Team Management, System Settings & Audit Logs ───────────────────────

router.get('/team', requireAdminAuth, requireAdminPermission('team.read'), async (req, res) => {
  try {
    const admins = await req.app.locals.db
      .prepare('SELECT id, email, name, role, account_status, two_factor_enabled, last_login_at, last_login_ip, created_at FROM admin_users ORDER BY created_at ASC')
      .all()
    return res.json({
      admins: admins.map((a) => ({
        ...a,
        roleLabel: ADMIN_ROLE_LABELS[a.role] || a.role,
        twoFactorEnabled: Boolean(a.two_factor_enabled),
      })),
    })
  } catch {
    return res.status(500).json({ error: 'Failed to load admin team' })
  }
})

router.post('/team', requireAdminAuth, requireAdminPermission('team.write'), async (req, res) => {
  try {
    const email = assertEmail(req.body.email)
    const name = assertString(req.body.name, 'name', { min: 2, max: 80 })
    const role = assertEnum(req.body.role || 'support', 'role', ADMIN_ROLES)
    const password = assertString(req.body.password, 'password', { min: 8, max: 128 })
    const db = req.app.locals.db

    const existing = await db.prepare('SELECT id FROM admin_users WHERE email = ?').get(email)
    if (existing) return res.status(409).json({ error: 'An administrator with this email already exists' })

    const id = uuidv4()
    const hash = await bcrypt.hash(password, 12)
    const secretHex = crypto.randomBytes(20).toString('hex')

    await db
      .prepare(
        `INSERT INTO admin_users (id, email, password, name, role, account_status, two_factor_secret, two_factor_enabled)
         VALUES (?, ?, ?, ?, ?, 'active', ?, 0)`
      )
      .run(id, email, hash, name, role, secretHex)

    await recordAdminAudit(db, req, {
      action: 'admin_team_member_created',
      targetType: 'admin_user',
      targetId: id,
      after: { email, name, role },
    })

    return res.status(201).json({ success: true, id, email, name, role })
  } catch (error) {
    if (error instanceof ValidationError) return sendValidationError(res, error)
    return res.status(500).json({ error: 'Failed to create administrator' })
  }
})

router.patch('/team/:id', requireAdminAuth, requireAdminPermission('team.write'), async (req, res) => {
  try {
    const id = req.params.id
    assertUUID(id, 'id')
    if (id === req.admin.id && req.body.accountStatus === 'suspended') {
      return res.status(400).json({ error: 'You cannot suspend your own active super-admin session' })
    }
    const db = req.app.locals.db
    const target = await db.prepare('SELECT id, role, account_status FROM admin_users WHERE id = ?').get(id)
    if (!target) return res.status(404).json({ error: 'Administrator not found' })

    const nextRole = req.body.role ? assertEnum(req.body.role, 'role', ADMIN_ROLES) : target.role
    const nextStatus = req.body.accountStatus ? assertEnum(req.body.accountStatus, 'accountStatus', ['active', 'suspended']) : target.account_status

    await db
      .prepare('UPDATE admin_users SET role = ?, account_status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
      .run(nextRole, nextStatus, id)

    await recordAdminAudit(db, req, {
      action: 'admin_team_member_updated',
      targetType: 'admin_user',
      targetId: id,
      before: { role: target.role, accountStatus: target.account_status },
      after: { role: nextRole, accountStatus: nextStatus },
    })
    return res.json({ success: true, id, role: nextRole, accountStatus: nextStatus })
  } catch (error) {
    if (error instanceof ValidationError) return sendValidationError(res, error)
    return res.status(500).json({ error: 'Failed to update administrator' })
  }
})

router.get('/settings', requireAdminAuth, requireAdminPermission('settings.read'), async (req, res) => {
  try {
    const { settings } = await ensureSystemSettings(req.app.locals.db)
    return res.json({ settings })
  } catch {
    return res.status(500).json({ error: 'Failed to load system settings' })
  }
})

router.put('/settings', requireAdminAuth, requireAdminPermission('settings.write'), async (req, res) => {
  try {
    const db = req.app.locals.db
    const existing = await ensureSystemSettings(db)
    const nextSettings = normalizeSystemSettings(req.body, existing.settings)

    await db
      .prepare('UPDATE admin_system_settings SET settings = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
      .run(JSON.stringify(nextSettings), existing.id)

    await recordAdminAudit(db, req, {
      action: 'admin_settings_updated',
      targetType: 'system_settings',
      targetId: existing.id,
      before: existing.settings,
      after: nextSettings,
    })

    return res.json({ success: true, settings: nextSettings })
  } catch {
    return res.status(500).json({ error: 'Failed to save system settings' })
  }
})

router.get('/audit-logs', requireAdminAuth, requireAdminPermission('audit.read'), async (req, res) => {
  try {
    const db = req.app.locals.db
    const search = assertOptionalString(req.query.search, 'search', { max: 80 })
    const page = Math.max(1, Number(req.query.page || 1))
    const limit = Math.min(100, Math.max(10, Number(req.query.limit || 30)))
    const offset = (page - 1) * limit

    const where = ['1=1']
    const params = []
    if (search) {
      const like = `%${search.toLowerCase()}%`
      where.push("(lower(COALESCE(admin_email, '')) LIKE ? OR lower(action) LIKE ? OR lower(COALESCE(target_id, '')) LIKE ?)")
      params.push(like, like, like)
    }

    const totalRow = await db.prepare(`SELECT COUNT(*) AS count FROM admin_audit_logs WHERE ${where.join(' AND ')}`).get(...params)
    const logs = await db
      .prepare(`SELECT * FROM admin_audit_logs WHERE ${where.join(' AND ')} ORDER BY created_at DESC LIMIT ? OFFSET ?`)
      .all(...params, limit, offset)

    return res.json({
      total: Number(totalRow?.count || 0),
      page,
      limit,
      logs,
    })
  } catch (error) {
    if (error instanceof ValidationError) return sendValidationError(res, error)
    return res.status(500).json({ error: 'Failed to load audit logs' })
  }
})

export default router
