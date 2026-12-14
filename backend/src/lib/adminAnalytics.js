import fs from 'fs-extra'
import path from 'path'
import os from 'os'
import { getLogPaths } from '../security/logging.js'
import { getRateLimitStatus } from '../security/rateLimit.js'

const API_GROUPS = [
  { key: 'auth', prefix: '/api/auth', label: 'Authentication API' },
  { key: 'library', prefix: '/api/library', label: 'Library API' },
  { key: 'analysis', prefix: '/api/analyze', label: 'Analyzer API' },
  { key: 'integration', prefix: '/api/integration', label: 'Integration API' },
  { key: 'settings', prefix: '/api/settings', label: 'Settings API' },
  { key: 'billing', prefix: '/api/admin/billing', label: 'Billing API' },
  { key: 'admin', prefix: '/api/admin', label: 'Admin API' },
]

let cachedSizes = { ts: 0, databaseSizeBytes: 0, uploadsSizeBytes: 0, tempSizeBytes: 0 }

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const unitIndex = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1)
  const value = bytes / (1024 ** unitIndex)
  return `${value.toFixed(value >= 10 || unitIndex === 0 ? 0 : 1)} ${units[unitIndex]}`
}

async function getDirectorySize(targetPath) {
  try {
    if (!(await fs.pathExists(targetPath))) return 0
    const stats = await fs.stat(targetPath)
    if (stats.isFile()) return stats.size
    if (!stats.isDirectory()) return 0
    const entries = await fs.readdir(targetPath)
    const sizes = await Promise.all(entries.map((entry) => getDirectorySize(path.join(targetPath, entry))))
    return sizes.reduce((sum, s) => sum + s, 0)
  } catch {
    return 0
  }
}

export async function getStorageSizes(runtime) {
  const now = Date.now()
  if (now - cachedSizes.ts < 15000) {
    return cachedSizes
  }
  const [databaseSizeBytes, uploadsSizeBytes, tempSizeBytes] = await Promise.all([
    runtime?.dbPath ? getDirectorySize(runtime.dbPath) : 0,
    runtime?.uploadsDir ? getDirectorySize(runtime.uploadsDir) : 0,
    runtime?.tempDir ? getDirectorySize(runtime.tempDir) : 0,
  ])
  cachedSizes = { ts: now, databaseSizeBytes, uploadsSizeBytes, tempSizeBytes }
  return cachedSizes
}

export async function readRecentJsonLines(filePath, maxBytes = 512 * 1024) {
  try {
    if (!(await fs.pathExists(filePath))) return []
    const stats = await fs.stat(filePath)
    if (stats.size === 0) return []

    let content = ''
    if (stats.size <= maxBytes) {
      content = await fs.readFile(filePath, 'utf8')
    } else {
      const fd = await fs.open(filePath, 'r')
      try {
        const buffer = Buffer.alloc(maxBytes)
        await fs.read(fd, buffer, 0, maxBytes, stats.size - maxBytes)
        content = buffer.toString('utf8')
        const firstNewline = content.indexOf('\n')
        if (firstNewline >= 0) content = content.slice(firstNewline + 1)
      } finally {
        await fs.close(fd)
      }
    }

    return content
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => {
        try {
          return JSON.parse(l)
        } catch {
          return null
        }
      })
      .filter(Boolean)
  } catch {
    return []
  }
}

function resolveRangeDays(range = '7d') {
  switch (range) {
    case '24h':
      return 1
    case '30d':
      return 30
    case '1y':
      return 365
    case '7d':
    default:
      return 7
  }
}

function getBucketDays(days) {
  const count = Math.min(Math.max(days, 1), 30)
  const out = []
  const now = new Date()
  for (let i = count - 1; i >= 0; i -= 1) {
    const d = new Date(now)
    d.setUTCDate(now.getUTCDate() - i)
    out.push(d.toISOString().slice(0, 10))
  }
  return out
}

function getLast24Hours() {
  const out = []
  const now = new Date()
  now.setUTCMinutes(0, 0, 0)
  for (let i = 23; i >= 0; i -= 1) {
    const d = new Date(now)
    d.setUTCHours(now.getUTCHours() - i)
    out.push(d.toISOString().slice(11, 16))
  }
  return out
}

export async function buildDashboardData(db, runtime, range = '7d') {
  const days = resolveRangeDays(range)
  const sinceModifier = `-${days} days`
  const { auditLogPath, securityLogPath } = getLogPaths()

  const [
    totalUsersRow,
    activeUsersRow,
    newRegRow,
    verifiedUsersRow,
    suspendedUsersRow,
    totalDjsRow,
    verifiedDjsRow,
    activeSubsRow,
    expiredSubsRow,
    revenueRow,
    tracksRow,
    analyzedTracksRow,
    playlistsRow,
    mixesRow,
    analysesRow,
    usbExportsRow,
    syncCountRow,
    failedMigRow,
    failedAudioRow,
    openTicketsRow,
    dupGroupsRow,
    recentUsers,
    recentAudits,
    userGrowthRows,
    auditEntries,
    securityEntries,
    sizes,
    visitsRangeRow,
    visitsAllTimeRow,
    downloadsRangeRow,
    downloadsAllTimeRow,
    downloadsPlatformRows,
    visitsDailyRows,
    downloadsDailyRows,
    topPagesRows,
    recentDownloadsRows,
  ] = await Promise.all([
    db.prepare('SELECT COUNT(*) AS count FROM users').get(),
    db.prepare("SELECT COUNT(*) AS count FROM users WHERE COALESCE(account_status, 'active') = 'active' AND (last_login_at >= datetime('now', '-30 days') OR created_at >= datetime('now', '-30 days'))").get(),
    db.prepare('SELECT COUNT(*) AS count FROM users WHERE created_at >= datetime(\'now\', ?)').get(sinceModifier),
    db.prepare('SELECT COUNT(*) AS count FROM users WHERE is_verified = 1 OR email_verified = 1').get(),
    db.prepare("SELECT COUNT(*) AS count FROM users WHERE account_status = 'suspended'").get(),
    db.prepare("SELECT COUNT(*) AS count FROM users WHERE COALESCE(TRIM(dj_name), '') != '' OR id IN (SELECT DISTINCT user_id FROM dj_mixes WHERE user_id IS NOT NULL)").get(),
    db.prepare('SELECT COUNT(*) AS count FROM users WHERE dj_verified = 1').get(),
    db.prepare("SELECT COUNT(*) AS count FROM user_subscriptions WHERE status = 'active'").get(),
    db.prepare("SELECT COUNT(*) AS count FROM user_subscriptions WHERE status = 'expired' OR (expires_at IS NOT NULL AND expires_at < CURRENT_TIMESTAMP AND status = 'active')").get(),
    db.prepare("SELECT COALESCE(SUM(CASE WHEN tx_type = 'refund' THEN -amount_cents ELSE amount_cents END), 0) AS cents FROM billing_transactions WHERE status = 'paid' AND created_at >= datetime('now', ?)").get(sinceModifier),
    db.prepare('SELECT COUNT(*) AS count FROM tracks').get(),
    db.prepare('SELECT COUNT(*) AS count FROM tracks WHERE bpm IS NOT NULL AND key IS NOT NULL').get(),
    db.prepare('SELECT COUNT(*) AS count FROM playlists').get(),
    db.prepare('SELECT COUNT(*) AS count FROM dj_mixes').get(),
    db.prepare('SELECT COUNT(*) AS count FROM analysis_results').get(),
    db.prepare('SELECT COUNT(*) AS count FROM usb_exports').get(),
    db.prepare('SELECT COUNT(*) AS count FROM sync_state').get().catch(() => ({ count: 0 })),
    db.prepare("SELECT COUNT(*) AS count FROM migration_jobs WHERE status = 'failed'").get().catch(() => ({ count: 0 })),
    db.prepare("SELECT COUNT(*) AS count FROM audio_jobs WHERE status = 'failed'").get().catch(() => ({ count: 0 })),
    db.prepare("SELECT COUNT(*) AS count FROM support_tickets WHERE COALESCE(status, 'open') IN ('open', 'in_progress')").get().catch(() => ({ count: 0 })),
    db.prepare("SELECT COUNT(*) AS count FROM duplicate_groups WHERE status != 'resolved'").get().catch(() => ({ count: 0 })),
    db.prepare('SELECT id, name, dj_name, email, account_status, is_verified, email_verified, created_at, last_login_at FROM users ORDER BY created_at DESC LIMIT 6').all(),
    db.prepare('SELECT id, admin_email, admin_role, action, target_type, target_id, ip_address, result, created_at FROM admin_audit_logs ORDER BY created_at DESC LIMIT 8').all(),
    db.prepare("SELECT substr(created_at, 1, 10) AS bucket, COUNT(*) AS count FROM users WHERE created_at >= datetime('now', ?) GROUP BY substr(created_at, 1, 10)").all(sinceModifier),
    readRecentJsonLines(auditLogPath),
    readRecentJsonLines(securityLogPath),
    getStorageSizes(runtime),
    db.prepare("SELECT COUNT(*) AS visits, COUNT(DISTINCT visitor_hash) AS unique_visitors FROM site_visits WHERE created_at >= datetime('now', ?)").get(sinceModifier).catch(() => ({ visits: 0, unique_visitors: 0 })),
    db.prepare('SELECT COUNT(*) AS visits, COUNT(DISTINCT visitor_hash) AS unique_visitors FROM site_visits').get().catch(() => ({ visits: 0, unique_visitors: 0 })),
    db.prepare("SELECT COUNT(*) AS count, COUNT(DISTINCT visitor_hash) AS unique_downloaders FROM app_downloads WHERE created_at >= datetime('now', ?)").get(sinceModifier).catch(() => ({ count: 0, unique_downloaders: 0 })),
    db.prepare('SELECT COUNT(*) AS count, COUNT(DISTINCT visitor_hash) AS unique_downloaders FROM app_downloads').get().catch(() => ({ count: 0, unique_downloaders: 0 })),
    db.prepare('SELECT platform, COUNT(*) AS count FROM app_downloads GROUP BY platform').all().catch(() => []),
    db.prepare("SELECT substr(created_at, 1, 10) AS bucket, COUNT(*) AS visits, COUNT(DISTINCT visitor_hash) AS unique_visitors FROM site_visits WHERE created_at >= datetime('now', ?) GROUP BY substr(created_at, 1, 10)").all(sinceModifier).catch(() => []),
    db.prepare("SELECT substr(created_at, 1, 10) AS bucket, COUNT(*) AS downloads FROM app_downloads WHERE created_at >= datetime('now', ?) GROUP BY substr(created_at, 1, 10)").all(sinceModifier).catch(() => []),
    db.prepare("SELECT path, COUNT(*) AS visits, COUNT(DISTINCT visitor_hash) AS unique_visitors FROM site_visits WHERE created_at >= datetime('now', ?) GROUP BY path ORDER BY visits DESC LIMIT 8").all(sinceModifier).catch(() => []),
    db.prepare('SELECT id, platform, filename, source_page, referrer, created_at FROM app_downloads ORDER BY created_at DESC LIMIT 15').all().catch(() => []),
  ])

  const bucketDays = getBucketDays(Math.min(days, 14))
  const growthMap = Object.fromEntries(bucketDays.map((d) => [d, 0]))
  for (const r of userGrowthRows) {
    if (r?.bucket && r.bucket in growthMap) growthMap[r.bucket] = Number(r.count || 0)
  }

  const visitsMap = Object.fromEntries(bucketDays.map((d) => [d, { visits: 0, uniqueVisitors: 0, downloads: 0 }]))
  for (const r of visitsDailyRows || []) {
    if (r?.bucket && r.bucket in visitsMap) {
      visitsMap[r.bucket].visits = Number(r.visits || 0)
      visitsMap[r.bucket].uniqueVisitors = Number(r.unique_visitors || 0)
    }
  }
  for (const r of downloadsDailyRows || []) {
    if (r?.bucket && r.bucket in visitsMap) {
      visitsMap[r.bucket].downloads = Number(r.downloads || 0)
    }
  }

  const downloadsByPlatform = { macArm64: 0, macIntel: 0, windows: 0, other: 0 }
  for (const row of downloadsPlatformRows || []) {
    const c = Number(row.count || 0)
    if (row.platform === 'mac-arm64') downloadsByPlatform.macArm64 += c
    else if (row.platform === 'mac-x64') downloadsByPlatform.macIntel += c
    else if (row.platform === 'windows') downloadsByPlatform.windows += c
    else downloadsByPlatform.other += c
  }

  const trafficMap = Object.fromEntries(bucketDays.map((d) => [d, 0]))
  for (const e of auditEntries) {
    const b = String(e.timestamp || '').slice(0, 10)
    if (b in trafficMap) trafficMap[b] += 1
  }

  const hours = getLast24Hours()
  const hourBuckets = Object.fromEntries(hours.map((h) => [h, { requests: 0, duration: 0, errors: 0 }]))
  let totalErrors = 0
  for (const e of auditEntries) {
    const sc = Number(e.statusCode || 0)
    if (sc >= 500) totalErrors += 1
    const h = String(e.timestamp || '').slice(11, 16)
    const bucket = hourBuckets[h]
    if (bucket) {
      bucket.requests += 1
      bucket.duration += Number(e.durationMs || 0)
      if (sc >= 500) bucket.errors += 1
    }
  }

  const rateLimit = getRateLimitStatus()
  const mem = process.memoryUsage()
  const failedJobsTotal = Number(failedMigRow?.count || 0) + Number(failedAudioRow?.count || 0)
  const totalStorageBytes = sizes.databaseSizeBytes + sizes.uploadsSizeBytes + sizes.tempSizeBytes
  const errorRate = auditEntries.length ? Math.round((totalErrors / auditEntries.length) * 1000) / 10 : 0

  const apiServices = API_GROUPS.map((g) => {
    const matches = auditEntries.filter((e) => String(e.path || '').startsWith(g.prefix))
    const errs = matches.filter((e) => Number(e.statusCode || 0) >= 500).length
    const avgMs = matches.length ? Math.round(matches.reduce((s, e) => s + Number(e.durationMs || 0), 0) / matches.length) : 0
    const lastCode = matches.length ? Number(matches[matches.length - 1].statusCode || 0) : null
    return {
      key: g.key,
      label: g.label,
      route: g.prefix,
      requests: matches.length,
      errorRate: matches.length ? Math.round((errs / matches.length) * 100) : 0,
      avgDurationMs: avgMs,
      status: !matches.length ? 'idle' : (lastCode >= 500 ? 'degraded' : 'online'),
      lastStatusCode: lastCode,
    }
  })

  const alerts = []
  if (failedJobsTotal > 0) {
    alerts.push({ level: 'warning', title: `${failedJobsTotal} failed background job(s)`, detail: 'Review Audio Jobs to inspect errors and retry.' })
  }
  if (Number(openTicketsRow?.count || 0) > 0) {
    alerts.push({ level: 'info', title: `${openTicketsRow.count} open support ticket(s)`, detail: 'Pending response inside Support Queue.' })
  }
  if (rateLimit?.protectionMode) {
    alerts.push({ level: 'warning', title: 'Traffic spike protection active', detail: 'Rate limit thresholds automatically tightened.' })
  }
  if (Number(dupGroupsRow?.count || 0) > 0) {
    alerts.push({ level: 'info', title: `${dupGroupsRow.count} unresolved duplicate group(s)`, detail: 'Non-destructive duplicate reports ready in Library Health.' })
  }

  return {
    range,
    generatedAt: new Date().toISOString(),
    kpis: {
      totalUsers: Number(totalUsersRow?.count || 0),
      activeUsers: Number(activeUsersRow?.count || 0),
      newRegistrations: Number(newRegRow?.count || 0),
      verifiedAccounts: Number(verifiedUsersRow?.count || 0),
      suspendedUsers: Number(suspendedUsersRow?.count || 0),
      totalDjs: Number(totalDjsRow?.count || 0),
      verifiedDjs: Number(verifiedDjsRow?.count || 0),
      activeSubscriptions: Number(activeSubsRow?.count || 0),
      expiredSubscriptions: Number(expiredSubsRow?.count || 0),
      revenueCents: Number(revenueRow?.cents || 0),
      totalTracks: Number(tracksRow?.count || 0),
      analyzedTracks: Number(analyzedTracksRow?.count || 0),
      totalPlaylists: Number(playlistsRow?.count || 0),
      totalMixes: Number(mixesRow?.count || 0),
      totalAnalyses: Number(analysesRow?.count || 0),
      usbExports: Number(usbExportsRow?.count || 0),
      cloudSyncs: Number(syncCountRow?.count || 0),
      failedJobs: failedJobsTotal,
      openTickets: Number(openTicketsRow?.count || 0),
      duplicateGroups: Number(dupGroupsRow?.count || 0),
      apiRequestsRecent: auditEntries.length,
      apiErrorRate: errorRate,
      storageBytes: totalStorageBytes,
      storageFormatted: formatBytes(totalStorageBytes),
      systemHealth: errorRate > 5 ? 'degraded' : 'healthy',
      totalVisits: Number(visitsRangeRow?.visits || 0),
      uniqueVisitors: Number(visitsRangeRow?.unique_visitors || 0),
      totalVisitsAllTime: Number(visitsAllTimeRow?.visits || 0),
      uniqueVisitorsAllTime: Number(visitsAllTimeRow?.unique_visitors || 0),
      totalDownloads: Number(downloadsRangeRow?.count || 0),
      uniqueDownloaders: Number(downloadsRangeRow?.unique_downloaders || 0),
      totalDownloadsAllTime: Number(downloadsAllTimeRow?.count || 0),
    },
    downloadsByPlatform,
    topPages: (topPagesRows || []).map((r) => ({
      path: r.path,
      visits: Number(r.visits || 0),
      uniqueVisitors: Number(r.unique_visitors || 0),
    })),
    recentDownloads: (recentDownloadsRows || []).map((d) => ({
      id: d.id,
      platform: d.platform,
      filename: d.filename,
      sourcePage: d.source_page || '/',
      referrer: d.referrer || null,
      createdAt: d.created_at,
    })),
    charts: {
      userGrowth: bucketDays.map((d) => ({ label: d.slice(5), value: growthMap[d] })),
      visitsDownloads: bucketDays.map((d) => ({
        label: d.slice(5),
        visits: visitsMap[d].visits,
        uniqueVisitors: visitsMap[d].uniqueVisitors,
        downloads: visitsMap[d].downloads,
      })),
      trafficAnalytics: bucketDays.map((d) => ({ label: d.slice(5), requests: trafficMap[d] })),
      systemLoad: hours.map((h) => ({
        hour: h,
        requests: hourBuckets[h].requests,
        latency: hourBuckets[h].requests ? Math.round(hourBuckets[h].duration / hourBuckets[h].requests) : 0,
        errors: hourBuckets[h].errors,
      })),
    },
    recentUsers: recentUsers.map((u) => ({
      id: u.id,
      name: u.name || 'Unnamed User',
      djName: u.dj_name || null,
      email: u.email,
      accountStatus: u.account_status || 'active',
      isVerified: Boolean(u.is_verified || u.email_verified),
      createdAt: u.created_at,
      lastLoginAt: u.last_login_at,
    })),
    recentAudits,
    securityEvents: securityEntries.slice(-20).reverse(),
    alerts,
    apiServices,
    infrastructure: {
      nodeVersion: process.version,
      cpuLoad1m: Number(os.loadavg()[0].toFixed(2)),
      uptimeMinutes: Math.round((Date.now() - (runtime?.startedAt || Date.now())) / 60000),
      rssMemoryMb: Math.round(mem.rss / 1048576),
      heapUsedMb: Math.round(mem.heapUsed / 1048576),
      databaseSize: formatBytes(sizes.databaseSizeBytes),
      uploadsSize: formatBytes(sizes.uploadsSizeBytes),
      tempSize: formatBytes(sizes.tempSizeBytes),
      rateLimit,
    },
  }
}

export async function buildLibraryOverview(db) {
  const [
    totalsRow,
    missingMetaRow,
    formatsRows,
    keyDistRows,
    bpmBucketsRow,
    dupGroupsRow,
    dupLocsRow,
    quarantineRow,
  ] = await Promise.all([
    db.prepare(`
      SELECT
        COUNT(*) AS total,
        SUM(CASE WHEN bpm IS NOT NULL AND bpm > 0 THEN 1 ELSE 0 END) AS with_bpm,
        SUM(CASE WHEN COALESCE(TRIM(key), '') != '' THEN 1 ELSE 0 END) AS with_key,
        SUM(CASE WHEN COALESCE(TRIM(artwork), '') != '' THEN 1 ELSE 0 END) AS with_artwork,
        SUM(CASE WHEN analyzed_at IS NOT NULL THEN 1 ELSE 0 END) AS analyzed
      FROM tracks
    `).get(),
    db.prepare(`
      SELECT
        SUM(CASE WHEN COALESCE(TRIM(title), '') = '' THEN 1 ELSE 0 END) AS missing_title,
        SUM(CASE WHEN COALESCE(TRIM(artist), '') = '' THEN 1 ELSE 0 END) AS missing_artist,
        SUM(CASE WHEN bpm IS NULL OR bpm <= 0 THEN 1 ELSE 0 END) AS missing_bpm,
        SUM(CASE WHEN COALESCE(TRIM(key), '') = '' THEN 1 ELSE 0 END) AS missing_key,
        SUM(CASE WHEN COALESCE(TRIM(genre), '') = '' THEN 1 ELSE 0 END) AS missing_genre
      FROM tracks
    `).get(),
    db.prepare(`
      SELECT LOWER(COALESCE(NULLIF(TRIM(genre), ''), 'Unspecified')) AS label, COUNT(*) AS count
      FROM tracks
      GROUP BY LOWER(COALESCE(NULLIF(TRIM(genre), ''), 'Unspecified'))
      ORDER BY count DESC
      LIMIT 8
    `).all(),
    db.prepare(`
      SELECT UPPER(TRIM(key)) AS key_label, COUNT(*) AS count
      FROM tracks
      WHERE COALESCE(TRIM(key), '') != ''
      GROUP BY UPPER(TRIM(key))
      ORDER BY count DESC
      LIMIT 12
    `).all(),
    db.prepare(`
      SELECT
        SUM(CASE WHEN bpm > 0 AND bpm < 100 THEN 1 ELSE 0 END) AS under100,
        SUM(CASE WHEN bpm >= 100 AND bpm < 120 THEN 1 ELSE 0 END) AS b100_119,
        SUM(CASE WHEN bpm >= 120 AND bpm < 130 THEN 1 ELSE 0 END) AS b120_129,
        SUM(CASE WHEN bpm >= 130 THEN 1 ELSE 0 END) AS b130_plus
      FROM tracks
    `).get(),
    db.prepare('SELECT COUNT(*) AS total, SUM(CASE WHEN status = \'resolved\' THEN 1 ELSE 0 END) AS resolved FROM duplicate_groups').get().catch(() => ({ total: 0, resolved: 0 })),
    db.prepare('SELECT COUNT(*) AS count FROM duplicate_locations').get().catch(() => ({ count: 0 })),
    db.prepare('SELECT COUNT(*) AS count, COALESCE(SUM(file_size), 0) AS bytes FROM quarantine_entries WHERE status = \'quarantined\'').get().catch(() => ({ count: 0, bytes: 0 })),
  ])

  const allTrackNames = await db.prepare('SELECT filename, original_name FROM tracks').all()
  const extCounts = {}
  for (const r of allTrackNames) {
    const ext = (path.extname(r.original_name || r.filename || '') || '.unknown').toLowerCase()
    extCounts[ext] = (extCounts[ext] || 0) + 1
  }

  return {
    totals: {
      totalTracks: Number(totalsRow?.total || 0),
      withBpm: Number(totalsRow?.with_bpm || 0),
      withKey: Number(totalsRow?.with_key || 0),
      withArtwork: Number(totalsRow?.with_artwork || 0),
      analyzed: Number(totalsRow?.analyzed || 0),
    },
    missingMetadata: {
      title: Number(missingMetaRow?.missing_title || 0),
      artist: Number(missingMetaRow?.missing_artist || 0),
      bpm: Number(missingMetaRow?.missing_bpm || 0),
      key: Number(missingMetaRow?.missing_key || 0),
      genre: Number(missingMetaRow?.missing_genre || 0),
    },
    formats: Object.entries(extCounts)
      .map(([ext, count]) => ({ format: ext.replace('.', '').toUpperCase(), count }))
      .sort((a, b) => b.count - a.count),
    topGenres: formatsRows,
    topKeys: keyDistRows,
    bpmDistribution: {
      under100: Number(bpmBucketsRow?.under100 || 0),
      '100-119': Number(bpmBucketsRow?.b100_119 || 0),
      '120-129': Number(bpmBucketsRow?.b120_129 || 0),
      '130+': Number(bpmBucketsRow?.b130_plus || 0),
    },
    duplicates: {
      totalGroups: Number(dupGroupsRow?.total || 0),
      resolvedGroups: Number(dupGroupsRow?.resolved || 0),
      totalLocations: Number(dupLocsRow?.count || 0),
      quarantinedFiles: Number(quarantineRow?.count || 0),
      quarantinedBytes: Number(quarantineRow?.bytes || 0),
      quarantinedFormatted: formatBytes(Number(quarantineRow?.bytes || 0)),
    },
  }
}

export async function buildStorageOverview(db, runtime) {
  const sizes = await getStorageSizes(runtime)
  const uploadsDir = runtime?.uploadsDir
  const [mixesDirBytes, profilesDirBytes, visualizerDirBytes, quarantineDirBytes] = uploadsDir
    ? await Promise.all([
        getDirectorySize(path.join(uploadsDir, 'mixes_public')),
        getDirectorySize(path.join(uploadsDir, 'profiles')),
        getDirectorySize(path.join(uploadsDir, 'visualizer')),
        getDirectorySize(path.join(uploadsDir, 'quarantine')),
      ])
    : [0, 0, 0, 0]

  const [perUserRows, syncRows, missingTrackCount] = await Promise.all([
    db.prepare(`
      SELECT u.id, u.name, u.email,
             COUNT(DISTINCT t.id) AS track_count,
             COUNT(DISTINCT m.id) AS mix_count,
             COALESCE(sp.storage_quota_mb, 1024) AS quota_mb
      FROM users u
      LEFT JOIN tracks t ON t.user_id = u.id
      LEFT JOIN dj_mixes m ON m.user_id = u.id
      LEFT JOIN user_subscriptions us ON us.user_id = u.id AND us.status = 'active'
      LEFT JOIN subscription_plans sp ON sp.id = us.plan_id
      GROUP BY u.id
      ORDER BY track_count DESC, mix_count DESC
      LIMIT 25
    `).all(),
    db.prepare(`
      SELECT s.user_id, u.email, u.name, s.revision, s.last_synced_at, s.conflict_policy
      FROM sync_state s
      LEFT JOIN users u ON u.id = s.user_id
      ORDER BY s.last_synced_at DESC
      LIMIT 20
    `).all().catch(() => []),
    db.prepare("SELECT COUNT(*) AS count FROM tracks WHERE COALESCE(path, '') = ''").get(),
  ])

  const totalUsedBytes = sizes.databaseSizeBytes + sizes.uploadsSizeBytes + sizes.tempSizeBytes
  return {
    totals: {
      totalUsedBytes,
      totalUsedFormatted: formatBytes(totalUsedBytes),
      databaseSize: formatBytes(sizes.databaseSizeBytes),
      uploadsSize: formatBytes(sizes.uploadsSizeBytes),
      tempSize: formatBytes(sizes.tempSizeBytes),
      mixesSize: formatBytes(mixesDirBytes),
      profilesSize: formatBytes(profilesDirBytes),
      visualizerSize: formatBytes(visualizerDirBytes),
      quarantineSize: formatBytes(quarantineDirBytes),
      tracksWithoutPath: Number(missingTrackCount?.count || 0),
    },
    userConsumption: perUserRows,
    recentSyncs: syncRows,
  }
}
