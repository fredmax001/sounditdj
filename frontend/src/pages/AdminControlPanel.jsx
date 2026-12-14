import React, { useEffect, useState } from 'react'
import {
  LayoutDashboard,
  Users,
  Disc3,
  Music,
  ListMusic,
  CreditCard,
  Bell,
  Settings,
  ScrollText,
  LockKeyhole,
  ShieldCheck,
  ArrowRight,
  LogOut,
  AlertCircle,
} from 'lucide-react'
import toast from 'react-hot-toast'

import useAdminStore from '@store/adminStore'
import { StatusBadge } from './admin/AdminUiPrimitives'
import AdminOverviewSection from './admin/AdminOverviewSection'
import AdminUsersSection from './admin/AdminUsersSection'
import AdminDjsMixesSection from './admin/AdminDjsMixesSection'
import AdminLibraryJobsSection from './admin/AdminLibraryJobsSection'
import AdminPlaylistsDevicesSection from './admin/AdminPlaylistsDevicesSection'
import AdminBillingStorageSection from './admin/AdminBillingStorageSection'
import AdminCommsSettingsAuditSection from './admin/AdminCommsSettingsAuditSection'

function AdminAuthView() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')

  const {
    login,
    verifyTwoFactor,
    clearChallenge,
    challengeMeta,
    isLoading,
    error,
  } = useAdminStore()

  const handleLogin = async (e) => {
    e.preventDefault()
    try {
      const res = await login({ email: email.trim(), password })
      if (!res?.requiresTwoFactor) {
        toast.success('Signed into Sound It DJ Admin Control Centre')
      } else {
        toast('Password verified. Enter your authenticator code.')
      }
    } catch (err) {
      toast.error(err.message || 'Sign in failed')
    }
  }

  const handleVerify = async (e) => {
    e.preventDefault()
    try {
      await verifyTwoFactor({ code })
      toast.success('Admin session unlocked')
    } catch (err) {
      toast.error(err.message || 'Verification failed')
    }
  }

  return (
    <div className="min-h-screen bg-background-primary text-text-primary flex flex-col justify-center items-center p-6 font-sans">
      <div className="w-full max-w-md space-y-6">
        <div className="text-center space-y-3">
          <img src="/logo.png?v=2" alt="Sound It DJ" className="h-10 w-auto mx-auto object-contain" />
          <div>
            <StatusBadge tone="gold">Enterprise Admin Control Centre</StatusBadge>
          </div>
          <h1 className="text-2xl font-bold text-text-primary">
            {challengeMeta ? 'Verify Two-Factor Code' : 'Administrator Sign In'}
          </h1>
          <p className="text-xs font-light text-text-secondary">
            Role-based access to Sound It DJ users, libraries, subscriptions, support, and infrastructure.
          </p>
        </div>

        <div className="bg-background-secondary border border-border rounded-2xl p-7 shadow-2xl">
          {challengeMeta ? (
            <form onSubmit={handleVerify} className="space-y-4">
              <div className="p-3.5 rounded-xl bg-background-primary border border-border text-xs space-y-1">
                <div className="font-bold text-text-primary flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-brand-accent" />
                  <span>{challengeMeta.admin?.name || challengeMeta.admin?.email}</span>
                </div>
                <div className="text-text-muted">
                  Role: {challengeMeta.admin?.roleLabel} · IP: {challengeMeta.ipMonitoring?.currentIp || 'Unknown'}
                </div>
              </div>

              {import.meta.env.DEV && challengeMeta.developmentCode && (
                <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200 font-mono">
                  Dev TOTP Code: {challengeMeta.developmentCode}
                </div>
              )}

              <div>
                <label className="block text-[11px] font-bold uppercase text-text-muted mb-1.5">6-Digit Authenticator Code</label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="000000"
                  className="w-full px-4 py-3 rounded-xl bg-background-primary border border-border font-mono text-xl tracking-[0.4em] text-center text-text-primary focus:outline-none focus:border-brand-accent"
                />
              </div>

              {error && (
                <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-300 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3 pt-1">
                <button
                  type="button"
                  onClick={clearChallenge}
                  className="py-2.5 rounded-xl bg-background-primary border border-border text-xs font-semibold text-text-secondary hover:text-text-primary"
                >
                  Back
                </button>
                <button
                  type="submit"
                  disabled={isLoading || code.length !== 6}
                  className="py-2.5 rounded-xl bg-brand-accent text-brand-primary text-xs font-bold disabled:opacity-50"
                >
                  {isLoading ? 'Verifying...' : 'Unlock Control Centre'}
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label className="block text-[11px] font-bold uppercase text-text-muted mb-1.5">Admin Email</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Administrator email"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-background-primary border border-border text-sm text-text-primary focus:outline-none focus:border-brand-accent"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase text-text-muted mb-1.5">Password</label>
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter admin password"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-background-primary border border-border text-sm text-text-primary focus:outline-none focus:border-brand-accent"
                />
              </div>

              {error && (
                <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-300 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={isLoading}
                className="w-full py-3 rounded-xl bg-brand-accent text-brand-primary font-bold text-sm flex items-center justify-center gap-2 hover:opacity-95 disabled:opacity-50"
              >
                <LockKeyhole className="w-4 h-4" />
                <span>{isLoading ? 'Signing in...' : 'Sign In'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  )
}

function AdminDashboardShell() {
  const [activeSection, setActiveSection] = useState('overview')

  const {
    admin,
    dashboard,
    range,
    settings,
    isRefreshing,
    fetchDashboard,
    fetchSettings,
    updateSettings,
    downloadReportCsv,
    logout,
  } = useAdminStore()

  useEffect(() => {
    const onUnauth = () => logout()
    window.addEventListener('admin-unauthorized', onUnauth)
    return () => window.removeEventListener('admin-unauthorized', onUnauth)
  }, [logout])

  useEffect(() => {
    Promise.all([
      fetchDashboard('7d'),
      fetchSettings().catch(() => null),
    ]).catch((err) => {
      toast.error(err.message || 'Failed to load admin control centre')
    })
  }, [fetchDashboard, fetchSettings])

  const perms = new Set(admin?.permissions || [])
  const isSuper = admin?.role === 'super_admin'

  const navItems = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard, allow: isSuper || perms.has('dashboard.read') },
    { id: 'users', label: 'Users', icon: Users, allow: isSuper || perms.has('users.read') },
    { id: 'djs', label: 'DJs & Mixes', icon: Disc3, allow: isSuper || perms.has('djs.read') || perms.has('content.read') },
    { id: 'library', label: 'Library & Jobs', icon: Music, allow: isSuper || perms.has('library.read') || perms.has('jobs.read') },
    { id: 'devices', label: 'Playlists & USB', icon: ListMusic, allow: isSuper || perms.has('devices.read') || perms.has('content.read') },
    { id: 'billing', label: 'Billing & Storage', icon: CreditCard, allow: isSuper || perms.has('billing.read') || perms.has('storage.read') },
    { id: 'comms', label: 'Comms & Support', icon: Bell, allow: isSuper || perms.has('notifications.read') || perms.has('support.read') },
    { id: 'settings', label: 'System & Team', icon: Settings, allow: isSuper || perms.has('settings.read') || perms.has('team.read') },
    { id: 'audit', label: 'Audit Logs', icon: ScrollText, allow: isSuper || perms.has('audit.read') },
  ].filter((item) => item.allow)

  const handleSaveSettings = async (nextSettings) => {
    try {
      await updateSettings(nextSettings)
      toast.success('System configuration saved')
    } catch (err) {
      toast.error(err.message || 'Failed to save system configuration')
    }
  }

  const handleExportCsv = async (type) => {
    try {
      await downloadReportCsv(type)
      toast.success(`Exported ${type} CSV report`)
    } catch (err) {
      toast.error(err.message || 'Failed to export CSV')
    }
  }

  if (!dashboard && isRefreshing) {
    return (
      <div className="min-h-screen bg-background-primary text-text-primary flex items-center justify-center font-sans">
        <div className="text-center space-y-3">
          <img src="/brandmark.png" alt="" className="h-12 w-auto mx-auto animate-pulse" />
          <div className="text-xs font-mono tracking-widest uppercase text-brand-accent">Loading Control Centre...</div>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-background-primary text-text-primary flex flex-col lg:flex-row font-sans">
      <aside className="w-full lg:w-64 bg-background-secondary border-b lg:border-b-0 lg:border-r border-border shrink-0 flex flex-col justify-between p-4 gap-5">
        <div className="space-y-5">
          <div className="flex items-center justify-between px-2 pt-1">
            <img src="/logo.png?v=2" alt="Sound It DJ" className="h-7 w-auto object-contain" />
            <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-brand-accent/15 text-brand-accent">
              Admin
            </span>
          </div>

          <div className="p-3 rounded-xl bg-background-primary border border-border text-xs space-y-1">
            <div className="font-bold text-text-primary truncate">{admin?.name}</div>
            <div className="text-[11px] font-light text-text-secondary truncate">{admin?.email}</div>
            <div className="pt-1">
              <StatusBadge tone="sky">{admin?.roleLabel || admin?.role}</StatusBadge>
            </div>
          </div>

          <nav className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-1 gap-1">
            {navItems.map((item) => {
              const Icon = item.icon
              const active = activeSection === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveSection(item.id)}
                  className={`w-full px-3 py-2.5 rounded-xl text-xs font-semibold flex items-center gap-2.5 transition-colors ${
                    active
                      ? 'bg-brand-accent text-brand-primary font-bold'
                      : 'text-text-secondary hover:bg-background-primary hover:text-text-primary'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </button>
              )
            })}
          </nav>
        </div>

        <button
          type="button"
          onClick={logout}
          className="w-full px-3 py-2.5 rounded-xl bg-background-primary border border-border hover:border-red-400/50 text-xs font-semibold text-text-secondary hover:text-red-300 flex items-center justify-center gap-2"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>Sign Out</span>
        </button>
      </aside>

      <main className="flex-1 min-w-0 p-5 lg:p-8 overflow-y-auto">
        <div className="max-w-7xl mx-auto">
          {activeSection === 'overview' && (
            <AdminOverviewSection
              dashboard={dashboard}
              range={range}
              onRangeChange={(nextRange) => fetchDashboard(nextRange)}
              onRefresh={() => fetchDashboard(range)}
              isRefreshing={isRefreshing}
            />
          )}
          {activeSection === 'users' && <AdminUsersSection admin={admin} onExportCsv={handleExportCsv} />}
          {activeSection === 'djs' && <AdminDjsMixesSection admin={admin} />}
          {activeSection === 'library' && <AdminLibraryJobsSection admin={admin} onExportCsv={handleExportCsv} />}
          {activeSection === 'devices' && <AdminPlaylistsDevicesSection />}
          {activeSection === 'billing' && <AdminBillingStorageSection admin={admin} onExportCsv={handleExportCsv} />}
          {(activeSection === 'comms' || activeSection === 'settings' || activeSection === 'audit') && (
            <AdminCommsSettingsAuditSection
              admin={admin}
              settings={settings}
              onSaveSettings={handleSaveSettings}
              onExportCsv={handleExportCsv}
              initialTab={activeSection === 'comms' ? 'comms' : activeSection === 'audit' ? 'audit' : 'settings'}
            />
          )}
        </div>
      </main>
    </div>
  )
}

export default function AdminControlPanel() {
  const isAuthenticated = useAdminStore((s) => s.isAuthenticated)
  return isAuthenticated ? <AdminDashboardShell /> : <AdminAuthView />
}
