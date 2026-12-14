import assert from 'node:assert/strict'
import {
  toCanonicalTrack,
  toCanonicalPlaylistNode,
  reorderOrderedTrackIds,
} from '../src/library/canonicalMapper.js'
import { detectDuplicateGroups } from '../src/library/duplicates.js'

async function run() {
  // 1. Canonical track, cue, loop, and beatgrid mapping (seconds -> ms)
  const rawTrack = {
    id: 'trk-1',
    path: '/Music/Track1.mp3',
    title: 'Groove City',
    artist: 'DJ One',
    bpm: 124,
    key: '8A',
    duration: 210.5,
    comment: 'Peak opener',
    cues: [{ slot: 0, kind: 'hot', position: 12.25, name: 'Intro', color: '#FF0000' }],
    loops: [{ slot: 1, start_position: 32.0, end_position: 40.5, name: 'Break Loop', color: '#00FF00' }],
    beatgrid: { bpm: 124, anchor: 0.125, markers: [{ position: 0.125, bpm: 124, beat: 1 }] },
  }

  const canonical = toCanonicalTrack(rawTrack)
  assert.equal(canonical.id, 'trk-1')
  assert.equal(canonical.filePath, '/Music/Track1.mp3')
  assert.equal(canonical.durationMs, 210500)
  assert.equal(canonical.comments, 'Peak opener')
  assert.equal(canonical.cues[0].type, 'hot')
  assert.equal(canonical.cues[0].positionMs, 12250)
  assert.equal(canonical.loops[0].startMs, 32000)
  assert.equal(canonical.loops[0].endMs, 40500)
  assert.equal(canonical.beatgrid.firstBeatMs, 125)
  assert.equal(canonical.beatgrid.markers[0].positionMs, 125)

  // 2. Canonical playlist node & deterministic reordering
  const pl = toCanonicalPlaylistNode({
    id: 'pl-1',
    name: 'Warmup',
    tracks: [
      { id: 't-b', position: 2 },
      { id: 't-a', position: 1 },
      { id: 't-c', position: 3 },
    ],
  })
  assert.deepEqual(pl.orderedTrackIds, ['t-a', 't-b', 't-c'], 'Should sort by explicit integer position')
  const reordered = reorderOrderedTrackIds(pl.orderedTrackIds, 2, 0)
  assert.deepEqual(reordered, ['t-c', 't-a', 't-b'], 'Should deterministically move index 2 to 0')

  // 3. Duplicate detection across library tracks
  const dupResult = await detectDuplicateGroups({
    tracks: [
      { id: 'd1', title: 'Same Song', artist: 'Artist X', path: '/a/Same Song.mp3', duration: 200, bitrate: 320 },
      { id: 'd2', title: 'Same Song', artist: 'Artist X', path: '/b/Same Song.mp3', duration: 200, bitrate: 128 },
    ],
    playlists: [],
    computeHashes: false,
    computeFingerprints: false,
  })
  assert.ok(dupResult.groups.length >= 1, 'Should detect duplicate metadata group')

  console.log('Core library stabilization tests (canonical mapper, playlist reorder, duplicates) passed!')
}

run().catch((err) => {
  console.error(err)
  process.exit(1)
})
