import crypto from 'crypto'
import path from 'path'
import fs from 'fs-extra'

/**
 * 64x64 Disk Thumbnail Cache
 *
 * Caches small 64x64 artwork thumbnails on disk keyed by image hash so
 * scrolling 25,000+ track rows never decodes full-res 1000x1000+ covers into RAM.
 */
export class ArtworkThumbnailCache {
  constructor(cacheDir, resizeFn = null) {
    this.cacheDir = cacheDir
    this.resizeFn = resizeFn
    this.memIndex = new Map()
  }

  getKey(bufferOrPath) {
    return crypto.createHash('sha1').update(bufferOrPath).digest('hex')
  }

  async getOrCreateThumbnail({ keySource, imageBuffer, ext = '.jpg' }) {
    await fs.ensureDir(this.cacheDir)
    const key = this.getKey(keySource || imageBuffer)
    if (this.memIndex.has(key)) return this.memIndex.get(key)

    const safeExt = /\.(png|webp|jpg|jpeg)$/i.test(ext) ? ext.toLowerCase() : '.jpg'
    const outPath = path.join(this.cacheDir, `${key}-64x64${safeExt}`)
    if (await fs.pathExists(outPath)) {
      this.memIndex.set(key, outPath)
      return outPath
    }

    let finalBuffer = imageBuffer
    if (typeof this.resizeFn === 'function' && imageBuffer) {
      try {
        const resized = await this.resizeFn(imageBuffer, 64, 64)
        if (resized && resized.length > 0) finalBuffer = resized
      } catch {
        // fallback to original buffer if resize fails
      }
    }

    await fs.writeFile(outPath, finalBuffer)
    this.memIndex.set(key, outPath)
    return outPath
  }
}
