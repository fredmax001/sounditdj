/**
 * Library Adapter & Compatibility Reporting Contracts
 *
 * Every DJ software / hardware / playlist adapter implements LibraryAdapter
 * so import, preview, compatibility pre-flight, and export behave uniformly.
 */

import type { CanonicalLibrary, PlaylistNode, Track } from './canonicalLibrary'

export type TargetProfileId =
  | 'rekordbox-xml'
  | 'rekordbox-usb'
  | 'cdj-900'
  | 'cdj-2000'
  | 'cdj-3000'
  | 'serato'
  | 'traktor'
  | 'virtualdj'
  | 'm3u8'
  | 'generic-usb'

export interface CompatibilityReport {
  targetProfile: TargetProfileId | string
  compatible: boolean
  preservedFields: string[]
  convertedFields: string[]
  unsupportedWarnings: string[]
  missingFiles: string[]
  audioCompatibility?: {
    supportedCount: number
    unsupportedCount: number
    issues: Array<{ trackId: string; filePath: string; reason: string }>
  }
  playlistCompatibility?: {
    supported: boolean
    notes: string[]
  }
  metadataCompatibility?: {
    hotCueLimit: number | null
    memoryCueLimit: number | null
    supportsLoops: boolean
    supportsBeatgrid: boolean
    notes: string[]
  }
}

export interface ImportPreviewResult {
  sourcePath: string
  format: string
  trackCount: number
  playlistCount: number
  tracks: Track[]
  playlists: PlaylistNode[]
  warnings: string[]
  missingFiles: string[]
}

export interface ImportCommitResult {
  importedTracks: number
  importedPlaylists: number
  skippedTracks: number
  warnings: string[]
}

export interface ExportOptions {
  targetProfile: TargetProfileId | string
  copyAudioFiles?: boolean
  createBackup?: boolean
  overwriteExisting?: boolean
  relativePaths?: boolean
}

export interface ExportResult {
  success: boolean
  destinationPath: string
  exportedTrackCount: number
  exportedPlaylistCount: number
  report: CompatibilityReport
  error?: string
}

export interface LibraryAdapter {
  readonly id: string
  readonly label: string

  detect(sourcePath: string): Promise<boolean>
  importPreview(sourcePath: string): Promise<ImportPreviewResult>
  importCommit(sourcePath: string, library?: CanonicalLibrary): Promise<ImportCommitResult>
  checkCompatibility(
    playlist: PlaylistNode,
    tracks: Track[],
    targetProfile: TargetProfileId | string,
  ): Promise<CompatibilityReport>
  exportToDestination(
    playlist: PlaylistNode,
    tracks: Track[],
    destinationPath: string,
    options: ExportOptions,
  ): Promise<ExportResult>
}
