import React, { useCallback, useEffect, useState } from 'react'
import { Search, Download, Eye, ShieldAlert, CheckCircle, Trash2, KeyRound, X, Crown } from 'lucide-react'
import toast from 'react-hot-toast'
import adminApi from '@config/adminAxios'
import { ConfirmModal, EmptyState, PaginationBar, Panel, StatCard, StatusBadge, formatCurrencyCents, formatDateTime, formatNumber } from './AdminUiPrimitives'

export default function AdminUsersSection({ admin, onExportCsv }) {
  const perms = new Set(admin?.permissions || [])
  const isSuper = admin?.role === 'super_admin'

  const [users, setUsers] = useState([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [limit] = useState(20)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [verifiedFilter, setVerifiedFilter] = useState('all')
  const [loading, setLoading] = useState(true)

  const [detailUser, setDetailUser] = useState(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [confirmState, setConfirmState] = useState(null)
  const [busyAction, setBusyAction] = useState(false)

  const loadUsers = useCallback(async () => {
    setLoading(true)
    try {
      const res = await adminApi.get('/api/admin/users', {
        params: {
          page,
          limit,
          search: search.trim() || undefined,
          status: statusFilter,
          verified: verifiedFilter,
        },
      })
      setUsers(res.data?.users || [])
      setTotal(res.data?.total || 0)
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to load users')
    } finally {
      setLoading(false)
    }
  }, [page, limit, search, statusFilter, verifiedFilter])

  useEffect(() => {
    const timer = setTimeout(loadUsers, 180)
    return () => clearTimeout(timer)
  }, [loadUsers])

  const openUserDetail = async (userId) => {
    setDetailLoading(true)
    try {
      const res = await adminApi.get(`/api/admin/users/${userId}`)
      setDetailUser(res.data)
    } catch (err) {
      toast.error(err.response?.data?.error || 'Could not load user profile')
    } finally {
      setDetailLoading(false)
    }
  }

  const executeConfirmedAction = async (note) => {
    if (!confirmState) return
    setBusyAction(true)
    try {
      const { type, user } = confirmState
      if (type === 'suspend') {
        const nextSusp = user.accountStatus !== 'suspended'
        await adminApi.put(`/api/admin/users/${user.id}/suspend`, { suspended: nextSusp, reason: note || undefined })
        toast.success(nextSusp ? 'Account suspended' : 'Account reactivated')
      } else if (type === 'verify') {
        const nextVer = !user.isVerified
        await adminApi.put(`/api/admin/users/${user.id}/verify`, { verified: nextVer })
        toast.success(nextVer ? 'Account verified' : 'Verification removed')
      } else if (type === 'reset') {
        const res = await adminApi.post(`/api/admin/users/${user.id}/reset-password`)
        toast.success(res.data?.message || 'Verification/reset triggered')
      } else if (type === 'lifetime') {
        await adminApi.post(`/api/admin/users/${user.id}/grant-lifetime`, {
          notes: note?.trim() || undefined,
        })
        toast.success(`Lifetime Pro granted to ${user.email}`)
        if (detailUser?.user?.id === user.id) {
          openUserDetail(user.id)
        }
      } else if (type === 'delete') {
        await adminApi.delete(`/api/admin/users/${user.id}`)
        toast.success('User deleted from platform')
        if (detailUser?.user?.id === user.id) setDetailUser(null)
      }
      setConfirmState(null)
      await loadUsers()
    } catch (err) {
      toast.error(err.response?.data?.error || 'Action failed')
    } finally {
      setBusyAction(false)
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-text-primary">User Management</h2>
          <p className="text-xs font-light text-text-secondary mt-0.5">
            Search, audit profiles, verify accounts, manage suspensions, and inspect user activity timelines.
          </p>
        </div>
        {(isSuper || perms.has('reports.export')) && (
          <button
            type="button"
            onClick={() => onExportCsv('users')}
            className="px-3.5 py-2 rounded-lg bg-background-secondary border border-border hover:border-brand-accent text-xs font-semibold text-text-primary flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5 text-brand-accent" />
            <span>Export Users CSV</span>
          </button>
        )}
      </div>

      <Panel>
        <div className="grid sm:grid-cols-4 gap-3 mb-5">
          <div className="sm:col-span-2 relative">
            <Search className="w-4 h-4 text-text-muted absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => { setPage(1); setSearch(e.target.value) }}
              placeholder="Search name, DJ name, email, or user ID..."
              className="w-full pl-9 pr-3 py-2 rounded-lg bg-background-primary border border-border text-xs text-text-primary focus:outline-none focus:border-brand-accent"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => { setPage(1); setStatusFilter(e.target.value) }}
            className="px-3 py-2 rounded-lg bg-background-primary border border-border text-xs text-text-primary focus:outline-none focus:border-brand-accent"
          >
            <option value="all">All Statuses</option>
            <option value="active">Active Only</option>
            <option value="suspended">Suspended Only</option>
          </select>
          <select
            value={verifiedFilter}
            onChange={(e) => { setPage(1); setVerifiedFilter(e.target.value) }}
            className="px-3 py-2 rounded-lg bg-background-primary border border-border text-xs text-text-primary focus:outline-none focus:border-brand-accent"
          >
            <option value="all">All Verification</option>
            <option value="verified">Verified</option>
            <option value="unverified">Unverified</option>
          </select>
        </div>

        {loading ? (
          <div className="py-12 text-center text-xs text-text-secondary">Loading platform accounts...</div>
        ) : users.length === 0 ? (
          <EmptyState title="No matching users" description="No registered accounts match your current search or filter." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-border text-[10px] uppercase tracking-wider text-text-muted">
                  <th className="py-2.5 pr-3">Account</th>
                  <th className="py-2.5 px-3">Tier</th>
                  <th className="py-2.5 px-3">Library</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3">Registered / Last Login</th>
                  <th className="py-2.5 pl-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/50">
                {users.map((u) => (
                  <tr key={u.id} className="hover:bg-background-primary/50">
                    <td className="py-3 pr-3">
                      <div className="font-bold text-text-primary">{u.name}</div>
                      <div className="text-[11px] font-light text-text-secondary">{u.email}</div>
                      {u.djName && <div className="text-[10px] text-brand-sky">DJ: {u.djName}</div>}
                    </td>
                    <td className="py-3 px-3">
                      <StatusBadge tone={u.subscriptionTier === 'free' ? 'neutral' : 'gold'}>
                        {u.subscriptionTier}
                      </StatusBadge>
                    </td>
                    <td className="py-3 px-3 font-mono text-[11px] text-text-secondary">
                      {formatNumber(u.trackCount)} tr · {formatNumber(u.playlistCount)} pl · {formatNumber(u.mixCount)} mix
                    </td>
                    <td className="py-3 px-3 space-y-1">
                      <div>
                        <StatusBadge tone={u.accountStatus === 'suspended' ? 'danger' : 'success'}>
                          {u.accountStatus}
                        </StatusBadge>
                      </div>
                      <div>
                        <StatusBadge tone={u.isVerified ? 'sky' : 'warning'}>
                          {u.isVerified ? 'verified' : 'unverified'}
                        </StatusBadge>
                      </div>
                    </td>
                    <td className="py-3 px-3 font-mono text-[11px] text-text-muted">
                      <div>{formatDateTime(u.registrationDate)}</div>
                      <div className="text-[10px]">{u.lastActiveAt ? `Login: ${formatDateTime(u.lastActiveAt)}` : 'No login recorded'}</div>
                    </td>
                    <td className="py-3 pl-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openUserDetail(u.id)}
                          title="Inspect profile & timeline"
                          className="p-1.5 rounded-lg bg-background-primary border border-border hover:border-brand-sky text-text-secondary hover:text-brand-sky"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        {(isSuper || perms.has('billing.write')) && (
                          <button
                            type="button"
                            onClick={() => setConfirmState({ type: 'lifetime', user: u })}
                            disabled={u.subscriptionTier === 'pro_lifetime'}
                            title={u.subscriptionTier === 'pro_lifetime' ? 'Lifetime Pro already active' : 'Grant Lifetime Pro Subscription'}
                            className={`p-1.5 rounded-lg bg-background-primary border transition-colors ${
                              u.subscriptionTier === 'pro_lifetime'
                                ? 'border-brand-accent/40 text-brand-accent opacity-75 cursor-default'
                                : 'border-border hover:border-brand-accent text-text-secondary hover:text-brand-accent'
                            }`}
                          >
                            <Crown className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {(isSuper || perms.has('users.verify')) && (
                          <button
                            type="button"
                            onClick={() => setConfirmState({ type: 'verify', user: u })}
                            title={u.isVerified ? 'Revoke verification' : 'Verify user account'}
                            className="p-1.5 rounded-lg bg-background-primary border border-border hover:border-emerald-400 text-text-secondary hover:text-emerald-300"
                          >
                            <CheckCircle className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {(isSuper || perms.has('users.reset_password')) && (
                          <button
                            type="button"
                            onClick={() => setConfirmState({ type: 'reset', user: u })}
                            title="Dispatch email verification / reset link"
                            className="p-1.5 rounded-lg bg-background-primary border border-border hover:border-brand-accent text-text-secondary hover:text-brand-accent"
                          >
                            <KeyRound className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {(isSuper || perms.has('users.suspend')) && (
                          <button
                            type="button"
                            onClick={() => setConfirmState({ type: 'suspend', user: u })}
                            title={u.accountStatus === 'suspended' ? 'Reactivate user' : 'Suspend user'}
                            className="p-1.5 rounded-lg bg-background-primary border border-border hover:border-amber-400 text-text-secondary hover:text-amber-300"
                          >
                            <ShieldAlert className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {(isSuper || perms.has('users.delete')) && (
                          <button
                            type="button"
                            onClick={() => setConfirmState({ type: 'delete', user: u })}
                            title="Delete user account"
                            className="p-1.5 rounded-lg bg-background-primary border border-border hover:border-red-400 text-text-secondary hover:text-red-400"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <PaginationBar page={page} limit={limit} total={total} onPageChange={setPage} />
      </Panel>

      {(detailUser || detailLoading) && (
        <div className="fixed inset-0 z-[90] bg-black/75 backdrop-blur-xs flex justify-end">
          <div className="w-full max-w-2xl h-full bg-background-secondary border-l border-border overflow-y-auto p-6 space-y-5">
            <div className="flex items-center justify-between border-b border-border pb-4">
              <div>
                <h3 className="text-lg font-bold text-text-primary">
                  {detailLoading ? 'Loading User Profile...' : detailUser?.user?.name || detailUser?.user?.email}
                </h3>
                {detailUser?.user && (
                  <p className="text-xs font-mono text-text-muted mt-0.5">{detailUser.user.email} · {detailUser.user.id}</p>
                )}
              </div>
              <button type="button" onClick={() => setDetailUser(null)} className="p-1.5 rounded-lg border border-border text-text-muted hover:text-text-primary">
                <X className="w-4 h-4" />
              </button>
            </div>

            {detailUser?.user && (
              <>
                <div className="grid grid-cols-3 gap-3">
                  <StatCard label="Tracks" value={formatNumber(detailUser.stats?.tracks || 0)} />
                  <StatCard label="Playlists" value={formatNumber(detailUser.stats?.playlists || 0)} tone="sky" />
                  <StatCard label="Mixes" value={formatNumber(detailUser.stats?.mixes || 0)} tone="success" />
                </div>

                <div className="p-4 rounded-xl bg-background-primary border border-border space-y-2 text-xs">
                  <div className="font-bold text-text-primary">Account &amp; Sync Summary</div>
                  <div className="grid sm:grid-cols-2 gap-2 text-text-secondary">
                    <div>Status: <span className="text-text-primary font-semibold">{detailUser.user.account_status || 'active'}</span></div>
                    <div>Last IP: <span className="font-mono text-text-primary">{detailUser.user.last_login_ip || 'Unknown'}</span></div>
                    <div>DJ Name: <span className="text-text-primary">{detailUser.user.dj_name || 'Not set'}</span></div>
                    <div>Cloud Sync Rev: <span className="font-mono text-text-primary">{detailUser.syncState?.revision ?? 'None'}</span></div>
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-background-primary border border-border space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-bold text-text-primary">Subscriptions &amp; Transactions</div>
                    {(isSuper || perms.has('billing.write')) && detailUser.user.subscription_tier !== 'pro_lifetime' && (
                      <button
                        type="button"
                        onClick={() => setConfirmState({
                          type: 'lifetime',
                          user: {
                            id: detailUser.user.id,
                            email: detailUser.user.email,
                            subscriptionTier: detailUser.user.subscription_tier,
                          },
                        })}
                        className="px-2.5 py-1 rounded-lg bg-brand-accent text-brand-primary font-bold text-[11px] flex items-center gap-1 hover:opacity-90"
                      >
                        <Crown className="w-3 h-3" />
                        <span>Grant Lifetime Pro</span>
                      </button>
                    )}
                  </div>
                  {(detailUser.subscriptions || []).length === 0 ? (
                    <div className="text-text-muted font-light">Free tier — no paid subscription history.</div>
                  ) : (
                    detailUser.subscriptions.map((s) => (
                      <div key={s.id} className="flex items-center justify-between gap-2 border-b border-border/40 py-1.5">
                        <div>
                          <span className="font-medium text-text-primary">{s.plan_name || s.plan_id}</span>
                          <span className="ml-2 text-[10px] font-mono text-text-muted">
                            {s.billing_cycle === 'lifetime' || (!s.expires_at && s.status === 'active')
                              ? 'Lifetime (Never expires)'
                              : s.expires_at
                                ? `Expires ${formatDateTime(s.expires_at)}`
                                : ''}
                          </span>
                        </div>
                        <StatusBadge tone={s.status === 'active' ? 'success' : 'neutral'}>{s.status}</StatusBadge>
                      </div>
                    ))
                  )}
                  {(detailUser.transactions || []).map((tx) => (
                    <div key={tx.id} className="flex items-center justify-between text-[11px] font-mono text-text-secondary pt-1">
                      <span>{tx.reference || tx.tx_type}</span>
                      <span>{formatCurrencyCents(tx.amount_cents)} ({tx.status})</span>
                    </div>
                  ))}
                </div>

                <div className="p-4 rounded-xl bg-background-primary border border-border space-y-2 text-xs">
                  <div className="font-bold text-text-primary">Admin Audit Timeline</div>
                  {(detailUser.timeline || []).length === 0 ? (
                    <div className="text-text-muted font-light">No administrative operations recorded for this account.</div>
                  ) : (
                    detailUser.timeline.map((ev) => (
                      <div key={ev.id} className="flex items-center justify-between gap-2 py-1 border-b border-border/40 last:border-0">
                        <span className="font-mono text-brand-sky">{ev.action}</span>
                        <span className="text-[11px] font-mono text-text-muted">{formatDateTime(ev.created_at)}</span>
                      </div>
                    ))
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      <ConfirmModal
        isOpen={Boolean(confirmState)}
        busy={busyAction}
        tone={confirmState?.type === 'delete' || (confirmState?.type === 'suspend' && confirmState?.user?.accountStatus !== 'suspended') ? 'danger' : 'gold'}
        title={
          confirmState?.type === 'delete'
            ? 'Delete User Account Permanently'
            : confirmState?.type === 'suspend'
              ? (confirmState.user?.accountStatus === 'suspended' ? 'Reactivate Account' : 'Suspend Account')
              : confirmState?.type === 'reset'
                ? 'Send Email Verification / Reset'
                : confirmState?.type === 'lifetime'
                  ? 'Grant Lifetime Pro Subscription'
                  : 'Update Verification Status'
        }
        message={
          confirmState?.type === 'delete'
            ? `This will permanently delete ${confirmState?.user?.email} and their library database records. This cannot be undone.`
            : confirmState?.type === 'suspend'
              ? `Update access state for ${confirmState?.user?.email}. All changes are recorded in the audit ledger.`
              : confirmState?.type === 'reset'
                ? `Generate a fresh confirmation token and dispatch email to ${confirmState?.user?.email}.`
                : confirmState?.type === 'lifetime'
                  ? `Grant permanent, non-expiring Lifetime Pro access to ${confirmState?.user?.email}. Regular checkout stays monthly/yearly only.`
                  : `Toggle verified account status for ${confirmState?.user?.email}.`
        }
        requireInput={(confirmState?.type === 'suspend' && confirmState?.user?.accountStatus !== 'suspended') || confirmState?.type === 'lifetime'}
        inputLabel={confirmState?.type === 'lifetime' ? 'Grant Note (Optional)' : 'Suspension Reason'}
        inputPlaceholder={confirmState?.type === 'lifetime' ? 'VIP / Partner / Comp access' : 'Policy / billing / security note'}
        confirmLabel={
          confirmState?.type === 'delete'
            ? 'Delete Account'
            : confirmState?.type === 'lifetime'
              ? 'Grant Lifetime'
              : 'Confirm'
        }
        onCancel={() => setConfirmState(null)}
        onConfirm={executeConfirmedAction}
      />
    </div>
  )
}
