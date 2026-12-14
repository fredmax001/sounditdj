import jwt from 'jsonwebtoken'

function getJwtSecret() {
  return process.env.JWT_SECRET || 'ricks-dj-secret-key'
}

function getJwtIssuer() {
  return process.env.JWT_ISSUER || 'ricks-dj'
}

function getJwtAudience() {
  return process.env.JWT_AUDIENCE || 'ricks-dj-api'
}

function getJwtExpiresIn() {
  return process.env.JWT_EXPIRES_IN || '2h'
}

const LOGIN_WINDOW_MS = 2 * 60 * 1000
const LOCKOUT_MS = 15 * 60 * 1000
const MAX_LOGIN_ATTEMPTS = 5

const failedLoginState = new Map()
const revokedUsersBefore = new Map()

export function revokeUserTokens(userId) {
  if (!userId) return
  // Subtract 0? Add 1 second resolution floor so tokens issued before revocation are invalidated.
  revokedUsersBefore.set(String(userId), Math.floor(Date.now() / 1000) + 1)
}

export function issueAccessToken(user, scope = 'user', extraClaims = {}) {
  return jwt.sign(
    {
      sub: user.id,
      userId: user.id,
      scope,
      tokenType: 'access',
      ...extraClaims,
    },
    getJwtSecret(),
    {
      expiresIn: getJwtExpiresIn(),
      issuer: getJwtIssuer(),
      audience: getJwtAudience(),
    }
  )
}

export function parseBearerToken(headerValue = '') {
  const [scheme, token] = headerValue.split(' ')
  if (scheme?.toLowerCase() !== 'bearer' || !token) {
    return null
  }
  return token
}

export function verifyAccessToken(token) {
  return jwt.verify(token, getJwtSecret(), {
    issuer: getJwtIssuer(),
    audience: getJwtAudience(),
  })
}

export async function authenticateToken(req, res, next) {
  let token = parseBearerToken(req.headers.authorization)
  if (!token && req.query.token) {
    token = String(req.query.token)
  }

  if (token) {
    try {
      const decoded = verifyAccessToken(token)
      const userId = decoded.sub || decoded.userId
      const revokedUntilSec = revokedUsersBefore.get(String(userId))
      if (revokedUntilSec && Number(decoded.iat || 0) < revokedUntilSec) {
        return res.status(401).json({ error: 'Session revoked. Please sign in again.' })
      }

      const db = req.app?.locals?.db
      if (db && userId) {
        try {
          const row = await db.prepare('SELECT account_status FROM users WHERE id = ?').get(userId)
          if (row && row.account_status === 'suspended') {
            return res.status(403).json({ error: 'Account suspended. Contact support.' })
          }
        } catch {
          // Minimal test schemas may omit users or account_status column
        }
      }

      req.user = {
        id: userId,
        scope: decoded.scope || 'user',
        exp: decoded.exp,
        role: decoded.role || null,
        permissions: Array.isArray(decoded.permissions) ? decoded.permissions : [],
      }
      return next()
    } catch {
      return res.status(401).json({ error: 'Invalid or expired authentication token' })
    }
  }

  if (process.env.ALLOW_DEV_AUTH_BYPASS === 'true' && process.env.NODE_ENV !== 'production') {
    req.user = {
      id: 'dev-user-1',
      scope: 'user',
      role: 'admin',
      permissions: [],
    }
    return next()
  }

  return res.status(401).json({ error: 'Authentication required' })
}

export function isLoginLocked(identifier) {
  const state = failedLoginState.get(identifier)
  if (!state) return { locked: false, retryAfterMs: 0 }

  if (state.lockedUntil && state.lockedUntil > Date.now()) {
    return { locked: true, retryAfterMs: state.lockedUntil - Date.now() }
  }

  if (state.lockedUntil && state.lockedUntil <= Date.now()) {
    failedLoginState.delete(identifier)
  }

  return { locked: false, retryAfterMs: 0 }
}

export function registerLoginFailure(identifier) {
  const now = Date.now()
  const state = failedLoginState.get(identifier)

  if (!state || now - state.firstFailureAt > LOGIN_WINDOW_MS) {
    failedLoginState.set(identifier, {
      count: 1,
      firstFailureAt: now,
      lockedUntil: null,
    })
    return { count: 1, lockedUntil: null }
  }

  state.count += 1

  if (state.count >= MAX_LOGIN_ATTEMPTS) {
    state.lockedUntil = now + LOCKOUT_MS
  }

  failedLoginState.set(identifier, state)
  return { count: state.count, lockedUntil: state.lockedUntil }
}

export function clearLoginFailures(identifier) {
  failedLoginState.delete(identifier)
}

export function getAuthConfig() {
  return {
    issuer: getJwtIssuer(),
    audience: getJwtAudience(),
    expiresIn: getJwtExpiresIn(),
    lockout: {
      maxAttempts: MAX_LOGIN_ATTEMPTS,
      windowMs: LOGIN_WINDOW_MS,
      lockoutMs: LOCKOUT_MS,
    },
  }
}
