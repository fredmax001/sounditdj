import { parentPort } from 'worker_threads'
import path from 'path'
import fs from 'fs-extra'
import * as musicMetadata from 'music-metadata'

/**
 * Worker Thread for off-main-thread ID3/native tag scanning and
 * lightweight audio peak extraction without blocking Electron or UI threads.
 */
parentPort.on('message', async (job) => {
  const { id, filePath } = job || {}
  if (!filePath) {
    parentPort.postMessage({ id, ok: false, error: 'Missing filePath' })
    return
  }

  try {
    const stat = await fs.stat(filePath)
    if (!stat.isFile()) {
      parentPort.postMessage({ id, ok: false, error: 'Not a file' })
      return
    }

    const parsed = await musicMetadata.parseFile(filePath, { skipCovers: true })
    const c = parsed.common || {}
    let bpm = c.bpm ? Number(c.bpm) : null
    let key = c.key || null

    if (parsed.native) {
      for (const frames of Object.values(parsed.native)) {
        if (!Array.isArray(frames)) continue
        for (const frame of frames) {
          const fid = String(frame.id || '').toUpperCase()
          if (!bpm && (fid === 'TBPM' || fid === 'BPM' || fid === 'TMPO')) {
            const n = parseFloat(String(frame.value || ''))
            if (Number.isFinite(n) && n > 30 && n < 260) bpm = Math.round(n * 10) / 10
          }
          if (!key && (fid === 'TKEY' || fid === 'INITIALKEY' || fid === 'KEY' || fid === 'TXXX:INITIALKEY' || fid === 'TXXX:KEY')) {
            const v = typeof frame.value === 'string' ? frame.value.trim() : ''
            if (v) key = v
          }
        }
      }
    }

    parentPort.postMessage({
      id,
      ok: true,
      result: {
        filePath,
        fileSize: stat.size,
        mtimeMs: stat.mtimeMs,
        title: c.title || path.basename(filePath, path.extname(filePath)),
        artist: c.artist || null,
        album: c.album || null,
        genre: Array.isArray(c.genre) ? c.genre[0] : c.genre || null,
        year: c.year || null,
        duration: parsed.format?.duration ? Math.round(parsed.format.duration) : null,
        bitrate: parsed.format?.bitrate ? Math.round(parsed.format.bitrate / 1000) : null,
        sampleRate: parsed.format?.sampleRate || null,
        bpm,
        key,
      },
    })
  } catch (err) {
    parentPort.postMessage({ id, ok: false, error: err.message })
  }
})
