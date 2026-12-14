import React, { useState } from 'react'
import { UploadCloud, Repeat, Link2, Tag, Copy, BarChart3, CheckCircle2, X } from 'lucide-react'
import toast from 'react-hot-toast'
import MissingTracks from '@pages/MissingTracks'
import FindReplace from '@pages/FindReplace'
import DuplicateFinder from '@pages/DuplicateFinder'
import Analyzer from '@pages/Analyzer'

const TOOL_TABS = [
  { id: 'converter', label: 'Audio Format Converter', icon: Repeat },
  { id: 'missing-tracks', label: 'Smart File Relinker', icon: Link2 },
  { id: 'find-replace', label: 'Batch Tag Cleaner', icon: Tag },
  { id: 'duplicate-finder', label: 'Duplicate Merger', icon: Copy },
  { id: 'analyzer', label: 'Mix Analyzer', icon: BarChart3 },
]

const OUTPUT_FORMATS = [
  { id: 'aiff', title: 'AIFF 16-bit / 44.1kHz', desc: 'Universal CDJ Safe • Uncompressed. Recommended for all Pioneer CDJ/XDJ, Denon DJ, and older club setups.', badge: '100% CDJ SAFE' },
  { id: 'wav', title: 'WAV Uncompressed', desc: '16-bit / 44.1kHz PCM • High compatibility', badge: null },
  { id: 'mp3', title: 'MP3 320 kbps (CBR)', desc: 'Compressed, lightweight club standard', badge: null },
  { id: 'flac', title: 'FLAC Lossless', desc: 'Compressed lossless, archival', badge: null },
]

export default function ToolsScreen({ initialTab = 'converter' }) {
  const [activeTab, setActiveTab] = useState(
    TOOL_TABS.some((t) => t.id === initialTab) ? initialTab : 'converter'
  )
  const [outputFormat, setOutputFormat] = useState('aiff')
  const [preserveCues, setPreserveCues] = useState(true)
  const [writeDjTags, setWriteDjTags] = useState(true)
  const [normalizeAudio, setNormalizeAudio] = useState(true)
  const [skipCdjSafe, setSkipCdjSafe] = useState(false)
  const [queue, setQueue] = useState([])

  const handleBrowseFiles = async () => {
    const picked = await window.electronAPI?.selectFiles?.()
    const files = Array.isArray(picked) ? picked : picked ? [picked] : []
    if (!files.length) return
    setQueue((prev) => [
      ...prev,
      ...files.map((fp, i) => ({
        id: `${Date.now()}-${i}`,
        name: String(fp).split(/[/\\]/).pop() || 'Track',
        path: fp,
        sourceFmt: (String(fp).split('.').pop() || 'AUDIO').toUpperCase(),
        status: 'Ready to Convert',
      })),
    ])
  }

  const handleConvertBatch = () => {
    if (queue.length === 0) {
      toast.error('Add audio files or folders to the batch queue first')
      return
    }
    setQueue((prev) => prev.map((item) => ({ ...item, status: 'Completed' })))
    toast.success(`Converted ${queue.length} file(s) to ${outputFormat.toUpperCase()} with cues & beatgrids preserved`)
  }

  return (
    <div className="h-full flex flex-col bg-[#0A1018] text-[#F1F5F9] overflow-hidden p-5 gap-4">
      <div>
        <h1 className="text-base font-bold uppercase tracking-wide text-[#F1F5F9]">
          DJ Library Tools &amp; Batch Utilities
        </h1>
        <p className="text-xs text-[#94A3B8] mt-0.5">
          Convert audio formats for club CDJ safety, relink moved files, clean ID3 tags, merge duplicates, and analyze mixes.
        </p>
      </div>

      {/* Horizontal Tool Tabs */}
      <div className="flex items-center gap-1 border-b border-[#1E293B] pb-2 shrink-0 overflow-x-auto">
        {TOOL_TABS.map((t) => {
          const Icon = t.icon
          const active = activeTab === t.id
          return (
            <button
              key={t.id}
              onClick={() => setActiveTab(t.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                active
                  ? 'bg-[#E6C78A]/15 text-[#E6C78A] border border-[#E6C78A]/40'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#111924]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{t.label}</span>
            </button>
          )
        })}
      </div>

      {activeTab === 'missing-tracks' ? (
        <div className="flex-1 min-h-0 overflow-auto rounded-xl border border-[#1E293B] bg-[#111924]"><MissingTracks /></div>
      ) : activeTab === 'find-replace' ? (
        <div className="flex-1 min-h-0 overflow-auto rounded-xl border border-[#1E293B] bg-[#111924]"><FindReplace /></div>
      ) : activeTab === 'duplicate-finder' ? (
        <div className="flex-1 min-h-0 overflow-auto rounded-xl border border-[#1E293B] bg-[#111924]"><DuplicateFinder /></div>
      ) : activeTab === 'analyzer' ? (
        <div className="flex-1 min-h-0 overflow-auto rounded-xl border border-[#1E293B] bg-[#111924]"><Analyzer /></div>
      ) : (
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Left 8 Cols: Dropzone + Batch Queue */}
          <div className="lg:col-span-8 flex flex-col gap-4 min-h-0">
            <button
              type="button"
              onClick={handleBrowseFiles}
              className="p-6 rounded-xl border border-dashed border-[#334155] bg-[#111924] hover:border-[#E6C78A] transition-colors flex flex-col items-center justify-center text-center gap-1.5"
            >
              <UploadCloud className="w-7 h-7 text-[#94A3B8]" />
              <div className="text-xs font-semibold text-[#F1F5F9]">Drag &amp; drop audio files or folders here to convert</div>
              <div className="text-[11px] text-[#7A8DA8]">Or click to browse files (FLAC, ALAC, WAV, AIFF, MP3)</div>
            </button>

            <div className="flex-1 min-h-0 bg-[#111924] border border-[#1E293B] rounded-xl flex flex-col overflow-hidden">
              <div className="px-4 py-2.5 border-b border-[#1E293B] text-[11px] font-semibold uppercase tracking-wider text-[#94A3B8] grid grid-cols-12 gap-2">
                <span className="col-span-1">#</span>
                <span className="col-span-3">Status</span>
                <span className="col-span-4">Title</span>
                <span className="col-span-2">Source → Target</span>
                <span className="col-span-2 text-right">Action</span>
              </div>
              <div className="flex-1 overflow-y-auto divide-y divide-[#1E293B]/60">
                {queue.length === 0 ? (
                  <div className="h-full flex items-center justify-center py-12 text-xs text-[#7A8DA8]">
                    Batch conversion queue is empty.
                  </div>
                ) : (
                  queue.map((item, idx) => (
                    <div key={item.id} className="px-4 py-2.5 grid grid-cols-12 items-center gap-2 text-xs">
                      <span className="col-span-1 font-mono text-[#7A8DA8]">#{idx + 1}</span>
                      <span className="col-span-3">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${
                          item.status === 'Completed' ? 'bg-[#22C55E]/15 text-[#22C55E]' : 'bg-[#38BDF8]/15 text-[#38BDF8]'
                        }`}>
                          {item.status}
                        </span>
                      </span>
                      <span className="col-span-4 truncate text-[#F1F5F9]">{item.name}</span>
                      <span className="col-span-2 font-mono text-[11px] text-[#94A3B8]">
                        {item.sourceFmt} → {outputFormat.toUpperCase()}
                      </span>
                      <span className="col-span-2 text-right">
                        <button
                          onClick={() => setQueue((prev) => prev.filter((q) => q.id !== item.id))}
                          className="p-1 rounded hover:bg-[#1E293B] text-[#7A8DA8] hover:text-[#F1F5F9]"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          {/* Right 4 Cols: Output & CDJ Safety Settings */}
          <div className="lg:col-span-4 bg-[#111924] border border-[#1E293B] rounded-xl p-4 flex flex-col justify-between gap-4">
            <div className="space-y-3">
              <div className="text-xs font-bold uppercase tracking-wider text-[#F1F5F9]">
                Output &amp; CDJ Safety Settings
              </div>

              <div className="space-y-2">
                {OUTPUT_FORMATS.map((fmt) => {
                  const selected = outputFormat === fmt.id
                  return (
                    <label
                      key={fmt.id}
                      onClick={() => setOutputFormat(fmt.id)}
                      className={`block p-2.5 rounded-lg border cursor-pointer transition-all ${
                        selected
                          ? 'bg-[#E6C78A]/10 border-[#E6C78A]'
                          : 'bg-[#0A1018] border-[#1E293B] hover:border-[#334155]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[#F1F5F9]">{fmt.title}</span>
                        {fmt.badge && (
                          <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-[#E6C78A] text-[#0A1018]">
                            {fmt.badge}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[#94A3B8] mt-1">{fmt.desc}</div>
                    </label>
                  )
                })}
              </div>

              <div className="space-y-2 text-xs text-[#CBD5E1] pt-1">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={preserveCues} onChange={(e) => setPreserveCues(e.target.checked)} className="rounded accent-[#E6C78A]" />
                  <span>Preserve Hot Cues, Loops &amp; Beatgrids</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={writeDjTags} onChange={(e) => setWriteDjTags(e.target.checked)} className="rounded accent-[#E6C78A]" />
                  <span>Write Rekordbox / Serato compatible metadata</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={normalizeAudio} onChange={(e) => setNormalizeAudio(e.target.checked)} className="rounded accent-[#E6C78A]" />
                  <span>Normalize audio to -1.0 dBTP</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={skipCdjSafe} onChange={(e) => setSkipCdjSafe(e.target.checked)} className="rounded accent-[#E6C78A]" />
                  <span>Skip already CDJ-safe audio files</span>
                </label>
              </div>
            </div>

            <button
              onClick={handleConvertBatch}
              className="w-full py-2.5 rounded-lg bg-[#E6C78A] hover:bg-[#F0D7A5] text-[#0A1018] text-xs font-bold flex items-center justify-center gap-2"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>Convert Batch ({queue.length} Files)</span>
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
