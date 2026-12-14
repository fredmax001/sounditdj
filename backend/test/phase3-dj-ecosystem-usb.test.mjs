import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import fs from 'fs-extra'
import express from 'express'
import { DatabaseSync } from 'node:sqlite'

import { parseRekordboxXml, generateRekordboxXml } from '../src/library/formats/rekordboxXml.js'
import { parseAppleMusicXml, generateAppleMusicXml } from '../src/library/formats/appleMusic.js'
import { parseVirtualDjXml, generateVirtualDjXml } from '../src/library/formats/virtualdj.js'
import { parseTraktorNml, generateTraktorNml, simpleAdapters } from '../src/library/formats/simple.js'
import { listSeratoCrates, writeSeratoTagsToId3, extractGeobs, parseBeatGrid, parseMarkers2 } from '../src/library/formats/serato.js'
import { ADAPTERS, importLibraryPath, importBuffer } from '../src/library/formats/index.js'
import { preparePdb, buildPdb, parsePdb, TABLE_TYPES } from '../src/library/pioneer/pdb.js'
import { buildAnlzDat, buildAnlzExt, readAnlzDetails, validateAnlz } from '../src/library/pioneer/anlz.js'
import { exportLibraryToUsb, planUsbExport } from '../src/library/pioneer/usbExport.js'
import transferRouter from '../src/routes/transfer.js'
import exportRouter from '../src/routes/export.js'

const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'sounditdj-phase3-'))

async function run() {
  // 1. Rekordbox XML: RGB 0..255 + unit scale, integer TotalTime, ROOT Count, id mapping, filename fallback
  {
    const lib = {
      source: 'sounditdj',
      tracks: [
        {
          id: 42,
          title: 'Sunset Groove',
          artist: 'DJ Sol',
          album: 'Horizons',
          bpm: 124,
          key: '8A',
          duration: 215.7,
          path: '/Users/dj/Music/Sunset Groove.mp3',
          color: '#FF007F',
          cues: [{ kind: 'hot', slot: 1, name: 'Drop', position: 32.5, color: '#00FF00' }],
          loops: [{ slot: 2, name: 'Break', start: 64, end: 72, color: '#0000FF' }],
        },
      ],
      playlists: [
        { sourceId: 'f1', name: 'Club Sets', isFolder: true, parentId: null, trackIds: [] },
        { sourceId: 'p1', name: 'Warmup', isFolder: false, parentId: 'f1', trackIds: [42] },
        { sourceId: 'p2', name: 'Peak', isFolder: false, parentId: null, trackIds: [42] },
      ],
    }
    const xml = generateRekordboxXml(lib)
    assert.match(xml, /TotalTime="216"/)
    assert.match(xml, /Red="0" Green="255" Blue="0"/)
    assert.match(xml, /<NODE Type="0" Name="ROOT" Count="2">/)

    const reparsed = parseRekordboxXml(xml)
    assert.equal(reparsed.tracks.length, 1)
    assert.equal(reparsed.tracks[0].filename, 'Sunset Groove.mp3')
    assert.equal(reparsed.tracks[0].cues[0].color, '#00FF00')
    assert.equal(reparsed.tracks[0].loops[0].color, '#0000FF')
    assert.equal(reparsed.playlists.length, 4)
    assert.ok(reparsed.playlists.some((p) => p.name === 'ROOT' && p.isFolder))
    assert.equal(reparsed.playlists.find((p) => p.name === 'Warmup').trackIds.length, 1)

    // Also accept legacy 0..1 floats on parse
    const legacyXml = xml.replace('Red="0" Green="255" Blue="0"', 'Red="1" Green="0" Blue="0"')
    const legacyParsed = parseRekordboxXml(legacyXml)
    assert.equal(legacyParsed.tracks[0].cues[0].color, '#FF0000')
  }

  // 2. Apple Music XML: Playlist Items + Playlist Persistent ID folder links
  {
    const lib = {
      source: 'sounditdj',
      tracks: [
        { id: 't1', title: 'Midnight Acid', artist: 'Klang', duration: 300, path: '/Music/Midnight Acid.aiff', bpm: 128 },
      ],
      playlists: [
        { sourceId: 'folder-1', name: 'Crates', isFolder: true, parentId: null, trackIds: [] },
        { sourceId: 'pl-1', name: 'Techno', isFolder: false, parentId: 'folder-1', trackIds: ['t1'] },
      ],
    }
    const plistXml = generateAppleMusicXml(lib)
    const parsed = parseAppleMusicXml(plistXml)
    assert.equal(parsed.tracks.length, 1)
    const folder = parsed.playlists.find((p) => p.name === 'Crates')
    const techno = parsed.playlists.find((p) => p.name === 'Techno')
    assert.ok(folder?.isFolder)
    assert.equal(techno?.parentId, folder.sourceId)
    assert.equal(techno?.trackIds.length, 1)
  }

  // 3. VirtualDJ XML: Folder Parent hierarchy & track.id mapping
  {
    const lib = {
      source: 'sounditdj',
      tracks: [
        { id: 99, title: 'VDJ Anthem', artist: 'Vee', bpm: 126, duration: 200, path: '/Music/vdj.mp3', cues: [{ kind: 'hot', slot: 1, position: 10 }], loops: [{ slot: 1, start: 20, end: 28 }] },
      ],
      playlists: [
        { sourceId: 'vf', name: 'Events', isFolder: true, parentId: null, trackIds: [] },
        { sourceId: 'vp', name: 'Friday', isFolder: false, parentId: 'vf', trackIds: [99] },
      ],
    }
    const xml = generateVirtualDjXml(lib)
    assert.match(xml, /Parent="Events"/)
    const parsed = parseVirtualDjXml(xml)
    const vf = parsed.playlists.find((p) => p.name === 'Events')
    const vp = parsed.playlists.find((p) => p.name === 'Friday')
    assert.equal(vp.parentId, vf.sourceId)
    assert.equal(vp.trackIds.length, 1)
  }

  // 4. Traktor NML: /: dir slash normalization, ms->sec cues, TYPE=5 loop vs TYPE=4 grid, VOLUME+DIR+FILE key
  {
    const nml = `<?xml version="1.0" encoding="UTF-8"?>
<NML VERSION="19">
  <COLLECTION ENTRIES="2">
    <ENTRY TITLE="Same Name" ARTIST="Artist A">
      <LOCATION DIR="/:Users/:dj/:Music/:" FILE="a.mp3" VOLUME="Macintosh HD"/>
      <INFO GENRE="House" PLAYTIME="240"/>
      <TEMPO BPM="125.0"/>
      <CUE_V2 NAME="Grid" TYPE="4" START="1200" LEN="0" HOTCUE="-1"/>
      <CUE_V2 NAME="Drop" TYPE="0" START="15000" LEN="0" HOTCUE="0"/>
      <CUE_V2 NAME="Loop1" TYPE="5" START="30000" LEN="4000" HOTCUE="1"/>
    </ENTRY>
    <ENTRY TITLE="Same Name" ARTIST="Artist B">
      <LOCATION DIR="/:Users/:dj/:Music/:" FILE="b.mp3" VOLUME="Macintosh HD"/>
      <INFO GENRE="Techno" PLAYTIME="210"/>
      <TEMPO BPM="132.0"/>
    </ENTRY>
  </COLLECTION>
  <PLAYLISTS>
    <NODE TYPE="FOLDER" NAME="$ROOT">
      <SUBNODES COUNT="1">
        <NODE TYPE="PLAYLIST" NAME="Set B">
          <PLAYLIST ENTRIES="1" TYPE="LIST">
            <ENTRY><PRIMARYKEY TYPE="TRACK" KEY="Macintosh HD/:Users/:dj/:Music/:b.mp3"/></ENTRY>
          </PLAYLIST>
        </NODE>
      </SUBNODES>
    </NODE>
  </PLAYLISTS>
</NML>`
    const lib = parseTraktorNml(nml)
    assert.equal(lib.tracks.length, 2)
    assert.equal(lib.tracks[0].path, '/Users/dj/Music/a.mp3')
    assert.equal(lib.tracks[0].beatgrid.anchor, 1.2)
    assert.equal(lib.tracks[0].cues[0].position, 15)
    assert.equal(lib.tracks[0].loops[0].start, 30)
    assert.equal(lib.tracks[0].loops[0].end, 34)
    const setB = lib.playlists.find((p) => p.name === 'Set B')
    assert.equal(setB.trackIds[0], lib.tracks[1].sourceId)

    // Simple exporters
    assert.match(simpleAdapters.m3u.generate(lib), /^#EXTM3U/)
    assert.match(simpleAdapters.csv.generate(lib), /title,artist,album/)
    assert.ok(JSON.parse(simpleAdapters.json.generate(lib)).tracks.length === 2)
    assert.equal(ADAPTERS.find((a) => a.id === 'apple-music')?.canExport, true)
    assert.equal(ADAPTERS.find((a) => a.id === 'traktor')?.canExport, true)
    assert.equal(ADAPTERS.find((a) => a.id === 'rekordbox-usb')?.canImport, true)
  }

  // 5. Serato: lowercase Subcrates discovery + AIFF IFF 'ID3 ' chunk preservation
  {
    const seratoDir = path.join(tmpRoot, '_Serato_')
    await fs.ensureDir(path.join(seratoDir, 'Subcrates'))
    await fs.writeFile(path.join(seratoDir, 'Subcrates', 'House.crate'), Buffer.from('test'))
    const crates = await listSeratoCrates(seratoDir)
    assert.equal(crates.length, 1)

    // Build minimal valid FORM/AIFF file
    const commPayload = Buffer.alloc(18)
    const aiffHeader = Buffer.alloc(12)
    aiffHeader.write('FORM', 0, 'ascii')
    aiffHeader.writeUInt32BE(4 + 8 + commPayload.length, 4)
    aiffHeader.write('AIFF', 8, 'ascii')
    const commChunk = Buffer.concat([Buffer.from('COMM', 'ascii'), Buffer.from([0, 0, 0, 18]), commPayload])
    const fakeAiff = Buffer.concat([aiffHeader, commChunk])

    const updatedAiff = writeSeratoTagsToId3(fakeAiff, {
      beatgrid: Buffer.from([1, 0, 0, 0, 0, 1, 0x3f, 0x80, 0, 0, 0x43, 0x00, 0, 0]),
    })
    assert.equal(updatedAiff.subarray(0, 4).toString('ascii'), 'FORM')
    assert.equal(updatedAiff.subarray(8, 12).toString('ascii'), 'AIFF')
    assert.equal(updatedAiff.readUInt32BE(4), updatedAiff.length - 8)
    const geobs = extractGeobs(updatedAiff)
    assert.equal(geobs.length, 1)
    assert.equal(geobs[0].description, 'Serato BeatGrid')
    const grid = parseBeatGrid(geobs[0].data)
    assert.equal(Math.round(grid.bpm), 128)
  }

  // 6. PDB flat parentId hierarchy + ANLZ non-zero waveforms + USB duplicate skip & generic-usb sidecars
  {
    const audioSrc = path.join(tmpRoot, 'src')
    const usbRoot = path.join(tmpRoot, 'usb')
    const genericUsbRoot = path.join(tmpRoot, 'generic-usb')
    await fs.ensureDir(audioSrc)
    await fs.ensureDir(usbRoot)
    await fs.ensureDir(genericUsbRoot)
    const mp3Path = path.join(audioSrc, 'track1.mp3')
    await fs.writeFile(mp3Path, Buffer.alloc(2048, 0xaa))

    const lib = {
      source: 'sounditdj',
      tracks: [
        {
          id: 'trk-1',
          title: 'Waveform Check',
          artist: 'Wave Artist',
          album: 'Test EP',
          duration: 180,
          bpm: 126,
          key: '9A',
          energy: 0.8,
          waveformData: [0.2, 0.5, 0.9, 0.4, 0.7],
          path: mp3Path,
          filename: 'track1.mp3',
          cues: [{ kind: 'hot', slot: 1, name: 'Cue 1', position: 12, color: '#FF0000' }],
        },
      ],
      playlists: [
        { sourceId: 'dir-1', name: 'Festivals', isFolder: true, parentId: null, trackIds: [] },
        { sourceId: 'set-1', name: 'Mainstage', isFolder: false, parentId: 'dir-1', trackIds: ['trk-1'] },
      ],
    }

    const report = await exportLibraryToUsb(lib, usbRoot, {
      profile: 'rekordbox-usb',
      folderStructure: 'artist-title',
      duplicatePolicy: 'skip',
    })
    assert.equal(report.ok, true)
    assert.equal(report.counts.copied, 1)

    const pdbBuf = await fs.readFile(path.join(usbRoot, 'PIONEER', 'rekordbox', 'export.pdb'))
    const parsedPdb = parsePdb(pdbBuf)
    const folderRow = parsedPdb.rows[TABLE_TYPES.PLAYLIST_TREE].find((r) => r.name === 'Festivals')
    const plRow = parsedPdb.rows[TABLE_TYPES.PLAYLIST_TREE].find((r) => r.name === 'Mainstage')
    assert.ok(folderRow.isFolder)
    assert.equal(plRow.parentId, folderRow.id)

    // Verify ANLZ waveforms are non-zero
    const datPath = path.join(usbRoot, report.tracks[0].analysisPath.replace(/^\/+/, ''))
    const datBuf = await fs.readFile(datPath)
    const pwavTag = readAnlzDetails(datBuf).tags.find((t) => t.tag === 'PWAV')
    assert.ok(pwavTag)
    const pwavBytes = datBuf.subarray(pwavTag.offset + 20, pwavTag.offset + pwavTag.length)
    assert.ok(pwavBytes.some((b) => b > 0))

    // Re-plan against existing USB with duplicatePolicy: skip -> detects duplicate using ARTIST table!
    const plan = await planUsbExport(lib, usbRoot, { profile: 'rekordbox-usb', duplicatePolicy: 'skip' })
    assert.equal(plan.counts.duplicates, 1)
    assert.equal(plan.counts.skipped, 1)

    // Test rekordbox-usb PDB folder import round-trip
    const importedUsb = await importLibraryPath(usbRoot)
    assert.equal(importedUsb.source, 'rekordbox-usb')
    assert.equal(importedUsb.tracks.length, 1)
    assert.equal(importedUsb.tracks[0].artist, 'Wave Artist')
    assert.equal(importedUsb.tracks[0].missing, false)

    // Test importBuffer XML auto-detect & path traversal basename safety
    const xmlBuf = Buffer.from(generateRekordboxXml(lib), 'utf8')
    const fromBuf = await importBuffer(xmlBuf, 'rekordbox.xml')
    assert.equal(fromBuf.tracks.length, 1)

    // Generic USB sidecars
    const genReport = await exportLibraryToUsb(lib, genericUsbRoot, { profile: 'generic-usb' })
    assert.equal(genReport.ok, true)
    assert.ok(await fs.pathExists(path.join(genericUsbRoot, 'Playlists', 'Mainstage.m3u8')))
    assert.ok(await fs.pathExists(path.join(genericUsbRoot, 'SoundItDJ_Library.csv')))
  }

  // 7. Route-level checks: export.js RGB/TotalTime & transfer.js IDOR + /export/download
  {
    const dbFile = path.join(tmpRoot, 'test-routes.db')
    const rawDb = new DatabaseSync(dbFile)
    const dbAdapter = {
      async exec(sql) {
        return rawDb.exec(sql)
      },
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
      CREATE TABLE tracks (id TEXT PRIMARY KEY, user_id TEXT, title TEXT, artist TEXT, album TEXT, genre TEXT, bpm REAL, key TEXT, duration REAL, path TEXT, filename TEXT, file_size INTEGER, bitrate INTEGER, sample_rate INTEGER, artwork TEXT, comment TEXT, year INTEGER, rating INTEGER, color TEXT, play_count INTEGER, cues TEXT, loops TEXT, beatgrid TEXT, tags TEXT, created_at TEXT, date_added TEXT, source TEXT);
      CREATE TABLE playlist_folders (id TEXT PRIMARY KEY, user_id TEXT, name TEXT, parent_id TEXT);
      CREATE TABLE playlists (id TEXT PRIMARY KEY, user_id TEXT, name TEXT, folder_id TEXT, description TEXT, created_at TEXT);
      CREATE TABLE playlist_tracks (playlist_id TEXT, track_id TEXT, position INTEGER);
      CREATE TABLE cue_points (id TEXT PRIMARY KEY, track_id TEXT, name TEXT, position REAL, color TEXT, kind TEXT, slot INTEGER, comment TEXT);
      CREATE TABLE loops (id TEXT PRIMARY KEY, track_id TEXT, name TEXT, start_position REAL, end_position REAL, color TEXT, slot INTEGER);
    `)
    await transferRouter.ensureSchema(dbAdapter)
    const playlistUuid = '11111111-1111-4111-8111-111111111111'
    rawDb.prepare(`INSERT INTO tracks (id, user_id, title, artist, duration, path, filename) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run('t1', 'user-a', 'Route Track', 'Route Artist', 199.4, '/tmp/nonexistent.mp3', 'nonexistent.mp3')
    rawDb.prepare(`INSERT INTO playlists (id, user_id, name) VALUES (?, ?, ?)`)
      .run(playlistUuid, 'user-a', 'User A Set')
    rawDb.prepare(`INSERT INTO playlist_tracks (playlist_id, track_id, position) VALUES (?, ?, 0)`)
      .run(playlistUuid, 't1')
    rawDb.prepare(`INSERT INTO cue_points (id, track_id, name, position, color) VALUES (?, ?, ?, ?, ?)`)
      .run('c1', 't1', 'Cue 1', 10.5, '#FF8000')

    let currentUser = { id: 'user-a' }
    const app = express()
    app.use(express.json())
    app.use((req, _res, next) => {
      req.user = currentUser
      next()
    })
    app.locals.db = dbAdapter
    app.locals.runtime = {
      dbPath: dbFile,
      tempDir: path.join(tmpRoot, 'temp'),
      uploadsDir: path.join(tmpRoot, 'uploads'),
    }
    app.use('/api/export', exportRouter)
    app.use('/api/transfer', transferRouter)

    const server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s))
    })
    try {
      const { port } = server.address()
      const base = `http://127.0.0.1:${port}`

      const rbRes = await fetch(`${base}/api/export/playlist/xml?playlistId=${playlistUuid}`)
      assert.equal(rbRes.status, 200)
      const rbXml = await rbRes.text()
      assert.match(rbXml, /TotalTime="199"/)
      assert.match(rbXml, /Red="255" Green="128" Blue="0"/)

      // Convert & download endpoint
      const sampleXmlPath = path.join(tmpRoot, 'sample-convert.xml')
      await fs.writeFile(sampleXmlPath, rbXml)
      const convRes = await fetch(`${base}/api/transfer/convert`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: sampleXmlPath, target: 'm3u' }),
      })
      const convJson = await convRes.json()
      assert.equal(convRes.status, 200)
      assert.ok(convJson.downloadPath?.startsWith('/api/transfer/export/download'))

      const dlRes = await fetch(`${base}${convJson.downloadPath}`)
      assert.equal(dlRes.status, 200)
      const dlBody = await dlRes.text()
      assert.match(dlBody, /^#EXTM3U/)

      // Directory traversal rejection
      const travRes = await fetch(`${base}/api/transfer/export/download?file=../../sample-convert.xml`)
      assert.equal(travRes.status, 403)

      // Job IDOR check
      const jobRes = await fetch(`${base}/api/transfer/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: sampleXmlPath }),
      })
      const { jobId } = await jobRes.json()
      currentUser = { id: 'user-b' }
      const otherGet = await fetch(`${base}/api/transfer/jobs/${jobId}`)
      assert.equal(otherGet.status, 404)
    } finally {
      server.close()
      rawDb.close()
    }
  }

  console.log('phase3-dj-ecosystem-usb.test: ok')
}

try {
  await run()
} finally {
  await fs.remove(tmpRoot).catch(() => {})
}
