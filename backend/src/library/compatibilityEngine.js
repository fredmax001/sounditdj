import path from 'path'

export const VERIFIED_EXPORT_PROFILES = Object.freeze({
  'generic-usb': {
    id: 'generic-usb',
    label: 'Standard Audio + M3U8',
    supportedExtensions: new Set(['.mp3', '.wav', '.aiff', '.aif', '.flac', '.m4a', '.aac', '.ogg', '.opus']),
    maxSampleRate: 192000,
    playlistFormat: 'Relative .m3u8 playlists + organized audio folder hierarchy',
    supportsFolders: true,
    hotCueLimit: 0,
    memoryCueLimit: 0,
    supportsLoops: false,
    supportsBeatgrid: false,
    supportsBpm: false,
    supportsKey: false,
    supportsTrackColor: false,
  },
  virtualdj: {
    id: 'virtualdj',
    label: 'VirtualDJ (database.xml)',
    supportedExtensions: new Set(['.mp3', '.wav', '.aiff', '.aif', '.flac', '.m4a', '.aac', '.ogg', '.opus', '.wma']),
    maxSampleRate: 192000,
    playlistFormat: 'VirtualDJ database.xml + .m3u/.vdjfolder playlists',
    supportsFolders: true,
    hotCueLimit: 8,
    memoryCueLimit: 8,
    supportsLoops: true,
    supportsBeatgrid: true,
    supportsBpm: true,
    supportsKey: true,
    supportsTrackColor: false,
  },
  traktor: {
    id: 'traktor',
    label: 'Native Instruments Traktor (collection.nml)',
    supportedExtensions: new Set(['.mp3', '.wav', '.aiff', '.aif', '.flac', '.m4a', '.aac', '.ogg']),
    maxSampleRate: 96000,
    playlistFormat: 'Traktor collection.nml COLLECTION + PLAYLISTS tree',
    supportsFolders: true,
    hotCueLimit: 8,
    memoryCueLimit: 0,
    supportsLoops: true,
    supportsBeatgrid: true,
    supportsBpm: true,
    supportsKey: true,
    supportsTrackColor: false,
  },
})

/**
 * Evaluate 3-layer compatibility (Audio Playback, Playlist Format, Performance Metadata)
 * for a set of tracks and playlist(s) against a target export profile.
 */
export function evaluateExportCompatibility({ tracks = [], playlists = [], profileId = 'generic-usb' } = {}) {
  const profile = VERIFIED_EXPORT_PROFILES[profileId] || VERIFIED_EXPORT_PROFILES['generic-usb']
  const audioIssues = []
  const metadataWarnings = []
  const playlistWarnings = []
  const lostFields = new Set()
  const preservedFields = new Set(['title', 'artist', 'album', 'duration'])

  let supportedAudioCount = 0
  let totalHotCues = 0
  let totalMemoryCues = 0
  let totalLoops = 0
  let tracksWithBeatgrid = 0
  let tracksWithBpm = 0
  let tracksWithKey = 0
  let tracksWithColor = 0
  let missingFiles = 0

  for (const track of tracks) {
    if (track.missing) missingFiles += 1
    const filePath = track.path || track.filePath || track.filename || ''
    const ext = path.extname(filePath).toLowerCase()
    const sr = Number(track.sampleRate || track.sample_rate) || 0

    if (ext && !profile.supportedExtensions.has(ext)) {
      audioIssues.push({
        trackId: track.id,
        title: track.title || track.filename || 'Track',
        reason: `Codec ${ext.toUpperCase()} may not be supported by ${profile.label}`,
      })
    } else if (sr > profile.maxSampleRate) {
      audioIssues.push({
        trackId: track.id,
        title: track.title || track.filename || 'Track',
        reason: `Sample rate ${sr} Hz exceeds ${profile.maxSampleRate} Hz limit`,
      })
    } else {
      supportedAudioCount += 1
    }

    const cues = Array.isArray(track.cues) ? track.cues : []
    const hotCues = cues.filter((c) => (c.kind || c.type || 'hot') === 'hot')
    const memCues = cues.filter((c) => (c.kind || c.type) === 'memory')
    totalHotCues += hotCues.length
    totalMemoryCues += memCues.length
    totalLoops += Array.isArray(track.loops) ? track.loops.length : 0
    if (track.beatgrid?.bpm || track.beatgrid?.firstBeatMs != null) tracksWithBeatgrid += 1
    if (Number(track.bpm) > 0) tracksWithBpm += 1
    if (track.key) tracksWithKey += 1
    if (track.color) tracksWithColor += 1
  }

  if (missingFiles > 0) {
    audioIssues.push({
      trackId: 'missing',
      title: `${missingFiles} missing file(s)`,
      reason: `${missingFiles} track(s) are missing on disk and cannot be copied`,
    })
  }

  if (profile.supportsBpm) preservedFields.add('bpm')
  else if (tracksWithBpm > 0) {
    lostFields.add('bpm')
    metadataWarnings.push(`BPM metadata (${tracksWithBpm} tracks) is not stored in ${profile.label} playlists (audio file tags remain intact).`)
  }

  if (profile.supportsKey) preservedFields.add('key')
  else if (tracksWithKey > 0) {
    lostFields.add('key')
    metadataWarnings.push(`Musical Key (${tracksWithKey} tracks) is not stored in ${profile.label} playlists.`)
  }

  if (profile.hotCueLimit > 0) preservedFields.add('hotCues')
  else if (totalHotCues > 0) {
    lostFields.add('hotCues')
    metadataWarnings.push(`${totalHotCues} Hot Cue(s) will NOT transfer to ${profile.label}.`)
  }

  if (profile.memoryCueLimit > 0) preservedFields.add('memoryCues')
  else if (totalMemoryCues > 0) {
    lostFields.add('memoryCues')
    metadataWarnings.push(`${totalMemoryCues} Memory Cue(s) will NOT transfer to ${profile.label}.`)
  }

  if (profile.supportsLoops) preservedFields.add('loops')
  else if (totalLoops > 0) {
    lostFields.add('loops')
    metadataWarnings.push(`${totalLoops} Saved Loop(s) will NOT transfer to ${profile.label}.`)
  }

  if (profile.supportsBeatgrid) preservedFields.add('beatgrid')
  else if (tracksWithBeatgrid > 0) {
    lostFields.add('beatgrid')
    metadataWarnings.push(`Beatgrid data (${tracksWithBeatgrid} tracks) will NOT transfer to ${profile.label}.`)
  }

  if (!profile.supportsTrackColor && tracksWithColor > 0) {
    lostFields.add('color')
    metadataWarnings.push(`Track color labels (${tracksWithColor} tracks) are not supported by ${profile.label}.`)
  }

  return {
    profileId: profile.id,
    profileLabel: profile.label,
    compatible: audioIssues.length === 0,
    audioPlayback: {
      supportedCount: supportedAudioCount,
      totalCount: tracks.length,
      issues: audioIssues,
    },
    playlistCompatibility: {
      format: profile.playlistFormat,
      playlistCount: playlists.length,
      supportsFolders: profile.supportsFolders,
      warnings: playlistWarnings,
    },
    performanceMetadata: {
      hotCueLimit: profile.hotCueLimit,
      memoryCueLimit: profile.memoryCueLimit,
      supportsLoops: profile.supportsLoops,
      supportsBeatgrid: profile.supportsBeatgrid,
      supportsBpm: profile.supportsBpm,
      supportsKey: profile.supportsKey,
      preservedFields: Array.from(preservedFields),
      lostFields: Array.from(lostFields),
      warnings: metadataWarnings,
    },
    allWarnings: [...audioIssues.map((i) => i.reason), ...playlistWarnings, ...metadataWarnings],
  }
}
