import { create } from 'zustand'
import axios, { getAuthToken } from '../config/axios.js'
import { analyzeTrackAudio } from '../utils/audioAnalyzer.js'

let savePlayDebounceTimer = null
function isCloudSyncEnabled(profileId) {
  return Boolean(getAuthToken()) && profileId !== 'local-offline' && profileId !== 'signed-out'
}
const PERSISTED_ANALYSIS_QUEUE_KEY = 'soundit_analysis_queue'
const PERSISTED_ANALYSIS_CHECKPOINT_PREFIX = 'soundit_analysis_job_v2'

function getProfileScopedStorageKey(baseKey, profileId = 'local-offline') {
  const pid = String(profileId || 'local-offline').trim() || 'local-offline'
  return `${baseKey}:${pid}`
}

function loadPersistedAnalysisQueue(profileId = 'local-offline') {
  try {
    if (!profileId || profileId === 'signed-out') return []
    const scopedRaw = localStorage.getItem(getProfileScopedStorageKey(PERSISTED_ANALYSIS_QUEUE_KEY, profileId))
    const parsed = scopedRaw ? JSON.parse(scopedRaw) : []
    return Array.isArray(parsed) ? parsed.map(String).filter(Boolean) : []
  } catch {
    return []
  }
}

function savePersistedAnalysisQueue(queueIds = [], profileId = 'local-offline') {
  try {
    if (!profileId || profileId === 'signed-out') return
    const key = getProfileScopedStorageKey(PERSISTED_ANALYSIS_QUEUE_KEY, profileId)
    if (!Array.isArray(queueIds) || queueIds.length === 0) {
      localStorage.removeItem(key)
    } else {
      localStorage.setItem(key, JSON.stringify(queueIds.map(String)))
    }
  } catch {
    // ignore storage quota errors
  }
}

function loadLocalJobCheckpoint(profileId = 'local-offline') {
  try {
    if (!profileId || profileId === 'signed-out') return null
    const raw = localStorage.getItem(getProfileScopedStorageKey(PERSISTED_ANALYSIS_CHECKPOINT_PREFIX, profileId))
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

function saveLocalJobCheckpoint(jobState, profileId = 'local-offline') {
  try {
    if (!profileId || profileId === 'signed-out') return
    const key = getProfileScopedStorageKey(PERSISTED_ANALYSIS_CHECKPOINT_PREFIX, profileId)
    if (!jobState || jobState.status === 'cancelled' || jobState.status === 'completed') {
      localStorage.removeItem(key)
    } else {
      localStorage.setItem(key, JSON.stringify(jobState))
    }
  } catch {
    // ignore storage quota errors
  }
}

export function needsDspAnalysis(track) {
  if (!track || track.missing) return false
  if (!track.path && !track.audioUrl) return false
  const hasWave = Array.isArray(track.waveform_data) && track.waveform_data.length > 40
  return !track.analyzed_at || !track.bpm || !track.key || !hasWave
}

function parseCamelotKey(raw) {
  const m = String(raw || '').trim().toUpperCase().match(/^(\d{1,2})([AB])$/)
  if (!m) return null
  return Number(m[1]) * 2 + (m[2] === 'B' ? 1 : 0)
}

export function sortTrackList(list = [], sortBy = 'dateAdded', sortOrder = 'desc') {
  if (!Array.isArray(list) || list.length <= 1) return Array.isArray(list) ? list : []
  const dir = sortOrder === 'asc' ? 1 : -1

  const cmpNullableNum = (va, vb) => {
    const aNum = Number(va)
    const bNum = Number(vb)
    const aValid = Number.isFinite(aNum) && aNum > 0
    const bValid = Number.isFinite(bNum) && bNum > 0
    if (!aValid && !bValid) return 0
    if (!aValid) return 1
    if (!bValid) return -1
    return (aNum - bNum) * dir
  }

  const cmpNullableStr = (sa, sb) => {
    const a = String(sa || '').trim()
    const b = String(sb || '').trim()
    if (!a && !b) return 0
    if (!a) return 1
    if (!b) return -1
    return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }) * dir
  }

  return list
    .map((track, originalIndex) => ({ track, originalIndex }))
    .sort(({ track: a, originalIndex: ia }, { track: b, originalIndex: ib }) => {
      switch (sortBy) {
        case 'number':
          return ((Number(a.track_number) || ia + 1) - (Number(b.track_number) || ib + 1)) * dir
        case 'title':
          return cmpNullableStr(a.title || a.filename, b.title || b.filename)
        case 'artist':
          return cmpNullableStr(a.artist, b.artist)
        case 'album':
          return cmpNullableStr(a.album, b.album)
        case 'year':
          return cmpNullableNum(a.year, b.year)
        case 'duration':
        case 'time':
          return cmpNullableNum(a.duration, b.duration)
        case 'bpm':
          return cmpNullableNum(a.bpm, b.bpm)
        case 'key': {
          const ka = parseCamelotKey(a.key)
          const kb = parseCamelotKey(b.key)
          if (ka !== null && kb !== null) return (ka - kb) * dir
          if (ka !== null) return -1
          if (kb !== null) return 1
          return cmpNullableStr(a.key, b.key)
        }
        case 'rating':
          return cmpNullableNum(a.rating, b.rating)
        case 'genre':
          return cmpNullableStr(a.genre, b.genre)
        case 'energy':
          return cmpNullableNum(a.energy, b.energy)
        case 'plays':
          return ((Number(a.play_count) || 0) - (Number(b.play_count) || 0)) * dir
        case 'format':
          return cmpNullableStr(a.format, b.format)
        case 'lastPlayed':
          return (new Date(a.last_played_at || 0) - new Date(b.last_played_at || 0)) * dir
        case 'dateAdded':
        default: {
          const da = new Date(a.created_at || a.createdAt || 0).getTime() || 0
          const db = new Date(b.created_at || b.createdAt || 0).getTime() || 0
          if (da !== db) return (da - db) * dir
          return (ia - ib) * dir
        }
      }
    })
    .map((item) => item.track)
}

const useLibraryStore = create((set, get) => ({
  // Active profile identifier ('account-<id>', 'local-offline', or 'signed-out')
  activeProfileId: 'local-offline',

  // Tracks
  tracks: [],
  isLoading: false,
  error: null,
  
  // Filters
  searchQuery: '',
  sortBy: 'dateAdded',
  sortOrder: 'desc',
  filterBpm: null,
  filterKey: null,
  filterGenre: null,
  filterTags: [],
  filterRating: null,
  
  // View mode (Mixo-style)
  viewMode: 'table', // 'table' | 'grid'

  // USB Devices & External Media
  connectedDevices: [],
  activeDevice: null,
  deviceTracks: [],
  devicePlaylists: [],
  activeDevicePlaylistId: null,
  isLoadingDevice: false,
  
  // Smart playlist filter (Mixo-style auto-crates)
  smartFilter: null, // { type: 'high-energy' | 'warm-up' | 'unanalyzed' | 'long-tracks' | 'missing-artwork' | 'recent' }
  
  // Playlists
  playlists: [],
  currentPlaylist: null,
  
  // Upload progress
  uploadProgress: {},
  isUploading: false,

  // Live DJ Import / Analysis Progress (MIXO-style global status)
  importProgress: {
    active: false,
    status: 'idle', // 'idle' | 'running' | 'complete' | 'cancelled' | 'error'
    stage: 'idle',
    source: '',
    message: '',
    analyzed: 0,
    total: 0,
    failed: 0,
    speed: 0,
    etaSeconds: null,
    recentTracks: [],
    logFile: null,
    error: null,
    steps: {
      save: 'pending',
      analyze: 'pending',
      smartPlaylists: 'pending',
      artwork: 'pending',
      upload: 'pending',
      sync: 'pending',
    },
  },

  setImportProgress: (patch) =>
    set((state) => ({
      importProgress: {
        ...state.importProgress,
        ...patch,
        steps: patch.steps
          ? { ...state.importProgress.steps, ...patch.steps }
          : state.importProgress.steps,
      },
    })),

  // Actions
  resetLibraryState: (nextProfileId = null) => {
    set((state) => ({
      activeProfileId: nextProfileId || 'signed-out',
      tracks: [],
      playlists: [],
      folders: [],
      currentPlaylist: null,
      activeDevice: null,
      deviceTracks: [],
      devicePlaylists: [],
      activeDevicePlaylistId: null,
      selectedTrackIds: new Set(),
      analyzingTrackIds: new Set(),
      analysisQueue: [],
      analysisFailures: [],
      analysisProgress: {
        active: false,
        paused: false,
        cancelled: true,
        completed: 0,
        total: 0,
        failed: 0,
        currentTrackTitle: '',
        jobId: null,
      },
      activeTransferJob: null,
      importProgress: {
        ...state.importProgress,
        active: false,
        status: 'idle',
        stage: 'idle',
      },
      searchQuery: '',
      smartFilter: null,
      error: null,
      isLoading: false,
    }))
  },

  setTracks: (tracks) => set({ tracks }),
  
  fetchTracks: async () => {
    const profileId = get().activeProfileId
    if (profileId === 'signed-out') {
      set({ tracks: [], isLoading: false, error: null })
      return
    }
    set({ isLoading: true, error: null })
    let localTracks = []
    try {
      if (window.electronAPI?.loadLocalLibrary) {
        const local = await window.electronAPI.loadLocalLibrary()
        localTracks = local?.tracks || []
      }
    } catch {
      // ignore local load error
    }

    // Hydrate profile-isolated local library immediately if store is empty
    if (localTracks.length > 0 && get().tracks.length === 0) {
      set({ tracks: localTracks })
    }

    const mergeWithCurrent = (remoteTracks = []) => {
      const currentTracks = get().tracks || []
      const seen = new Set()
      const merged = []
      for (const list of [remoteTracks, currentTracks, localTracks]) {
        for (const t of list) {
          if (!t) continue
          const key = String(t.path || t.id).toLowerCase()
          if (!seen.has(key)) {
            seen.add(key)
            merged.push(t)
          }
        }
      }
      return merged
    }

    const canUseCloud = Boolean(getAuthToken()) && profileId !== 'local-offline' && profileId !== 'signed-out'
    let finalTracks = []
    if (canUseCloud) {
      try {
        const response = await axios.get('/api/library/list')
        const remoteTracks = response.data?.tracks || []
        finalTracks = mergeWithCurrent(remoteTracks)
        set({ tracks: finalTracks, isLoading: false })
      } catch (error) {
        finalTracks = mergeWithCurrent([])
        set({ tracks: finalTracks, error: finalTracks.length ? null : error.message, isLoading: false })
      }
    } else {
      finalTracks = mergeWithCurrent([])
      set({ tracks: finalTracks, isLoading: false, error: null })
    }

    if (finalTracks.length > 0 && !get().analysisProgress.active) {
      await get().resumePersistedAnalysisJob({ includeAutoScan: true }).catch(() => {})
    }
  },

  addTrack: (track) => set((state) => ({ 
    tracks: [track, ...state.tracks] 
  })),

  updateTrack: async (id, updates) => {
    const stateNow = get()
    const inLibrary = stateNow.tracks.find((t) => String(t.id) === String(id))
    const inDevice = !inLibrary ? (stateNow.deviceTracks || []).find((t) => String(t.id) === String(id)) : null
    const existing = inLibrary || inDevice
    if (!existing) throw new Error('Track not found')

    const mergedLocal = { ...existing, ...updates }
    if (inDevice) {
      set((state) => ({
        deviceTracks: (state.deviceTracks || []).map((track) =>
          String(track.id) === String(id) ? mergedLocal : track
        ),
      }))
      return mergedLocal
    }

    set((state) => {
      const tracks = state.tracks.map((track) =>
        String(track.id) === String(id) ? mergedLocal : track
      )
      if (window.electronAPI?.saveLocalLibrary) {
        window.electronAPI.saveLocalLibrary({ tracks, playlists: state.playlists, folders: state.folders })
      }
      return { tracks }
    })

    if (!String(id).startsWith('local-') && !String(id).startsWith('usb-')) {
      try {
        const response = await axios.put(`/api/library/update/${id}`, updates)
        if (response.data?.track) {
          set((state) => {
            const tracks = state.tracks.map((track) =>
              String(track.id) === String(id) ? response.data.track : track
            )
            if (window.electronAPI?.saveLocalLibrary) {
              window.electronAPI.saveLocalLibrary({ tracks, playlists: state.playlists, folders: state.folders })
            }
            return { tracks }
          })
          return response.data.track
        }
      } catch (error) {
        if (!window.electronAPI?.isElectron) {
          console.error('Failed to update track:', error)
          throw error
        }
      }
    }
    return mergedLocal
  },

  deleteTrack: async (id) => {
    return get().deleteTracksBatch([id])
  },

  deleteTracksBatch: async (ids = []) => {
    const idSet = new Set(ids.map((id) => String(id)))
    if (idSet.size === 0) return
    set((state) => {
      const tracks = state.tracks.filter((track) => !idSet.has(String(track.id)))
      const playlists = state.playlists.map((pl) =>
        Array.isArray(pl.trackIds)
          ? {
              ...pl,
              trackIds: pl.trackIds.filter((tid) => !idSet.has(String(tid))),
              track_count: pl.trackIds.filter((tid) => !idSet.has(String(tid))).length,
            }
          : pl,
      )
      if (window.electronAPI?.saveLocalLibrary) {
        window.electronAPI.saveLocalLibrary({ tracks, playlists, folders: state.folders })
      }
      return { tracks, playlists }
    })
    for (const id of idSet) {
      if (!id.startsWith('local-')) {
        try {
          await axios.delete(`/api/library/${id}`)
        } catch {
          // already deleted locally
        }
      }
    }
  },

  recordTrackPlay: async (trackId) => {
    if (!trackId) return
    const nowIso = new Date().toISOString()
    set((state) => {
      const tracks = state.tracks.map((t) =>
        String(t.id) === String(trackId)
          ? { ...t, play_count: (Number(t.play_count) || 0) + 1, last_played_at: nowIso }
          : t
      )
      return { tracks }
    })
    if (window.electronAPI?.saveLocalLibrary) {
      if (savePlayDebounceTimer) clearTimeout(savePlayDebounceTimer)
      savePlayDebounceTimer = setTimeout(() => {
        const { tracks, playlists, folders } = get()
        window.electronAPI.saveLocalLibrary({ tracks, playlists, folders }).catch?.(() => {})
      }, 1500)
    }
    if (isCloudSyncEnabled(get().activeProfileId) && !String(trackId).startsWith('local-')) {
      axios.post(`/api/library/tracks/${trackId}/play`).catch(() => {})
    }
  },

  // Filters
  setSearchQuery: (query) => set({ searchQuery: query }),
  setSortBy: (sortBy) => set({ sortBy }),
  setSortOrder: (order) => set({ sortOrder: order }),
  setFilterBpm: (bpm) => set({ filterBpm: bpm }),
  setFilterKey: (key) => set({ filterKey: key }),
  setFilterGenre: (genre) => set({ filterGenre: genre }),
  setFilterTags: (tags) => set({ filterTags: tags }),
  setFilterRating: (rating) => set({ filterRating: rating }),
  
  // View mode
  setViewMode: (mode) => set({ viewMode: mode }),
  
  // Smart playlist filter
  setSmartFilter: (filter) => set({ smartFilter: filter }),
  clearAllFilters: () => set({ 
    searchQuery: '', 
    filterBpm: null, 
    filterKey: null, 
    filterGenre: null, 
    filterTags: [], 
    filterRating: null,
    smartFilter: null 
  }),

  // Get filtered and sorted tracks
  getFilteredTracks: () => {
    const { 
      tracks, searchQuery, sortBy, sortOrder, 
      filterBpm, filterKey, filterGenre, filterTags, filterRating,
      smartFilter 
    } = get()
    
    let filtered = tracks
    
    // Smart playlist filter (Mixo-style auto-crates)
    if (smartFilter) {
      switch (smartFilter) {
        case 'high-energy':
          filtered = filtered.filter(t => (t.bpm || 0) >= 128)
          break
        case 'warm-up':
          filtered = filtered.filter(t => (t.bpm || 999) < 120)
          break
        case 'unanalyzed':
          filtered = filtered.filter(t => !t.bpm || !t.key)
          break
        case 'long-tracks':
          filtered = filtered.filter(t => (t.duration || 0) > 300)
          break
        case 'missing-artwork':
          filtered = filtered.filter(t => !t.artwork)
          break
        case 'recent': {
          const weekAgo = new Date()
          weekAgo.setDate(weekAgo.getDate() - 7)
          filtered = filtered.filter(t => new Date(t.created_at || t.createdAt || 0) > weekAgo)
          break
        }
        case 'recently-played':
          filtered = filtered.filter(t => Boolean(t.last_played_at) || (Number(t.play_count) || 0) > 0)
          break
        case 'favorites':
          filtered = filtered.filter(t => (t.rating || 0) >= 4 || Boolean(t.is_favorite))
          break
        default:
          break
      }
    }
    
    // Search filter
    if (searchQuery) {
      const query = searchQuery.toLowerCase()
      filtered = filtered.filter(
        (track) =>
          track.title?.toLowerCase().includes(query) ||
          track.artist?.toLowerCase().includes(query) ||
          track.album?.toLowerCase().includes(query) ||
          track.genre?.toLowerCase().includes(query)
      )
    }
    
    // BPM filter
    if (filterBpm) {
      filtered = filtered.filter(
        (track) => track.bpm >= filterBpm.min && track.bpm <= filterBpm.max
      )
    }
    
    // Key filter
    if (filterKey) {
      filtered = filtered.filter((track) => track.key === filterKey)
    }
    
    // Genre filter
    if (filterGenre) {
      filtered = filtered.filter((track) => track.genre === filterGenre)
    }
    
    // Tags filter
    if (filterTags.length > 0) {
      filtered = filtered.filter((track) => {
        let trackTags = []
        if (Array.isArray(track.tags)) trackTags = track.tags
        else if (typeof track.tags === 'string' && track.tags.trim()) {
          try { trackTags = JSON.parse(track.tags) } catch { trackTags = [] }
        }
        return filterTags.some((tag) => trackTags.includes(tag))
      })
    }
    
    // Rating filter
    if (filterRating) {
      filtered = filtered.filter((track) => (track.rating || 0) >= filterRating)
    }
    
    // Sort
    return sortTrackList(filtered, sortBy, sortOrder)
  },

  // Mixo-style collection health stats
  getCollectionHealth: () => {
    const { tracks } = get()
    const duplicates = []
    const seen = new Map()
    
    tracks.forEach(track => {
      const key = `${track.title?.toLowerCase()}-${track.artist?.toLowerCase()}`
      if (seen.has(key)) {
        duplicates.push(track)
      } else {
        seen.set(key, track)
      }
    })
    
    const bpmTracks = tracks.filter((t) => Number(t.bpm) > 0)
    return {
      totalTracks: tracks.length,
      unanalyzed: tracks.filter(t => !t.bpm || !t.key).length,
      missingArtwork: tracks.filter(t => !t.artwork).length,
      duplicates: duplicates.length,
      totalDuration: tracks.reduce((sum, t) => sum + (t.duration || 0), 0),
      avgBpm: bpmTracks.length > 0 ? bpmTracks.reduce((sum, t) => sum + Number(t.bpm || 0), 0) / bpmTracks.length : 0,
      genres: [...new Set(tracks.map(t => t.genre).filter(Boolean))],
    }
  },
  
  // Get all unique tags from tracks
  getAllTags: () => {
    const { tracks } = get()
    const tagSet = new Set()
    tracks.forEach((track) => {
      if (Array.isArray(track.tags)) {
        track.tags.forEach((tag) => tagSet.add(tag))
      } else if (typeof track.tags === 'string' && track.tags.trim()) {
        try {
          const tags = JSON.parse(track.tags)
          if (Array.isArray(tags)) tags.forEach((tag) => tagSet.add(tag))
        } catch {
          // ignore parse errors
        }
      }
    })
    return Array.from(tagSet).sort()
  },
  
  // Get all unique genres from tracks
  getAllGenres: () => {
    const { tracks } = get()
    return [...new Set(tracks.map(t => t.genre).filter(Boolean))].sort()
  },

  // Playlists
  fetchPlaylists: async () => {
    const profileId = get().activeProfileId
    if (profileId === 'signed-out') {
      set({ playlists: [], folders: [] })
      return
    }
    let localPlaylists = []
    let localFolders = []
    try {
      if (window.electronAPI?.loadLocalLibrary) {
        const local = await window.electronAPI.loadLocalLibrary()
        localPlaylists = local?.playlists || []
        localFolders = local?.folders || []
      }
    } catch {
      // ignore
    }

    if (localPlaylists.length > 0 && get().playlists.length === 0) {
      set((state) => ({
        playlists: localPlaylists,
        folders: state.folders.length ? state.folders : localFolders,
      }))
    }

    const mergePlaylists = (remotePlaylists = []) => {
      const currentPlaylists = get().playlists || []
      const seen = new Set()
      const merged = []
      for (const list of [remotePlaylists, currentPlaylists, localPlaylists]) {
        for (const p of list) {
          if (!p) continue
          const idKey = String(p.id)
          if (!seen.has(idKey)) {
            seen.add(idKey)
            merged.push(p)
          }
        }
      }
      return merged
    }

    const canUseCloud = Boolean(getAuthToken()) && profileId !== 'local-offline' && profileId !== 'signed-out'
    if (!canUseCloud) {
      set((state) => ({
        playlists: mergePlaylists([]),
        folders: state.folders.length ? state.folders : localFolders,
      }))
      return
    }

    try {
      const response = await axios.get('/api/playlist/list')
      const remotePlaylists = response.data?.playlists || []
      set((state) => ({
        playlists: mergePlaylists(remotePlaylists),
        folders: state.folders.length ? state.folders : localFolders,
      }))
    } catch (error) {
      if (localPlaylists.length || localFolders.length || get().playlists.length) {
        set((state) => ({
          playlists: mergePlaylists([]),
          folders: state.folders.length ? state.folders : localFolders,
        }))
      } else {
        console.error('Failed to fetch playlists:', error)
      }
    }
  },

  mergeImportedLibrary: async ({ tracks: newTracks = [], playlists: newPlaylists = [], folders: newFolders = [] }) => {
    const state = get()
    const trackMap = new Map()
    for (const t of state.tracks) {
      trackMap.set(String(t.path || t.id).toLowerCase(), t)
    }
    const idRemap = new Map()
    const mergedTracks = [...state.tracks]
    for (const t of newTracks) {
      const key = String(t.path || t.id).toLowerCase()
      const existing = trackMap.get(key)
      if (existing) {
        idRemap.set(String(t.id), existing.id)
      } else {
        trackMap.set(key, t)
        mergedTracks.push(t)
        idRemap.set(String(t.id), t.id)
      }
    }

    const folderMap = new Map()
    for (const f of state.folders) {
      folderMap.set(`${f.parent_id || 'root'}::${String(f.name).toLowerCase()}`, f)
    }
    const folderIdRemap = new Map()
    const mergedFolders = [...state.folders]
    for (const f of newFolders) {
      const mappedParent = f.parent_id ? (folderIdRemap.get(String(f.parent_id)) || f.parent_id) : null
      const key = `${mappedParent || 'root'}::${String(f.name).toLowerCase()}`
      const existing = folderMap.get(key)
      if (existing) {
        folderIdRemap.set(String(f.id), existing.id)
      } else {
        const created = { ...f, parent_id: mappedParent }
        folderMap.set(key, created)
        mergedFolders.push(created)
        folderIdRemap.set(String(f.id), created.id)
      }
    }

    const playlistMap = new Map()
    for (const p of state.playlists) {
      playlistMap.set(`${p.folder_id || 'root'}::${String(p.name).toLowerCase()}`, p)
    }
    const mergedPlaylists = [...state.playlists]
    for (const p of newPlaylists) {
      const mappedFolder = p.folder_id ? (folderIdRemap.get(String(p.folder_id)) || p.folder_id) : null
      const mappedTrackIds = (p.trackIds || []).map((tid) => idRemap.get(String(tid)) || tid)
      const key = `${mappedFolder || 'root'}::${String(p.name).toLowerCase()}`
      const existing = playlistMap.get(key)
      if (existing) {
        const combinedIds = Array.from(new Set([...(existing.trackIds || []), ...mappedTrackIds]))
        existing.trackIds = combinedIds
        existing.track_count = combinedIds.length
      } else {
        const created = {
          ...p,
          folder_id: mappedFolder,
          trackIds: mappedTrackIds,
          track_count: mappedTrackIds.length,
        }
        playlistMap.set(key, created)
        mergedPlaylists.push(created)
      }
    }

    set({
      tracks: mergedTracks,
      playlists: mergedPlaylists,
      folders: mergedFolders,
    })

    if (window.electronAPI?.saveLocalLibrary) {
      await window.electronAPI.saveLocalLibrary({
        tracks: mergedTracks,
        playlists: mergedPlaylists,
        folders: mergedFolders,
      })
    }

    if (get().autoAnalyzeOnImport && newTracks.length > 0) {
      const importedIds = new Set(newTracks.map((t) => String(idRemap.get(String(t.id)) || t.id)))
      const needIds = mergedTracks
        .filter((t) => importedIds.has(String(t.id)) && needsDspAnalysis(t))
        .map((t) => t.id)
      if (needIds.length > 0) {
        get().enqueueAnalysis(needIds, { force: false }).catch(() => {})
      }
    }
  },

  createPlaylist: async (name, folderId = null) => {
    const cleanName = String(name || '').trim()
    if (!cleanName) return null

    // Always create locally first so adding playlists works offline & instantly in Desktop!
    const localPlaylist = {
      id: `pl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: cleanName,
      folder_id: folderId || null,
      trackIds: [],
      track_count: 0,
      created_at: new Date().toISOString(),
    }

    try {
      const response = await axios.post('/api/playlist/create', { name: cleanName, folderId })
      const remotePl = response.data?.playlist
      if (remotePl?.id) {
        const mergedPl = { ...remotePl, trackIds: remotePl.trackIds || [], track_count: remotePl.track_count || 0 }
        set((state) => {
          const playlists = [...state.playlists, mergedPl]
          if (window.electronAPI?.saveLocalLibrary) {
            window.electronAPI.saveLocalLibrary({ tracks: state.tracks, playlists, folders: state.folders })
          }
          return { playlists }
        })
        return mergedPl
      }
    } catch {
      // Offline or not signed in to cloud — save locally cleanly
    }

    set((state) => {
      const playlists = [...state.playlists, localPlaylist]
      if (window.electronAPI?.saveLocalLibrary) {
        window.electronAPI.saveLocalLibrary({ tracks: state.tracks, playlists, folders: state.folders })
      }
      return { playlists }
    })
    return localPlaylist
  },

  renamePlaylist: async (playlistId, newName) => {
    const cleanName = String(newName || '').trim()
    if (!cleanName) return null
    let folderId = null
    set((state) => {
      const playlists = state.playlists.map((pl) => {
        if (String(pl.id) !== String(playlistId)) return pl
        folderId = pl.folder_id ?? null
        return { ...pl, name: cleanName }
      })
      if (window.electronAPI?.saveLocalLibrary) {
        window.electronAPI.saveLocalLibrary({ tracks: state.tracks, playlists, folders: state.folders })
      }
      return { playlists }
    })
    if (!String(playlistId).startsWith('pl-')) {
      axios.put('/api/playlist/update', { id: playlistId, name: cleanName, folderId }).catch(() => {})
    }
    return cleanName
  },

  movePlaylistToFolder: async (playlistId, targetFolderId = null) => {
    const normalizedFolderId = targetFolderId ? String(targetFolderId) : null
    if (normalizedFolderId && normalizedFolderId.startsWith('vfolder:')) return false
    let updatedName = null
    let didChange = false
    set((state) => {
      const playlists = state.playlists.map((pl) => {
        if (String(pl.id) !== String(playlistId)) return pl
        const cleanLeaf = pl.name && pl.name.includes('%%')
          ? pl.name.split('%%').map((s) => s.trim()).filter(Boolean).pop() || pl.name
          : pl.name
        if (String(pl.folder_id || '') === String(normalizedFolderId || '') && cleanLeaf === pl.name) {
          return pl
        }
        updatedName = cleanLeaf
        didChange = true
        return { ...pl, name: cleanLeaf, displayName: cleanLeaf, folder_id: normalizedFolderId }
      })
      if (didChange && window.electronAPI?.saveLocalLibrary) {
        window.electronAPI.saveLocalLibrary({ tracks: state.tracks, playlists, folders: state.folders })
      }
      return didChange ? { playlists } : {}
    })
    if (didChange && !String(playlistId).startsWith('pl-') && updatedName) {
      axios.put('/api/playlist/update', { id: playlistId, name: updatedName, folderId: normalizedFolderId }).catch(() => {})
    }
    return didChange
  },

  deletePlaylist: async (playlistId) => {
    set((state) => {
      const playlists = state.playlists.filter((pl) => String(pl.id) !== String(playlistId))
      if (window.electronAPI?.saveLocalLibrary) {
        window.electronAPI.saveLocalLibrary({ tracks: state.tracks, playlists, folders: state.folders })
      }
      return {
        playlists,
        currentPlaylist: String(state.currentPlaylist?.id) === String(playlistId) ? null : state.currentPlaylist,
      }
    })
    if (!String(playlistId).startsWith('pl-')) {
      axios.delete(`/api/playlist/${playlistId}`).catch(() => {})
    }
  },

  renameFolder: async (folderId, newName) => {
    const cleanName = String(newName || '').trim()
    if (!cleanName) return null
    set((state) => {
      const folders = state.folders.map((f) =>
        String(f.id) === String(folderId) ? { ...f, name: cleanName } : f
      )
      if (window.electronAPI?.saveLocalLibrary) {
        window.electronAPI.saveLocalLibrary({ tracks: state.tracks, playlists: state.playlists, folders })
      }
      return { folders }
    })
    return cleanName
  },

  deleteFolder: async (folderId) => {
    set((state) => {
      // Collect this folder and all descendant folder IDs
      const toRemove = new Set([String(folderId)])
      let changed = true
      while (changed) {
        changed = false
        for (const f of state.folders) {
          if (f.parent_id && toRemove.has(String(f.parent_id)) && !toRemove.has(String(f.id))) {
            toRemove.add(String(f.id))
            changed = true
          }
        }
      }
      const folders = state.folders.filter((f) => !toRemove.has(String(f.id)))
      const playlists = state.playlists.map((pl) =>
        pl.folder_id && toRemove.has(String(pl.folder_id)) ? { ...pl, folder_id: null } : pl
      )
      if (window.electronAPI?.saveLocalLibrary) {
        window.electronAPI.saveLocalLibrary({ tracks: state.tracks, playlists, folders })
      }
      return { folders, playlists }
    })
  },

  addTrackToPlaylist: async (playlistId, trackId, { allowDuplicate = false } = {}) => {
    let wasDuplicate = false
    // Update locally immediately
    set((state) => {
      const playlists = state.playlists.map((pl) => {
        if (String(pl.id) !== String(playlistId)) return pl
        const existing = Array.isArray(pl.trackIds) ? pl.trackIds : []
        const alreadyIn = existing.some((id) => String(id) === String(trackId))
        if (alreadyIn && !allowDuplicate) {
          wasDuplicate = true
          return pl
        }
        const nextIds = [...existing, trackId]
        return { ...pl, trackIds: nextIds, track_count: nextIds.length }
      })
      if (window.electronAPI?.saveLocalLibrary) {
        window.electronAPI.saveLocalLibrary({ tracks: state.tracks, playlists, folders: state.folders })
      }
      // Also refresh currentPlaylist if this playlist is currently open
      let nextCurrent = state.currentPlaylist
      if (state.currentPlaylist && String(state.currentPlaylist.id) === String(playlistId) && !wasDuplicate) {
        const trackObj = state.tracks.find((t) => String(t.id) === String(trackId))
        if (trackObj) {
          const curTracks = Array.isArray(state.currentPlaylist.tracks) ? state.currentPlaylist.tracks : []
          const alreadyInCur = curTracks.some((t) => String(t.id) === String(trackId))
          if (!alreadyInCur || allowDuplicate) {
            nextCurrent = {
              ...state.currentPlaylist,
              tracks: [...curTracks, trackObj],
            }
          }
        }
      }
      return { playlists, currentPlaylist: nextCurrent }
    })

    if (!wasDuplicate && !String(playlistId).startsWith('pl-') && !String(trackId).startsWith('local-')) {
      try {
        await axios.post('/api/playlist/add-track', { playlistId, trackId })
      } catch {
        // already persisted locally
      }
    }
    return { added: !wasDuplicate, duplicate: wasDuplicate }
  },

  // Cue Points (supports both local Serato/Rekordbox tracks & cloud tracks)
  fetchCuePoints: async (trackId) => {
    const localTrack = get().tracks.find((t) => String(t.id) === String(trackId))
    if (localTrack && Array.isArray(localTrack.cues) && localTrack.cues.length > 0) {
      return localTrack.cues.map((c, idx) => ({
        id: c.id || `cue-${trackId}-${idx}`,
        name: c.name || `CUE ${idx + 1}`,
        position: Number(c.position) || 0,
        color: c.color || '#FAE1AF',
        slot: c.slot ?? idx,
      }))
    }
    if (String(trackId).startsWith('local-') || !isCloudSyncEnabled(get().activeProfileId)) {
      return localTrack?.cues || []
    }
    try {
      const response = await axios.get(`/api/library/cues/${trackId}`)
      return response.data.cues || []
    } catch {
      return localTrack?.cues || []
    }
  },

  createCuePoint: async (trackId, cueData) => {
    const newCue = {
      id: `cue-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: cueData.name || 'CUE',
      position: Number(cueData.position) || 0,
      color: cueData.color || (cueData.kind === 'memory' ? '#95CDFB' : '#FAE1AF'),
      kind: cueData.kind === 'memory' ? 'memory' : 'hot',
      slot: cueData.slot ?? null,
    }

    // Update track locally right away and persist
    set((state) => {
      const tracks = state.tracks.map((t) =>
        String(t.id) === String(trackId)
          ? { ...t, cues: [...(t.cues || []), newCue] }
          : t,
      )
      if (window.electronAPI?.saveLocalLibrary) {
        window.electronAPI.saveLocalLibrary({ tracks, playlists: state.playlists, folders: state.folders })
      }
      return { tracks }
    })

    if (isCloudSyncEnabled(get().activeProfileId) && !String(trackId).startsWith('local-')) {
      try {
        const response = await axios.post('/api/library/cues', { trackId, ...cueData, kind: newCue.kind })
        if (response.data?.cue) return response.data.cue
      } catch {
        // keep local cue
      }
    }
    return newCue
  },

  updateCuePoint: async (id, updates, trackId = null) => {
    set((state) => {
      const tracks = state.tracks.map((t) => {
        if (trackId && String(t.id) !== String(trackId)) return t
        if (!Array.isArray(t.cues)) return t
        const nextCues = t.cues.map((c) => (String(c.id) === String(id) ? { ...c, ...updates } : c))
        return { ...t, cues: nextCues }
      })
      if (window.electronAPI?.saveLocalLibrary) {
        window.electronAPI.saveLocalLibrary({ tracks, playlists: state.playlists, folders: state.folders })
      }
      return { tracks }
    })
    if (!String(id).startsWith('cue-')) {
      try {
        const response = await axios.put(`/api/library/cues/${id}`, updates)
        return response.data.cue
      } catch (error) {
        console.error('Failed to update cue point:', error)
        throw error
      }
    }
    return { id, ...updates }
  },

  createLoopPoint: async (trackId, loopData) => {
    const start = Number(loopData.start_position ?? loopData.start ?? 0)
    const end = Number(loopData.end_position ?? loopData.end ?? 0)
    if (end <= start) return null
    const newLoop = {
      id: `loop-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: loopData.name || 'LOOP',
      start,
      end,
      start_position: start,
      end_position: end,
      color: loopData.color || '#95CDFB',
      slot: loopData.slot ?? null,
    }
    set((state) => {
      const tracks = state.tracks.map((t) =>
        String(t.id) === String(trackId)
          ? { ...t, loops: [...(t.loops || []), newLoop] }
          : t,
      )
      if (window.electronAPI?.saveLocalLibrary) {
        window.electronAPI.saveLocalLibrary({ tracks, playlists: state.playlists, folders: state.folders })
      }
      return { tracks }
    })
    if (isCloudSyncEnabled(get().activeProfileId) && !String(trackId).startsWith('local-')) {
      try {
        const response = await axios.post('/api/library/loops', { trackId, ...newLoop })
        if (response.data?.loop) return response.data.loop
      } catch {
        // keep local loop
      }
    }
    return newLoop
  },

  deleteLoopPoint: async (id, trackId = null) => {
    set((state) => {
      const tracks = state.tracks.map((t) => {
        if (trackId && String(t.id) !== String(trackId)) return t
        if (!Array.isArray(t.loops)) return t
        return { ...t, loops: t.loops.filter((l) => String(l.id) !== String(id)) }
      })
      if (window.electronAPI?.saveLocalLibrary) {
        window.electronAPI.saveLocalLibrary({ tracks, playlists: state.playlists, folders: state.folders })
      }
      return { tracks }
    })
    if (!String(id).startsWith('loop-')) {
      axios.delete(`/api/library/loops/${id}`).catch(() => {})
    }
  },

  deleteCuePoint: async (id, trackId = null) => {
    set((state) => {
      const tracks = state.tracks.map((t) => {
        if (trackId && String(t.id) !== String(trackId)) return t
        if (!Array.isArray(t.cues)) return t
        const nextCues = t.cues.filter((c, idx) => String(c.id || `cue-${t.id}-${idx}`) !== String(id))
        return nextCues.length !== t.cues.length ? { ...t, cues: nextCues } : t
      })
      if (window.electronAPI?.saveLocalLibrary) {
        window.electronAPI.saveLocalLibrary({ tracks, playlists: state.playlists, folders: state.folders })
      }
      return { tracks }
    })
    if (isCloudSyncEnabled(get().activeProfileId) && !String(id).startsWith('cue-')) {
      try {
        await axios.delete(`/api/library/cues/${id}`)
      } catch {
        // ignore
      }
    }
  },

  // Related Tracks
  fetchRelatedTracks: async (trackId) => {
    try {
      const response = await axios.get(`/api/library/related/${trackId}`)
      return response.data.related || response.data.tracks || []
    } catch (error) {
      console.error('Failed to fetch related tracks:', error)
      return []
    }
  },

  // Playlist detail
  reorderPlaylistTracks: async (playlistId, orderedTrackIds = []) => {
    const pid = String(playlistId)
    const nextIds = orderedTrackIds.map(String)
    set((state) => {
      const updatedPlaylists = (state.playlists || []).map((pl) =>
        String(pl.id) === pid
          ? {
              ...pl,
              trackIds: nextIds,
              trackCount: nextIds.length,
              tracks: Array.isArray(pl.tracks)
                ? nextIds
                    .map((id, idx) => {
                      const found = pl.tracks.find((t) => String(t.id) === id)
                      return found ? { ...found, position: idx + 1 } : null
                    })
                    .filter(Boolean)
                : pl.tracks,
            }
          : pl
      )
      const updatedCurrent =
        state.currentPlaylist && String(state.currentPlaylist.id) === pid
          ? updatedPlaylists.find((p) => String(p.id) === pid) || state.currentPlaylist
          : state.currentPlaylist
      return { playlists: updatedPlaylists, currentPlaylist: updatedCurrent }
    })

    if (window.electronAPI?.saveLocalLibrary) {
      const { tracks, playlists, folders } = get()
      await window.electronAPI.saveLocalLibrary({ tracks, playlists, folders }).catch(() => {})
      return { success: true }
    }
    try {
      await axios.post('/api/playlist/reorder', { playlistId, trackIds: nextIds })
      return { success: true }
    } catch (error) {
      console.error('Failed to persist playlist reorder:', error)
      return { success: false, error: error.message }
    }
  },

  fetchPlaylistTracks: async (playlistId) => {
    const { playlists, tracks } = get()
    const localPlaylist = playlists.find((p) => String(p.id) === String(playlistId))
    if (localPlaylist && Array.isArray(localPlaylist.trackIds)) {
      const trackById = new Map(tracks.map((t) => [String(t.id), t]))
      const resolved = localPlaylist.trackIds.map((id) => trackById.get(String(id))).filter(Boolean)
      return { ...localPlaylist, tracks: resolved }
    }
    try {
      const response = await axios.get(`/api/playlist/${playlistId}`)
      return response.data.playlist
    } catch (error) {
      console.error('Failed to fetch playlist:', error)
      return localPlaylist ? { ...localPlaylist, tracks: [] } : null
    }
  },

  // Missing Files & Real Local Disk Relocation
  fetchMissingFiles: async () => {
    const { tracks, playlists, folders } = get()
    if (window.electronAPI?.recheckLocalTracks) {
      const res = await window.electronAPI.recheckLocalTracks(tracks)
      if (Array.isArray(res?.tracks)) {
        set({ tracks: res.tracks })
        if (window.electronAPI?.saveLocalLibrary) {
          await window.electronAPI.saveLocalLibrary({ tracks: res.tracks, playlists, folders })
        }
        return {
          missing: res.tracks.filter((t) => t.missing),
          relinkedCount: res.relinkedCount || 0,
        }
      }
    }
    try {
      const response = await axios.get('/api/library/missing-files')
      const list = Array.isArray(response.data?.missing) ? response.data.missing : []
      const missingIds = new Set(list.map((t) => String(t.id)))
      set((state) => ({
        tracks: state.tracks.map((t) => ({
          ...t,
          missing: missingIds.has(String(t.id)),
        })),
      }))
      return { missing: list, relinkedCount: 0 }
    } catch (error) {
      console.error('Failed to fetch missing files:', error)
      return { missing: tracks.filter((t) => t.missing), relinkedCount: 0 }
    }
  },

  relocateMissingFromFolder: async (searchDir) => {
    const { tracks, playlists, folders } = get()
    if (!window.electronAPI?.relocateMissingTracks) {
      throw new Error('Folder relocation is available in the desktop app.')
    }
    const res = await window.electronAPI.relocateMissingTracks({ tracks, searchDir })
    if (res?.success && Array.isArray(res.tracks)) {
      set({ tracks: res.tracks })
      if (window.electronAPI?.saveLocalLibrary) {
        await window.electronAPI.saveLocalLibrary({ tracks: res.tracks, playlists, folders })
      }
    }
    return res
  },

  // Bulk Find & Replace (supports both local Electron tracks and cloud DB tracks)
  bulkReplace: async (field, search, replace, trackIds, caseSensitive = false) => {
    if (!['title', 'artist', 'album', 'genre'].includes(field)) {
      throw new Error('Unsupported metadata field')
    }
    const escaped = String(search).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const regex = new RegExp(escaped, caseSensitive ? 'g' : 'gi')
    const targetSet = Array.isArray(trackIds) && trackIds.length > 0 ? new Set(trackIds.map(String)) : null

    const currentTracks = get().tracks
    let updatedCount = 0
    const cloudIds = []

    const nextTracks = currentTracks.map((track) => {
      if (targetSet && !targetSet.has(String(track.id))) return track
      const currentVal = String(track[field] || '')
      if (!currentVal) return track
      const nextVal = currentVal.replace(regex, replace || '')
      if (nextVal === currentVal) return track
      updatedCount += 1
      if (!String(track.id).startsWith('local-')) {
        cloudIds.push(track.id)
      }
      return { ...track, [field]: nextVal }
    })

    if (updatedCount > 0) {
      set((state) => {
        if (window.electronAPI?.saveLocalLibrary) {
          window.electronAPI.saveLocalLibrary({ tracks: nextTracks, playlists: state.playlists, folders: state.folders })
        }
        return { tracks: nextTracks }
      })
    }

    if (cloudIds.length > 0) {
      try {
        await axios.post('/api/library/bulk-replace', {
          field,
          search,
          replace: replace || '',
          trackIds: cloudIds,
          caseSensitive,
        })
      } catch (err) {
        if (!window.electronAPI?.isElectron) throw err
      }
    }

    return { updatedCount }
  },

  // Playlist Folders
  folders: [],

  fetchFolders: async () => {
    let localFolders = []
    try {
      if (window.electronAPI?.loadLocalLibrary) {
        const local = await window.electronAPI.loadLocalLibrary()
        localFolders = local?.folders || []
      }
    } catch {
      // ignore
    }
    try {
      const response = await axios.get('/api/playlist/folders')
      const remoteFolders = response.data?.folders || []
      const seen = new Set(remoteFolders.map((f) => String(f.id)))
      set({
        folders: [...remoteFolders, ...localFolders.filter((f) => !seen.has(String(f.id)))],
      })
    } catch (error) {
      if (localFolders.length) {
        set({ folders: localFolders })
      } else {
        console.error('Failed to fetch folders:', error)
      }
    }
  },

  createFolder: async (name, parentId = null) => {
    const cleanName = String(name || '').trim()
    if (!cleanName) return null
    const localFolder = {
      id: `folder-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: cleanName,
      parent_id: parentId || null,
    }
    try {
      const response = await axios.post('/api/playlist/folders', { name: cleanName, parentId })
      if (response.data?.folder?.id) {
        set((state) => {
          const folders = [...state.folders, response.data.folder]
          if (window.electronAPI?.saveLocalLibrary) {
            window.electronAPI.saveLocalLibrary({ tracks: state.tracks, playlists: state.playlists, folders })
          }
          return { folders }
        })
        return response.data.folder
      }
    } catch {
      // Save locally cleanly
    }
    set((state) => {
      const folders = [...state.folders, localFolder]
      if (window.electronAPI?.saveLocalLibrary) {
        window.electronAPI.saveLocalLibrary({ tracks: state.tracks, playlists: state.playlists, folders })
      }
      return { folders }
    })
    return localFolder
  },

  // Upload
  setUploadProgress: (fileName, progress) =>
    set((state) => ({
      uploadProgress: { ...state.uploadProgress, [fileName]: progress },
    })),

  setIsUploading: (isUploading) => set({ isUploading }),

  uploadTrack: async (file, onProgress) => {
    const formData = new FormData()
    formData.append('audio', file)

    try {
      set((state) => ({ 
        isUploading: true,
        uploadProgress: { ...state.uploadProgress, [file.name]: 0 }
      }))
      
      const response = await axios.post('/api/library/upload', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
        onUploadProgress: (progressEvent) => {
          const progress = Math.round(
            (progressEvent.loaded * 100) / progressEvent.total
          )
          set((state) => ({
            uploadProgress: { ...state.uploadProgress, [file.name]: progress },
          }))
          if (onProgress) onProgress(progress)
        },
      })

      const newTrack = response.data.track
      set((state) => ({
        tracks: [newTrack, ...state.tracks],
        isUploading: false,
      }))
      
      return newTrack
    } catch (error) {
      set({ isUploading: false })
      throw error
    }
  },

  // Track Analysis Actions (Real Web Audio DSP + Background Queue + Failure Tracking)
  analyzingTrackIds: new Set(),
  autoAnalyzeOnImport: typeof localStorage !== 'undefined' ? localStorage.getItem('soundit_auto_analyze') !== 'false' : true,
  analysisQueue: [],
  analysisFailures: [],
  analysisProgress: {
    active: false,
    paused: false,
    cancelled: false,
    completed: 0,
    total: 0,
    failed: 0,
    currentTrackTitle: '',
  },

  pauseAnalysisQueue: () => {
    set((state) => {
      const nextProgress = {
        ...state.analysisProgress,
        paused: true,
      }
      const profileId = state.activeProfileId
      const existing = loadLocalJobCheckpoint(profileId)
      if (existing) {
        const pausedJob = { ...existing, status: 'paused', updatedAt: new Date().toISOString() }
        saveLocalJobCheckpoint(pausedJob, profileId)
        window.electronAPI?.saveAnalysisJob?.(pausedJob).catch(() => {})
      }
      return { analysisProgress: nextProgress }
    })
  },

  resumeAnalysisQueue: () => {
    set((state) => {
      const nextProgress = {
        ...state.analysisProgress,
        paused: false,
      }
      const profileId = state.activeProfileId
      const existing = loadLocalJobCheckpoint(profileId)
      if (existing) {
        const resumedJob = { ...existing, status: 'running', updatedAt: new Date().toISOString() }
        saveLocalJobCheckpoint(resumedJob, profileId)
        window.electronAPI?.saveAnalysisJob?.(resumedJob).catch(() => {})
      }
      return { analysisProgress: nextProgress }
    })
  },

  setAutoAnalyzeOnImport: (enabled) => {
    const next = Boolean(enabled)
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('soundit_auto_analyze', String(next))
    }
    set({ autoAnalyzeOnImport: next })
    if (next) {
      const needIds = (get().tracks || []).filter(needsDspAnalysis).map((t) => t.id)
      if (needIds.length > 0) {
        get().enqueueAnalysis(needIds, { force: false }).catch(() => {})
      }
    }
  },

  cancelAnalysisQueue: () => {
    const profileId = get().activeProfileId
    savePersistedAnalysisQueue([], profileId)
    saveLocalJobCheckpoint(null, profileId)
    window.electronAPI?.clearAnalysisJob?.().catch(() => {})
    set((state) => ({
      analysisQueue: [],
      analysisProgress: {
        ...state.analysisProgress,
        active: false,
        cancelled: true,
        jobId: null,
      },
    }))
  },

  resumePersistedAnalysisJob: async ({ includeAutoScan = false } = {}) => {
    const state = get()
    const profileId = state.activeProfileId
    if (!profileId || profileId === 'signed-out') return { resumed: false }
    if (state.analysisProgress.active) return { resumed: false }

    let diskJob = null
    if (window.electronAPI?.loadAnalysisJob) {
      diskJob = await window.electronAPI.loadAnalysisJob().catch(() => null)
    }
    if (!diskJob) {
      diskJob = loadLocalJobCheckpoint(profileId)
    }

    const trackById = new Map((state.tracks || []).map((t) => [String(t.id), t]))
    for (const dt of state.deviceTracks || []) {
      if (!trackById.has(String(dt.id))) trackById.set(String(dt.id), dt)
    }

    if (diskJob && (diskJob.status === 'running' || diskJob.status === 'paused')) {
      const doneSet = new Set((diskJob.completedIds || []).map(String))
      const failedSet = new Set((diskJob.failedIds || []).map(String))
      const remaining = (diskJob.pendingIds || [])
        .map(String)
        .filter((id) => !doneSet.has(id) && !failedSet.has(id))
        .filter((id) => {
          const t = trackById.get(id)
          return t && !t.missing && needsDspAnalysis(t)
        })

      if (remaining.length > 0) {
        await get().enqueueAnalysis(remaining, {
          force: false,
          resumeCheckpoint: {
            ...diskJob,
            pendingIds: remaining,
            status: 'running',
          },
        })
        return { resumed: true, remainingCount: remaining.length, jobId: diskJob.jobId }
      }
      // All remaining tracks already finished previously
      saveLocalJobCheckpoint(null, profileId)
      savePersistedAnalysisQueue([], profileId)
      window.electronAPI?.clearAnalysisJob?.().catch(() => {})
    }

    const persistedIds = loadPersistedAnalysisQueue(profileId)
    const persistedSet = new Set(persistedIds)
    const autoIds = includeAutoScan && state.autoAnalyzeOnImport
      ? (state.tracks || []).filter(needsDspAnalysis).map((t) => String(t.id))
      : []
    const nextIds = Array.from(new Set([...persistedIds, ...autoIds])).filter((id) => {
      const t = trackById.get(id)
      return t && !t.missing && needsDspAnalysis(t)
    })
    if (nextIds.length > 0) {
      await get().enqueueAnalysis(nextIds, { force: false })
      return { resumed: true, remainingCount: nextIds.length }
    }
    if (persistedSet.size > 0) savePersistedAnalysisQueue([], profileId)
    return { resumed: false }
  },

  analyzeTrack: async (trackId) => {
    const stateNow = get()
    const inLibrary = stateNow.tracks.find((t) => String(t.id) === String(trackId))
    const inDevice = !inLibrary ? (stateNow.deviceTracks || []).find((t) => String(t.id) === String(trackId)) : null
    const targetTrack = inLibrary || inDevice
    if (!targetTrack) throw new Error('Track not found')
    const isUsb = Boolean(inDevice || targetTrack.isUsbTrack || String(trackId).startsWith('usb-'))

    set((state) => ({
      analyzingTrackIds: new Set([...state.analyzingTrackIds, trackId]),
    }))

    try {
      const token = getAuthToken()
      const dsp = await analyzeTrackAudio(targetTrack, token)
      const updated = { ...targetTrack, ...dsp }
      if (window.electronAPI?.saveAnalysisCache) {
        window.electronAPI.saveAnalysisCache([updated]).catch(() => {})
      }

      set((state) => {
        const nextAnalyzing = new Set([...state.analyzingTrackIds].filter((id) => String(id) !== String(trackId)))
        if (isUsb) {
          return {
            deviceTracks: (state.deviceTracks || []).map((t) => (String(t.id) === String(trackId) ? updated : t)),
            analyzingTrackIds: nextAnalyzing,
          }
        }
        const tracks = state.tracks.map((t) => (String(t.id) === String(trackId) ? updated : t))
        if (window.electronAPI?.saveLocalLibrary) {
          window.electronAPI.saveLocalLibrary({
            tracks,
            playlists: state.playlists,
            folders: state.folders,
          })
        }
        return {
          tracks,
          analyzingTrackIds: nextAnalyzing,
        }
      })

      // Also persist analysis to backend if this is a cloud track (safe partial merge on backend)
      if (!isUsb && !String(trackId).startsWith('local-')) {
        axios.put(`/api/library/update/${trackId}`, {
          bpm: updated.bpm,
          key: updated.key,
          duration: updated.duration,
          beatgrid: updated.beatgrid,
          waveform_data: updated.waveform_data,
          loudness: updated.loudness,
          energy: updated.energy,
          intro_end: updated.intro_end,
          outro_start: updated.outro_start,
          analyzed_at: updated.analyzed_at,
        }).catch(() => {})
      }

      return updated
    } catch (error) {
      console.error('Track analysis failed:', error)
      set((state) => ({
        analyzingTrackIds: new Set([...state.analyzingTrackIds].filter((id) => String(id) !== String(trackId))),
      }))
      throw error
    }
  },

  enqueueAnalysis: async (trackIds = [], { force = false, resumeCheckpoint = null } = {}) => {
    const { tracks, deviceTracks, analysisProgress, activeProfileId } = get()
    if (activeProfileId === 'signed-out') return { queued: 0, results: [] }
    const trackById = new Map()
    for (const t of tracks || []) trackById.set(String(t.id), t)
    for (const t of deviceTracks || []) {
      if (!trackById.has(String(t.id))) trackById.set(String(t.id), t)
    }

    const preCompletedSet = new Set((resumeCheckpoint?.completedIds || []).map(String))
    const preFailedSet = new Set((resumeCheckpoint?.failedIds || []).map(String))
    const toProcess = []
    for (const id of trackIds) {
      const sid = String(id)
      if (preCompletedSet.has(sid) || preFailedSet.has(sid)) continue
      const t = trackById.get(sid)
      if (!t || t.missing) continue
      const alreadyDone = Boolean(t.analyzed_at && t.bpm && t.key && Array.isArray(t.waveform_data) && t.waveform_data.length > 40)
      if (force || !alreadyDone) {
        toProcess.push(sid)
      } else {
        preCompletedSet.add(sid)
      }
    }
    if (toProcess.length === 0) return { queued: 0, results: [] }

    // If queue is already active, append unique IDs
    if (analysisProgress.active) {
      set((state) => {
        const merged = Array.from(new Set([...state.analysisQueue, ...toProcess]))
        savePersistedAnalysisQueue(merged, state.activeProfileId)
        return {
          analysisQueue: merged,
          analysisProgress: {
            ...state.analysisProgress,
            total: state.analysisProgress.total + (merged.length - state.analysisQueue.length),
          },
        }
      })
      return { queued: toProcess.length, results: [] }
    }

    const jobId = resumeCheckpoint?.jobId || `analysis-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
    const startedAt = resumeCheckpoint?.startedAt || new Date().toISOString()
    const totalCount = Math.max(
      Number(resumeCheckpoint?.totalCount) || 0,
      preCompletedSet.size + preFailedSet.size + toProcess.length
    )
    const completedIds = Array.from(preCompletedSet)
    const failedIds = Array.from(preFailedSet)
    let lastCompletedTrackId = resumeCheckpoint?.lastCompletedTrackId || null

    const writeCheckpoint = (pendingList, status = 'running') => {
      const prof = get().activeProfileId
      const payload = {
        jobId,
        profileId: prof,
        totalCount,
        completedIds,
        failedIds,
        pendingIds: pendingList,
        lastCompletedTrackId,
        status,
        startedAt,
        updatedAt: new Date().toISOString(),
      }
      saveLocalJobCheckpoint(payload, prof)
      savePersistedAnalysisQueue(pendingList, prof)
      window.electronAPI?.saveAnalysisJob?.(payload).catch(() => {})
    }

    writeCheckpoint(toProcess, 'running')
    set({
      analysisQueue: [...toProcess],
      analysisFailures: [],
      analysisProgress: {
        active: true,
        paused: false,
        cancelled: false,
        completed: completedIds.length + failedIds.length,
        total: totalCount,
        failed: failedIds.length,
        currentTrackTitle: '',
        jobId,
      },
    })

    const results = []
    while (get().analysisQueue.length > 0 && !get().analysisProgress.cancelled) {
      if (get().analysisProgress.paused) {
        await new Promise((r) => setTimeout(r, 200))
        continue
      }
      const nextId = get().analysisQueue[0]
      const currentState = get()
      const current =
        currentState.tracks.find((t) => String(t.id) === String(nextId)) ||
        (currentState.deviceTracks || []).find((t) => String(t.id) === String(nextId))
      set((state) => ({
        analysisProgress: {
          ...state.analysisProgress,
          currentTrackTitle: current?.title || current?.filename || 'Analyzing track...',
        },
      }))

      try {
        const track = await get().analyzeTrack(nextId)
        if (get().analysisProgress.cancelled || get().activeProfileId !== activeProfileId) break
        results.push({ id: nextId, success: true, track })
        completedIds.push(String(nextId))
        lastCompletedTrackId = String(nextId)
        set((state) => {
          const nextQueue = state.analysisQueue.slice(1)
          writeCheckpoint(nextQueue, 'running')
          return {
            analysisQueue: nextQueue,
            analysisProgress: {
              ...state.analysisProgress,
              completed: state.analysisProgress.completed + 1,
            },
          }
        })
      } catch (err) {
        if (get().analysisProgress.cancelled || get().activeProfileId !== activeProfileId) break
        results.push({ id: nextId, success: false, error: err.message })
        failedIds.push(String(nextId))
        set((state) => {
          const nextQueue = state.analysisQueue.slice(1)
          writeCheckpoint(nextQueue, 'running')
          return {
            analysisQueue: nextQueue,
            analysisFailures: [
              ...state.analysisFailures,
              { id: nextId, title: current?.title || current?.filename || nextId, error: err.message },
            ],
            analysisProgress: {
              ...state.analysisProgress,
              completed: state.analysisProgress.completed + 1,
              failed: state.analysisProgress.failed + 1,
            },
          }
        })
      }

      // Yield briefly to keep playback & UI responsive
      await new Promise((r) => setTimeout(r, 35))
    }

    if (!get().analysisProgress.cancelled && get().analysisQueue.length === 0) {
      savePersistedAnalysisQueue([], activeProfileId)
      saveLocalJobCheckpoint(null, activeProfileId)
      window.electronAPI?.clearAnalysisJob?.().catch(() => {})
    }
    set((state) => ({
      analysisQueue: [],
      analysisProgress: {
        ...state.analysisProgress,
        active: false,
        currentTrackTitle: '',
        jobId: null,
      },
    }))

    return { queued: toProcess.length, results }
  },

  retryFailedAnalysis: async () => {
    const failedIds = get().analysisFailures.map((f) => f.id)
    if (!failedIds.length) return { queued: 0, results: [] }
    return get().enqueueAnalysis(failedIds, { force: true })
  },

  analyzeTracksBatch: async (trackIds, options = { force: true }) => {
    const res = await get().enqueueAnalysis(trackIds, options)
    return res.results
  },

  // USB Devices
  syncConnectedDevices: (devices = []) => {
    const list = Array.isArray(devices) ? devices : []
    const { activeDevice } = get()
    const stillConnected = activeDevice
      ? list.some((d) => String(d.id) === String(activeDevice.id) || (d.mountPoint && d.mountPoint === activeDevice.mountPoint))
      : true

    if (activeDevice && !stillConnected) {
      set({
        connectedDevices: list,
        activeDevice: null,
        deviceTracks: [],
        devicePlaylists: [],
        activeDevicePlaylistId: null,
      })
    } else {
      set({ connectedDevices: list })
    }
    return list
  },

  fetchConnectedDevices: async () => {
    try {
      if (window.electronAPI?.getUsbDevices) {
        const devices = await window.electronAPI.getUsbDevices()
        return get().syncConnectedDevices(devices)
      }
      const response = await axios.get('/api/transfer/devices')
      const devices = response.data?.devices || []
      return get().syncConnectedDevices(devices)
    } catch (error) {
      console.warn('Failed to fetch USB devices:', error)
      return get().syncConnectedDevices([])
    }
  },

  selectDevicePlaylist: (playlistId) => {
    set({ activeDevicePlaylistId: playlistId || null })
  },

  createUsbItem: async ({ name, isFolder = false, parentId = null, device = null }) => {
    const cleanName = String(name || '').trim()
    if (!cleanName) return null
    const state = get()
    const targetDevice = device || state.activeDevice
    if (!targetDevice?.mountPoint) throw new Error('No USB device selected')

    const newItem = {
      id: `usb-${isFolder ? 'folder' : 'playlist'}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: cleanName,
      isFolder: Boolean(isFolder),
      parentId: parentId ? String(parentId) : null,
      trackIds: [],
      trackCount: 0,
      isUsbPlaylist: true,
    }
    const nextPlaylists = [...(state.devicePlaylists || []), newItem]
    set({ devicePlaylists: nextPlaylists })

    if (window.electronAPI?.saveUsbDevicePlaylists) {
      const res = await window.electronAPI.saveUsbDevicePlaylists({
        mountPoint: targetDevice.mountPoint,
        playlists: nextPlaylists,
        tracks: state.deviceTracks || [],
      })
      if (res && res.success === false) {
        set({ devicePlaylists: state.devicePlaylists })
        throw new Error(res.error || 'Failed to save to USB')
      }
    }
    return newItem
  },

  renameUsbItem: async (itemId, newName) => {
    const cleanName = String(newName || '').trim()
    if (!cleanName) return null
    const state = get()
    const targetDevice = state.activeDevice
    const nextPlaylists = (state.devicePlaylists || []).map((pl) =>
      String(pl.id) === String(itemId) ? { ...pl, name: cleanName } : pl
    )
    set({ devicePlaylists: nextPlaylists })
    if (targetDevice?.mountPoint && window.electronAPI?.saveUsbDevicePlaylists) {
      const res = await window.electronAPI.saveUsbDevicePlaylists({
        mountPoint: targetDevice.mountPoint,
        playlists: nextPlaylists,
        tracks: state.deviceTracks || [],
      })
      if (res && res.success === false) {
        set({ devicePlaylists: state.devicePlaylists })
        throw new Error(res.error || 'Failed to rename on USB')
      }
    }
    return cleanName
  },

  deleteUsbItem: async (itemId) => {
    const state = get()
    const targetDevice = state.activeDevice
    const toRemove = new Set([String(itemId)])
    let changed = true
    while (changed) {
      changed = false
      for (const pl of state.devicePlaylists || []) {
        if (pl.parentId && toRemove.has(String(pl.parentId)) && !toRemove.has(String(pl.id))) {
          toRemove.add(String(pl.id))
          changed = true
        }
      }
    }
    const nextPlaylists = (state.devicePlaylists || []).filter((pl) => !toRemove.has(String(pl.id)))
    set({
      devicePlaylists: nextPlaylists,
      activeDevicePlaylistId: toRemove.has(String(state.activeDevicePlaylistId)) ? null : state.activeDevicePlaylistId,
    })
    if (targetDevice?.mountPoint && window.electronAPI?.saveUsbDevicePlaylists) {
      const res = await window.electronAPI.saveUsbDevicePlaylists({
        mountPoint: targetDevice.mountPoint,
        playlists: nextPlaylists,
        tracks: state.deviceTracks || [],
      })
      if (res && res.success === false) {
        set({ devicePlaylists: state.devicePlaylists })
        throw new Error(res.error || 'Failed to delete from USB')
      }
    }
  },

  selectDevice: async (device) => {
    set({
      activeDevice: device,
      activeDevicePlaylistId: null,
      isLoadingDevice: Boolean(device),
    })
    if (!device) {
      set({ deviceTracks: [], devicePlaylists: [], activeDevicePlaylistId: null })
      return
    }
    try {
      if (window.electronAPI?.browseUsbDeviceLibrary && device.mountPoint) {
        const result = await window.electronAPI.browseUsbDeviceLibrary(device.mountPoint)
        let devTracks = Array.isArray(result?.tracks) ? result.tracks : []
        if (window.electronAPI?.lookupAnalysisCache && devTracks.length > 0) {
          const hits = await window.electronAPI.lookupAnalysisCache(devTracks).catch(() => ({}))
          devTracks = devTracks.map((t) => {
            const cached = hits[String(t.id)] || hits[String(t.path)]
            return cached ? { ...t, ...cached } : t
          })
        }
        set({
          deviceTracks: devTracks,
          devicePlaylists: Array.isArray(result?.playlists) ? result.playlists : [],
          isLoadingDevice: false,
        })
        if (get().autoAnalyzeOnImport && devTracks.length > 0) {
          const needIds = devTracks.filter(needsDspAnalysis).map((t) => t.id)
          if (needIds.length > 0) {
            get().enqueueAnalysis(needIds, { force: false }).catch(() => {})
          }
        }
        return
      }
      if (window.electronAPI?.browseUsbDeviceTracks && device.mountPoint) {
        const tracks = await window.electronAPI.browseUsbDeviceTracks(device.mountPoint)
        set({
          deviceTracks: Array.isArray(tracks) ? tracks : [],
          devicePlaylists: [],
          isLoadingDevice: false,
        })
        return
      }
      const response = await axios.get(`/api/transfer/devices/${device.id}/tracks`)
      set({
        deviceTracks: response.data?.tracks || [],
        devicePlaylists: response.data?.playlists || [],
        isLoadingDevice: false,
      })
    } catch (error) {
      console.error('Failed to load device tracks:', error)
      set({ deviceTracks: [], devicePlaylists: [], isLoadingDevice: false })
    }
  },

  ejectConnectedDevice: async (deviceId) => {
    try {
      if (window.electronAPI?.ejectUsbDevice) {
        await window.electronAPI.ejectUsbDevice(deviceId)
      } else {
        await axios.post(`/api/transfer/devices/${deviceId}/eject`)
      }
      const { activeDevice } = get()
      if (activeDevice?.id === deviceId) {
        set({ activeDevice: null, deviceTracks: [], devicePlaylists: [], activeDevicePlaylistId: null })
      }
      await get().fetchConnectedDevices()
    } catch (error) {
      console.error('Eject failed:', error)
      throw error
    }
  },

  syncStatus: {
    syncing: false,
    lastSyncedAt: null,
    revision: 0,
    pendingCount: 0,
    conflicts: [],
  },

  syncWithCloud: async (conflictPolicy = 'newest') => {
    set((s) => ({ syncStatus: { ...s.syncStatus, syncing: true } }))
    try {
      const localTracks = get().tracks || []
      const localPlaylists = get().playlists || []
      const pushRes = await axios.post('/api/sync/push', {
        conflictPolicy,
        tracks: localTracks.slice(0, 5000),
        playlists: localPlaylists,
      })
      const pullRes = await axios.get('/api/sync/pull')
      const remoteTracks = pullRes.data?.tracks || []
      const seen = new Set(remoteTracks.map((t) => String(t.path || t.id).toLowerCase()))
      const merged = [
        ...remoteTracks,
        ...localTracks.filter((t) => !seen.has(String(t.path || t.id).toLowerCase())),
      ]
      set({
        tracks: merged,
        syncStatus: {
          syncing: false,
          lastSyncedAt: pushRes.data?.lastSyncedAt || new Date().toISOString(),
          revision: pushRes.data?.revision || 0,
          pendingCount: 0,
          conflicts: pushRes.data?.conflicts || [],
        },
      })
      if (window.electronAPI?.saveLocalLibrary) {
        await window.electronAPI.saveLocalLibrary({
          tracks: merged,
          playlists: get().playlists,
          folders: get().folders,
        })
      }
      return pushRes.data
    } catch (err) {
      set((s) => ({ syncStatus: { ...s.syncStatus, syncing: false } }))
      throw err
    }
  },

  importLocalFromUsb: async (filePaths, copyAudio = true) => {
    const jobId = `usb-import-${Date.now()}`
    try {
      if (window.electronAPI?.importLocalFromUsb) {
        set({
          activeTransferJob: {
            id: jobId,
            isLocal: true,
            label: `Importing ${filePaths.length} track(s) from USB...`,
            status: 'running',
            progress: 0,
            completedFiles: 0,
            totalFiles: filePaths.length,
          },
        })
        const res = await window.electronAPI.importLocalFromUsb({ filePaths, copyAudio, jobId })
        const importedTracks = Array.isArray(res?.tracks) ? res.tracks : []
        if (importedTracks.length) {
          set((state) => {
            const existingPaths = new Set((state.tracks || []).map((t) => t.path).filter(Boolean))
            const added = importedTracks.filter((t) => !existingPaths.has(t.path))
            return { tracks: [...added, ...(state.tracks || [])] }
          })
          if (window.electronAPI?.saveLocalLibrary) {
            const stateNow = get()
            await window.electronAPI.saveLocalLibrary({
              tracks: stateNow.tracks,
              playlists: stateNow.playlists,
              folders: stateNow.folders,
            })
          }
        }
        set((state) => ({
          activeTransferJob: state.activeTransferJob?.id === jobId
            ? {
                ...state.activeTransferJob,
                status: res?.cancelled ? 'cancelled' : res?.success === false ? 'failed' : 'completed',
                progress: res?.success === false ? state.activeTransferJob.progress : 100,
                completedFiles: importedTracks.length,
                error: res?.error || null,
              }
            : state.activeTransferJob,
        }))
        return res
      }
      const response = await axios.post('/api/transfer/devices/import-local', { filePaths, copyAudio })
      await get().fetchTracks()
      return response.data
    } catch (error) {
      console.error('Import locally failed:', error)
      throw error
    }
  },
}))

export default useLibraryStore
