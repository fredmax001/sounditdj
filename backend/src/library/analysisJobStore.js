import path from 'path'
import fs from 'fs-extra'

const JOB_FILENAME = 'analysis-job.json'

function getJobFilePath(profileDir) {
  return path.join(profileDir, JOB_FILENAME)
}

function uniqueStrings(list) {
  const seen = new Set()
  const out = []
  for (const item of Array.isArray(list) ? list : []) {
    const s = String(item || '').trim()
    if (!s || seen.has(s)) continue
    seen.add(s)
    out.push(s)
  }
  return out
}

/**
 * Load persisted background audio analysis job for a profile, if any exists.
 */
export async function loadAnalysisJob(profileDir) {
  if (!profileDir) return null
  const filePath = getJobFilePath(profileDir)
  if (!(await fs.pathExists(filePath))) return null
  try {
    const raw = await fs.readJson(filePath)
    if (!raw || !Array.isArray(raw.pendingIds)) return null
    const completedIds = uniqueStrings(raw.completedIds)
    const failedIds = uniqueStrings(raw.failedIds)
    const completedSet = new Set(completedIds)
    const failedSet = new Set(failedIds)
    const pendingIds = uniqueStrings(raw.pendingIds).filter(
      (id) => !completedSet.has(id) && !failedSet.has(id)
    )
    return {
      jobId: String(raw.jobId || `job-${Date.now()}`),
      profileId: String(raw.profileId || 'local-offline'),
      totalCount: Number(raw.totalCount) || completedIds.length + failedIds.length + pendingIds.length,
      completedIds,
      failedIds,
      pendingIds,
      lastCompletedTrackId: raw.lastCompletedTrackId ? String(raw.lastCompletedTrackId) : null,
      status: String(raw.status || (pendingIds.length > 0 ? 'paused' : 'completed')),
      startedAt: raw.startedAt || new Date().toISOString(),
      updatedAt: raw.updatedAt || new Date().toISOString(),
    }
  } catch {
    return null
  }
}

/**
 * Atomically persist the background analysis checkpoint to disk so closing the app or sleeping resumes cleanly.
 */
export async function saveAnalysisJobCheckpoint(profileDir, jobState = {}) {
  if (!profileDir) return null
  await fs.ensureDir(profileDir)
  const filePath = getJobFilePath(profileDir)
  const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}`

  const completedIds = uniqueStrings(jobState.completedIds)
  const failedIds = uniqueStrings(jobState.failedIds)
  const doneSet = new Set([...completedIds, ...failedIds])
  const pendingIds = uniqueStrings(jobState.pendingIds).filter((id) => !doneSet.has(id))
  const totalCount = Math.max(
    Number(jobState.totalCount) || 0,
    completedIds.length + failedIds.length + pendingIds.length
  )

  const payload = {
    jobId: String(jobState.jobId || `job-${Date.now()}`),
    profileId: String(jobState.profileId || 'local-offline'),
    totalCount,
    completedIds,
    failedIds,
    pendingIds,
    lastCompletedTrackId: jobState.lastCompletedTrackId ? String(jobState.lastCompletedTrackId) : null,
    status: pendingIds.length === 0 && jobState.status !== 'cancelled'
      ? 'completed'
      : String(jobState.status || 'running'),
    startedAt: jobState.startedAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }

  await fs.writeJson(tmpPath, payload, { spaces: 2 })
  await fs.move(tmpPath, filePath, { overwrite: true })
  return payload
}

/**
 * Record completion or failure of a single track and advance the checkpoint.
 */
export async function recordAnalysisTrackProgress(profileDir, { trackId, success = true } = {}) {
  const existing = (await loadAnalysisJob(profileDir)) || {
    jobId: `job-${Date.now()}`,
    profileId: 'local-offline',
    totalCount: 0,
    completedIds: [],
    failedIds: [],
    pendingIds: [],
    startedAt: new Date().toISOString(),
  }
  const sid = String(trackId || '').trim()
  if (!sid) return existing

  const completedIds = success
    ? uniqueStrings([...existing.completedIds, sid])
    : existing.completedIds
  const failedIds = !success
    ? uniqueStrings([...existing.failedIds, sid])
    : existing.failedIds
  const pendingIds = existing.pendingIds.filter((id) => id !== sid)

  return saveAnalysisJobCheckpoint(profileDir, {
    ...existing,
    completedIds,
    failedIds,
    pendingIds,
    lastCompletedTrackId: success ? sid : existing.lastCompletedTrackId,
    status: pendingIds.length === 0 ? 'completed' : existing.status || 'running',
  })
}

export async function clearAnalysisJob(profileDir) {
  if (!profileDir) return { cleared: true }
  const filePath = getJobFilePath(profileDir)
  await fs.remove(filePath).catch(() => {})
  return { cleared: true }
}

export default {
  loadAnalysisJob,
  saveAnalysisJobCheckpoint,
  recordAnalysisTrackProgress,
  clearAnalysisJob,
}
