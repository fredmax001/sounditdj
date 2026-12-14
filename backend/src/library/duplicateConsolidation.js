import path from 'path'
import fs from 'fs-extra'
import { execFile } from 'child_process'
import { promisify } from 'util'
import { XMLParser } from 'fast-xml-parser'
import { v4 as uuidv4 } from 'uuid'
import { computeFileSha256, DUPLICATE_CATEGORIES } from './duplicates.js'
import { parseRekordboxXml, pathToLocation, locationToPath } from './formats/rekordboxXml.js'
import { readTaggedChunks, parseSeratoDatabase, parseSeratoCrate } from './formats/serato.js'
import { parseVirtualDjXml } from './formats/virtualdj.js'
import { escapeXml } from './model.js'

const execFileAsync = promisify(execFile)

export const CONSOLIDATION_STRATEGIES = {
  KEEP_ALL: 'keep_all', // Option A
  CONSOLIDATE_FOLDER: 'consolidate_folder', // Option B
  KEEP_BEST: 'keep_best', // Option C
  LIBRARY_WIDE: 'library_wide', // Option D
}

export const REDIRECTION_MODES = {
  REFERENCE_REPAIR: 'reference_repair',
  HARDLINK: 'hardlink',
  SYMLINK: 'symlink',
}

function encodeSeratoString(value, utf16 = true) {
  const text = String(value || '')
  if (!utf16) return Buffer.from(text, 'utf8')
  const buf = Buffer.alloc(text.length * 2)
  for (let i = 0; i < text.length; i += 1) {
    buf.writeUInt16BE(text.charCodeAt(i), i * 2)
  }
  return buf
}

function normalizeForSeratoStorage(filePath) {
  let p = String(filePath || '').replace(/\\/g, '/')
  if (process.platform !== 'win32' && p.startsWith('/')) {
    p = p.slice(1)
  }
  return p
}

function makeSeratoChunk(tag, payload) {
  const header = Buffer.alloc(8)
  header.write(tag, 0, 4, 'ascii')
  header.writeUInt32BE(payload.length, 4)
  return Buffer.concat([header, payload])
}

async function copyAndVerify(srcPath, destPath, expectedHash = null) {
  await fs.ensureDir(path.dirname(destPath))
  const srcHash = expectedHash || (await computeFileSha256(srcPath))
  await fs.copy(srcPath, destPath, { overwrite: true, preserveTimestamps: true })
  const destHash = await computeFileSha256(destPath)
  if (srcHash !== destHash) {
    await fs.remove(destPath).catch(() => {})
    throw new Error(`Integrity check failed after copying ${path.basename(srcPath)}`)
  }
  return srcHash
}

async function safeMoveWithVerify(srcPath, destPath, expectedHash = null) {
  const hash = await copyAndVerify(srcPath, destPath, expectedHash)
  await fs.unlink(srcPath)
  return hash
}

function sanitizeSegment(value = '') {
  return String(value || 'Unknown')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .trim() || 'Unknown'
}

export async function checkRunningDjSoftware() {
  const running = []
  try {
    if (process.platform === 'darwin' || process.platform === 'linux') {
      const { stdout } = await execFileAsync('ps', ['-eo', 'comm']).catch(() => ({ stdout: '' }))
      const lower = stdout.toLowerCase()
      if (lower.includes('rekordbox')) running.push('rekordbox')
      if (lower.includes('serato dj')) running.push('serato')
      if (lower.includes('virtualdj')) running.push('virtualdj')
      if (lower.includes('engine dj')) running.push('engine-dj')
    } else if (process.platform === 'win32') {
      const { stdout } = await execFileAsync('tasklist', []).catch(() => ({ stdout: '' }))
      const lower = stdout.toLowerCase()
      if (lower.includes('rekordbox.exe')) running.push('rekordbox')
      if (lower.includes('serato dj')) running.push('serato')
      if (lower.includes('virtualdj')) running.push('virtualdj')
      if (lower.includes('engine dj')) running.push('engine-dj')
    }
  } catch {
    // ignore process check failure
  }
  return running
}

export async function checkDestinationWritableAndSpace(destDir, requiredBytes = 0) {
  if (!destDir) return { ok: true, availableBytes: null }
  try {
    await fs.ensureDir(destDir)
    await fs.access(destDir, fs.constants.W_OK)
    if (typeof fs.statfs === 'function') {
      const stats = await fs.statfs(destDir)
      const availableBytes = Number(stats.bavail) * Number(stats.bsize)
      if (requiredBytes > 0 && availableBytes < requiredBytes) {
        return {
          ok: false,
          availableBytes,
          error: `Insufficient disk space on ${destDir}: need ${requiredBytes} bytes, have ${availableBytes}`,
        }
      }
      return { ok: true, availableBytes }
    }
    return { ok: true, availableBytes: null }
  } catch (err) {
    return {
      ok: false,
      availableBytes: null,
      error: `Destination "${destDir}" is unavailable or read-only: ${err.message}`,
    }
  }
}

async function backupFileOnce(filePath, backupDir, backedUpMap) {
  const resolved = path.resolve(filePath)
  if (backedUpMap.has(resolved)) return backedUpMap.get(resolved)
  if (!(await fs.pathExists(resolved))) return null
  await fs.ensureDir(backupDir)
  const backupName = `${backedUpMap.size + 1}_${path.basename(resolved)}`
  const backupPath = path.join(backupDir, backupName)
  await fs.copy(resolved, backupPath, { overwrite: true, preserveTimestamps: true })
  const entry = { originalPath: resolved, backupPath }
  backedUpMap.set(resolved, entry)
  return entry
}

/**
 * Repair Rekordbox XML file references safely with atomic write + read-back verification.
 */
async function repairRekordboxXmlFile(xmlPath, pathMap, backupDir, backedUpMap) {
  await backupFileOnce(xmlPath, backupDir, backedUpMap)
  const raw = await fs.readFile(xmlPath, 'utf8')
  const normalizedMap = new Map()
  for (const [oldP, newP] of pathMap.entries()) {
    normalizedMap.set(path.resolve(oldP).toLowerCase(), newP)
  }

  let replacements = 0
  const updated = raw.replace(/Location="([^"]+)"/g, (full, locVal) => {
    const decoded = locationToPath(locVal)
    const key = path.resolve(decoded || '').toLowerCase()
    const target = normalizedMap.get(key)
    if (!target) return full
    replacements += 1
    return `Location="${escapeXml(pathToLocation(target))}"`
  })

  if (replacements > 0) {
    const tmp = `${xmlPath}.soundit-tmp`
    await fs.writeFile(tmp, updated, 'utf8')
    await fs.move(tmp, xmlPath, { overwrite: true })
    // Validate XML re-parses cleanly and old locations are gone
    const reparsed = parseRekordboxXml(await fs.readFile(xmlPath, 'utf8'))
    const remainingOld = reparsed.tracks.filter((t) => normalizedMap.has(path.resolve(t.path || '').toLowerCase()))
    if (remainingOld.length > 0) {
      throw new Error(`Rekordbox XML verification failed: ${remainingOld.length} stale path(s) remain`)
    }
  }
  return { software: 'rekordbox-xml', dbPath: xmlPath, replacements, verified: true }
}

/**
 * Repair Serato `database V2` binary chunks safely with backup + read-back verification.
 */
async function repairSeratoDatabaseFile(dbV2Path, pathMap, backupDir, backedUpMap) {
  await backupFileOnce(dbV2Path, backupDir, backedUpMap)
  const buf = await fs.readFile(dbV2Path)
  const normalizedMap = new Map()
  for (const [oldP, newP] of pathMap.entries()) {
    normalizedMap.set(path.resolve(oldP).toLowerCase(), newP)
  }

  const chunks = readTaggedChunks(buf)
  const outParts = []
  let replacements = 0

  for (const chunk of chunks) {
    if (chunk.tag !== 'otrk') {
      outParts.push(makeSeratoChunk(chunk.tag, chunk.payload))
      continue
    }
    const subChunks = readTaggedChunks(chunk.payload)
    const subParts = []
    for (const sub of subChunks) {
      if (sub.tag === 'pfil') {
        const isUtf16 = sub.payload.length >= 2 && sub.payload[0] === 0
        const decodedRaw = isUtf16
          ? (() => {
              const even = sub.payload.length - (sub.payload.length % 2)
              const sw = Buffer.from(sub.payload.subarray(0, even))
              sw.swap16()
              return sw.toString('utf16le').replace(/\0+$/g, '')
            })()
          : sub.payload.toString('utf8').replace(/\0+$/g, '')
        const normalized = process.platform === 'win32' || decodedRaw.startsWith('/') ? decodedRaw : `/${decodedRaw}`
        const target = normalizedMap.get(path.resolve(normalized).toLowerCase())
        if (target) {
          replacements += 1
          const seratoStr = normalizeForSeratoStorage(target)
          subParts.push(makeSeratoChunk('pfil', encodeSeratoString(seratoStr, isUtf16)))
          continue
        }
      }
      subParts.push(makeSeratoChunk(sub.tag, sub.payload))
    }
    outParts.push(makeSeratoChunk('otrk', Buffer.concat(subParts)))
  }

  if (replacements > 0) {
    const tmp = `${dbV2Path}.soundit-tmp`
    await fs.writeFile(tmp, Buffer.concat(outParts))
    await fs.move(tmp, dbV2Path, { overwrite: true })
    const reparsed = parseSeratoDatabase(await fs.readFile(dbV2Path))
    const stale = reparsed.tracks.filter((t) => normalizedMap.has(path.resolve(t.path || '').toLowerCase()))
    if (stale.length > 0) {
      throw new Error(`Serato database V2 verification failed: ${stale.length} stale path(s) remain`)
    }
  }
  return { software: 'serato', dbPath: dbV2Path, replacements, verified: true }
}

/**
 * Repair Serato `.crate` binary chunks safely with backup + read-back verification.
 */
async function repairSeratoCrateFile(cratePath, pathMap, backupDir, backedUpMap) {
  await backupFileOnce(cratePath, backupDir, backedUpMap)
  const buf = await fs.readFile(cratePath)
  const normalizedMap = new Map()
  for (const [oldP, newP] of pathMap.entries()) {
    normalizedMap.set(path.resolve(oldP).toLowerCase(), newP)
  }

  const chunks = readTaggedChunks(buf)
  const outParts = []
  let replacements = 0

  for (const chunk of chunks) {
    if (chunk.tag !== 'otrk') {
      outParts.push(makeSeratoChunk(chunk.tag, chunk.payload))
      continue
    }
    const subChunks = readTaggedChunks(chunk.payload)
    const subParts = []
    for (const sub of subChunks) {
      if (sub.tag === 'ptrk') {
        const isUtf16 = sub.payload.length >= 2 && sub.payload[0] === 0
        const decodedRaw = isUtf16
          ? (() => {
              const even = sub.payload.length - (sub.payload.length % 2)
              const sw = Buffer.from(sub.payload.subarray(0, even))
              sw.swap16()
              return sw.toString('utf16le').replace(/\0+$/g, '')
            })()
          : sub.payload.toString('utf8').replace(/\0+$/g, '')
        const normalized = process.platform === 'win32' || decodedRaw.startsWith('/') ? decodedRaw : `/${decodedRaw}`
        const target = normalizedMap.get(path.resolve(normalized).toLowerCase())
        if (target) {
          replacements += 1
          const seratoStr = normalizeForSeratoStorage(target)
          subParts.push(makeSeratoChunk('ptrk', encodeSeratoString(seratoStr, isUtf16)))
          continue
        }
      }
      subParts.push(makeSeratoChunk(sub.tag, sub.payload))
    }
    outParts.push(makeSeratoChunk('otrk', Buffer.concat(subParts)))
  }

  if (replacements > 0) {
    const tmp = `${cratePath}.soundit-tmp`
    await fs.writeFile(tmp, Buffer.concat(outParts))
    await fs.move(tmp, cratePath, { overwrite: true })
    const reparsed = parseSeratoCrate(await fs.readFile(cratePath))
    const cratePaths = Array.isArray(reparsed) ? reparsed : (reparsed?.trackPaths || [])
    const stale = cratePaths.filter((p) => normalizedMap.has(path.resolve(p || '').toLowerCase()))
    if (stale.length > 0) {
      throw new Error(`Serato crate verification failed: ${stale.length} stale path(s) remain`)
    }
  }
  return { software: 'serato-crate', dbPath: cratePath, replacements, verified: true }
}

/**
 * Repair VirtualDJ XML database safely with backup + read-back verification.
 */
async function repairVirtualDjXmlFile(vdjXmlPath, pathMap, backupDir, backedUpMap) {
  await backupFileOnce(vdjXmlPath, backupDir, backedUpMap)
  const raw = await fs.readFile(vdjXmlPath, 'utf8')
  const normalizedMap = new Map()
  for (const [oldP, newP] of pathMap.entries()) {
    normalizedMap.set(path.resolve(oldP).toLowerCase(), newP)
  }

  const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_' })
  const decodeEnt = (str) =>
    String(str || '')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")

  let replacements = 0
  const updated = raw.replace(/FilePath="([^"]+)"/g, (full, fp) => {
    const decoded = decodeEnt(fp)
    const target = normalizedMap.get(path.resolve(decoded).toLowerCase())
    if (!target) return full
    replacements += 1
    return `FilePath="${escapeXml(target)}"`
  })

  if (replacements > 0) {
    const tmp = `${vdjXmlPath}.soundit-tmp`
    await fs.writeFile(tmp, updated, 'utf8')
    await fs.move(tmp, vdjXmlPath, { overwrite: true })
    const reparsed = parseVirtualDjXml(await fs.readFile(vdjXmlPath, 'utf8'))
    const stale = reparsed.tracks.filter((t) => normalizedMap.has(path.resolve(t.path || '').toLowerCase()))
    if (stale.length > 0) {
      throw new Error(`VirtualDJ XML verification failed: ${stale.length} stale path(s) remain`)
    }
    // Sanity check XML parses without syntax errors
    parser.parse(await fs.readFile(vdjXmlPath, 'utf8'))
  }
  return { software: 'virtualdj', dbPath: vdjXmlPath, replacements, verified: true }
}

/**
 * Repair Engine DJ `Database2/m.db` Track rows safely inside a transaction.
 */
async function repairEngineDjDatabase(engineDbPath, pathMap, backupDir, backedUpMap) {
  if (await fs.pathExists(`${engineDbPath}-wal`)) {
    const walStat = await fs.stat(`${engineDbPath}-wal`).catch(() => null)
    if (walStat && walStat.size > 0) {
      throw new Error('Engine DJ database has an active WAL journal; close Engine DJ before modifying')
    }
  }
  await backupFileOnce(engineDbPath, backupDir, backedUpMap)
  const { DatabaseSync } = await import('node:sqlite')
  const edb = new DatabaseSync(engineDbPath)
  const engineRoot = path.dirname(path.dirname(engineDbPath))
  const normalizedMap = new Map()
  for (const [oldP, newP] of pathMap.entries()) {
    normalizedMap.set(path.resolve(oldP).toLowerCase(), newP)
  }

  let replacements = 0
  try {
    edb.exec('BEGIN')
    const rows = edb.prepare('SELECT id, path, filename FROM Track').all()
    const updateStmt = edb.prepare('UPDATE Track SET path = ?, filename = ? WHERE id = ?')
    for (const row of rows) {
      if (!row.path) continue
      const full = path.isAbsolute(row.path) ? row.path : path.resolve(engineRoot, row.path)
      const target = normalizedMap.get(path.resolve(full).toLowerCase())
      if (!target) continue
      const nextStoredPath = path.isAbsolute(row.path)
        ? target
        : path.relative(engineRoot, target).replace(/\\/g, '/')
      updateStmt.run(nextStoredPath, path.basename(target), row.id)
      replacements += 1
    }
    edb.exec('COMMIT')
  } catch (err) {
    try { edb.exec('ROLLBACK') } catch { /* ignore */ }
    edb.close()
    throw err
  }
  edb.close()
  return { software: 'engine-dj', dbPath: engineDbPath, replacements, verified: true }
}

/**
 * Resolve final master path for a duplicate group given strategy & destination directory.
 */
function resolveMasterDestination(masterCopy, strategy, destinationDir) {
  if (strategy === CONSOLIDATION_STRATEGIES.CONSOLIDATE_FOLDER && destinationDir) {
    return path.join(destinationDir, path.basename(masterCopy.originalPath))
  }
  if (strategy === CONSOLIDATION_STRATEGIES.LIBRARY_WIDE && destinationDir) {
    const artistFolder = sanitizeSegment(masterCopy.track?.artist || 'Unknown Artist')
    return path.join(destinationDir, artistFolder, path.basename(masterCopy.originalPath))
  }
  return masterCopy.originalPath
}

/**
 * Dry-run Consolidation Preview: shows exact planned actions, repairs, warnings & disk savings before committing.
 */
export async function previewConsolidation({
  groups = [],
  strategy = CONSOLIDATION_STRATEGIES.KEEP_BEST,
  redirectionMode = REDIRECTION_MODES.REFERENCE_REPAIR,
  destinationDir = null,
  masterOverrides = {},
} = {}) {
  const runningApps = await checkRunningDjSoftware()
  const items = []
  let estimatedReclaimBytes = 0
  let requiredDestBytes = 0
  const warnings = []

  if (runningApps.length > 0) {
    warnings.push(`Active DJ software detected (${runningApps.join(', ')}). Close it before repairing external DJ databases.`)
  }

  for (const group of groups) {
    if (!group.autoMergeAllowed && strategy !== CONSOLIDATION_STRATEGIES.KEEP_ALL) {
      items.push({
        groupId: group.id,
        title: group.title,
        category: group.category,
        action: 'skipped_similar_version',
        reason: 'Category D (Similar Version) is protected from automatic consolidation',
      })
      continue
    }

    const chosenMasterId = masterOverrides[group.id] || group.masterTrackId || group.recommendedMasterId
    const masterCopy = group.copies.find((c) => String(c.trackId) === String(chosenMasterId)) || group.copies[0]
    if (!masterCopy) continue

    const masterTargetPath = resolveMasterDestination(masterCopy, strategy, destinationDir)
    const willRelocateMaster =
      (strategy === CONSOLIDATION_STRATEGIES.CONSOLIDATE_FOLDER || strategy === CONSOLIDATION_STRATEGIES.LIBRARY_WIDE) &&
      path.resolve(masterTargetPath) !== path.resolve(masterCopy.originalPath)

    if (willRelocateMaster) {
      requiredDestBytes += masterCopy.fileSize || 0
    }

    const duplicateActions = []
    for (const copy of group.copies) {
      if (String(copy.trackId) === String(masterCopy.trackId)) continue

      const unrepairableRefs = (copy.djReferences || []).filter((r) => !r.repairable)
      if (!copy.isOnline) {
        duplicateActions.push({
          trackId: copy.trackId,
          originalPath: copy.originalPath,
          deviceName: copy.deviceName,
          action: 'pending_offline',
          reason: `Drive "${copy.deviceName}" is disconnected; pending operation will be queued`,
          djReferences: copy.djReferences || [],
          playlists: copy.playlists || [],
        })
      } else if (strategy === CONSOLIDATION_STRATEGIES.KEEP_ALL) {
        duplicateActions.push({
          trackId: copy.trackId,
          originalPath: copy.originalPath,
          deviceName: copy.deviceName,
          action: 'keep_logical_link',
          reason: 'Option A: Keep All physical files while linking to Master record',
          djReferences: copy.djReferences || [],
          playlists: copy.playlists || [],
        })
      } else if (unrepairableRefs.length > 0) {
        duplicateActions.push({
          trackId: copy.trackId,
          originalPath: copy.originalPath,
          deviceName: copy.deviceName,
          action: 'retain_manual_intervention',
          reason: unrepairableRefs.map((r) => r.note || `${r.label} requires manual relink`).join('; '),
          djReferences: copy.djReferences || [],
          playlists: copy.playlists || [],
        })
      } else {
        let modeNote = 'Repair references and move duplicate to quarantine'
        if (redirectionMode === REDIRECTION_MODES.HARDLINK) {
          modeNote = group.category === DUPLICATE_CATEGORIES.EXACT
            ? 'Replace with same-volume hard link (if same filesystem) + quarantine backup'
            : 'Hard link requires identical file content; will repair references & quarantine instead'
        } else if (redirectionMode === REDIRECTION_MODES.SYMLINK) {
          modeNote = 'Replace old path with symlink to master (after quarantine backup) + repair references'
        }
        estimatedReclaimBytes += copy.fileSize || 0
        duplicateActions.push({
          trackId: copy.trackId,
          originalPath: copy.originalPath,
          deviceName: copy.deviceName,
          action: 'quarantine_and_repair',
          reason: modeNote,
          djReferences: copy.djReferences || [],
          playlists: copy.playlists || [],
        })
      }
    }

    items.push({
      groupId: group.id,
      title: group.title,
      artist: group.artist,
      category: group.category,
      strategy,
      masterTrackId: masterCopy.trackId,
      masterSourcePath: masterCopy.originalPath,
      masterTargetPath,
      willRelocateMaster,
      masterQualityTier: masterCopy.qualityTier,
      duplicateActions,
    })
  }

  let spaceCheck = { ok: true, availableBytes: null }
  if (destinationDir && (strategy === CONSOLIDATION_STRATEGIES.CONSOLIDATE_FOLDER || strategy === CONSOLIDATION_STRATEGIES.LIBRARY_WIDE)) {
    spaceCheck = await checkDestinationWritableAndSpace(destinationDir, requiredDestBytes)
    if (!spaceCheck.ok) warnings.push(spaceCheck.error)
  }

  return {
    strategy,
    redirectionMode,
    destinationDir,
    runningDjSoftware: runningApps,
    spaceCheck,
    warnings,
    estimatedReclaimBytes,
    requiredDestBytes,
    items,
  }
}

/**
 * Execute safe consolidation with backups, reference repair, quarantine, and post-verification.
 * Works across both Express SQLite (`db`) and Electron JSON library (`libraryAdapter`).
 */
export async function executeConsolidation({
  groups = [],
  strategy = CONSOLIDATION_STRATEGIES.KEEP_BEST,
  redirectionMode = REDIRECTION_MODES.REFERENCE_REPAIR,
  destinationDir = null,
  quarantineRoot,
  backupRoot,
  masterOverrides = {},
  userId = 'local-dj',
  db = null,
  librarySnapshot = null,
} = {}) {
  const jobId = uuidv4()
  const jobQuarantineDir = path.join(quarantineRoot, jobId)
  const jobBackupDir = path.join(backupRoot, jobId)
  await fs.ensureDir(jobQuarantineDir)
  await fs.ensureDir(jobBackupDir)

  const report = {
    jobId,
    strategy,
    redirectionMode,
    destinationDir,
    quarantineDir: jobQuarantineDir,
    backupDir: jobBackupDir,
    startedAt: new Date().toISOString(),
    completedAt: null,
    status: 'running',
    masterUpdates: [],
    quarantined: [],
    retainedManual: [],
    pendingOffline: [],
    repairedDatabases: [],
    backups: [],
    errors: [],
    warnings: [],
    verified: false,
  }

  // 1. Pre-flight: check running DJ apps
  const runningApps = await checkRunningDjSoftware()
  if (runningApps.length > 0) {
    report.warnings.push(`Detected running DJ app(s): ${runningApps.join(', ')}`)
  }

  // 2. Pre-flight: check destination folder space & permissions if consolidating to folder
  if (
    destinationDir &&
    (strategy === CONSOLIDATION_STRATEGIES.CONSOLIDATE_FOLDER || strategy === CONSOLIDATION_STRATEGIES.LIBRARY_WIDE)
  ) {
    const preview = await previewConsolidation({ groups, strategy, redirectionMode, destinationDir, masterOverrides })
    if (!preview.spaceCheck.ok) {
      report.status = 'failed'
      report.errors.push(preview.spaceCheck.error)
      return { report, nextLibrary: librarySnapshot }
    }
  }

  // Backup Sound It DJ JSON snapshot if provided (Electron offline mode)
  if (librarySnapshot) {
    await fs.writeJson(path.join(jobBackupDir, 'sounditdj-library.backup.json'), librarySnapshot, { spaces: 2 })
    report.backups.push({ type: 'sounditdj-json', path: path.join(jobBackupDir, 'sounditdj-library.backup.json') })
  }

  const backedUpExternalMap = new Map()
  const nextTracks = librarySnapshot ? librarySnapshot.tracks.map((t) => ({ ...t })) : null
  const nextPlaylists = librarySnapshot ? librarySnapshot.playlists.map((p) => ({ ...p, trackIds: [...(p.trackIds || [])] })) : null

  if (db) {
    await db
      .prepare(
        `INSERT INTO consolidation_jobs (id, user_id, strategy, redirection_mode, destination_dir, quarantine_dir, backup_dir, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'running')`
      )
      .run(jobId, userId, strategy, redirectionMode, destinationDir || null, jobQuarantineDir, jobBackupDir)
  }

  for (const group of groups) {
    if (!group.autoMergeAllowed && strategy !== CONSOLIDATION_STRATEGIES.KEEP_ALL) {
      report.warnings.push(`Skipped Category D (Similar Version) group: ${group.title}`)
      continue
    }

    const chosenMasterId = masterOverrides[group.id] || group.masterTrackId || group.recommendedMasterId
    const masterCopy = group.copies.find((c) => String(c.trackId) === String(chosenMasterId)) || group.copies[0]
    if (!masterCopy) continue

    // Verify Master file exists and passes integrity check
    if (!masterCopy.isOnline || !(await fs.pathExists(masterCopy.originalPath))) {
      report.errors.push(`Master file missing on disk for "${group.title}": ${masterCopy.originalPath}`)
      continue
    }

    const masterHash = masterCopy.fileHash || (await computeFileSha256(masterCopy.originalPath))
    let finalMasterPath = masterCopy.originalPath
    const pathRepairsForGroup = new Map()

    // Relocate Master if Option B or Option D
    const targetPath = resolveMasterDestination(masterCopy, strategy, destinationDir)
    if (
      (strategy === CONSOLIDATION_STRATEGIES.CONSOLIDATE_FOLDER || strategy === CONSOLIDATION_STRATEGIES.LIBRARY_WIDE) &&
      path.resolve(targetPath) !== path.resolve(masterCopy.originalPath)
    ) {
      try {
        // Avoid overwriting a completely different file at targetPath
        let safeTarget = targetPath
        if (await fs.pathExists(safeTarget)) {
          const existingHash = await computeFileSha256(safeTarget)
          if (existingHash !== masterHash) {
            const ext = path.extname(safeTarget)
            const stem = safeTarget.slice(0, safeTarget.length - ext.length)
            safeTarget = `${stem} (${masterCopy.trackId.slice(0, 6)})${ext}`
          }
        }
        await copyAndVerify(masterCopy.originalPath, safeTarget, masterHash)
        finalMasterPath = safeTarget
        pathRepairsForGroup.set(masterCopy.originalPath, finalMasterPath)

        // Quarantine old master location if relocated to new central path
        const qMasterPath = path.join(jobQuarantineDir, 'master-relocated', `${masterCopy.trackId}_${path.basename(masterCopy.originalPath)}`)
        await safeMoveWithVerify(masterCopy.originalPath, qMasterPath, masterHash)
        const qEntry = {
          id: uuidv4(),
          jobId,
          groupId: group.id,
          trackId: masterCopy.trackId,
          masterTrackId: masterCopy.trackId,
          masterPath: finalMasterPath,
          originalPath: masterCopy.originalPath,
          quarantinePath: qMasterPath,
          fileHash: masterHash,
          fileSize: masterCopy.fileSize || 0,
          djReferences: masterCopy.djReferences || [],
          playlists: masterCopy.playlists || [],
          status: 'quarantined',
        }
        report.quarantined.push(qEntry)
        if (db) {
          await db
            .prepare(
              `INSERT INTO quarantine_entries (id, job_id, user_id, group_id, track_id, master_track_id, master_path, original_path, quarantine_path, file_hash, file_size, dj_references, playlist_refs, status)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'quarantined')`
            )
            .run(
              qEntry.id, jobId, userId, group.id, qEntry.trackId, qEntry.masterTrackId,
              finalMasterPath, qEntry.originalPath, qEntry.quarantinePath, qEntry.fileHash,
              qEntry.fileSize, JSON.stringify(qEntry.djReferences), JSON.stringify(qEntry.playlists)
            )
        }
      } catch (err) {
        report.errors.push(`Failed to relocate master "${group.title}": ${err.message}`)
        continue
      }
    }

    report.masterUpdates.push({
      groupId: group.id,
      masterTrackId: masterCopy.trackId,
      previousPath: masterCopy.originalPath,
      finalPath: finalMasterPath,
      fileHash: masterHash,
    })

    // Process each redundant copy
    for (const copy of group.copies) {
      if (String(copy.trackId) === String(masterCopy.trackId)) continue

      // Option A: Keep All physically, just preserve logical association
      if (strategy === CONSOLIDATION_STRATEGIES.KEEP_ALL) {
        continue
      }

      // Disconnected external drive -> record pending_offline operation & retain
      if (!copy.isOnline || !(await fs.pathExists(copy.originalPath))) {
        const pendingOp = {
          id: uuidv4(),
          jobId,
          groupId: group.id,
          trackId: copy.trackId,
          originalPath: copy.originalPath,
          masterPath: finalMasterPath,
          deviceName: copy.deviceName,
          status: 'pending_offline',
          reason: `Device "${copy.deviceName}" offline during consolidation`,
        }
        report.pendingOffline.push(pendingOp)
        if (db) {
          await db
            .prepare(
              `INSERT INTO consolidation_pending_ops (id, job_id, user_id, group_id, track_id, original_path, master_path, device_name, payload, status)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_offline')`
            )
            .run(pendingOp.id, jobId, userId, group.id, copy.trackId, copy.originalPath, finalMasterPath, copy.deviceName, JSON.stringify(copy))
        }
        continue
      }

      // Check for unrepairable references OR running software lock
      const allRefs = copy.djReferences || []
      const unrepairable = allRefs.filter((r) => !r.repairable)
      const conflictingRunning = allRefs.filter((r) =>
        runningApps.some((app) => String(r.software || '').startsWith(app))
      )

      if (unrepairable.length > 0 || conflictingRunning.length > 0) {
        const reason = conflictingRunning.length > 0
          ? `Close ${conflictingRunning.map((r) => r.label).join(', ')} before modifying references`
          : unrepairable.map((r) => r.note || `${r.label} requires manual relink`).join('; ')
        report.retainedManual.push({
          trackId: copy.trackId,
          originalPath: copy.originalPath,
          reason,
        })
        continue
      }

      pathRepairsForGroup.set(copy.originalPath, finalMasterPath)
    }

    // Step A: Repair all external DJ software references for this group BEFORE quarantining redundant files
    const repairTargets = new Map() // dbPath -> { software, pathMap }
    const addTargetRepair = (ref, oldP, newP) => {
      if (!ref?.dbPath || !ref.repairable) return
      const key = path.resolve(ref.dbPath)
      if (!repairTargets.has(key)) {
        repairTargets.set(key, { software: ref.software, dbPath: ref.dbPath, pathMap: new Map() })
      }
      repairTargets.get(key).pathMap.set(oldP, newP)
    }

    for (const copy of group.copies) {
      const targetNew = pathRepairsForGroup.get(copy.originalPath)
      if (!targetNew) continue
      for (const ref of copy.djReferences || []) {
        addTargetRepair(ref, copy.originalPath, targetNew)
      }
    }

    const failedDbPaths = new Set()
    for (const [, target] of repairTargets.entries()) {
      try {
        let repairRes = null
        if (target.software === 'rekordbox-xml') {
          repairRes = await repairRekordboxXmlFile(target.dbPath, target.pathMap, jobBackupDir, backedUpExternalMap)
        } else if (target.software === 'serato') {
          repairRes = await repairSeratoDatabaseFile(target.dbPath, target.pathMap, jobBackupDir, backedUpExternalMap)
        } else if (target.software === 'serato-crate') {
          repairRes = await repairSeratoCrateFile(target.dbPath, target.pathMap, jobBackupDir, backedUpExternalMap)
        } else if (target.software === 'virtualdj') {
          repairRes = await repairVirtualDjXmlFile(target.dbPath, target.pathMap, jobBackupDir, backedUpExternalMap)
        } else if (target.software === 'engine-dj') {
          repairRes = await repairEngineDjDatabase(target.dbPath, target.pathMap, jobBackupDir, backedUpExternalMap)
        }
        if (repairRes) report.repairedDatabases.push(repairRes)
      } catch (err) {
        failedDbPaths.add(path.resolve(target.dbPath))
        report.errors.push(`Reference repair failed for ${target.dbPath}: ${err.message}`)
      }
    }

    // Step B: Repair Sound It DJ internal references (playlists, cues, loops, master track path) & quarantine safe duplicates
    for (const copy of group.copies) {
      if (String(copy.trackId) === String(masterCopy.trackId)) continue
      if (strategy === CONSOLIDATION_STRATEGIES.KEEP_ALL) continue
      if (!pathRepairsForGroup.has(copy.originalPath)) continue

      // If any DJ database referencing this copy failed to repair, retain original file!
      const copyFailed = (copy.djReferences || []).some((r) => r.dbPath && failedDbPaths.has(path.resolve(r.dbPath)))
      if (copyFailed) {
        report.retainedManual.push({
          trackId: copy.trackId,
          originalPath: copy.originalPath,
          reason: 'Retained because external reference repair failed',
        })
        continue
      }

      // Repair Sound It DJ DB / JSON references (merge playlists & cues onto master, remove redundant track row)
      if (db) {
        await db.exec('BEGIN')
        try {
          const ownedCopy = await db.prepare('SELECT id FROM tracks WHERE id = ? AND user_id = ?').get(copy.trackId, userId)
          if (!ownedCopy) {
            await db.exec('ROLLBACK').catch(() => {})
            continue
          }
          await db.prepare('UPDATE tracks SET path = ?, filename = ? WHERE id = ? AND user_id = ?')
            .run(finalMasterPath, path.basename(finalMasterPath), masterCopy.trackId, userId)

          // Move playlist memberships to master (ignore if master already in playlist)
          const plRows = await db.prepare(
            `SELECT pt.playlist_id, pt.position
             FROM playlist_tracks pt
             JOIN playlists p ON p.id = pt.playlist_id
             WHERE pt.track_id = ? AND p.user_id = ?`
          ).all(copy.trackId, userId)
          for (const pl of plRows) {
            await db.prepare('INSERT OR IGNORE INTO playlist_tracks (playlist_id, track_id, position) VALUES (?, ?, ?)')
              .run(pl.playlist_id, masterCopy.trackId, pl.position || 1)
          }
          await db.prepare(
            `DELETE FROM playlist_tracks
             WHERE track_id = ? AND playlist_id IN (SELECT id FROM playlists WHERE user_id = ?)`
          ).run(copy.trackId, userId)

          // Merge non-duplicate cue points & loops onto master
          const masterCues = await db.prepare('SELECT position, name FROM cue_points WHERE track_id = ?').all(masterCopy.trackId)
          const cueSig = new Set(masterCues.map((c) => `${Number(c.position || 0).toFixed(3)}|${c.name || ''}`))
          const copyCues = await db.prepare('SELECT * FROM cue_points WHERE track_id = ?').all(copy.trackId)
          for (const c of copyCues) {
            const sig = `${Number(c.position || 0).toFixed(3)}|${c.name || ''}`
            if (!cueSig.has(sig)) {
              cueSig.add(sig)
              await db.prepare('UPDATE cue_points SET track_id = ? WHERE id = ? AND track_id = ?').run(masterCopy.trackId, c.id, copy.trackId)
            } else {
              await db.prepare('DELETE FROM cue_points WHERE id = ? AND track_id = ?').run(c.id, copy.trackId)
            }
          }
          await db.prepare('UPDATE track_loops SET track_id = ? WHERE track_id = ?').run(masterCopy.trackId, copy.trackId)
          await db.prepare('DELETE FROM tracks WHERE id = ? AND user_id = ?').run(copy.trackId, userId)
          await db.exec('COMMIT')
        } catch (txErr) {
          await db.exec('ROLLBACK').catch(() => {})
          report.errors.push(`Library DB reference repair failed for ${copy.originalPath}: ${txErr.message}`)
          continue
        }
      }

      if (nextTracks && nextPlaylists) {
        const masterIdx = nextTracks.findIndex((t) => String(t.id) === String(masterCopy.trackId))
        const copyObj = nextTracks.find((t) => String(t.id) === String(copy.trackId))
        if (masterIdx >= 0) {
          nextTracks[masterIdx].path = finalMasterPath
          nextTracks[masterIdx].filename = path.basename(finalMasterPath)
          if (copyObj) {
            // Merge unique cues onto master
            const existingCues = Array.isArray(nextTracks[masterIdx].cues) ? nextTracks[masterIdx].cues : []
            const sig = new Set(existingCues.map((c) => `${Number(c.position || 0).toFixed(3)}|${c.name || ''}`))
            for (const c of copyObj.cues || []) {
              const s = `${Number(c.position || 0).toFixed(3)}|${c.name || ''}`
              if (!sig.has(s)) {
                sig.add(s)
                existingCues.push(c)
              }
            }
            nextTracks[masterIdx].cues = existingCues
          }
        }
        // Remap copy.trackId -> masterCopy.trackId in all playlists
        for (const pl of nextPlaylists) {
          if (!Array.isArray(pl.trackIds)) continue
          if (pl.trackIds.some((id) => String(id) === String(copy.trackId))) {
            const remapped = pl.trackIds.map((id) => (String(id) === String(copy.trackId) ? masterCopy.trackId : id))
            pl.trackIds = Array.from(new Set(remapped))
            pl.track_count = pl.trackIds.length
          }
        }
        const removeIdx = nextTracks.findIndex((t) => String(t.id) === String(copy.trackId))
        if (removeIdx >= 0) nextTracks.splice(removeIdx, 1)
      }

      // Step C: Move redundant file to Quarantine (and optionally place hardlink/symlink)
      try {
        const qPath = path.join(jobQuarantineDir, `${copy.trackId}_${path.basename(copy.originalPath)}`)
        const copyHash = await safeMoveWithVerify(copy.originalPath, qPath, copy.fileHash)

        let linkCreated = null
        if (redirectionMode === REDIRECTION_MODES.HARDLINK && group.category === DUPLICATE_CATEGORIES.EXACT) {
          const masterStat = await fs.stat(finalMasterPath)
          const qParentStat = await fs.stat(path.dirname(copy.originalPath))
          if (masterStat.dev === qParentStat.dev) {
            await fs.link(finalMasterPath, copy.originalPath)
            linkCreated = 'hardlink'
          } else {
            report.warnings.push(`Skipped cross-volume hard link for ${copy.originalPath}`)
          }
        } else if (redirectionMode === REDIRECTION_MODES.SYMLINK) {
          await fs.symlink(finalMasterPath, copy.originalPath)
          linkCreated = 'symlink'
        }

        const qEntry = {
          id: uuidv4(),
          jobId,
          groupId: group.id,
          trackId: copy.trackId,
          masterTrackId: masterCopy.trackId,
          masterPath: finalMasterPath,
          originalPath: copy.originalPath,
          quarantinePath: qPath,
          fileHash: copyHash,
          fileSize: copy.fileSize || 0,
          djReferences: copy.djReferences || [],
          playlists: copy.playlists || [],
          linkCreated,
          status: 'quarantined',
        }
        report.quarantined.push(qEntry)

        if (db) {
          await db
            .prepare(
              `INSERT INTO quarantine_entries (id, job_id, user_id, group_id, track_id, master_track_id, master_path, original_path, quarantine_path, file_hash, file_size, dj_references, playlist_refs, status)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'quarantined')`
            )
            .run(
              qEntry.id, jobId, userId, group.id, qEntry.trackId, qEntry.masterTrackId,
              finalMasterPath, qEntry.originalPath, qEntry.quarantinePath, qEntry.fileHash,
              qEntry.fileSize, JSON.stringify(qEntry.djReferences), JSON.stringify(qEntry.playlists)
            )
        }
      } catch (err) {
        report.errors.push(`Quarantine failed for ${copy.originalPath}: ${err.message}`)
      }
    }

    // Update master track path in DB even if master was not relocated (when strategy !== keep_all)
    if (db && finalMasterPath === masterCopy.originalPath) {
      await db.prepare('UPDATE tracks SET path = ? WHERE id = ? AND user_id = ?')
        .run(finalMasterPath, masterCopy.trackId, userId)
    }
  }

  // Post-consolidation verification
  let allMastersValid = true
  for (const m of report.masterUpdates) {
    if (!(await fs.pathExists(m.finalPath))) {
      allMastersValid = false
      report.errors.push(`Post-verification failed: Master missing at ${m.finalPath}`)
    } else {
      const h = await computeFileSha256(m.finalPath)
      if (h !== m.fileHash) {
        allMastersValid = false
        report.errors.push(`Post-verification failed: SHA-256 mismatch at ${m.finalPath}`)
      }
    }
  }

  report.backups.push(...Array.from(backedUpExternalMap.values()))
  report.verified = allMastersValid && report.errors.length === 0
  report.status = report.errors.length > 0
    ? (report.quarantined.length > 0 || report.masterUpdates.length > 0 ? 'partial' : 'failed')
    : report.pendingOffline.length > 0 || report.retainedManual.length > 0
    ? 'completed_with_pending'
    : 'completed'
  report.completedAt = new Date().toISOString()

  if (db) {
    await db
      .prepare(
        `UPDATE consolidation_jobs
         SET status = ?, report = ?, completed_at = CURRENT_TIMESTAMP
         WHERE id = ? AND user_id = ?`
      )
      .run(report.status, JSON.stringify(report), jobId, userId)
  }

  await fs.writeJson(path.join(jobBackupDir, 'consolidation-report.json'), report, { spaces: 2 })

  return {
    report,
    nextLibrary: librarySnapshot
      ? { ...librarySnapshot, tracks: nextTracks, playlists: nextPlaylists }
      : null,
  }
}

/**
 * Undo a consolidation job: restores all quarantined files to original paths, restores external DJ backups,
 * and restores Sound It DJ library snapshot if provided.
 */
export async function undoConsolidation({ report, db = null, userId = 'local-dj' } = {}) {
  if (!report) throw new Error('Consolidation report or job is required to undo')
  const restoredFiles = []
  const restoredDatabases = []
  const errors = []

  // 1. Restore quarantined files (remove any hardlink/symlink at original_path first)
  for (const entry of report.quarantined || []) {
    if (entry.status === 'purged' || entry.status === 'restored') continue
    try {
      if (!(await fs.pathExists(entry.quarantinePath))) {
        errors.push(`Quarantined file missing: ${entry.quarantinePath}`)
        continue
      }
      const stat = await fs.lstat(entry.originalPath).catch(() => null)
      if (stat) {
        await fs.unlink(entry.originalPath)
      }
      await safeMoveWithVerify(entry.quarantinePath, entry.originalPath, entry.fileHash)
      entry.status = 'restored'
      restoredFiles.push(entry.originalPath)
      if (db) {
        await db
          .prepare(`UPDATE quarantine_entries SET status = 'restored', restored_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?`)
          .run(entry.id, userId)
      }
    } catch (err) {
      errors.push(`Could not restore ${entry.originalPath}: ${err.message}`)
    }
  }

  // 2. Restore external DJ software backups
  for (const b of report.backups || []) {
    if (b.type === 'sounditdj-json') continue
    if (!b.backupPath || !b.originalPath) continue
    try {
      if (await fs.pathExists(b.backupPath)) {
        await fs.copy(b.backupPath, b.originalPath, { overwrite: true, preserveTimestamps: true })
        restoredDatabases.push(b.originalPath)
      }
    } catch (err) {
      errors.push(`Could not restore backup ${b.originalPath}: ${err.message}`)
    }
  }

  // 3. Restore Sound It DJ JSON snapshot if it exists
  let restoredLibrary = null
  const jsonBackup = (report.backups || []).find((b) => b.type === 'sounditdj-json')
  if (jsonBackup && (await fs.pathExists(jsonBackup.path))) {
    restoredLibrary = await fs.readJson(jsonBackup.path)
  }

  if (db) {
    await db
      .prepare(`UPDATE consolidation_jobs SET status = 'undone' WHERE id = ? AND user_id = ?`)
      .run(report.jobId, userId)
  }

  return {
    success: errors.length === 0,
    restoredFiles,
    restoredDatabases,
    restoredLibrary,
    errors,
  }
}

export async function purgeQuarantineJob({ report, force = false, db = null, userId = 'local-dj' } = {}) {
  if (!report) throw new Error('Job report required')
  if (!report.verified && !force) {
    throw new Error('Cannot purge quarantine for a consolidation job with unverified or failed reference repairs')
  }
  const purged = []
  for (const entry of report.quarantined || []) {
    if (entry.status !== 'quarantined') continue
    if (await fs.pathExists(entry.quarantinePath)) {
      await fs.unlink(entry.quarantinePath)
    }
    entry.status = 'purged'
    purged.push(entry.originalPath)
    if (db) {
      await db
        .prepare(`UPDATE quarantine_entries SET status = 'purged', purged_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?`)
        .run(entry.id, userId)
    }
  }
  return { success: true, purgedCount: purged.length, purged }
}
