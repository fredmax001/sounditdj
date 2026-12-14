import path from 'path'
import fs from 'fs-extra'

export const OFFLINE_PROFILE_ID = 'local-offline'
export const SIGNED_OUT_PROFILE_ID = 'signed-out'

/**
 * Normalize an account or offline identifier into a safe filesystem profile ID.
 * Ensures every cloud account and the local offline library occupy distinct directories.
 */
export function sanitizeProfileId(rawProfileId) {
  const raw = String(rawProfileId || '').trim()
  if (!raw || raw === OFFLINE_PROFILE_ID) return OFFLINE_PROFILE_ID
  if (raw === SIGNED_OUT_PROFILE_ID) return SIGNED_OUT_PROFILE_ID
  const withoutPrefix = raw.startsWith('account-') ? raw.slice('account-'.length) : raw
  const cleaned = withoutPrefix.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '')
  if (!cleaned) return OFFLINE_PROFILE_ID
  return `account-${cleaned}`
}

/**
 * Resolve the isolated storage directory for a specific profile under baseUserDataDir.
 */
export function getProfileStorageDir(baseUserDataDir, rawProfileId) {
  const safeId = sanitizeProfileId(rawProfileId)
  return path.join(baseUserDataDir, 'profiles', safeId)
}

/**
 * Resolve all profile-isolated file paths (library JSON, analysis cache, job checkpoint, backups, quarantine).
 * Intentionally does NOT read legacy shared root files so offline/local mode never inherits another account's data.
 */
export async function resolveProfilePaths(baseUserDataDir, rawProfileId) {
  const safeId = sanitizeProfileId(rawProfileId)
  const profileDir = getProfileStorageDir(baseUserDataDir, safeId)
  const backupsDir = path.join(profileDir, 'backups')
  const importedUsbDir = path.join(profileDir, 'imported-usb')
  const artworkDir = path.join(profileDir, 'artwork')
  const quarantineDir = path.join(profileDir, 'quarantine')
  const consolidationBackupsDir = path.join(profileDir, 'consolidation-backups')

  await fs.ensureDir(profileDir)
  return {
    profileId: safeId,
    profileDir,
    libraryFile: path.join(profileDir, 'sounditdj-library.json'),
    analysisCacheFile: path.join(profileDir, 'sounditdj-analysis-cache.json'),
    analysisJobFile: path.join(profileDir, 'analysis-job.json'),
    consolidationFile: path.join(profileDir, 'sounditdj-consolidation.json'),
    cloudDrivesFile: path.join(profileDir, 'cloud-drives.json'),
    backupsDir,
    importedUsbDir,
    artworkDir,
    quarantineDir,
    consolidationBackupsDir,
  }
}

export default {
  OFFLINE_PROFILE_ID,
  SIGNED_OUT_PROFILE_ID,
  sanitizeProfileId,
  getProfileStorageDir,
  resolveProfilePaths,
}
