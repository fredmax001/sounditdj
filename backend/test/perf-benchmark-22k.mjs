import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import fs from 'fs-extra'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { createRequire } from 'module'
import {
  ensureMigrationSchema,
  applySqlitePerformancePragmas,
  batchInsertTracks,
  batchInsertPlaylistTracks,
  queryTracksWindowed,
} from '../src/library/db.js'

const execFileAsync = promisify(execFile)
const require = createRequire(import.meta.url)

function sqlLiteral(val) {
  if (val === null || val === undefined) return 'NULL'
  if (typeof val === 'number') return Number.isFinite(val) ? String(val) : 'NULL'
  if (typeof val === 'boolean') return val ? '1' : '0'
  return `'${String(val).replace(/'/g, "''")}'`
}

function bindSql(sql, params = []) {
  let idx = 0
  return sql.replace(/\?/g, () => sqlLiteral(params[idx++]))
}

/**
 * Opens sqlite3 native addon when architecture matches, or falls back cleanly
 * to /usr/bin/sqlite3 CLI (with batched stdin execution) for benchmarks.
 */
function wrapDb(targetPath) {
  try {
    const sqlite3 = require('sqlite3')
    const db = new sqlite3.Database(targetPath)
    return {
      mode: 'native-sqlite3',
      prepare(sql) {
        return {
          get(...params) {
            return new Promise((resolve, reject) => {
              db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row)))
            })
          },
          run(...params) {
            return new Promise((resolve, reject) => {
              db.run(sql, params, function (err) {
                if (err) reject(err)
                else resolve({ lastID: this.lastID, changes: this.changes })
              })
            })
          },
          all(...params) {
            return new Promise((resolve, reject) => {
              db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows)))
            })
          },
        }
      },
      exec(sql) {
        return new Promise((resolve, reject) => {
          db.exec(sql, (err) => (err ? reject(err) : resolve()))
        })
      },
      close() {
        return new Promise((resolve, reject) => {
          db.close((err) => (err ? reject(err) : resolve()))
        })
      },
    }
  } catch {
    let txBuffer = null
    const runCli = async (sqlText, json = false) => {
      const args = json ? ['-json', targetPath] : [targetPath]
      const { stdout } = await new Promise((resolve, reject) => {
        const child = execFile('/usr/bin/sqlite3', args, { maxBuffer: 64 * 1024 * 1024 }, (err, out, errOut) => {
          if (err) reject(new Error(errOut || err.message))
          else resolve({ stdout: out })
        })
        child.stdin.end(sqlText)
      })
      return json ? (stdout.trim() ? JSON.parse(stdout) : []) : []
    }

    return {
      mode: 'sqlite3-cli',
      prepare(sql) {
        return {
          async get(...params) {
            const rows = await runCli(bindSql(sql, params) + ';', true)
            return rows[0]
          },
          async run(...params) {
            const stmt = bindSql(sql, params) + ';\n'
            if (txBuffer !== null) {
              txBuffer += stmt
              return { lastID: 0, changes: 1 }
            }
            await runCli(stmt, false)
            return { lastID: 0, changes: 1 }
          },
          async all(...params) {
            return runCli(bindSql(sql, params) + ';', true)
          },
        }
      },
      async exec(sql) {
        const trimmed = String(sql).trim().toUpperCase()
        if (trimmed.startsWith('BEGIN')) {
          txBuffer = `${sql};\n`
          return
        }
        if (trimmed === 'COMMIT' && txBuffer !== null) {
          const payload = `${txBuffer}COMMIT;\n`
          txBuffer = null
          await runCli(payload, false)
          return
        }
        if (trimmed === 'ROLLBACK' && txBuffer !== null) {
          txBuffer = null
          return
        }
        await runCli(sql, false)
      },
      async close() {},
    }
  }
}

async function createBaseTables(db) {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS tracks (
      id TEXT PRIMARY KEY, user_id TEXT, filename TEXT NOT NULL, original_name TEXT NOT NULL,
      path TEXT NOT NULL, title TEXT, artist TEXT, album TEXT, bpm REAL, key TEXT,
      duration REAL, artwork TEXT, metadata TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS playlists (
      id TEXT PRIMARY KEY, user_id TEXT, name TEXT NOT NULL, description TEXT,
      folder_id TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP, updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS playlist_tracks (
      playlist_id TEXT, track_id TEXT, position INTEGER, added_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (playlist_id, track_id)
    );
    CREATE TABLE IF NOT EXISTS cue_points (
      id TEXT PRIMARY KEY, track_id TEXT NOT NULL, user_id TEXT, name TEXT, position REAL NOT NULL, color TEXT
    );
    CREATE TABLE IF NOT EXISTS playlist_folders (
      id TEXT PRIMARY KEY, user_id TEXT, parent_id TEXT, name TEXT NOT NULL
    );
  `)
  await db.prepare('INSERT INTO users (id) VALUES (?)').run('bench-user')
}

async function run() {
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'soundit-perf-22k-'))
  const TOTAL_TRACKS = 22305
  const TOTAL_PLAYLISTS = 553
  const KEYS = ['8A', '9A', '10A', '5A', '11B', '1A']
  const ARTISTS = ['Fred Max', 'Malaika', 'Salone Stars', 'Sierra Beats', 'Max Music']

  const dataset = Array.from({ length: TOTAL_TRACKS }, (_, i) => ({
    id: `trk-${i}`,
    title: `Midnight Skyline Track ${i}`,
    artist: ARTISTS[i % ARTISTS.length],
    album: `Club Pack ${i % 40}`,
    bpm: 118 + (i % 16),
    key: KEYS[i % KEYS.length],
    duration: 240 + (i % 90),
    path: `/Music/Bench/Track_${i}.wav`,
    filename: `Track_${i}.wav`,
    fileSize: 42000000,
    fileHash: `hash-${i}`,
    mtimeMs: 1700000000000 + i,
  }))

  try {
    // ── BEFORE: Legacy single-row unindexed insert (100-row sample extrapolated) ──
    const legacyDbPath = path.join(tmpRoot, 'legacy.db')
    const legacyDb = wrapDb(legacyDbPath)
    await createBaseTables(legacyDb)

    const tLegacyStart = performance.now()
    for (let i = 0; i < 100; i += 1) {
      const t = dataset[i]
      await legacyDb
        .prepare(
          'INSERT INTO tracks (id, user_id, filename, original_name, path, title, artist, album, bpm, key, duration) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        )
        .run(t.id, 'bench-user', t.filename, t.title, t.path, t.title, t.artist, t.album, t.bpm, t.key, t.duration)
    }
    const legacyPer100Ms = performance.now() - tLegacyStart
    const estimatedLegacy22kMs = (legacyPer100Ms / 100) * TOTAL_TRACKS
    await legacyDb.close()

    // ── AFTER: WAL + PRAGMAs + Indexes + 500-row Batched Transactions + Windowed Queries ──
    const optDbPath = path.join(tmpRoot, 'optimized.db')
    const optDb = wrapDb(optDbPath)
    await createBaseTables(optDb)
    await applySqlitePerformancePragmas(optDb)
    await ensureMigrationSchema(optDb)

    const tInsertStart = performance.now()
    const insertedCount = await batchInsertTracks(optDb, 'bench-user', dataset, 500)
    const insert22kMs = performance.now() - tInsertStart
    assert.equal(insertedCount, TOTAL_TRACKS)

    const tPlStart = performance.now()
    await optDb.exec('BEGIN IMMEDIATE')
    const plStmt = optDb.prepare('INSERT INTO playlists (id, user_id, name) VALUES (?, ?, ?)')
    for (let p = 0; p < TOTAL_PLAYLISTS; p += 1) {
      await plStmt.run(`pl-${p}`, 'bench-user', `Playlist ${p}`)
    }
    await optDb.exec('COMMIT')
    await batchInsertPlaylistTracks(
      optDb,
      'pl-0',
      dataset.slice(0, 500).map((t, idx) => ({ trackId: t.id, position: idx + 1 })),
      500
    )
    const plInsertMs = performance.now() - tPlStart

    const tColdStart = performance.now()
    const firstWindow = await queryTracksWindowed(optDb, {
      userId: 'bench-user',
      offset: 0,
      limit: 50,
      sortBy: 'bpm',
      sortOrder: 'desc',
    })
    const coldWindowMs = performance.now() - tColdStart
    assert.equal(firstWindow.length, 50)

    const tSqlSearchStart = performance.now()
    const sqlSearchRows = await queryTracksWindowed(optDb, {
      userId: 'bench-user',
      offset: 0,
      limit: 50,
      search: 'Malaika',
      sortBy: 'title',
      sortOrder: 'asc',
    })
    const sqlSearchMs = performance.now() - tSqlSearchStart
    assert.equal(sqlSearchRows.length, 50)

    const tMemFilterStart = performance.now()
    const q = 'skyline track 22'
    const memHits = dataset.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.artist.toLowerCase().includes(q) ||
        t.album.toLowerCase().includes(q)
    )
    const memFilterMs = performance.now() - tMemFilterStart
    assert.ok(memHits.length > 0)

    await optDb.close()

    console.log(JSON.stringify({
      driver: optDb.mode,
      dataset: { tracks: TOTAL_TRACKS, playlists: TOTAL_PLAYLISTS },
      before: {
        unbatched100InsertMs: Number(legacyPer100Ms.toFixed(2)),
        estimated22kUnbatchedMs: Number(estimatedLegacy22kMs.toFixed(1)),
      },
      after: {
        batched22kInsertMs: Number(insert22kMs.toFixed(2)),
        playlists553InsertMs: Number(plInsertMs.toFixed(2)),
        coldWindow50QueryMs: Number(coldWindowMs.toFixed(2)),
        sqliteSearch50QueryMs: Number(sqlSearchMs.toFixed(2)),
        inMemory22kFilterMs: Number(memFilterMs.toFixed(2)),
      },
    }, null, 2))
  } finally {
    await fs.remove(tmpRoot)
  }
}

run().catch((err) => {
  console.error(err)
  process.exit(1)
})
