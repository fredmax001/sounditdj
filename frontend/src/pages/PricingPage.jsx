import React from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowLeft,
  Check,
  Clock,
  Crown,
  Lock,
  LogIn,
  ShieldCheck,
  Sparkles,
  User,
  UserPlus,
} from 'lucide-react'
import useAuthStore from '@store/authStore'
import PayPalSubscribeWidget from '@components/PayPalSubscribeWidget'

export default function PricingPage() {
  const { isCloudConnected, user } = useAuthStore()

  return (
    <div className="min-h-screen bg-background-primary text-text-primary font-sans">
      <nav className="sticky top-0 z-40 bg-background-primary/90 backdrop-blur-md border-b border-border">
        <div className="max-w-6xl mx-auto px-6 h-20 flex items-center justify-between">
          <Link to="/" className="flex items-center gap-3">
            <img src="/logo.png?v=2" alt="Sound It DJ" className="h-9 w-auto object-contain" />
          </Link>
          <div className="flex items-center gap-5 text-sm">
            <Link to="/" className="text-text-secondary hover:text-text-primary flex items-center gap-1.5">
              <ArrowLeft className="w-4 h-4" />
              <span>Home</span>
            </Link>
            <Link to="/download" className="text-text-secondary hover:text-text-primary hidden sm:inline">Download</Link>
            <Link to="/guides" className="text-text-secondary hover:text-text-primary hidden sm:inline">Guides</Link>
            <Link to="/contact" className="text-text-secondary hover:text-text-primary hidden sm:inline">Contact</Link>
            {isCloudConnected ? (
              <Link to="/dashboard#billing" className="px-4 py-2 bg-brand-accent text-brand-primary rounded-lg font-bold text-xs flex items-center gap-1.5">
                <User className="w-3.5 h-3.5" />
                <span>{user?.name || 'My Account'}</span>
              </Link>
            ) : (
              <>
                <Link to="/login" className="text-xs font-bold text-text-primary hover:text-brand-accent flex items-center gap-1">
                  <LogIn className="w-3.5 h-3.5" />
                  <span>Sign In</span>
                </Link>
                <Link to="/signup" className="px-4 py-2 bg-brand-accent text-brand-primary rounded-lg font-bold text-xs flex items-center gap-1.5">
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>Start 14-Day Free Trial</span>
                </Link>
              </>
            )}
          </div>
        </div>
      </nav>

      <main className="max-w-5xl mx-auto px-6 py-14 space-y-12">
        <div className="text-center space-y-4">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-brand-accent/10 border border-brand-accent/25 text-brand-accent text-xs font-bold uppercase tracking-wider">
            <Crown className="w-3.5 h-3.5" />
            <span>Sound It DJ Pro Pricing</span>
          </div>
          <h1 className="text-4xl md:text-5xl font-bold tracking-tight">
            Simple Pricing. <span className="text-brand-accent">14 Days Free.</span>
          </h1>
          <p className="text-text-secondary max-w-2xl mx-auto font-light">
            Every new account created on <span className="text-brand-accent font-medium">sounditdj.cloud</span> includes a full 14-day free trial. Subscribe securely via PayPal to unlock Export, USB sync, Audio Format Converter, and all DJ Tools inside the desktop app.
          </p>
        </div>

        {/* Plan Cards */}
        <div className="grid md:grid-cols-2 gap-6">
          <div className="bg-background-secondary border border-border rounded-2xl p-7 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-lg font-bold">Monthly Pro</h2>
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-[11px] font-semibold">
                  <Clock className="w-3 h-3" /> 14 Days Free
                </span>
              </div>
              <div className="flex items-baseline gap-1.5 mb-2">
                <span className="text-4xl font-extrabold text-text-primary">$7.90</span>
                <span className="text-sm text-text-secondary">/ month</span>
              </div>
              <p className="text-xs text-text-secondary mb-6">
                Flexible monthly billing in USD. Cancel anytime from your PayPal account.
              </p>
              <ul className="space-y-2.5 text-xs text-text-secondary mb-7">
                <li className="flex items-center gap-2"><Check className="w-4 h-4 text-brand-accent shrink-0" /> Rekordbox, Engine DJ, Serato, Traktor, VirtualDJ &amp; M3U8 Export</li>
                <li className="flex items-center gap-2"><Check className="w-4 h-4 text-brand-accent shrink-0" /> Batch Audio Format Converter (AIFF 16-bit, WAV, MP3 320, FLAC)</li>
                <li className="flex items-center gap-2"><Check className="w-4 h-4 text-brand-accent shrink-0" /> All DJ Tools: Smart File Relinker, Duplicate Merger, Batch Tag Cleaner</li>
                <li className="flex items-center gap-2"><Check className="w-4 h-4 text-brand-accent shrink-0" /> Mix Analyzer, Visualizer Studio &amp; Cloud Sync (25 GB)</li>
              </ul>
            </div>
            <Link
              to={isCloudConnected ? '/dashboard#billing' : '/signup'}
              className="w-full py-3 rounded-xl border border-brand-accent text-brand-accent hover:bg-brand-accent hover:text-brand-primary font-bold text-xs text-center transition-colors"
            >
              {isCloudConnected ? 'Subscribe Monthly Below' : 'Start 14-Day Free Trial'}
            </Link>
          </div>

          <div className="bg-background-secondary border-2 border-brand-accent rounded-2xl p-7 flex flex-col justify-between relative shadow-2xl">
            <span className="absolute -top-3 right-6 px-3 py-1 rounded-full bg-brand-accent text-brand-primary text-[11px] font-extrabold uppercase tracking-wider">
              10 Months = 1 Year (Save 17%)
            </span>
            <div>
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-lg font-bold text-brand-accent">Yearly Pro</h2>
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-[11px] font-semibold">
                  2 Months Free
                </span>
              </div>
              <div className="flex items-baseline gap-1.5 mb-2">
                <span className="text-4xl font-extrabold text-text-primary">$79.00</span>
                <span className="text-sm text-text-secondary">/ year ($7.90 × 10)</span>
              </div>
              <p className="text-xs text-text-secondary mb-6">
                Pay for 10 months and get a full 12 months of uninterrupted gig prep.
              </p>
              <ul className="space-y-2.5 text-xs text-text-secondary mb-7">
                <li className="flex items-center gap-2"><Check className="w-4 h-4 text-brand-accent shrink-0" /> Everything in Monthly Pro ($7.90/mo × 10)</li>
                <li className="flex items-center gap-2"><Check className="w-4 h-4 text-brand-accent shrink-0" /> 100 GB Cloud Library Backup &amp; Multi-Device Sync</li>
                <li className="flex items-center gap-2"><Check className="w-4 h-4 text-brand-accent shrink-0" /> All DJ Tools, USB Pre-Flight Compatibility &amp; Export</li>
                <li className="flex items-center gap-2"><ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" /> Server-Verified PayPal Checkout &amp; Webhook Protection</li>
              </ul>
            </div>
            <Link
              to={isCloudConnected ? '/dashboard#billing' : '/signup'}
              className="w-full py-3 rounded-xl bg-brand-accent text-brand-primary font-bold text-xs text-center hover:opacity-90 transition-opacity"
            >
              {isCloudConnected ? 'Subscribe Yearly Below' : 'Start 14-Day Free Trial'}
            </Link>
          </div>
        </div>

        {/* Website-Only PayPal Checkout Box */}
        <section className="bg-background-secondary border border-border rounded-2xl p-6 md:p-8 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold uppercase tracking-wider text-text-primary flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-brand-accent" />
                <span>PayPal Secure Checkout (Website Only)</span>
              </h2>
              <p className="text-xs text-text-secondary mt-1">
                {isCloudConnected
                  ? `Signed in as ${user?.email || user?.name}. Select Monthly ($7.90) or Yearly ($79.00) and complete checkout with PayPal.`
                  : 'Create your free account or sign in on sounditdj.cloud first so PayPal links your subscription directly to your DJ account.'}
              </p>
            </div>
            {!isCloudConnected && (
              <div className="flex items-center gap-2">
                <Link to="/login" className="px-3.5 py-2 rounded-lg border border-border text-xs font-semibold hover:border-brand-accent">
                  Sign In
                </Link>
                <Link to="/signup" className="px-4 py-2 rounded-lg bg-brand-accent text-brand-primary text-xs font-bold">
                  Create Account (14 Days Free)
                </Link>
              </div>
            )}
          </div>
          <PayPalSubscribeWidget />
        </section>

        {/* Feature Gate Overview */}
        <div className="grid md:grid-cols-2 gap-6 text-xs">
          <div className="p-6 rounded-2xl bg-background-secondary border border-border space-y-2.5">
            <h3 className="font-bold text-sm text-text-primary">Included Free (Local Library)</h3>
            <p className="text-text-secondary">
              Browse local tracks, inspect 8-color spectral waveforms, edit hot cues &amp; loops locally, organize nested playlist folders, and play sets offline.
            </p>
          </div>
          <div className="p-6 rounded-2xl bg-background-secondary border border-border space-y-2.5">
            <h3 className="font-bold text-sm text-brand-accent flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5" />
              <span>Requires Pro Subscription or 14-Day Trial</span>
            </h3>
            <p className="text-text-secondary">
              USB &amp; DJ software export (Rekordbox, Engine DJ, Serato, Traktor, VDJ, M3U8), Audio Format Converter, and all Tools (Relinker, Duplicate Merger, Tag Cleaner, Mix Analyzer).
            </p>
          </div>
        </div>
      </main>
    </div>
  )
}
