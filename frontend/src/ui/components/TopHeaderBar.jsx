import React, { useState, useEffect } from 'react'
import { Loader2, Cloud, CloudOff, Search, X, LogOut, ExternalLink, HardDrive, KeyRound, RefreshCw } from 'lucide-react'
import toast from 'react-hot-toast'
import useLibraryStore from '@store/libraryStore'
import useAuthStore from '@store/authStore'
import { SubscriptionBadge } from '@components/SubscriptionGate'

const NAV_TABS = [
  { id: 'library', label: 'Library' },
  { id: 'settings', label: 'Settings' },
  { id: 'import', label: 'Import' },
  { id: 'export', label: 'Export' },
  { id: 'tools', label: 'Tools' },
  { id: 'integration', label: 'Integrations' },
]

export default function TopHeaderBar({ activeTab, onTabChange, onOpenImportProgress }) {
  const isMacDesktop = Boolean(window.electronAPI?.isMac)
  const importProgress = useLibraryStore((s) => s.importProgress)
  const searchQuery = useLibraryStore((s) => s.searchQuery)
  const setSearchQuery = useLibraryStore((s) => s.setSearchQuery)
  const { user, isCloudConnected, isLoading, login, logout, enterOfflineLocalMode, exchangeDesktopCode, refreshEntitlement } = useAuthStore()

  const [localQuery, setLocalQuery] = useState(searchQuery || '')
  const [showAuthModal, setShowAuthModal] = useState(false)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [connectCode, setConnectCode] = useState('')
  const [authErr, setAuthErr] = useState('')

  const openBrowserLogin = () => {
    const url = 'https://sounditdj.cloud/login?desktop_callback=1'
    if (window.electronAPI?.openExternal) window.electronAPI.openExternal(url)
    else window.open(url, '_blank', 'noopener,noreferrer')
  }

  const handleCodeExchange = async (e) => {
    e.preventDefault()
    if (!connectCode.trim()) return
    setAuthErr('')
    try {
      const res = await exchangeDesktopCode(connectCode.trim())
      toast.success(`Signed in as ${res?.user?.email || 'your account'}!`)
      setConnectCode('')
      setShowAuthModal(false)
    } catch (err) {
      setAuthErr(err.message || 'Invalid or expired connect code')
    }
  }

  useEffect(() => {
    setLocalQuery(searchQuery || '')
  }, [searchQuery])

  useEffect(() => {
    const t = setTimeout(() => {
      if ((searchQuery || '') !== localQuery) {
        setSearchQuery(localQuery)
      }
    }, 150)
    return () => clearTimeout(t)
  }, [localQuery, searchQuery, setSearchQuery])

  const handleAuthSubmit = async (e) => {
    e.preventDefault()
    setAuthErr('')
    try {
      await login({ email: email.trim(), password })
      try { localStorage.removeItem('soundit_offline_mode') } catch {}
      toast.success('Connected online to Sound It DJ Cloud!')
      setShowAuthModal(false)
      setPassword('')
    } catch (err) {
      setAuthErr(err.message || 'Authentication failed')
    }
  }

  return (
    <>
      <header
        className="w-full h-14 px-4 bg-[#0A1018] border-b border-[#1E293B] flex items-center justify-between gap-3 shrink-0 select-none overflow-hidden"
        style={{
          WebkitAppRegion: 'drag',
          paddingLeft: isMacDesktop ? '80px' : '16px',
          paddingRight: '16px',
        }}
      >
        {/* Left: Primary Navigation Tabs (strict single active highlight, shrink-0 so Library never clips) */}
        <div className="flex items-center gap-2 shrink-0" style={{ WebkitAppRegion: 'no-drag' }}>
          <nav className="flex items-center gap-0.5 bg-[#111924] p-1 rounded-lg border border-[#1E293B] shrink-0">
            {NAV_TABS.map((tab) => {
              const isActive = activeTab === tab.id
              return (
                <button
                  key={tab.id}
                  onClick={() => onTabChange(tab.id)}
                    className={`relative px-2 lg:px-3 py-1 text-[12px] font-medium rounded-md transition-all whitespace-nowrap shrink-0 ${
                    isActive
                      ? 'bg-[#E6C78A] text-[#0A1018] font-semibold shadow-sm'
                      : 'text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#16202E]'
                  }`}
                >
                  {tab.label}
                  {tab.id === 'import' && importProgress?.active && !isActive && (
                    <span className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-[#38BDF8] animate-pulse" />
                  )}
                </button>
              )
            })}
          </nav>

          {importProgress?.active && (
            <button
              onClick={() => {
                onTabChange('import')
                onOpenImportProgress?.()
              }}
              className="hidden xl:flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#111924] border border-[#38BDF8]/40 text-[11px] font-mono text-[#38BDF8] shrink-0"
            >
              <Loader2 className="w-3 h-3 animate-spin" />
              <span>
                {importProgress.total > 0 ? `${importProgress.analyzed}/${importProgress.total}` : 'Scanning...'}
              </span>
            </button>
          )}
        </div>

        {/* Center: Global Search Bar (shrinks cleanly between 1280px and 1512px) */}
        <div className="flex-1 min-w-[160px] max-w-md" style={{ WebkitAppRegion: 'no-drag' }}>
          <div className="relative flex items-center">
            <Search className="w-3.5 h-3.5 text-[#7A8DA8] absolute left-3 pointer-events-none" />
            <input
              type="text"
              value={localQuery}
              onChange={(e) => {
                setLocalQuery(e.target.value)
                if (activeTab !== 'library') onTabChange('library')
              }}
              placeholder="Search tracks, artists, albums, BPM, key..."
              className="w-full pl-8 pr-7 py-1.5 rounded-lg bg-[#111924] border border-[#1E293B] text-xs text-[#F1F5F9] placeholder:text-[#7A8DA8] focus:outline-none focus:border-[#E6C78A]"
            />
            {localQuery && (
              <button
                onClick={() => {
                  setLocalQuery('')
                  setSearchQuery('')
                }}
                className="absolute right-2 text-[#7A8DA8] hover:text-[#F1F5F9]"
                title="Clear search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Right: Subscription Pill, User Profile / Cloud Pill & Protected High-Contrast Brand Wordmark */}
        <div className="flex items-center gap-2 shrink-0" style={{ WebkitAppRegion: 'no-drag' }}>
          <SubscriptionBadge compact />
          <button
            onClick={() => setShowAuthModal(true)}
            title={isCloudConnected ? 'Manage Online / Local Account' : 'Switch from Local Mode to Online Sign In'}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors shrink-0 ${
              isCloudConnected
                ? 'bg-[#111924] text-[#E2E8F0] border-[#1E293B] hover:border-[#22C55E]/50'
                : 'bg-[#E6C78A]/10 text-[#E6C78A] border-[#E6C78A]/40 hover:bg-[#E6C78A]/20'
            }`}
          >
            <span className={`w-2 h-2 rounded-full shrink-0 ${isCloudConnected ? 'bg-[#22C55E]' : 'bg-[#F59E0B]'}`} />
            <span className="truncate max-w-[145px]">
              {isCloudConnected ? `${user?.name || 'Fred Max'} • Online` : 'Local • Switch to Online'}
            </span>
          </button>

          <img
            src="./logo.png"
            alt="SOUND it DJ"
            className="h-6 w-auto max-w-[96px] shrink-0 object-contain select-none pointer-events-none drop-shadow-[0_0_6px_rgba(230,199,138,0.22)]"
          />
        </div>
      </header>

      {showAuthModal && (
        <div className="fixed inset-0 z-[100] bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-[#111924] border border-[#1E293B] rounded-xl shadow-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-[#1E293B] flex items-center justify-between">
              <div className="flex items-center gap-2">
                {isCloudConnected ? <Cloud className="w-4 h-4 text-[#22C55E]" /> : <CloudOff className="w-4 h-4 text-[#E6C78A]" />}
                <h2 className="text-sm font-bold text-[#F1F5F9]">Sound It DJ Cloud</h2>
              </div>
              <button onClick={() => setShowAuthModal(false)} className="text-[#7A8DA8] hover:text-[#F1F5F9]">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              {isCloudConnected ? (
                <div className="space-y-3">
                  <div className="p-3 rounded-lg bg-[#0A1018] border border-[#1E293B] text-xs space-y-1">
                    <div className="text-[#22C55E] font-semibold">Connected Online</div>
                    <div className="text-[#94A3B8]">{user?.email}</div>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await refreshEntitlement?.()
                      toast.success('Subscription status synced')
                    }}
                    className="w-full py-2 rounded-lg bg-[#16202E] hover:bg-[#1B2738] border border-[#1E293B] text-[#F1F5F9] text-xs font-semibold flex items-center justify-center gap-1.5"
                  >
                    <RefreshCw className="w-3.5 h-3.5 text-[#38BDF8]" />
                    <span>Refresh Subscription Status</span>
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await enterOfflineLocalMode()
                      setShowAuthModal(false)
                      toast.success('Switched to Local Offline Library')
                    }}
                    className="w-full py-2 rounded-lg bg-[#0A1018] border border-[#1E293B] hover:border-[#E6C78A]/40 text-[#E6C78A] text-xs font-semibold flex items-center justify-center gap-1.5"
                  >
                    <HardDrive className="w-3.5 h-3.5" />
                    <span>Switch to Local Offline Mode</span>
                  </button>
                  <button
                    onClick={() => {
                      logout()
                      setShowAuthModal(false)
                      toast.success('Signed out of cloud')
                    }}
                    className="w-full py-2 rounded-lg bg-red-500/15 text-red-400 hover:bg-red-500/25 text-xs font-semibold flex items-center justify-center gap-1.5"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Sign Out Completely</span>
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  <button
                    type="button"
                    onClick={openBrowserLogin}
                    className="w-full py-2.5 rounded-lg bg-[#38BDF8]/15 hover:bg-[#38BDF8]/25 border border-[#38BDF8]/40 text-[#38BDF8] text-xs font-bold flex items-center justify-center gap-1.5"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Sign In via Browser (sounditdj.cloud)</span>
                  </button>

                  <div className="flex items-center gap-2 text-[10px] uppercase tracking-wider text-[#64748B]">
                    <div className="h-px flex-1 bg-[#1E293B]" />
                    <span>or sign in here</span>
                    <div className="h-px flex-1 bg-[#1E293B]" />
                  </div>

                  <form onSubmit={handleAuthSubmit} className="space-y-2.5">
                    {authErr && <div className="text-xs text-red-400 bg-red-500/10 border border-red-500/30 rounded p-2">{authErr}</div>}
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@domain.com"
                      className="w-full px-3 py-2 rounded-lg bg-[#0A1018] border border-[#1E293B] text-xs text-[#F1F5F9] focus:outline-none focus:border-[#E6C78A]"
                    />
                    <input
                      type="password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Password"
                      className="w-full px-3 py-2 rounded-lg bg-[#0A1018] border border-[#1E293B] text-xs text-[#F1F5F9] focus:outline-none focus:border-[#E6C78A]"
                    />
                    <button
                      type="submit"
                      disabled={isLoading}
                      className="w-full py-2 rounded-lg bg-[#E6C78A] hover:bg-[#F0D7A5] text-[#0A1018] text-xs font-bold"
                    >
                      {isLoading ? 'Connecting...' : 'Switch to Online Sign In'}
                    </button>
                  </form>

                  <form onSubmit={handleCodeExchange} className="pt-2 border-t border-[#1E293B] space-y-1.5">
                    <label className="text-[10px] text-[#7A8DA8] flex items-center gap-1">
                      <KeyRound className="w-3 h-3" />
                      <span>Or paste 1-time connect code from sounditdj.cloud:</span>
                    </label>
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        value={connectCode}
                        onChange={(e) => setConnectCode(e.target.value)}
                        placeholder="Paste code…"
                        className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-[#0A1018] border border-[#1E293B] text-[11px] font-mono text-[#F1F5F9] focus:outline-none focus:border-[#38BDF8]"
                      />
                      <button
                        type="submit"
                        disabled={isLoading || !connectCode.trim()}
                        className="px-2.5 py-1.5 rounded-lg bg-[#16202E] hover:bg-[#1B2738] border border-[#1E293B] text-[11px] font-semibold text-[#38BDF8] disabled:opacity-50"
                      >
                        Connect
                      </button>
                    </div>
                  </form>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  )
}
