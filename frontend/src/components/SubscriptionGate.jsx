import { useState } from 'react'
import { Link } from 'react-router-dom'
import { CheckCircle2, Clock, Crown, ExternalLink, Lock, RefreshCw, ShieldAlert } from 'lucide-react'
import useAuthStore from '../store/authStore.js'

const SOUNDIT_WEB_PRICING_URL = 'https://sounditdj.cloud/pricing?desktop_callback=1'
const SOUNDIT_WEB_BILLING_URL = 'https://sounditdj.cloud/dashboard?desktop_callback=1#billing'
const SOUNDIT_WEB_LOGIN_URL = 'https://sounditdj.cloud/login?desktop_callback=1'

export function SubscriptionBadge({ compact = false }) {
  const { entitlement, user } = useAuthStore()
  if (!user || user.id === 'local-offline' || !entitlement?.allowed) {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#E9B44C]/15 border border-[#E9B44C]/35 text-[#E9B44C] text-[11px] font-medium shrink-0">
        <Lock className="w-3 h-3" />
        {compact ? 'Free' : 'Subscription Required'}
      </span>
    )
  }

  if (entitlement.isTrial || entitlement.status === 'trial') {
    const daysLeft = entitlement.trialDaysRemaining ?? entitlement.daysRemaining ?? 0
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#38D9F5]/15 border border-[#38D9F5]/35 text-[#38D9F5] text-[11px] font-medium shrink-0">
        <Clock className="w-3 h-3" />
        {compact ? `Trial (${daysLeft}d)` : `14-Day Trial • ${daysLeft}d left`}
      </span>
    )
  }

  const isLifetime = Boolean(
    entitlement.isLifetime ||
    entitlement.planCode === 'pro_lifetime' ||
    entitlement.billingCycle === 'lifetime'
  )
  const label = isLifetime
    ? 'Lifetime Pro'
    : entitlement.planCode === 'pro_yearly'
      ? 'Pro Yearly'
      : 'Pro Monthly'
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#35C98A]/15 border border-[#35C98A]/35 text-[#35C98A] text-[11px] font-medium shrink-0">
      <Crown className="w-3 h-3" />
      {compact ? label : `${label} • Active`}
    </span>
  )
}

export default function SubscriptionGate({
  featureName = 'Export, Audio Converter & DJ Tools',
  children,
  inline = false,
}) {
  const { entitlement, user, refreshEntitlement } = useAuthStore()
  const [refreshing, setRefreshing] = useState(false)
  const isDesktop = typeof window !== 'undefined' && Boolean(window.electronAPI?.isElectron)

  if (entitlement?.allowed) {
    return children
  }

  const isOfflineLocal = !user || user.id === 'local-offline'
  const isExpired = entitlement?.status === 'expired'

  const handleOpenWebsite = (url) => {
    if (isDesktop && window.electronAPI?.openExternal) {
      window.electronAPI.openExternal(url)
    } else {
      window.open(url, '_blank', 'noopener,noreferrer')
    }
  }

  const handleRefresh = async () => {
    setRefreshing(true)
    try {
      await refreshEntitlement?.()
    } finally {
      setRefreshing(false)
    }
  }

  return (
    <div className={inline ? 'p-4' : 'h-full w-full flex items-center justify-center p-6 bg-[#07111B]'}>
      <div className="max-w-xl w-full rounded-2xl border border-[#293B4D] bg-[#0D1925] p-6 shadow-2xl">
        <div className="flex items-start gap-3.5">
          <div className="w-11 h-11 rounded-xl bg-[#F3D99F]/15 border border-[#F3D99F]/35 flex items-center justify-center text-[#F3D99F] shrink-0">
            {isExpired ? <ShieldAlert className="w-5 h-5" /> : <Lock className="w-5 h-5" />}
          </div>
          <div className="min-w-0 flex-1">
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-[#F3D99F]">
              Pro Subscription Required
            </span>
            <h2 className="text-lg font-bold text-[#F4F6F8] mt-0.5">
              {featureName} is locked
            </h2>
            <p className="text-xs text-[#A5B2C0] mt-1.5 leading-relaxed">
              {isOfflineLocal
                ? 'Local Library playback, waveforms, cues, and playlist organization remain free offline. To unlock Export, USB sync, Audio Format Converter, and all Tools, create an account and subscribe on sounditdj.cloud (14-day free trial for new users).'
                : isExpired
                  ? 'Your 14-day free trial or subscription has ended. Renew your subscription on sounditdj.cloud to continue exporting, converting audio, and using DJ Tools.'
                  : 'An active Sound It DJ subscription is required to export collections, convert audio files, and run DJ Tools.'}
            </p>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="rounded-xl border border-[#293B4D] bg-[#142231] p-3.5">
            <p className="text-[11px] uppercase tracking-wider text-[#A5B2C0] font-semibold">Monthly</p>
            <p className="text-xl font-bold text-[#F4F6F8] mt-1">
              $7.90 <span className="text-xs font-normal text-[#A5B2C0]">/ month</span>
            </p>
            <p className="text-[11px] text-[#35C98A] mt-1 flex items-center gap-1">
              <CheckCircle2 className="w-3 h-3" /> 14 days free for new users
            </p>
          </div>

          <div className="rounded-xl border border-[#F3D99F]/40 bg-[#1B2B3C] p-3.5">
            <p className="text-[11px] uppercase tracking-wider text-[#F3D99F] font-semibold">Yearly (10× Monthly)</p>
            <p className="text-xl font-bold text-[#F4F6F8] mt-1">
              $79.00 <span className="text-xs font-normal text-[#A5B2C0]">/ year</span>
            </p>
            <p className="text-[11px] text-[#35C98A] mt-1 flex items-center gap-1">
              <CheckCircle2 className="w-3 h-3" /> 2 months free • PayPal Checkout
            </p>
          </div>
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-2.5">
          {isDesktop ? (
            <>
              <button
                type="button"
                onClick={() => handleOpenWebsite(isOfflineLocal ? SOUNDIT_WEB_PRICING_URL : SOUNDIT_WEB_BILLING_URL)}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#F3D99F] text-[#07111B] text-xs font-bold hover:bg-[#f7e2b5] transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                {isOfflineLocal ? 'Create Account & Subscribe on sounditdj.cloud' : 'Manage Subscription on sounditdj.cloud'}
              </button>
              {isOfflineLocal && (
                <button
                  type="button"
                  onClick={() => handleOpenWebsite(SOUNDIT_WEB_LOGIN_URL)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg border border-[#38BDF8]/40 bg-[#38BDF8]/10 text-xs font-semibold text-[#38BDF8] hover:bg-[#38BDF8]/20 transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Switch to Online Sign In
                </button>
              )}
              <button
                type="button"
                onClick={handleRefresh}
                disabled={refreshing}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg border border-[#293B4D] bg-[#142231] text-xs font-medium text-[#F4F6F8] hover:bg-[#1B2B3C] disabled:opacity-60 transition-colors"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                {refreshing ? 'Checking…' : 'Refresh Subscription'}
              </button>
            </>
          ) : (
            <>
              <Link
                to={isOfflineLocal ? '/signup' : '/dashboard#billing'}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#F3D99F] text-[#07111B] text-xs font-bold hover:bg-[#f7e2b5] transition-colors"
              >
                <Crown className="w-3.5 h-3.5" />
                {isOfflineLocal ? 'Start 14-Day Free Trial on Website' : 'Subscribe with PayPal'}
              </Link>
              <button
                type="button"
                onClick={handleRefresh}
                disabled={refreshing}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg border border-[#293B4D] bg-[#142231] text-xs font-medium text-[#F4F6F8] hover:bg-[#1B2B3C] disabled:opacity-60 transition-colors"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                {refreshing ? 'Checking…' : 'Refresh Status'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
