import React, { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { CheckCircle2, XCircle, Loader2, ArrowLeft, LogIn, Download, Mail } from 'lucide-react'
import axios from '../config/axios.js'

export default function VerifyEmailPage() {
  const [searchParams] = useSearchParams()
  const token = searchParams.get('token') || ''
  const [status, setStatus] = useState(token ? 'verifying' : 'error')
  const [message, setMessage] = useState(
    token ? 'Confirming your email address...' : 'Verification link is missing or invalid.'
  )
  const [verifiedEmail, setVerifiedEmail] = useState('')
  const [resendEmail, setResendEmail] = useState('')
  const [resending, setResending] = useState(false)
  const [resendMsg, setResendMsg] = useState('')

  useEffect(() => {
    if (!token) return undefined
    let cancelled = false
    axios
      .get(`/api/auth/verify-email?token=${encodeURIComponent(token)}`, { timeout: 15000 })
      .then((res) => {
        if (cancelled) return
        setStatus('success')
        setVerifiedEmail(res.data?.email || '')
        setMessage(res.data?.message || 'Your email has been confirmed and your welcome email is on the way!')
      })
      .catch((err) => {
        if (cancelled) return
        setStatus('error')
        setMessage(err.response?.data?.error || 'This verification link is invalid or has expired.')
      })
    return () => {
      cancelled = true
    }
  }, [token])

  const handleResend = async (e) => {
    e.preventDefault()
    if (!resendEmail.trim()) return
    setResending(true)
    setResendMsg('')
    try {
      const res = await axios.post('/api/auth/resend-verification', { email: resendEmail.trim() })
      setResendMsg(res.data?.message || 'Confirmation email sent. Please check your inbox.')
    } catch (err) {
      setResendMsg(err.response?.data?.error || 'Could not resend confirmation email.')
    } finally {
      setResending(false)
    }
  }

  return (
    <div className="min-h-screen bg-background-primary text-text-primary flex flex-col justify-center items-center p-6">
      <div className="w-full max-w-md space-y-6">
        <Link to="/" className="inline-flex items-center gap-1.5 text-xs text-text-secondary hover:text-brand-accent">
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back to Sound It DJ Website</span>
        </Link>

        <div className="bg-background-secondary border border-border rounded-2xl p-8 text-center space-y-5 shadow-2xl">
          <img src="./logo.png?v=2" alt="Sound It DJ" className="h-9 w-auto mx-auto object-contain" />

          {status === 'verifying' && (
            <div className="space-y-3 py-4">
              <Loader2 className="w-10 h-10 text-brand-accent animate-spin mx-auto" />
              <h1 className="text-lg font-bold">Confirming Your Email</h1>
              <p className="text-xs font-light text-text-secondary">{message}</p>
            </div>
          )}

          {status === 'success' && (
            <div className="space-y-4 py-2">
              <CheckCircle2 className="w-12 h-12 text-emerald-400 mx-auto" />
              <div className="space-y-1.5">
                <h1 className="text-xl font-bold">Email Confirmed</h1>
                {verifiedEmail && <p className="text-xs text-brand-sky font-semibold">{verifiedEmail}</p>}
                <p className="text-xs font-light text-text-secondary leading-relaxed">{message}</p>
              </div>
              <div className="flex flex-col gap-2.5 pt-2">
                <Link
                  to="/login"
                  className="w-full py-3 rounded-xl bg-brand-accent text-brand-primary font-bold text-xs flex items-center justify-center gap-2 hover:opacity-95"
                >
                  <LogIn className="w-4 h-4" />
                  <span>Sign In Now</span>
                </Link>
                <Link
                  to="/download"
                  className="w-full py-2.5 rounded-xl bg-background-primary border border-border hover:border-brand-accent text-xs font-semibold flex items-center justify-center gap-2"
                >
                  <Download className="w-4 h-4" />
                  <span>Download Desktop App</span>
                </Link>
              </div>
            </div>
          )}

          {status === 'error' && (
            <div className="space-y-4 py-2">
              <XCircle className="w-12 h-12 text-red-400 mx-auto" />
              <div className="space-y-1.5">
                <h1 className="text-xl font-bold">Verification Link Issue</h1>
                <p className="text-xs font-light text-text-secondary">{message}</p>
              </div>

              <form onSubmit={handleResend} className="space-y-2.5 pt-2 text-left">
                <label className="block text-[11px] text-text-muted uppercase font-semibold">Resend confirmation email</label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-brand-accent absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    required
                    value={resendEmail}
                    onChange={(e) => setResendEmail(e.target.value)}
                    placeholder="Enter your account email"
                    className="w-full pl-9 pr-3 py-2.5 bg-background-primary border border-border rounded-xl text-xs text-text-primary focus:outline-none focus:border-brand-accent"
                  />
                </div>
                <button
                  type="submit"
                  disabled={resending}
                  className="w-full py-2.5 rounded-xl bg-brand-accent text-brand-primary font-bold text-xs hover:opacity-95 disabled:opacity-60"
                >
                  {resending ? 'Sending...' : 'Send New Confirmation Email'}
                </button>
                {resendMsg && <p className="text-xs text-brand-sky pt-1 text-center">{resendMsg}</p>}
              </form>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
