import React from 'react'
import { Link } from 'react-router-dom'
import { Monitor, Download, CheckCircle2, ArrowLeft, ShieldCheck, HardDrive, Sparkles, LogIn, UserPlus, User } from 'lucide-react'
import useAuthStore from '@store/authStore'
import { trackAppDownload } from '../utils/telemetry'

export default function DownloadPage() {
  const { isCloudConnected, user } = useAuthStore()

  return (
    <div className="min-h-screen bg-background-primary text-text-primary font-sans">
      <nav className="sticky top-0 z-40 bg-background-primary/90 backdrop-blur-md border-b border-border">
        <div className="max-w-6xl mx-auto px-6 h-20 flex items-center justify-between">
          <Link to="/" className="flex items-center gap-3">
            <img src="./logo.png?v=2" alt="Sound It DJ" className="h-9 w-auto object-contain" />
          </Link>
          <div className="flex items-center gap-5 text-sm">
            <Link to="/" className="text-text-secondary hover:text-text-primary flex items-center gap-1.5">
              <ArrowLeft className="w-4 h-4" />
              <span>Home</span>
            </Link>
            <Link to="/guides" className="text-text-secondary hover:text-text-primary hidden sm:inline">Guides</Link>
            <Link to="/pricing" className="text-text-secondary hover:text-text-primary hidden sm:inline">Pricing</Link>
            <Link to="/contact" className="text-text-secondary hover:text-text-primary hidden sm:inline">Contact</Link>
            {isCloudConnected ? (
              <Link to="/dashboard" className="px-4 py-2 bg-brand-accent text-brand-primary rounded-lg font-bold text-xs flex items-center gap-1.5">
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
                  <span>Sign Up</span>
                </Link>
              </>
            )}
          </div>
        </div>
      </nav>

      <main className="max-w-5xl mx-auto px-6 py-16 space-y-12">
        <div className="text-center space-y-4">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-brand-accent/10 border border-brand-accent/25 text-brand-accent text-xs font-bold uppercase tracking-wider">
            <Download className="w-3.5 h-3.5" />
            <span>Official Desktop Releases · v1.2.0</span>
          </div>
          <h1 className="text-4xl md:text-5xl font-bold tracking-tight">
            Download <span className="text-brand-accent">Sound It DJ</span>
          </h1>
          <p className="text-text-secondary max-w-2xl mx-auto font-light">
            Install the native DJ desktop app for macOS or Windows. Create your account here on the website first, then sign in inside the app.
          </p>
        </div>

        <div className="grid md:grid-cols-2 gap-6">
          <div className="p-7 rounded-2xl bg-background-secondary border border-border flex flex-col justify-between gap-6">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <Monitor className="w-9 h-9 text-brand-accent" />
                <span className="text-xs font-bold px-2.5 py-1 rounded bg-brand-accent/15 text-brand-accent">macOS Universal</span>
              </div>
              <h2 className="text-2xl font-bold">macOS Desktop</h2>
              <p className="text-sm font-light text-text-secondary">
                macOS 10.15 Catalina or newer. Native high-DPI waveform engine, Apple iCloud Drive sync, and USB/SD CDJ export.
              </p>
            </div>
            <div className="space-y-2.5">
              <a
                href="/downloads/Sound It DJ-1.2.0-arm64.dmg"
                onClick={() => trackAppDownload({ platform: 'mac-arm64', filename: 'Sound It DJ-1.2.0-arm64.dmg', sourcePage: '/download' })}
                className="w-full py-3 px-4 rounded-xl bg-brand-accent text-brand-primary font-bold text-sm flex items-center justify-center gap-2 hover:opacity-90 transition-opacity"
              >
                <Download className="w-4 h-4" />
                <span>Download Apple Silicon M1–M4 (.dmg)</span>
              </a>
              <a
                href="/downloads/Sound It DJ-1.2.0.dmg"
                onClick={() => trackAppDownload({ platform: 'mac-x64', filename: 'Sound It DJ-1.2.0.dmg', sourcePage: '/download' })}
                className="w-full py-3 px-4 rounded-xl bg-background-primary border border-border hover:border-brand-accent hover:text-brand-accent font-semibold text-sm flex items-center justify-center gap-2 transition-colors"
              >
                <Download className="w-4 h-4" />
                <span>Download Intel Mac (.dmg)</span>
              </a>
            </div>
          </div>

          <div className="p-7 rounded-2xl bg-background-secondary border border-border flex flex-col justify-between gap-6">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <Monitor className="w-9 h-9 text-brand-sky" />
                <span className="text-xs font-bold px-2.5 py-1 rounded bg-brand-sky/15 text-brand-sky">Windows 10 / 11</span>
              </div>
              <h2 className="text-2xl font-bold">Windows Desktop</h2>
              <p className="text-sm font-light text-text-secondary">
                Windows 10 &amp; Windows 11 (64-bit). Drag-and-drop library import, auto-BPM/key analysis, and Rekordbox/Serato/Engine DJ conversion.
              </p>
            </div>
            <div className="space-y-2.5">
              <a
                href="/downloads/Sound It DJ 1.2.0.exe"
                onClick={() => trackAppDownload({ platform: 'windows', filename: 'Sound It DJ 1.2.0.exe', sourcePage: '/download' })}
                className="w-full py-3 px-4 rounded-xl bg-brand-accent text-brand-primary font-bold text-sm flex items-center justify-center gap-2 hover:opacity-90 transition-opacity"
              >
                <Download className="w-4 h-4" />
                <span>Download Windows Installer (.exe)</span>
              </a>
              <div className="text-xs text-text-muted text-center pt-1">
                Sign in with your <Link to="/signup" className="text-brand-sky hover:underline font-semibold">sounditdj.cloud account</Link> (14-day free Pro trial).
              </div>
            </div>
          </div>
        </div>

        <div className="grid sm:grid-cols-3 gap-4 pt-2">
          <div className="p-5 rounded-xl bg-background-secondary/70 border border-border space-y-2">
            <Sparkles className="w-5 h-5 text-brand-accent" />
            <h3 className="font-bold text-sm">Auto BPM, Key &amp; Retina Waveforms</h3>
            <p className="text-xs font-light text-text-secondary">
              Tracks dropped into your library are automatically analyzed with 3-Band, RGB, and Blue waveform views.
            </p>
          </div>
          <div className="p-5 rounded-xl bg-background-secondary/70 border border-border space-y-2">
            <HardDrive className="w-5 h-5 text-brand-sky" />
            <h3 className="font-bold text-sm">CDJ &amp; DJ Software Ready</h3>
            <p className="text-xs font-light text-text-secondary">
              Export playlists, cue points, loops, and beatgrids to USB drives and import from Rekordbox, Serato, Traktor, and VirtualDJ.
            </p>
          </div>
          <div className="p-5 rounded-xl bg-background-secondary/70 border border-border space-y-2">
            <ShieldCheck className="w-5 h-5 text-emerald-400" />
            <h3 className="font-bold text-sm">Verified Account Sync</h3>
            <p className="text-xs font-light text-text-secondary">
              Sign up online on sounditdj.cloud, confirm your email, and sign in to unlock your desktop workspace and cloud tools.
            </p>
          </div>
        </div>

        <div className="p-6 rounded-2xl bg-background-secondary border border-border space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-bold text-sm uppercase tracking-wider text-brand-accent">What&apos;s New in v1.2.0</h3>
            <span className="text-xs text-emerald-400 font-semibold">Includes 14-Day Pro Free Trial ($7.90/mo or $79/yr)</span>
          </div>
          <ul className="grid sm:grid-cols-2 gap-2 text-xs text-text-secondary">
            <li className="flex items-start gap-2"><CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" /> Seamless sounditdj:// web-to-app callbacks for instant browser sign-in &amp; PayPal unlocks</li>
            <li className="flex items-start gap-2"><CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" /> One-click Local Offline ↔ Online account switcher in header &amp; Settings</li>
            <li className="flex items-start gap-2"><CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" /> High-DPI 8-color spectral waveform engine with smooth Follow &amp; Static modes</li>
            <li className="flex items-start gap-2"><CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" /> Official DJ platform brand logos &amp; canonical folder/playlist hierarchy</li>
            <li className="flex items-start gap-2"><CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" /> Verified Rekordbox, Engine DJ, Serato, Traktor &amp; VirtualDJ USB export engine</li>
            <li className="flex items-start gap-2"><CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" /> Website-verified PayPal Pro subscriptions ($7.90/mo or $79/yr) &amp; Tools suite</li>
          </ul>
        </div>

        <div className="p-6 rounded-2xl bg-background-secondary border border-border flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
            <div>
              <h3 className="font-bold text-sm">Need an account before opening the desktop app?</h3>
              <p className="text-xs font-light text-text-secondary mt-0.5">
                All new accounts are created and email-verified right here on sounditdj.cloud.
              </p>
            </div>
          </div>
          <Link to="/signup" className="px-5 py-2.5 rounded-xl bg-brand-accent text-brand-primary font-bold text-xs shrink-0 hover:opacity-90">
            Create Account
          </Link>
        </div>
      </main>
    </div>
  )
}
