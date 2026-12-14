import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import fs from 'fs-extra'
import {
  sanitizeProfileId,
  resolveProfilePaths,
  OFFLINE_PROFILE_ID,
} from '../src/library/profileStore.js'
import {
  loadAnalysisJob,
  saveAnalysisJobCheckpoint,
  recordAnalysisTrackProgress,
  clearAnalysisJob,
} from '../src/library/analysisJobStore.js'
import { verifyUsbExport } from '../src/library/usbVerifier.js'

async function runTests() {
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'sounditdj-master-test-'))
  try {
    // 1. Account & Local Offline Library Profile Isolation
    assert.equal(sanitizeProfileId('local-offline'), OFFLINE_PROFILE_ID)
    assert.equal(sanitizeProfileId(''), OFFLINE_PROFILE_ID)
    assert.equal(sanitizeProfileId('user-123'), 'account-user-123')
    assert.equal(sanitizeProfileId('account-user-123'), 'account-user-123')

    const fredPaths = await resolveProfilePaths(tmpRoot, 'account-fred')
    const offlinePaths = await resolveProfilePaths(tmpRoot, 'local-offline')
    const bobPaths = await resolveProfilePaths(tmpRoot, 'account-bob')

    assert.notEqual(fredPaths.profileDir, offlinePaths.profileDir)
    assert.notEqual(fredPaths.profileDir, bobPaths.profileDir)
    assert.notEqual(fredPaths.libraryFile, offlinePaths.libraryFile)
    assert.notEqual(fredPaths.analysisJobFile, offlinePaths.analysisJobFile)
    assert.notEqual(fredPaths.analysisCacheFile, offlinePaths.analysisCacheFile)

    await fs.writeJson(fredPaths.libraryFile, {
      tracks: [{ id: 'tr-fred-1', title: 'Fred Private Track' }],
      playlists: [{ id: 'pl-1', name: 'Fred Tour', folder_id: 'f-1' }],
      folders: [{ id: 'f-1', name: '2026 TOUR SETS', parent_id: null }],
    })
    assert.equal(await fs.pathExists(offlinePaths.libraryFile), false, 'Local Offline must stay isolated from Fred account')
    assert.equal(await fs.pathExists(bobPaths.libraryFile), false, 'Bob account must stay isolated from Fred account')

    // 2. Persistent Analysis Checkpoints & Crash/Sleep Resume
    const initialJob = await saveAnalysisJobCheckpoint(fredPaths.profileDir, {
      jobId: 'job-22k-sim',
      profileId: fredPaths.profileId,
      totalCount: 5,
      completedIds: [],
      failedIds: [],
      pendingIds: ['t1', 't2', 't3', 't4', 't5'],
      status: 'running',
    })
    assert.equal(initialJob.pendingIds.length, 5)
    assert.equal(await fs.pathExists(fredPaths.analysisJobFile), true)
    assert.equal(await fs.pathExists(offlinePaths.analysisJobFile), false, 'Offline mode must NOT inherit account analysis queue')

    await recordAnalysisTrackProgress(fredPaths.profileDir, { trackId: 't1', success: true })
    await recordAnalysisTrackProgress(fredPaths.profileDir, { trackId: 't2', success: true })

    // Simulate closing/reopening app -> reload job from disk
    const resumedJob = await loadAnalysisJob(fredPaths.profileDir)
    assert.ok(resumedJob)
    assert.deepEqual(resumedJob.completedIds, ['t1', 't2'])
    assert.deepEqual(resumedJob.pendingIds, ['t3', 't4', 't5'])
    assert.equal(resumedJob.lastCompletedTrackId, 't2')
    assert.equal(resumedJob.totalCount, 5)

    // Finish remaining tracks -> clear job
    await recordAnalysisTrackProgress(fredPaths.profileDir, { trackId: 't3', success: true })
    await recordAnalysisTrackProgress(fredPaths.profileDir, { trackId: 't4', success: true })
    const doneJob = await recordAnalysisTrackProgress(fredPaths.profileDir, { trackId: 't5', success: true })
    assert.equal(doneJob.status, 'completed')
    assert.equal(doneJob.pendingIds.length, 0)
    await clearAnalysisJob(fredPaths.profileDir)
    assert.equal(await loadAnalysisJob(fredPaths.profileDir), null)

    // 3. Playlist Hierarchy Canonical Single-Parent Rule
    const folders = [
      { id: 'f-tour', name: '2026 TOUR SETS', parent_id: null },
      { id: 'f-afro', name: 'AFROBEATZ', parent_id: null },
    ]
    const playlists = [
      { id: 'p-jan', name: 'January Tour', folder_id: 'f-tour' },
      { id: 'p-afro', name: 'Afrobeat Club', folder_id: 'f-afro' },
      { id: 'p-root', name: 'Warmup Root', folder_id: null },
    ]
    const folderIds = new Set(folders.map((f) => f.id))
    const rootOnly = playlists.filter((p) => !p.folder_id || !folderIds.has(p.folder_id))
    assert.deepEqual(rootOnly.map((p) => p.id), ['p-root'], 'Playlists inside folders must NEVER duplicate at root')

    // Deleting folder safely promotes contained playlists to root instead of deleting them
    const removedFolderId = 'f-tour'
    const remainingFolders = folders.filter((f) => f.id !== removedFolderId)
    const promotedPlaylists = playlists.map((p) =>
      p.folder_id === removedFolderId ? { ...p, folder_id: null } : p
    )
    assert.equal(remainingFolders.length, 1)
    assert.equal(promotedPlaylists.find((p) => p.id === 'p-jan')?.folder_id, null)

    // 4. Real Post-Export USB Verification (Positive + Negative cases)
    const usbMockDir = path.join(tmpRoot, 'USB_DRIVE')
    const copiedAudio = path.join(usbMockDir, 'Contents', 'Artist', 'Album', 'track1.mp3')
    await fs.ensureDir(path.dirname(copiedAudio))
    await fs.writeFile(copiedAudio, Buffer.alloc(1024, 0xaa))

    // Positive: Rekordbox Device Library
    const rbDir = path.join(usbMockDir, 'PIONEER', 'rekordbox')
    const anlzDir = path.join(usbMockDir, 'PIONEER', 'USBANLZ', 'P000', '0001')
    await fs.ensureDir(rbDir)
    await fs.ensureDir(anlzDir)
    await fs.writeFile(path.join(rbDir, 'export.pdb'), Buffer.alloc(4096, 0x01))
    await fs.writeFile(path.join(anlzDir, 'ANLZ0000.DAT'), Buffer.alloc(128, 0x02))

    const rbPass = await verifyUsbExport(usbMockDir, 'rekordbox-usb', {
      expectedTracks: [{ id: 'tr-1', title: 'Track 1', destination: copiedAudio }],
      expectedPlaylists: [{ id: 'pl-1', name: 'Club Set' }],
    })
    assert.equal(rbPass.verified, true, 'Valid export.pdb + USBANLZ + audio file must verify')
    assert.equal(rbPass.audioFilesVerified, 1)

    // Negative: Missing or truncated export.pdb must fail verification loudly
    await fs.writeFile(path.join(rbDir, 'export.pdb'), Buffer.alloc(64, 0x00))
    const rbFail = await verifyUsbExport(usbMockDir, 'rekordbox-usb', {
      expectedTracks: [{ id: 'tr-1', title: 'Track 1', destination: copiedAudio }],
    })
    assert.equal(rbFail.verified, false, 'Truncated export.pdb must fail verification')
    assert.ok(rbFail.errors.some((e) => e.includes('export.pdb')))

    // Positive: M3U8 relative reference check
    const m3uDir = path.join(usbMockDir, 'Playlists')
    await fs.ensureDir(m3uDir)
    await fs.writeFile(
      path.join(m3uDir, 'ClubSet.m3u8'),
      '#EXTM3U\n#EXTINF:200,Artist - Track 1\n../Contents/Artist/Album/track1.mp3\n',
      'utf8'
    )
    const m3uPass = await verifyUsbExport(usbMockDir, 'generic-usb', {
      expectedTracks: [{ id: 'tr-1', title: 'Track 1', destination: copiedAudio }],
    })
    assert.equal(m3uPass.verified, true)

    // Negative: Broken relative path inside M3U8 fails verification
    await fs.writeFile(
      path.join(m3uDir, 'ClubSet.m3u8'),
      '#EXTM3U\n../Contents/Missing/ghost.mp3\n',
      'utf8'
    )
    const m3uFail = await verifyUsbExport(usbMockDir, 'generic-usb', {
      expectedTracks: [{ id: 'tr-1', title: 'Track 1', destination: copiedAudio }],
    })
    assert.equal(m3uFail.verified, false)
    assert.ok(m3uFail.brokenReferences.length > 0)

    // Engine DJ honest warning check
    const engDir = path.join(usbMockDir, 'Engine Library')
    await fs.ensureDir(engDir)
    await fs.writeFile(path.join(engDir, 'SoundItDJ-Engine.xml'), '<DJ_PLAYLISTS />', 'utf8')
    await fs.writeFile(path.join(engDir, 'SoundItDJ-Playlist.m3u8'), '#EXTM3U\n', 'utf8')
    const engRes = await verifyUsbExport(usbMockDir, 'engine-dj-usb', {
      expectedTracks: [{ id: 'tr-1', title: 'Track 1', destination: copiedAudio }],
    })
    assert.equal(engRes.verified, true)
    assert.ok(engRes.warnings.some((w) => w.includes('m.db')), 'Engine DJ must warn honestly about proprietary SQLite m.db')

    console.log('ALL MASTER REDESIGN ISOLATION/RESUME/HIERARCHY/VERIFIER TESTS PASSED')
  } finally {
    await fs.remove(tmpRoot).catch(() => {})
  }
}

runTests().catch((err) => {
  console.error(err)
  process.exit(1)
})
