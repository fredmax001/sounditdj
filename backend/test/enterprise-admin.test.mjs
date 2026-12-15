import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import crypto from 'crypto'
import fs from 'fs-extra'
import bcrypt from 'bcryptjs'
import express from 'express'
import { DatabaseSync } from 'node:sqlite'

import { ensureAdminSchema } from '../src/lib/adminSchema.js'
import adminRouter from '../src/routes/admin.js'

const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'sounditdj-admin-e2e-'))
const dbFile = path.join(tmpRoot, 'admin-e2e.db')
const rawDb = new DatabaseSync(dbFile)

const dbAdapter = {
  async exec(sql) {
    return rawDb.exec(sql)
  },
  prepare(sql) {
    const stmt = rawDb.prepare(sql)
    return {
      async run(...params) {
        const res = stmt.run(...params)
        return { lastID: Number(res.lastInsertRowid || 0), changes: res.changes || 0 }
      },
      async get(...params) {
        return stmt.get(...params)
      },
      async all(...params) {
        return stmt.all(...params)
      },
    }
  },
}

rawDb.exec(`
  CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT UNIQUE, password TEXT, name TEXT, dj_name TEXT, bio TEXT, profile_photo TEXT, country TEXT, account_status TEXT DEFAULT 'active', is_verified INTEGER DEFAULT 0, email_verified INTEGER DEFAULT 0, verification_token TEXT, verification_expires_at DATETIME, welcome_email_sent INTEGER DEFAULT 0, verified_at DATETIME, last_login_ip TEXT, last_login_at DATETIME, suspended_at DATETIME, suspended_reason TEXT, role TEXT DEFAULT 'user', created_at DATETIME DEFAULT CURRENT_TIMESTAMP, updated_at DATETIME DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE tracks (id TEXT PRIMARY KEY, user_id TEXT, filename TEXT, original_name TEXT, path TEXT, title TEXT, artist TEXT, album TEXT, bpm REAL, key TEXT, duration REAL, artwork TEXT, metadata TEXT, genre TEXT, rating INTEGER DEFAULT 0, created_at DATETIME DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE playlists (id TEXT PRIMARY KEY, user_id TEXT, name TEXT, description TEXT, folder_id TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE playlist_tracks (playlist_id TEXT, track_id TEXT, position INTEGER, added_at DATETIME DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE playlist_folders (id TEXT PRIMARY KEY, user_id TEXT, parent_id TEXT, name TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE cue_points (id TEXT PRIMARY KEY, track_id TEXT, user_id TEXT, name TEXT, position REAL, color TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE analysis_results (id TEXT PRIMARY KEY, user_id TEXT, file_name TEXT, file_path TEXT, bpm REAL, key TEXT, duration REAL, tracklist TEXT, segments TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE usb_exports (id TEXT PRIMARY KEY, user_id TEXT, playlist_id TEXT, device_name TEXT, export_date DATETIME DEFAULT CURRENT_TIMESTAMP, status TEXT DEFAULT 'completed', exported_tracks INTEGER DEFAULT 0);
  CREATE TABLE visual_presets (id TEXT PRIMARY KEY, user_id TEXT, name TEXT, settings TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE user_settings (id TEXT PRIMARY KEY, user_id TEXT UNIQUE, settings TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE dj_mixes (id TEXT PRIMARY KEY, user_id TEXT, title TEXT, artist TEXT, description TEXT, file_path TEXT, duration REAL, genre TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE admin_users (id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, password TEXT NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL, account_status TEXT DEFAULT 'active', two_factor_secret TEXT NOT NULL, last_login_at DATETIME, last_login_ip TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP, updated_at DATETIME DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE admin_system_settings (id TEXT PRIMARY KEY, settings TEXT NOT NULL, updated_at DATETIME DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE library_sources (id TEXT PRIMARY KEY, user_id TEXT, format TEXT, label TEXT, path TEXT, summary TEXT, last_import_at DATETIME, created_at DATETIME DEFAULT CURRENT_TIMESTAMP, updated_at DATETIME DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE migration_jobs (id TEXT PRIMARY KEY, user_id TEXT, kind TEXT, source TEXT, target TEXT, status TEXT, stage TEXT, progress REAL, stats TEXT, report TEXT, error TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP, updated_at DATETIME DEFAULT CURRENT_TIMESTAMP, completed_at DATETIME);
  CREATE TABLE duplicate_groups (id TEXT PRIMARY KEY, user_id TEXT, category TEXT, title TEXT, artist TEXT, status TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE duplicate_locations (id TEXT PRIMARY KEY, group_id TEXT, user_id TEXT, track_id TEXT);
  CREATE TABLE quarantine_entries (id TEXT PRIMARY KEY, job_id TEXT, user_id TEXT, file_size INTEGER DEFAULT 0, status TEXT DEFAULT 'quarantined');
  CREATE TABLE sync_state (user_id TEXT PRIMARY KEY, revision INTEGER DEFAULT 0, last_synced_at DATETIME, conflict_policy TEXT);
`)

await ensureAdminSchema(dbAdapter)

const app = express()
app.use(express.json())
app.locals.db = dbAdapter
app.locals.runtime = { dbPath: dbFile, uploadsDir: tmpRoot, tempDir: tmpRoot, startedAt: Date.now() }
app.use('/api/admin', adminRouter)

const server = await new Promise((resolve) => {
  const s = app.listen(0, '127.0.0.1', () => resolve(s))
})

const { port } = server.address()
const base = `http://127.0.0.1:${port}`

async function api(urlPath, { method = 'GET', token = null, body = null } = {}) {
  const headers = {}
  if (token) headers.Authorization = `Bearer ${token}`
  if (body) headers['Content-Type'] = 'application/json'
  const res = await fetch(`${base}${urlPath}`, { method, headers, body: body ? JSON.stringify(body) : undefined })
  const text = await res.text()
  let json = null
  try { json = JSON.parse(text) } catch {}
  return { status: res.status, text, json, headers: res.headers }
}

try {
  process.env.NODE_ENV = 'production'
  process.env.JWT_SECRET = 'enterprise-admin-test-secret-2026-key'

  const superId = '11111111-1111-4111-8111-111111111111'
  const analystId = '22222222-2222-4222-8222-222222222222'
  const userId = '33333333-3333-4333-8333-333333333333'
  const passHash = await bcrypt.hash('EnterpriseAdmin#1', 10)

  rawDb.prepare('INSERT INTO admin_users (id, email, password, name, role, account_status, two_factor_secret, two_factor_enabled) VALUES (?, ?, ?, ?, ?, ?, ?, 0)')
    .run(superId, 'super@sounditdj.cloud', passHash, 'Super Admin', 'super_admin', 'active', '31323334353637383930')
  rawDb.prepare('INSERT INTO admin_users (id, email, password, name, role, account_status, two_factor_secret, two_factor_enabled) VALUES (?, ?, ?, ?, ?, ?, ?, 0)')
    .run(analystId, 'analyst@sounditdj.cloud', passHash, 'Read Only Analyst', 'analyst', 'active', '31323334353637383930')

  rawDb.prepare('INSERT INTO users (id, email, password, name, dj_name, is_verified, email_verified) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(userId, 'dj@sounditdj.cloud', 'hash', 'Fred Max', 'DJ Fred', 0, 0)
  rawDb.prepare('INSERT INTO tracks (id, user_id, filename, original_name, path, title, artist, bpm, key) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run('tr-1', userId, 'kick.mp3', 'kick.mp3', '/srv/secret/uploads/kick.mp3', 'Kick Groove', 'DJ Fred', 126, '8A')
  rawDb.prepare("INSERT INTO audio_jobs (id, user_id, track_id, job_type, target_label, status, error_message) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run('job-fail-1', userId, 'tr-1', 'waveform_extract', 'kick.mp3', 'failed', 'FFmpeg exit 1')
  rawDb.prepare('INSERT INTO support_tickets (id, user_id, subject, message, status) VALUES (?, ?, ?, ?, ?)')
    .run('tkt-1', userId, 'USB issue', 'Need help with export', 'open')

  // 1. Unauthorized blocked + wrong password rejected
  assert.equal((await api('/api/admin/dashboard')).status, 401)
  assert.equal((await api('/api/admin/login', { method: 'POST', body: { email: 'super@sounditdj.cloud', password: 'WrongPassword1' } })).status, 401)

  // 2. Super admin login & Analyst login
  const superLogin = await api('/api/admin/login', { method: 'POST', body: { email: 'super@sounditdj.cloud', password: 'EnterpriseAdmin#1' } })
  assert.equal(superLogin.status, 200)
  assert.equal(superLogin.json.requiresTwoFactor, false)
  const superToken = superLogin.json.token
  assert.ok(superToken)

  const analystLogin = await api('/api/admin/login', { method: 'POST', body: { email: 'analyst@sounditdj.cloud', password: 'EnterpriseAdmin#1' } })
  const analystToken = analystLogin.json.token

  // 3. RBAC enforcement: analyst can read dashboard & reports, cannot mutate users, billing, or settings
  assert.equal((await api('/api/admin/dashboard?range=30d', { token: analystToken })).status, 200)
  assert.equal((await api('/api/admin/billing/overview', { token: analystToken })).status, 200)
  assert.equal((await api(`/api/admin/users/${userId}/suspend`, { method: 'PUT', token: analystToken, body: { suspended: true } })).status, 403)
  assert.equal((await api('/api/admin/billing/subscriptions', { method: 'POST', token: analystToken, body: { userId, planCode: 'pro_monthly', status: 'active' } })).status, 403)
  assert.equal((await api(`/api/admin/users/${userId}/grant-lifetime`, { method: 'POST', token: analystToken, body: { notes: 'Unauthorized test' } })).status, 403)
  // Non-super-admin receives aggregate-only library stats without raw paths or track names
  const analystTracks = await api('/api/admin/library/tracks', { token: analystToken })
  assert.equal(analystTracks.status, 200)
  assert.equal(analystTracks.json.privacyMode, 'aggregate_only')
  assert.equal(analystTracks.json.total, 1)
  assert.ok(!analystTracks.text.includes('/srv/secret/uploads'))
  assert.ok(!analystTracks.text.includes('Kick Groove'))

  // 4. Dashboard KPI accuracy
  const dash = await api('/api/admin/dashboard?range=7d', { token: superToken })
  assert.equal(dash.json.kpis.totalUsers, 1)
  assert.equal(dash.json.kpis.totalTracks, 1)
  assert.equal(dash.json.kpis.failedJobs, 1)
  assert.equal(dash.json.kpis.openTickets, 1)

  // 5. User verify syncs is_verified & email_verified, suspend works, detail endpoint returns real stats
  const verifyRes = await api(`/api/admin/users/${userId}/verify`, { method: 'PUT', token: superToken, body: { verified: true } })
  assert.equal(verifyRes.status, 200)
  const dbUserAfterVerify = rawDb.prepare('SELECT is_verified, email_verified FROM users WHERE id = ?').get(userId)
  assert.equal(dbUserAfterVerify.is_verified, 1)
  assert.equal(dbUserAfterVerify.email_verified, 1)

  const detailRes = await api(`/api/admin/users/${userId}`, { token: superToken })
  assert.equal(detailRes.status, 200)
  assert.equal(detailRes.json.stats.tracks, 1)

  // 6. DJ verification badge & Billing adjustment + CSV report + Jobs retry + Announcements + Tickets + Audits
  assert.equal((await api(`/api/admin/djs/${userId}/badge`, { method: 'PUT', token: superToken, body: { djVerified: true } })).status, 200)
  assert.equal((await api('/api/admin/billing/subscriptions', { method: 'POST', token: superToken, body: { userId, planCode: 'pro_monthly', status: 'active', txType: 'charge', amountCents: 1200 } })).status, 201)
  const ltRes = await api(`/api/admin/users/${userId}/grant-lifetime`, { method: 'POST', token: superToken, body: { notes: 'VIP Lifetime Test' } })
  assert.equal(ltRes.status, 201)
  assert.equal(ltRes.json?.isLifetime, true)
  assert.equal(ltRes.json?.entitlement?.isLifetime, true)
  assert.equal(ltRes.json?.entitlement?.expiresAt, null)
  const dbLtUser = rawDb.prepare('SELECT subscription_tier FROM users WHERE id = ?').get(userId)
  assert.equal(dbLtUser.subscription_tier, 'pro_lifetime')
  const dbLtSub = rawDb.prepare("SELECT status, billing_cycle, expires_at FROM user_subscriptions WHERE user_id = ? AND status = 'active'").get(userId)
  assert.equal(dbLtSub.billing_cycle, 'lifetime')
  assert.equal(dbLtSub.expires_at, null)
  assert.equal((await api('/api/admin/jobs/job-fail-1/retry', { method: 'POST', token: superToken })).status, 200)
  assert.equal((await api('/api/admin/announcements', { method: 'POST', token: superToken, body: { title: 'v1.0.0 Live', body: 'New waveform engine active', level: 'feature', targetSegment: 'all' } })).status, 201)
  assert.equal((await api('/api/admin/tickets/tkt-1', { method: 'PATCH', token: superToken, body: { status: 'resolved', priority: 'high' } })).status, 200)

  const csvRes = await api('/api/admin/reports/export?type=transactions', { token: superToken })
  assert.equal(csvRes.status, 200)
  assert.match(csvRes.text, /amount_cents/)
  assert.match(csvRes.text, /1200/)

  const auditRes = await api('/api/admin/audit-logs', { token: superToken })
  assert.equal(auditRes.status, 200)
  assert.ok(auditRes.json.total >= 5)

  // 7. Suspending an admin takes effect immediately on live requests
  assert.equal((await api(`/api/admin/team/${analystId}`, { method: 'PATCH', token: superToken, body: { accountStatus: 'suspended' } })).status, 200)
  assert.equal((await api('/api/admin/dashboard', { token: analystToken })).status, 403)

  console.log('enterprise-admin.test: ok')
} finally {
  server.close()
  rawDb.close()
  await fs.remove(tmpRoot).catch(() => {})
}
