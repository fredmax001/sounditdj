import { parseBearerToken, verifyAccessToken } from './auth.js'

export const ADMIN_ROLES = [
  'super_admin',
  'admin',
  'support',
  'analyst',
  // Legacy role keys mapped cleanly to enterprise tiers
  'system_admin',
  'moderator',
  'finance_admin',
  'support_admin',
]

export const ADMIN_ROLE_LABELS = {
  super_admin: 'Super Admin',
  admin: 'Admin',
  support: 'Support',
  analyst: 'Analyst',
  system_admin: 'Admin (System)',
  moderator: 'Admin (Moderator)',
  finance_admin: 'Analyst (Finance)',
  support_admin: 'Support',
}

const ALL_PERMISSIONS = [
  'dashboard.read',
  'users.read',
  'users.verify',
  'users.suspend',
  'users.delete',
  'users.reset_password',
  'djs.read',
  'djs.manage',
  'content.read',
  'content.manage',
  'library.read',
  'jobs.read',
  'jobs.manage',
  'devices.read',
  'billing.read',
  'billing.write',
  'storage.read',
  'notifications.read',
  'notifications.write',
  'support.read',
  'support.write',
  'reports.export',
  'settings.read',
  'settings.write',
  'team.read',
  'team.write',
  'audit.read',
  'apis.read',
  'security.read',
  'analytics.read',
  'infrastructure.read',
]

const ADMIN_TIER_PERMISSIONS = [
  'dashboard.read',
  'users.read',
  'users.verify',
  'users.suspend',
  'users.delete',
  'users.reset_password',
  'djs.read',
  'djs.manage',
  'content.read',
  'content.manage',
  'library.read',
  'jobs.read',
  'jobs.manage',
  'devices.read',
  'billing.read',
  'storage.read',
  'notifications.read',
  'notifications.write',
  'support.read',
  'support.write',
  'reports.export',
  'settings.read',
  'audit.read',
  'apis.read',
  'security.read',
  'analytics.read',
  'infrastructure.read',
]

const SUPPORT_TIER_PERMISSIONS = [
  'dashboard.read',
  'users.read',
  'users.verify',
  'users.suspend',
  'users.reset_password',
  'djs.read',
  'library.read',
  'jobs.read',
  'devices.read',
  'support.read',
  'support.write',
  'security.read',
]

const ANALYST_TIER_PERMISSIONS = [
  'dashboard.read',
  'users.read',
  'djs.read',
  'content.read',
  'library.read',
  'jobs.read',
  'devices.read',
  'billing.read',
  'storage.read',
  'reports.export',
  'analytics.read',
  'apis.read',
  'infrastructure.read',
]

export const ADMIN_PERMISSIONS = {
  super_admin: ALL_PERMISSIONS,
  admin: ADMIN_TIER_PERMISSIONS,
  system_admin: ADMIN_TIER_PERMISSIONS,
  moderator: ADMIN_TIER_PERMISSIONS,
  support: SUPPORT_TIER_PERMISSIONS,
  support_admin: SUPPORT_TIER_PERMISSIONS,
  analyst: ANALYST_TIER_PERMISSIONS,
  finance_admin: ANALYST_TIER_PERMISSIONS,
}

export function getAdminPermissions(role) {
  return ADMIN_PERMISSIONS[role] || []
}

export function isAdminScope(scope = '') {
  return typeof scope === 'string' && scope.startsWith('admin')
}

export async function requireAdminAuth(req, res, next) {
  const token = parseBearerToken(req.headers.authorization)
  if (!token) {
    return res.status(401).json({ error: 'Missing bearer token' })
  }

  try {
    const decoded = verifyAccessToken(token)

    if (!isAdminScope(decoded.scope)) {
      return res.status(403).json({ error: 'Admin token required' })
    }

    const adminId = decoded.sub || decoded.userId || decoded.adminId
    let role = decoded.role || null
    let permissions = Array.isArray(decoded.permissions) ? decoded.permissions : getAdminPermissions(role)
    let email = decoded.email || null
    let name = decoded.name || null

    if (!adminId || !role) {
      return res.status(401).json({ error: 'Invalid admin token payload' })
    }

    const db = req.app?.locals?.db
    if (db) {
      const liveAdmin = await db
        .prepare('SELECT id, email, name, role, account_status FROM admin_users WHERE id = ?')
        .get(adminId)

      if (!liveAdmin) {
        return res.status(401).json({ error: 'Admin account no longer exists' })
      }
      if (liveAdmin.account_status === 'suspended') {
        return res.status(403).json({ error: 'Admin account is suspended' })
      }
      role = liveAdmin.role
      permissions = getAdminPermissions(role)
      email = liveAdmin.email
      name = liveAdmin.name
    }

    req.admin = {
      id: adminId,
      scope: decoded.scope,
      role,
      permissions,
      exp: decoded.exp,
      email,
      name,
    }

    return next()
  } catch (error) {
    return res.status(401).json({ error: 'Invalid or expired admin token' })
  }
}

export function requireAdminPermission(permission) {
  return (req, res, next) => {
    if (!req.admin) {
      return res.status(401).json({ error: 'Admin authentication required' })
    }

    if (req.admin.role === 'super_admin') {
      return next()
    }

    if (!req.admin.permissions?.includes(permission)) {
      return res.status(403).json({
        error: 'Insufficient admin permissions',
        requiredPermission: permission,
      })
    }

    return next()
  }
}
