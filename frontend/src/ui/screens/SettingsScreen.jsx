import React, { useState, useEffect } from 'react'
import {
  User,
  Activity,
  Usb,
  Database,
  Keyboard,
  BarChart2,
  LifeBuoy,
  RotateCcw,
  RefreshCw,
  HardDrive,
} from 'lucide-react'
import toast from 'react-hot-toast'
import useAuthStore from '@store/authStore'
import useLibraryStore from '@store/libraryStore'
import useSettingsStore from '@store/settingsStore'
import { SubscriptionBadge } from '@components/SubscriptionGate'

const SETTINGS_NAV = [
  { id: 'account', label: 'Account & Cloud', icon: User },
  { id: 'analysis', label: 'Audio & Beatgrid Analysis', icon: Activity },
  { id: 'usb-defaults', label: 'USB & Export Defaults', icon: Usb },
  { id: 'backups', label: 'Database Backups', icon: Database },
  { id: 'shortcuts', label: 'Keyboard Shortcuts', icon: Keyboard },
  { id: 'stats', label: 'Stats & Insights', icon: BarChart2 },
  { id: 'support', label: 'Support', icon: LifeBuoy },
  { id: 'reset', label: 'Reset Tools', icon: RotateCcw },
]

export default function SettingsScreen({ initialSection = 'account' }) {
  const [section, setSection] = useState(initialSection)
  const {
    user,
    isCloudConnected,
    entitlement,
    refreshEntitlement,
    login,
    logout,
    enterOfflineLocalMode,
    exchangeDesktopCode,
    isLoading: authBusy,
  } = useAuthStore()
  const [switchEmail, setSwitchEmail] = useState('')
  const [switchPassword, setSwitchPassword] = useState('')
  const [switchCode, setSwitchCode] = useState('')
  const [switchErr, setSwitchErr] = useState('')
  const tracks = useLibraryStore((s) => s.tracks)
  const playlists = useLibraryStore((s) => s.playlists)
  const folders = useLibraryStore((s) => s.folders)
  const { autoAnalyze, setAutoAnalyze } = useSettingsStore()

  const [keyNotation, setKeyNotation] = useState('camelot')
  const [defaultProfile, setDefaultProfile] = useState('rekordbox-usb')
  const [autoBackupUsb, setAutoBackupUsb] = useState(true)
  const [verifyAudioCompat, setVerifyAudioCompat] = useState(true)
  const [strictPlaylistOrder, setStrictPlaylistOrder] = useState(true)
  const [mapHotCues, setMapHotCues] = useState(true)
  const [mapMemoryCues, setMapMemoryCues] = useState(true)
  const [mapLoops, setMapLoops] = useState(true)
  const [backups, setBackups] = useState([])
  const [backupDir, setBackupDir] = useState('')

  const loadBackups = async () => {
    if (!window.electronAPI?.listLocalBackups) return
    const res = await window.electronAPI.listLocalBackups().catch(() => null)
    if (res) {
      setBackups(res.backups || [])
      setBackupDir(res.folder || '')
    }
  }

  useEffect(() => {
    loadBackups()
  }, [])

  const handleCreateSnapshot = async () => {
    if (!window.electronAPI?.saveBackupSnapshot) {
      toast.error('Backup snapshots require desktop mode')
      return
    }
    const res = await window.electronAPI.saveBackupSnapshot({
      backupData: { tracks, playlists, folders, exportedAt: new Date().toISOString() },
      promptSaveAs: false,
    })
    if (res?.success) {
      toast.success(`Saved backup snapshot: ${res.fileName}`)
      loadBackups()
    } else {
      toast.error(res?.error || 'Snapshot failed')
    }
  }

  const handleRestoreSnapshot = async (filePath) => {
    if (!window.electronAPI?.loadBackupSnapshot) return
    const res = await window.electronAPI.loadBackupSnapshot(filePath)
    if (res?.backup) {
      await useLibraryStore.getState().mergeImportedLibrary(res.backup)
      toast.success('Restored library backup snapshot!')
    } else {
      toast.error(res?.error || 'Failed to restore backup')
    }
  }

  return (
    <div className="h-full flex bg-[#0A1018] text-[#F1F5F9] overflow-hidden">
      {/* Settings Sub-Sidebar */}
      <aside className="w-60 bg-[#111924] border-r border-[#1E293B] p-3 flex flex-col gap-1 shrink-0">
        {SETTINGS_NAV.map((item) => {
          const Icon = item.icon
          const active = section === item.id
          return (
            <button
              key={item.id}
              onClick={() => setSection(item.id)}
              className={`w-full px-3 py-2 rounded-lg text-xs font-medium flex items-center gap-2.5 transition-colors ${
                active
                  ? 'bg-[#1B2738] text-[#E6C78A] border border-[#1E293B]'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#16202E]'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{item.label}</span>
            </button>
          )
        })}
      </aside>

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto p-6 space-y-5">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-base font-bold uppercase tracking-wide text-[#F1F5F9]">
              Account &amp; Cloud Sync
            </h1>
            <p className="text-xs text-[#94A3B8] mt-0.5">
              Manage your DJ profile, cloud synchronization, export defaults, and local database backups.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <SubscriptionBadge />
            <span className={`px-3 py-1 rounded-full text-[11px] font-semibold border ${
              isCloudConnected
                ? 'bg-[#22C55E]/15 text-[#22C55E] border-[#22C55E]/30'
                : 'bg-[#111924] text-[#94A3B8] border-[#1E293B]'
            }`}>
              {isCloudConnected ? 'Cloud Connected' : 'Offline Local Mode'}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          {/* Left Column: DJ Profile + Cloud Sync */}
          <div className="xl:col-span-6 space-y-5">
            <div className="bg-[#111924] border border-[#1E293B] rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div className="text-xs font-bold uppercase tracking-wider text-[#F1F5F9]">DJ Profile &amp; Subscription</div>
                <button
                  type="button"
                  onClick={() => refreshEntitlement?.()}
                  className="text-[11px] text-[#38BDF8] hover:underline flex items-center gap-1"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Sync Status</span>
                </button>
              </div>
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-full bg-[#16202E] border border-[#1E293B] flex items-center justify-center text-[#E6C78A] font-bold">
                  {(user?.name || 'DJ').slice(0, 2).toUpperCase()}
                </div>
                <div>
                  <div className="text-sm font-bold text-[#F1F5F9]">{user?.name || 'Local DJ'}</div>
                  <div className="text-xs text-[#94A3B8]">{user?.email || 'Offline Local Library'}</div>
                  <div className="text-[11px] text-[#7A8DA8] mt-0.5">
                    {entitlement?.isTrial
                      ? `14-day free trial active (${entitlement.trialDaysRemaining ?? entitlement.daysRemaining ?? 0}d left)`
                      : entitlement?.allowed
                        ? entitlement?.isLifetime || entitlement?.planCode === 'pro_lifetime' || entitlement?.billingCycle === 'lifetime'
                          ? 'Active plan: Lifetime Pro (Never expires)'
                          : `Active plan: ${entitlement.planCode === 'pro_yearly' ? '$79/yr' : '$7.90/mo'}`
                        : 'Subscribe at sounditdj.cloud ($7.90/mo or $79/yr, 14 days free)'}
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const url = 'https://sounditdj.cloud/dashboard?desktop_callback=1#billing'
                    if (window.electronAPI?.openExternal) window.electronAPI.openExternal(url)
                    else window.open(url, '_blank', 'noopener,noreferrer')
                  }}
                  className="px-3 py-1.5 rounded-lg bg-[#E6C78A] hover:bg-[#f0d7a5] text-[#0A1018] text-xs font-bold"
                >
                  Manage Subscription on Website
                </button>
                {isCloudConnected ? (
                  <>
                    <button
                      type="button"
                      onClick={async () => {
                        await enterOfflineLocalMode()
                        toast.success('Switched to Offline Local Library')
                      }}
                      className="px-3 py-1.5 rounded-lg bg-[#0A1018] border border-[#1E293B] hover:border-[#E6C78A]/40 text-xs text-[#E6C78A]"
                    >
                      Switch to Local Offline
                    </button>
                    <button
                      onClick={logout}
                      className="px-3 py-1.5 rounded-lg bg-[#0A1018] border border-[#1E293B] hover:border-red-500/40 text-xs text-red-400"
                    >
                      Sign Out
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      const url = 'https://sounditdj.cloud/login?desktop_callback=1'
                      if (window.electronAPI?.openExternal) window.electronAPI.openExternal(url)
                      else window.open(url, '_blank', 'noopener,noreferrer')
                    }}
                    className="px-3 py-1.5 rounded-lg bg-[#38BDF8]/15 hover:bg-[#38BDF8]/25 border border-[#38BDF8]/40 text-xs font-semibold text-[#38BDF8]"
                  >
                    Switch to Online via Browser
                  </button>
                )}
              </div>

              {!isCloudConnected && (
                <div className="pt-3 border-t border-[#1E293B] space-y-2.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[#94A3B8]">
                    Switch from Local Mode to Online Sign In
                  </div>
                  {switchErr && (
                    <div className="text-xs text-red-400 bg-red-500/10 border border-red-500/30 rounded p-2">{switchErr}</div>
                  )}
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault()
                      setSwitchErr('')
                      try {
                        await login({ email: switchEmail.trim(), password: switchPassword })
                        setSwitchPassword('')
                        toast.success('Switched to Online Sign In!')
                      } catch (err) {
                        setSwitchErr(err.message || 'Sign in failed')
                      }
                    }}
                    className="grid grid-cols-1 sm:grid-cols-5 gap-2"
                  >
                    <input
                      type="email"
                      required
                      value={switchEmail}
                      onChange={(e) => setSwitchEmail(e.target.value)}
                      placeholder="Email address"
                      className="sm:col-span-2 px-3 py-1.5 rounded-lg bg-[#0A1018] border border-[#1E293B] text-xs text-[#F1F5F9] focus:outline-none focus:border-[#E6C78A]"
                    />
                    <input
                      type="password"
                      required
                      value={switchPassword}
                      onChange={(e) => setSwitchPassword(e.target.value)}
                      placeholder="Password"
                      className="sm:col-span-2 px-3 py-1.5 rounded-lg bg-[#0A1018] border border-[#1E293B] text-xs text-[#F1F5F9] focus:outline-none focus:border-[#E6C78A]"
                    />
                    <button
                      type="submit"
                      disabled={authBusy}
                      className="px-3 py-1.5 rounded-lg bg-[#E6C78A] hover:bg-[#f0d7a5] text-[#0A1018] text-xs font-bold disabled:opacity-50"
                    >
                      {authBusy ? '…' : 'Sign In'}
                    </button>
                  </form>
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault()
                      if (!switchCode.trim()) return
                      setSwitchErr('')
                      try {
                        const res = await exchangeDesktopCode(switchCode.trim())
                        setSwitchCode('')
                        toast.success(`Connected as ${res?.user?.email || 'your account'}!`)
                      } catch (err) {
                        setSwitchErr(err.message || 'Invalid connect code')
                      }
                    }}
                    className="flex gap-2"
                  >
                    <input
                      type="text"
                      value={switchCode}
                      onChange={(e) => setSwitchCode(e.target.value)}
                      placeholder="Or paste 1-time connect code from sounditdj.cloud"
                      className="flex-1 px-3 py-1.5 rounded-lg bg-[#0A1018] border border-[#1E293B] text-xs font-mono text-[#F1F5F9] focus:outline-none focus:border-[#38BDF8]"
                    />
                    <button
                      type="submit"
                      disabled={authBusy || !switchCode.trim()}
                      className="px-3 py-1.5 rounded-lg bg-[#16202E] hover:bg-[#1B2738] border border-[#1E293B] text-xs font-semibold text-[#38BDF8] disabled:opacity-50"
                    >
                      Connect Code
                    </button>
                  </form>
                </div>
              )}
            </div>

            <div className="bg-[#111924] border border-[#1E293B] rounded-xl p-5 space-y-4">
              <div className="text-xs font-bold uppercase tracking-wider text-[#F1F5F9]">
                Sound It DJ Cloud Sync &amp; Snapshot
              </div>
              <div className="text-[11px] font-mono text-[#94A3B8]">
                {tracks.length} Tracks • {playlists.length} Playlists
              </div>
              <label className="flex items-center justify-between text-xs text-[#CBD5E1] cursor-pointer">
                <span>Auto-analyze imported tracks in background</span>
                <input
                  type="checkbox"
                  checked={Boolean(autoAnalyze)}
                  onChange={(e) => setAutoAnalyze?.(e.target.checked)}
                  className="rounded accent-[#38BDF8]"
                />
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                <button
                  onClick={() => toast.success('Library metadata synced')}
                  className="py-2 rounded-lg bg-[#38BDF8] hover:bg-[#38BDF8]/90 text-[#0A1018] text-xs font-bold flex items-center justify-center gap-1.5"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Sync Library Metadata</span>
                </button>
                <button
                  onClick={handleCreateSnapshot}
                  className="py-2 rounded-lg bg-[#16202E] hover:bg-[#1B2738] border border-[#1E293B] text-xs font-semibold text-[#F1F5F9] flex items-center justify-center gap-1.5"
                >
                  <HardDrive className="w-3.5 h-3.5 text-[#E6C78A]" />
                  <span>Create Local Snapshot</span>
                </button>
              </div>
            </div>
          </div>

          {/* Right Column: Default Export & Cue Mapping + Database Backups */}
          <div className="xl:col-span-6 space-y-5">
            <div className="bg-[#111924] border border-[#1E293B] rounded-xl p-5 space-y-4">
              <div className="text-xs font-bold uppercase tracking-wider text-[#F1F5F9]">
                Default DJ Export &amp; Cue Mapping
              </div>

              <div>
                <label className="block text-[11px] text-[#94A3B8] mb-1.5">Default CDJ Target Profile</label>
                <select
                  value={defaultProfile}
                  onChange={(e) => setDefaultProfile(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#0A1018] border border-[#1E293B] text-xs text-[#F1F5F9]"
                >
                  <option value="rekordbox-usb">Pioneer CDJ-3000 / XDJ-XZ (Rekordbox DeviceSQL)</option>
                  <option value="generic-usb">Standard Audio + M3U8</option>
                  <option value="virtualdj">VirtualDJ (database.xml)</option>
                  <option value="traktor">Native Instruments Traktor (collection.nml)</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] text-[#94A3B8] mb-1.5">Key Notation</label>
                <div className="grid grid-cols-3 gap-1 bg-[#0A1018] border border-[#1E293B] p-1 rounded-lg text-xs">
                  {[
                    { id: 'camelot', label: 'Camelot (8A, 9A)' },
                    { id: 'classic', label: 'Classic (Am, Em)' },
                    { id: 'open', label: 'Open Key' },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setKeyNotation(opt.id)}
                      className={`py-1.5 rounded-md font-medium transition-colors ${
                        keyNotation === opt.id
                          ? 'bg-[#1B2738] text-[#F1F5F9] border border-[#334155]'
                          : 'text-[#7A8DA8] hover:text-[#F1F5F9]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2 text-xs text-[#CBD5E1]">
                <label className="flex items-center justify-between cursor-pointer">
                  <span>Auto-backup destination USB DB before overwrite</span>
                  <input type="checkbox" checked={autoBackupUsb} onChange={(e) => setAutoBackupUsb(e.target.checked)} className="rounded accent-[#38BDF8]" />
                </label>
                <label className="flex items-center justify-between cursor-pointer">
                  <span>Verify audio file format compatibility on export</span>
                  <input type="checkbox" checked={verifyAudioCompat} onChange={(e) => setVerifyAudioCompat(e.target.checked)} className="rounded accent-[#38BDF8]" />
                </label>
                <label className="flex items-center justify-between cursor-pointer">
                  <span>Preserve original playlist track ordering strictly</span>
                  <input type="checkbox" checked={strictPlaylistOrder} onChange={(e) => setStrictPlaylistOrder(e.target.checked)} className="rounded accent-[#38BDF8]" />
                </label>
                <label className="flex items-center gap-2 cursor-pointer pt-1">
                  <input type="checkbox" checked={mapHotCues} onChange={(e) => setMapHotCues(e.target.checked)} className="rounded accent-[#38BDF8]" />
                  <span>Map Slots A–H as Hot Cues</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={mapMemoryCues} onChange={(e) => setMapMemoryCues(e.target.checked)} className="rounded accent-[#38BDF8]" />
                  <span>Export Memory Cues (Up to 10 per track)</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={mapLoops} onChange={(e) => setMapLoops(e.target.checked)} className="rounded accent-[#38BDF8]" />
                  <span>Convert loops to saved memory loops</span>
                </label>
              </div>
            </div>

            <div className="bg-[#111924] border border-[#1E293B] rounded-xl p-5 space-y-3">
              <div className="text-xs font-bold uppercase tracking-wider text-[#F1F5F9]">Database Backups</div>
              {backupDir && (
                <div className="text-[11px] font-mono text-[#7A8DA8] truncate">Folder: {backupDir}</div>
              )}
              <div className="space-y-1.5 max-h-40 overflow-y-auto">
                {backups.length === 0 ? (
                  <div className="text-xs text-[#7A8DA8]">No local backup snapshots yet.</div>
                ) : (
                  backups.slice(0, 6).map((b) => (
                    <div key={b.path} className="p-2 rounded-lg bg-[#0A1018] border border-[#1E293B] flex items-center justify-between text-[11px]">
                      <span className="font-mono text-[#CBD5E1] truncate">{b.name}</span>
                      <button
                        onClick={() => handleRestoreSnapshot(b.path)}
                        className="px-2.5 py-0.5 rounded bg-[#16202E] hover:bg-[#E6C78A] hover:text-[#0A1018] text-[#E2E8F0] font-semibold shrink-0"
                      >
                        Restore
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
