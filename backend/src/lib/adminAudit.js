import { v4 as uuidv4 } from 'uuid'
import { getTrustedClientIp, logSecurityEvent } from '../security/logging.js'

export async function recordAdminAudit(
  db,
  req,
  {
    action,
    targetType = null,
    targetId = null,
    before = null,
    after = null,
    result = 'success',
    adminOverride = null,
  }
) {
  const ipAddress = req ? getTrustedClientIp(req) : null

  const actor = adminOverride || req?.admin || {}
  const adminId = actor.id || 'system'
  const adminEmail = actor.email || null
  const adminRole = actor.role || null

  logSecurityEvent(
    action,
    {
      adminId,
      adminRole,
      targetType,
      targetId,
      result,
    },
    req
  )

  if (!db) return

  try {
    await db
      .prepare(
        `INSERT INTO admin_audit_logs (id, admin_id, admin_email, admin_role, action, target_type, target_id, before_json, after_json, ip_address, result)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        uuidv4(),
        adminId,
        adminEmail,
        adminRole,
        action,
        targetType,
        targetId ? String(targetId) : null,
        before !== null ? JSON.stringify(before) : null,
        after !== null ? JSON.stringify(after) : null,
        ipAddress,
        result
      )
  } catch (err) {
    console.warn('Failed to write admin_audit_logs:', err?.message || err)
  }
}

export function sanitizeFileNameOnly(filePath, includeFull = false) {
  if (!filePath) return null
  if (includeFull) return String(filePath)
  const parts = String(filePath).split(/[\\/]/)
  return parts[parts.length - 1] || null
}

export function sanitizeCsvCell(val) {
  const s = val === null || val === undefined ? '' : String(val)
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s
}

export function toCsv(headers = [], rows = []) {
  const esc = (val) => {
    const safe = sanitizeCsvCell(val)
    if (/[",\r\n]/.test(safe)) {
      return `"${safe.replace(/"/g, '""')}"`
    }
    return safe
  }
  const headerLine = headers.map(esc).join(',')
  const dataLines = rows.map((row) => headers.map((h) => esc(row[h])).join(','))
  return [headerLine, ...dataLines].join('\n')
}
