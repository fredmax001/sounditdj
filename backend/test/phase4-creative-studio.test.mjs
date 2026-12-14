import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import fs from 'fs-extra'
import express from 'express'
import { DatabaseSync } from 'node:sqlite'

import visualizeRouter from '../src/routes/visualize.js'

const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'sounditdj-phase4-'))

async function run() {
  const dbFile = path.join(tmpRoot, 'phase4.db')
  const rawDb = new DatabaseSync(dbFile)
  const dbAdapter = {
    prepare(sql) {
      const stmt = rawDb.prepare(sql)
      return {
        async run(...params) { return stmt.run(...params) },
        async get(...params) { return stmt.get(...params) },
        async all(...params) { return stmt.all(...params) },
      }
    },
  }
  rawDb.exec(`
    CREATE TABLE visual_presets (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      settings TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
  `)

  let currentUser = { id: 'user-p4-a' }
  const app = express()
  app.use(express.json())
  app.use((req, _res, next) => {
    req.user = currentUser
    next()
  })
  app.locals.db = dbAdapter
  app.use('/api/visualize', visualizeRouter)

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s))
  })

  try {
    const { port } = server.address()
    const base = `http://127.0.0.1:${port}`

    // Create preset
    const createRes = await fetch(`${base}/api/visualize/presets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Gold Club Portrait',
        settings: { visualType: 'spectrum-pro', exportPresetId: 'instagram-reel', sensitivity: 1.4 },
      }),
    })
    assert.equal(createRes.status, 200)
    const created = await createRes.json()
    assert.equal(created.preset.name, 'Gold Club Portrait')
    assert.equal(created.preset.settings.exportPresetId, 'instagram-reel')

    // List presets for user-p4-a
    const listRes = await fetch(`${base}/api/visualize/presets`)
    assert.equal(listRes.status, 200)
    const listed = await listRes.json()
    assert.equal(listed.presets.length, 1)

    // User isolation: user-p4-b sees 0 presets
    currentUser = { id: 'user-p4-b' }
    const otherRes = await fetch(`${base}/api/visualize/presets`)
    const otherListed = await otherRes.json()
    assert.equal(otherListed.presets.length, 0)

    // Validation check on /api/visualize status bad UUID
    const badStatus = await fetch(`${base}/api/visualize/status/not-a-uuid`)
    assert.equal(badStatus.status, 400)
  } finally {
    server.close()
    rawDb.close()
  }

  console.log('phase4-creative-studio.test: ok')
}

try {
  await run()
} finally {
  await fs.remove(tmpRoot).catch(() => {})
}
