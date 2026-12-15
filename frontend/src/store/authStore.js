import { create } from 'zustand'
import axios, { API_BASE_URL, clearAuthToken, getAuthToken, setAuthToken } from '../config/axios.js'
import useLibraryStore from './libraryStore.js'
import usePlayerStore from './playerStore.js'

const CACHED_USER_KEY = 'soundit_cached_user'

export const UNSUBSCRIBED_ENTITLEMENT = Object.freeze({
  allowed: false,
  status: 'none',
  reason: 'SUBSCRIPTION_REQUIRED',
  planCode: 'free',
  isTrial: false,
  trialEndsAt: null,
  expiresAt: null,
  trialDaysRemaining: 0,
})

function getProfileIdForUser(user) {
  if (!user?.id) return 'signed-out'
  if (user.id === 'local-offline') return 'local-offline'
  return `account-${user.id}`
}

async function activateIsolatedProfile(profileId) {
  usePlayerStore.getState().resetPlayer?.()
  useLibraryStore.getState().resetLibraryState?.(profileId)
  if (window.electronAPI?.setActiveProfile) {
    await window.electronAPI.setActiveProfile(profileId).catch(() => {})
  }
}

async function syncElectronEntitlement(token, serverEntitlement = null) {
  if (!token) {
    return UNSUBSCRIBED_ENTITLEMENT
  }
  if (window.electronAPI?.syncEntitlement) {
    try {
      const result = await window.electronAPI.syncEntitlement({ token, apiBaseUrl: API_BASE_URL })
      if (result && typeof result.allowed === 'boolean') {
        return result
      }
    } catch {
      // fall through to offline/cached check
    }
  }
  if (window.electronAPI?.getEntitlementStatus) {
    try {
      const cached = await window.electronAPI.getEntitlementStatus()
      if (cached && typeof cached.allowed === 'boolean') {
        return cached
      }
    } catch {
      // ignore
    }
  }
  return serverEntitlement || UNSUBSCRIBED_ENTITLEMENT
}

function loadCachedUser() {
  try {
    const raw = localStorage.getItem(CACHED_USER_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    return parsed?.id && parsed?.email ? parsed : null
  } catch {
    return null
  }
}

function saveCachedUser(user) {
  try {
    if (user?.id) {
      localStorage.setItem(CACHED_USER_KEY, JSON.stringify(user))
    } else {
      localStorage.removeItem(CACHED_USER_KEY)
    }
  } catch {
    // ignore storage quota errors
  }
}

const useAuthStore = create((set, get) => ({
  user: null,
  token: getAuthToken() || null,
  entitlement: UNSUBSCRIBED_ENTITLEMENT,
  isAuthenticated: false,
  isCloudConnected: false,
  isInitializing: true,
  isLoading: false,
  error: null,

  initializeAuth: async () => {
    try {
      if (localStorage.getItem('soundit_offline_mode') === '1' && !getAuthToken()) {
        await activateIsolatedProfile('local-offline')
        set({
          user: { id: 'local-offline', name: 'Local DJ', email: 'Offline Local Library' },
          token: null,
          entitlement: { ...UNSUBSCRIBED_ENTITLEMENT, status: 'offline' },
          isAuthenticated: true,
          isCloudConnected: false,
          isInitializing: false,
        })
        return
      }
    } catch {
      // ignore storage access errors
    }
    const savedToken = getAuthToken()
    if (!savedToken || savedToken === 'dev-token') {
      if (savedToken === 'dev-token') clearAuthToken()
      saveCachedUser(null)
      await activateIsolatedProfile('signed-out')
      set({
        user: null,
        token: null,
        entitlement: UNSUBSCRIBED_ENTITLEMENT,
        isAuthenticated: false,
        isCloudConnected: false,
        isInitializing: false,
      })
      return
    }

    try {
      const response = await axios.get('/api/auth/me', { timeout: 6000 })
      const user = response.data?.user || response.data
      if (user?.id) {
        saveCachedUser(user)
        await activateIsolatedProfile(getProfileIdForUser(user))
        const entitlement = await syncElectronEntitlement(savedToken, user.entitlement || UNSUBSCRIBED_ENTITLEMENT)
        set({
          user,
          token: savedToken,
          entitlement,
          isAuthenticated: true,
          isCloudConnected: true,
          isInitializing: false,
        })
        return
      }
    } catch (error) {
      const status = error?.response?.status
      // If genuinely offline (no HTTP status) and user previously signed in on this device, allow offline reopen
      if (!status) {
        const cached = loadCachedUser()
        if (cached) {
          await activateIsolatedProfile(getProfileIdForUser(cached))
          const entitlement = await syncElectronEntitlement(savedToken, null)
          set({
            user: cached,
            token: savedToken,
            entitlement,
            isAuthenticated: true,
            isCloudConnected: false,
            isInitializing: false,
          })
          return
        }
      }
    }

    clearAuthToken()
    saveCachedUser(null)
    await activateIsolatedProfile('signed-out')
    set({
      user: null,
      token: null,
      entitlement: UNSUBSCRIBED_ENTITLEMENT,
      isAuthenticated: false,
      isCloudConnected: false,
      isInitializing: false,
    })
  },

  refreshEntitlement: async () => {
    const token = getAuthToken() || get().token
    if (!token) {
      const next = { ...UNSUBSCRIBED_ENTITLEMENT, status: get().user?.id === 'local-offline' ? 'offline' : 'none' }
      set({ entitlement: next })
      return next
    }
    try {
      const response = await axios.get('/api/billing/status', { timeout: 8000 })
      const serverEntitlement = response.data?.entitlement || UNSUBSCRIBED_ENTITLEMENT
      const entitlement = await syncElectronEntitlement(token, serverEntitlement)
      const currentUser = get().user
      if (currentUser?.id && currentUser.id !== 'local-offline') {
        const updatedUser = { ...currentUser, entitlement }
        saveCachedUser(updatedUser)
        set({ user: updatedUser, entitlement })
      } else {
        set({ entitlement })
      }
      return entitlement
    } catch {
      const fallback = await syncElectronEntitlement(token, get().entitlement)
      set({ entitlement: fallback })
      return fallback
    }
  },

  login: async ({ email, password }) => {
    set({ isLoading: true, error: null })
    try {
      const response = await axios.post('/api/auth/login', { email, password }, { timeout: 12000 })
      const { token, user } = response.data
      try { localStorage.removeItem('soundit_offline_mode') } catch { /* ignore */ }
      setAuthToken(token)
      saveCachedUser(user)
      await activateIsolatedProfile(getProfileIdForUser(user))
      const entitlement = await syncElectronEntitlement(token, user?.entitlement || UNSUBSCRIBED_ENTITLEMENT)
      set({
        user,
        token,
        entitlement,
        isAuthenticated: true,
        isCloudConnected: true,
        isLoading: false,
        error: null,
      })
      return user
    } catch (error) {
      const data = error.response?.data || {}
      const message = data.error || error.message || 'Failed to sign in to sounditdj.cloud'
      set({ isLoading: false, error: message })
      const err = new Error(message)
      err.requiresVerification = Boolean(data.requiresVerification)
      err.email = data.email || email
      throw err
    }
  },

  exchangeDesktopCode: async (rawCode) => {
    const cleanCode = String(rawCode || '').trim()
    if (!cleanCode) throw new Error('Desktop connect code is required')
    set({ isLoading: true, error: null })
    try {
      const response = await axios.post('/api/auth/desktop-exchange', { code: cleanCode }, { timeout: 12000 })
      const data = response.data || {}
      if (!data.token || !data.user?.id) {
        throw new Error('Invalid desktop handoff response')
      }
      try { localStorage.removeItem('soundit_offline_mode') } catch { /* ignore */ }
      setAuthToken(data.token)
      saveCachedUser(data.user)
      await activateIsolatedProfile(getProfileIdForUser(data.user))
      const entitlement = await syncElectronEntitlement(data.token, data.entitlement || data.user?.entitlement || UNSUBSCRIBED_ENTITLEMENT)
      set({
        user: data.user,
        token: data.token,
        entitlement,
        isAuthenticated: true,
        isCloudConnected: true,
        isInitializing: false,
        isLoading: false,
        error: null,
      })
      return { ...data, entitlement }
    } catch (error) {
      const message = error.response?.data?.error || error.message || 'Desktop callback exchange failed'
      set({ isLoading: false, error: message })
      throw new Error(message)
    }
  },

  register: async ({ name, email, password }) => {
    set({ isLoading: true, error: null })
    try {
      const response = await axios.post('/api/auth/register', { name, email, password }, { timeout: 12000 })
      const data = response.data || {}
      if (data.token && !data.requiresVerification) {
        try { localStorage.removeItem('soundit_offline_mode') } catch { /* ignore */ }
        setAuthToken(data.token)
        saveCachedUser(data.user)
        await activateIsolatedProfile(getProfileIdForUser(data.user))
        const entitlement = await syncElectronEntitlement(data.token, data.user?.entitlement || UNSUBSCRIBED_ENTITLEMENT)
        set({
          user: data.user,
          token: data.token,
          entitlement,
          isAuthenticated: true,
          isCloudConnected: true,
          isLoading: false,
          error: null,
        })
      } else {
        set({ isLoading: false, error: null })
      }
      return data
    } catch (error) {
      const message = error.response?.data?.error || error.message || 'Failed to create account'
      set({ isLoading: false, error: message })
      throw new Error(message)
    }
  },

  resendVerification: async (email) => {
    const response = await axios.post('/api/auth/resend-verification', { email }, { timeout: 12000 })
    return response.data
  },

  logout: async () => {
    try {
      await axios.post('/api/auth/logout')
    } catch {
      // ignore
    }
    clearAuthToken()
    saveCachedUser(null)
    try {
      localStorage.removeItem('soundit_offline_mode')
    } catch {
      // ignore
    }
    await activateIsolatedProfile('signed-out')
    set({
      user: null,
      token: null,
      entitlement: UNSUBSCRIBED_ENTITLEMENT,
      isAuthenticated: false,
      isCloudConnected: false,
      error: null,
    })
  },

  clearError: () => set({ error: null }),

  enterOfflineLocalMode: async () => {
    clearAuthToken()
    saveCachedUser(null)
    try {
      localStorage.setItem('soundit_offline_mode', '1')
    } catch {
      // ignore
    }
    await activateIsolatedProfile('local-offline')
    set({
      user: { id: 'local-offline', name: 'Local DJ', email: 'Offline Local Library' },
      token: null,
      entitlement: { ...UNSUBSCRIBED_ENTITLEMENT, status: 'offline' },
      isAuthenticated: true,
      isCloudConnected: false,
      isInitializing: false,
      error: null,
    })
  },
}))

export default useAuthStore
