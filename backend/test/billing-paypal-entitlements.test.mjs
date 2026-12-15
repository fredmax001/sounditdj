import assert from 'node:assert/strict'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import fs from 'fs-extra'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'sounditdj-billing-'))
const testDbPath = path.join(tmpRoot, 'billing-test.db')

process.env.NODE_ENV = 'test'
process.env.JWT_SECRET = 'sounditdj-billing-security-test-secret-key-2026'
process.env.SOUNDIT_NO_LISTEN = '1'
process.env.SOUNDIT_DB_PATH = testDbPath

const { default: app, bootstrapDatabase } = await import('../src/index.js')
const { issueAccessToken } = await import('../src/security/auth.js')
const {
  MONTHLY_PRICE_CENTS,
  YEARLY_PRICE_CENTS,
  TRIAL_DAYS,
  activateVerifiedPaidSubscription,
  computeUserEntitlement,
  grantAdminSubscription,
  grantNewUserFreeTrial,
} = await import('../src/lib/entitlements.js')

const db = await bootstrapDatabase()
const server = http.createServer(app)
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const { port } = server.address()
const baseUrl = `http://127.0.0.1:${port}`

async function request(urlPath, { method = 'GET', token = null, body = null, headers: extraHeaders = {} } = {}) {
  const headers = { ...extraHeaders }
  if (token) headers.Authorization = `Bearer ${token}`
  if (body) headers['Content-Type'] = 'application/json'
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  let json = null
  try {
    json = JSON.parse(text)
  } catch {
    json = null
  }
  return { status: res.status, headers: res.headers, text, json }
}

try {
  // 1. Verify official pricing constants & public /api/billing/plans contract
  assert.equal(MONTHLY_PRICE_CENTS, 790)
  assert.equal(YEARLY_PRICE_CENTS, 7900) // 10 months = yearly
  assert.equal(TRIAL_DAYS, 14)

  const plansRes = await request('/api/billing/plans')
  assert.equal(plansRes.status, 200)
  assert.equal(plansRes.json?.checkoutAllowedOnWebOnly, true)
  assert.equal(plansRes.json?.trialDays, 14)
  assert.equal(plansRes.json?.pricing?.monthly?.priceCents, 790)
  assert.equal(plansRes.json?.pricing?.yearly?.priceCents, 7900)
  assert.equal(plansRes.json?.paypal?.hostedButtonId, 'J5FQG7GQNMSE4')
  assert.ok(!(plansRes.json?.plans || []).some((p) => p.code === 'pro_lifetime'))

  // 2. Block desktop account creation
  const desktopReg = await request('/api/auth/register', {
    method: 'POST',
    headers: { 'x-soundit-client': 'electron-desktop' },
    body: {
      name: 'Desktop Attempt',
      email: 'desktop-blocked@sounditdj.cloud',
      password: 'Password123!',
    },
  })
  assert.equal(desktopReg.status, 403)
  assert.equal(desktopReg.json?.code, 'WEB_ONLY_REGISTRATION')

  // 3. Website registration succeeds & grants 14-day free trial automatically
  const webReg = await request('/api/auth/register', {
    method: 'POST',
    body: {
      name: 'Web DJ User',
      email: 'web-dj@sounditdj.cloud',
      password: 'Password123!',
    },
  })
  assert.equal(webReg.status, 201)
  const webUserId = webReg.json?.user?.id
  assert.ok(webUserId)

  const initialEnt = await computeUserEntitlement(db, webUserId)
  assert.equal(initialEnt.allowed, true)
  assert.equal(initialEnt.isTrial, true)
  assert.equal(initialEnt.status, 'trial')
  assert.ok(initialEnt.trialDaysRemaining >= 13 && initialEnt.trialDaysRemaining <= 14)

  // Ensure trial cannot be granted twice to the same user
  const secondTrialAttempt = await grantNewUserFreeTrial(db, webUserId)
  assert.equal(secondTrialAttempt?.granted, false)
  assert.equal(secondTrialAttempt?.reason, 'trial_already_used')

  const webToken = issueAccessToken({ id: webUserId, email: 'web-dj@sounditdj.cloud', name: 'Web DJ User', role: 'user' })

  // 4. Block desktop checkout attempts
  const desktopVerify = await request('/api/billing/paypal/verify-order', {
    method: 'POST',
    token: webToken,
    headers: { 'x-soundit-client': 'electron-desktop' },
    body: { orderId: 'ORDER1234567', planCode: 'pro_monthly' },
  })
  assert.equal(desktopVerify.status, 403)
  assert.equal(desktopVerify.json?.code, 'WEB_ONLY_BILLING')

  // 5. Webhook rejects unauthenticated requests without PayPal signature headers
  const forgedWebhook = await request('/api/billing/paypal/webhook', {
    method: 'POST',
    body: { id: 'EVT-FAKE', event_type: 'PAYMENT.CAPTURE.COMPLETED' },
  })
  assert.equal(forgedWebhook.status, 401)

  // 6. Expire user's trial -> verify all Export / Convert / Tools routes return 402
  const pastIso = new Date(Date.now() - 86400000).toISOString()
  await db.prepare('UPDATE users SET trial_ends_at = ? WHERE id = ?').run(pastIso, webUserId)
  await db.prepare('UPDATE user_subscriptions SET expires_at = ? WHERE user_id = ?').run(pastIso, webUserId)

  const expiredEnt = await computeUserEntitlement(db, webUserId)
  assert.equal(expiredEnt.allowed, false)
  assert.equal(expiredEnt.status, 'expired')

  const gatedRequests = [
    { path: '/api/export/playlist/m3u', method: 'POST', body: { tracks: [] } },
    { path: '/api/convert', method: 'POST', body: {} },
    { path: '/api/analyze', method: 'POST', body: {} },
    { path: '/api/visualize', method: 'POST', body: {} },
    { path: '/api/mixes', method: 'GET' },
    { path: '/api/duplicates/scan', method: 'POST', body: {} },
    { path: '/api/transfer/export/preview', method: 'POST', body: {} },
    { path: '/api/transfer/export', method: 'POST', body: {} },
    { path: '/api/transfer/convert', method: 'POST', body: {} },
  ]
  for (const g of gatedRequests) {
    const res = await request(g.path, { method: g.method, token: webToken, body: g.body })
    assert.equal(res.status, 402, `Expected 402 on gated route ${g.method} ${g.path}, got ${res.status}`)
    assert.equal(res.json?.code, 'SUBSCRIPTION_REQUIRED')
  }

  // 7. Reject underpayment & non-USD currency
  await assert.rejects(
    activateVerifiedPaidSubscription(db, {
      userId: webUserId,
      planCode: 'pro_monthly',
      externalTxId: 'TX-UNDERPAID',
      amountCents: 500,
      currency: 'USD',
    }),
    /below plan price/
  )
  await assert.rejects(
    activateVerifiedPaidSubscription(db, {
      userId: webUserId,
      planCode: 'pro_yearly',
      externalTxId: 'TX-UNDERPAID-YR',
      amountCents: 790,
      currency: 'USD',
    }),
    /below plan price/
  )
  await assert.rejects(
    activateVerifiedPaidSubscription(db, {
      userId: webUserId,
      planCode: 'pro_monthly',
      externalTxId: 'TX-EUR',
      amountCents: 790,
      currency: 'EUR',
    }),
    /Unsupported payment currency/
  )

  // 8. Verified monthly & yearly payments unlock entitlements and reject double-claim replay across users
  const monthlyAct = await activateVerifiedPaidSubscription(db, {
    userId: webUserId,
    planCode: 'pro_monthly',
    externalTxId: 'PAYPAL-TX-MONTHLY-001',
    amountCents: 790,
    currency: 'USD',
  })
  assert.equal(monthlyAct.alreadyProcessed, false)
  assert.equal(monthlyAct.entitlement.allowed, true)
  assert.equal(monthlyAct.entitlement.planCode, 'pro_monthly')

  // Replay by same user is idempotent
  const replaySameUser = await activateVerifiedPaidSubscription(db, {
    userId: webUserId,
    planCode: 'pro_monthly',
    externalTxId: 'PAYPAL-TX-MONTHLY-001',
    amountCents: 790,
    currency: 'USD',
  })
  assert.equal(replaySameUser.alreadyProcessed, true)

  // Replay by a different user is blocked (409)
  const attackerReg = await request('/api/auth/register', {
    method: 'POST',
    body: {
      name: 'Attacker',
      email: 'attacker@sounditdj.cloud',
      password: 'Password123!',
    },
  })
  assert.equal(attackerReg.status, 201)
  const otherUserId = attackerReg.json?.user?.id
  assert.ok(otherUserId)

  await assert.rejects(
    activateVerifiedPaidSubscription(db, {
      userId: otherUserId,
      planCode: 'pro_monthly',
      externalTxId: 'PAYPAL-TX-MONTHLY-001',
      amountCents: 790,
      currency: 'USD',
    }),
    (err) => err?.statusCode === 409 && /already been claimed/i.test(err.message)
  )

  // Yearly activation upgrades to pro_yearly cleanly & unlocks Export/Tools
  const yearlyAct = await activateVerifiedPaidSubscription(db, {
    userId: webUserId,
    planCode: 'pro_yearly',
    externalTxId: 'PAYPAL-TX-YEARLY-002',
    amountCents: 7900,
    currency: 'USD',
  })
  assert.equal(yearlyAct.entitlement.allowed, true)
  assert.equal(yearlyAct.entitlement.planCode, 'pro_yearly')

  // Gated routes now pass the subscription gate (returning domain response rather than 402)
  const unlockedRes = await request('/api/export/playlist/m3u', {
    method: 'POST',
    token: webToken,
    body: { tracks: [{ id: '1', title: 'Test', artist: 'DJ', filePath: '/tmp/test.mp3' }] },
  })
  assert.notEqual(unlockedRes.status, 402)
  const unlockedMixes = await request('/api/mixes', { token: webToken })
  assert.equal(unlockedMixes.status, 200)

  const statusRes = await request('/api/billing/status', { token: webToken })
  assert.equal(statusRes.status, 200)
  assert.equal(statusRes.json?.entitlement?.planCode, 'pro_yearly')
  assert.ok(statusRes.json?.transactions?.length >= 2)

  // Admin grant lifetime unlocks account permanently with expiresAt=null
  const otherToken = issueAccessToken({ id: otherUserId }, 'user')
  const lifetimeGranted = await grantAdminSubscription(db, {
    userId: otherUserId,
    planCode: 'pro_lifetime',
    status: 'active',
    lifetime: true,
    notes: 'Comp VIP grant',
    adminId: 'admin-1',
  })
  assert.equal(lifetimeGranted.isLifetime, true)
  assert.equal(lifetimeGranted.entitlement.allowed, true)
  assert.equal(lifetimeGranted.entitlement.isLifetime, true)
  assert.equal(lifetimeGranted.entitlement.planCode, 'pro_lifetime')
  assert.equal(lifetimeGranted.entitlement.billingCycle, 'lifetime')
  assert.equal(lifetimeGranted.entitlement.expiresAt, null)
  const ltMixes = await request('/api/mixes', { token: otherToken })
  assert.equal(ltMixes.status, 200)

  // 9. Web-to-desktop single-use handoff callback code flow (login & billing)
  const blockedMint = await request('/api/auth/desktop-code', {
    method: 'POST',
    token: webToken,
    headers: { 'x-soundit-client': 'electron-desktop' },
    body: { purpose: 'login' },
  })
  assert.equal(blockedMint.status, 403)

  const mintBilling = await request('/api/auth/desktop-code', {
    method: 'POST',
    token: webToken,
    body: { purpose: 'billing' },
  })
  assert.equal(mintBilling.status, 200)
  assert.ok(mintBilling.json?.code)
  assert.match(mintBilling.json?.callbackUrl || '', /^sounditdj:\/\/callback\?type=billing&code=/)

  const exchangeOk = await request('/api/auth/desktop-exchange', {
    method: 'POST',
    body: { code: mintBilling.json.code },
  })
  assert.equal(exchangeOk.status, 200)
  assert.ok(exchangeOk.json?.token)
  assert.equal(exchangeOk.json?.purpose, 'billing')
  assert.equal(exchangeOk.json?.entitlement?.planCode, 'pro_yearly')

  // Replay of single-use code must fail (401)
  const replayCode = await request('/api/auth/desktop-exchange', {
    method: 'POST',
    body: { code: mintBilling.json.code },
  })
  assert.equal(replayCode.status, 401)

  console.log('PayPal billing, 14-day trial, desktop callback handoff, and subscription gating checks passed')
} finally {
  server.closeAllConnections?.()
  server.close()
  await fs.remove(tmpRoot).catch(() => {})
}
process.exit(0)
