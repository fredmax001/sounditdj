import { MEDIA_BASE_URL } from '@config/axios'

/**
 * Resolve a playable URL for any track — works seamlessly for:
 * 1. Local files on Mac/Windows inside Electron via custom `soundit-media://` protocol (supports Range seeking & Web Audio CORS)
 * 2. Cloud/backend tracks via HTTP `/api/media/...` or `/uploads/...`
 */
export function resolveTrackAudioUrl(track, token = null) {
  if (!track) return null

  const isElectron = Boolean(window.electronAPI?.isElectron)
  const rawPath = track.path || track.filePath || ''

  // Check if track has a real local filesystem path (macOS/Linux `/...` or Windows `C:\...`)
  const isLocalFsPath =
    rawPath &&
    !rawPath.startsWith('http://') &&
    !rawPath.startsWith('https://') &&
    !rawPath.startsWith('imported://') &&
    !rawPath.startsWith('/uploads/') &&
    !rawPath.startsWith('/api/') &&
    (rawPath.startsWith('/') || /^[A-Za-z]:[\\/]/.test(rawPath))

  if (isElectron && isLocalFsPath) {
    return `soundit-media://local?path=${encodeURIComponent(rawPath)}`
  }

  const candidate = track.audioUrl || track.audio_url || (rawPath.startsWith('/uploads/') || rawPath.startsWith('/api/') || rawPath.startsWith('http') ? rawPath : null)
  if (candidate) {
    let url = candidate.startsWith('http') ? candidate : `${MEDIA_BASE_URL}${candidate}`
    if (!candidate.startsWith('http') && token) {
      url += `${url.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}`
    }
    return url
  }

  if (track.id && !String(track.id).startsWith('local-')) {
    let url = `${MEDIA_BASE_URL}/api/media/track/${encodeURIComponent(track.id)}`
    if (token) url += `?token=${encodeURIComponent(token)}`
    return url
  }

  return null
}

export function resolveArtworkUrl(artwork, token = null) {
  if (!artwork) return null
  const str = String(artwork).trim()
  if (!str) return null
  if (str.startsWith('http://') || str.startsWith('https://') || str.startsWith('data:') || str.startsWith('blob:') || str.startsWith('soundit-media://')) {
    return str
  }
  if (str.startsWith('/uploads/') || str.startsWith('/api/')) {
    let url = `${MEDIA_BASE_URL}${str}`
    const authToken = token || (() => { try { return localStorage.getItem('fmx_access_token') || localStorage.getItem('auth_token') } catch { return null } })()
    if (authToken && !url.includes('token=')) {
      url += `${url.includes('?') ? '&' : '?'}token=${encodeURIComponent(authToken)}`
    }
    return url
  }
  if (window.electronAPI?.isElectron && (str.startsWith('/') || /^[A-Za-z]:[\\/]/.test(str))) {
    return `soundit-media://local?path=${encodeURIComponent(str)}`
  }
  return str
}
