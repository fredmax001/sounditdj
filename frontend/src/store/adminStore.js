import { create } from 'zustand'
import adminApi, { clearAdminToken, getAdminToken, setAdminToken } from '@config/adminAxios'

const initialState = {
  admin: null,
  token: getAdminToken(),
  isAuthenticated: Boolean(getAdminToken()),
  isInitializing: true,
  isLoading: false,
  isRefreshing: false,
  error: null,
  challengeToken: null,
  challengeMeta: null,
  dashboard: null,
  range: '7d',
  settings: null,
}

const useAdminStore = create((set, get) => ({
  ...initialState,

  initializeAdmin: async () => {
    const token = getAdminToken()
    if (!token) {
      set({ admin: null, token: null, isAuthenticated: false, isInitializing: false })
      return
    }
    set({ isInitializing: true, error: null })
    try {
      const response = await adminApi.get('/api/admin/profile')
      set({
        admin: response.data.admin,
        token,
        isAuthenticated: true,
        isInitializing: false,
      })
    } catch (error) {
      clearAdminToken()
      set({
        admin: null,
        token: null,
        isAuthenticated: false,
        isInitializing: false,
        challengeToken: null,
        challengeMeta: null,
        error: error.response?.data?.error || null,
      })
    }
  },

  login: async ({ email, password }) => {
    set({ isLoading: true, error: null })
    try {
      const response = await adminApi.post('/api/admin/login', { email, password })
      const data = response.data
      if (!data.requiresTwoFactor && data.token) {
        setAdminToken(data.token)
        set({
          admin: data.admin,
          token: data.token,
          isAuthenticated: true,
          isLoading: false,
          challengeToken: null,
          challengeMeta: null,
          error: null,
        })
        return data
      }
      set({
        isLoading: false,
        challengeToken: data.challengeToken,
        challengeMeta: {
          admin: data.admin,
          expiresAt: data.expiresAt,
          developmentCode: data.developmentCode || null,
          ipMonitoring: data.ipMonitoring,
        },
      })
      return data
    } catch (error) {
      const message = error.response?.data?.error || 'Failed to sign in'
      set({ isLoading: false, error: message })
      throw new Error(message)
    }
  },

  verifyTwoFactor: async ({ code }) => {
    const challengeToken = get().challengeToken
    if (!challengeToken) {
      const message = 'Verification challenge expired. Please sign in again.'
      set({ error: message })
      throw new Error(message)
    }
    set({ isLoading: true, error: null })
    try {
      const response = await adminApi.post('/api/admin/verify-2fa', { challengeToken, code })
      setAdminToken(response.data.token)
      set({
        admin: response.data.admin,
        token: response.data.token,
        isAuthenticated: true,
        isLoading: false,
        challengeToken: null,
        challengeMeta: null,
        error: null,
      })
      return response.data.admin
    } catch (error) {
      const message = error.response?.data?.error || 'Invalid authenticator code'
      set({ isLoading: false, error: message })
      throw new Error(message)
    }
  },

  fetchDashboard: async (rangeOverride = null) => {
    const range = rangeOverride || get().range || '7d'
    set({ isRefreshing: true, error: null, range })
    try {
      const response = await adminApi.get('/api/admin/dashboard', { params: { range } })
      set({ dashboard: response.data, isRefreshing: false })
      return response.data
    } catch (error) {
      const message = error.response?.data?.error || 'Failed to load dashboard'
      set({ isRefreshing: false, error: message })
      if (error.response?.status === 401) get().logout()
      throw new Error(message)
    }
  },

  fetchSettings: async () => {
    const response = await adminApi.get('/api/admin/settings')
    set({ settings: response.data.settings })
    return response.data.settings
  },

  updateSettings: async (nextSettings) => {
    const response = await adminApi.put('/api/admin/settings', nextSettings)
    set({ settings: response.data.settings })
    return response.data.settings
  },

  downloadReportCsv: async (type) => {
    const response = await adminApi.get('/api/admin/reports/export', {
      params: { type },
      responseType: 'blob',
    })
    const url = window.URL.createObjectURL(new Blob([response.data]))
    const link = document.createElement('a')
    link.href = url
    link.setAttribute('download', `sounditdj-${type}-${new Date().toISOString().slice(0, 10)}.csv`)
    document.body.appendChild(link)
    link.click()
    link.remove()
    window.URL.revokeObjectURL(url)
  },

  clearError: () => set({ error: null }),
  clearChallenge: () => set({ challengeToken: null, challengeMeta: null, error: null }),

  logout: () => {
    clearAdminToken()
    set({
      ...initialState,
      token: null,
      isAuthenticated: false,
      isInitializing: false,
    })
  },
}))

export default useAdminStore
