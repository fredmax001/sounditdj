import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import fs from 'fs-extra'
import { computeFileSignature, LocalAnalysisCache } from '../src/library/analysisCache.js'

async function run() {
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'soundit-analysis-step3-'))
  const cacheFile = path.join(tmpRoot, 'analysis-cache.json')

  try {
    // 1. Signature uniqueness on path, size, and mtimeMs
    const sigA = computeFileSignature({ filePath: '/Volumes/USB/a.mp3', size: 1000, mtimeMs: 1700000000000 })
    const sigB = computeFileSignature({ filePath: '/Volumes/USB/a.mp3', size: 1001, mtimeMs: 1700000000000 })
    const sigC = computeFileSignature({ filePath: '/Volumes/USB/a.mp3', size: 1000, mtimeMs: 1700000005000 })
    assert.notEqual(sigA, sigB, 'Signature must change when file size changes')
    assert.notEqual(sigA, sigC, 'Signature must change when mtime changes')

    // 2. Local cache persistence & reload without modifying source folder
    const cache1 = new LocalAnalysisCache(cacheFile)
    const usbTrack = {
      id: 'usb-1',
      path: '/Volumes/USB/Track_A.mp3',
      fileSize: 4096000,
      mtimeMs: 1700000000000,
      bpm: 126,
      key: '8A',
      duration: 312.5,
      waveform_data: [0.1, 0.4, 0.8, 0.2],
      title: 'Track A',
      artist: 'DJ Test',
    }
    const updated = await cache1.upsertBatch([usbTrack])
    assert.equal(updated, 1, 'Should upsert 1 entry')

    const cache2 = new LocalAnalysisCache(cacheFile)
    const hits = await cache2.lookupBatch([usbTrack, { id: 'usb-2', path: '/Volumes/USB/Track_B.mp3', fileSize: 123, mtimeMs: 1 }])
    assert.ok(hits['usb-1'], 'Should hit persisted cache for unchanged file signature')
    assert.equal(hits['usb-1'].bpm, 126, 'Should preserve BPM')
    assert.equal(hits['usb-1'].key, '8A', 'Should preserve Camelot key')
    assert.equal(hits['usb-2'], undefined, 'Should miss cache for unanalyzed file')

    // 3. Large folder scale test (1,200 tracks)
    const largeBatch = Array.from({ length: 1200 }, (_, i) => ({
      id: `bulk-${i}`,
      path: `/Volumes/USB/Crate/Track_${i}.mp3`,
      fileSize: 3000000 + i,
      mtimeMs: 1700000000000 + i,
      bpm: 120 + (i % 15),
      key: '9A',
      duration: 240,
      waveform_data: [0.2, 0.5, 0.3],
    }))
    const t0 = Date.now()
    const bulkUpdated = await cache2.upsertBatch(largeBatch)
    const bulkHits = await cache2.lookupBatch(largeBatch)
    const elapsedMs = Date.now() - t0
    assert.equal(bulkUpdated, 1200, 'Should store 1,200 entries')
    assert.equal(Object.keys(bulkHits).length, 1200, 'Should hit all 1,200 entries')
    assert.ok(elapsedMs < 3000, `Large batch should complete quickly (took ${elapsedMs}ms)`)

    console.log(`Step 3 analysis cache & 1,200-track scale tests passed in ${elapsedMs}ms!`)
  } finally {
    await fs.remove(tmpRoot)
  }
}

run().catch((err) => {
  console.error(err)
  process.exit(1)
})
