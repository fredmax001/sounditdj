import React, { useCallback, useEffect, useState } from 'react'
import { Music, Cpu, ShieldCheck, RefreshCw, XCircle, AlertTriangle, Download } from 'lucide-react'
import toast from 'react-hot-toast'
import adminApi from '@config/adminAxios'
import { ConfirmModal, EmptyState, Panel, StatCard, StatusBadge, formatDateTime, formatNumber } from './AdminUiPrimitives'

export default function AdminLibraryJobsSection({ admin, onExportCsv }) {
  const perms = new Set(admin?.permissions || [])
  const isSuper = admin?.role === 'super_admin'

  const [subTab, setSubTab] = useState('library')
  const [overview, setOverview] = useState(null)
  const [dupSummary, setDupSummary] = useState({ totalGroups: 0, resolvedGroups: 0, unresolvedGroups: 0, totalCopies: 0, safetyPolicy: '' })
  const [jobsData, setJobsData] = useState({ jobs: [], summary: {} })
  const [confirmJob, setConfirmJob] = useState(null)
  const [busy, setBusy] = useState(false)

  const loadLibrary = useCallback(async () => {
    try {
      const [ov, dp] = await Promise.all([
        adminApi.get('/api/admin/library/overview'),
        adminApi.get('/api/admin/library/duplicates'),
      ])
      setOverview(ov.data)
      setDupSummary(dp.data || {})
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to load library statistics')
    }
  }, [])

  const loadJobs = useCallback(async () => {
    try {
      const res = await adminApi.get('/api/admin/jobs')
      setJobsData(res.data || { jobs: [], summary: {} })
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to load processing jobs')
    }
  }, [])

  useEffect(() => {
    if (subTab === 'library') loadLibrary()
    else loadJobs()
  }, [subTab, loadLibrary, loadJobs])

  const handleJobAction = async () => {
    if (!confirmJob) return
    setBusy(true)
    try {
      await adminApi.post(`/api/admin/jobs/${confirmJob.job.id}/${confirmJob.action}`)
      toast.success(confirmJob.action === 'retry' ? 'Job queued for retry' : 'Job cancelled')
      setConfirmJob(null)
      await loadJobs()
    } catch (err) {
      toast.error(err.response?.data?.error || 'Job action failed')
    } finally {
      setBusy(false)
    }
  }

  const totals = overview?.totals || {}
  const missing = overview?.missingMetadata || {}
  const dups = overview?.duplicates || {}

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-text-primary">Music Library Numbers &amp; Audio Processing</h2>
          <p className="text-xs font-light text-text-secondary mt-0.5">
            Aggregate music indexing metrics, formats, BPM/key coverage, non-destructive duplicate counts, and processing jobs.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {(isSuper || perms.has('reports.export')) && (
            <button
              type="button"
              onClick={() => onExportCsv('library-summary')}
              className="px-3 py-1.5 rounded-lg bg-background-secondary border border-border hover:border-brand-accent text-xs font-semibold flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5 text-brand-accent" />
              <span>Summary CSV</span>
            </button>
          )}
          <div className="flex bg-background-secondary border border-border rounded-lg p-0.5">
            <button
              type="button"
              onClick={() => setSubTab('library')}
              className={`px-3.5 py-1.5 rounded-md text-xs font-bold ${subTab === 'library' ? 'bg-brand-accent text-brand-primary' : 'text-text-secondary'}`}
            >
              Library Counts
            </button>
            <button
              type="button"
              onClick={() => setSubTab('jobs')}
              className={`px-3.5 py-1.5 rounded-md text-xs font-bold ${subTab === 'jobs' ? 'bg-brand-accent text-brand-primary' : 'text-text-secondary'}`}
            >
              Audio Jobs ({jobsData.summary?.failed || 0} failed)
            </button>
          </div>
        </div>
      </div>

      {subTab === 'library' ? (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <StatCard label="Total Indexed Tracks" value={formatNumber(totals.totalTracks)} hint={`${formatNumber(totals.analyzed)} analyzed timestamps`} icon={Music} />
            <StatCard label="BPM + Key Coverage" value={`${formatNumber(totals.withBpm)} / ${formatNumber(totals.withKey)}`} hint={`${formatNumber(totals.withArtwork)} with cover art`} tone="sky" />
            <StatCard label="Missing Metadata" value={formatNumber((missing.bpm || 0) + (missing.key || 0))} hint={`${formatNumber(missing.artist)} no artist · ${formatNumber(missing.genre)} no genre`} tone="warning" icon={AlertTriangle} />
            <StatCard label="Duplicate Groups" value={formatNumber(dups.totalGroups ?? dupSummary.totalGroups)} hint={`${formatNumber(dups.quarantinedFiles)} quarantined (${dups.quarantinedFormatted || '0 B'})`} tone="success" icon={ShieldCheck} />
          </div>

          <div className="grid gap-5 lg:grid-cols-3">
            <Panel title="Audio Formats Breakdown">
              {(overview?.formats || []).length === 0 ? (
                <EmptyState title="No indexed formats yet" />
              ) : (
                <div className="space-y-2 text-xs">
                  {overview.formats.map((f) => (
                    <div key={f.format} className="flex items-center justify-between px-3 py-2 rounded-lg bg-background-primary border border-border">
                      <span className="font-mono font-bold text-text-primary">{f.format}</span>
                      <span className="font-mono text-brand-accent">{formatNumber(f.count)}</span>
                    </div>
                  ))}
                </div>
              )}
            </Panel>

            <Panel title="BPM Range Counts">
              <div className="space-y-2 text-xs">
                {Object.entries(overview?.bpmDistribution || {}).map(([bucket, count]) => (
                  <div key={bucket} className="flex items-center justify-between px-3 py-2 rounded-lg bg-background-primary border border-border">
                    <span className="font-mono text-text-secondary">{bucket} BPM</span>
                    <span className="font-mono font-bold text-brand-sky">{formatNumber(count)}</span>
                  </div>
                ))}
              </div>
              <div className="mt-4 pt-3 border-t border-border grid grid-cols-2 gap-2 text-xs">
                <div className="px-3 py-2 rounded-lg bg-background-primary border border-border flex justify-between">
                  <span className="text-text-muted">Missing BPM</span>
                  <span className="font-mono font-bold text-amber-300">{formatNumber(missing.bpm || 0)}</span>
                </div>
                <div className="px-3 py-2 rounded-lg bg-background-primary border border-border flex justify-between">
                  <span className="text-text-muted">Missing Key</span>
                  <span className="font-mono font-bold text-amber-300">{formatNumber(missing.key || 0)}</span>
                </div>
              </div>
            </Panel>

            <Panel title="Top Musical Keys & Duplicates">
              <div className="grid grid-cols-3 gap-2 mb-4 text-xs">
                {(overview?.topKeys || []).slice(0, 9).map((k) => (
                  <div key={k.key_label} className="px-2.5 py-1.5 rounded-lg bg-background-primary border border-border flex justify-between">
                    <span className="font-mono font-bold text-brand-sky">{k.key_label}</span>
                    <span className="font-mono text-text-secondary">{formatNumber(k.count)}</span>
                  </div>
                ))}
              </div>
              <div className="p-3.5 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-xs text-emerald-200 leading-relaxed">
                {dupSummary.safetyPolicy || 'Non-destructive aggregate policy: Individual DJ track names and folder paths remain private.'}
              </div>
            </Panel>
          </div>
        </>
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <StatCard label="Queued" value={formatNumber(jobsData.summary?.queued || 0)} icon={Cpu} tone="sky" />
            <StatCard label="Processing" value={formatNumber(jobsData.summary?.processing || 0)} icon={RefreshCw} tone="gold" />
            <StatCard label="Completed" value={formatNumber(jobsData.summary?.completed || 0)} icon={ShieldCheck} tone="success" />
            <StatCard label="Failed" value={formatNumber(jobsData.summary?.failed || 0)} icon={AlertTriangle} tone="danger" />
          </div>

          <Panel
            title="Audio & Migration Job Queue"
            actions={(
              <button
                type="button"
                onClick={loadJobs}
                className="px-3 py-1.5 rounded-lg bg-background-primary border border-border hover:border-brand-accent text-xs font-semibold flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Refresh Queue</span>
              </button>
            )}
          >
            {(jobsData.jobs || []).length === 0 ? (
              <EmptyState title="Queue is empty" description="Background audio analysis, conversion, visualizer renders, and migration jobs appear here." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-border text-[10px] uppercase tracking-wider text-text-muted">
                      <th className="py-2 pr-3">Job Type</th>
                      <th className="py-2 px-3">Status</th>
                      <th className="py-2 px-3">Duration / Error</th>
                      <th className="py-2 px-3">Created</th>
                      <th className="py-2 pl-3 text-right">Control</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/50">
                    {jobsData.jobs.map((job) => (
                      <tr key={`${job.sourceTable}-${job.id}`}>
                        <td className="py-2.5 pr-3 font-mono font-bold text-text-primary">{job.job_type}</td>
                        <td className="py-2.5 px-3">
                          <StatusBadge tone={job.status === 'completed' ? 'success' : job.status === 'failed' ? 'danger' : 'sky'}>
                            {job.status}
                          </StatusBadge>
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px] text-text-muted truncate max-w-[240px]">
                          {job.error_message ? <span className="text-red-300">{job.error_message}</span> : (job.duration_ms ? `${Math.round(job.duration_ms / 1000)}s` : '--')}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px] text-text-muted">{formatDateTime(job.created_at)}</td>
                        <td className="py-2.5 pl-3 text-right">
                          {(isSuper || perms.has('jobs.manage')) && job.sourceTable !== 'analysis_results' && (
                            <div className="inline-flex gap-1.5">
                              {job.status === 'failed' && (
                                <button
                                  type="button"
                                  onClick={() => setConfirmJob({ job, action: 'retry' })}
                                  className="px-2.5 py-1 rounded bg-brand-accent text-brand-primary text-[11px] font-bold"
                                >
                                  Retry
                                </button>
                              )}
                              {(job.status === 'queued' || job.status === 'processing') && (
                                <button
                                  type="button"
                                  onClick={() => setConfirmJob({ job, action: 'cancel' })}
                                  className="px-2.5 py-1 rounded bg-red-500/20 text-red-300 text-[11px] font-semibold flex items-center gap-1"
                                >
                                  <XCircle className="w-3 h-3" />
                                  Cancel
                                </button>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </>
      )}

      <ConfirmModal
        isOpen={Boolean(confirmJob)}
        busy={busy}
        title={confirmJob?.action === 'retry' ? 'Retry Processing Job' : 'Cancel Processing Job'}
        message={`Confirm ${confirmJob?.action} on job ${confirmJob?.job?.job_type} (${confirmJob?.job?.id}).`}
        onCancel={() => setConfirmJob(null)}
        onConfirm={handleJobAction}
      />
    </div>
  )
}
