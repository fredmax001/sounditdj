import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter, HashRouter } from 'react-router-dom'
import { Toaster } from 'react-hot-toast'
import App from './App'
import './styles/index.css'

const isElectronDesktop = typeof window !== 'undefined' && Boolean(window.electronAPI?.isElectron)

if (!isElectronDesktop && typeof window !== 'undefined' && window.location.hash.startsWith('#/')) {
  const cleanTarget = window.location.hash.slice(1)
  window.history.replaceState(null, '', cleanTarget)
}

const Router = isElectronDesktop ? HashRouter : BrowserRouter

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <Router>
      <App />
      <Toaster
        position="bottom-right"
        toastOptions={{
          duration: 4000,
          style: {
            background: '#0a0a0a',
            color: '#ffffff',
            border: '1px solid rgba(255, 255, 0, 0.3)',
          },
          success: {
            iconTheme: {
              primary: '#FFFF00',
              secondary: '#000000',
            },
          },
          error: {
            iconTheme: {
              primary: '#ef4444',
              secondary: '#ffffff',
            },
          },
        }}
      />
    </Router>
  </React.StrictMode>,
)
