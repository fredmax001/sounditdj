import React, { useCallback, useEffect, useState } from 'react'
import { Award, Disc3, Play, Heart, Search, ShieldCheck } from 'lucide-react'
import toast from 'react-hot-toast'
import adminApi from '@config/adminAxios'
import { ConfirmModal, EmptyState, Panel, StatusBadge, formatDateTime, formatNumber } from './AdminUiPrimitives'

export default function AdminDjsMixesSection({ admin }) {
  const perms = new Set(admin?.permissions || [])
  const isSuper = admin?.role === 'super_admin'

  const [subTab, setSubTab] = useState('djs')
  const [search, setSearch] = useState('')
  const [djs, setDjs] = useState([])
  const [mixes, setMixes] = useState([])
  const [loading, setLoading] = useState(true)
  const [confirmItem, setConfirmItem] = useState(null)
  const [busy, setBusy] = useState(false)

  const loadData = useCallback(async () => {
    setLoading(true)
    try {
      const [djRes, mixRes] = await Promise.all([
        adminApi.get('/api/admin/djs', { params: search.trim() ? { search: search.trim() } : undefined }),
        adminApi.get('/api/admin/mixes'),
      ])
      setDjs(djRes.data?.djs || [])
      setMixes(mixRes.data?.mixes || [])
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to load DJs & mixes')
    } finally {
      setLoading(false)
    }
  }, [search])

  useEffect(() => {
    const t = setTimeout(loadData, 180)
    return () => clearTimeout(t)
  }, [loadData])

  const handleConfirm = async (note) => {
    if (!confirmItem) return
    setBusy(true)
    try {
      if (confirmItem.kind === 'badge') {
        await adminApi.put(`/api/admin/djs/${confirmItem.dj.id}/badge`, {
          djVerified: !confirmItem.dj.dj_verified,
        })
        toast.success(confirmItem.dj.dj_verified ? 'DJ badge revoked' : 'Verified DJ badge granted')
      } else if (confirmItem.kind === 'mix') {
        await adminApi.put(`/api/admin/mixes/${confirmItem.mix.id}/status`, {
          status: confirmItem.nextStatus,
          note: note || undefined,
        })
        toast.success(`Mix marked ${confirmItem.nextStatus}`)
      }
      setConfirmItem(null)
      await loadData()
    } catch (err) {
      toast.error(err.response?.data?.error || 'Operation failed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-text-primary">DJ Management &amp; Mixes</h2>
          <p className="text-xs font-light text-text-secondary mt-0.5">
            Verify DJ profiles, review mix uploads, and moderate public stream visibility.
          </p>
        </div>

        <div className="flex bg-background-secondary border border-border rounded-lg p-0.5">
          <button
            type="button"
            onClick={() => setSubTab('djs')}
            className={`px-3.5 py-1.5 rounded-md text-xs font-bold ${subTab === 'djs' ? 'bg-brand-accent text-brand-primary' : 'text-text-secondary'}`}
          >
            DJs ({djs.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('mixes')}
            className={`px-3.5 py-1.5 rounded-md text-xs font-bold ${subTab === 'mixes' ? 'bg-brand-accent text-brand-primary' : 'text-text-secondary'}`}
          >
            Mixes ({mixes.length})
          </button>
        </div>
      </div>

      {subTab === 'djs' ? (
        <Panel
          title="Registered DJ Profiles"
          actions={(
            <div className="relative w-64">
              <Search className="w-3.5 h-3.5 text-text-muted absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter DJs..."
                className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-background-primary border border-border text-xs text-text-primary focus:outline-none focus:border-brand-accent"
              />
            </div>
          )}
        >
          {loading ? (
            <div className="py-10 text-center text-xs text-text-secondary">Loading DJ profiles...</div>
          ) : djs.length === 0 ? (
            <EmptyState title="No DJ profiles yet" description="DJs appear once users configure a DJ Name or upload a mix." />
          ) : (
            <div className="grid md:grid-cols-2 gap-3">
              {djs.map((dj) => (
                <div key={dj.id} className="p-4 rounded-xl bg-background-primary border border-border flex items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-bold text-text-primary truncate">{dj.dj_name || dj.name || dj.email}</span>
                      {dj.dj_verified ? (
                        <StatusBadge tone="gold">Verified DJ</StatusBadge>
                      ) : (
                        <StatusBadge tone="neutral">Standard</StatusBadge>
                      )}
                    </div>
                    <div className="text-[11px] text-text-secondary truncate">{dj.email}</div>
                    {dj.bio && <p className="text-xs font-light text-text-muted line-clamp-2">{dj.bio}</p>}
                    <div className="text-[11px] font-mono text-text-muted pt-1">
                      {formatNumber(dj.mix_count)} mixes · {formatNumber(dj.total_plays)} plays · {formatNumber(dj.track_count)} tracks
                    </div>
                  </div>
                  {(isSuper || perms.has('djs.manage')) && (
                    <button
                      type="button"
                      onClick={() => setConfirmItem({ kind: 'badge', dj })}
                      className={`px-3 py-1.5 rounded-lg border text-xs font-semibold shrink-0 flex items-center gap-1 ${
                        dj.dj_verified
                          ? 'border-border text-text-secondary hover:border-red-400 hover:text-red-300'
                          : 'border-brand-accent/40 text-brand-accent hover:bg-brand-accent/10'
                      }`}
                    >
                      {dj.dj_verified ? <Award className="w-3.5 h-3.5" /> : <ShieldCheck className="w-3.5 h-3.5" />}
                      <span>{dj.dj_verified ? 'Revoke Badge' : 'Verify DJ'}</span>
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </Panel>
      ) : (
        <Panel title="Uploaded Mixes & Moderation">
          {mixes.length === 0 ? (
            <EmptyState title="No DJ mixes uploaded" description="Uploaded mixes from Sound It DJ Mixes will appear here for moderation." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-border text-[10px] uppercase tracking-wider text-text-muted">
                    <th className="py-2.5 pr-3">Mix</th>
                    <th className="py-2.5 px-3">Owner</th>
                    <th className="py-2.5 px-3">Engagement</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3">Uploaded</th>
                    <th className="py-2.5 pl-3 text-right">Moderation</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/50">
                  {mixes.map((mix) => (
                    <tr key={mix.id}>
                      <td className="py-3 pr-3">
                        <div className="font-bold text-text-primary flex items-center gap-1.5">
                          <Disc3 className="w-3.5 h-3.5 text-brand-accent" />
                          <span>{mix.title}</span>
                        </div>
                        <div className="text-[11px] text-text-secondary">{mix.artist} · {mix.genre || 'Unclassified'}</div>
                      </td>
                      <td className="py-3 px-3 text-text-secondary">{mix.owner_email || 'Unknown'}</td>
                      <td className="py-3 px-3 font-mono text-[11px] text-text-secondary">
                        <Play className="w-3 h-3 inline mr-1" />{mix.plays} · <Heart className="w-3 h-3 inline mr-1" />{mix.likes}
                      </td>
                      <td className="py-3 px-3">
                        <StatusBadge tone={mix.status === 'published' ? 'success' : mix.status === 'flagged' ? 'warning' : 'danger'}>
                          {mix.status || 'published'}
                        </StatusBadge>
                      </td>
                      <td className="py-3 px-3 font-mono text-[11px] text-text-muted">{formatDateTime(mix.created_at)}</td>
                      <td className="py-3 pl-3 text-right">
                        {(isSuper || perms.has('content.manage')) && (
                          <div className="inline-flex gap-1.5">
                            {mix.status !== 'published' && (
                              <button
                                type="button"
                                onClick={() => setConfirmItem({ kind: 'mix', mix, nextStatus: 'published' })}
                                className="px-2.5 py-1 rounded bg-emerald-500/15 text-emerald-300 text-[11px] font-semibold"
                              >
                                Publish
                              </button>
                            )}
                            {mix.status !== 'hidden' && (
                              <button
                                type="button"
                                onClick={() => setConfirmItem({ kind: 'mix', mix, nextStatus: 'hidden' })}
                                className="px-2.5 py-1 rounded bg-red-500/15 text-red-300 text-[11px] font-semibold"
                              >
                                Hide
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
      )}

      <ConfirmModal
        isOpen={Boolean(confirmItem)}
        busy={busy}
        title={confirmItem?.kind === 'badge' ? 'Update DJ Verification Badge' : `Set Mix Status to ${confirmItem?.nextStatus}`}
        message={
          confirmItem?.kind === 'badge'
            ? `Update verified DJ badge status for ${confirmItem.dj?.dj_name || confirmItem.dj?.email}.`
            : `Change public visibility of "${confirmItem?.mix?.title}" to ${confirmItem?.nextStatus}.`
        }
        requireInput={confirmItem?.kind === 'mix'}
        inputLabel="Moderation Note"
        inputPlaceholder="Reason for status change..."
        onCancel={() => setConfirmItem(null)}
        onConfirm={handleConfirm}
      />
    </div>
  )
}
