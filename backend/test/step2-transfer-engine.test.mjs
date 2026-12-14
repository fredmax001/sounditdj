import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import fs from 'fs-extra'
import {
  runPreflightCheck,
  executeVerifiedTransfer,
  cancelTransferJob,
} from '../src/library/transferEngine.js'

async function run() {
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'soundit-xfer-step2-'))
  const srcDir = path.join(tmpRoot, 'usb')
  const destDir = path.join(tmpRoot, 'local')
  await fs.ensureDir(srcDir)
  await fs.ensureDir(destDir)

  try {
    // 1. Pre-flight check catches missing files
    const badPreflight = await runPreflightCheck({
      sourcePaths: [path.join(srcDir, 'does-not-exist.mp3')],
      destinationDir: destDir,
    })
    assert.equal(badPreflight.ok, false, 'Preflight should fail on missing source files')
    assert.ok(badPreflight.errors.length > 0, 'Preflight should report errors')

    // 2. Verified transfer copies files and verifies byte sizes without modifying source
    const track1 = path.join(srcDir, 'track1.mp3')
    const track2 = path.join(srcDir, 'track2.flac')
    const buf1 = Buffer.alloc(1024 * 64, 0x41)
    const buf2 = Buffer.alloc(1024 * 32, 0x42)
    await fs.writeFile(track1, buf1)
    await fs.writeFile(track2, buf2)

    const progressEvents = []
    const res = await executeVerifiedTransfer({
      jobId: 'test-xfer-ok',
      operation: 'import-from-usb',
      sourcePaths: [track1, track2],
      destinationDir: destDir,
      onProgress: (ev) => progressEvents.push(ev),
    })

    assert.equal(res.status, 'completed', 'Transfer should complete')
    assert.equal(res.completedCount, 2, 'Should complete both tracks')
    assert.equal(res.transferredFiles.length, 2, 'Should return 2 transferred files')
    assert.equal((await fs.stat(res.transferredFiles[0].destPath)).size, buf1.length, 'Verified byte size 1')
    assert.equal((await fs.stat(res.transferredFiles[1].destPath)).size, buf2.length, 'Verified byte size 2')
    assert.equal(await fs.pathExists(track1), true, 'Original USB file must remain untouched')
    assert.ok(progressEvents.some((e) => e.status === 'preflight'), 'Should emit preflight event')
    assert.ok(progressEvents.some((e) => e.status === 'transferring'), 'Should emit transferring event')

    // 3. Cancellation mid-transfer cleans up .part files and leaves no corrupt target
    const cancelDest = path.join(tmpRoot, 'cancel-dest')
    await fs.ensureDir(cancelDest)
    const bigFile = path.join(srcDir, 'big-set.wav')
    await fs.writeFile(bigFile, Buffer.alloc(1024 * 1024 * 8, 0x43))

    const jobId = 'test-xfer-cancel'
    const transferPromise = executeVerifiedTransfer({
      jobId,
      operation: 'import-from-usb',
      sourcePaths: [bigFile],
      destinationDir: cancelDest,
      onProgress: (ev) => {
        if (ev.status === 'transferring') {
          cancelTransferJob(jobId)
        }
      },
    })

    const cancelRes = await transferPromise
    assert.equal(cancelRes.status, 'cancelled', 'Cancelled job should report cancelled status')
    const leftover = await fs.readdir(cancelDest)
    assert.equal(leftover.length, 0, 'Cancellation must clean up all .part and partial files')

    console.log('Step 2 transfer pre-flight, verification, and cancellation cleanup tests passed!')
  } finally {
    await fs.remove(tmpRoot)
  }
}

run().catch((err) => {
  console.error(err)
  process.exit(1)
})
