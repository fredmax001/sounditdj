import crypto from 'crypto'
import path from 'path'
import fs from 'fs-extra'

const MAX_MEMORY_ENTRIES = 5000

export function computeFileSignature({ filePath, size = 0, mtimeMs = 0 }) {
  const normalizedPath = String(filePath || '')
  const normalizedSize = Number(size) || 0
  const normalizedMtime = Math.round(Number(mtimeMs) || 0)
  return crypto
    .createHash('sha1')
    .update(`${normalizedPath}|${normalizedSize}|${normalizedMtime}`)
    .digest('hex')
}

export class LocalAnalysisCache {
  constructor(cacheFilePath) {
    this.cacheFilePath = cacheFilePath
    this.entries = new Map()
    this.loaded = false
  }

  async load() {
    if (this.loaded) return
    this.loaded = true
    if (!this.cacheFilePath) return
    try {
      if (await fs.pathExists(this.cacheFilePath)) {
        const data = await fs.readJson(this.cacheFilePath)
        const items = data?.entries && typeof data.entries === 'object' ? data.entries : {}
        for (const [sig, val] of Object.entries(items)) {
          if (val && typeof val === 'object') {
            this.entries.set(sig, val)
          }
        }
      }
    } catch {
      // ignore corrupt cache file and rebuild cleanly
    }
  }

  async persist() {
    if (!this.cacheFilePath) return
    await fs.ensureDir(path.dirname(this.cacheFilePath))
    const obj = {}
    for (const [k, v] of this.entries.entries()) {
      obj[k] = v
    }
    const tmpPath = `${this.cacheFilePath}.tmp`
    await fs.writeJson(tmpPath, { version: 1, updatedAt: new Date().toISOString(), entries: obj })
    await fs.move(tmpPath, this.cacheFilePath, { overwrite: true })
  }

  async getByTrackMeta(track) {
    await this.load()
    const filePath = track?.path || track?.filePath
    if (!filePath) return null
    let size = track?.fileSize ?? track?.size
    let mtimeMs = track?.mtimeMs ?? track?.modifiedMs
    if (size == null || mtimeMs == null) {
      try {
        const stat = await fs.stat(filePath)
        size = stat.size
        mtimeMs = stat.mtimeMs
      } catch {
        return null
      }
    }
    const sig = computeFileSignature({ filePath, size, mtimeMs })
    return this.entries.get(sig) || null
  }

  async lookupBatch(tracks = []) {
    await this.load()
    const hits = {}
    for (const track of tracks) {
      if (!track) continue
      const cached = await this.getByTrackMeta(track)
      if (cached) {
        hits[String(track.id || track.path || track.filePath)] = cached
      }
    }
    return hits
  }

  async upsertBatch(records = []) {
    await this.load()
    let updated = 0
    for (const rec of records) {
      const filePath = rec?.path || rec?.filePath
      if (!filePath) continue
      let size = rec?.fileSize ?? rec?.size
      let mtimeMs = rec?.mtimeMs ?? rec?.modifiedMs
      if (size == null || mtimeMs == null) {
        try {
          const stat = await fs.stat(filePath)
          size = stat.size
          mtimeMs = stat.mtimeMs
        } catch {
          continue
        }
      }
      const sig = computeFileSignature({ filePath, size, mtimeMs })
      if (this.entries.has(sig)) this.entries.delete(sig)
      this.entries.set(sig, {
        signature: sig,
        bpm: rec.bpm ?? null,
        key: rec.key ?? null,
        duration: rec.duration ?? null,
        waveform_data: Array.isArray(rec.waveform_data) ? rec.waveform_data : null,
        title: rec.title ?? null,
        artist: rec.artist ?? null,
        album: rec.album ?? null,
        genre: rec.genre ?? null,
        analyzed_at: rec.analyzed_at || new Date().toISOString(),
      })
      if (this.entries.size > MAX_MEMORY_ENTRIES) {
        const oldest = this.entries.keys().next().value
        if (oldest !== undefined) this.entries.delete(oldest)
      }
      updated += 1
    }
    if (updated > 0) {
      await this.persist()
    }
    return updated
  }
}
