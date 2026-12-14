import path from 'path'
import fs from 'fs-extra'
import crypto from 'crypto'

const activeControllers = new Map()

export function cancelTransferJob(jobId) {
  const controller = activeControllers.get(String(jobId))
  if (controller) {
    controller.abort()
    return true
  }
  return false
}

/**
 * Pre-flight checks before starting any file transfer:
 * 1. Validate source file paths exist & are regular files.
 * 2. Ensure destination directory exists and is writable.
 * 3. Verify destination has sufficient free disk space.
 */
export async function runPreflightCheck({ sourcePaths = [], destinationDir }) {
  const errors = []
  const warnings = []
  const validFiles = []
  let totalBytes = 0

  if (!destinationDir) {
    errors.push('Destination directory is required')
    return { ok: false, errors, warnings, validFiles, totalBytes, freeBytes: 0 }
  }

  for (const src of sourcePaths) {
    if (!src || typeof src !== 'string') {
      warnings.push('Skipped empty or invalid file path')
      continue
    }
    try {
      const stat = await fs.stat(src)
      if (!stat.isFile()) {
        warnings.push(`Skipped non-file path: ${src}`)
        continue
      }
      totalBytes += stat.size
      validFiles.push({ srcPath: src, size: stat.size, filename: path.basename(src) })
    } catch {
      errors.push(`Source file not found or unreadable: ${src}`)
    }
  }

  if (validFiles.length === 0) {
    errors.push('No valid source files to transfer')
  }

  // Verify destination write access
  try {
    await fs.ensureDir(destinationDir)
    const probeFile = path.join(destinationDir, `.soundit-write-test-${crypto.randomBytes(4).toString('hex')}`)
    await fs.writeFile(probeFile, '')
    await fs.remove(probeFile)
  } catch (err) {
    errors.push(`Destination is not writable (${destinationDir}): ${err.message}`)
  }

  // Verify available disk space
  let freeBytes = 0
  try {
    const statfs = await fs.statfs(destinationDir)
    freeBytes = Number(statfs.bavail) * Number(statfs.bsize)
    if (freeBytes > 0 && totalBytes > freeBytes) {
      errors.push(
        `Insufficient disk space on destination: need ${totalBytes} bytes, only ${freeBytes} bytes free`
      )
    }
  } catch {
    warnings.push('Could not verify free disk space via statfs')
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    validFiles,
    totalBytes,
    freeBytes,
  }
}

/**
 * Copy a single file via a temporary .part file with AbortSignal support
 * and post-transfer byte-size verification. Cleans up .part on cancel/error.
 */
export async function copyFileVerified({ srcPath, destPath, expectedBytes, signal, onChunk }) {
  const partPath = `${destPath}.part-${crypto.randomBytes(4).toString('hex')}`

  const cleanupPart = async () => {
    try {
      await fs.remove(partPath)
    } catch {
      // ignore cleanup error
    }
  }

  if (signal?.aborted) {
    throw new Error('Transfer cancelled')
  }

  try {
    await new Promise((resolve, reject) => {
      const readStream = fs.createReadStream(srcPath)
      const writeStream = fs.createWriteStream(partPath)
      let settled = false

      const fail = async (err) => {
        if (settled) return
        settled = true
        readStream.destroy()
        writeStream.destroy()
        await cleanupPart()
        reject(err)
      }

      const onAbort = () => {
        fail(new Error('Transfer cancelled'))
      }

      if (signal) {
        if (signal.aborted) {
          onAbort()
          return
        }
        signal.addEventListener('abort', onAbort, { once: true })
      }

      readStream.on('data', (chunk) => {
        onChunk?.(chunk.length)
      })
      readStream.on('error', fail)
      writeStream.on('error', fail)
      writeStream.on('finish', () => {
        if (settled) return
        settled = true
        if (signal) signal.removeEventListener('abort', onAbort)
        resolve()
      })

      readStream.pipe(writeStream)
    })

    // Post-transfer verification: confirm existence and exact byte size
    const partStat = await fs.stat(partPath)
    if (!partStat.isFile()) {
      throw new Error(`Verification failed: ${partPath} is not a file`)
    }
    if (typeof expectedBytes === 'number' && expectedBytes >= 0 && partStat.size !== expectedBytes) {
      throw new Error(
        `Verification failed for ${path.basename(destPath)}: expected ${expectedBytes} bytes, got ${partStat.size}`
      )
    }

    await fs.move(partPath, destPath, { overwrite: true })
    return { destPath, size: partStat.size }
  } catch (err) {
    await cleanupPart()
    throw err
  }
}

/**
 * Execute a verified batch file transfer emitting TransferJob-shaped progress updates.
 */
export async function executeVerifiedTransfer({
  jobId = `xfer-${Date.now()}`,
  operation = 'copy',
  sourcePaths = [],
  destinationDir,
  resolveTargetPath,
  onProgress,
}) {
  const controller = new AbortController()
  activeControllers.set(String(jobId), controller)

  const emit = (patch) => {
    onProgress?.({
      id: jobId,
      operation,
      ...patch,
    })
  }

  emit({
    status: 'preflight',
    currentFile: null,
    completedCount: 0,
    totalCount: sourcePaths.length,
    bytesTransferred: 0,
    totalBytes: 0,
    warnings: [],
    errors: [],
  })

  try {
    const preflight = await runPreflightCheck({ sourcePaths, destinationDir })
    if (!preflight.ok) {
      const result = {
        id: jobId,
        operation,
        status: 'failed',
        currentFile: null,
        completedCount: 0,
        totalCount: sourcePaths.length,
        bytesTransferred: 0,
        totalBytes: preflight.totalBytes,
        warnings: preflight.warnings,
        errors: preflight.errors,
        transferredFiles: [],
      }
      emit(result)
      return result
    }

    const { validFiles, totalBytes, warnings } = preflight
    let bytesTransferred = 0
    let completedCount = 0
    const transferredFiles = []

    for (const item of validFiles) {
      if (controller.signal.aborted) {
        throw new Error('Transfer cancelled')
      }

      let destPath = resolveTargetPath
        ? resolveTargetPath(item.srcPath, destinationDir)
        : path.join(destinationDir, item.filename)

      if (!resolveTargetPath && (await fs.pathExists(destPath))) {
        const ext = path.extname(item.filename)
        const stem = path.basename(item.filename, ext)
        destPath = path.join(destinationDir, `${stem}-${Date.now().toString(36)}${ext}`)
      }

      await fs.ensureDir(path.dirname(destPath))

      emit({
        status: 'transferring',
        currentFile: item.filename,
        completedCount,
        totalCount: validFiles.length,
        bytesTransferred,
        totalBytes,
        warnings,
        errors: [],
      })

      const verified = await copyFileVerified({
        srcPath: item.srcPath,
        destPath,
        expectedBytes: item.size,
        signal: controller.signal,
        onChunk: (chunkLen) => {
          bytesTransferred += chunkLen
          emit({
            status: 'transferring',
            currentFile: item.filename,
            completedCount,
            totalCount: validFiles.length,
            bytesTransferred,
            totalBytes,
            warnings,
            errors: [],
          })
        },
      })

      completedCount += 1
      transferredFiles.push({ srcPath: item.srcPath, destPath: verified.destPath, size: verified.size })
    }

    const done = {
      id: jobId,
      operation,
      status: 'completed',
      currentFile: null,
      completedCount,
      totalCount: validFiles.length,
      bytesTransferred,
      totalBytes,
      warnings,
      errors: [],
      transferredFiles,
    }
    emit(done)
    return done
  } catch (err) {
    const isCancel = /cancelled/i.test(err.message)
    const failed = {
      id: jobId,
      operation,
      status: isCancel ? 'cancelled' : 'failed',
      currentFile: null,
      completedCount: 0,
      totalCount: sourcePaths.length,
      bytesTransferred: 0,
      totalBytes: 0,
      warnings: [],
      errors: [err.message],
      transferredFiles: [],
    }
    emit(failed)
    return failed
  } finally {
    activeControllers.delete(String(jobId))
  }
}
