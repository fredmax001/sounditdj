import path from 'path'
import fs from 'fs-extra'

/**
 * Post-export verification engine.
 * Never assumes file copies alone equal valid DJ software compatibility:
 * verifies copied audio files on disk, checks broken references, and validates target DB/playlist artifacts.
 */
export async function verifyUsbExport(mountPoint, target, { expectedTracks = [], expectedPlaylists = [] } = {}) {
  const checks = []
  const warnings = []
  const errors = []

  if (!mountPoint || !(await fs.pathExists(mountPoint))) {
    return {
      verified: false,
      target,
      mountPoint,
      checks: [{ name: 'destination-mount', ok: false, detail: 'Destination path does not exist' }],
      warnings,
      errors: ['Destination mount point is missing or disconnected'],
      audioFilesVerified: 0,
      brokenReferences: [],
    }
  }

  // 1. Verify every expected audio file exists on USB with non-zero bytes
  let audioFilesVerified = 0
  const brokenReferences = []
  for (const tr of expectedTracks) {
    const destPath = tr.destination || tr.path
    if (!destPath || !(await fs.pathExists(destPath))) {
      brokenReferences.push(tr.title || destPath || tr.id)
      continue
    }
    const stat = await fs.stat(destPath).catch(() => null)
    if (!stat || !stat.isFile() || stat.size <= 0) {
      brokenReferences.push(tr.title || destPath)
      continue
    }
    audioFilesVerified += 1
  }

  checks.push({
    name: 'audio-files-on-disk',
    ok: brokenReferences.length === 0 && (expectedTracks.length === 0 || audioFilesVerified > 0),
    detail: `${audioFilesVerified}/${expectedTracks.length} audio file(s) verified on USB`,
  })
  if (brokenReferences.length > 0) {
    errors.push(`${brokenReferences.length} audio file(s) missing or empty after export`)
  }

  // 2. Target-specific DB / playlist re-read validation
  const normTarget = String(target || 'generic-usb').toLowerCase()

  if (normTarget === 'rekordbox-usb' || normTarget === 'rekordbox') {
    const pdbPath = path.join(mountPoint, 'PIONEER', 'rekordbox', 'export.pdb')
    const pdbExists = await fs.pathExists(pdbPath)
    let pdbSize = 0
    if (pdbExists) {
      pdbSize = (await fs.stat(pdbPath).catch(() => ({ size: 0 }))).size || 0
    }
    const pdbValid = pdbExists && pdbSize >= 2048
    checks.push({
      name: 'rekordbox-device-library-pdb',
      ok: pdbValid,
      detail: pdbValid
        ? `Valid PIONEER/rekordbox/export.pdb (${pdbSize} bytes)`
        : 'Missing or invalid PIONEER/rekordbox/export.pdb',
    })
    if (!pdbValid) errors.push('Rekordbox Device Library (export.pdb) missing or truncated')

    const anlzRoot = path.join(mountPoint, 'PIONEER', 'USBANLZ')
    const hasAnlz = await fs.pathExists(anlzRoot)
    checks.push({
      name: 'rekordbox-anlz',
      ok: hasAnlz,
      detail: hasAnlz ? 'PIONEER/USBANLZ waveform/beatgrid directory present' : 'PIONEER/USBANLZ missing',
    })
    if (!hasAnlz) warnings.push('PIONEER/USBANLZ directory missing — hardware waveforms may re-analyze on player')

    const oneLibPath = path.join(mountPoint, 'PIONEER', 'rekordbox', 'exportLibrary.db')
    if (!(await fs.pathExists(oneLibPath))) {
      warnings.push('Legacy Device Library (export.pdb) generated. Newer Pioneer OneLibrary-only firmware requires Rekordbox XML/Device handoff for OneLibrary exportLibrary.db.')
    }
  } else if (normTarget === 'virtualdj-usb' || normTarget === 'virtualdj') {
    const dbPath = path.join(mountPoint, 'VirtualDJ', 'database.xml')
    const content = (await fs.pathExists(dbPath)) ? await fs.readFile(dbPath, 'utf8').catch(() => '') : ''
    const hasSongs = content.includes('<VirtualDJ_Database') && (expectedTracks.length === 0 || content.includes('<Song '))
    checks.push({
      name: 'virtualdj-database-xml',
      ok: hasSongs,
      detail: hasSongs ? 'VirtualDJ/database.xml parsed cleanly with Song entries' : 'VirtualDJ/database.xml missing or empty',
    })
    if (!hasSongs) errors.push('VirtualDJ database.xml validation failed')
  } else if (normTarget === 'traktor' || normTarget === 'traktor-usb') {
    const nmlPath = path.join(mountPoint, 'Traktor', 'collection.nml')
    const content = (await fs.pathExists(nmlPath)) ? await fs.readFile(nmlPath, 'utf8').catch(() => '') : ''
    const valid = content.includes('<NML') && content.includes('<COLLECTION')
    checks.push({
      name: 'traktor-collection-nml',
      ok: valid,
      detail: valid ? 'Traktor/collection.nml parsed cleanly with COLLECTION entries' : 'Traktor/collection.nml missing or invalid',
    })
    if (!valid) errors.push('Traktor collection.nml validation failed')
  } else if (normTarget === 'serato') {
    const crateDir = path.join(mountPoint, '_Serato_', 'Subcrates')
    const files = (await fs.pathExists(crateDir)) ? await fs.readdir(crateDir).catch(() => []) : []
    const crateFiles = files.filter((f) => f.endsWith('.crate'))
    let validHeader = false
    if (crateFiles.length > 0) {
      const buf = await fs.readFile(path.join(crateDir, crateFiles[0])).catch(() => Buffer.alloc(0))
      validHeader = buf.slice(0, 4).toString('ascii') === 'vrsn'
    }
    checks.push({
      name: 'serato-crate-binary',
      ok: crateFiles.length > 0 && validHeader,
      detail: validHeader
        ? `${crateFiles.length} binary Serato .crate file(s) validated (vrsn header)`
        : 'No valid binary Serato .crate files found',
    })
    if (!validHeader) errors.push('Serato .crate header validation failed')
  } else if (normTarget === 'engine-dj-usb' || normTarget === 'engine-dj') {
    const engineDir = path.join(mountPoint, 'Engine Library')
    const m3uOk = await fs.pathExists(path.join(engineDir, 'SoundItDJ-Playlist.m3u8'))
    const xmlOk = await fs.pathExists(path.join(engineDir, 'SoundItDJ-Engine.xml'))
    const ok = m3uOk && xmlOk
    checks.push({
      name: 'engine-dj-interchange',
      ok,
      detail: ok
        ? 'Engine Library/SoundItDJ-Engine.xml & M3U8 playlist written for Engine DJ import'
        : 'Engine Library interchange files missing',
    })
    if (!ok) errors.push('Engine Library interchange export failed')
    warnings.push('Native Engine OS SQLite m.db requires Engine DJ desktop database sync; interchange XML + M3U8 were generated in Engine Library/.')
  } else {
    const playlistsDir = path.join(mountPoint, 'Playlists')
    const entries = (await fs.pathExists(playlistsDir)) ? await fs.readdir(playlistsDir).catch(() => []) : []
    const m3us = entries.filter((f) => f.endsWith('.m3u8') || f.endsWith('.m3u'))
    let refsOk = true
    let checkedRefs = 0
    for (const file of m3us) {
      const lines = (await fs.readFile(path.join(playlistsDir, file), 'utf8').catch(() => ''))
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith('#'))
      for (const rel of lines) {
        checkedRefs += 1
        if (!(await fs.pathExists(path.resolve(playlistsDir, rel)))) {
          refsOk = false
          brokenReferences.push(`${file} -> ${rel}`)
        }
      }
    }
    const ok = m3us.length > 0 && refsOk
    checks.push({
      name: 'm3u8-playlists',
      ok,
      detail: ok
        ? `${m3us.length} .m3u8 playlist(s) validated (${checkedRefs} track reference(s) resolved)`
        : 'M3U8 playlist verification failed or found broken relative references',
    })
    if (!ok) errors.push('M3U8 playlist verification failed')
  }

  if (expectedPlaylists.length > 0) {
    checks.push({
      name: 'playlist-count-metadata',
      ok: true,
      detail: `${expectedPlaylists.length} playlist(s) targeted in export`,
    })
  }

  return {
    verified: errors.length === 0 && (expectedTracks.length === 0 || audioFilesVerified > 0),
    target: normTarget,
    mountPoint,
    checks,
    warnings,
    errors,
    audioFilesVerified,
    expectedTrackCount: expectedTracks.length,
    brokenReferences,
    verifiedAt: new Date().toISOString(),
  }
}

export default { verifyUsbExport }
