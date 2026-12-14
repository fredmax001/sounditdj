import React from 'react'
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  CartesianGrid,
  LineChart,
  Line,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import {
  Users,
  UserCheck,
  UserPlus,
  Disc3,
  CreditCard,
  DollarSign,
  Music,
  ListMusic,
  HardDrive,
  RefreshCw,
  AlertTriangle,
  Activity,
  Server,
  Cloud,
  Globe,
  Download,
  Monitor,
} from 'lucide-react'
import { EmptyState, Panel, StatCard, StatusBadge, formatCurrencyCents, formatDateTime, formatNumber } from './AdminUiPrimitives'

const PLATFORM_LABELS = {
  'mac-arm64': 'macOS (Apple Silicon)',
  'mac-x64': 'macOS (Intel)',
  windows: 'Windows (64-bit)',
  linux: 'Linux',
  other: 'Other',
}

export default function AdminOverviewSection({ dashboard, range, onRangeChange, onRefresh, isRefreshing }) {
  const kpis = dashboard?.kpis || {}
  const charts = dashboard?.charts || {}
  const alerts = dashboard?.alerts || []
  const recentUsers = dashboard?.recentUsers || []
  const recentAudits = dashboard?.recentAudits || []
  const apiServices = dashboard?.apiServices || []
  const downloadsByPlatform = dashboard?.downloadsByPlatform || {}
  const topPages = dashboard?.topPages || []
  const recentDownloads = dashboard?.recentDownloads || []

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-text-primary">Command Overview</h2>
          <p className="text-xs font-light text-text-secondary mt-0.5">
            Live database, audio processing, subscriptions, and infrastructure metrics.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex bg-background-secondary border border-border rounded-lg p-0.5">
            {[
              ['24h', '24H'],
              ['7d', '7D'],
              ['30d', '30D'],
              ['1y', '1Y'],
            ].map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => onRangeChange(val)}
                className={`px-3 py-1.5 rounded-md text-xs font-bold transition-colors ${
                  range === val ? 'bg-brand-accent text-brand-primary' : 'text-text-secondary hover:text-text-primary'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={onRefresh}
            disabled={isRefreshing}
            className="px-3.5 py-2 rounded-lg bg-background-secondary border border-border hover:border-brand-accent text-xs font-semibold text-text-primary flex items-center gap-1.5 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {alerts.length > 0 && (
        <div className="grid gap-2.5 sm:grid-cols-2">
          {alerts.map((alert, idx) => (
            <div
              key={`${alert.title}-${idx}`}
              className={`px-4 py-3 rounded-xl border flex items-start gap-3 ${
                alert.level === 'warning'
                  ? 'bg-amber-500/10 border-amber-500/30 text-amber-200'
                  : 'bg-brand-sky/10 border-brand-sky/30 text-brand-sky'
              }`}
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="text-xs">
                <div className="font-bold">{alert.title}</div>
                <div className="font-light opacity-90 mt-0.5">{alert.detail}</div>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-6 gap-3">
        <StatCard
          label="Website Visits"
          value={formatNumber(kpis.totalVisits)}
          hint={`${formatNumber(kpis.uniqueVisitors)} unique · ${formatNumber(kpis.totalVisitsAllTime)} all-time`}
          icon={Globe}
          tone="sky"
        />
        <StatCard
          label="App Downloads"
          value={formatNumber(kpis.totalDownloads)}
          hint={`${formatNumber(kpis.totalDownloadsAllTime)} all-time · ${formatNumber(kpis.uniqueDownloaders)} DJs`}
          icon={Download}
          tone="gold"
        />
        <StatCard label="Total Users" value={formatNumber(kpis.totalUsers)} hint={`${formatNumber(kpis.activeUsers)} active (30d)`} icon={Users} tone="gold" />
        <StatCard label="New Signups" value={formatNumber(kpis.newRegistrations)} hint={`Range: ${range.toUpperCase()}`} icon={UserPlus} tone="sky" />
        <StatCard label="Verified Accounts" value={formatNumber(kpis.verifiedAccounts)} hint={`${formatNumber(kpis.suspendedUsers)} suspended`} icon={UserCheck} tone="success" />
        <StatCard label="Total DJs" value={formatNumber(kpis.totalDjs)} hint={`${formatNumber(kpis.verifiedDjs)} verified DJs`} icon={Disc3} tone="gold" />
        <StatCard label="Subscriptions" value={formatNumber(kpis.activeSubscriptions)} hint={`${formatNumber(kpis.expiredSubscriptions)} expired`} icon={CreditCard} tone="sky" />
        <StatCard label="Revenue" value={formatCurrencyCents(kpis.revenueCents)} hint={`Period: ${range.toUpperCase()}`} icon={DollarSign} tone="success" />
        <StatCard label="Indexed Tracks" value={formatNumber(kpis.totalTracks)} hint={`${formatNumber(kpis.analyzedTracks)} BPM+Key ready`} icon={Music} tone="gold" />
        <StatCard label="Playlists & Mixes" value={formatNumber((kpis.totalPlaylists || 0) + (kpis.totalMixes || 0))} hint={`${formatNumber(kpis.totalPlaylists)} playlists · ${formatNumber(kpis.totalMixes)} mixes`} icon={ListMusic} tone="sky" />
        <StatCard label="Storage Used" value={kpis.storageFormatted || '0 B'} hint={`${formatNumber(kpis.usbExports)} USB exports`} icon={HardDrive} tone="gold" />
        <StatCard label="System Health" value={kpis.systemHealth === 'healthy' ? 'Healthy' : 'Degraded'} hint={`${kpis.apiRequestsRecent || 0} recent API calls`} icon={Server} tone={kpis.systemHealth === 'healthy' ? 'success' : 'warning'} />
      </div>

      {/* Real Website Visits & Desktop App Downloads */}
      <div className="grid gap-5 xl:grid-cols-3">
        <Panel title="Website Visits & App Downloads" subtitle={`Daily sounditdj.cloud visits vs installer downloads (${range.toUpperCase()})`} className="xl:col-span-2">
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={charts.visitsDownloads || []}>
                <CartesianGrid stroke="rgba(148,163,184,0.12)" vertical={false} />
                <XAxis dataKey="label" stroke="#8a9bb3" tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
                <YAxis stroke="#8a9bb3" tick={{ fontSize: 11 }} tickLine={false} axisLine={false} allowDecimals={false} />
                <Tooltip contentStyle={{ background: '#051626', border: '1px solid #1a3a5c', borderRadius: 10, fontSize: 12 }} />
                <Bar dataKey="visits" name="Page Visits" fill="#95CDFB" radius={[4, 4, 0, 0]} />
                <Bar dataKey="uniqueVisitors" name="Unique Visitors" fill="#38bdf8" radius={[4, 4, 0, 0]} />
                <Bar dataKey="downloads" name="App Downloads" fill="#FAE1AF" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>

        <Panel title="Downloads by Platform" subtitle="All-time desktop installer breakdown">
          <div className="space-y-3">
            {[
              { label: 'macOS (Apple Silicon M1–M4)', count: downloadsByPlatform.macArm64 || 0, tone: 'text-brand-accent' },
              { label: 'macOS (Intel)', count: downloadsByPlatform.macIntel || 0, tone: 'text-brand-sky' },
              { label: 'Windows (64-bit .exe)', count: downloadsByPlatform.windows || 0, tone: 'text-emerald-400' },
            ].map((item) => {
              const total = Math.max(1, kpis.totalDownloadsAllTime || 0)
              const pct = kpis.totalDownloadsAllTime ? Math.round((item.count / total) * 100) : 0
              return (
                <div key={item.label} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-text-secondary flex items-center gap-1.5">
                      <Monitor className={`w-3.5 h-3.5 ${item.tone}`} />
                      {item.label}
                    </span>
                    <span className="font-mono font-bold text-text-primary">
                      {formatNumber(item.count)} <span className="text-text-muted font-normal">({pct}%)</span>
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-background-primary overflow-hidden border border-border/40">
                    <div className="h-full bg-brand-accent rounded-full transition-all" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              )
            })}

            {topPages.length > 0 && (
              <div className="pt-3 border-t border-border/60 space-y-1.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Top Visited Pages ({range.toUpperCase()})</div>
                {topPages.slice(0, 4).map((p) => (
                  <div key={p.path} className="flex items-center justify-between text-[11px]">
                    <span className="font-mono text-text-secondary truncate">{p.path}</span>
                    <span className="font-mono text-text-primary shrink-0">
                      {formatNumber(p.visits)} <span className="text-text-muted">({formatNumber(p.uniqueVisitors)} uniq)</span>
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </Panel>
      </div>

      {/* Recent App Downloads Feed */}
      <Panel title="Recent Desktop App Downloads" subtitle="Real installer downloads from sounditdj.cloud">
        {recentDownloads.length === 0 ? (
          <EmptyState title="No downloads recorded yet" description="When DJs download the macOS or Windows app from sounditdj.cloud, each download appears here live." />
        ) : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {recentDownloads.slice(0, 9).map((dl) => (
              <div key={dl.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg bg-background-primary border border-border">
                <div className="min-w-0">
                  <div className="text-xs font-bold text-text-primary truncate">{PLATFORM_LABELS[dl.platform] || dl.platform}</div>
                  <div className="text-[11px] font-mono text-text-muted truncate">{dl.filename}</div>
                </div>
                <span className="text-[10px] font-mono text-text-secondary shrink-0">{formatDateTime(dl.createdAt)}</span>
              </div>
            ))}
          </div>
        )}
      </Panel>

      <div className="grid gap-5 xl:grid-cols-3">
        <Panel title="User Growth" subtitle="Daily registrations">
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={charts.userGrowth || []}>
                <defs>
                  <linearGradient id="goldGrowth" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#FAE1AF" stopOpacity={0.45} />
                    <stop offset="95%" stopColor="#FAE1AF" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="rgba(148,163,184,0.12)" vertical={false} />
                <XAxis dataKey="label" stroke="#8a9bb3" tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
                <YAxis stroke="#8a9bb3" tick={{ fontSize: 11 }} tickLine={false} axisLine={false} allowDecimals={false} />
                <Tooltip contentStyle={{ background: '#051626', border: '1px solid #1a3a5c', borderRadius: 10, fontSize: 12 }} />
                <Area type="monotone" dataKey="value" stroke="#FAE1AF" fill="url(#goldGrowth)" strokeWidth={2.5} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </Panel>

        <Panel title="API Request Volume" subtitle="Recent audited endpoints">
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={charts.trafficAnalytics || []}>
                <CartesianGrid stroke="rgba(148,163,184,0.12)" vertical={false} />
                <XAxis dataKey="label" stroke="#8a9bb3" tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
                <YAxis stroke="#8a9bb3" tick={{ fontSize: 11 }} tickLine={false} axisLine={false} allowDecimals={false} />
                <Tooltip contentStyle={{ background: '#051626', border: '1px solid #1a3a5c', borderRadius: 10, fontSize: 12 }} />
                <Bar dataKey="requests" fill="#95CDFB" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>

        <Panel title="24h API Latency & Load" subtitle="Average response ms & request volume">
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={charts.systemLoad || []}>
                <CartesianGrid stroke="rgba(148,163,184,0.12)" vertical={false} />
                <XAxis dataKey="hour" stroke="#8a9bb3" tick={{ fontSize: 10 }} tickLine={false} axisLine={false} />
                <YAxis stroke="#8a9bb3" tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
                <Tooltip contentStyle={{ background: '#051626', border: '1px solid #1a3a5c', borderRadius: 10, fontSize: 12 }} />
                <Line type="monotone" dataKey="requests" stroke="#95CDFB" strokeWidth={2} dot={false} />
                <Line type="monotone" dataKey="latency" stroke="#FAE1AF" strokeWidth={2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </Panel>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="Recent Registered Users" subtitle="Latest accounts synced to platform">
          {recentUsers.length === 0 ? (
            <EmptyState title="No users registered yet" description="New user signups from sounditdj.cloud will appear here." />
          ) : (
            <div className="space-y-2.5">
              {recentUsers.map((u) => (
                <div key={u.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg bg-background-primary border border-border">
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-text-primary truncate">{u.name}</div>
                    <div className="text-[11px] font-light text-text-secondary truncate">{u.email}</div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <StatusBadge tone={u.isVerified ? 'success' : 'warning'}>{u.isVerified ? 'Verified' : 'Pending'}</StatusBadge>
                    <span className="text-[11px] font-mono text-text-muted">{formatDateTime(u.createdAt)}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Panel>

        <Panel title="Recent Admin Actions" subtitle="Structured database audit ledger">
          {recentAudits.length === 0 ? (
            <EmptyState title="No recorded admin actions yet" description="Actions taken across user, billing, and system controls are logged here." />
          ) : (
            <div className="space-y-2.5">
              {recentAudits.map((log) => (
                <div key={log.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg bg-background-primary border border-border">
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-text-primary font-mono truncate">{log.action}</div>
                    <div className="text-[11px] font-light text-text-secondary truncate">
                      {log.admin_email || 'System'} · {log.target_type || 'record'} {log.target_id ? `(${String(log.target_id).slice(0, 8)})` : ''}
                    </div>
                  </div>
                  <span className="text-[11px] font-mono text-text-muted shrink-0">{formatDateTime(log.created_at)}</span>
                </div>
              ))}
            </div>
          )}
        </Panel>
      </div>

      <Panel title="API Service Health" subtitle="Live group telemetry from request audit trail">
        {apiServices.length === 0 ? (
          <EmptyState title="No API traffic telemetry yet" />
        ) : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {apiServices.map((svc) => (
              <div key={svc.key} className="p-3.5 rounded-lg bg-background-primary border border-border space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-text-primary">{svc.label}</span>
                  <StatusBadge tone={svc.status === 'online' ? 'success' : svc.status === 'degraded' ? 'danger' : 'neutral'}>
                    {svc.status}
                  </StatusBadge>
                </div>
                <div className="text-[11px] font-mono text-text-muted">{svc.route}</div>
                <div className="flex items-center justify-between text-[11px] text-text-secondary pt-1">
                  <span><Activity className="w-3 h-3 inline mr-1" />{svc.requests} reqs</span>
                  <span>{svc.avgDurationMs} ms · {svc.errorRate}% err</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </Panel>
    </div>
  )
}
