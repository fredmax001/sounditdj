import assert from 'assert'
import os from 'os'
import path from 'path'
import fs from 'fs-extra'
import { DatabaseSync } from 'node:sqlite'
import { v4 as uuidv4 } from 'uuid'
import {
  DUPLICATE_CATEGORIES,
  computeFileSha256,
  detectDuplicateGroups,
} from '../src/library/duplicates.js'
import {
  CONSOLIDATION_STRATEGIES,
  REDIRECTION_MODES,
  previewConsolidation,
  executeConsolidation,
  undoConsolidation,
  purgeQuarantineJob,
} from '../src/library/duplicateConsolidation.js'
import { parseRekordboxXml, generateRekordboxXml } from '../src/library/formats/rekordboxXml.js'
import { generateSeratoCrate, parseSeratoCrate, parseSeratoDatabase } from '../src/library/formats/serato.js'
import { parseVirtualDjXml, generateVirtualDjXml } from '../src/library/formats/virtualdj.js'
import { createLibrary, createPlaylist, createTrack } from '../src/library/model.js'

function writeTestWav(filePath, freqHz = 440, durationSec = 1.2, sampleRate = 8000, amplitude = 12000) {
  const numSamples = Math.floor(sampleRate * durationSec)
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
    const val = Math.round(Math.sin((2 * Math.PI * freqHz * i) / sampleRate) * amplitude)
    buf.writeInt16LE(val, 44 + i * 2)
  }
  return fs.writeFile(filePath, buf)
}

function makeSeratoChunk(tag, payload) {
  const h = Buffer.alloc(8)
  h.write(tag, 0, 4, 'ascii')
  h.writeUInt32BE(payload.length, 4)
  return Buffer.concat([h, payload])
}

function encodeUtf16Be(str) {
  const buf = Buffer.alloc(str.length * 2)
  for (let i = 0; i < str.length; i += 1) buf.writeUInt16BE(str.charCodeAt(i), i * 2)
  return buf
}

function buildMinimalSeratoDbV2(trackPaths) {
  const vrsn = makeSeratoChunk('vrsn', encodeUtf16Be('2.0/Serato ScratchLIVE Database'))
  const otrks = trackPaths.map((p) => {
    const stored = process.platform === 'win32' ? p : p.replace(/^\/+/, '')
    const pfil = makeSeratoChunk('pfil', encodeUtf16Be(stored))
    return makeSeratoChunk('otrk', pfil)
  })
  return Buffer.concat([vrsn, ...otrks])
}

const tmp = path.join(os.tmpdir(), `sounditdj-dup-test-${Date.now()}`)
const dirA = path.join(tmp, 'folder-a')
const dirB = path.join(tmp, 'folder-b')
const dirC = path.join(tmp, 'folder-c')
const destDir = path.join(tmp, 'consolidated-library')
const quarantineRoot = path.join(tmp, 'quarantine')
const backupRoot = path.join(tmp, 'backups')
const seratoDir = path.join(tmp, '_Serato_')
const subcratesDir = path.join(seratoDir, 'Subcrates')
const vdjDir = path.join(tmp, 'VirtualDJ')
const rbDir = path.join(tmp, 'Rekordbox')
const engineDir = path.join(tmp, 'Engine Library', 'Database2')

await fs.ensureDir(dirA)
await fs.ensureDir(dirB)
await fs.ensureDir(dirC)
await fs.ensureDir(destDir)
await fs.ensureDir(quarantineRoot)
await fs.ensureDir(backupRoot)
await fs.ensureDir(subcratesDir)
await fs.ensureDir(vdjDir)
await fs.ensureDir(rbDir)
await fs.ensureDir(engineDir)

try {
  // Scenario 1: Exact file in 3 different folders
  const exact1 = path.join(dirA, 'club-anthem.wav')
  const exact2 = path.join(dirB, 'club-anthem.wav')
  const exact3 = path.join(dirC, 'club-anthem-copy.wav')
  await writeTestWav(exact1, 440, 1.5, 8000, 14000)
  await fs.copy(exact1, exact2)
  await fs.copy(exact1, exact3)

  // Scenario 2: Different quality (48kHz WAV vs 8kHz WAV of same recording)
  const hqMaster = path.join(dirA, 'midnight-grooves.wav')
  const lqCopy = path.join(dirB, 'midnight-grooves-lq.wav')
  await writeTestWav(hqMaster, 523.25, 1.5, 48000, 15000)
  await writeTestWav(lqCopy, 523.25, 1.5, 8000, 15000)

  // Scenario 3: Similar but DIFFERENT versions (Radio Edit vs Extended Mix) -> NEVER auto-merged
  const verRadio = path.join(dirA, 'horizon-radio-edit.wav')
  const verExtended = path.join(dirB, 'horizon-extended-mix.wav')
  await writeTestWav(verRadio, 330, 1.2, 8000, 12000)
  await writeTestWav(verExtended, 330, 2.5, 8000, 12000)

  // Scenario 4: Disconnected external USB copy
  const disconnectedUsbCopy = path.join('/Volumes', 'OFFLINE_USB_999', 'club-anthem.wav')

  // Create external DJ software databases pointing to exact2 and exact3
  const rbXmlPath = path.join(rbDir, 'rekordbox.xml')
  const vdjXmlPath = path.join(vdjDir, 'database.xml')
  const seratoDbPath = path.join(seratoDir, 'database V2')
  const seratoCratePath = path.join(subcratesDir, 'ClubSet.crate')
  const engineDbPath = path.join(engineDir, 'm.db')

  const extLib = createLibrary('test', {
    tracks: [
      createTrack({ sourceId: 'ext-2', title: 'Club Anthem', artist: 'DJ One', path: exact2, bpm: 126, duration: 1.5 }),
      createTrack({ sourceId: 'ext-3', title: 'Club Anthem', artist: 'DJ One', path: exact3, bpm: 126, duration: 1.5 }),
    ],
    playlists: [createPlaylist({ sourceId: 'pl-ext', name: 'Main Set', trackIds: ['ext-2', 'ext-3'] })],
  })
  await fs.writeFile(rbXmlPath, generateRekordboxXml(extLib), 'utf8')
  await fs.writeFile(vdjXmlPath, generateVirtualDjXml(extLib), 'utf8')
  await fs.writeFile(seratoDbPath, buildMinimalSeratoDbV2([exact2, exact3]))
  await fs.writeFile(seratoCratePath, generateSeratoCrate([exact2, exact3]))

  const edb = new DatabaseSync(engineDbPath)
  edb.exec('CREATE TABLE Track (id INTEGER PRIMARY KEY, path TEXT, filename TEXT)')
  edb.prepare('INSERT INTO Track (id, path, filename) VALUES (?, ?, ?)').run(1, exact2, path.basename(exact2))
  edb.close()

  // Build Sound It DJ tracks + playlists + cues
  const tExact1 = { id: uuidv4(), title: 'Club Anthem', artist: 'DJ One', path: exact1, filename: 'club-anthem.wav', bpm: 126, key: '8A', duration: 1.5, cues: [{ id: 'c1', name: 'Intro', position: 0.2 }] }
  const tExact2 = { id: uuidv4(), title: 'Club Anthem', artist: 'DJ One', path: exact2, filename: 'club-anthem.wav', bpm: 126, key: '8A', duration: 1.5, cues: [{ id: 'c2', name: 'Drop', position: 0.9 }] }
  const tExact3 = { id: uuidv4(), title: 'Club Anthem', artist: 'DJ One', path: exact3, filename: 'club-anthem-copy.wav', bpm: 126, key: '8A', duration: 1.5, cues: [] }
  const tUsbOff = { id: uuidv4(), title: 'Club Anthem', artist: 'DJ One', path: disconnectedUsbCopy, filename: 'club-anthem.wav', bpm: 126, key: '8A', duration: 1.5, cues: [] }

  const tHq = { id: uuidv4(), title: 'Midnight Grooves', artist: 'DJ Two', path: hqMaster, filename: 'midnight-grooves.wav', bpm: 124, key: '9A', duration: 1.5, cues: [] }
  const tLq = { id: uuidv4(), title: 'Midnight Grooves', artist: 'DJ Two', path: lqCopy, filename: 'midnight-grooves-lq.wav', bpm: 124, key: '9A', duration: 1.5, cues: [] }

  const tRadio = { id: uuidv4(), title: 'Horizon (Radio Edit)', artist: 'DJ Three', path: verRadio, filename: 'horizon-radio-edit.wav', duration: 1.2, cues: [] }
  const tExt = { id: uuidv4(), title: 'Horizon (Extended Mix)', artist: 'DJ Three', path: verExtended, filename: 'horizon-extended-mix.wav', duration: 2.5, cues: [] }

  const librarySnapshot = {
    tracks: [tExact1, tExact2, tExact3, tUsbOff, tHq, tLq, tRadio, tExt],
    playlists: [
      { id: 'pl-1', name: 'Friday Peak', trackIds: [tExact2.id, tLq.id] },
      { id: 'pl-2', name: 'Saturday Opener', trackIds: [tExact3.id] },
    ],
    folders: [],
  }

  // 1. Run Deep Duplicate Detection
  const scan = await detectDuplicateGroups({
    tracks: librarySnapshot.tracks,
    playlists: librarySnapshot.playlists,
    externalSources: {
      rekordboxXmlPaths: [rbXmlPath],
      seratoDirs: [seratoDir],
      virtualDjXmlPaths: [vdjXmlPath],
      engineDbPaths: [engineDbPath],
    },
    computeHashes: true,
    computeFingerprints: true,
  })

  const exactGroup = scan.groups.find((g) => g.title === 'Club Anthem')
  const qualityGroup = scan.groups.find((g) => g.title === 'Midnight Grooves')
  const similarGroup = scan.groups.find((g) => g.title.includes('Horizon'))

  assert.ok(exactGroup, 'Expected exact duplicate group for Club Anthem')
  assert.equal(exactGroup.category, DUPLICATE_CATEGORIES.EXACT)
  assert.equal(exactGroup.copyCount, 4)
  assert.equal(exactGroup.autoMergeAllowed, true)

  assert.ok(qualityGroup, 'Expected quality variant group for Midnight Grooves')
  assert.equal(qualityGroup.category, DUPLICATE_CATEGORIES.QUALITY_VARIANT)
  assert.equal(qualityGroup.recommendedMasterId, tHq.id, 'Must recommend 48kHz copy over 8kHz copy')

  assert.ok(similarGroup, 'Expected similar version group for Horizon')
  assert.equal(similarGroup.category, DUPLICATE_CATEGORIES.SIMILAR_VERSION)
  assert.equal(similarGroup.autoMergeAllowed, false, 'Radio Edit vs Extended Mix must never auto-merge')

  // 2. Preview Consolidation (Option B: Consolidate Into One Folder)
  const preview = await previewConsolidation({
    groups: scan.groups,
    strategy: CONSOLIDATION_STRATEGIES.CONSOLIDATE_FOLDER,
    redirectionMode: REDIRECTION_MODES.REFERENCE_REPAIR,
    destinationDir: destDir,
  })
  const offlineAction = preview.items
    .find((i) => i.groupId === exactGroup.id)
    .duplicateActions.find((a) => a.trackId === tUsbOff.id)
  assert.equal(offlineAction.action, 'pending_offline', 'Disconnected USB copy must queue pending_offline')

  // 3. Execute Safe Consolidation
  const { report, nextLibrary } = await executeConsolidation({
    groups: scan.groups,
    strategy: CONSOLIDATION_STRATEGIES.CONSOLIDATE_FOLDER,
    redirectionMode: REDIRECTION_MODES.REFERENCE_REPAIR,
    destinationDir: destDir,
    quarantineRoot,
    backupRoot,
    librarySnapshot,
  })

  assert.equal(report.verified, true, `Consolidation should verify cleanly: ${JSON.stringify(report.errors)}`)
  assert.equal(report.pendingOffline.length, 1, 'Expected 1 pending offline USB op')
  assert.ok(report.quarantined.length >= 3, 'Expected redundant copies + relocated masters in quarantine')

  // Verify Horizon Radio Edit & Extended Mix were NOT touched
  assert.equal(await fs.pathExists(verRadio), true)
  assert.equal(await fs.pathExists(verExtended), true)

  // Verify Master file exists in destination folder and playlists + cues were preserved on Master
  const expectedClubMasterPath = path.join(destDir, 'club-anthem.wav')
  assert.equal(await fs.pathExists(expectedClubMasterPath), true)
  const consolidatedClubMaster = nextLibrary.tracks.find((t) => t.path === expectedClubMasterPath)
  assert.ok(consolidatedClubMaster)
  assert.ok(consolidatedClubMaster.cues.some((c) => c.name === 'Intro') && consolidatedClubMaster.cues.some((c) => c.name === 'Drop'), 'Both cues must be merged onto Master')
  assert.ok(nextLibrary.playlists[0].trackIds.includes(consolidatedClubMaster.id), 'Playlist 1 must point to Master')
  assert.ok(nextLibrary.playlists[1].trackIds.includes(consolidatedClubMaster.id), 'Playlist 2 must point to Master')

  // Verify external DJ software databases were repaired to expectedClubMasterPath
  const reparsedRb = parseRekordboxXml(await fs.readFile(rbXmlPath, 'utf8'))
  assert.ok(reparsedRb.tracks.every((t) => path.resolve(t.path) === path.resolve(expectedClubMasterPath)))

  const reparsedSeratoDb = parseSeratoDatabase(await fs.readFile(seratoDbPath))
  assert.ok(reparsedSeratoDb.tracks.every((t) => path.resolve(t.path) === path.resolve(expectedClubMasterPath)))

  const reparsedCrate = parseSeratoCrate(await fs.readFile(seratoCratePath))
  assert.ok(Array.isArray(reparsedCrate) && reparsedCrate.length === 2)
  assert.ok(reparsedCrate.every((p) => path.resolve(p) === path.resolve(expectedClubMasterPath)))

  const reparsedVdj = parseVirtualDjXml(await fs.readFile(vdjXmlPath, 'utf8'))
  assert.ok(reparsedVdj.tracks.every((t) => path.resolve(t.path) === path.resolve(expectedClubMasterPath)))

  const edbVerify = new DatabaseSync(engineDbPath)
  const engineRows = edbVerify.prepare('SELECT path FROM Track').all()
  edbVerify.close()
  assert.equal(path.resolve(engineRows[0].path), path.resolve(expectedClubMasterPath))

  // 4. Undo & Restore Original Paths + External DJ DB Backups
  const undoRes = await undoConsolidation({ report })
  assert.equal(undoRes.success, true, `Undo failed: ${JSON.stringify(undoRes.errors)}`)
  assert.equal(await fs.pathExists(exact1), true, 'exact1 restored')
  assert.equal(await fs.pathExists(exact2), true, 'exact2 restored')
  assert.equal(await fs.pathExists(exact3), true, 'exact3 restored')
  assert.equal(await fs.pathExists(lqCopy), true, 'lqCopy restored')

  const restoredRb = parseRekordboxXml(await fs.readFile(rbXmlPath, 'utf8'))
  assert.ok(restoredRb.tracks.some((t) => path.resolve(t.path) === path.resolve(exact2)))
  assert.ok(restoredRb.tracks.some((t) => path.resolve(t.path) === path.resolve(exact3)))

  // 5. Option C + Hardlink on same volume + Quarantine Purge
  const origHash = await computeFileSha256(exact1)
  const scan2 = await detectDuplicateGroups({
    tracks: [tExact1, tExact2],
    playlists: [],
    computeHashes: true,
    computeFingerprints: false,
  })
  const hlRes = await executeConsolidation({
    groups: scan2.groups,
    strategy: CONSOLIDATION_STRATEGIES.KEEP_BEST,
    redirectionMode: REDIRECTION_MODES.HARDLINK,
    quarantineRoot,
    backupRoot,
  })
  assert.equal(hlRes.report.verified, true)
  const stat1 = await fs.stat(exact1)
  const stat2 = await fs.stat(exact2)
  assert.equal(stat1.ino, stat2.ino, 'Hardlink should share inode on same volume')
  assert.equal(await computeFileSha256(exact2), origHash)

  const purgeRes = await purgeQuarantineJob({ report: hlRes.report })
  assert.equal(purgeRes.success, true)
  assert.equal(purgeRes.purgedCount, 1)

  // 6. Test unrepairable reference (`rekordbox-db` master.db) retains original file safely
  const fakeMasterDb = path.join(rbDir, 'master.db')
  await fs.writeFile(fakeMasterDb, 'SQLite format 3\0')
  const scanProtected = await detectDuplicateGroups({
    tracks: [tHq, tLq],
    playlists: [],
    externalSources: { rekordboxDbPaths: [fakeMasterDb] },
    computeHashes: true,
    computeFingerprints: true,
  })
  const protectedRes = await executeConsolidation({
    groups: scanProtected.groups,
    strategy: CONSOLIDATION_STRATEGIES.KEEP_BEST,
    quarantineRoot,
    backupRoot,
  })
  assert.equal(protectedRes.report.retainedManual.length, 1, 'Unrepairable reference must retain file in place')
  assert.equal(await fs.pathExists(lqCopy), true, 'Original file must remain untouched when repair cannot be automated')

  console.log('duplicates-consolidation.test: ok')
} finally {
  await fs.remove(tmp)
}
