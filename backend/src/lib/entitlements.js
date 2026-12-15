import { v4 as uuidv4 } from 'uuid'

export const TRIAL_DAYS = 14
export const MONTHLY_PRICE_CENTS = 790   // $7.90 / month
export const YEARLY_PRICE_CENTS = 7900   // 10 months = $79.00 / year (2 months free)

export const OFFICIAL_PRICING = Object.freeze({
  currency: 'USD',
  trialDays: TRIAL_DAYS,
  monthly: {
    code: 'pro_monthly',
    name: 'Pro DJ Monthly',
    priceCents: MONTHLY_PRICE_CENTS,
    displayPrice: '$7.90',
    interval: 'month',
  },
  yearly: {
    code: 'pro_yearly',
    name: 'Pro DJ Yearly',
    priceCents: YEARLY_PRICE_CENTS,
    displayPrice: '$79.00',
    interval: 'year',
    monthsMultiplier: 10,
  },
})

function parseDateMs(raw) {
  if (!raw) return null
  const ms = new Date(raw).getTime()
  return Number.isFinite(ms) ? ms : null
}

/**
 * Grant a brand-new website user their 14-day free trial (strictly once per account).
 */
export async function grantNewUserFreeTrial(db, userId) {
  if (!db || !userId) return null
  const user = await db
    .prepare('SELECT id, trial_started_at, trial_ends_at FROM users WHERE id = ?')
    .get(userId)
  if (!user) return null
  if (user.trial_started_at) {
    return { granted: false, reason: 'trial_already_used', trialEndsAt: user.trial_ends_at }
  }

  const now = new Date()
  const trialEndsAt = new Date(now.getTime() + TRIAL_DAYS * 86400000).toISOString()
  const startedAt = now.toISOString()

  let plan = await db.prepare('SELECT id FROM subscription_plans WHERE code = ?').get('pro_monthly')
  if (!plan) {
    plan = await db.prepare('SELECT id FROM subscription_plans ORDER BY price_cents DESC LIMIT 1').get()
  }

  await db.exec('BEGIN')
  try {
    await db
      .prepare(
        `UPDATE users
         SET trial_started_at = ?,
             trial_ends_at = ?,
             subscription_tier = 'trial',
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`
      )
      .run(startedAt, trialEndsAt, userId)

    if (plan?.id) {
      await db
        .prepare(
          `INSERT INTO user_subscriptions (id, user_id, plan_id, status, billing_cycle, started_at, expires_at, notes)
           VALUES (?, ?, ?, 'trial', 'trial', ?, ?, 'New user 14-day free trial')`
        )
        .run(uuidv4(), userId, plan.id, startedAt, trialEndsAt)
    }
    await db.exec('COMMIT')
  } catch (err) {
    await db.exec('ROLLBACK').catch(() => {})
    throw err
  }

  return { granted: true, trialStartedAt: startedAt, trialEndsAt }
}

/**
 * Compute authoritative server-side subscription / trial entitlement for a user.
 */
export async function computeUserEntitlement(db, userId) {
  if (!db || !userId) {
    return {
      allowed: false,
      status: 'unauthenticated',
      tier: 'free',
      planCode: 'free',
      billingCycle: null,
      isTrial: false,
      trialStartedAt: null,
      trialEndsAt: null,
      trialDaysRemaining: 0,
      expiresAt: null,
      canUseExport: false,
      canUseConvert: false,
      canUseTools: false,
      reason: 'Sign in on sounditdj.cloud to activate your account.',
    }
  }

  const user = await db
    .prepare('SELECT id, account_status, subscription_tier, trial_started_at, trial_ends_at FROM users WHERE id = ?')
    .get(userId)

  if (!user || user.account_status === 'suspended') {
    return {
      allowed: false,
      status: user?.account_status === 'suspended' ? 'suspended' : 'unauthenticated',
      tier: 'free',
      planCode: 'free',
      billingCycle: null,
      isTrial: false,
      trialStartedAt: null,
      trialEndsAt: null,
      trialDaysRemaining: 0,
      expiresAt: null,
      canUseExport: false,
      canUseConvert: false,
      canUseTools: false,
      reason: 'Active subscription required.',
    }
  }

  const subs = await db
    .prepare(
      `SELECT us.*, sp.code AS plan_code, sp.name AS plan_name, sp.price_cents, sp.billing_interval
       FROM user_subscriptions us
       LEFT JOIN subscription_plans sp ON sp.id = us.plan_id
       WHERE us.user_id = ?
       ORDER BY us.started_at DESC, us.updated_at DESC
       LIMIT 20`
    )
    .all(userId)

  const nowMs = Date.now()

  // 1. Check active paid subscription first
  const activePaid = subs.find((s) => {
    if (s.status !== 'active') return false
    const expMs = parseDateMs(s.expires_at)
    return expMs === null || expMs > nowMs
  })

  if (activePaid) {
    const isLifetime = Boolean(
      activePaid.billing_cycle === 'lifetime' ||
      activePaid.billing_interval === 'lifetime' ||
      activePaid.plan_code === 'pro_lifetime' ||
      user.subscription_tier === 'pro_lifetime' ||
      !activePaid.expires_at
    )
    return {
      allowed: true,
      status: 'active',
      tier: isLifetime ? 'pro_lifetime' : (activePaid.plan_code || user.subscription_tier || 'pro_monthly'),
      planCode: isLifetime ? 'pro_lifetime' : (activePaid.plan_code || 'pro_monthly'),
      planName: isLifetime ? 'Pro DJ Lifetime' : (activePaid.plan_name || 'Pro DJ'),
      billingCycle: isLifetime ? 'lifetime' : (activePaid.billing_cycle || activePaid.billing_interval || 'month'),
      isLifetime,
      isTrial: false,
      trialStartedAt: user.trial_started_at || null,
      trialEndsAt: user.trial_ends_at || null,
      trialDaysRemaining: 0,
      expiresAt: isLifetime ? null : (activePaid.expires_at || null),
      canUseExport: true,
      canUseConvert: true,
      canUseTools: true,
      reason: null,
    }
  }

  // 2. Check active 14-day free trial
  const activeTrialSub = subs.find((s) => {
    if (s.status !== 'trial') return false
    const expMs = parseDateMs(s.expires_at)
    return expMs !== null && expMs > nowMs
  })
  const userTrialEndMs = parseDateMs(user.trial_ends_at)
  const effectiveTrialEndMs = activeTrialSub
    ? parseDateMs(activeTrialSub.expires_at)
    : userTrialEndMs

  if (effectiveTrialEndMs !== null && effectiveTrialEndMs > nowMs) {
    const daysLeft = Math.max(1, Math.ceil((effectiveTrialEndMs - nowMs) / 86400000))
    return {
      allowed: true,
      status: 'trial',
      tier: 'trial',
      planCode: 'trial',
      planName: '14-Day Free Trial',
      billingCycle: 'trial',
      isTrial: true,
      trialStartedAt: user.trial_started_at || activeTrialSub?.started_at || null,
      trialEndsAt: new Date(effectiveTrialEndMs).toISOString(),
      trialDaysRemaining: daysLeft,
      expiresAt: new Date(effectiveTrialEndMs).toISOString(),
      canUseExport: true,
      canUseConvert: true,
      canUseTools: true,
      reason: null,
    }
  }

  const hasExpiredTrial = Boolean(user.trial_started_at || subs.some((s) => s.status === 'trial'))
  return {
    allowed: false,
    status: hasExpiredTrial ? 'expired' : 'free',
    tier: 'free',
    planCode: 'free',
    planName: 'Free Listener',
    billingCycle: null,
    isTrial: false,
    trialStartedAt: user.trial_started_at || null,
    trialEndsAt: user.trial_ends_at || null,
    trialDaysRemaining: 0,
    expiresAt: null,
    canUseExport: false,
    canUseConvert: false,
    canUseTools: false,
    reason: hasExpiredTrial
      ? 'Your 14-day free trial has ended. Subscribe on sounditdj.cloud to continue exporting, converting, and using Tools.'
      : 'Subscribe on sounditdj.cloud ($7.90/month or $79.00/year) to unlock Export, Audio Converter, and Tools.',
  }
}

/**
 * Express middleware enforcing active paid subscription or valid 14-day trial.
 */
export async function requireActiveSubscription(req, res, next) {
  try {
    const db = req.app?.locals?.db
    const userId = req.user?.id
    const entitlement = await computeUserEntitlement(db, userId)
    if (!entitlement.allowed) {
      return res.status(402).json({
        error: entitlement.reason || 'Active Sound It DJ subscription required.',
        code: 'SUBSCRIPTION_REQUIRED',
        pricingUrl: 'https://sounditdj.cloud/pricing',
        entitlement,
      })
    }
    req.entitlement = entitlement
    return next()
  } catch (err) {
    console.error('Subscription check error:', err)
    return res.status(500).json({ error: 'Unable to verify subscription status' })
  }
}

/**
 * Atomically activate a verified PayPal subscription with strict idempotency / replay prevention.
 */
export async function activateVerifiedPaidSubscription(
  db,
  { userId, planCode, externalTxId, amountCents, currency = 'USD', provider = 'paypal', notes = '' }
) {
  if (!db || !userId || !externalTxId) {
    throw new Error('Missing userId or externalTxId for subscription activation')
  }
  const cleanCurrency = String(currency || '').toUpperCase()
  if (cleanCurrency !== 'USD') {
    throw new Error(`Unsupported payment currency: ${cleanCurrency}`)
  }

  const expectedCode = amountCents >= YEARLY_PRICE_CENTS || planCode === 'pro_yearly'
    ? 'pro_yearly'
    : 'pro_monthly'
  const minExpectedCents = expectedCode === 'pro_yearly' ? YEARLY_PRICE_CENTS : MONTHLY_PRICE_CENTS
  if (Number(amountCents) < minExpectedCents) {
    throw new Error(`Payment amount (${amountCents} cents) is below plan price (${minExpectedCents} cents)`)
  }

  // Idempotency & double-claim protection
  const existingTx = await db
    .prepare('SELECT id, user_id, subscription_id, status FROM billing_transactions WHERE external_tx_id = ?')
    .get(String(externalTxId))

  if (existingTx) {
    if (String(existingTx.user_id) !== String(userId)) {
      const err = new Error('Transaction ID has already been claimed by another account')
      err.statusCode = 409
      throw err
    }
    const entitlement = await computeUserEntitlement(db, userId)
    return { alreadyProcessed: true, subscriptionId: existingTx.subscription_id, entitlement }
  }

  const plan = await db.prepare('SELECT * FROM subscription_plans WHERE code = ?').get(expectedCode)
  if (!plan) {
    throw new Error(`Subscription plan ${expectedCode} not found`)
  }

  const durationDays = expectedCode === 'pro_yearly' ? 365 : 30
  const expiresAt = new Date(Date.now() + durationDays * 86400000).toISOString()
  const subId = uuidv4()

  await db.exec('BEGIN')
  try {
    await db
      .prepare("UPDATE user_subscriptions SET status = 'expired', updated_at = CURRENT_TIMESTAMP WHERE user_id = ? AND status IN ('active', 'trial')")
      .run(userId)

    await db
      .prepare(
        `INSERT INTO user_subscriptions (id, user_id, plan_id, status, billing_cycle, expires_at, notes)
         VALUES (?, ?, ?, 'active', ?, ?, ?)`
      )
      .run(subId, userId, plan.id, plan.billing_interval, expiresAt, notes || `${provider} verified order ${externalTxId}`)

    await db
      .prepare('UPDATE users SET subscription_tier = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
      .run(expectedCode, userId)

    await db
      .prepare(
        `INSERT INTO billing_transactions (id, user_id, subscription_id, amount_cents, currency, tx_type, status, reference, provider, external_tx_id, notes)
         VALUES (?, ?, ?, ?, 'USD', 'charge', 'paid', ?, ?, ?, ?)`
      )
      .run(
        uuidv4(),
        userId,
        subId,
        Math.round(Number(amountCents)),
        `PP-${String(externalTxId).slice(0, 24)}`,
        provider,
        String(externalTxId),
        notes || `Verified ${expectedCode} payment`
      )

    await db.exec('COMMIT')
  } catch (err) {
    await db.exec('ROLLBACK').catch(() => {})
    throw err
  }

  const entitlement = await computeUserEntitlement(db, userId)
  return { alreadyProcessed: false, subscriptionId: subId, entitlement }
}

/**
 * Admin-only helper to assign a plan (monthly, yearly, or permanent lifetime) cleanly.
 */
export async function grantAdminSubscription(
  db,
  {
    userId,
    planCode = 'pro_lifetime',
    status = 'active',
    lifetime = false,
    amountCents = null,
    txType = 'adjustment',
    notes = '',
    adminId = null,
  }
) {
  const user = await db.prepare('SELECT id, email, subscription_tier FROM users WHERE id = ?').get(userId)
  if (!user) {
    const err = new Error('User not found')
    err.statusCode = 404
    throw err
  }

  let plan = await db.prepare('SELECT * FROM subscription_plans WHERE code = ?').get(planCode)
  if (!plan && (lifetime || planCode === 'pro_lifetime')) {
    // Fallback cleanly if an older test DB hasn't seeded pro_lifetime yet
    plan = await db.prepare('SELECT * FROM subscription_plans ORDER BY price_cents DESC LIMIT 1').get()
  }
  if (!plan) {
    const err = new Error('Subscription plan not found')
    err.statusCode = 404
    throw err
  }

  const isLifetimeGrant =
    status === 'active' &&
    (Boolean(lifetime) || planCode === 'pro_lifetime' || plan.code === 'pro_lifetime' || plan.billing_interval === 'lifetime')

  const subId = uuidv4()
  const billingCycle = isLifetimeGrant ? 'lifetime' : (status === 'trial' ? 'trial' : plan.billing_interval)
  const expiresAt = isLifetimeGrant
    ? null
    : status === 'active'
      ? new Date(Date.now() + (plan.billing_interval === 'year' ? 365 : 30) * 86400000).toISOString()
      : status === 'trial'
        ? new Date(Date.now() + TRIAL_DAYS * 86400000).toISOString()
        : null
  const tierValue = isLifetimeGrant
    ? 'pro_lifetime'
    : (status === 'active' || status === 'trial' ? plan.code : 'free')
  const recordedAmount = amountCents !== null ? Math.round(Number(amountCents)) : (isLifetimeGrant ? 0 : plan.price_cents)
  const finalNotes = notes || (isLifetimeGrant ? 'Admin granted permanent lifetime Pro subscription' : undefined)

  await db.exec('BEGIN')
  try {
    await db
      .prepare("UPDATE user_subscriptions SET status = 'expired', updated_at = CURRENT_TIMESTAMP WHERE user_id = ? AND status IN ('active', 'trial')")
      .run(userId)

    await db
      .prepare(
        `INSERT INTO user_subscriptions (id, user_id, plan_id, status, billing_cycle, expires_at, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(subId, userId, plan.id, status, billingCycle, expiresAt, finalNotes || null)

    await db
      .prepare('UPDATE users SET subscription_tier = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
      .run(tierValue, userId)

    if (recordedAmount > 0 || txType === 'refund' || isLifetimeGrant) {
      await db
        .prepare(
          `INSERT INTO billing_transactions (id, user_id, subscription_id, amount_cents, currency, tx_type, status, reference, recorded_by_admin_id, notes)
           VALUES (?, ?, ?, ?, 'USD', ?, 'paid', ?, ?, ?)`
        )
        .run(
          uuidv4(),
          userId,
          subId,
          Math.abs(recordedAmount),
          txType,
          `ADM-${subId.slice(0, 8).toUpperCase()}`,
          adminId,
          finalNotes || null
        )
    }

    await db.exec('COMMIT')
  } catch (err) {
    await db.exec('ROLLBACK').catch(() => {})
    throw err
  }

  const entitlement = await computeUserEntitlement(db, userId)
  return {
    subscriptionId: subId,
    user,
    planCode: isLifetimeGrant ? 'pro_lifetime' : plan.code,
    status,
    isLifetime: isLifetimeGrant,
    expiresAt,
    recordedAmount,
    entitlement,
  }
}
