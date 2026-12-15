import React, { useEffect, useState } from 'react'
import { Check, Copy, ExternalLink, Loader2, RefreshCw } from 'lucide-react'
import axios from '../config/axios.js'

export async function mintDesktopCallback(purpose = 'login') {
  const { data } = await axios.post('/api/auth/desktop-code', { purpose }, { timeout: 10000 })
  return data
}

export default function DesktopHandoffCard({
  purpose = 'login',
  autoMint = false,
  autoLaunch = false,
  initialData = null,
}) {
  const [handoff, setHandoff] = useState(initialData)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const [launched, setLaunched] = useState(false)

  useEffect(() => {
    if (initialData) setHandoff(initialData)
  }, [initialData])

  const generate = async (launchNow = false) => {
    setLoading(true)
    setError('')
    try {
      const data = await mintDesktopCallback(purpose)
      setHandoff(data)
      if (launchNow && data?.callbackUrl) {
        setLaunched(true)
        window.location.href = data.callbackUrl
      }
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'Could not generate desktop callback')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (autoMint && !handoff && !loading) {
      generate(autoLaunch)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoMint, autoLaunch])

  const handleCopyCode = async () => {
    if (!handoff?.code) return
    try {
      await navigator.clipboard.writeText(handoff.code)
      setCopied(true)
      setTimeout(() => setCopied(false), 2500)
    } catch {
      // ignore clipboard errors
    }
  }

  return (
    <div className="rounded-xl border border-brand-accent/35 bg-brand-accent/5 p-4 space-y-3 text-left">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="text-xs font-bold uppercase tracking-wider text-brand-accent">
            {purpose === 'billing' ? 'Return to Sound It DJ App (Unlock Pro)' : 'Connect to Sound It DJ Desktop App'}
          </h3>
          <p className="text-xs text-text-secondary mt-1">
            {launched
              ? 'Launching Sound It DJ via sounditdj:// callback. If your browser asks for permission, click Open.'
              : 'Send your verified session directly back to the Sound It DJ desktop app with a one-time secure callback.'}
          </p>
        </div>
      </div>

      {error && (
        <p className="text-xs text-red-400">{error}</p>
      )}

      {loading ? (
        <div className="flex items-center gap-2 text-xs text-text-secondary">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-brand-accent" />
          <span>Preparing secure one-time callback…</span>
        </div>
      ) : handoff?.callbackUrl ? (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <a
              href={handoff.callbackUrl}
              onClick={() => setLaunched(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-brand-accent text-brand-primary text-xs font-bold hover:opacity-90 transition-opacity"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>{purpose === 'billing' ? 'Open Sound It DJ & Unlock Pro' : 'Open Sound It DJ App'}</span>
            </a>
            <button
              type="button"
              onClick={() => generate(true)}
              className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-border text-xs text-text-secondary hover:text-text-primary transition-colors"
            >
              <RefreshCw className="w-3 h-3" />
              <span>New Link</span>
            </button>
          </div>

          <div className="flex items-center gap-2 bg-background-primary border border-border rounded-lg px-2.5 py-1.5">
            <span className="text-[11px] text-text-muted shrink-0">Connect Code:</span>
            <code className="text-[11px] font-mono text-brand-accent truncate flex-1">{handoff.code}</code>
            <button
              type="button"
              onClick={handleCopyCode}
              className="inline-flex items-center gap-1 text-[11px] text-text-secondary hover:text-text-primary shrink-0"
            >
              {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => generate(true)}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-brand-accent text-brand-primary text-xs font-bold hover:opacity-90 transition-opacity"
        >
          <ExternalLink className="w-3.5 h-3.5" />
          <span>{purpose === 'billing' ? 'Sync Subscription to Desktop App' : 'Send Login to Desktop App'}</span>
        </button>
      )}
    </div>
  )
}
