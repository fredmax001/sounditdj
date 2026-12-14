/**
 * External Device, Safe Transfer Queue & Missing-File Relinker Contracts
 */

export type DetectedDjFormat =
  | 'rekordbox-usb'
  | 'serato'
  | 'engine-prime'
  | 'virtualdj'
  | 'traktor'

export interface ExternalDevice {
  id: string
  label: string
  mountPath: string
  filesystem: string | null
  totalBytes: number
  freeBytes: number
  writable?: boolean
  isRemovable?: boolean
  detectedDjFormats: DetectedDjFormat[]
}

export type TransferStatus =
  | 'queued'
  | 'preflight'
  | 'transferring'
  | 'verifying'
  | 'completed'
  | 'cancelled'
  | 'failed'

export interface TransferJob {
  id: string
  operation?: 'import-from-usb' | 'export-to-usb' | 'copy'
  status: TransferStatus
  currentFile: string | null
  completedCount: number
  totalCount: number
  bytesTransferred: number
  totalBytes: number
  startedAt?: number
  warnings: string[]
  errors: string[]
}

export type RelinkMatchMethod = 'exact-relative-path' | 'filename-duration-tags'

export interface RelinkCandidate {
  trackId: string
  originalPath: string
  candidatePath: string
  confidence: number
  method: RelinkMatchMethod
  durationDeltaMs?: number | null
  matchedFields: string[]
}
