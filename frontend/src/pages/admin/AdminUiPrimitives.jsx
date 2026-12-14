import React from 'react'
import { ChevronLeft, ChevronRight, Inbox, X } from 'lucide-react'

export function formatNumber(value) {
  if (typeof value === 'number') {
    return new Intl.NumberFormat('en-US').format(value)
  }
  return value ?? '0'
}

export function formatCurrencyCents(cents = 0) {
  const dollars = (Number(cents) || 0) / 100
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(dollars)
}

export function formatDateTime(value) {
  if (!value) return 'Never'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return String(value)
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date)
}

const BADGE_TONES = {
  gold: 'bg-brand-accent/15 border-brand-accent/35 text-brand-accent',
  sky: 'bg-brand-sky/15 border-brand-sky/35 text-brand-sky',
  success: 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300',
  warning: 'bg-amber-500/15 border-amber-500/35 text-amber-300',
  danger: 'bg-red-500/15 border-red-500/35 text-red-300',
  neutral: 'bg-background-tertiary border-border text-text-secondary',
}

export function StatusBadge({ tone = 'neutral', children }) {
  return (
    <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-[11px] font-semibold tracking-wide ${BADGE_TONES[tone] || BADGE_TONES.neutral}`}>
      <span className="w-1.5 h-1.5 rounded-full bg-current" />
      {children}
    </span>
  )
}

export function Panel({ title, subtitle, actions = null, children, className = '' }) {
  return (
    <div className={`bg-background-secondary border border-border rounded-xl overflow-hidden ${className}`}>
      {(title || actions) && (
        <div className="px-5 py-4 border-b border-border flex flex-wrap items-center justify-between gap-3">
          <div>
            {title && <h3 className="text-sm font-bold text-text-primary">{title}</h3>}
            {subtitle && <p className="text-xs font-light text-text-muted mt-0.5">{subtitle}</p>}
          </div>
          {actions && <div className="flex items-center gap-2">{actions}</div>}
        </div>
      )}
      <div className="p-5">{children}</div>
    </div>
  )
}

export function StatCard({ label, value, hint = null, icon: Icon = null, tone = 'gold' }) {
  const accentColor =
    tone === 'sky' ? 'text-brand-sky' : tone === 'success' ? 'text-emerald-400' : tone === 'danger' ? 'text-red-400' : tone === 'warning' ? 'text-amber-400' : 'text-brand-accent'

  return (
    <div className="bg-background-secondary border border-border rounded-xl p-4 flex flex-col justify-between gap-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-bold uppercase tracking-wider text-text-muted">{label}</span>
        {Icon && <Icon className={`w-4 h-4 ${accentColor} shrink-0`} />}
      </div>
      <div>
        <div className="text-2xl font-bold text-text-primary font-mono">{value}</div>
        {hint && <div className="text-[11px] font-light text-text-secondary mt-1">{hint}</div>}
      </div>
    </div>
  )
}

export function EmptyState({ title = 'No records found', description = 'Try adjusting your filters or check back once activity arrives.' }) {
  return (
    <div className="py-12 px-4 text-center space-y-2 border border-dashed border-border rounded-xl bg-background-primary/40">
      <Inbox className="w-8 h-8 text-text-muted mx-auto" />
      <div className="text-sm font-bold text-text-primary">{title}</div>
      <p className="text-xs font-light text-text-secondary max-w-md mx-auto">{description}</p>
    </div>
  )
}

export function PaginationBar({ page, limit, total, onPageChange }) {
  const totalPages = Math.max(1, Math.ceil(total / limit))
  if (total <= limit) return null
  return (
    <div className="pt-4 mt-4 border-t border-border flex items-center justify-between text-xs text-text-secondary">
      <span>
        Showing {Math.min((page - 1) * limit + 1, total)}–{Math.min(page * limit, total)} of {formatNumber(total)}
      </span>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
          className="px-2.5 py-1.5 rounded-lg bg-background-primary border border-border hover:border-brand-accent disabled:opacity-40 flex items-center gap-1"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
          <span>Prev</span>
        </button>
        <span className="px-2 font-mono">
          {page} / {totalPages}
        </span>
        <button
          type="button"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
          className="px-2.5 py-1.5 rounded-lg bg-background-primary border border-border hover:border-brand-accent disabled:opacity-40 flex items-center gap-1"
        >
          <span>Next</span>
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  )
}

export function ConfirmModal({
  isOpen,
  title,
  message,
  confirmLabel = 'Confirm',
  tone = 'gold',
  requireInput = false,
  inputLabel = 'Reason / Notes',
  inputPlaceholder = '',
  onCancel,
  onConfirm,
  busy = false,
}) {
  const [note, setNote] = React.useState('')

  React.useEffect(() => {
    if (isOpen) setNote('')
  }, [isOpen])

  if (!isOpen) return null

  return (
    <div className="fixed inset-0 z-[100] bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-background-secondary border border-border rounded-2xl shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-border flex items-center justify-between">
          <h3 className="text-sm font-bold text-text-primary">{title}</h3>
          <button type="button" onClick={onCancel} className="text-text-muted hover:text-text-primary">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5 space-y-4">
          <p className="text-xs font-light text-text-secondary leading-relaxed">{message}</p>
          {requireInput && (
            <div>
              <label className="block text-[11px] font-bold uppercase text-text-muted mb-1.5">{inputLabel}</label>
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={inputPlaceholder}
                className="w-full px-3 py-2 rounded-lg bg-background-primary border border-border text-xs text-text-primary focus:outline-none focus:border-brand-accent"
              />
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onCancel}
              disabled={busy}
              className="px-4 py-2 rounded-lg bg-background-primary border border-border text-xs font-semibold text-text-secondary hover:text-text-primary"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => onConfirm(note)}
              className={`px-4 py-2 rounded-lg text-xs font-bold disabled:opacity-50 ${
                tone === 'danger'
                  ? 'bg-red-500 text-white hover:bg-red-600'
                  : 'bg-brand-accent text-brand-primary hover:opacity-90'
              }`}
            >
              {busy ? 'Processing...' : confirmLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
