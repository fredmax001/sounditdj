/**
 * Canonical Sound It DJ Library Contracts
 *
 * Single source of truth for normalized tracks, cue points, saved loops,
 * beatgrids, and hierarchical playlist nodes across all adapters, database
 * layers, and UI views.
 */

export type CueType = 'hot' | 'memory'

export interface CuePoint {
  slot: number
  type: CueType
  positionMs: number
  label?: string | null
  colorHex?: string | null
}

export interface SavedLoop {
  slot: number
  startMs: number
  endMs: number
  label?: string | null
  colorHex?: string | null
}

export interface BeatgridMarker {
  positionMs: number
  bpm: number
  beatNumber?: number | null
}

export interface Beatgrid {
  bpm: number | null
  firstBeatMs: number | null
  markers: BeatgridMarker[]
}

export interface Track {
  id: string
  filePath: string
  fileHash?: string | null
  title: string
  artist?: string | null
  album?: string | null
  bpm?: number | null
  key?: string | null
  durationMs?: number | null
  rating?: number | null
  comments?: string | null
  color?: string | null
  bitrate?: number | null
  sampleRate?: number | null
  genre?: string | null
  year?: number | null
  format?: string | null
  fileSize?: number | null
  trackNumber?: number | null
  cues?: CuePoint[]
  loops?: SavedLoop[]
  beatgrid?: Beatgrid | null
  missing?: boolean
  dateAdded?: string | null
}

export interface PlaylistNode {
  id: string
  name: string
  parentId: string | null
  isFolder: boolean
  orderedTrackIds: string[]
  children?: PlaylistNode[]
}

export interface CanonicalLibrary {
  tracks: Track[]
  playlists: PlaylistNode[]
}
