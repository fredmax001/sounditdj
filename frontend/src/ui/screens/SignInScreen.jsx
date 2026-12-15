import React, { useEffect, useRef, useState } from 'react'
import { Mail, Lock, ArrowRight, HardDrive, ExternalLink, AlertCircle } from 'lucide-react'
import { useLocation, useNavigate } from 'react-router-dom'
import toast from 'react-hot-toast'
import useAuthStore from '@store/authStore'

export default function SignInScreen() {
  const navigate = useNavigate()
  const location = useLocation()
  const canvasRef = useRef(null)
  const { login, enterOfflineLocalMode, isLoading, error, clearError } = useAuthStore()

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')

  // Subtle ambient audio waveform background on <canvas>
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    let raf = null
    let t = 0
    const render = () => {
      const w = (canvas.width = window.innerWidth)
      const h = (canvas.height = window.innerHeight)
      ctx.clearRect(0, 0, w, h)
      const bars = 96
      const barW = w / bars
      for (let i = 0; i < bars; i += 1) {
        const amp = (Math.sin(i * 0.22 + t) * 0.5 + 0.5) * (Math.cos(i * 0.09 - t * 0.6) * 0.5 + 0.5)
        const bh = 30 + amp * (h * 0.34)
        const y = h * 0.5 - bh * 0.5
        ctx.fillStyle = i % 3 === 0 ? 'rgba(230, 199, 138, 0.08)' : 'rgba(56, 189, 248, 0.06)'
        ctx.fillRect(i * barW + 2, y, Math.max(2, barW - 4), bh)
      }
      t += 0.015
      raf = requestAnimationFrame(render)
    }
    render()
    return () => {
      if (raf) cancelAnimationFrame(raf)
    }
  }, [])

  const openWebSignup = () => {
    const url = 'https://sounditdj.cloud/signup?desktop_callback=1'
    if (window.electronAPI?.openExternal) window.electronAPI.openExternal(url)
    else window.open(url, '_blank', 'noopener,noreferrer')
  }

  const openWebBrowserLogin = () => {
    const url = 'https://sounditdj.cloud/login?desktop_callback=1'
    if (window.electronAPI?.openExternal) window.electronAPI.openExternal(url)
    else window.open(url, '_blank', 'noopener,noreferrer')
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    clearError()
    try {
      await login({ email: email.trim(), password })
      try { localStorage.removeItem('soundit_offline_mode') } catch {}
      toast.success('Welcome back to Sound It DJ!')
      const from = location.state?.from && location.state.from !== '/auth' ? location.state.from : '/'
      navigate(from, { replace: true })
    } catch (err) {
      toast.error(err?.message || 'Sign in failed')
    }
  }

  const handleContinueOffline = async () => {
    await enterOfflineLocalMode()
    toast.success('Opened Local DJ Library (Offline Mode)')
    navigate('/', { replace: true })
  }

  return (
    <div className="min-h-screen w-full bg-[#0A1018] text-[#F1F5F9] flex flex-col items-center justify-center p-6 relative overflow-hidden">
      <canvas ref={canvasRef} className="absolute inset-0 pointer-events-none" />

      <div className="w-full max-w-md relative z-10 flex flex-col items-center">
        <img src="./logo.png" alt="Sound It DJ" className="h-10 w-auto object-contain mb-6 drop-shadow" />

        <div className="w-full bg-[#111924]/90 backdrop-blur-md border border-[#1E293B] rounded-2xl p-8 shadow-2xl">
          <div className="text-center mb-6">
            <h1 className="text-lg font-bold text-[#F1F5F9]">Open Your DJ Workstation</h1>
            <p className="text-xs text-[#94A3B8] mt-1">
              Sign in to sync cloud crates & backups, or launch straight into your local offline library.
            </p>
          </div>

          {error && (
            <div className="mb-4 p-3 rounded-lg bg-red-500/10 border border-red-500/30 flex items-center gap-2 text-xs text-red-300">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-[11px] font-medium text-[#94A3B8] mb-1.5">Email Address</label>
              <div className="relative">
                <Mail className="w-4 h-4 text-[#7A8DA8] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="dj@sounditdj.cloud"
                  className="w-full pl-9 pr-3 py-2.5 rounded-lg bg-[#0A1018] border border-[#1E293B] text-xs text-[#F1F5F9] placeholder:text-[#475569] focus:outline-none focus:border-[#E6C78A]"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-[#94A3B8] mb-1.5">Password</label>
              <div className="relative">
                <Lock className="w-4 h-4 text-[#7A8DA8] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full pl-9 pr-3 py-2.5 rounded-lg bg-[#0A1018] border border-[#1E293B] text-xs text-[#F1F5F9] placeholder:text-[#475569] focus:outline-none focus:border-[#E6C78A]"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={isLoading}
              className="w-full py-2.5 rounded-lg bg-[#E6C78A] hover:bg-[#F0D7A5] text-[#0A1018] text-xs font-bold flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
            >
              <span>{isLoading ? 'Signing In...' : 'Launch DJ Library'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>

          <div className="my-4 flex items-center gap-3">
            <div className="h-px flex-1 bg-[#1E293B]" />
            <span className="text-[10px] uppercase tracking-wider text-[#7A8DA8]">or</span>
            <div className="h-px flex-1 bg-[#1E293B]" />
          </div>

          <div className="space-y-2.5">
            <button
              type="button"
              onClick={openWebBrowserLogin}
              className="w-full py-2.5 rounded-lg bg-[#38BDF8]/15 hover:bg-[#38BDF8]/25 border border-[#38BDF8]/40 text-xs font-bold text-[#38BDF8] flex items-center justify-center gap-2 transition-colors"
            >
              <ExternalLink className="w-4 h-4" />
              <span>Sign In via Browser (sounditdj.cloud)</span>
            </button>
            <button
              type="button"
              onClick={handleContinueOffline}
              className="w-full py-2.5 rounded-lg bg-[#16202E] hover:bg-[#1B2738] border border-[#1E293B] text-xs font-semibold text-[#F1F5F9] flex items-center justify-center gap-2 transition-colors"
            >
              <HardDrive className="w-4 h-4 text-[#38BDF8]" />
              <span>Continue Offline (Local Library)</span>
            </button>
          </div>

          <div className="mt-5 text-center">
            <button
              type="button"
              onClick={openWebSignup}
              className="inline-flex items-center gap-1 text-xs text-[#38BDF8] hover:underline font-medium"
            >
              <span>Create Account on sounditdj.cloud (14 Days Free)</span>
              <ExternalLink className="w-3 h-3" />
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
