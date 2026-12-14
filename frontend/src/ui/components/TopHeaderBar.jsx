import React, { useState, useEffect } from 'react'
import { Loader2, Cloud, CloudOff, Search, X, LogOut } from 'lucide-react'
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
  const { user, isCloudConnected, isLoading, login, logout } = useAuthStore()

  const [localQuery, setLocalQuery] = useState(searchQuery || '')
  const [showAuthModal, setShowAuthModal] = useState(false)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [authErr, setAuthErr] = useState('')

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
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors shrink-0 ${
              isCloudConnected
                ? 'bg-[#111924] text-[#E2E8F0] border-[#1E293B] hover:border-[#22C55E]/50'
                : 'bg-[#111924] text-[#38BDF8] border-[#38BDF8]/30 hover:bg-[#38BDF8]/10'
            }`}
          >
            <span className={`w-2 h-2 rounded-full shrink-0 ${isCloudConnected ? 'bg-[#22C55E]' : 'bg-[#F59E0B]'}`} />
            <span className="truncate max-w-[115px]">
              {isCloudConnected ? `${user?.name || 'Fred Max'} • Online` : 'Local Offline'}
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
                <div className="space-y-4">
                  <div className="p-3 rounded-lg bg-[#0A1018] border border-[#1E293B] text-xs space-y-1">
                    <div className="text-[#22C55E] font-semibold">Connected Online</div>
                    <div className="text-[#94A3B8]">{user?.email}</div>
                  </div>
                  <button
                    onClick={() => {
                      logout()
                      setShowAuthModal(false)
                      toast.success('Signed out of cloud')
                    }}
                    className="w-full py-2 rounded-lg bg-red-500/15 text-red-400 hover:bg-red-500/25 text-xs font-semibold flex items-center justify-center gap-1.5"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Disconnect Cloud Session</span>
                  </button>
                </div>
              ) : (
                <form onSubmit={handleAuthSubmit} className="space-y-3">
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
                    {isLoading ? 'Connecting...' : 'Sign In to Cloud'}
                  </button>
                </form>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  )
}
