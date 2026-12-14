import assert from 'assert'
import http from 'http'
import os from 'os'
import path from 'path'
import fs from 'fs-extra'
import { v4 as uuidv4 } from 'uuid'

process.env.SOUNDIT_NO_LISTEN = '1'
process.env.NODE_ENV = 'development'

const { default: app, bootstrapDatabase } = await import('../src/index.js')
const { issueAccessToken } = await import('../src/security/auth.js')
const db = await bootstrapDatabase()

// Start ephemeral HTTP server for real Express integration testing
const server = http.createServer(app)
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const { port } = server.address()
const baseUrl = `http://127.0.0.1:${port}`
const testToken = issueAccessToken({ id: 'dev-user-1', email: 'dev-phase2@sounditdj.local', name: 'Dev User' }, 'user')

async function api(method, urlPath, body = null) {
  const headers = { Authorization: `Bearer ${testToken}` }
  if (body) headers['Content-Type'] = 'application/json'
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  })
  const data = await res.json()
  return { status: res.status, data }
}

const tmpDir = path.join(os.tmpdir(), `sounditdj-phase2-test-${Date.now()}`)
await fs.ensureDir(tmpDir)
const externalAudioPath = path.join(tmpDir, 'external-track (Original Mix).wav')

// Create a valid minimal 1-second 8kHz mono PCM WAV file
function createMinimalWav(filePath) {
  const sampleRate = 8000
  const numSamples = 8000
  const dataSize = numSamples * 2
  const buf = Buffer.alloc(44 + dataSize)
  buf.write('RIFF', 0)
  buf.writeUInt32LE(36 + dataSize, 4)
  buf.write('WAVE', 8)
  buf.write('fmt ', 12)
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(1, 22)
  buf.writeUInt32LE(sampleRate, 24)
  buf.writeUInt32LE(sampleRate * 2, 28)
  buf.writeUInt16LE(2, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36)
  buf.writeUInt32LE(dataSize, 40)
  for (let i = 0; i < numSamples; i += 1) {
    const val = Math.round(Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 12000)
    buf.writeInt16LE(val, 44 + i * 2)
  }
  return fs.writeFile(filePath, buf)
}

await createMinimalWav(externalAudioPath)

const userId = 'dev-user-1'
await db
  .prepare('INSERT OR IGNORE INTO users (id, email, password, name) VALUES (?, ?, ?, ?)')
  .run(userId, 'dev-phase2@sounditdj.local', 'hash', 'Dev User')

const trackId = uuidv4()
await db
  .prepare(
    `INSERT INTO tracks (id, user_id, filename, original_name, path, title, artist, album, bpm, key, duration, genre, tags, rating)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
  .run(
    trackId,
    userId,
    path.basename(externalAudioPath),
    path.basename(externalAudioPath),
    externalAudioPath,
    'Sunset Drive (Original Mix)',
    'DJ Alpha',
    'Club Cuts',
    124,
    '8A',
    1,
    'House',
    JSON.stringify(['peak-time', 'club']),
    5
  )

try {
  // 1. Verify PRAGMA foreign_keys is enabled
  const fkState = await db.prepare('PRAGMA foreign_keys').get()
  assert.equal(fkState.foreign_keys, 1, 'PRAGMA foreign_keys should be ON')

  // 2. Verify GET /api/playlist/folders is not shadowed by /:id
  const rootFolderRes = await api('POST', '/api/playlist/folders', { name: 'Root Crate' })
  assert.equal(rootFolderRes.status, 200)
  const childFolderRes = await api('POST', '/api/playlist/folders', {
    name: 'Sub Crate',
    parentId: rootFolderRes.data.folder.id,
  })
  assert.equal(childFolderRes.status, 200)
  const listFoldersRes = await api('GET', '/api/playlist/folders')
  assert.equal(listFoldersRes.status, 200)
  assert.ok(Array.isArray(listFoldersRes.data.folders) && listFoldersRes.data.folders.length >= 2)

  // Clear parentId back to null
  const clearParentRes = await api('PUT', `/api/playlist/folders/${childFolderRes.data.folder.id}`, {
    name: 'Sub Crate Promoted',
    parentId: null,
  })
  assert.equal(clearParentRes.status, 200)
  assert.equal(clearParentRes.data.folder.parent_id, null)

  // 3. Verify Playlist create, add-track (with idempotency), get by id (__dirname fix), update folderId, reorder
  const createPl = await api('POST', '/api/playlist/create', {
    name: 'Warmup Set',
    folderId: rootFolderRes.data.folder.id,
  })
  assert.equal(createPl.status, 200)
  const playlistId = createPl.data.playlist.id

  const add1 = await api('POST', '/api/playlist/add-track', { playlistId, trackId })
  assert.equal(add1.status, 200)
  const addDup = await api('POST', '/api/playlist/add-track', { playlistId, trackId })
  assert.equal(addDup.status, 200)
  assert.equal(addDup.data.alreadyPresent, true)

  const getPl = await api('GET', `/api/playlist/${playlistId}`)
  assert.equal(getPl.status, 200, `GET /api/playlist/:id failed: ${JSON.stringify(getPl.data)}`)
  assert.equal(getPl.data.playlist.tracks.length, 1)

  const updPl = await api('PUT', '/api/playlist/update', {
    id: playlistId,
    name: 'Main Room Set',
    folderId: null,
  })
  assert.equal(updPl.status, 200)
  assert.equal(updPl.data.playlist.folder_id, null)

  // 4. Verify partial PUT /api/library/update/:id preserves existing fields
  const partialUpd = await api('PUT', `/api/library/update/${trackId}`, {
    bpm: 126.5,
    key: '9A',
  })
  assert.equal(partialUpd.status, 200)
  assert.equal(partialUpd.data.track.bpm, 126.5)
  assert.equal(partialUpd.data.track.key, '9A')
  assert.equal(partialUpd.data.track.title, 'Sunset Drive (Original Mix)')
  assert.equal(partialUpd.data.track.artist, 'DJ Alpha')
  assert.equal(partialUpd.data.track.genre, 'House')
  assert.equal(partialUpd.data.track.rating, 5)

  // 5. Verify play count & history tracking
  const playRes = await api('POST', `/api/library/tracks/${trackId}/play`)
  assert.equal(playRes.status, 200)
  assert.equal(playRes.data.track.play_count, 1)
  assert.ok(playRes.data.track.last_played_at)

  // 6. Verify hot cue, memory cue & loop persistence
  const hotCue = await api('POST', '/api/library/cues', {
    trackId,
    name: 'Drop',
    position: 0.5,
    kind: 'hot',
    slot: 1,
  })
  assert.equal(hotCue.status, 200)
  assert.equal(hotCue.data.cue.kind, 'hot')

  const memCue = await api('POST', '/api/library/cues', {
    trackId,
    name: 'Intro',
    position: 0.1,
    kind: 'memory',
  })
  assert.equal(memCue.status, 200)
  assert.equal(memCue.data.cue.kind, 'memory')

  const loopRes = await api('POST', '/api/library/loops', {
    trackId,
    name: '4-Beat Loop',
    start_position: 0.2,
    end_position: 0.8,
  })
  assert.equal(loopRes.status, 200)

  const loopsList = await api('GET', `/api/library/loops/${trackId}`)
  assert.equal(loopsList.status, 200)
  assert.equal(loopsList.data.loops.length, 1)

  // 7. Verify bulk-replace with regex metacharacters
  const replaceRes = await api('POST', '/api/library/bulk-replace', {
    field: 'title',
    search: '(Original Mix)',
    replace: '(Extended Mix)',
    trackIds: [trackId],
  })
  assert.equal(replaceRes.status, 200)
  assert.equal(replaceRes.data.updatedCount, 1)

  // 8. Verify POST /api/analyze/track/:id & /batch no longer fail on missing SQL columns
  const analyzeRes = await api('POST', `/api/analyze/track/${trackId}`)
  assert.equal(analyzeRes.status, 200, `analyze/track failed: ${JSON.stringify(analyzeRes.data)}`)
  assert.ok(analyzeRes.data.track.analyzed_at)

  const batchAnalyze = await api('POST', '/api/analyze/batch', { trackIds: [trackId] })
  assert.equal(batchAnalyze.status, 200)
  assert.equal(batchAnalyze.data.results[0].success, true)

  // 9. Verify DELETE /api/library/:id deletes DB rows safely WITHOUT deleting external audio file on disk
  const delTrack = await api('DELETE', `/api/library/${trackId}`)
  assert.equal(delTrack.status, 200)
  assert.equal(await fs.pathExists(externalAudioPath), true, 'External audio file must NEVER be unlinked on library delete')

  // Cleanup test playlist & folders
  await api('DELETE', `/api/playlist/delete/${playlistId}`)
  await api('DELETE', `/api/playlist/folders/${rootFolderRes.data.folder.id}`)
  await api('DELETE', `/api/playlist/folders/${childFolderRes.data.folder.id}`)

  console.log('phase2-core-engine.test: ok')
} finally {
  server.closeAllConnections?.()
  server.close()
  await fs.remove(tmpDir)
}
process.exit(0)
