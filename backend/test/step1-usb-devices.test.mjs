import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import fs from 'fs-extra'
import {
  isInternalSystemVolume,
  browseDevice,
  browseDeviceTracks,
  inspectDeviceLibrary,
} from '../src/library/devices.js'

async function run() {
  // 1. macOS internal & system volume filtering
  assert.equal(
    isInternalSystemVolume({ mountPoint: '/', volumeName: 'Macintosh HD', platform: 'darwin', isInternal: true }),
    true,
    'Should exclude macOS root volume'
  )
  assert.equal(
    isInternalSystemVolume({ mountPoint: '/Volumes/Macintosh HD', volumeName: 'Macintosh HD', platform: 'darwin', isInternal: false }),
    true,
    'Should exclude Macintosh HD by name'
  )
  assert.equal(
    isInternalSystemVolume({ mountPoint: '/System/Volumes/Data', volumeName: 'Data', platform: 'darwin', isInternal: false }),
    true,
    'Should exclude /System/Volumes/*'
  )
  assert.equal(
    isInternalSystemVolume({ mountPoint: '/Volumes/Recovery', volumeName: 'Recovery', platform: 'darwin', isInternal: false }),
    true,
    'Should exclude Recovery volume'
  )
  assert.equal(
    isInternalSystemVolume({ mountPoint: '/Volumes/DJ_USB', volumeName: 'DJ_USB', platform: 'darwin', isInternal: false }),
    false,
    'Should allow external macOS USB volume'
  )

  // 2. Windows internal & system drive filtering
  assert.equal(
    isInternalSystemVolume({ mountPoint: 'C:\\', volumeName: 'Windows', platform: 'win32', isInternal: false }),
    true,
    'Should exclude Windows C:\\ system drive'
  )
  assert.equal(
    isInternalSystemVolume({ mountPoint: 'E:\\', volumeName: 'CDJ_STICK', platform: 'win32', isInternal: false }),
    false,
    'Should allow external Windows USB drive'
  )

  // 3. Directory scanning & DJ format detection on temp USB fixture
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'soundit-usb-step1-'))
  try {
    await fs.ensureDir(path.join(tmpRoot, 'Music', 'House'))
    await fs.ensureDir(path.join(tmpRoot, 'PIONEER', 'rekordbox'))
    await fs.ensureDir(path.join(tmpRoot, '_Serato_', 'Subcrates'))

    await fs.writeFile(path.join(tmpRoot, 'Music', 'House', 'Track_One.mp3'), Buffer.from('fake-mp3-1'))
    await fs.writeFile(path.join(tmpRoot, 'Music', 'Track_Two.flac'), Buffer.from('fake-flac-2'))
    await fs.writeFile(path.join(tmpRoot, 'Music', 'notes.txt'), 'ignore me')
    await fs.writeFile(path.join(tmpRoot, 'PIONEER', 'rekordbox', 'export.pdb'), Buffer.from('pdb-stub'))
    await fs.writeFile(path.join(tmpRoot, '_Serato_', 'Subcrates', 'Warmup.crate'), Buffer.from('crate-stub'))

    const rootListing = await browseDevice(tmpRoot, '')
    assert.ok(rootListing.some((e) => e.name === 'Music' && e.type === 'directory'), 'Should list Music directory')

    const tracks = await browseDeviceTracks(tmpRoot, '')
    assert.equal(tracks.length, 2, 'Should scan nested audio files and ignore non-audio files')
    assert.ok(tracks.some((t) => t.filename === 'Track_One.mp3'), 'Should include MP3 track')
    assert.ok(tracks.some((t) => t.filename === 'Track_Two.flac'), 'Should include FLAC track')

    const libInfo = await inspectDeviceLibrary(tmpRoot)
    assert.ok(libInfo.detected.includes('rekordbox-usb'), 'Should detect Pioneer rekordbox USB folder')
    assert.ok(libInfo.detected.includes('serato'), 'Should detect Serato USB folder')

    console.log('Step 1 USB device filtering and directory scanning tests passed!')
  } finally {
    await fs.remove(tmpRoot)
  }
}

run().catch((err) => {
  console.error(err)
  process.exit(1)
})
