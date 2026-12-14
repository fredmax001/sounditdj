import React, { useCallback, useEffect, useState } from 'react'
import { Bell, Download, KeyRound, LifeBuoy, ScrollText, Settings, Shield, UserPlus, Users } from 'lucide-react'
import toast from 'react-hot-toast'
import adminApi from '@config/adminAxios'
import { EmptyState, PaginationBar, Panel, StatusBadge, formatDateTime } from './AdminUiPrimitives'

export default function AdminCommsSettingsAuditSection({ admin, settings, onSaveSettings, onExportCsv, initialTab = 'comms' }) {
  const perms = new Set(admin?.permissions || [])
  const isSuper = admin?.role === 'super_admin'

  const [subTab, setSubTab] = useState(initialTab)
  const [announcements, setAnnouncements] = useState([])
  const [tickets, setTickets] = useState([])
  const [team, setTeam] = useState([])
  const [auditLogs, setAuditLogs] = useState([])
  const [auditTotal, setAuditTotal] = useState(0)
  const [auditPage, setAuditPage] = useState(1)
  const [auditSearch, setAuditSearch] = useState('')

  const [annForm, setAnnForm] = useState({ title: '', body: '', level: 'info', targetSegment: 'all' })
  const [teamForm, setTeamForm] = useState({ name: '', email: '', role: 'support', password: '' })
  const [twoFaSetup, setTwoFaSetup] = useState(null)
  const [twoFaCode, setTwoFaCode] = useState('')

  useEffect(() => {
    setSubTab(initialTab)
  }, [initialTab])

  const loadComms = useCallback(async () => {
    try {
      const [annRes, tktRes] = await Promise.all([
        (isSuper || perms.has('notifications.read')) ? adminApi.get('/api/admin/announcements') : Promise.resolve({ data: { announcements: [] } }),
        (isSuper || perms.has('support.read')) ? adminApi.get('/api/admin/tickets') : Promise.resolve({ data: { tickets: [] } }),
      ])
      setAnnouncements(annRes.data?.announcements || [])
      setTickets(tktRes.data?.tickets || [])
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to load communications & support')
    }
  }, [isSuper, perms])

  const loadTeam = useCallback(async () => {
    if (!isSuper && !perms.has('team.read')) return
    try {
      const res = await adminApi.get('/api/admin/team')
      setTeam(res.data?.admins || [])
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to load admin team')
    }
  }, [isSuper, perms])

  const loadAudits = useCallback(async () => {
    if (!isSuper && !perms.has('audit.read')) return
    try {
      const res = await adminApi.get('/api/admin/audit-logs', {
        params: { page: auditPage, limit: 25, search: auditSearch.trim() || undefined },
      })
      setAuditLogs(res.data?.logs || [])
      setAuditTotal(res.data?.total || 0)
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to load audit logs')
    }
  }, [auditPage, auditSearch, isSuper, perms])

  useEffect(() => {
    if (subTab === 'comms') loadComms()
    else if (subTab === 'team') loadTeam()
    else if (subTab === 'audit') loadAudits()
  }, [subTab, loadComms, loadTeam, loadAudits])

  const handleCreateAnnouncement = async (e) => {
    e.preventDefault()
    try {
      await adminApi.post('/api/admin/announcements', annForm)
      toast.success('Announcement published')
      setAnnForm({ title: '', body: '', level: 'info', targetSegment: 'all' })
      await loadComms()
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to publish announcement')
    }
  }

  const handleToggleAnnouncement = async (ann) => {
    try {
      await adminApi.patch(`/api/admin/announcements/${ann.id}`, { isActive: !ann.is_active })
      await loadComms()
    } catch (err) {
      toast.error(err.response?.data?.error || 'Update failed')
    }
  }

  const handleUpdateTicket = async (ticket, status) => {
    try {
      await adminApi.patch(`/api/admin/tickets/${ticket.id}`, { status, priority: ticket.priority || 'normal' })
      toast.success(`Ticket marked ${status}`)
      await loadComms()
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to update ticket')
    }
  }

  const handleCreateAdmin = async (e) => {
    e.preventDefault()
    try {
      await adminApi.post('/api/admin/team', teamForm)
      toast.success('Administrator added')
      setTeamForm({ name: '', email: '', role: 'support', password: '' })
      await loadTeam()
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to add administrator')
    }
  }

  const handleUpdateTeamMember = async (member, patch) => {
    try {
      await adminApi.patch(`/api/admin/team/${member.id}`, patch)
      toast.success('Administrator updated')
      await loadTeam()
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to update administrator')
    }
  }

  const handleToggleSetting = (group, key) => {
    if (!settings) return
    onSaveSettings({
      ...settings,
      [group]: {
        ...settings[group],
        [key]: !settings[group]?.[key],
      },
    })
  }

  const handleValueSetting = (group, key, value) => {
    if (!settings) return
    onSaveSettings({
      ...settings,
      [group]: {
        ...settings[group],
        [key]: value,
      },
    })
  }

  const handleSetupTwoFa = async () => {
    try {
      const res = await adminApi.post('/api/admin/2fa/setup')
      setTwoFaSetup(res.data)
    } catch {
      toast.error('Could not initialize 2FA setup')
    }
  }

  const handleEnableTwoFa = async (e) => {
    e.preventDefault()
    try {
      await adminApi.post('/api/admin/2fa/enable', { code: twoFaCode })
      toast.success('Authenticator 2FA enabled for your admin account')
      setTwoFaSetup(null)
      setTwoFaCode('')
    } catch (err) {
      toast.error(err.response?.data?.error || 'Invalid authenticator code')
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-text-primary">Operations, Governance &amp; Audit</h2>
          <p className="text-xs font-light text-text-secondary mt-0.5">
            Announcements, support queue, CSV reports, system configuration, RBAC team controls, and audit logs.
          </p>
        </div>

        <div className="flex flex-wrap bg-background-secondary border border-border rounded-lg p-0.5 gap-0.5">
          {[
            ['comms', 'Comms & Support', Bell],
            ['settings', 'System & 2FA', Settings],
            ...(isSuper || perms.has('team.read') ? [['team', 'Admin Team', Users]] : []),
            ...(isSuper || perms.has('audit.read') ? [['audit', 'Audit Logs', ScrollText]] : []),
          ].map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setSubTab(id)}
              className={`px-3 py-1.5 rounded-md text-xs font-bold flex items-center gap-1.5 ${
                subTab === id ? 'bg-brand-accent text-brand-primary' : 'text-text-secondary hover:text-text-primary'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{label}</span>
            </button>
          ))}
        </div>
      </div>

      {subTab === 'comms' && (
        <div className="space-y-5">
          <div className="grid gap-5 lg:grid-cols-2">
            {(isSuper || perms.has('notifications.write')) && (
              <Panel title="Broadcast Announcement" subtitle="Publish targeted notices across Sound It DJ segments">
                <form onSubmit={handleCreateAnnouncement} className="space-y-3 text-xs">
                  <input
                    type="text"
                    required
                    value={annForm.title}
                    onChange={(e) => setAnnForm({ ...annForm, title: e.target.value })}
                    placeholder="Announcement title"
                    className="w-full px-3 py-2 rounded-lg bg-background-primary border border-border text-text-primary"
                  />
                  <textarea
                    required
                    rows={3}
                    value={annForm.body}
                    onChange={(e) => setAnnForm({ ...annForm, body: e.target.value })}
                    placeholder="Message body for DJs & users..."
                    className="w-full px-3 py-2 rounded-lg bg-background-primary border border-border text-text-primary"
                  />
                  <div className="grid grid-cols-2 gap-3">
                    <select
                      value={annForm.level}
                      onChange={(e) => setAnnForm({ ...annForm, level: e.target.value })}
                      className="px-3 py-2 rounded-lg bg-background-primary border border-border text-text-primary"
                    >
                      <option value="info">Announcement</option>
                      <option value="feature">New Feature</option>
                      <option value="warning">System Alert</option>
                      <option value="maintenance">Maintenance Notice</option>
                    </select>
                    <select
                      value={annForm.targetSegment}
                      onChange={(e) => setAnnForm({ ...annForm, targetSegment: e.target.value })}
                      className="px-3 py-2 rounded-lg bg-background-primary border border-border text-text-primary"
                    >
                      <option value="all">All Users</option>
                      <option value="free">Free Tier</option>
                      <option value="pro">Pro / Studio Paid</option>
                      <option value="verified_djs">Verified DJs</option>
                    </select>
                  </div>
                  <button type="submit" className="w-full py-2.5 rounded-lg bg-brand-accent text-brand-primary font-bold">
                    Publish Notice
                  </button>
                </form>
              </Panel>
            )}

            <Panel title="CSV Compliance & Platform Reports">
              <div className="grid sm:grid-cols-2 gap-3 text-xs">
                {[
                  ['users', 'Users & Verification Report'],
                  ['library-summary', 'Library Summary Metrics Report'],
                  ['transactions', 'Billing Ledger Report'],
                  ['audit', 'Admin Audit Trail Report'],
                ].map(([type, label]) => (
                  <button
                    key={type}
                    type="button"
                    onClick={() => onExportCsv(type)}
                    className="p-3.5 rounded-xl bg-background-primary border border-border hover:border-brand-accent text-left flex items-center justify-between gap-2"
                  >
                    <span className="font-semibold text-text-primary">{label}</span>
                    <Download className="w-4 h-4 text-brand-accent shrink-0" />
                  </button>
                ))}
              </div>

              <div className="mt-5 space-y-2">
                <div className="text-[11px] font-bold uppercase text-text-muted">Recent Announcements ({announcements.length})</div>
                {announcements.length === 0 ? (
                  <div className="text-xs font-light text-text-muted">No announcements published yet.</div>
                ) : (
                  announcements.slice(0, 4).map((a) => (
                    <div key={a.id} className="flex items-center justify-between px-3 py-2 rounded-lg bg-background-primary border border-border text-xs">
                      <div className="min-w-0 pr-2">
                        <div className="font-bold text-text-primary truncate">{a.title}</div>
                        <div className="text-[10px] text-text-muted">{a.level} · {a.target_segment}</div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleToggleAnnouncement(a)}
                        className="shrink-0"
                      >
                        <StatusBadge tone={a.is_active ? 'success' : 'neutral'}>{a.is_active ? 'Active' : 'Paused'}</StatusBadge>
                      </button>
                    </div>
                  ))
                )}
              </div>
            </Panel>
          </div>

          <Panel title={`Support Tickets Queue (${tickets.length})`} subtitle="Tickets submitted from Desktop & Web Settings">
            {tickets.length === 0 ? (
              <EmptyState title="Support queue is clear" description="User support requests appear here for triage and resolution." />
            ) : (
              <div className="space-y-2.5 text-xs">
                {tickets.map((t) => (
                  <div key={t.id} className="p-4 rounded-xl bg-background-primary border border-border flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <LifeBuoy className="w-3.5 h-3.5 text-brand-sky" />
                        <span className="font-bold text-text-primary">{t.subject}</span>
                        <StatusBadge tone={t.status === 'resolved' || t.status === 'closed' ? 'success' : t.status === 'in_progress' ? 'sky' : 'warning'}>
                          {t.status || 'open'}
                        </StatusBadge>
                      </div>
                      <p className="text-text-secondary font-light">{t.message}</p>
                      <div className="text-[11px] font-mono text-text-muted">{t.user_email || t.user_id} · {formatDateTime(t.created_at)}</div>
                    </div>
                    {(isSuper || perms.has('support.write')) && (
                      <div className="flex items-center gap-1.5">
                        {t.status !== 'in_progress' && (
                          <button type="button" onClick={() => handleUpdateTicket(t, 'in_progress')} className="px-2.5 py-1.5 rounded bg-brand-sky/15 text-brand-sky font-semibold">
                            In Progress
                          </button>
                        )}
                        {t.status !== 'resolved' && (
                          <button type="button" onClick={() => handleUpdateTicket(t, 'resolved')} className="px-2.5 py-1.5 rounded bg-emerald-500/15 text-emerald-300 font-semibold">
                            Resolve
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </Panel>
        </div>
      )}

      {subTab === 'settings' && (
        <div className="grid gap-5 lg:grid-cols-2">
          <Panel title="Platform & Security Controls" subtitle="Requires elevated settings.write permission; every toggle is audited">
            {!settings ? (
              <div className="text-xs text-text-muted">Loading settings...</div>
            ) : (
              <div className="space-y-3 text-xs">
                {[
                  ['platform', 'registrationsOpen', 'Open Public Registrations', 'Allow new accounts to sign up on sounditdj.cloud'],
                  ['platform', 'maintenanceMode', 'Maintenance Mode Gate', 'Block non-admin API routes cleanly during scheduled maintenance'],
                  ['api', 'publicApiEnabled', 'Public API Enabled', 'Enable public & desktop API endpoints'],
                  ['support', 'priorityQueue', 'Priority Support SLA', 'Prioritize Pro/Studio support queue'],
                  ['security', 'requireAdmin2fa', 'Enforce Enrolled 2FA on Login', 'Require TOTP check for admins with 2FA enabled'],
                  ['security', 'ipMonitoring', 'Admin IP Monitoring', 'Alert on new admin sign-in IPs'],
                ].map(([grp, key, title, desc]) => {
                  const enabled = Boolean(settings[grp]?.[key])
                  return (
                    <div key={`${grp}-${key}`} className="flex items-center justify-between gap-4 p-3.5 rounded-xl bg-background-primary border border-border">
                      <div>
                        <div className="font-bold text-text-primary">{title}</div>
                        <div className="text-[11px] font-light text-text-muted">{desc}</div>
                      </div>
                      <button
                        type="button"
                        disabled={!isSuper && !perms.has('settings.write')}
                        onClick={() => handleToggleSetting(grp, key)}
                        className={`px-3 py-1.5 rounded-lg font-bold text-[11px] disabled:opacity-50 ${
                          enabled ? 'bg-brand-accent text-brand-primary' : 'bg-background-secondary border border-border text-text-secondary'
                        }`}
                      >
                        {enabled ? 'ON' : 'OFF'}
                      </button>
                    </div>
                  )
                })}

                <div className="grid grid-cols-2 gap-3 pt-2">
                  <div className="p-3 rounded-xl bg-background-primary border border-border">
                    <label className="block text-[10px] font-bold uppercase text-text-muted mb-1">Release Channel</label>
                    <select
                      disabled={!isSuper && !perms.has('settings.write')}
                      value={settings.platform?.releaseChannel || 'stable'}
                      onChange={(e) => handleValueSetting('platform', 'releaseChannel', e.target.value)}
                      className="w-full bg-background-secondary border border-border rounded px-2.5 py-1.5 text-text-primary"
                    >
                      <option value="stable">Stable</option>
                      <option value="canary">Canary</option>
                    </select>
                  </div>
                  <div className="p-3 rounded-xl bg-background-primary border border-border">
                    <label className="block text-[10px] font-bold uppercase text-text-muted mb-1">API Rate Limit (req/min)</label>
                    <select
                      disabled={!isSuper && !perms.has('settings.write')}
                      value={settings.api?.requestsPerMinute || 100}
                      onChange={(e) => handleValueSetting('api', 'requestsPerMinute', Number(e.target.value))}
                      className="w-full bg-background-secondary border border-border rounded px-2.5 py-1.5 text-text-primary"
                    >
                      {[60, 100, 150, 250, 500].map((v) => <option key={v} value={v}>{v} / min</option>)}
                    </select>
                  </div>
                </div>
              </div>
            )}
          </Panel>

          <Panel title="Personal Admin 2FA Authenticator" subtitle="Optional Google Authenticator / 1Password TOTP protection for your session">
            <div className="space-y-4 text-xs">
              <div className="p-4 rounded-xl bg-background-primary border border-border flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <Shield className="w-5 h-5 text-brand-accent" />
                  <div>
                    <div className="font-bold text-text-primary">Two-Factor Authentication</div>
                    <div className="text-[11px] text-text-muted">Protect your admin login with a 6-digit authenticator code</div>
                  </div>
                </div>
                <StatusBadge tone={admin?.twoFactorEnabled ? 'success' : 'neutral'}>
                  {admin?.twoFactorEnabled ? 'Enrolled' : 'Password Only'}
                </StatusBadge>
              </div>

              {!twoFaSetup ? (
                <button
                  type="button"
                  onClick={handleSetupTwoFa}
                  className="px-4 py-2.5 rounded-lg bg-brand-accent text-brand-primary font-bold flex items-center gap-1.5"
                >
                  <KeyRound className="w-4 h-4" />
                  <span>{admin?.twoFactorEnabled ? 'Rotate 2FA Secret' : 'Set Up Authenticator 2FA'}</span>
                </button>
              ) : (
                <form onSubmit={handleEnableTwoFa} className="p-4 rounded-xl bg-background-primary border border-brand-accent/40 space-y-3">
                  <div className="text-text-secondary">
                    Add this secret key manually in your authenticator app:
                  </div>
                  <div className="p-2.5 rounded bg-background-secondary font-mono text-brand-accent break-all select-all">
                    {twoFaSetup.secretBase32}
                  </div>
                  <input
                    type="text"
                    required
                    maxLength={6}
                    value={twoFaCode}
                    onChange={(e) => setTwoFaCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="Enter 6-digit code from app"
                    className="w-full px-3 py-2 rounded-lg bg-background-secondary border border-border font-mono text-text-primary"
                  />
                  <div className="flex gap-2">
                    <button type="submit" className="px-4 py-2 rounded-lg bg-brand-accent text-brand-primary font-bold">
                      Verify &amp; Activate 2FA
                    </button>
                    <button type="button" onClick={() => setTwoFaSetup(null)} className="px-3 py-2 rounded-lg border border-border text-text-secondary">
                      Cancel
                    </button>
                  </div>
                </form>
              )}
            </div>
          </Panel>
        </div>
      )}

      {subTab === 'team' && (
        <div className="grid gap-5 lg:grid-cols-3">
          {isSuper && (
            <Panel title="Add Administrator" subtitle="Create scoped RBAC team access">
              <form onSubmit={handleCreateAdmin} className="space-y-3 text-xs">
                <input
                  type="text"
                  required
                  value={teamForm.name}
                  onChange={(e) => setTeamForm({ ...teamForm, name: e.target.value })}
                  placeholder="Full name"
                  className="w-full px-3 py-2 rounded-lg bg-background-primary border border-border text-text-primary"
                />
                <input
                  type="email"
                  required
                  value={teamForm.email}
                  onChange={(e) => setTeamForm({ ...teamForm, email: e.target.value })}
                  placeholder="Admin email"
                  className="w-full px-3 py-2 rounded-lg bg-background-primary border border-border text-text-primary"
                />
                <select
                  value={teamForm.role}
                  onChange={(e) => setTeamForm({ ...teamForm, role: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg bg-background-primary border border-border text-text-primary"
                >
                  <option value="super_admin">SUPER ADMIN (Full Control)</option>
                  <option value="admin">ADMIN (Platform Ops &amp; Users)</option>
                  <option value="support">SUPPORT (Tickets &amp; Verification)</option>
                  <option value="analyst">ANALYST (Read-only Reports)</option>
                </select>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={teamForm.password}
                  onChange={(e) => setTeamForm({ ...teamForm, password: e.target.value })}
                  placeholder="Temporary password (min 8 chars)"
                  className="w-full px-3 py-2 rounded-lg bg-background-primary border border-border text-text-primary"
                />
                <button type="submit" className="w-full py-2.5 rounded-lg bg-brand-accent text-brand-primary font-bold flex items-center justify-center gap-1.5">
                  <UserPlus className="w-4 h-4" />
                  <span>Create Admin Account</span>
                </button>
              </form>
            </Panel>
          )}

          <Panel title="Administrator Directory" className={isSuper ? 'lg:col-span-2' : 'lg:col-span-3'}>
            {team.length === 0 ? (
              <EmptyState title="No administrators found" />
            ) : (
              <div className="space-y-2.5 text-xs">
                {team.map((m) => (
                  <div key={m.id} className="p-3.5 rounded-xl bg-background-primary border border-border flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="font-bold text-text-primary">{m.name}</div>
                      <div className="text-[11px] text-text-secondary">{m.email}</div>
                      <div className="text-[10px] font-mono text-text-muted mt-0.5">Last login: {formatDateTime(m.last_login_at)}</div>
                    </div>
                    <div className="flex items-center gap-2">
                      <StatusBadge tone={m.account_status === 'suspended' ? 'danger' : 'gold'}>{m.roleLabel}</StatusBadge>
                      {isSuper && m.id !== admin?.id && (
                        <>
                          <select
                            value={m.role}
                            onChange={(e) => handleUpdateTeamMember(m, { role: e.target.value })}
                            className="px-2 py-1 rounded bg-background-secondary border border-border text-[11px]"
                          >
                            <option value="super_admin">SUPER ADMIN</option>
                            <option value="admin">ADMIN</option>
                            <option value="support">SUPPORT</option>
                            <option value="analyst">ANALYST</option>
                          </select>
                          <button
                            type="button"
                            onClick={() => handleUpdateTeamMember(m, { accountStatus: m.account_status === 'suspended' ? 'active' : 'suspended' })}
                            className="px-2.5 py-1 rounded border border-border hover:border-amber-400 text-[11px]"
                          >
                            {m.account_status === 'suspended' ? 'Activate' : 'Suspend'}
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Panel>
        </div>
      )}

      {subTab === 'audit' && (
        <Panel
          title="Immutable Admin Audit Logs"
          actions={(
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={auditSearch}
                onChange={(e) => { setAuditPage(1); setAuditSearch(e.target.value) }}
                placeholder="Filter action, actor, or target ID..."
                className="px-3 py-1.5 rounded-lg bg-background-primary border border-border text-xs text-text-primary"
              />
              <button
                type="button"
                onClick={() => onExportCsv('audit')}
                className="px-3 py-1.5 rounded-lg bg-background-primary border border-border hover:border-brand-accent text-xs font-semibold flex items-center gap-1"
              >
                <Download className="w-3.5 h-3.5 text-brand-accent" />
                <span>CSV</span>
              </button>
            </div>
          )}
        >
          {auditLogs.length === 0 ? (
            <EmptyState title="No audit logs found" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-border text-[10px] uppercase tracking-wider text-text-muted">
                    <th className="py-2 pr-3">Timestamp</th>
                    <th className="py-2 px-3">Administrator</th>
                    <th className="py-2 px-3">Action</th>
                    <th className="py-2 px-3">Target</th>
                    <th className="py-2 pl-3 text-right">IP / Result</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/50">
                  {auditLogs.map((log) => (
                    <tr key={log.id}>
                      <td className="py-2.5 pr-3 font-mono text-[11px] text-text-muted">{formatDateTime(log.created_at)}</td>
                      <td className="py-2.5 px-3 text-text-primary">{log.admin_email || log.admin_id} <span className="text-[10px] text-text-muted">({log.admin_role})</span></td>
                      <td className="py-2.5 px-3 font-mono font-bold text-brand-sky">{log.action}</td>
                      <td className="py-2.5 px-3 font-mono text-[11px] text-text-secondary">{log.target_type || '--'} {log.target_id ? `· ${String(log.target_id).slice(0, 12)}` : ''}</td>
                      <td className="py-2.5 pl-3 text-right font-mono text-[11px] text-text-muted">{log.ip_address || '--'} · {log.result}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <PaginationBar page={auditPage} limit={25} total={auditTotal} onPageChange={setAuditPage} />
        </Panel>
      )}
    </div>
  )
}
