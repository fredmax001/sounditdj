import crypto from 'crypto'
import express from 'express'
import { authenticateToken } from '../security/auth.js'
import { logSecurityEvent } from '../security/logging.js'
import { ValidationError, assertEnum, assertString, sendValidationError } from '../security/validation.js'
import {
  MONTHLY_PRICE_CENTS,
  OFFICIAL_PRICING,
  YEARLY_PRICE_CENTS,
  activateVerifiedPaidSubscription,
  computeUserEntitlement,
} from '../lib/entitlements.js'

const router = express.Router()

const PUBLIC_PAYPAL_HOSTED_BUTTON_ID = process.env.PAYPAL_HOSTED_BUTTON_ID || 'J5FQG7GQNMSE4'
const PUBLIC_PAYPAL_CLIENT_ID =
  process.env.PAYPAL_HOSTED_CLIENT_ID ||
  'BAAcnyRA_W6QbU5CpvPrLlq5lRw-vUb8xueGzcd7l_bbbdQITI3qzMBRpwg3WqcPym7x8xGYdcTdo0qdCw'

function getPayPalApiBase() {
  const mode = String(process.env.PAYPAL_MODE || 'live').toLowerCase()
  return mode === 'sandbox' ? 'https://api-m.sandbox.paypal.com' : 'https://api-m.paypal.com'
}

async function fetchPayPalAccessToken() {
  const clientId = process.env.PAYPAL_CLIENT_ID
  const clientSecret = process.env.PAYPAL_CLIENT_SECRET
  if (!clientId || !clientSecret) {
    const err = new Error('PayPal server verification credentials (PAYPAL_CLIENT_ID / PAYPAL_CLIENT_SECRET) are not configured on the server')
    err.statusCode = 503
    throw err
  }
  const auth = Buffer.from(`${clientId}:${clientSecret}`).toString('base64')
  const res = await fetch(`${getPayPalApiBase()}/v1/oauth2/token`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${auth}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok || !data.access_token) {
    const err = new Error(data.error_description || 'Failed to authenticate with PayPal API')
    err.statusCode = 502
    throw err
  }
  return data.access_token
}

function rejectDesktopCheckout(req, res) {
  const client = String(req.headers['x-soundit-client'] || '').toLowerCase()
  if (client === 'electron-desktop') {
    logSecurityEvent('billing_desktop_checkout_blocked', { userId: req.user?.id }, req)
    res.status(403).json({
      error: 'Subscriptions and billing checkout are only permitted on the official website (sounditdj.cloud).',
      code: 'WEB_ONLY_BILLING',
      pricingUrl: 'https://sounditdj.cloud/pricing',
    })
    return true
  }
  return false
}

// Public: return official pricing & PayPal web hosted-button config (no secrets)
router.get('/plans', async (req, res) => {
  try {
    const db = req.app.locals.db
    const rows = await db
      .prepare("SELECT id, code, name, price_cents, currency, billing_interval, storage_quota_mb, features_json FROM subscription_plans WHERE is_active = 1 AND code != 'pro_lifetime' ORDER BY price_cents ASC")
      .all()

    res.json({
      checkoutAllowedOnWebOnly: true,
      trialDays: OFFICIAL_PRICING.trialDays,
      pricing: OFFICIAL_PRICING,
      paypal: {
        clientId: PUBLIC_PAYPAL_CLIENT_ID,
        hostedButtonId: PUBLIC_PAYPAL_HOSTED_BUTTON_ID,
        currency: 'USD',
      },
      plans: rows.map((p) => ({
        ...p,
        features: p.features_json ? JSON.parse(p.features_json) : [],
      })),
    })
  } catch (err) {
    console.error('Billing plans error:', err)
    res.status(500).json({ error: 'Failed to load subscription plans' })
  }
})

// Authenticated: return authoritative server subscription/trial entitlement + transaction history
router.get('/status', authenticateToken, async (req, res) => {
  try {
    const db = req.app.locals.db
    const entitlement = await computeUserEntitlement(db, req.user.id)
    const transactions = await db
      .prepare(
        `SELECT id, amount_cents, currency, tx_type, status, reference, provider, external_tx_id, notes, created_at
         FROM billing_transactions
         WHERE user_id = ?
         ORDER BY created_at DESC
         LIMIT 25`
      )
      .all(req.user.id)

    res.json({
      entitlement,
      transactions,
      checkoutAllowedOnWebOnly: true,
      pricingUrl: 'https://sounditdj.cloud/pricing',
    })
  } catch (err) {
    console.error('Billing status error:', err)
    res.status(500).json({ error: 'Failed to load billing status' })
  }
})

// Website-only: verify a real PayPal order/transaction server-side with PayPal Orders API v2
router.post('/paypal/verify-order', authenticateToken, async (req, res) => {
  if (rejectDesktopCheckout(req, res)) return
  try {
    const orderId = assertString(req.body.orderId, 'orderId', { min: 6, max: 64 })
    if (!/^[A-Za-z0-9-]+$/.test(orderId)) {
      return res.status(400).json({ error: 'Invalid PayPal order ID format' })
    }
    const requestedPlan = req.body.planCode
      ? assertEnum(req.body.planCode, 'planCode', ['pro_monthly', 'pro_yearly'])
      : 'pro_monthly'

    const db = req.app.locals.db
    const accessToken = await fetchPayPalAccessToken()
    const orderRes = await fetch(`${getPayPalApiBase()}/v2/checkout/orders/${encodeURIComponent(orderId)}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    })
    let order = await orderRes.json().catch(() => null)
    if (!orderRes.ok || !order) {
      return res.status(400).json({ error: 'Could not verify PayPal order with PayPal servers' })
    }

    // If customer approved order and capture wasn't finalized yet, capture server-side
    if (order.status === 'APPROVED') {
      const capRes = await fetch(`${getPayPalApiBase()}/v2/checkout/orders/${encodeURIComponent(orderId)}/capture`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
      })
      const captured = await capRes.json().catch(() => null)
      if (!capRes.ok || !captured) {
        return res.status(402).json({ error: 'PayPal order capture was not completed' })
      }
      order = captured
    }

    if (order.status !== 'COMPLETED') {
      return res.status(402).json({ error: `PayPal payment not completed (status: ${order.status || 'unknown'})` })
    }

    const unit = order.purchase_units?.[0]
    const capture = unit?.payments?.captures?.[0]
    if (capture && capture.status !== 'COMPLETED') {
      return res.status(402).json({ error: `PayPal capture status is ${capture.status}` })
    }

    const rawAmount = capture?.amount || unit?.amount
    const currency = String(rawAmount?.currency_code || '').toUpperCase()
    const amountCents = Math.round(Number(rawAmount?.value || 0) * 100)
    const minPriceCents = requestedPlan === 'pro_yearly' ? YEARLY_PRICE_CENTS : MONTHLY_PRICE_CENTS

    if (currency !== 'USD' || !Number.isFinite(amountCents) || amountCents < minPriceCents) {
      logSecurityEvent(
        'billing_paypal_amount_mismatch',
        { userId: req.user.id, orderId, currency, amountCents, expectedMin: minPriceCents },
        req
      )
      return res.status(400).json({
        error: `Verified PayPal payment (${currency} ${(amountCents / 100).toFixed(2)}) does not satisfy plan price.`,
      })
    }

    const externalTxId = capture?.id || order.id
    const resolvedPlan = amountCents >= YEARLY_PRICE_CENTS ? 'pro_yearly' : requestedPlan
    const activation = await activateVerifiedPaidSubscription(db, {
      userId: req.user.id,
      planCode: resolvedPlan,
      externalTxId,
      amountCents,
      currency,
      provider: 'paypal',
      notes: `PayPal verified order ${order.id}`,
    })

    logSecurityEvent('billing_paypal_verified', { userId: req.user.id, orderId: order.id, externalTxId, amountCents, resolvedPlan }, req)
    res.json({
      success: true,
      alreadyProcessed: activation.alreadyProcessed,
      entitlement: activation.entitlement,
    })
  } catch (err) {
    if (err instanceof ValidationError) return sendValidationError(res, err)
    console.error('PayPal verify order error:', err)
    res.status(err.statusCode || 500).json({ error: err.message || 'Payment verification failed' })
  }
})

// PayPal Server Webhook with official PayPal cryptographic signature verification + replay protection
router.post('/paypal/webhook', async (req, res) => {
  try {
    const webhookId = process.env.PAYPAL_WEBHOOK_ID
    const txId = req.headers['paypal-transmission-id']
    const txTime = req.headers['paypal-transmission-time']
    const certUrl = req.headers['paypal-cert-url']
    const authAlgo = req.headers['paypal-auth-algo']
    const txSig = req.headers['paypal-transmission-sig']

    if (!webhookId || !txId || !txTime || !certUrl || !authAlgo || !txSig) {
      logSecurityEvent('billing_webhook_missing_signature', { hasWebhookId: Boolean(webhookId) }, req)
      return res.status(401).json({ error: 'Missing PayPal webhook verification headers' })
    }

    const accessToken = await fetchPayPalAccessToken()
    const verifyRes = await fetch(`${getPayPalApiBase()}/v1/notifications/verify-webhook-signature`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        auth_algo: authAlgo,
        cert_url: certUrl,
        transmission_id: txId,
        transmission_sig: txSig,
        transmission_time: txTime,
        webhook_id: webhookId,
        webhook_event: req.body,
      }),
    })
    const verifyJson = await verifyRes.json().catch(() => ({}))
    if (!verifyRes.ok || verifyJson.verification_status !== 'SUCCESS') {
      logSecurityEvent('billing_webhook_invalid_signature', { verificationStatus: verifyJson?.verification_status }, req)
      return res.status(401).json({ error: 'Invalid PayPal webhook signature' })
    }

    const event = req.body || {}
    const eventId = String(event.id || '')
    const eventType = String(event.event_type || '')
    if (!eventId) {
      return res.status(400).json({ error: 'Missing webhook event id' })
    }

    const db = req.app.locals.db
    const alreadySeen = await db.prepare('SELECT event_id FROM payment_webhook_events WHERE event_id = ?').get(eventId)
    if (alreadySeen) {
      return res.json({ received: true, deduplicated: true })
    }

    const payloadHash = crypto.createHash('sha256').update(JSON.stringify(event)).digest('hex')
    await db
      .prepare('INSERT INTO payment_webhook_events (event_id, event_type, payload_hash) VALUES (?, ?, ?)')
      .run(eventId, eventType, payloadHash)

    const resource = event.resource || {}
    const customUserId = resource.custom_id || resource.purchase_units?.[0]?.custom_id || null

    if ((eventType === 'PAYMENT.CAPTURE.COMPLETED' || eventType === 'CHECKOUT.ORDER.COMPLETED') && customUserId) {
      const amtObj = resource.amount || resource.purchase_units?.[0]?.amount
      const currency = String(amtObj?.currency_code || 'USD').toUpperCase()
      const amountCents = Math.round(Number(amtObj?.value || 0) * 100)
      if (currency === 'USD' && amountCents >= MONTHLY_PRICE_CENTS) {
        const planCode = amountCents >= YEARLY_PRICE_CENTS ? 'pro_yearly' : 'pro_monthly'
        await activateVerifiedPaidSubscription(db, {
          userId: customUserId,
          planCode,
          externalTxId: resource.id || eventId,
          amountCents,
          currency,
          provider: 'paypal-webhook',
          notes: `PayPal webhook ${eventType}`,
        })
      }
    } else if (
      eventType === 'PAYMENT.CAPTURE.REFUNDED' ||
      eventType === 'PAYMENT.SALE.REVERSED' ||
      eventType === 'BILLING.SUBSCRIPTION.CANCELLED' ||
      eventType === 'BILLING.SUBSCRIPTION.EXPIRED'
    ) {
      const revTxId = resource.id || null
      let targetUserId = customUserId
      if (!targetUserId && revTxId) {
        const txRow = await db.prepare('SELECT user_id FROM billing_transactions WHERE external_tx_id = ?').get(String(revTxId))
        targetUserId = txRow?.user_id || null
      }
      if (targetUserId) {
        await db
          .prepare("UPDATE user_subscriptions SET status = 'cancelled', cancelled_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE user_id = ? AND status = 'active'")
          .run(targetUserId)
        await db
          .prepare("UPDATE users SET subscription_tier = 'free', updated_at = CURRENT_TIMESTAMP WHERE id = ?")
          .run(targetUserId)
      }
    }

    res.json({ received: true })
  } catch (err) {
    console.error('PayPal webhook error:', err)
    res.status(err.statusCode || 500).json({ error: 'Webhook processing failed' })
  }
})

export default router
