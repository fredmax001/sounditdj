import React, { useCallback, useEffect, useState } from 'react'
import { CreditCard, DollarSign, HardDrive, Cloud, Download, PlusCircle } from 'lucide-react'
import toast from 'react-hot-toast'
import adminApi from '@config/adminAxios'
import { EmptyState, Panel, StatCard, StatusBadge, formatCurrencyCents, formatDateTime, formatNumber } from './AdminUiPrimitives'

export default function AdminBillingStorageSection({ admin, onExportCsv }) {
  const perms = new Set(admin?.permissions || [])
  const isSuper = admin?.role === 'super_admin'

  const [subTab, setSubTab] = useState('billing')
  const [billing, setBilling] = useState({ plans: [], counts: {}, revenue: {}, transactions: [] })
  const [subscriptions, setSubscriptions] = useState([])
  const [storage, setStorage] = useState(null)

  const [assignForm, setAssignForm] = useState({
    userId: '',
    planCode: 'pro_monthly',
    status: 'active',
    lifetime: false,
    txType: 'adjustment',
    amountDollars: '7.90',
    notes: '',
  })
  const [submitting, setSubmitting] = useState(false)

  const loadBilling = useCallback(async () => {
    try {
      const [ov, subs] = await Promise.all([
        adminApi.get('/api/admin/billing/overview'),
        adminApi.get('/api/admin/billing/subscriptions'),
      ])
      setBilling(ov.data || { plans: [], counts: {}, revenue: {}, transactions: [] })
      setSubscriptions(subs.data?.subscriptions || [])
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to load billing data')
    }
  }, [])

  const loadStorage = useCallback(async () => {
    try {
      const res = await adminApi.get('/api/admin/storage')
      setStorage(res.data)
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to load storage metrics')
    }
  }, [])

  useEffect(() => {
    if (subTab === 'billing') loadBilling()
    else loadStorage()
  }, [subTab, loadBilling, loadStorage])

  const handleAssignSubscription = async (e) => {
    e.preventDefault()
    setSubmitting(true)
    try {
      const cents = Math.round(Number(assignForm.amountDollars || 0) * 100)
      await adminApi.post('/api/admin/billing/subscriptions', {
        userId: assignForm.userId.trim(),
        planCode: assignForm.planCode,
        status: assignForm.status,
        lifetime: Boolean(assignForm.lifetime || assignForm.planCode === 'pro_lifetime'),
        txType: assignForm.txType,
        amountCents: Number.isFinite(cents) ? cents : 0,
        notes: assignForm.notes.trim() || undefined,
      })
      toast.success('Subscription and transaction ledger updated')
      setAssignForm((f) => ({ ...f, userId: '', notes: '', lifetime: false }))
      await loadBilling()
    } catch (err) {
      toast.error(err.response?.data?.error || 'Subscription adjustment failed')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-text-primary">Subscriptions, Billing &amp; Storage</h2>
          <p className="text-xs font-light text-text-secondary mt-0.5">
            Plan management, audited transaction ledger (no raw card data stored), and cloud storage consumption.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {(isSuper || perms.has('reports.export')) && (
            <button
              type="button"
              onClick={() => onExportCsv('transactions')}
              className="px-3 py-1.5 rounded-lg bg-background-secondary border border-border hover:border-brand-accent text-xs font-semibold flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5 text-brand-accent" />
              <span>Transactions CSV</span>
            </button>
          )}
          <div className="flex bg-background-secondary border border-border rounded-lg p-0.5">
            <button
              type="button"
              onClick={() => setSubTab('billing')}
              className={`px-3.5 py-1.5 rounded-md text-xs font-bold ${subTab === 'billing' ? 'bg-brand-accent text-brand-primary' : 'text-text-secondary'}`}
            >
              Billing &amp; Plans
            </button>
            <button
              type="button"
              onClick={() => setSubTab('storage')}
              className={`px-3.5 py-1.5 rounded-md text-xs font-bold ${subTab === 'storage' ? 'bg-brand-accent text-brand-primary' : 'text-text-secondary'}`}
            >
              Storage &amp; Cloud
            </button>
          </div>
        </div>
      </div>

      {subTab === 'billing' ? (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <StatCard label="Net Revenue" value={formatCurrencyCents(billing.revenue?.netCents || 0)} hint={`Refunds: ${formatCurrencyCents(billing.revenue?.refundCents || 0)}`} icon={DollarSign} tone="success" />
            <StatCard label="Active Paid" value={formatNumber(billing.counts?.active || 0)} hint={`${billing.counts?.trial || 0} trials`} icon={CreditCard} tone="gold" />
            <StatCard label="Expired / Cancelled" value={formatNumber((billing.counts?.expired || 0) + (billing.counts?.cancelled || 0))} tone="warning" />
            <StatCard label="Failed Payments" value={formatNumber(billing.revenue?.failedPayments || 0)} tone={billing.revenue?.failedPayments > 0 ? 'danger' : 'sky'} />
          </div>

          <div className="grid gap-5 lg:grid-cols-3">
            <Panel title="Configured Plans" className="lg:col-span-1">
              <div className="space-y-3">
                {(billing.plans || []).map((plan) => (
                  <div key={plan.id} className="p-3.5 rounded-xl bg-background-primary border border-border space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-text-primary">{plan.name}</span>
                      <span className="text-xs font-mono font-bold text-brand-accent">
                        {formatCurrencyCents(plan.price_cents)}/{plan.billing_interval}
                      </span>
                    </div>
                    <div className="text-[11px] font-mono text-text-muted">Code: {plan.code} · {Math.round(plan.storage_quota_mb / 1024)} GB quota</div>
                  </div>
                ))}
              </div>
            </Panel>

            {(isSuper || perms.has('billing.write')) && (
              <Panel title="Manual Subscription Adjustment" subtitle="Every change writes an immutable transaction & audit record" className="lg:col-span-2">
                <form onSubmit={handleAssignSubscription} className="grid sm:grid-cols-2 gap-3 text-xs">
                  <input
                    type="text"
                    required
                    value={assignForm.userId}
                    onChange={(e) => setAssignForm({ ...assignForm, userId: e.target.value })}
                    placeholder="User UUID (copy from Users tab)"
                    className="sm:col-span-2 px-3 py-2 rounded-lg bg-background-primary border border-border text-text-primary font-mono focus:outline-none focus:border-brand-accent"
                  />
                  <select
                    value={assignForm.planCode}
                    onChange={(e) => {
                      const nextCode = e.target.value
                      const isLt = nextCode === 'pro_lifetime'
                      const selected = (billing.plans || []).find((p) => p.code === nextCode)
                      setAssignForm((f) => ({
                        ...f,
                        planCode: nextCode,
                        status: isLt ? 'active' : f.status,
                        lifetime: isLt,
                        txType: isLt ? 'adjustment' : f.txType,
                        amountDollars: selected ? ((Number(selected.price_cents || 0)) / 100).toFixed(2) : f.amountDollars,
                      }))
                    }}
                    className="px-3 py-2 rounded-lg bg-background-primary border border-border text-text-primary"
                  >
                    {(billing.plans || []).map((p) => (
                      <option key={p.code} value={p.code}>{p.name} ({p.code})</option>
                    ))}
                    {!(billing.plans || []).some((p) => p.code === 'pro_lifetime') && (
                      <option value="pro_lifetime">Pro DJ Lifetime (pro_lifetime)</option>
                    )}
                  </select>
                  <select
                    value={assignForm.status}
                    onChange={(e) => setAssignForm({ ...assignForm, status: e.target.value })}
                    className="px-3 py-2 rounded-lg bg-background-primary border border-border text-text-primary"
                  >
                    <option value="active">Active</option>
                    <option value="trial">Trial</option>
                    <option value="expired">Expired</option>
                    <option value="cancelled">Cancelled</option>
                  </select>
                  <select
                    value={assignForm.txType}
                    onChange={(e) => setAssignForm({ ...assignForm, txType: e.target.value })}
                    className="px-3 py-2 rounded-lg bg-background-primary border border-border text-text-primary"
                  >
                    <option value="adjustment">Adjustment</option>
                    <option value="charge">Manual Charge</option>
                    <option value="refund">Refund</option>
                  </select>
                  <input
                    type="number"
                    step="0.01"
                    value={assignForm.amountDollars}
                    onChange={(e) => setAssignForm({ ...assignForm, amountDollars: e.target.value })}
                    placeholder="Amount USD"
                    className="px-3 py-2 rounded-lg bg-background-primary border border-border text-text-primary font-mono"
                  />
                  <input
                    type="text"
                    value={assignForm.notes}
                    onChange={(e) => setAssignForm({ ...assignForm, notes: e.target.value })}
                    placeholder="Reason / invoice note"
                    className="sm:col-span-2 px-3 py-2 rounded-lg bg-background-primary border border-border text-text-primary"
                  />
                  <label className="sm:col-span-2 flex items-center gap-2 text-xs text-text-secondary cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={assignForm.lifetime || assignForm.planCode === 'pro_lifetime'}
                      onChange={(e) => {
                        const checked = e.target.checked
                        setAssignForm((f) => ({
                          ...f,
                          lifetime: checked,
                          planCode: checked ? 'pro_lifetime' : f.planCode,
                          status: checked ? 'active' : f.status,
                          amountDollars: checked ? '0.00' : f.amountDollars,
                        }))
                      }}
                      className="rounded border-border accent-[#E6C78A]"
                    />
                    <span>Permanent Lifetime Access (No expiration date — admin grant only)</span>
                  </label>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="sm:col-span-2 py-2.5 rounded-lg bg-brand-accent text-brand-primary font-bold flex items-center justify-center gap-1.5 hover:opacity-90 disabled:opacity-50"
                  >
                    <PlusCircle className="w-4 h-4" />
                    <span>{submitting ? 'Recording...' : 'Apply Subscription & Log Entry'}</span>
                  </button>
                </form>
              </Panel>
            )}
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            <Panel title="Active & Historical Subscriptions">
              {subscriptions.length === 0 ? (
                <EmptyState title="No subscription assignments yet" />
              ) : (
                <div className="space-y-2 text-xs">
                  {subscriptions.map((s) => (
                    <div key={s.id} className="flex items-center justify-between px-3.5 py-2.5 rounded-lg bg-background-primary border border-border">
                      <div>
                        <div className="font-bold text-text-primary">{s.user_email || s.user_id}</div>
                        <div className="text-[11px] text-text-muted">
                          {s.plan_name} · {s.billing_cycle === 'lifetime' || (!s.expires_at && s.status === 'active') ? 'Lifetime (Never expires)' : `Expires: ${formatDateTime(s.expires_at)}`}
                        </div>
                      </div>
                      <StatusBadge tone={s.status === 'active' ? 'success' : s.status === 'trial' ? 'sky' : 'warning'}>{s.status}</StatusBadge>
                    </div>
                  ))}
                </div>
              )}
            </Panel>

            <Panel title="Recent Ledger Transactions">
              {(billing.transactions || []).length === 0 ? (
                <EmptyState title="No financial transactions logged" />
              ) : (
                <div className="space-y-2 text-xs">
                  {billing.transactions.map((tx) => (
                    <div key={tx.id} className="flex items-center justify-between px-3.5 py-2.5 rounded-lg bg-background-primary border border-border">
                      <div>
                        <div className="font-bold text-text-primary">{tx.user_email || tx.user_id}</div>
                        <div className="text-[11px] font-mono text-text-muted">{tx.reference} · {tx.tx_type}</div>
                      </div>
                      <div className="text-right">
                        <div className="font-mono font-bold text-brand-accent">{formatCurrencyCents(tx.amount_cents)}</div>
                        <div className="text-[10px] text-text-muted">{formatDateTime(tx.created_at)}</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Panel>
          </div>
        </>
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <StatCard label="Total Server Storage" value={storage?.totals?.totalUsedFormatted || '0 B'} hint={`DB: ${storage?.totals?.databaseSize || '0 B'}`} icon={HardDrive} />
            <StatCard label="Mixes & Visualizer" value={storage?.totals?.mixesSize || '0 B'} hint={`Visualizer: ${storage?.totals?.visualizerSize || '0 B'}`} tone="sky" />
            <StatCard label="Quarantine & Temp" value={storage?.totals?.quarantineSize || '0 B'} hint={`Temp: ${storage?.totals?.tempSize || '0 B'}`} tone="warning" />
            <StatCard label="Cloud Sync States" value={formatNumber((storage?.recentSyncs || []).length)} hint={`${storage?.totals?.tracksWithoutPath || 0} tracks missing path`} icon={Cloud} tone="success" />
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            <Panel title="Top Storage Consumers (By Library Footprint)">
              {(storage?.userConsumption || []).length === 0 ? (
                <EmptyState title="No user storage footprint recorded" />
              ) : (
                <div className="space-y-2 text-xs">
                  {storage.userConsumption.map((u) => (
                    <div key={u.id} className="flex items-center justify-between px-3.5 py-2.5 rounded-lg bg-background-primary border border-border">
                      <div className="min-w-0">
                        <div className="font-bold text-text-primary truncate">{u.name || u.email}</div>
                        <div className="text-[11px] text-text-muted truncate">{u.email}</div>
                      </div>
                      <div className="font-mono text-[11px] text-brand-sky shrink-0">
                        {u.track_count} tracks · {u.mix_count} mixes ({Math.round(u.quota_mb / 1024)}GB quota)
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Panel>

            <Panel title="Recent Cloud Synchronization Activity">
              {(storage?.recentSyncs || []).length === 0 ? (
                <EmptyState title="No cloud sync revisions recorded" />
              ) : (
                <div className="space-y-2 text-xs">
                  {storage.recentSyncs.map((s) => (
                    <div key={s.user_id} className="flex items-center justify-between px-3.5 py-2.5 rounded-lg bg-background-primary border border-border">
                      <div>
                        <div className="font-bold text-text-primary">{s.email || s.user_id}</div>
                        <div className="text-[11px] font-mono text-text-muted">Policy: {s.conflict_policy || 'newest'}</div>
                      </div>
                      <div className="text-right font-mono text-[11px]">
                        <div className="text-brand-accent">Rev #{s.revision}</div>
                        <div className="text-text-muted">{formatDateTime(s.last_synced_at)}</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Panel>
          </div>
        </>
      )}
    </div>
  )
}
