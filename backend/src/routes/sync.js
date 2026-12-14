import express from 'express'
import { v4 as uuidv4 } from 'uuid'

const router = express.Router()

const ALLOWED_CONFLICT_POLICIES = new Set(['newest', 'server', 'client'])

async function ensureSyncSchema(db) {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS sync_state (
      user_id TEXT PRIMARY KEY,
      revision INTEGER DEFAULT 0,
      last_synced_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      conflict_policy TEXT DEFAULT 'newest'
    )
  `)
  const cols = (await db.prepare('PRAGMA table_info(tracks)').all()).map((r) => r.name)
  if (!cols.includes('updated_at')) {
    await db.exec('ALTER TABLE tracks ADD COLUMN updated_at TEXT')
  }
  if (!cols.includes('format')) {
    await db.exec('ALTER TABLE tracks ADD COLUMN format TEXT')
  }
}

router.get('/status', async (req, res) => {
  try {
    const db = req.app.locals.db
    await ensureSyncSchema(db)
    const userId = req.user.id
    const state = await db.prepare('SELECT * FROM sync_state WHERE user_id = ?').get(userId)
    const trackCountRow = await db.prepare('SELECT COUNT(*) AS count FROM tracks WHERE user_id = ?').get(userId)
    const playlistCountRow = await db.prepare('SELECT COUNT(*) AS count FROM playlists WHERE user_id = ?').get(userId)

    res.json({
      success: true,
      revision: state?.revision || 0,
      lastSyncedAt: state?.last_synced_at || null,
      conflictPolicy: state?.conflict_policy || 'newest',
      counts: {
        tracks: trackCountRow?.count || 0,
        playlists: playlistCountRow?.count || 0,
      },
      serverTime: new Date().toISOString(),
    })
  } catch (error) {
    console.error('Sync status error:', error)
    res.status(500).json({ error: 'Failed to inspect sync state' })
  }
})

router.get('/pull', async (req, res) => {
  try {
    const db = req.app.locals.db
    await ensureSyncSchema(db)
    const userId = req.user.id
    const since = req.query.since ? String(req.query.since) : null

    const tracks = since
      ? await db.prepare('SELECT * FROM tracks WHERE user_id = ? AND updated_at >= ? ORDER BY updated_at DESC').all(userId, since)
      : await db.prepare('SELECT * FROM tracks WHERE user_id = ? ORDER BY created_at DESC').all(userId)

    const playlists = await db.prepare('SELECT * FROM playlists WHERE user_id = ? ORDER BY created_at DESC').all(userId)
    const folders = await db.prepare('SELECT * FROM playlist_folders WHERE user_id = ?').all(userId).catch(() => [])
    const state = await db.prepare('SELECT * FROM sync_state WHERE user_id = ?').get(userId)

    res.json({
      success: true,
      revision: state?.revision || 0,
      tracks,
      playlists,
      folders,
      serverTime: new Date().toISOString(),
    })
  } catch (error) {
    console.error('Sync pull error:', error)
    res.status(500).json({ error: 'Failed to pull cloud library' })
  }
})

router.post('/push', async (req, res) => {
  try {
    const db = req.app.locals.db
    await ensureSyncSchema(db)
    const userId = req.user.id
    const policy = ALLOWED_CONFLICT_POLICIES.has(req.body.conflictPolicy) ? req.body.conflictPolicy : 'newest'
    const tracks = Array.isArray(req.body.tracks) ? req.body.tracks : []
    const playlists = Array.isArray(req.body.playlists) ? req.body.playlists : []
    const deletedTrackIds = Array.isArray(req.body.deletedTrackIds) ? req.body.deletedTrackIds : []

    let inserted = 0
    let updated = 0
    let skipped = 0
    const conflicts = []

    await db.exec('BEGIN')
    try {
      for (const t of tracks) {
        if (!t || (!t.id && !t.path)) continue
        const trackId = String(t.id || uuidv4())
        const existing = await db.prepare('SELECT * FROM tracks WHERE id = ? AND user_id = ?').get(trackId, userId)
        const clientUpdated = t.updated_at || t.updatedAt || t.created_at || new Date().toISOString()

        if (!existing) {
          await db.prepare(
            `INSERT INTO tracks (
              id, user_id, filename, original_name, path, title, artist, album,
              bpm, key, duration, artwork, file_size, format, genre, comment,
              rating, play_count, tags, is_favorite, last_played_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            trackId,
            userId,
            t.filename || 'unknown',
            t.original_name || t.filename || 'unknown',
            t.path || '',
            t.title || null,
            t.artist || null,
            t.album || null,
            t.bpm ?? null,
            t.key || null,
            t.duration ?? null,
            t.artwork || null,
            t.file_size ?? t.fileSize ?? null,
            t.format || null,
            t.genre || null,
            t.comment || null,
            t.rating ?? 0,
            t.play_count ?? 0,
            Array.isArray(t.tags) ? JSON.stringify(t.tags) : (t.tags || null),
            t.is_favorite ? 1 : 0,
            t.last_played_at || null,
            clientUpdated,
          )
          inserted += 1
        } else {
          const serverTime = new Date(existing.updated_at || existing.created_at || 0).getTime()
          const clientTime = new Date(clientUpdated).getTime()
          const clientWins =
            policy === 'client' ||
            (policy === 'newest' && Number.isFinite(clientTime) && clientTime >= serverTime)

          if (!clientWins) {
            skipped += 1
            conflicts.push({
              id: trackId,
              title: existing.title || t.title,
              winner: 'server',
              serverUpdatedAt: existing.updated_at,
              clientUpdatedAt: clientUpdated,
            })
            continue
          }

          await db.prepare(
            `UPDATE tracks SET
              title = COALESCE(?, title),
              artist = COALESCE(?, artist),
              album = COALESCE(?, album),
              bpm = COALESCE(?, bpm),
              key = COALESCE(?, key),
              genre = COALESCE(?, genre),
              comment = COALESCE(?, comment),
              rating = COALESCE(?, rating),
              play_count = MAX(COALESCE(play_count, 0), COALESCE(?, 0)),
              is_favorite = COALESCE(?, is_favorite),
              artwork = COALESCE(?, artwork),
              updated_at = ?
             WHERE id = ? AND user_id = ?`
          ).run(
            t.title ?? null,
            t.artist ?? null,
            t.album ?? null,
            t.bpm ?? null,
            t.key ?? null,
            t.genre ?? null,
            t.comment ?? null,
            t.rating ?? null,
            t.play_count ?? 0,
            t.is_favorite !== undefined ? (t.is_favorite ? 1 : 0) : null,
            t.artwork ?? null,
            clientUpdated,
            trackId,
            userId,
          )
          updated += 1
        }
      }

      for (const pl of playlists) {
        if (!pl?.name || !pl?.id) continue
        const existingPl = await db.prepare('SELECT id FROM playlists WHERE id = ? AND user_id = ?').get(String(pl.id), userId)
        if (!existingPl) {
          await db.prepare(
            `INSERT INTO playlists (id, user_id, name, description, folder_id) VALUES (?, ?, ?, ?, ?)`
          ).run(String(pl.id), userId, pl.name, pl.description || null, pl.folder_id || null)
        } else {
          await db.prepare(
            `UPDATE playlists SET name = ?, description = COALESCE(?, description), updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?`
          ).run(pl.name, pl.description || null, String(pl.id), userId)
        }
      }

      for (const delId of deletedTrackIds) {
        await db.prepare('DELETE FROM tracks WHERE id = ? AND user_id = ?').run(String(delId), userId)
      }

      await db.prepare(
        `INSERT INTO sync_state (user_id, revision, last_synced_at, conflict_policy)
         VALUES (?, 1, CURRENT_TIMESTAMP, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           revision = sync_state.revision + 1,
           last_synced_at = CURRENT_TIMESTAMP,
           conflict_policy = excluded.conflict_policy`
      ).run(userId, policy)

      await db.exec('COMMIT')
    } catch (err) {
      await db.exec('ROLLBACK')
      throw err
    }

    const nextState = await db.prepare('SELECT * FROM sync_state WHERE user_id = ?').get(userId)
    res.json({
      success: true,
      revision: nextState?.revision || 1,
      lastSyncedAt: nextState?.last_synced_at || new Date().toISOString(),
      stats: { inserted, updated, skipped },
      conflicts,
    })
  } catch (error) {
    console.error('Sync push error:', error)
    res.status(500).json({ error: 'Failed to push cloud sync' })
  }
})

router.ensureSchema = ensureSyncSchema

export default router
