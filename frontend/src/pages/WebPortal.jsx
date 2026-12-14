import React, { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { Cloud, CreditCard, Download, LogOut, Music, User, ListMusic, ArrowLeft, CheckCircle2, RefreshCw } from 'lucide-react'
import toast from 'react-hot-toast'
import useAuthStore from '@store/authStore'
import useSettingsStore from '@store/settingsStore'
import PayPalSubscribeWidget from '@components/PayPalSubscribeWidget'
import { SubscriptionBadge } from '@components/SubscriptionGate'
import axios from '../config/axios.js'

export default function WebPortal() {
  const navigate = useNavigate()
  const location = useLocation()
  const { user, isCloudConnected, entitlement, refreshEntitlement, logout } = useAuthStore()
  const { settings, fetchSettings, saveAccount, exportBackup } = useSettingsStore()

  const [cloudStats, setCloudStats] = useState({ tracks: 0, playlists: 0, lastSyncedAt: null })
  const [billingTransactions, setBillingTransactions] = useState([])
  const [editing, setEditing] = useState(false)
  const [form, setForm] = useState({ name: '', djName: '', bio: '' })

  useEffect(() => {
    if (!isCloudConnected) return
    fetchSettings()
    refreshEntitlement?.()
    axios.get('/api/billing/status').then((r) => {
      if (Array.isArray(r.data?.transactions)) {
        setBillingTransactions(r.data.transactions)
      }
    }).catch(() => {})
    axios.get('/api/sync/status').then((r) => {
      if (r.data) {
        setCloudStats({
          tracks: r.data.tracksCount || 0,
          playlists: r.data.playlistsCount || 0,
          lastSyncedAt: r.data.lastSyncedAt || null,
        })
      }
    }).catch(() => {})
  }, [isCloudConnected, fetchSettings, refreshEntitlement])

  useEffect(() => {
    if (location.hash === '#billing') {
      const el = document.getElementById('billing')
      if (el) setTimeout(() => el.scrollIntoView({ behavior: 'smooth' }), 60)
    }
  }, [location.hash])

  const displayAccount = {
    name: user?.name || settings?.account?.name || '',
    email: user?.email || settings?.account?.email || '',
    djName: user?.djName || user?.dj_name || settings?.account?.djName || '',
    bio: user?.bio || settings?.account?.bio || '',
  }

  const handleSave = async (e) => {
    e.preventDefault()
    try {
      await saveAccount(form)
      setEditing(false)
      toast.success('Profile updated')
    } catch (err) {
      toast.error(err?.response?.data?.error || 'Could not save profile')
    }
  }

  const handleDownloadBackup = async () => {
    try {
      const backup = await exportBackup()
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `sounditdj-cloud-backup-${new Date().toISOString().slice(0, 10)}.json`
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      setTimeout(() => URL.revokeObjectURL(url), 5000)
      toast.success('Cloud backup downloaded')
    } catch {
      toast.error('Could not export cloud backup')
    }
  }

  return (
    <div className="min-h-screen bg-background-primary text-text-primary">
      <nav className="border-b border-border bg-background-secondary/80 backdrop-blur-md">
        <div className="max-w-5xl mx-auto px-6 h-16 flex items-center justify-between">
          <Link to="/" className="flex items-center gap-2.5 text-xs text-text-secondary hover:text-brand-accent">
            <ArrowLeft className="w-4 h-4" />
            <img src="./logo.png?v=2" alt="Sound It DJ" className="h-7 w-auto object-contain" />
          </Link>
          <div className="flex items-center gap-4">
            <span className="text-xs text-emerald-300 flex items-center gap-1.5 font-semibold">
              <CheckCircle2 className="w-3.5 h-3.5" /> {displayAccount.email}
            </span>
            <button
              onClick={async () => {
                await logout()
                navigate('/', { replace: true })
              }}
              className="px-3 py-1.5 rounded-lg border border-border text-xs font-semibold text-text-secondary hover:text-text-primary flex items-center gap-1.5"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      </nav>

      <div className="max-w-5xl mx-auto px-6 py-10 space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-text-primary">Welcome, {displayAccount.name || 'DJ'}</h1>
          <p className="text-sm font-light text-text-secondary mt-1">
            Manage your Sound It DJ Cloud profile, synced collection snapshots, and desktop installers.
          </p>
        </div>

        <div className="grid md:grid-cols-2 gap-6">
          <div className="bg-background-secondary border border-border rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <User className="w-5 h-5 text-brand-accent" />
                <h2 className="text-sm font-bold uppercase tracking-wider">DJ Profile</h2>
              </div>
              <button
                onClick={() => {
                  setForm({ name: displayAccount.name, djName: displayAccount.djName, bio: displayAccount.bio })
                  setEditing((v) => !v)
                }}
                className="text-xs text-brand-accent font-semibold hover:underline"
              >
                {editing ? 'Cancel' : 'Edit'}
              </button>
            </div>

            {editing ? (
              <form onSubmit={handleSave} className="space-y-3">
                <input
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="Full Name"
                  required
                  maxLength={80}
                  className="w-full px-3 py-2 bg-background-primary border border-border rounded-lg text-xs"
                />
                <input
                  value={form.djName}
                  onChange={(e) => setForm({ ...form, djName: e.target.value })}
                  placeholder="DJ Name"
                  maxLength={80}
                  className="w-full px-3 py-2 bg-background-primary border border-border rounded-lg text-xs"
                />
                <input
                  value={form.bio}
                  onChange={(e) => setForm({ ...form, bio: e.target.value })}
                  placeholder="Bio"
                  maxLength={300}
                  className="w-full px-3 py-2 bg-background-primary border border-border rounded-lg text-xs"
                />
                <button type="submit" className="px-4 py-2 bg-brand-accent text-brand-primary rounded-lg text-xs font-bold">
                  Save Changes
                </button>
              </form>
            ) : (
              <div className="space-y-2.5 text-xs">
                <div className="flex justify-between"><span className="text-text-secondary font-light">Name</span><span className="font-semibold">{displayAccount.name}</span></div>
                <div className="flex justify-between"><span className="text-text-secondary font-light">Email</span><span>{displayAccount.email}</span></div>
                <div className="flex justify-between"><span className="text-text-secondary font-light">DJ Name</span><span>{displayAccount.djName || 'Not set'}</span></div>
                {displayAccount.bio && <div className="flex justify-between"><span className="text-text-secondary font-light">Bio</span><span className="text-text-secondary">{displayAccount.bio}</span></div>}
              </div>
            )}
          </div>

          <div className="bg-background-secondary border border-border rounded-2xl p-6 space-y-4">
            <div className="flex items-center gap-2.5">
              <Cloud className="w-5 h-5 text-brand-sky" />
              <h2 className="text-sm font-bold uppercase tracking-wider">Cloud Library</h2>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="bg-background-primary border border-border rounded-xl p-3">
                <div className="text-xs font-light text-text-muted flex items-center gap-1"><Music className="w-3.5 h-3.5" /> Tracks</div>
                <div className="text-xl font-bold tabular-nums mt-1">{cloudStats.tracks}</div>
              </div>
              <div className="bg-background-primary border border-border rounded-xl p-3">
                <div className="text-xs font-light text-text-muted flex items-center gap-1"><ListMusic className="w-3.5 h-3.5" /> Playlists</div>
                <div className="text-xl font-bold tabular-nums mt-1">{cloudStats.playlists}</div>
              </div>
            </div>
            <button
              onClick={handleDownloadBackup}
              className="w-full py-2.5 rounded-xl bg-brand-accent text-brand-primary font-bold text-xs flex items-center justify-center gap-2"
            >
              <Download className="w-4 h-4" />
              <span>Download Cloud Backup (.json)</span>
            </button>
          </div>
        </div>

        {/* Subscription & PayPal Billing Section */}
        <section id="billing" className="bg-background-secondary border border-border rounded-2xl p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <CreditCard className="w-5 h-5 text-brand-accent" />
              <div>
                <h2 className="text-sm font-bold uppercase tracking-wider">Subscription &amp; Billing</h2>
                <p className="text-xs text-text-secondary">
                  {entitlement?.isTrial
                    ? `14-Day Free Trial active (${entitlement.trialDaysRemaining ?? entitlement.daysRemaining ?? 0} day${(entitlement.trialDaysRemaining ?? entitlement.daysRemaining ?? 0) === 1 ? '' : 's'} remaining)`
                    : entitlement?.allowed
                      ? `${entitlement.planCode === 'pro_yearly' ? 'Pro Yearly ($79/yr)' : 'Pro Monthly ($7.90/mo)'} • Active`
                      : 'Free Library Mode — subscribe to unlock Export, Converter & all DJ Tools'}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <SubscriptionBadge />
              <button
                type="button"
                onClick={() => refreshEntitlement?.()}
                className="p-2 rounded-lg border border-border hover:border-brand-accent text-text-secondary hover:text-text-primary transition-colors"
                title="Refresh subscription status"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <PayPalSubscribeWidget
            onActivated={() => {
              axios.get('/api/billing/status').then((r) => {
                if (Array.isArray(r.data?.transactions)) setBillingTransactions(r.data.transactions)
              }).catch(() => {})
            }}
          />

          {billingTransactions.length > 0 && (
            <div className="pt-4 border-t border-border space-y-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-text-secondary">Recent Billing History</h3>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead>
                    <tr className="text-text-muted border-b border-border">
                      <th className="py-2 pr-4">Date</th>
                      <th className="py-2 pr-4">Plan</th>
                      <th className="py-2 pr-4">Amount</th>
                      <th className="py-2 pr-4">Provider</th>
                      <th className="py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {billingTransactions.map((tx) => (
                      <tr key={tx.id} className="border-b border-border/50">
                        <td className="py-2 pr-4 text-text-secondary">{(tx.created_at || '').slice(0, 10)}</td>
                        <td className="py-2 pr-4 font-medium">{tx.notes || tx.reference || tx.tx_type}</td>
                        <td className="py-2 pr-4 tabular-nums">${((Number(tx.amount_cents) || 0) / 100).toFixed(2)} {tx.currency}</td>
                        <td className="py-2 pr-4 uppercase text-text-secondary">{tx.provider || 'paypal'}</td>
                        <td className="py-2 text-emerald-400 font-semibold">{tx.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  )
}
