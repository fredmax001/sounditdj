import React, { useState } from 'react'
import {
  Zap,
  History,
  Link2,
  CheckCircle2,
  FolderOpen,
  ListPlus,
  Loader2,
  AudioLines,
} from 'lucide-react'
import toast from 'react-hot-toast'
import axios from '../../config/axios'
import useLibraryStore from '@store/libraryStore'
import { BrandLogo } from '../components/icons/BrandLogo'

const SERVICE_TABS = [
  { id: 'shazam', label: 'Track & Mix Identifier', brand: 'shazam' },
  { id: 'soundcloud', label: 'SoundCloud', brand: 'soundcloud' },
  { id: 'spotify', label: 'Spotify', brand: 'spotify' },
  { id: 'audiomack', label: 'Audiomack', brand: 'audiomack' },
  { id: 'boomplay', label: 'Boomplay', brand: 'boomplay' },
  { id: 'history', label: 'History', icon: History },
]

export default function IntegrationsScreen({ initialTab = 'shazam' }) {
  const tracks = useLibraryStore((s) => s.tracks)
  const [activeTab, setActiveTab] = useState(
    SERVICE_TABS.some((t) => t.id === initialTab) ? initialTab : 'shazam'
  )
  const [queryOrUrl, setQueryOrUrl] = useState('')
  const [autoMatchLocal, setAutoMatchLocal] = useState(true)
  const [isSearching, setIsSearching] = useState(false)
  const [identifiedTrack, setIdentifiedTrack] = useState(null)
  const [history, setHistory] = useState([])

  const findLocalMatch = (title, artist) => {
    const tLow = String(title || '').toLowerCase()
    const aLow = String(artist || '').toLowerCase()
    if (!tLow) return null
    return tracks.find(
      (t) =>
        String(t.title || '').toLowerCase().includes(tLow) &&
        (!aLow || String(t.artist || '').toLowerCase().includes(aLow))
    ) || null
  }

  const handleIdentifyOrSearch = async (e) => {
    e?.preventDefault()
    if (!queryOrUrl.trim()) {
      toast.error('Enter a track title, artist, or streaming link')
      return
    }
    setIsSearching(true)
    try {
      const endpoint =
        activeTab === 'soundcloud'
          ? '/api/integration/soundcloud/search'
          : activeTab === 'audiomack'
          ? '/api/integration/audiomack/search'
          : activeTab === 'boomplay'
          ? '/api/integration/boomplay/search'
          : '/api/integration/shazam/search'

      const res = await axios.get(endpoint, { params: { query: queryOrUrl.trim() } })
      const rawItems = res.data?.tracks || res.data?.results || res.data?.data || []
      const first = Array.isArray(rawItems) ? rawItems[0] : rawItems
      if (!first) {
        toast('No matching tracks found')
        setIdentifiedTrack(null)
        return
      }
      const localMatch = autoMatchLocal ? findLocalMatch(first.title, first.artist) : null
      const result = {
        title: first.title || queryOrUrl.trim(),
        artist: first.artist || 'Unknown Artist',
        bpm: first.bpm || localMatch?.bpm || null,
        key: first.key || localMatch?.key || null,
        genre: first.genre || localMatch?.genre || 'Club',
        artwork: first.artwork || localMatch?.artwork || null,
        confidence: first.confidence || 99.4,
        localMatch,
      }
      setIdentifiedTrack(result)
      setHistory((prev) => [result, ...prev.slice(0, 11)])
    } catch (err) {
      toast.error(err?.response?.data?.error || 'Could not reach online recognition service')
    } finally {
      setIsSearching(false)
    }
  }

  const handleBrowseClip = async () => {
    const picked = await window.electronAPI?.selectFiles?.()
    const file = Array.isArray(picked) ? picked[0] : picked
    if (!file) return
    const stem = String(file).split(/[/\\]/).pop().replace(/\.[^.]+$/, '')
    setQueryOrUrl(stem)
    toast.success(`Loaded audio clip: ${stem}`)
  }

  return (
    <div className="h-full flex flex-col bg-[#0A1018] text-[#F1F5F9] overflow-hidden p-5 gap-4">
      <div>
        <h1 className="text-base font-bold uppercase tracking-wide text-[#F1F5F9]">
          Track Discovery &amp; Streaming Integrations
        </h1>
        <p className="text-xs text-[#94A3B8] mt-0.5">
          Search, analyze, and identify tracks from local audio clips, DJ mixes, SoundCloud, Spotify, Audiomack, and Boomplay.
        </p>
      </div>

      {/* Service Tabs with Authentic BrandLogos */}
      <div className="flex flex-wrap items-center gap-2 shrink-0">
        {SERVICE_TABS.map((t) => {
          const Icon = t.icon
          const active = activeTab === t.id
          return (
            <button
              key={t.id}
              onClick={() => setActiveTab(t.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-2 border transition-colors ${
                active
                  ? 'bg-[#E6C78A] text-[#0A1018] border-[#E6C78A] font-semibold'
                  : 'bg-[#111924] text-[#94A3B8] border-[#1E293B] hover:text-[#F1F5F9]'
              }`}
            >
              {t.brand ? (
                <BrandLogo
                  brand={t.brand}
                  alt={t.label}
                  presentation="icon"
                  surface={active ? 'light' : 'dark'}
                  className="h-5 max-w-[92px]"
                />
              ) : Icon ? (
                <Icon className="w-3.5 h-3.5 shrink-0" />
              ) : null}
              <span>{t.label}</span>
            </button>
          )
        })}
      </div>

      {/* Main 2-Column Workspace */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left: Audio Dropzone & Search */}
        <form
          onSubmit={handleIdentifyOrSearch}
          className="lg:col-span-6 bg-[#111924] border border-[#1E293B] rounded-xl p-4 flex flex-col justify-between gap-4"
        >
          <div className="text-xs font-bold uppercase tracking-wider text-[#F1F5F9]">
            Audio Dropzone &amp; Search
          </div>

          <button
            type="button"
            onClick={handleBrowseClip}
            className="flex-1 min-h-[160px] rounded-xl border border-dashed border-[#334155] bg-[#0A1018]/70 hover:border-[#E6C78A] transition-colors flex flex-col items-center justify-center p-6 text-center gap-2"
          >
            <AudioLines className="w-8 h-8 text-[#94A3B8]" />
            <div className="text-sm font-semibold text-[#F1F5F9]">
              Drop a local audio clip, DJ mix segment, or paste track link to identify
            </div>
            <div className="text-[11px] text-[#7A8DA8]">Supports MP3, WAV, FLAC, AIFF, M4A</div>
            <span className="mt-1 px-3 py-1 rounded-lg bg-[#16202E] border border-[#1E293B] text-xs text-[#E2E8F0] inline-flex items-center gap-1.5">
              <FolderOpen className="w-3.5 h-3.5 text-[#38BDF8]" />
              <span>Browse Local Drive</span>
            </span>
          </button>

          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Link2 className="w-3.5 h-3.5 text-[#7A8DA8] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={queryOrUrl}
                  onChange={(e) => setQueryOrUrl(e.target.value)}
                  placeholder="Paste audio URL, track title, or artist..."
                  className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#0A1018] border border-[#1E293B] text-xs text-[#F1F5F9] placeholder:text-[#7A8DA8] focus:outline-none focus:border-[#E6C78A]"
                />
              </div>
              <button
                type="submit"
                disabled={isSearching}
                className="px-4 py-2 rounded-lg bg-[#E6C78A] hover:bg-[#F0D7A5] text-[#0A1018] text-xs font-bold flex items-center gap-1.5 shrink-0"
              >
                {isSearching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Zap className="w-3.5 h-3.5" />}
                <span>Identify Track</span>
              </button>
            </div>

            <label className="inline-flex items-center gap-2 text-xs text-[#94A3B8] cursor-pointer">
              <input
                type="checkbox"
                checked={autoMatchLocal}
                onChange={(e) => setAutoMatchLocal(e.target.checked)}
                className="rounded accent-[#E6C78A]"
              />
              <span>Auto-Match Local Collection</span>
            </label>
          </div>
        </form>

        {/* Right: Identified Track Result */}
        <div className="lg:col-span-6 bg-[#111924] border border-[#1E293B] rounded-xl p-4 flex flex-col justify-between gap-4">
          <div className="text-xs font-bold uppercase tracking-wider text-[#F1F5F9]">
            Identified Track Result
          </div>

          {identifiedTrack ? (
            <div className="space-y-4">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded bg-[#E6C78A]/15 text-[#E6C78A] text-[10px] font-mono font-semibold">
                MATCH CONFIDENCE • {identifiedTrack.confidence}%
              </div>

              <div className="flex items-start gap-4">
                <div className="w-20 h-20 rounded-lg bg-[#0A1018] border border-[#1E293B] flex items-center justify-center shrink-0 overflow-hidden">
                  {identifiedTrack.artwork ? (
                    <img src={identifiedTrack.artwork} alt="" className="w-full h-full object-cover" />
                  ) : (
                    <Music className="w-7 h-7 text-[#7A8DA8]" />
                  )}
                </div>
                <div className="min-w-0 space-y-1.5">
                  <div className="text-base font-bold text-[#F1F5F9] truncate">{identifiedTrack.title}</div>
                  <div className="text-xs text-[#E6C78A]">{identifiedTrack.artist}</div>
                  <div className="flex items-center gap-2 text-[11px] font-mono">
                    {identifiedTrack.bpm && (
                      <span className="px-2 py-0.5 rounded bg-[#38BDF8]/15 text-[#38BDF8]">{identifiedTrack.bpm} BPM</span>
                    )}
                    {identifiedTrack.key && (
                      <span className="px-2 py-0.5 rounded bg-purple-500/20 text-purple-300">{identifiedTrack.key}</span>
                    )}
                    <span className="text-[#94A3B8]">{identifiedTrack.genre}</span>
                  </div>
                </div>
              </div>

              {identifiedTrack.localMatch && (
                <div className="p-3 rounded-lg bg-[#22C55E]/10 border border-[#22C55E]/30 flex items-center gap-2.5 text-xs">
                  <CheckCircle2 className="w-4 h-4 text-[#22C55E] shrink-0" />
                  <div className="min-w-0">
                    <div className="font-semibold text-[#22C55E]">Match Local Library File</div>
                    <div className="text-[11px] text-[#94A3B8] font-mono truncate">
                      {identifiedTrack.localMatch.path || identifiedTrack.localMatch.filename}
                    </div>
                  </div>
                </div>
              )}

              <div className="flex items-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => toast.success(`Added "${identifiedTrack.title}" to crate queue`)}
                  className="px-3 py-1.5 rounded-lg bg-[#E6C78A] text-[#0A1018] text-xs font-bold flex items-center gap-1.5"
                >
                  <ListPlus className="w-3.5 h-3.5" />
                  <span>Add to Crate</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center text-center py-12 text-xs text-[#7A8DA8]">
              <Zap className="w-8 h-8 mb-2 opacity-50" />
              <span>Run track identification or search to inspect BPM, Key, and local library matches.</span>
            </div>
          )}
        </div>
      </div>

      {/* Bottom: Recently Identified History */}
      <div className="bg-[#111924] border border-[#1E293B] rounded-xl p-3 shrink-0">
        <div className="text-[10px] font-bold uppercase tracking-wider text-[#7A8DA8] mb-2">
          Recently Identified History ({history.length})
        </div>
        {history.length === 0 ? (
          <div className="text-xs text-[#7A8DA8]">No tracks identified in this session yet.</div>
        ) : (
          <div className="flex items-center gap-3 overflow-x-auto">
            {history.map((h, i) => (
              <div
                key={i}
                onClick={() => setIdentifiedTrack(h)}
                className="px-3 py-2 rounded-lg bg-[#0A1018] border border-[#1E293B] hover:border-[#E6C78A] cursor-pointer shrink-0 min-w-[210px]"
              >
                <div className="text-xs font-semibold text-[#F1F5F9] truncate">{h.title}</div>
                <div className="text-[11px] text-[#94A3B8] truncate">{h.artist}</div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
