import assert from 'node:assert/strict'
import { evaluateExportCompatibility } from '../src/library/compatibilityEngine.js'
import { generateM3u, parseM3u, generateTraktorNml, parseTraktorNml } from '../src/library/formats/simple.js'
import { generateVirtualDjXml, parseVirtualDjXml } from '../src/library/formats/virtualdj.js'

async function run() {
  const sampleTracks = [
    {
      id: 't1',
      sourceId: 't1',
      title: 'Midnight Groove',
      artist: 'DJ Nova',
      album: 'Club Tools',
      path: '/Music/DJ Nova/Midnight Groove.mp3',
      filename: 'Midnight Groove.mp3',
      bpm: 126,
      key: '8A',
      duration: 300,
      sampleRate: 44100,
      color: '#FF0000',
      cues: [
        { kind: 'hot', slot: 0, position: 16.5, name: 'Drop 1' },
        { kind: 'memory', slot: 0, position: 64.0, name: 'Breakdown' },
      ],
      loops: [{ slot: 1, start: 32.0, end: 40.0, name: '8-Bar Loop' }],
      beatgrid: { bpm: 126, anchor: 0.25 },
    },
  ]
  const samplePlaylists = [
    { id: 'pl1', sourceId: 'pl1', name: 'Peak Hour', trackIds: ['t1'] },
  ]

  // 1. Compatibility Engine (3-layer schema + explicit warnings)
  const m3uCompat = evaluateExportCompatibility({ tracks: sampleTracks, playlists: samplePlaylists, profileId: 'generic-usb' })
  assert.equal(m3uCompat.compatible, true, 'MP3 should be audio-compatible for M3U8')
  assert.ok(m3uCompat.performanceMetadata.lostFields.includes('hotCues'), 'M3U8 must report lost hot cues')
  assert.ok(m3uCompat.performanceMetadata.lostFields.includes('loops'), 'M3U8 must report lost loops')
  assert.ok(m3uCompat.performanceMetadata.lostFields.includes('beatgrid'), 'M3U8 must report lost beatgrid')
  assert.ok(m3uCompat.allWarnings.length >= 4, 'M3U8 must surface explicit metadata loss warnings')

  const traktorCompat = evaluateExportCompatibility({ tracks: sampleTracks, playlists: samplePlaylists, profileId: 'traktor' })
  assert.equal(traktorCompat.compatible, true, 'MP3 should be audio-compatible for Traktor')
  assert.ok(traktorCompat.performanceMetadata.preservedFields.includes('hotCues'), 'Traktor preserves hot cues')
  assert.ok(traktorCompat.performanceMetadata.preservedFields.includes('beatgrid'), 'Traktor preserves beatgrid')
  assert.ok(traktorCompat.performanceMetadata.lostFields.includes('memoryCues'), 'Traktor must flag unsupported memory cues')

  const vdjCompat = evaluateExportCompatibility({ tracks: sampleTracks, playlists: samplePlaylists, profileId: 'virtualdj' })
  assert.equal(vdjCompat.compatible, true, 'MP3 should be audio-compatible for VirtualDJ')
  assert.ok(vdjCompat.performanceMetadata.preservedFields.includes('memoryCues'), 'VirtualDJ preserves memory cues')

  // 2. Standard Audio + Relative M3U8 round-trip
  const m3uText = generateM3u(
    { tracks: [{ ...sampleTracks[0], path: '../Music/DJ Nova/Midnight Groove.mp3' }] },
    { playlistName: 'Peak Hour' }
  )
  assert.ok(m3uText.includes('#EXTM3U'), 'M3U8 must include #EXTM3U header')
  assert.ok(m3uText.includes('../Music/DJ Nova/Midnight Groove.mp3'), 'M3U8 must preserve relative path')
  const parsedM3u = parseM3u(m3uText, { baseDir: '/USB/Playlists' })
  assert.equal(parsedM3u.tracks.length, 1, 'Parsed M3U8 must contain 1 track')

  // 3. VirtualDJ database.xml round-trip
  const vdjXml = generateVirtualDjXml({ tracks: sampleTracks, playlists: samplePlaylists })
  assert.ok(vdjXml.includes('<VirtualDJ_Database'), 'VirtualDJ XML must have root element')
  const parsedVdj = parseVirtualDjXml(vdjXml)
  assert.equal(parsedVdj.tracks.length, 1, 'Parsed VirtualDJ XML must contain 1 track')
  assert.equal(parsedVdj.tracks[0].bpm, 126, 'VirtualDJ XML must preserve BPM')
  assert.equal(parsedVdj.tracks[0].key, '8A', 'VirtualDJ XML must preserve Key')
  assert.ok(parsedVdj.tracks[0].cues.length >= 1, 'VirtualDJ XML must preserve cues')
  assert.ok(parsedVdj.tracks[0].loops.length >= 1, 'VirtualDJ XML must preserve loops')

  // 4. Native Instruments Traktor collection.nml round-trip
  const nmlXml = generateTraktorNml({ tracks: sampleTracks, playlists: samplePlaylists })
  assert.ok(nmlXml.includes('<NML VERSION="19">'), 'Traktor NML must have NML root')
  assert.ok(nmlXml.includes('<COLLECTION ENTRIES="1">'), 'Traktor NML must have COLLECTION')
  assert.ok(nmlXml.includes('<PLAYLISTS>'), 'Traktor NML must have PLAYLISTS')
  const parsedTraktor = parseTraktorNml(nmlXml)
  assert.equal(parsedTraktor.tracks.length, 1, 'Parsed Traktor NML must contain 1 track')
  assert.equal(parsedTraktor.tracks[0].bpm, 126, 'Traktor NML must preserve BPM')
  assert.ok(parsedTraktor.tracks[0].cues.length >= 1, 'Traktor NML must preserve hot cues')
  assert.ok(parsedTraktor.tracks[0].loops.length >= 1, 'Traktor NML must preserve loops')
  assert.ok(parsedTraktor.playlists.length >= 1, 'Traktor NML must preserve playlists')

  console.log('Step 4 compatibility engine & M3U8/VirtualDJ/Traktor export tests passed!')
}

run().catch((err) => {
  console.error(err)
  process.exit(1)
})
