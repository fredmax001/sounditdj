import React, { useEffect, useState } from 'react'
import { Disc3, Mail, Lock, User, LogIn, UserPlus, AlertCircle, ArrowLeft, ArrowRight, ExternalLink, CheckCircle2 } from 'lucide-react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import toast from 'react-hot-toast'
import useAuthStore from '@store/authStore'
import SignInScreen from '../ui/screens/SignInScreen'
import DesktopHandoffCard from '@components/DesktopHandoffCard'

const Auth = ({ initialMode = null }) => {
  const isDesktop = Boolean(window.electronAPI?.isElectron)
  if (isDesktop) {
    return <SignInScreen />
  }
  const navigate = useNavigate()
  const location = useLocation()
  const [searchParams] = useSearchParams()

  const resolvedInitial = initialMode ||
    (location.pathname === '/signup' || searchParams.get('mode') === 'signup' ? 'register' : 'login')

  const [mode, setMode] = useState(resolvedInitial === 'signup' ? 'register' : resolvedInitial)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [pendingVerificationEmail, setPendingVerificationEmail] = useState('')
  const [unverifiedLoginEmail, setUnverifiedLoginEmail] = useState('')
  const [resending, setResending] = useState(false)
  const [showDesktopHandoff, setShowDesktopHandoff] = useState(false)

  const { login, register, resendVerification, isCloudConnected, user, isLoading, error, clearError } = useAuthStore()
  const isDesktopCallback = searchParams.get('desktop_callback') === '1' || searchParams.get('callback') === 'desktop'

  useEffect(() => {
    if (!isDesktop && isDesktopCallback && isCloudConnected && user?.id && user.id !== 'local-offline') {
      setShowDesktopHandoff(true)
    }
  }, [isDesktop, isDesktopCallback, isCloudConnected, user])

  useEffect(() => {
    if (isDesktop) {
      setMode('login')
      return
    }
    if (initialMode) {
      setMode(initialMode === 'signup' ? 'register' : initialMode)
    }
  }, [initialMode, isDesktop])

  const openWebSignup = () => {
    const targetUrl = 'https://sounditdj.cloud/signup'
    if (window.electronAPI?.openExternal) {
      window.electronAPI.openExternal(targetUrl)
    } else {
      window.open(targetUrl, '_blank', 'noopener,noreferrer')
    }
  }

  const handleResendVerification = async (targetEmail) => {
    const clean = String(targetEmail || email).trim()
    if (!clean) return
    setResending(true)
    try {
      const res = await resendVerification(clean)
      toast.success(res?.message || 'Confirmation email sent! Check your inbox.')
    } catch (err) {
      toast.error(err?.response?.data?.error || err?.message || 'Failed to resend confirmation email')
    } finally {
      setResending(false)
    }
  }

  const handleSubmit = async (event) => {
    event.preventDefault()
    clearError()
    setUnverifiedLoginEmail('')

    try {
      if (!isDesktop && mode === 'register') {
        const result = await register({ name: name.trim(), email: email.trim(), password })
        if (result?.requiresVerification) {
          setPendingVerificationEmail(email.trim())
          toast.success(result.message || 'Check your email to confirm your account!')
          return
        }
        toast.success('Account created successfully!')
      } else {
        await login({ email: email.trim(), password })
        toast.success('Welcome back to Sound It DJ!')
      }

      const fallback = isDesktop ? '/' : '/dashboard'
      if (!isDesktop && isDesktopCallback) {
        setShowDesktopHandoff(true)
        return
      }
      const from = location.state?.from && location.state.from !== '/auth' ? location.state.from : fallback
      navigate(from, { replace: true })
    } catch (submitError) {
      if (submitError?.requiresVerification) {
        setUnverifiedLoginEmail(submitError.email || email.trim())
      }
      toast.error(submitError.message || 'Authentication failed')
    }
  }

  return (
    <div className="min-h-screen bg-background-primary text-text-primary flex flex-col justify-center items-center p-6 relative overflow-hidden">
      <div className="w-full max-w-md space-y-6 relative z-10">
        {!isDesktop && (
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-xs text-text-secondary hover:text-brand-accent transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Sound It DJ Website</span>
          </Link>
        )}

        <div className="bg-background-secondary border border-border rounded-2xl p-8 shadow-2xl">
          <div className="text-center mb-7">
            <img src="./logo.png?v=2" alt="Sound It DJ" className="h-9 w-auto mx-auto mb-3 object-contain" />
            <h1 className="text-lg font-bold text-text-primary">
              {pendingVerificationEmail
                ? 'Confirm Your Email'
                : isDesktop
                  ? 'Sign In to Open Sound It DJ'
                  : mode === 'register'
                    ? 'Create Account • 14 Days Free'
                    : 'Sign In to Sound It DJ Cloud'}
            </h1>
            <p className="text-xs font-light text-text-secondary mt-1">
              {isDesktop
                ? 'Sign in with your verified sounditdj.cloud account to launch your DJ library.'
                : mode === 'register'
                  ? 'New accounts include a 14-day free trial of Export, Converter & Pro Tools. Then $7.90/mo or $79/yr.'
                  : 'Sync playlists, cue points, track discovery, and cloud backups across your devices.'}
            </p>
          </div>

          {showDesktopHandoff ? (
            <div className="space-y-4">
              <DesktopHandoffCard purpose="login" autoMint autoLaunch />
              <Link
                to="/dashboard"
                className="block w-full py-2.5 rounded-xl bg-background-primary border border-border hover:border-brand-accent text-xs font-bold text-text-primary text-center transition-colors"
              >
                Continue to Website Dashboard ({user?.email || email})
              </Link>
            </div>
          ) : pendingVerificationEmail ? (
            <div className="space-y-4 text-center">
              <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 space-y-2">
                <CheckCircle2 className="w-8 h-8 text-emerald-400 mx-auto" />
                <p className="text-xs text-text-primary font-semibold">
                  Confirmation email sent to <span className="text-brand-accent">{pendingVerificationEmail}</span>
                </p>
                <p className="text-xs font-light text-text-secondary leading-relaxed">
                  Click the link inside your confirmation email to activate your account and receive your welcome message.
                </p>
              </div>

              <button
                type="button"
                disabled={resending}
                onClick={() => handleResendVerification(pendingVerificationEmail)}
                className="w-full py-2.5 rounded-xl bg-background-primary border border-border hover:border-brand-accent text-xs font-bold text-text-primary disabled:opacity-60"
              >
                {resending ? 'Sending...' : 'Resend Confirmation Email'}
              </button>

              <button
                type="button"
                onClick={() => {
                  setPendingVerificationEmail('')
                  setMode('login')
                }}
                className="text-xs text-brand-sky hover:underline font-semibold"
              >
                Already confirmed? Back to Sign In
              </button>
            </div>
          ) : (
            <>
              {!isDesktop && (
                <div className="grid grid-cols-2 gap-1.5 p-1 bg-background-primary border border-border rounded-xl mb-6">
                  <button
                    type="button"
                    onClick={() => {
                      setMode('login')
                      setUnverifiedLoginEmail('')
                      clearError()
                    }}
                    className={`py-2.5 rounded-lg text-xs font-bold transition-colors ${
                      mode === 'login'
                        ? 'bg-brand-accent text-brand-primary'
                        : 'text-text-secondary hover:text-text-primary'
                    }`}
                  >
                    Sign In
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMode('register')
                      setUnverifiedLoginEmail('')
                      clearError()
                    }}
                    className={`py-2.5 rounded-lg text-xs font-bold transition-colors ${
                      mode === 'register'
                        ? 'bg-brand-accent text-brand-primary'
                        : 'text-text-secondary hover:text-text-primary'
                    }`}
                  >
                    Create Account
                  </button>
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-4">
                {!isDesktop && mode === 'register' && (
                  <div className="relative">
                    <User className="w-4 h-4 text-brand-accent absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      required
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                      placeholder="DJ / Display Name"
                      className="w-full pl-10 pr-4 py-3 bg-background-primary border border-border rounded-xl text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus:border-brand-accent"
                    />
                  </div>
                )}

                <div className="relative">
                  <Mail className="w-4 h-4 text-brand-accent absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    placeholder="Email address"
                    className="w-full pl-10 pr-4 py-3 bg-background-primary border border-border rounded-xl text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus:border-brand-accent"
                  />
                </div>

                <div className="relative">
                  <Lock className="w-4 h-4 text-brand-accent absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    placeholder="Password (min 8 characters)"
                    className="w-full pl-10 pr-4 py-3 bg-background-primary border border-border rounded-xl text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus:border-brand-accent"
                  />
                </div>

                {error && (
                  <div className="space-y-2 text-xs text-red-300 bg-red-500/10 border border-red-500/30 rounded-xl px-3.5 py-2.5">
                    <div className="flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                      <span>{error}</span>
                    </div>
                    {unverifiedLoginEmail && (
                      <button
                        type="button"
                        disabled={resending}
                        onClick={() => handleResendVerification(unverifiedLoginEmail)}
                        className="text-brand-accent hover:underline font-bold text-left"
                      >
                        {resending ? 'Sending confirmation link...' : 'Resend confirmation email'}
                      </button>
                    )}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={isLoading}
                  className="w-full py-3 rounded-xl bg-brand-accent text-brand-primary font-bold text-sm hover:opacity-95 transition-opacity disabled:opacity-60 flex items-center justify-center gap-2"
                >
                  {isLoading ? (
                    <>
                      <Disc3 className="w-4 h-4 animate-spin" />
                      <span>Please wait...</span>
                    </>
                  ) : (
                    <>
                      {!isDesktop && mode === 'register' ? <UserPlus className="w-4 h-4" /> : <LogIn className="w-4 h-4" />}
                      <span>{!isDesktop && mode === 'register' ? 'Create Account (14-Day Free Trial)' : 'Sign In'}</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              </form>

              {isDesktop && (
                <div className="mt-6 pt-5 border-t border-border text-center space-y-2.5">
                  <p className="text-xs font-light text-text-secondary">
                    New accounts are created on our website and confirmed by email before signing in here.
                  </p>
                  <button
                    type="button"
                    onClick={openWebSignup}
                    className="w-full py-2.5 rounded-xl bg-background-primary border border-border hover:border-brand-sky text-xs font-bold text-brand-sky flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <span>Create Account on sounditdj.cloud</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </>
          )}
        </div>

        <p className="text-center text-text-muted text-xs font-light">
          Sound It DJ Desktop &amp; Cloud Platform
        </p>
      </div>
    </div>
  )
}

export default Auth
