import { useEffect, useRef, useState } from 'react'
import { Check, CheckCircle2, Clock, ExternalLink, Lock, RefreshCw, ShieldCheck } from 'lucide-react'
import axios from '../config/axios.js'
import useAuthStore from '../store/authStore.js'
import DesktopHandoffCard, { mintDesktopCallback } from './DesktopHandoffCard.jsx'

const PAYPAL_HOSTED_BUTTON_ID = 'J5FQG7GQNMSE4'
const PAYPAL_SDK_URL =
  'https://www.paypal.com/sdk/js?client-id=BAAcnyRA_W6QbU5CpvPrLlq5lRw-vUb8xueGzcd7l_bbbdQITI3qzMBRpwg3WqcPym7x8xGYdcTdo0qdCw&components=hosted-buttons&disable-funding=venmo&currency=USD'

let paypalScriptPromise = null

function loadPayPalHostedButtonsSdk() {
  if (typeof window === 'undefined') return Promise.reject(new Error('No window'))
  if (window.paypal?.HostedButtons) return Promise.resolve(window.paypal)
  if (paypalScriptPromise) return paypalScriptPromise

  paypalScriptPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src^="https://www.paypal.com/sdk/js"]`)
    if (existing) {
      existing.addEventListener('load', () => resolve(window.paypal))
      existing.addEventListener('error', () => reject(new Error('Failed to load PayPal SDK')))
      if (window.paypal?.HostedButtons) resolve(window.paypal)
      return
    }

    const script = document.createElement('script')
    script.src = PAYPAL_SDK_URL
    script.async = true
    script.onload = () => {
      if (window.paypal?.HostedButtons) {
        resolve(window.paypal)
      } else {
        reject(new Error('PayPal HostedButtons failed to initialize'))
      }
    }
    script.onerror = () => {
      paypalScriptPromise = null
      reject(new Error('Unable to load PayPal checkout script'))
    }
    document.head.appendChild(script)
  })

  return paypalScriptPromise
}

export default function PayPalSubscribeWidget({ onActivated }) {
  const isDesktop = typeof window !== 'undefined' && Boolean(window.electronAPI?.isElectron)
  const { user, isAuthenticated, entitlement, refreshEntitlement } = useAuthStore()
  const [selectedPlan, setSelectedPlan] = useState('pro_yearly')
  const [sdkState, setSdkState] = useState('loading') // loading | ready | error
  const [sdkError, setSdkError] = useState('')
  const [orderIdInput, setOrderIdInput] = useState('')
  const [verifying, setVerifying] = useState(false)
  const [verifyMessage, setVerifyMessage] = useState(null)
  const [desktopBillingHandoff, setDesktopBillingHandoff] = useState(null)
  const containerRef = useRef(null)
  const renderedRef = useRef(false)
  const fromDesktop = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('desktop_callback') === '1'

  useEffect(() => {
    if (isDesktop || renderedRef.current) return undefined
    let active = true
    setSdkState('loading')
    setSdkError('')

    loadPayPalHostedButtonsSdk()
      .then((paypal) => {
        if (!active || !containerRef.current || renderedRef.current) return
        containerRef.current.innerHTML = ''
        renderedRef.current = true
        return paypal.HostedButtons({
          hostedButtonId: PAYPAL_HOSTED_BUTTON_ID,
        }).render(`#paypal-container-${PAYPAL_HOSTED_BUTTON_ID}`)
      })
      .then(() => {
        if (active) setSdkState('ready')
      })
      .catch((err) => {
        if (!active) return
        setSdkState('error')
        setSdkError(err?.message || 'Could not load PayPal checkout')
      })

    return () => {
      active = false
    }
  }, [isDesktop])

  const handleVerifyOrder = async (e) => {
    e.preventDefault()
    const orderId = orderIdInput.trim()
    if (!orderId) return
    setVerifying(true)
    setVerifyMessage(null)
    try {
      const { data } = await axios.post('/api/billing/paypal/verify-order', {
        orderId,
        planCode: selectedPlan,
      })
      await refreshEntitlement?.()
      setVerifyMessage({
        type: 'success',
        text: data?.message || 'Payment verified with PayPal and Pro subscription activated.',
      })
      setOrderIdInput('')
      onActivated?.(data?.entitlement)
      try {
        const handoff = await mintDesktopCallback('billing')
        setDesktopBillingHandoff(handoff)
        if (handoff?.callbackUrl) {
          window.location.href = handoff.callbackUrl
        }
      } catch {
        // non-fatal if desktop callback is unavailable
      }
    } catch (error) {
      setVerifyMessage({
        type: 'error',
        text: error.response?.data?.error || error.message || 'Verification failed',
      })
    } finally {
      setVerifying(false)
    }
  }

  if (isDesktop) {
    return (
      <div className="rounded-xl border border-[#293B4D] bg-[#142231] p-5 text-left">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-lg bg-[#F3D99F]/15 border border-[#F3D99F]/30 flex items-center justify-center text-[#F3D99F] shrink-0">
            <Lock className="w-5 h-5" />
          </div>
          <div className="flex-1 min-w-0">
            <h3 className="text-sm font-semibold text-[#F4F6F8]">Website-Only Checkout</h3>
            <p className="text-xs text-[#A5B2C0] mt-1 leading-relaxed">
              Account creation and subscriptions are processed exclusively on <span className="text-[#F3D99F] font-medium">sounditdj.cloud</span>.
              Once subscribed, return here and refresh your status.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => window.electronAPI?.openExternal?.('https://sounditdj.cloud/dashboard#billing')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#F3D99F] text-[#07111B] text-xs font-semibold hover:bg-[#f7e2b5] transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Subscribe on sounditdj.cloud
              </button>
              <button
                type="button"
                onClick={() => refreshEntitlement?.()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#293B4D] bg-[#0D1925] text-[#F4F6F8] text-xs font-medium hover:bg-[#1B2B3C] transition-colors"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Refresh Status
              </button>
            </div>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <button
          type="button"
          onClick={() => setSelectedPlan('pro_monthly')}
          className={`text-left rounded-xl border p-4 transition-all ${
            selectedPlan === 'pro_monthly'
              ? 'border-[#F3D99F] bg-[#1B2B3C] shadow-[0_0_0_1px_rgba(243,217,159,0.25)]'
              : 'border-[#293B4D] bg-[#142231] hover:border-[#3c546d]'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-[#A5B2C0]">Monthly Plan</span>
            {selectedPlan === 'pro_monthly' && <CheckCircle2 className="w-4 h-4 text-[#F3D99F]" />}
          </div>
          <div className="mt-2 flex items-baseline gap-1">
            <span className="text-2xl font-bold text-[#F4F6F8]">$7.90</span>
            <span className="text-xs text-[#A5B2C0]">/ month</span>
          </div>
          <p className="mt-1.5 text-xs text-[#A5B2C0]">Full Export, Converter & all DJ Tools. Cancel anytime.</p>
        </button>

        <button
          type="button"
          onClick={() => setSelectedPlan('pro_yearly')}
          className={`text-left rounded-xl border p-4 transition-all relative ${
            selectedPlan === 'pro_yearly'
              ? 'border-[#F3D99F] bg-[#1B2B3C] shadow-[0_0_0_1px_rgba(243,217,159,0.25)]'
              : 'border-[#293B4D] bg-[#142231] hover:border-[#3c546d]'
          }`}
        >
          <span className="absolute -top-2.5 right-3 px-2 py-0.5 rounded-full bg-[#35C98A] text-[#07111B] text-[10px] font-bold uppercase tracking-wide">
            10 Months = Yearly (Save 17%)
          </span>
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-[#F3D99F]">Yearly Pro</span>
            {selectedPlan === 'pro_yearly' && <CheckCircle2 className="w-4 h-4 text-[#F3D99F]" />}
          </div>
          <div className="mt-2 flex items-baseline gap-1">
            <span className="text-2xl font-bold text-[#F4F6F8]">$79.00</span>
            <span className="text-xs text-[#A5B2C0]">/ year ($7.90 × 10)</span>
          </div>
          <p className="mt-1.5 text-xs text-[#A5B2C0]">2 months free every year + priority cloud sync.</p>
        </button>
      </div>

      <div className="rounded-xl border border-[#293B4D] bg-[#0D1925] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs text-[#F4F6F8] font-medium">
            <ShieldCheck className="w-4 h-4 text-[#35C98A]" />
            <span>PayPal Verified Checkout (USD)</span>
          </div>
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#35C98A]/10 border border-[#35C98A]/30 text-[#35C98A] text-[11px] font-medium">
            <Clock className="w-3 h-3" />
            <span>New users get 14 days free</span>
          </div>
        </div>

        <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs text-[#A5B2C0]">
          <li className="flex items-center gap-1.5"><Check className="w-3.5 h-3.5 text-[#35C98A]" /> Rekordbox, Engine DJ, Serato, Traktor, VDJ Export</li>
          <li className="flex items-center gap-1.5"><Check className="w-3.5 h-3.5 text-[#35C98A]" /> Batch Audio Format Converter (AIFF/WAV/MP3/FLAC)</li>
          <li className="flex items-center gap-1.5"><Check className="w-3.5 h-3.5 text-[#35C98A]" /> Smart Relinker, Duplicate Merger, Tag Cleaner</li>
          <li className="flex items-center gap-1.5"><Check className="w-3.5 h-3.5 text-[#35C98A]" /> Mix Analyzer, Visualizer Studio & Track ID</li>
        </ul>

        <div className="rounded-lg bg-[#F4F6F8] p-3 min-h-[76px] flex flex-col items-center justify-center">
          {sdkState === 'loading' && (
            <p className="text-xs text-[#334155]">Loading PayPal Checkout…</p>
          )}
          {sdkState === 'error' && (
            <p className="text-xs text-[#b91c1c] text-center">{sdkError}</p>
          )}
          <div
            ref={containerRef}
            id={`paypal-container-${PAYPAL_HOSTED_BUTTON_ID}`}
            className="w-full max-w-sm"
          />
        </div>

        {isAuthenticated && user?.id !== 'local-offline' ? (
          <form onSubmit={handleVerifyOrder} className="pt-2 border-t border-[#293B4D] space-y-2">
            <label className="block text-[11px] font-medium text-[#A5B2C0]">
              Completed PayPal checkout? Enter your PayPal Order / Transaction ID to verify server-side immediately:
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={orderIdInput}
                onChange={(e) => setOrderIdInput(e.target.value)}
                placeholder="e.g. 5O190127TN364715T"
                className="flex-1 px-3 py-2 rounded-lg bg-[#142231] border border-[#293B4D] text-xs text-[#F4F6F8] placeholder-[#64748B] focus:outline-none focus:border-[#F3D99F]"
              />
              <button
                type="submit"
                disabled={verifying || !orderIdInput.trim()}
                className="px-4 py-2 rounded-lg bg-[#F3D99F] text-[#07111B] text-xs font-semibold hover:bg-[#f7e2b5] disabled:opacity-50 transition-colors shrink-0"
              >
                {verifying ? 'Verifying with PayPal…' : 'Verify & Activate'}
              </button>
              <button
                type="button"
                onClick={() => refreshEntitlement?.()}
                className="px-3 py-2 rounded-lg border border-[#293B4D] bg-[#142231] text-xs text-[#A5B2C0] hover:text-[#F4F6F8] transition-colors shrink-0"
              >
                Refresh Status
              </button>
            </div>
            {verifyMessage && (
              <p className={`text-xs ${verifyMessage.type === 'success' ? 'text-[#35C98A]' : 'text-[#E05B62]'}`}>
                {verifyMessage.text}
              </p>
            )}
          </form>
        ) : (
          <p className="text-xs text-[#A5B2C0]">
            Note: Sign in or create your website account first so your PayPal receipt links to your DJ profile ({entitlement?.status || 'free'}).
          </p>
        )}

        {isAuthenticated && user?.id !== 'local-offline' && (desktopBillingHandoff || entitlement?.allowed || fromDesktop) && (
          <div className="pt-2">
            <DesktopHandoffCard
              purpose="billing"
              initialData={desktopBillingHandoff}
            />
          </div>
        )}
      </div>
    </div>
  )
}
