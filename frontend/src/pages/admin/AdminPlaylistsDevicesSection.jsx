import React, { useEffect, useState } from 'react'
import { CheckCircle2, FolderTree, HardDrive, ListMusic, Disc3 } from 'lucide-react'
import toast from 'react-hot-toast'
import adminApi from '@config/adminAxios'
import { EmptyState, Panel, StatCard, formatNumber } from './AdminUiPrimitives'

export default function AdminPlaylistsDevicesSection() {
  const [plStats, setPlStats] = useState({ totalPlaylists: 0, totalFolders: 0, totalPlaylistEntries: 0, avgTracksPerPlaylist: 0 })
  const [devicesData, setDevicesData] = useState({ sourcesByFormat: [], usbExportsSummary: {}, compatibility: [] })
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    Promise.all([
      adminApi.get('/api/admin/playlists'),
      adminApi.get('/api/admin/devices'),
    ])
      .then(([pl, dv]) => {
        setPlStats(pl.data?.totals || { totalPlaylists: 0, totalFolders: 0, totalPlaylistEntries: 0, avgTracksPerPlaylist: 0 })
        setDevicesData(dv.data || { sourcesByFormat: [], usbExportsSummary: {}, compatibility: [] })
      })
      .catch((err) => toast.error(err.response?.data?.error || 'Failed to load playlists & device telemetry'))
      .finally(() => setLoading(false))
  }, [])

  const usb = devicesData.usbExportsSummary || {}

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-bold text-text-primary">Playlists, Crates &amp; Hardware Compatibility Numbers</h2>
        <p className="text-xs font-light text-text-secondary mt-0.5">
          Aggregate playlist, folder, library source, and USB export totals (individual DJ playlist titles remain private).
        </p>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <StatCard label="Total Playlists" value={loading ? '...' : formatNumber(plStats.totalPlaylists)} icon={ListMusic} tone="gold" />
        <StatCard label="Crate Folders" value={loading ? '...' : formatNumber(plStats.totalFolders)} icon={FolderTree} tone="sky" />
        <StatCard label="Playlist Track Links" value={loading ? '...' : formatNumber(plStats.totalPlaylistEntries)} hint={`Avg ${plStats.avgTracksPerPlaylist || 0} tracks / playlist`} tone="success" />
        <StatCard label="USB Exports" value={loading ? '...' : formatNumber(usb.total || 0)} hint={`${formatNumber(usb.completed || 0)} completed · ${formatNumber(usb.failed || 0)} failed`} icon={HardDrive} tone="gold" />
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="DJ Library Sources (Counts by Format)">
          {(devicesData.sourcesByFormat || []).length === 0 ? (
            <EmptyState title="No cloud library imports logged yet" description="Counts appear as users import Rekordbox, Serato, Engine DJ, Traktor, or VirtualDJ libraries." />
          ) : (
            <div className="space-y-2 text-xs">
              {devicesData.sourcesByFormat.map((row) => (
                <div key={row.format} className="flex items-center justify-between px-3.5 py-2.5 rounded-lg bg-background-primary border border-border">
                  <span className="font-bold uppercase text-text-primary">{row.format}</span>
                  <span className="font-mono font-bold text-brand-sky">{formatNumber(row.count)}</span>
                </div>
              ))}
            </div>
          )}
        </Panel>

        <Panel title="USB Export Totals">
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="p-3.5 rounded-xl bg-background-primary border border-border">
              <div className="text-text-muted uppercase text-[10px] font-bold">Total Jobs</div>
              <div className="text-xl font-bold font-mono text-text-primary mt-1">{formatNumber(usb.total || 0)}</div>
            </div>
            <div className="p-3.5 rounded-xl bg-background-primary border border-border">
              <div className="text-text-muted uppercase text-[10px] font-bold">Completed</div>
              <div className="text-xl font-bold font-mono text-emerald-400 mt-1">{formatNumber(usb.completed || 0)}</div>
            </div>
            <div className="p-3.5 rounded-xl bg-background-primary border border-border">
              <div className="text-text-muted uppercase text-[10px] font-bold">Failed</div>
              <div className="text-xl font-bold font-mono text-red-400 mt-1">{formatNumber(usb.failed || 0)}</div>
            </div>
            <div className="p-3.5 rounded-xl bg-background-primary border border-border">
              <div className="text-text-muted uppercase text-[10px] font-bold">Tracks Exported</div>
              <div className="text-xl font-bold font-mono text-brand-accent mt-1">{formatNumber(usb.exportedTracks || 0)}</div>
            </div>
          </div>
        </Panel>
      </div>

      <Panel title="Verified DJ Software & Hardware Compatibility" subtitle="Derived strictly from implemented Sound It DJ parsers and exporters">
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {(devicesData.compatibility || []).map((item) => (
            <div key={item.platform} className="p-3.5 rounded-xl bg-background-primary border border-border space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-text-primary flex items-center gap-1.5">
                  <Disc3 className="w-3.5 h-3.5 text-brand-accent" />
                  {item.platform}
                </span>
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              </div>
              <div className="text-[11px] font-light text-text-secondary">{item.targets}</div>
            </div>
          ))}
        </div>
      </Panel>
    </div>
  )
}
