import React from 'react'
import { Loader2, Pause, Play, X } from 'lucide-react'
import usePlayerStore from '@store/playerStore'
import useLibraryStore from '@store/libraryStore'

function formatDurationClock(sec) {
  const s = Math.max(0, Number(sec) || 0)
  const mins = Math.floor(s / 60)
  const rem = s % 60
  const whole = Math.floor(rem)
  const cs = Math.floor((rem - whole) * 100)
  return `${String(mins).padStart(2, '0')}:${String(whole).padStart(2, '0')}.${String(cs).padStart(2, '0')}`
}

/**
 * Isolated leaf component for the 12Hz audio playhead clock.
 * Only this tiny span re-renders during playback ticks.
 */
export const DeckPlayheadTime = React.memo(function DeckPlayheadTime({ duration = 0 }) {
  const currentTime = usePlayerStore((s) => s.currentTime)
  return (
    <span className="font-mono text-xs tabular-nums text-[#E6C78A]">
      {formatDurationClock(currentTime)}{' '}
      <span className="text-[#64748B]">/ {formatDurationClock(duration)}</span>
    </span>
  )
})

/**
 * Isolated leaf component for background DSP analysis progress.
 * Prevents analysis ticks from cascading into TrackTable or Sidebar.
 */
export const AnalysisProgressLeaf = React.memo(function AnalysisProgressLeaf({ compact = false }) {
  const analysisProgress = useLibraryStore((s) => s.analysisProgress)
  const pauseAnalysisQueue = useLibraryStore((s) => s.pauseAnalysisQueue)
  const resumeAnalysisQueue = useLibraryStore((s) => s.resumeAnalysisQueue)
  const cancelAnalysisQueue = useLibraryStore((s) => s.cancelAnalysisQueue)

  if (!analysisProgress?.active) {
    return compact ? (
      <span className="text-[11px] text-[#64748B]">Background analysis idle</span>
    ) : null
  }

  const pct =
    analysisProgress.total > 0
      ? Math.round((analysisProgress.completed / analysisProgress.total) * 100)
      : 0

  if (compact) {
    return (
      <div className="flex items-center gap-2 min-w-0">
        <Loader2 className={`w-3.5 h-3.5 text-[#38BDF8] shrink-0 ${analysisProgress.paused ? '' : 'animate-spin'}`} />
        <span className="text-[11px] font-mono text-[#CBD5E1] truncate">
          {analysisProgress.paused ? 'Paused' : 'Analyzing'} {analysisProgress.completed}/{analysisProgress.total}:{' '}
          {analysisProgress.currentTrackTitle}
        </span>
        <div className="w-24 h-1.5 rounded-full bg-[#1E293B] overflow-hidden shrink-0">
          <div className="h-full bg-[#38BDF8] transition-all duration-200" style={{ width: `${pct}%` }} />
        </div>
        <button
          onClick={analysisProgress.paused ? resumeAnalysisQueue : pauseAnalysisQueue}
          title={analysisProgress.paused ? 'Resume analysis' : 'Pause analysis'}
          className="p-0.5 rounded hover:bg-[#1E293B] text-[#94A3B8] hover:text-[#E6C78A]"
        >
          {analysisProgress.paused ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
        </button>
        <button
          onClick={cancelAnalysisQueue}
          title="Cancel analysis"
          className="p-0.5 rounded hover:bg-red-500/20 text-[#94A3B8] hover:text-red-400"
        >
          <X className="w-3 h-3" />
        </button>
      </div>
    )
  }

  return (
    <div className="px-4 py-1.5 bg-[#111924] border-b border-[#1E293B] flex items-center justify-between text-[11px] gap-3">
      <div className="flex items-center gap-2 min-w-0">
        <Loader2 className={`w-3.5 h-3.5 text-[#38BDF8] shrink-0 ${analysisProgress.paused ? '' : 'animate-spin'}`} />
        <span className="text-[#E2E8F0] font-mono truncate">
          {analysisProgress.paused ? 'Paused' : 'Analyzing'} {analysisProgress.completed}/{analysisProgress.total}:{' '}
          {analysisProgress.currentTrackTitle}
        </span>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        <button
          onClick={analysisProgress.paused ? resumeAnalysisQueue : pauseAnalysisQueue}
          className="px-2 py-0.5 rounded bg-[#1E293B] text-[#E2E8F0] hover:bg-[#283548] text-[10px] font-semibold"
        >
          {analysisProgress.paused ? 'Resume' : 'Pause'}
        </button>
        <button
          onClick={cancelAnalysisQueue}
          className="px-2 py-0.5 rounded bg-red-500/20 text-red-300 hover:bg-red-500/30 text-[10px] font-semibold"
        >
          Cancel
        </button>
      </div>
    </div>
  )
})
