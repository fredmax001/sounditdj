import path from 'path'
import fs from 'fs-extra'

import { SOURCE_FORMATS, createLibrary, createTrack, createPlaylist } from '../model.js'
import { loadSeratoLibrary, parseSeratoDatabase, parseSeratoCrate } from './serato.js'
import { parseRekordboxXml } from './rekordboxXml.js'
import { parseVirtualDjXml } from './virtualdj.js'
import { parseAppleMusicXml, parseAppleMusicBinary } from './appleMusic.js'
import { loadFolderLibrary, parseCsv, parseJson, parseM3u, parseTraktorNml } from './simple.js'
import { parsePdb, PDB_COLORS, TABLE_TYPES } from '../pioneer/pdb.js'

export const ADAPTERS = [
  { id: SOURCE_FORMATS.SERATO, label: 'Serato DJ', formats: ['database V2', '.crate'], canImport: true, canExport: true },
  { id: SOURCE_FORMATS.REKORDBOX_XML, label: 'Rekordbox XML', formats: ['.xml'], canImport: true, canExport: true },
  { id: 'rekordbox-usb', label: 'Rekordbox USB (export.pdb)', formats: ['.pdb', 'PIONEER'], canImport: true, canExport: true },
  { id: SOURCE_FORMATS.VIRTUALDJ, label: 'VirtualDJ XML', formats: ['.xml'], canImport: true, canExport: true },
  { id: SOURCE_FORMATS.APPLE_MUSIC, label: 'Apple Music / iTunes XML', formats: ['.xml', '.plist'], canImport: true, canExport: true },
  { id: SOURCE_FORMATS.TRAKTOR, label: 'Traktor NML', formats: ['.nml'], canImport: true, canExport: true },
  { id: SOURCE_FORMATS.M3U, label: 'M3U / M3U8', formats: ['.m3u', '.m3u8'], canImport: true, canExport: true },
  { id: SOURCE_FORMATS.CSV, label: 'CSV', formats: ['.csv'], canImport: true, canExport: true },
  { id: SOURCE_FORMATS.JSON, label: 'Sound It DJ JSON', formats: ['.json'], canImport: true, canExport: true },
  { id: SOURCE_FORMATS.FOLDER, label: 'Folder scan', formats: [], canImport: true, canExport: false },
]

export function parseRekordboxPdbLibrary(buffer, rootDir = null) {
  const parsed = parsePdb(buffer)
  const library = createLibrary('rekordbox-usb')
  const artists = new Map((parsed.rows[TABLE_TYPES.ARTISTS] || []).map((row) => [row.id, row.name]))
  const albums = new Map((parsed.rows[TABLE_TYPES.ALBUMS] || []).map((row) => [row.id, row.name]))
  const genres = new Map((parsed.rows[TABLE_TYPES.GENRES] || []).map((row) => [row.id, row.name]))
  const keys = new Map((parsed.rows[TABLE_TYPES.KEYS] || []).map((row) => [row.id, row.name]))
  const colors = new Map(PDB_COLORS.map((c) => [c.id, c.hex]))

  const trackIdMap = new Map()
  for (const row of parsed.rows[TABLE_TYPES.TRACKS] || []) {
    const rawPath = row.filePath || ''
    const resolvedPath = rootDir && rawPath.startsWith('/')
      ? path.join(rootDir, rawPath.replace(/^\/+/, '').split('/').join(path.sep))
      : rawPath
    const sourceId = `pdb-track-${row.id}`
    trackIdMap.set(row.id, sourceId)
    library.tracks.push(createTrack({
      sourceId,
      title: row.title || path.basename(resolvedPath || row.filename || `Track ${row.id}`),
      artist: artists.get(row.artistId) || null,
      album: albums.get(row.albumId) || null,
      genre: genres.get(row.genreId) || null,
      key: keys.get(row.keyId) || null,
      bpm: row.bpm > 0 ? Number(row.bpm) : null,
      duration: row.duration > 0 ? Number(row.duration) : null,
      path: resolvedPath || null,
      filename: row.filename || (resolvedPath ? path.basename(resolvedPath) : null),
      fileSize: row.fileSize || null,
      bitrate: row.bitrate || null,
      sampleRate: row.sampleRate || null,
      trackNumber: row.trackNumber || null,
      discNumber: row.discNumber || null,
      year: row.year || null,
      rating: row.rating || null,
      playCount: row.playCount || null,
      color: colors.get(row.colorId) || null,
      comment: row.comment || null,
      dateAdded: row.dateAdded || null,
      sourceMeta: {
        pdbTrackId: row.id,
        usbPath: rawPath,
        analysisPath: row.analysisPath || null,
      },
    }))
  }

  const entryRows = parsed.rows[TABLE_TYPES.PLAYLIST_ENTRIES] || []
  const tracksByPlaylist = new Map()
  for (const entry of entryRows) {
    if (!tracksByPlaylist.has(entry.playlistId)) tracksByPlaylist.set(entry.playlistId, [])
    tracksByPlaylist.get(entry.playlistId).push(entry)
  }

  const treeRows = parsed.rows[TABLE_TYPES.PLAYLIST_TREE] || []
  const playlistIdMap = new Map(treeRows.map((row) => [row.id, `pdb-playlist-${row.id}`]))
  for (const row of treeRows) {
    const entries = (tracksByPlaylist.get(row.id) || []).sort((a, b) => a.entryIndex - b.entryIndex)
    const trackIds = entries.map((e) => trackIdMap.get(e.trackId)).filter(Boolean)
    library.playlists.push(createPlaylist({
      sourceId: playlistIdMap.get(row.id),
      name: row.name || (row.isFolder ? 'Folder' : 'Playlist'),
      isFolder: Boolean(row.isFolder),
      parentId: row.parentId ? playlistIdMap.get(row.parentId) || null : null,
      trackIds,
      sourceTrackRefs: trackIds,
    }))
  }
  return library
}

export function detectXmlFormat(text) {
  const sample = String(text || '').slice(0, 4096)
  if (/<DJ_PLAYLISTS\b/i.test(sample)) return SOURCE_FORMATS.REKORDBOX_XML
  if (/<VirtualDJ_Database\b/i.test(sample) || /<VirtualDJ_DataBase\b/i.test(sample)) return SOURCE_FORMATS.VIRTUALDJ
  if (/<plist\b/i.test(sample) || /<key>Tracks<\/key>/i.test(sample)) return SOURCE_FORMATS.APPLE_MUSIC
  return null
}

/**
 * Detect and parse a supported library file/folder.
 * @param {string} target path to a file or directory
 * @param {object} options { format, relink, enrichTags, readMetadata }
 */
export async function importLibraryPath(target, options = {}) {
  const absolute = path.resolve(target)
  if (!(await fs.pathExists(absolute))) {
    throw new Error(`Import path does not exist: ${absolute}`)
  }
  const stats = await fs.stat(absolute)

  if (stats.isDirectory()) {
    const pdbCandidates = [
      path.join(absolute, 'PIONEER', 'rekordbox', 'export.pdb'),
      path.join(absolute, '.PIONEER', 'rekordbox', 'export.pdb'),
    ]
    for (const pdbPath of pdbCandidates) {
      if (await fs.pathExists(pdbPath)) {
        return markMissingFiles(parseRekordboxPdbLibrary(await fs.readFile(pdbPath), absolute))
      }
    }
    const seratoSubdir = path.join(absolute, '_Serato_')
    if (await fs.pathExists(seratoSubdir)) {
      const hasSubdirSerato = await fs.pathExists(path.join(seratoSubdir, 'database V2'))
        || await fs.pathExists(path.join(seratoSubdir, 'Subcrates'))
        || await fs.pathExists(path.join(seratoSubdir, 'SubCrates'))
        || await fs.pathExists(path.join(seratoSubdir, 'Crates'))
      if (hasSubdirSerato) {
        return loadSeratoLibrary(seratoSubdir, options)
      }
    }
    const isSerato = await fs.pathExists(path.join(absolute, 'database V2'))
      || await fs.pathExists(path.join(absolute, 'Subcrates'))
      || await fs.pathExists(path.join(absolute, 'SubCrates'))
      || await fs.pathExists(path.join(absolute, 'Crates'))
    if (isSerato) {
      return loadSeratoLibrary(absolute, options)
    }
    return loadFolderLibrary(absolute, options)
  }

  const extension = path.extname(absolute).toLowerCase()
  const fileName = path.basename(absolute)
  let format = options.format || detectFileFormat(absolute, fileName, extension)
  if (!format && (extension === '.xml' || extension === '.plist')) {
    format = 'xml-auto'
  }
  if (!format) throw new Error(`Unsupported import format: ${fileName}`)

  if (format === 'rekordbox-usb' || extension === '.pdb') {
    const parentRoot = absolute.replace(/[\\/]PIONEER[\\/]rekordbox[\\/][^\\/]+$/i, '')
    const rootDir = parentRoot !== absolute ? parentRoot : null
    return markMissingFiles(parseRekordboxPdbLibrary(await fs.readFile(absolute), rootDir))
  }

  if (format === SOURCE_FORMATS.SERATO) {
    const buffer = await fs.readFile(absolute)
    if (fileName === 'database V2') return parseSeratoDatabase(buffer)
    const paths = parseSeratoCrate(buffer)
    const library = createLibrary(SOURCE_FORMATS.SERATO)
    library.playlists.push({
      sourceId: 'crate-playlist',
      name: path.basename(absolute, '.crate'),
      parentId: null,
      isFolder: false,
      trackIds: paths.map((_, index) => `crate-${index + 1}`),
      sourceTrackRefs: paths.map((_, index) => `crate-${index + 1}`),
      children: [],
    })
    for (const [index, filePath] of paths.entries()) {
      library.tracks.push({
        ...createLibraryTrackBase(filePath, index),
      })
    }
    return markMissingFiles(library)
  }

  if (format === SOURCE_FORMATS.FOLDER) {
    return loadFolderLibrary(absolute, options)
  }

  if (extension === '.m3u' || extension === '.m3u8') {
    return markMissingFiles(parseM3u(await fs.readFile(absolute, 'utf8'), { baseDir: path.dirname(absolute), name: path.basename(absolute, extension) }))
  }
  if (extension === '.csv') {
    return markMissingFiles(parseCsv(await fs.readFile(absolute, 'utf8'), { baseDir: path.dirname(absolute), name: path.basename(absolute, extension) }))
  }
  if (extension === '.json') {
    return markMissingFiles(parseJson(await fs.readFile(absolute, 'utf8')))
  }
  if (extension === '.nml') {
    return markMissingFiles(parseTraktorNml(await fs.readFile(absolute, 'utf8')))
  }
  if (extension === '.xml' || extension === '.plist' || format === 'xml-auto') {
    const raw = await fs.readFile(absolute)
    if (raw.subarray(0, 8).toString('ascii') === 'bplist00') {
      return markMissingFiles(await parseAppleMusicBinary(raw))
    }
    const text = raw.toString('utf8')
    const detected = (format && format !== 'xml-auto' ? format : null) || detectXmlFormat(text)
    if (detected === SOURCE_FORMATS.REKORDBOX_XML) return markMissingFiles(parseRekordboxXml(text))
    if (detected === SOURCE_FORMATS.VIRTUALDJ) return markMissingFiles(parseVirtualDjXml(text))
    if (detected === SOURCE_FORMATS.APPLE_MUSIC) return markMissingFiles(parseAppleMusicXml(text))
    throw new Error('XML file is not a recognised rekordbox, VirtualDJ or Apple Music export')
  }

  throw new Error(`Unsupported import format: ${fileName}`)
}

function detectFileFormat(absolute, fileName, extension) {
  if (fileName === 'database V2' || extension === '.crate') return SOURCE_FORMATS.SERATO
  if (extension === '.pdb' || fileName === 'export.pdb') return 'rekordbox-usb'
  if (extension === '.nml') return SOURCE_FORMATS.TRAKTOR
  if (extension === '.m3u' || extension === '.m3u8') return SOURCE_FORMATS.M3U
  if (extension === '.csv') return SOURCE_FORMATS.CSV
  if (extension === '.json') return SOURCE_FORMATS.JSON
  if (extension === '.xml' || extension === '.plist') return null
  return null
}

function createLibraryTrackBase(filePath, index) {
  return {
    sourceId: `crate-${index + 1}`,
    title: path.basename(filePath).replace(/\.[^.]+$/, ''),
    artist: null,
    album: null,
    albumArtist: null,
    genre: null,
    comment: null,
    composer: null,
    bpm: null,
    key: null,
    duration: null,
    path: filePath,
    filename: path.basename(filePath),
    fileSize: null,
    bitrate: null,
    sampleRate: null,
    trackNumber: null,
    discNumber: null,
    year: null,
    rating: null,
    color: null,
    dateAdded: null,
    playCount: null,
    cues: [],
    loops: [],
    beatgrid: null,
    tags: [],
    streaming: false,
    protected: false,
    missing: false,
    sourceMeta: {},
  }
}

export async function markMissingFiles(library) {
  for (const track of library.tracks || []) {
    if (!track.path || track.streaming || track.protected) continue
    if (/^[a-z]+:\/\//i.test(track.path)) continue
    try {
      track.missing = !(await fs.pathExists(track.path))
    } catch {
      track.missing = true
    }
  }
  return library
}

export async function importBuffer(buffer, fileName, options = {}) {
  const safeName = path.basename(String(fileName || ''))
  const extension = path.extname(safeName).toLowerCase()
  if (extension === '.pdb' || safeName === 'export.pdb') {
    return markMissingFiles(parseRekordboxPdbLibrary(buffer, options.rootDir || null))
  }
  if ((extension === '.xml' || extension === '.plist') && Buffer.isBuffer(buffer) && buffer.subarray(0, 8).toString('ascii') === 'bplist00') {
    return markMissingFiles(await parseAppleMusicBinary(buffer))
  }
  const text = buffer.toString('utf8')
  if (extension === '.xml' || extension === '.plist') {
    const detected = detectXmlFormat(text)
    if (detected === SOURCE_FORMATS.REKORDBOX_XML) return markMissingFiles(parseRekordboxXml(text))
    if (detected === SOURCE_FORMATS.VIRTUALDJ) return markMissingFiles(parseVirtualDjXml(text))
    if (detected === SOURCE_FORMATS.APPLE_MUSIC) return markMissingFiles(parseAppleMusicXml(text))
    throw new Error('Unrecognised XML export')
  }
  if (extension === '.crate') {
    const tempDir = options.tempDir || null
    if (!tempDir) throw new Error('Crate import needs a temporary directory')
    const tempPath = path.join(tempDir, safeName)
    await fs.writeFile(tempPath, buffer)
    try {
      return await importLibraryPath(tempPath, options)
    } finally {
      await fs.remove(tempPath).catch(() => {})
    }
  }
  if (extension === '.m3u' || extension === '.m3u8') return markMissingFiles(parseM3u(text, options))
  if (extension === '.csv') return markMissingFiles(parseCsv(text, options))
  if (extension === '.json') return markMissingFiles(parseJson(text))
  if (extension === '.nml') return markMissingFiles(parseTraktorNml(text))
  throw new Error(`Unsupported import format: ${fileName}`)
}
