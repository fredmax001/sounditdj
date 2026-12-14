import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import fs from 'fs-extra'
import express from 'express'
import { DatabaseSync } from 'node:sqlite'

import { authenticateToken, issueAccessToken } from '../src/security/auth.js'
import { assertSafeExternalUrl, isPrivateIpAddress, scanUploadedFile } from '../src/security/uploadSecurity.js'
import syncRouter from '../src/routes/sync.js'
import settingsRouter from '../src/routes/settings.js'
import mixesRouter from '../src/routes/mixes.js'
import authRouter from '../src/routes/auth.js'
import integrationRouter from '../src/routes/integration.js'

const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'sounditdj-phase5-'))

async function run() {
  // 1. Auth hardening: missing or invalid JWT must return 401 (no dev-user-1 bypass)
  {
    const app = express()
    app.get('/protected', authenticateToken, (req, res) => res.json({ user: req.user }))
    const server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s))
    })
    try {
      const { port } = server.address()
      const base = `http://127.0.0.1:${port}`
      const noAuth = await fetch(`${base}/protected`)
      assert.equal(noAuth.status, 401)
      const badAuth = await fetch(`${base}/protected`, { headers: { Authorization: 'Bearer invalid.token.here' } })
      assert.equal(badAuth.status, 401)

      const validToken = issueAccessToken({ id: 'user-p5-1' }, 'user')
      const okAuth = await fetch(`${base}/protected`, { headers: { Authorization: `Bearer ${validToken}` } })
      assert.equal(okAuth.status, 200)
      const json = await okAuth.json()
      assert.equal(json.user.id, 'user-p5-1')
    } finally {
      server.close()
    }
  }

  // 2. Upload security: streaming EICAR boundary detection, AIFF magic, SSRF IP/URL guards
  {
    assert.equal(isPrivateIpAddress('127.0.0.1'), true)
    assert.equal(isPrivateIpAddress('169.254.169.254'), true)
    assert.equal(isPrivateIpAddress('10.0.0.5'), true)
    assert.equal(isPrivateIpAddress('::1'), true)
    assert.equal(isPrivateIpAddress('8.8.8.8'), false)

    await assert.rejects(() => assertSafeExternalUrl('http://127.0.0.1:3001/secret'), /Blocked private IP/)
    await assert.rejects(() => assertSafeExternalUrl('http://169.254.169.254/latest/meta-data/'), /Blocked private IP/)
    await assert.rejects(() => assertSafeExternalUrl('http://localhost:3001/api'), /Blocked private or local hostname/)
    await assert.rejects(() => assertSafeExternalUrl('file:///etc/passwd'), /Only HTTP\/HTTPS/)

    // Test EICAR signature straddling the 64KB chunk boundary
    const eicar = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*'
    const boundaryFile = path.join(tmpRoot, 'chunk-eicar.mp3')
    const pad = Buffer.alloc(65536 - 10, 0x41)
    await fs.writeFile(boundaryFile, Buffer.concat([pad, Buffer.from(eicar, 'ascii'), Buffer.alloc(100, 0)]))
    const scanRes = await scanUploadedFile(boundaryFile, { allowedMagicMime: ['audio/mpeg'] })
    assert.equal(scanRes.safe, false)
    assert.match(scanRes.reason, /Malware/)
  }

  // 3. Full route checks: auth registrationsOpen guard, SSRF download proxy, sync push/pull, settings, mixes
  {
    const dbFile = path.join(tmpRoot, 'phase5.db')
    const rawDb = new DatabaseSync(dbFile)
    const dbAdapter = {
      async exec(sql) { return rawDb.exec(sql) },
      prepare(sql) {
        const stmt = rawDb.prepare(sql)
        return {
          async run(...params) {
            const res = stmt.run(...params)
            return { lastID: Number(res.lastInsertRowid || 0), changes: res.changes || 0 }
          },
          async get(...params) { return stmt.get(...params) },
          async all(...params) { return stmt.all(...params) },
        }
      },
    }
    rawDb.exec(`
      CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT UNIQUE, password TEXT, name TEXT, dj_name TEXT, bio TEXT, profile_photo TEXT, account_status TEXT, is_verified INTEGER DEFAULT 0, country TEXT, last_login_at TEXT, last_login_ip TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP);
      CREATE TABLE admin_system_settings (id TEXT PRIMARY KEY, settings TEXT NOT NULL, updated_at TEXT DEFAULT CURRENT_TIMESTAMP);
      CREATE TABLE user_settings (id TEXT PRIMARY KEY, user_id TEXT UNIQUE NOT NULL, settings TEXT NOT NULL, updated_at TEXT DEFAULT CURRENT_TIMESTAMP);
      CREATE TABLE tracks (id TEXT PRIMARY KEY, user_id TEXT, filename TEXT, original_name TEXT, path TEXT, title TEXT, artist TEXT, album TEXT, bpm REAL, key TEXT, duration REAL, artwork TEXT, file_size INTEGER, format TEXT, genre TEXT, comment TEXT, rating INTEGER DEFAULT 0, play_count INTEGER DEFAULT 0, tags TEXT, is_favorite INTEGER DEFAULT 0, last_played_at TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP);
      CREATE TABLE playlists (id TEXT PRIMARY KEY, user_id TEXT, name TEXT, description TEXT, folder_id TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP);
      CREATE TABLE playlist_folders (id TEXT PRIMARY KEY, user_id TEXT, name TEXT, parent_id TEXT);
      CREATE TABLE dj_mixes (id TEXT PRIMARY KEY, user_id TEXT, title TEXT, artist TEXT, description TEXT, file_path TEXT, duration REAL, genre TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
    `)
    await syncRouter.ensureSchema(dbAdapter)

    rawDb.prepare('INSERT INTO admin_system_settings (id, settings) VALUES (?, ?)')
      .run('sys-1', JSON.stringify({ platform: { registrationsOpen: false, maintenanceMode: false } }))

    const app = express()
    app.use(express.json())
    app.locals.db = dbAdapter
    app.use('/api/auth', authRouter)
    app.use('/api/sync', authenticateToken, syncRouter)
    app.use('/api/settings', authenticateToken, settingsRouter)
    app.use('/api/mixes', authenticateToken, mixesRouter)
    app.use('/api/integration', authenticateToken, integrationRouter)

    const server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s))
    })
    try {
      const { port } = server.address()
      const base = `http://127.0.0.1:${port}`
      const tokenA = issueAccessToken({ id: 'sync-user-a' }, 'user')

      // Registration blocked by admin setting
      const regClosed = await fetch(`${base}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'new@test.com', password: 'Password123!', name: 'Test' }),
      })
      assert.equal(regClosed.status, 403)

      // SSRF blocked through /api/integration/download-file
      const ssrfRes = await fetch(`${base}/api/integration/download-file?url=${encodeURIComponent('http://169.254.169.254/latest/meta-data/')}&filename=test.mp3`, {
        headers: { Authorization: `Bearer ${tokenA}` },
      })
      assert.equal(ssrfRes.status, 400)

      // Bidirectional cloud sync push & pull + conflict policy
      rawDb.prepare('INSERT INTO users (id, email, password, name) VALUES (?, ?, ?, ?)')
        .run('sync-user-a', 'a@test.com', 'hash', 'DJ A')
      const push1 = await fetch(`${base}/api/sync/push`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokenA}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          conflictPolicy: 'newest',
          tracks: [{ id: 'tr-1', title: 'Sync Track', artist: 'DJ A', bpm: 125, path: '/Music/sync.mp3', updated_at: '2026-11-27T10:00:00.000Z' }],
          playlists: [{ id: 'pl-1', name: 'Club Night' }],
        }),
      })
      assert.equal(push1.status, 200)
      const push1Json = await push1.json()
      assert.equal(push1Json.stats.inserted, 1)
      assert.equal(push1Json.revision, 1)

      // Older client edit skipped under 'newest' policy
      const pushOld = await fetch(`${base}/api/sync/push`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokenA}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          conflictPolicy: 'newest',
          tracks: [{ id: 'tr-1', title: 'Stale Title', updated_at: '2025-01-01T00:00:00.000Z' }],
        }),
      })
      const pushOldJson = await pushOld.json()
      assert.equal(pushOldJson.stats.skipped, 1)
      assert.equal(pushOldJson.conflicts.length, 1)

      const pullRes = await fetch(`${base}/api/sync/pull`, {
        headers: { Authorization: `Bearer ${tokenA}` },
      })
      const pullJson = await pullRes.json()
      assert.equal(pullJson.tracks[0].title, 'Sync Track')

      // Settings backup & support ticket
      const bkpRes = await fetch(`${base}/api/settings/export-backup`, {
        headers: { Authorization: `Bearer ${tokenA}` },
      })
      const bkpJson = await bkpRes.json()
      assert.equal(bkpJson.backup.tracks.length, 1)

      const supRes = await fetch(`${base}/api/settings/support`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokenA}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ subject: 'Audio test', message: 'Everything works cleanly.' }),
      })
      assert.equal(supRes.status, 201)

      // Mixes play, like, RSS & ownership delete
      const mixUuid = '22222222-2222-4222-8222-222222222222'
      rawDb.prepare('INSERT INTO dj_mixes (id, user_id, title, artist, file_path, duration) VALUES (?, ?, ?, ?, ?, ?)')
        .run(mixUuid, 'sync-user-a', 'Sunset Mix', 'DJ A', '/uploads/mixes_public/m1.mp3', 3600)
      const likeRes = await fetch(`${base}/api/mixes/${mixUuid}/like`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokenA}` },
      })
      assert.equal((await likeRes.json()).likes, 1)
      const rssRes = await fetch(`${base}/api/mixes/rss`, {
        headers: { Authorization: `Bearer ${tokenA}` },
      })
      assert.match(await rssRes.text(), /<title>Sunset Mix<\/title>/)

      // Another user cannot delete sync-user-a's mix
      const tokenB = issueAccessToken({ id: 'sync-user-b' }, 'user')
      const delForbidden = await fetch(`${base}/api/mixes/${mixUuid}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${tokenB}` },
      })
      assert.equal(delForbidden.status, 404)
      const delOwner = await fetch(`${base}/api/mixes/${mixUuid}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${tokenA}` },
      })
      assert.equal(delOwner.status, 200)
    } finally {
      server.close()
      rawDb.close()
    }
  }

  console.log('phase5-cloud-security-hardening.test: ok')
}

try {
  await run()
} finally {
  await fs.remove(tmpRoot).catch(() => {})
}
