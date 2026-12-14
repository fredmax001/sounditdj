import express from 'express'
import path from 'path'
import fs from 'fs-extra'
import { fileURLToPath } from 'url'
import { detectDuplicateGroups } from '../library/duplicates.js'
import {
  CONSOLIDATION_STRATEGIES,
  REDIRECTION_MODES,
  previewConsolidation,
  executeConsolidation,
  undoConsolidation,
  purgeQuarantineJob,
} from '../library/duplicateConsolidation.js'
import { ValidationError, assertEnum, assertOptionalString, sendValidationError } from '../security/validation.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

const router = express.Router()

function getStorageRoots(req) {
  const uploadsRoot = req.app.locals.runtime?.uploadsDir || path.join(__dirname, '../../uploads')
  const quarantineRoot = path.join(uploadsRoot, 'quarantine')
  const backupRoot = path.join(uploadsRoot, 'consolidation-backups')
  fs.ensureDirSync(quarantineRoot)
  fs.ensureDirSync(backupRoot)
  return { quarantineRoot, backupRoot }
}

async function buildScanInputFromDb(db, userId) {
  const tracks = await db.prepare('SELECT * FROM tracks WHERE user_id = ?').all(userId)
  const playlistsRaw = await db.prepare('SELECT * FROM playlists WHERE user_id = ?').all(userId)
  const plTrackRows = await db
    .prepare(
      `SELECT pt.playlist_id, pt.track_id
       FROM playlist_tracks pt
       JOIN playlists p ON pt.playlist_id = p.id
       WHERE p.user_id = ?
       ORDER BY pt.position ASC`
    )
    .all(userId)

  const trackIdsByPl = new Map()
  for (const r of plTrackRows) {
    if (!trackIdsByPl.has(r.playlist_id)) trackIdsByPl.set(r.playlist_id, [])
    trackIdsByPl.get(r.playlist_id).push(r.track_id)
  }
  const playlists = playlistsRaw.map((p) => ({ ...p, trackIds: trackIdsByPl.get(p.id) || [] }))

  const cueRows = await db.prepare('SELECT * FROM cue_points WHERE user_id = ?').all(userId)
  const cuesByTrackId = new Map()
  for (const c of cueRows) {
    const key = String(c.track_id)
    if (!cuesByTrackId.has(key)) cuesByTrackId.set(key, [])
    cuesByTrackId.get(key).push(c)
  }

  return { tracks, playlists, cuesByTrackId }
}

router.post('/scan', async (req, res) => {
  try {
    const db = req.app.locals.db
    const userId = req.user.id
    const {
      computeHashes = true,
      computeFingerprints = true,
      externalSources = {},
    } = req.body || {}

    const { tracks, playlists, cuesByTrackId } = await buildScanInputFromDb(db, userId)
    const scanResult = await detectDuplicateGroups({
      tracks,
      playlists,
      cuesByTrackId,
      externalSources,
      computeHashes,
      computeFingerprints,
    })

    // Persist group & original location snapshot
    await db.exec('BEGIN')
    try {
      await db.prepare(`DELETE FROM duplicate_groups WHERE user_id = ? AND status = 'open'`).run(userId)
      for (const group of scanResult.groups) {
        await db
          .prepare(
            `INSERT INTO duplicate_groups (id, user_id, category, title, artist, master_track_id, recommended_master_id, auto_merge_allowed, status, summary)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?)`
          )
          .run(
            group.id,
            userId,
            group.category,
            group.title,
            group.artist,
            group.masterTrackId,
            group.recommendedMasterId,
            group.autoMergeAllowed ? 1 : 0,
            JSON.stringify({ copyCount: group.copyCount, reclaimableBytes: group.reclaimableBytes })
          )
        for (const copy of group.copies) {
          await db
            .prepare(
              `INSERT INTO duplicate_locations (
                id, group_id, user_id, track_id, original_path, original_filename, original_folder,
                file_hash, audio_fingerprint, file_size, format, bitrate, sample_rate, bit_depth,
                quality_score, quality_details, device_name, is_external, is_online, dj_references,
                playlist_refs, cue_snapshot, is_master
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              copy.locationId,
              group.id,
              userId,
              copy.trackId,
              copy.originalPath,
              copy.originalFilename,
              copy.originalFolder,
              copy.fileHash,
              copy.audioFingerprint,
              copy.fileSize || 0,
              copy.format,
              copy.bitrate,
              copy.sampleRate,
              copy.bitDepth,
              copy.qualityScore,
              JSON.stringify({ tier: copy.qualityTier, reasons: copy.qualityReasons, isValid: copy.isValid }),
              copy.deviceName,
              copy.isExternal ? 1 : 0,
              copy.isOnline ? 1 : 0,
              JSON.stringify(copy.djReferences || []),
              JSON.stringify(copy.playlists || []),
              JSON.stringify(copy.cues || []),
              String(copy.trackId) === String(group.masterTrackId) ? 1 : 0
            )
        }
      }
      await db.exec('COMMIT')
    } catch (txErr) {
      await db.exec('ROLLBACK').catch(() => {})
      throw txErr
    }

    res.json(scanResult)
  } catch (error) {
    console.error('Duplicate scan error:', error)
    res.status(500).json({ error: error.message || 'Failed to scan duplicates' })
  }
})

router.post('/preview', async (req, res) => {
  try {
    const {
      groups = [],
      strategy = CONSOLIDATION_STRATEGIES.KEEP_BEST,
      redirectionMode = REDIRECTION_MODES.REFERENCE_REPAIR,
      destinationDir = null,
      masterOverrides = {},
    } = req.body || {}

    assertEnum(strategy, 'strategy', Object.values(CONSOLIDATION_STRATEGIES))
    assertEnum(redirectionMode, 'redirectionMode', Object.values(REDIRECTION_MODES))
    assertOptionalString(destinationDir, 'destinationDir', { max: 1000 })

    const preview = await previewConsolidation({
      groups,
      strategy,
      redirectionMode,
      destinationDir,
      masterOverrides,
    })
    res.json(preview)
  } catch (error) {
    if (error instanceof ValidationError) return sendValidationError(res, error)
    res.status(500).json({ error: error.message })
  }
})

router.post('/consolidate', async (req, res) => {
  try {
    const db = req.app.locals.db
    const userId = req.user.id
    const {
      groups = [],
      strategy = CONSOLIDATION_STRATEGIES.KEEP_BEST,
      redirectionMode = REDIRECTION_MODES.REFERENCE_REPAIR,
      destinationDir = null,
      masterOverrides = {},
    } = req.body || {}

    assertEnum(strategy, 'strategy', Object.values(CONSOLIDATION_STRATEGIES))
    assertEnum(redirectionMode, 'redirectionMode', Object.values(REDIRECTION_MODES))
    assertOptionalString(destinationDir, 'destinationDir', { max: 1000 })

    const { quarantineRoot, backupRoot } = getStorageRoots(req)
    const { report } = await executeConsolidation({
      groups,
      strategy,
      redirectionMode,
      destinationDir,
      quarantineRoot,
      backupRoot,
      masterOverrides,
      userId,
      db,
    })

    res.json({ success: report.status !== 'failed', report })
  } catch (error) {
    if (error instanceof ValidationError) return sendValidationError(res, error)
    console.error('Consolidation error:', error)
    res.status(500).json({ error: error.message })
  }
})

router.post('/undo/:jobId', async (req, res) => {
  try {
    const db = req.app.locals.db
    const userId = req.user.id
    const job = await db.prepare('SELECT * FROM consolidation_jobs WHERE id = ? AND user_id = ?').get(req.params.jobId, userId)
    if (!job) return res.status(404).json({ error: 'Consolidation job not found' })
    const report = JSON.parse(job.report || '{}')
    const result = await undoConsolidation({ report, db, userId })
    res.json(result)
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
})

router.get('/quarantine', async (req, res) => {
  try {
    const db = req.app.locals.db
    const userId = req.user.id
    const jobs = await db
      .prepare('SELECT * FROM consolidation_jobs WHERE user_id = ? ORDER BY created_at DESC LIMIT 50')
      .all(userId)
    const entries = await db
      .prepare('SELECT * FROM quarantine_entries WHERE user_id = ? ORDER BY created_at DESC LIMIT 500')
      .all(userId)
    const pending = await db
      .prepare(`SELECT * FROM consolidation_pending_ops WHERE user_id = ? AND status = 'pending_offline' ORDER BY created_at DESC`)
      .all(userId)
    res.json({
      jobs: jobs.map((j) => ({ ...j, report: j.report ? JSON.parse(j.report) : null })),
      entries,
      pending,
    })
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
})

router.post('/quarantine/:jobId/purge', async (req, res) => {
  try {
    const db = req.app.locals.db
    const userId = req.user.id
    const job = await db.prepare('SELECT * FROM consolidation_jobs WHERE id = ? AND user_id = ?').get(req.params.jobId, userId)
    if (!job) return res.status(404).json({ error: 'Consolidation job not found' })
    const report = JSON.parse(job.report || '{}')
    const result = await purgeQuarantineJob({ report, force: Boolean(req.body?.force), db, userId })
    await db.prepare('UPDATE consolidation_jobs SET report = ? WHERE id = ?').run(JSON.stringify(report), job.id)
    res.json(result)
  } catch (error) {
    res.status(400).json({ error: error.message })
  }
})

export default router
