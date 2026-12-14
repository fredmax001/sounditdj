import assert from 'node:assert/strict'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import fs from 'fs-extra'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const backendRoot = path.resolve(__dirname, '..')
const repoRoot = path.resolve(backendRoot, '..')

const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'sounditdj-phase6-'))
const testDbPath = path.join(tmpRoot, 'phase6-prod.db')

// 1. Verify production boot fails closed when JWT_SECRET is missing/weak
{
  const failBoot = spawnSync(
    process.execPath,
    ['--input-type=module', '-e', "import './src/index.js'"],
    {
      cwd: backendRoot,
      env: {
        ...process.env,
        NODE_ENV: 'production',
        JWT_SECRET: 'ricks-dj-secret-key',
        SOUNDIT_NO_LISTEN: '1',
        SOUNDIT_DB_PATH: testDbPath,
      },
      encoding: 'utf8',
    }
  )
  assert.notEqual(failBoot.status, 0, 'Production boot must fail on weak default JWT_SECRET')
  assert.match(failBoot.stderr, /JWT_SECRET must be set to a strong value in production/)
}

// 2. Verify repository gitignore covers env files and SQLite WAL/SHM artifacts
{
  const rootIgnore = await fs.readFile(path.join(repoRoot, '.gitignore'), 'utf8')
  const backendIgnore = await fs.readFile(path.join(backendRoot, '.gitignore'), 'utf8')
  for (const pattern of ['.env', 'backend/.env', 'backend/.env.production', '*.db-wal', '*.db-shm']) {
    assert.ok(rootIgnore.includes(pattern), `Root .gitignore must ignore ${pattern}`)
  }
  for (const pattern of ['.env', '*.db', '*.db-wal', '*.db-shm']) {
    assert.ok(backendIgnore.includes(pattern), `Backend .gitignore must ignore ${pattern}`)
  }
}

// 3. Configure production environment BEFORE importing Express app
process.env.NODE_ENV = 'production'
process.env.JWT_SECRET = 'sounditdj-phase6-production-validation-secret-key-2026'
process.env.ALLOW_DEV_AUTH_BYPASS = 'true'
process.env.SOUNDIT_NO_LISTEN = '1'
process.env.SOUNDIT_DB_PATH = testDbPath

const { default: app, bootstrapDatabase } = await import('../src/index.js')
const { issueAccessToken } = await import('../src/security/auth.js')

const db = await bootstrapDatabase()

const server = http.createServer(app)
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const { port } = server.address()
const baseUrl = `http://127.0.0.1:${port}`

async function request(urlPath, { method = 'GET', token = null, body = null, forwardedProto = 'https' } = {}) {
  const headers = {}
  if (forwardedProto) headers['x-forwarded-proto'] = forwardedProto
  if (token) headers.Authorization = `Bearer ${token}`
  if (body) headers['Content-Type'] = 'application/json'
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  let json = null
  try {
    json = JSON.parse(text)
  } catch {
    json = null
  }
  return { status: res.status, headers: res.headers, text, json }
}

try {
  // Production HTTPS guard rejects insecure plain-HTTP proxy requests
  const insecureRes = await request('/api/health', { forwardedProto: null })
  assert.equal(insecureRes.status, 400)
  assert.match(insecureRes.json?.error || '', /HTTPS is required in production/)

  // Health endpoint with DB verification + security headers
  const healthRes = await request('/api/health')
  assert.equal(healthRes.status, 200)
  assert.equal(healthRes.json?.status, 'ok')
  assert.equal(healthRes.json?.database, 'ok')
  assert.equal(healthRes.json?.maintenanceMode, false)
  assert.equal(typeof healthRes.json?.uptimeSeconds, 'number')
  assert.equal(healthRes.headers.get('x-powered-by'), null)
  assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff')
  assert.ok(!healthRes.text.includes('phase6-prod.db'), 'Health check must not leak filesystem DB path')
  assert.ok(!healthRes.text.includes(process.env.JWT_SECRET), 'Health check must not leak secrets')

  // Dev auth bypass must remain disabled in NODE_ENV=production even when ALLOW_DEV_AUTH_BYPASS=true
  const unauthLib = await request('/api/library/list')
  assert.equal(unauthLib.status, 401)
  const unauthUploads = await request('/uploads/nonexistent.mp3')
  assert.equal(unauthUploads.status, 401)

  // Public auth config stays reachable without exposing secrets
  const authConfigRes = await request('/api/auth/config')
  assert.equal(authConfigRes.status, 200)
  assert.equal(typeof authConfigRes.json?.auth?.issuer, 'string')
  assert.equal(typeof authConfigRes.json?.auth?.lockout?.maxAttempts, 'number')
  assert.ok(!authConfigRes.text.includes(process.env.JWT_SECRET))

  // Authenticated full-stack route smoke checks
  const userId = 'phase6-prod-user'
  await db
    .prepare('INSERT OR IGNORE INTO users (id, email, password, name) VALUES (?, ?, ?, ?)')
    .run(userId, 'phase6@sounditdj.local', 'hash', 'Phase 6 DJ')
  const token = issueAccessToken({ id: userId, email: 'phase6@sounditdj.local', name: 'Phase 6 DJ' }, 'user')

  // Unsubscribed users are strictly blocked (402) from Export, Convert, and Tools
  const gatedRes = await request('/api/export/playlist/m3u?playlistId=00000000-0000-0000-0000-000000000000', { token })
  assert.equal(gatedRes.status, 402, 'Unsubscribed user must receive 402 on gated export route')

  // Grant 14-day trial entitlement cleanly and re-run full smoke checks
  const { grantNewUserFreeTrial } = await import('../src/lib/entitlements.js')
  await grantNewUserFreeTrial(db, userId)

  const checks = [
    { path: '/api/library/list', method: 'GET', expected: 200 },
    { path: '/api/playlist/folders', method: 'GET', expected: 200 },
    { path: '/api/visualize/presets', method: 'GET', expected: 200 },
    { path: '/api/sync/status', method: 'GET', expected: 200 },
    { path: '/api/settings', method: 'GET', expected: 200 },
    { path: '/api/mixes', method: 'GET', expected: 200 },
    { path: '/api/usb/devices', method: 'GET', expected: 200 },
    { path: '/api/transfer/formats', method: 'GET', expected: 200 },
    { path: '/api/transfer/jobs', method: 'GET', expected: 200 },
    { path: '/api/duplicates/scan', method: 'POST', body: {}, expected: 200 },
  ]
  for (const check of checks) {
    const r = await request(check.path, { method: check.method, token, body: check.body || null })
    assert.equal(r.status, check.expected, `${check.method} ${check.path} returned ${r.status}: ${r.text}`)
  }

  // CORS rejects unknown origins
  const badCors = await fetch(`${baseUrl}/api/health`, {
    headers: { 'x-forwarded-proto': 'https', Origin: 'https://evil-untrusted.example' },
  })
  assert.equal(badCors.status, 500)
  const badCorsText = await badCors.text()
  assert.ok(!badCorsText.includes('at '), 'Production error response must not expose stack traces')

  // Admin maintenance mode enforcement across non-auth/non-admin routes
  const sysRow = await db.prepare('SELECT id, settings FROM admin_system_settings LIMIT 1').get()
  const origSettings = JSON.parse(sysRow.settings)
  await db
    .prepare('UPDATE admin_system_settings SET settings = ? WHERE id = ?')
    .run(JSON.stringify({ ...origSettings, platform: { ...(origSettings.platform || {}), maintenanceMode: true } }), sysRow.id)

  const maintHealth = await request('/api/health')
  assert.equal(maintHealth.json?.status, 'maintenance')
  assert.equal(maintHealth.json?.maintenanceMode, true)

  const maintLib = await request('/api/library/list', { token })
  assert.equal(maintLib.status, 503)

  await db
    .prepare('UPDATE admin_system_settings SET settings = ? WHERE id = ?')
    .run(sysRow.settings, sysRow.id)

  console.log('phase6-production-readiness.test: ok')
} finally {
  server.closeAllConnections?.()
  server.close()
  await fs.remove(tmpRoot).catch(() => {})
}
process.exit(0)
