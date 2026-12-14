import os from 'os'
import path from 'path'
import { fileURLToPath } from 'url'
import { Worker } from 'worker_threads'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const WORKER_PATH = path.join(__dirname, 'analysisWorker.js')

export function getWorkerPoolSize() {
  return Math.max(1, Math.min(4, os.cpus().length - 1))
}

/**
 * Bounded Worker Thread pool for scanning & analyzing tracks off the main thread,
 * skipping already-cached (filePath, fileSize, mtimeMs) records and throttling
 * progress events to at most once every 250ms.
 */
export class AnalysisWorkerPool {
  constructor({ concurrency = getWorkerPoolSize(), cache = null, throttleMs = 250 } = {}) {
    this.concurrency = Math.max(1, Math.min(4, concurrency))
    this.cache = cache
    this.throttleMs = throttleMs
  }

  async processTracks(tracks = [], { onProgress, signal } = {}) {
    const total = tracks.length
    if (total === 0) return { results: [], completed: 0, skippedCached: 0, failed: 0 }

    let completed = 0
    let skippedCached = 0
    let failed = 0
    let lastEmit = 0
    const results = new Array(total)

    const emitProgress = (force = false, currentTitle = '') => {
      if (!onProgress) return
      const now = Date.now()
      if (!force && now - lastEmit < this.throttleMs) return
      lastEmit = now
      onProgress({
        completed,
        total,
        skippedCached,
        failed,
        currentTitle,
      })
    }

    // Check cache hits first in O(1) per track
    const pendingIndices = []
    if (this.cache) {
      const hits = await this.cache.lookupBatch(tracks)
      for (let i = 0; i < tracks.length; i += 1) {
        const t = tracks[i]
        const hit = hits[String(t.id || t.path || t.filePath)]
        if (hit) {
          results[i] = { ok: true, cached: true, result: { ...t, ...hit } }
          completed += 1
          skippedCached += 1
        } else {
          pendingIndices.push(i)
        }
      }
      if (skippedCached > 0) emitProgress(true)
    } else {
      for (let i = 0; i < tracks.length; i += 1) pendingIndices.push(i)
    }

    if (pendingIndices.length === 0) {
      emitProgress(true)
      return { results, completed, skippedCached, failed }
    }

    let cursor = 0
    const workerCount = Math.min(this.concurrency, pendingIndices.length)

    const runWorker = () =>
      new Promise((resolve) => {
        const worker = new Worker(WORKER_PATH)
        let activeResolve = null

        const finishWorker = () => {
          worker.terminate().catch(() => {})
          resolve()
        }

        const nextJob = () => {
          if (signal?.aborted || cursor >= pendingIndices.length) {
            finishWorker()
            return
          }
          const idx = pendingIndices[cursor++]
          const track = tracks[idx]
          const filePath = track?.path || track?.filePath
          activeResolve = { idx, track }
          worker.postMessage({ id: idx, filePath })
        }

        worker.on('message', (msg) => {
          const { idx, track } = activeResolve || {}
          if (msg.ok) {
            results[idx] = { ok: true, cached: false, result: { ...track, ...msg.result } }
          } else {
            failed += 1
            results[idx] = { ok: false, error: msg.error, result: track }
          }
          completed += 1
          emitProgress(false, track?.title || track?.filename || '')
          nextJob()
        })

        worker.on('error', (err) => {
          if (activeResolve) {
            failed += 1
            completed += 1
            results[activeResolve.idx] = { ok: false, error: err.message, result: activeResolve.track }
          }
          finishWorker()
        })

        nextJob()
      })

    await Promise.all(Array.from({ length: workerCount }, () => runWorker()))
    emitProgress(true)

    if (this.cache) {
      const fresh = results
        .filter((r) => r?.ok && !r.cached && r.result)
        .map((r) => r.result)
      if (fresh.length > 0) {
        await this.cache.upsertBatch(fresh).catch(() => {})
      }
    }

    return { results, completed, skippedCached, failed }
  }
}
