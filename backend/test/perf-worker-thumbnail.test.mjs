import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import fs from 'fs-extra'
import { AnalysisWorkerPool, getWorkerPoolSize } from '../src/library/analysisWorkerPool.js'
import { LocalAnalysisCache } from '../src/library/analysisCache.js'
import { ArtworkThumbnailCache } from '../src/library/thumbnailCache.js'

async function run() {
  const poolSize = getWorkerPoolSize()
  assert.ok(poolSize >= 1 && poolSize <= 4, `Pool size must be capped 1..4 (got ${poolSize})`)

  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'soundit-worker-thumb-'))
  try {
    // 1. WorkerPool skips cached tracks and throttles progress events
    const cacheFile = path.join(tmpRoot, 'cache.json')
    const cache = new LocalAnalysisCache(cacheFile)
    await cache.upsertBatch([
      {
        id: 'cached-1',
        path: '/fake/cached-1.mp3',
        fileSize: 1234,
        mtimeMs: 1700000000000,
        bpm: 128,
        key: '9A',
      },
    ])

    const pool = new AnalysisWorkerPool({ cache, throttleMs: 250 })
    const progressCalls = []
    const res = await pool.processTracks(
      [
        { id: 'cached-1', path: '/fake/cached-1.mp3', fileSize: 1234, mtimeMs: 1700000000000 },
        { id: 'missing-1', path: path.join(tmpRoot, 'nonexistent.mp3') },
      ],
      { onProgress: (p) => progressCalls.push(p) }
    )

    assert.equal(res.skippedCached, 1, 'Should skip already-cached track by (path, size, mtimeMs)')
    assert.equal(res.failed, 1, 'Should gracefully handle unreadable/missing file in worker')
    assert.ok(progressCalls.length >= 1, 'Should emit throttled progress updates')

    // 2. 64x64 Thumbnail Cache deduplicates and persists on disk
    let resizeCalls = 0
    const thumbCache = new ArtworkThumbnailCache(path.join(tmpRoot, 'thumbs'), async (buf) => {
      resizeCalls += 1
      return buf.subarray(0, 64)
    })
    const rawArt = Buffer.alloc(1024, 0xaa)
    const p1 = await thumbCache.getOrCreateThumbnail({ keySource: rawArt, imageBuffer: rawArt, ext: '.jpg' })
    const p2 = await thumbCache.getOrCreateThumbnail({ keySource: rawArt, imageBuffer: rawArt, ext: '.jpg' })
    assert.equal(p1, p2, 'Cache hit should return identical thumbnail path')
    assert.equal(resizeCalls, 1, 'Resize should only run once per unique artwork')
    assert.equal((await fs.stat(p1)).size, 64, 'Thumbnail saved on disk')

    console.log('WorkerPool & 64x64 ArtworkThumbnailCache tests passed!')
  } finally {
    await fs.remove(tmpRoot)
  }
}

run().catch((err) => {
  console.error(err)
  process.exit(1)
})
