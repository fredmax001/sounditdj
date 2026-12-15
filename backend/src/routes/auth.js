import express from 'express'
import crypto from 'crypto'
import bcrypt from 'bcryptjs'
import { v4 as uuidv4 } from 'uuid'

import {
  authenticateToken,
  clearLoginFailures,
  getAuthConfig,
  isLoginLocked,
  issueAccessToken,
  registerLoginFailure,
  revokeUserTokens,
} from '../security/auth.js'
import { getTrustedClientIp, logSecurityEvent } from '../security/logging.js'
import { ValidationError, assertEmail, assertEnum, assertOptionalString, assertString, sendValidationError } from '../security/validation.js'
import { isSmtpConfigured, sendVerificationEmail, sendWelcomeEmail } from '../lib/mailer.js'
import { computeUserEntitlement, grantNewUserFreeTrial } from '../lib/entitlements.js'

const router = express.Router()

function getLoginKey(email, req) {
  return `${email}:${getTrustedClientIp(req)}`
}

// Register (website-only account creation; grants 14-day free trial automatically)
router.post('/register', async (req, res) => {
  try {
    if (String(req.headers['x-soundit-client'] || '').toLowerCase() === 'electron-desktop') {
      return res.status(403).json({
        error: 'New accounts can only be created on the Sound It DJ website (sounditdj.cloud/signup).',
        code: 'WEB_ONLY_REGISTRATION',
        signupUrl: 'https://sounditdj.cloud/signup',
      })
    }

    const email = assertEmail(req.body.email)
    const password = assertString(req.body.password, 'password', { min: 8, max: 128 })
    const name = assertOptionalString(req.body.name, 'name', { min: 1, max: 80 })

    const db = req.app.locals.db

    // Enforce admin platform setting for open registration
    try {
      const sysRow = await db.prepare('SELECT settings FROM admin_system_settings LIMIT 1').get()
      if (sysRow?.settings) {
        const sys = JSON.parse(sysRow.settings)
        if (sys?.platform?.registrationsOpen === false) {
          return res.status(403).json({ error: 'New user registrations are currently closed' })
        }
      }
    } catch {
      // non-fatal if table not present
    }

    const existingUser = await db.prepare('SELECT id FROM users WHERE email = ?').get(email)
    if (existingUser) {
      return res.status(409).json({ error: 'User already exists' })
    }

    const hashedPassword = await bcrypt.hash(password, 12)
    const userId = uuidv4()
    const verificationToken = crypto.randomBytes(32).toString('hex')
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
    const smtpActive = isSmtpConfigured()

    await db
      .prepare(
        `INSERT INTO users (id, email, password, name, email_verified, verification_token, verification_expires_at)
         VALUES (?, ?, ?, ?, 0, ?, ?)`
      )
      .run(userId, email, hashedPassword, name, verificationToken, expiresAt)

    await grantNewUserFreeTrial(db, userId)
    const entitlement = await computeUserEntitlement(db, userId)

    let mailResult = { sent: false }
    if (smtpActive) {
      try {
        mailResult = await sendVerificationEmail({ to: email, name, token: verificationToken })
      } catch (mailErr) {
        console.error('Verification email delivery failed:', mailErr?.message || mailErr)
      }
    }

    if (smtpActive) {
      return res.status(201).json({
        requiresVerification: true,
        verificationEmailSent: Boolean(mailResult.sent),
        message: mailResult.sent
          ? 'Account created! Please check your email and click the confirmation link before signing in.'
          : 'Account created, but confirmation email delivery failed. Try resending the confirmation email.',
        user: {
          id: userId,
          email,
          name,
          accountStatus: 'active',
          isVerified: false,
          entitlement,
        },
      })
    }

    // Fallback only when SMTP credentials have not been configured in environment yet
    await db.prepare('UPDATE users SET email_verified = 1, is_verified = 1 WHERE id = ?').run(userId)
    const token = issueAccessToken({ id: userId }, 'user')

    res.status(201).json({
      token,
      verificationEmailSent: false,
      entitlement,
      user: {
        id: userId,
        email,
        name,
        accountStatus: 'active',
        isVerified: true,
        entitlement,
      },
    })
  } catch (error) {
    if (error instanceof ValidationError) {
      return sendValidationError(res, error)
    }

    console.error('Register error:', error)
    res.status(500).json({ error: 'Failed to register' })
  }
})

// Login
router.post('/login', async (req, res) => {
  try {
    const email = assertEmail(req.body.email)
    const password = assertString(req.body.password, 'password', { min: 8, max: 128 })
    const loginKey = getLoginKey(email, req)

    const lockState = isLoginLocked(loginKey)
    if (lockState.locked) {
      const retryAfterSeconds = Math.ceil(lockState.retryAfterMs / 1000)
      res.setHeader('Retry-After', retryAfterSeconds)
      return res.status(423).json({
        error: 'Account temporarily locked due to repeated failed logins',
        retryAfterSeconds,
      })
    }

    const db = req.app.locals.db
    const user = await db.prepare('SELECT * FROM users WHERE email = ?').get(email)

    if (!user) {
      const state = registerLoginFailure(loginKey)
      logSecurityEvent(
        'auth_failed_login',
        {
          email,
          reason: 'user_not_found',
          attemptCount: state.count,
          locked: Boolean(state.lockedUntil),
        },
        req
      )
      return res.status(401).json({ error: 'Invalid credentials' })
    }

    if (user.account_status === 'suspended') {
      logSecurityEvent(
        'auth_failed_login',
        {
          email,
          userId: user.id,
          reason: 'user_suspended',
        },
        req
      )
      return res.status(403).json({ error: 'Account suspended. Contact support.' })
    }

    const isValid = await bcrypt.compare(password, user.password)
    if (!isValid) {
      const state = registerLoginFailure(loginKey)
      logSecurityEvent(
        'auth_failed_login',
        {
          email,
          userId: user.id,
          reason: 'invalid_password',
          attemptCount: state.count,
          locked: Boolean(state.lockedUntil),
        },
        req
      )

      if (state.lockedUntil) {
        const retryAfterSeconds = Math.ceil((state.lockedUntil - Date.now()) / 1000)
        res.setHeader('Retry-After', retryAfterSeconds)
        return res.status(423).json({
          error: 'Account temporarily locked due to repeated failed logins',
          retryAfterSeconds,
        })
      }

      return res.status(401).json({ error: 'Invalid credentials' })
    }

    clearLoginFailures(loginKey)

    if (isSmtpConfigured() && Number(user.email_verified) === 0) {
      return res.status(403).json({
        error: 'Please confirm your email address before signing in. Check your inbox for your confirmation link.',
        requiresVerification: true,
        email: user.email,
      })
    }

    const token = issueAccessToken({ id: user.id }, 'user')
    const loginIp = getTrustedClientIp(req)

    await db
      .prepare(
        `UPDATE users
         SET last_login_at = CURRENT_TIMESTAMP,
             last_login_ip = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`
      )
      .run(loginIp, user.id)

    logSecurityEvent('auth_login_success', { email, userId: user.id }, req)
    const entitlement = await computeUserEntitlement(db, user.id)

    res.json({
      token,
      entitlement,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        djName: user.dj_name,
        bio: user.bio,
        accountStatus: user.account_status || 'active',
        isVerified: Boolean(user.is_verified),
        subscriptionTier: entitlement.tier,
        entitlement,
      },
    })
  } catch (error) {
    if (error instanceof ValidationError) {
      return sendValidationError(res, error)
    }

    console.error('Login error:', error)
    res.status(500).json({ error: 'Failed to login' })
  }
})

router.get('/me', authenticateToken, async (req, res) => {
  try {
    const db = req.app.locals.db

    const user = await db
      .prepare(
        `SELECT id, email, name, dj_name, bio, profile_photo, account_status, is_verified, country, last_login_at
         FROM users
         WHERE id = ?`
      )
      .get(req.user.id)

    if (!user) {
      return res.status(404).json({ error: 'User not found' })
    }

    const entitlement = await computeUserEntitlement(db, req.user.id)
    res.json({
      user: {
        ...user,
        subscriptionTier: entitlement.tier,
        entitlement,
      },
      entitlement,
    })
  } catch (error) {
    console.error('Get user error:', error)
    res.status(500).json({ error: 'Failed to get user profile' })
  }
})

router.get('/config', (req, res) => {
  res.json({
    auth: getAuthConfig(),
  })
})

router.get('/verify-email', async (req, res) => {
  try {
    const token = String(req.query.token || '').trim()
    if (!token) {
      return res.status(400).json({ error: 'Verification token is required' })
    }

    const db = req.app.locals.db
    const user = await db
      .prepare('SELECT id, email, name, email_verified, welcome_email_sent, verification_expires_at FROM users WHERE verification_token = ?')
      .get(token)

    if (!user) {
      return res.status(404).json({ error: 'Verification link is invalid or has already been used.' })
    }

    if (user.verification_expires_at && new Date(user.verification_expires_at).getTime() < Date.now()) {
      return res.status(410).json({ error: 'Verification link has expired. Request a new confirmation email below.' })
    }

    await db
      .prepare(
        `UPDATE users
         SET email_verified = 1,
             is_verified = 1,
             verified_at = CURRENT_TIMESTAMP,
             verification_token = NULL,
             verification_expires_at = NULL,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`
      )
      .run(user.id)

    let welcomeEmailSent = Boolean(user.welcome_email_sent)
    if (!welcomeEmailSent && isSmtpConfigured()) {
      try {
        const resMail = await sendWelcomeEmail({ to: user.email, name: user.name })
        if (resMail.sent) {
          welcomeEmailSent = true
          await db.prepare('UPDATE users SET welcome_email_sent = 1 WHERE id = ?').run(user.id)
        }
      } catch (mailErr) {
        console.error('Welcome email failed:', mailErr?.message || mailErr)
      }
    }

    res.json({
      success: true,
      email: user.email,
      welcomeEmailSent,
      message: welcomeEmailSent
        ? 'Your email is confirmed and we just sent your welcome email!'
        : 'Your email has been confirmed! You can now sign in.',
    })
  } catch (error) {
    console.error('Verify email error:', error)
    res.status(500).json({ error: 'Failed to verify email' })
  }
})

router.post('/resend-verification', async (req, res) => {
  try {
    const email = assertEmail(req.body.email)
    const db = req.app.locals.db
    const user = await db
      .prepare('SELECT id, email, name, email_verified FROM users WHERE email = ?')
      .get(email)

    if (!user || Number(user.email_verified) === 1) {
      return res.json({
        success: true,
        message: 'If this email has an unverified account, a confirmation link has been sent.',
      })
    }

    const verificationToken = crypto.randomBytes(32).toString('hex')
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()

    await db
      .prepare('UPDATE users SET verification_token = ?, verification_expires_at = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
      .run(verificationToken, expiresAt, user.id)

    if (isSmtpConfigured()) {
      await sendVerificationEmail({ to: user.email, name: user.name, token: verificationToken })
    }

    res.json({
      success: true,
      message: 'A new confirmation email has been sent. Please check your inbox.',
    })
  } catch (error) {
    if (error instanceof ValidationError) {
      return sendValidationError(res, error)
    }
    console.error('Resend verification error:', error)
    res.status(500).json({ error: 'Failed to send confirmation email' })
  }
})

// Logout invalidates the current access token window for this user
router.post('/logout', authenticateToken, (req, res) => {
  revokeUserTokens(req.user.id)
  logSecurityEvent('auth_logout', { userId: req.user.id }, req)
  res.json({ message: 'Logged out successfully' })
})

// Website-only: mint a short-lived, single-use desktop callback handoff code (never puts JWT in URL)
router.post('/desktop-code', authenticateToken, async (req, res) => {
  try {
    if (String(req.headers['x-soundit-client'] || '').toLowerCase() === 'electron-desktop') {
      return res.status(403).json({
        error: 'Desktop handoff codes can only be issued from the Sound It DJ website.',
        code: 'WEB_ONLY_HANDOFF',
      })
    }

    const purpose = req.body?.purpose
      ? assertEnum(req.body.purpose, 'purpose', ['login', 'billing'])
      : 'login'

    const db = req.app.locals.db
    await db
      .prepare("DELETE FROM desktop_handoff_codes WHERE expires_at < CURRENT_TIMESTAMP OR used_at IS NOT NULL")
      .run()
      .catch(() => {})

    const rawCode = crypto.randomBytes(32).toString('hex')
    const codeHash = crypto.createHash('sha256').update(rawCode).digest('hex')
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString()

    await db
      .prepare('INSERT INTO desktop_handoff_codes (code_hash, user_id, purpose, expires_at) VALUES (?, ?, ?, ?)')
      .run(codeHash, req.user.id, purpose, expiresAt)

    logSecurityEvent('auth_desktop_code_issued', { userId: req.user.id, purpose }, req)
    res.json({
      code: rawCode,
      purpose,
      expiresAt,
      expiresInSeconds: 300,
      callbackUrl: `sounditdj://callback?type=${encodeURIComponent(purpose)}&code=${encodeURIComponent(rawCode)}`,
    })
  } catch (error) {
    if (error instanceof ValidationError) {
      return sendValidationError(res, error)
    }
    console.error('Desktop code error:', error)
    res.status(500).json({ error: 'Failed to issue desktop handoff code' })
  }
})

// Desktop app: exchange a one-time handoff code for a real JWT + fresh server-verified entitlement
router.post('/desktop-exchange', async (req, res) => {
  try {
    const rawCode = assertString(req.body?.code, 'code', { min: 32, max: 128 }).trim()
    if (!/^[a-f0-9]+$/i.test(rawCode)) {
      return res.status(400).json({ error: 'Invalid desktop handoff code format' })
    }

    const db = req.app.locals.db
    const codeHash = crypto.createHash('sha256').update(rawCode.toLowerCase()).digest('hex')
    const row = await db
      .prepare('SELECT code_hash, user_id, purpose, expires_at, used_at FROM desktop_handoff_codes WHERE code_hash = ?')
      .get(codeHash)

    if (!row || row.used_at) {
      return res.status(401).json({ error: 'This desktop handoff code has expired or was already used.' })
    }
    if (new Date(row.expires_at).getTime() <= Date.now()) {
      return res.status(401).json({ error: 'This desktop handoff code has expired.' })
    }

    const updateRes = await db
      .prepare('UPDATE desktop_handoff_codes SET used_at = CURRENT_TIMESTAMP WHERE code_hash = ? AND used_at IS NULL')
      .run(codeHash)
    if (!updateRes || Number(updateRes.changes || 0) !== 1) {
      return res.status(401).json({ error: 'This desktop handoff code was already redeemed.' })
    }

    const user = await db
      .prepare('SELECT id, email, name, dj_name, bio, account_status, email_verified, is_verified FROM users WHERE id = ?')
      .get(row.user_id)

    if (!user || user.account_status === 'suspended') {
      return res.status(403).json({ error: 'Account is suspended or unavailable' })
    }

    const entitlement = await computeUserEntitlement(db, user.id)
    const token = issueAccessToken({ id: user.id }, 'user')

    logSecurityEvent('auth_desktop_code_exchanged', { userId: user.id, purpose: row.purpose }, req)
    res.json({
      token,
      purpose: row.purpose || 'login',
      entitlement,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        djName: user.dj_name || '',
        bio: user.bio || '',
        accountStatus: user.account_status || 'active',
        isVerified: Boolean(user.email_verified ?? user.is_verified),
        entitlement,
      },
    })
  } catch (error) {
    if (error instanceof ValidationError) {
      return sendValidationError(res, error)
    }
    console.error('Desktop exchange error:', error)
    res.status(500).json({ error: 'Failed to exchange desktop callback code' })
  }
})

export default router
