/**
 * Canonical Library Mapper
 *
 * Bridges Sound It DJ's internal JS/SQLite track, cue, loop, beatgrid, and
 * playlist shapes to the locked TypeScript contracts in src/contracts/canonicalLibrary.ts.
 */

export function toCanonicalCuePoint(cue, fallbackSlot = 0) {
  if (!cue) return null
  const posSec = Number(cue.position)
  const positionMs = Number.isFinite(Number(cue.positionMs))
    ? Math.round(Number(cue.positionMs))
    : Number.isFinite(posSec)
    ? Math.round(posSec * 1000)
    : 0
  return {
    slot: Number.isFinite(Number(cue.slot)) ? Number(cue.slot) : fallbackSlot,
    type: cue.type === 'memory' || cue.kind === 'memory' ? 'memory' : 'hot',
    positionMs,
    label: cue.label ?? cue.name ?? null,
    colorHex: cue.colorHex ?? cue.color ?? null,
  }
}

export function toCanonicalSavedLoop(loop, fallbackSlot = 0) {
  if (!loop) return null
  const startMs = Number.isFinite(Number(loop.startMs))
    ? Math.round(Number(loop.startMs))
    : Math.round((Number(loop.start_position ?? loop.start) || 0) * 1000)
  const endMs = Number.isFinite(Number(loop.endMs))
    ? Math.round(Number(loop.endMs))
    : Math.round((Number(loop.end_position ?? loop.end) || 0) * 1000)
  return {
    slot: Number.isFinite(Number(loop.slot)) ? Number(loop.slot) : fallbackSlot,
    startMs,
    endMs,
    label: loop.label ?? loop.name ?? null,
    colorHex: loop.colorHex ?? loop.color ?? null,
  }
}

export function toCanonicalBeatgrid(beatgrid, fallbackBpm = null) {
  if (!beatgrid && !fallbackBpm) return null
  let parsed = beatgrid
  if (typeof beatgrid === 'string') {
    try {
      parsed = JSON.parse(beatgrid)
    } catch {
      parsed = null
    }
  }
  const bpm = Number(parsed?.bpm ?? fallbackBpm) || null
  const firstBeatMs = Number.isFinite(Number(parsed?.firstBeatMs))
    ? Math.round(Number(parsed.firstBeatMs))
    : Number.isFinite(Number(parsed?.anchor))
    ? Math.round(Number(parsed.anchor) * 1000)
    : null
  const markers = Array.isArray(parsed?.markers)
    ? parsed.markers.map((m) => ({
        positionMs: Number.isFinite(Number(m.positionMs))
          ? Math.round(Number(m.positionMs))
          : Math.round((Number(m.position) || 0) * 1000),
        bpm: Number(m.bpm) || bpm || 0,
        beatNumber: m.beatNumber ?? m.beat ?? null,
      }))
    : []
  return { bpm, firstBeatMs, markers }
}

export function toCanonicalTrack(track) {
  if (!track) return null
  const durationMs = Number.isFinite(Number(track.durationMs))
    ? Math.round(Number(track.durationMs))
    : Number.isFinite(Number(track.duration))
    ? Math.round(Number(track.duration) * 1000)
    : null

  return {
    id: String(track.id),
    filePath: String(track.filePath || track.path || ''),
    fileHash: track.fileHash ?? track.file_hash ?? null,
    title: String(track.title || track.filename || 'Untitled Track'),
    artist: track.artist ?? null,
    album: track.album ?? null,
    bpm: Number(track.bpm) || null,
    key: track.key ?? null,
    durationMs,
    rating: track.rating != null ? Number(track.rating) : null,
    comments: track.comments ?? track.comment ?? null,
    color: track.color ?? null,
    bitrate: track.bitrate != null ? Number(track.bitrate) : null,
    sampleRate: track.sampleRate != null ? Number(track.sampleRate) : track.sample_rate != null ? Number(track.sample_rate) : null,
    genre: track.genre ?? null,
    year: track.year != null ? Number(track.year) : null,
    format: track.format ?? null,
    fileSize: track.fileSize != null ? Number(track.fileSize) : track.file_size != null ? Number(track.file_size) : null,
    trackNumber: track.trackNumber != null ? Number(track.trackNumber) : track.track_number != null ? Number(track.track_number) : null,
    cues: Array.isArray(track.cues) ? track.cues.map((c, i) => toCanonicalCuePoint(c, i)).filter(Boolean) : [],
    loops: Array.isArray(track.loops) ? track.loops.map((l, i) => toCanonicalSavedLoop(l, i)).filter(Boolean) : [],
    beatgrid: toCanonicalBeatgrid(track.beatgrid, track.bpm),
    missing: Boolean(track.missing),
    dateAdded: track.dateAdded ?? track.date_added ?? track.created_at ?? track.createdAt ?? null,
  }
}

export function toCanonicalPlaylistNode(node, isFolder = false) {
  if (!node) return null
  const orderedTrackIds = Array.isArray(node.orderedTrackIds)
    ? node.orderedTrackIds.map(String)
    : Array.isArray(node.trackIds)
    ? node.trackIds.map(String)
    : Array.isArray(node.tracks)
    ? [...node.tracks]
        .sort((a, b) => (Number(a.position) || 0) - (Number(b.position) || 0))
        .map((t) => String(typeof t === 'object' ? t.id : t))
    : []

  return {
    id: String(node.id),
    name: String(node.name || 'Untitled'),
    parentId: node.parentId ?? node.parent_id ?? node.folder_id ?? null,
    isFolder: Boolean(node.isFolder ?? isFolder),
    orderedTrackIds,
  }
}

export function reorderOrderedTrackIds(orderedTrackIds = [], fromIndex, toIndex) {
  const next = Array.isArray(orderedTrackIds) ? orderedTrackIds.map(String) : []
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= next.length ||
    toIndex >= next.length ||
    fromIndex === toIndex
  ) {
    return next
  }
  const [moved] = next.splice(fromIndex, 1)
  next.splice(toIndex, 0, moved)
  return next
}
