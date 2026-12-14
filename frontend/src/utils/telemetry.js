const API_BASE = (() => {
  const raw = import.meta.env.VITE_API_URL || '/api'
  return raw.endsWith('/api') ? raw : `${raw.replace(/\/+$/, '')}/api`
})()

function sendTelemetry(endpoint, payload) {
  if (typeof window === 'undefined' || window.electronAPI?.isElectron) return
  const url = `${API_BASE}/telemetry/${endpoint}`
  const body = JSON.stringify(payload)
  try {
    if (navigator.sendBeacon) {
      const blob = new Blob([body], { type: 'text/plain;charset=UTF-8' })
      if (navigator.sendBeacon(url, blob)) return
    }
  } catch {
    // fallback to fetch
  }
  fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
    keepalive: true,
  }).catch(() => {})
}

let lastTrackedPath = ''
let lastTrackedAt = 0

export function trackPageVisit(pathname = '/') {
  if (typeof window === 'undefined' || window.electronAPI?.isElectron) return
  if (window.location.hostname === 'admin.sounditdj.cloud') return
  const cleanPath = String(pathname || '/').split('?')[0] || '/'
  if (cleanPath.startsWith('/admin')) return
  const now = Date.now()
  if (cleanPath === lastTrackedPath && now - lastTrackedAt < 5000) return
  lastTrackedPath = cleanPath
  lastTrackedAt = now
  sendTelemetry('visit', {
    path: cleanPath,
    referrer: document.referrer || '',
  })
}

export function trackAppDownload({ platform, filename, sourcePage = '/' }) {
  sendTelemetry('download', {
    platform,
    filename,
    sourcePage,
    referrer: typeof document !== 'undefined' ? document.referrer || '' : '',
  })
}
