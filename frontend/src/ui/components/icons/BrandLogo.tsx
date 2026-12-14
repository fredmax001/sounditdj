import React from 'react'

import seratoSvg from '../../../assets/brands/serato.svg'
import seratoIconPng from '../../../assets/brands/serato-icon.png'
import rekordboxPng from '../../../assets/brands/rekordbox.png'
import rekordboxWordmarkSvg from '../../../assets/brands/rekordbox-wordmark.svg'
import traktorPng from '../../../assets/brands/traktor.png'
import virtualdjPng from '../../../assets/brands/virtualdj.png'
import engineDjPng from '../../../assets/brands/engine-dj.png'
import djayPng from '../../../assets/brands/djay.png'
import djayWordmarkSvg from '../../../assets/brands/djay-wordmark.svg'
import appleMusicSvg from '../../../assets/brands/apple-music.svg'
import shazamSvg from '../../../assets/brands/shazam.svg'
import soundcloudSvg from '../../../assets/brands/soundcloud.svg'
import spotifySvg from '../../../assets/brands/spotify.svg'
import audiomackSvg from '../../../assets/brands/audiomack.svg'
import boomplayPng from '../../../assets/brands/boomplay.png'

export type BrandSurface = 'dark' | 'light'
export type BrandPresentation = 'card' | 'icon' | 'wordmark'

export const DJ_PLATFORM_COLORS: Record<string, string> = {
  serato: '#00A8E8',
  rekordbox: '#00D1FF',
  'rekordbox-xml': '#00D1FF',
  'rekordbox-db': '#00D1FF',
  'rekordbox-usb': '#00D1FF',
  traktor: '#FF5500',
  virtualdj: '#E11D48',
  'virtualdj-usb': '#E11D48',
  engine: '#10B981',
  'engine-dj-usb': '#10B981',
  djay: '#F59E0B',
  'apple-music': '#FA243C',
  m3u: '#94A3B8',
  shazam: '#0088FF',
  soundcloud: '#FF5500',
  spotify: '#1DB954',
  audiomack: '#FFA200',
  boomplay: '#00F0FF',
}

interface BrandAssetSpec {
  alt: string
  darkCard: string
  darkIcon?: string
  wordmark?: string
  darkOnLightNeedsBacking?: boolean
  lightOnDarkNeedsBacking?: boolean
}

const BRAND_ASSETS: Record<string, BrandAssetSpec> = {
  serato: {
    alt: 'Serato DJ',
    darkCard: seratoSvg,
    darkIcon: seratoIconPng,
    wordmark: seratoSvg,
    darkOnLightNeedsBacking: true,
  },
  rekordbox: {
    alt: 'rekordbox',
    darkCard: rekordboxPng,
    darkIcon: rekordboxPng,
    wordmark: rekordboxWordmarkSvg,
    darkOnLightNeedsBacking: false,
  },
  traktor: {
    alt: 'Native Instruments Traktor',
    darkCard: traktorPng,
    darkIcon: traktorPng,
  },
  virtualdj: {
    alt: 'VirtualDJ',
    darkCard: virtualdjPng,
    darkIcon: virtualdjPng,
  },
  engine: {
    alt: 'Engine DJ',
    darkCard: engineDjPng,
    darkIcon: engineDjPng,
    darkOnLightNeedsBacking: true,
  },
  djay: {
    alt: 'Algoriddim djay Pro',
    darkCard: djayPng,
    darkIcon: djayPng,
    wordmark: djayWordmarkSvg,
  },
  'apple-music': {
    alt: 'Apple Music',
    darkCard: appleMusicSvg,
    darkIcon: appleMusicSvg,
  },
  shazam: {
    alt: 'Shazam',
    darkCard: shazamSvg,
    darkIcon: shazamSvg,
  },
  soundcloud: {
    alt: 'SoundCloud',
    darkCard: soundcloudSvg,
    darkIcon: soundcloudSvg,
    darkOnLightNeedsBacking: false,
  },
  spotify: {
    alt: 'Spotify',
    darkCard: spotifySvg,
    darkIcon: spotifySvg,
  },
  audiomack: {
    alt: 'Audiomack',
    darkCard: audiomackSvg,
    darkIcon: audiomackSvg,
    darkOnLightNeedsBacking: true,
  },
  boomplay: {
    alt: 'Boomplay',
    darkCard: boomplayPng,
    darkIcon: boomplayPng,
    lightOnDarkNeedsBacking: true,
  },
}

const BRAND_ALIASES: Record<string, string> = {
  'rekordbox-xml': 'rekordbox',
  'rekordbox-db': 'rekordbox',
  'rekordbox-usb': 'rekordbox',
  'virtualdj-usb': 'virtualdj',
  'engine-dj': 'engine',
  'engine-dj-usb': 'engine',
  'djay-pro': 'djay',
}

export interface BrandLogoProps {
  brand: string
  alt?: string
  surface?: BrandSurface
  presentation?: BrandPresentation
  className?: string
  width?: number | string
  height?: number | string
}

/**
 * Displays verified, authentic DJ software and streaming platform brand logos.
 * Preserves aspect ratio (`object-fit: contain`), brand colors, and never silently substitutes generic icons.
 */
export function BrandLogo({
  brand,
  alt,
  surface = 'dark',
  presentation = 'card',
  className = '',
  width,
  height,
}: BrandLogoProps) {
  const normalized = BRAND_ALIASES[brand] || brand

  // Standard file-format badge for M3U / M3U8 (no invented software logo)
  if (normalized === 'm3u') {
    return (
      <span
        role="img"
        aria-label={alt || 'M3U / M3U8 Playlist Format'}
        className={`inline-flex items-center justify-center rounded-md border border-[#334155] bg-[#0F172A] px-2 py-1 font-mono text-[10px] font-bold tracking-wider text-[#CBD5E1] select-none shrink-0 ${className}`}
        style={{ width, height }}
      >
        .M3U8
      </span>
    )
  }

  const asset = BRAND_ASSETS[normalized]
  if (!asset) {
    // Explicitly report missing asset rather than substituting a generic geometric/music icon
    return (
      <span
        className={`inline-flex items-center justify-center rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[9px] text-amber-300 shrink-0 ${className}`}
        title={`Missing brand asset: ${brand}`}
      >
        {String(brand).toUpperCase()}
      </span>
    )
  }

  const src =
    presentation === 'wordmark' && asset.wordmark
      ? asset.wordmark
      : presentation === 'icon' && asset.darkIcon
      ? asset.darkIcon
      : asset.darkCard

  const needsDarkPillOnLightSurface = surface === 'light' && asset.darkOnLightNeedsBacking
  const needsLightPillOnDarkSurface = surface === 'dark' && asset.lightOnDarkNeedsBacking

  const wrapperBg = needsDarkPillOnLightSurface
    ? 'rounded px-1.5 py-0.5 bg-[#0A1018]'
    : needsLightPillOnDarkSurface
    ? 'rounded px-1.5 py-0.5 bg-white/95'
    : ''

  return (
    <span
      className={`inline-flex items-center justify-center shrink-0 ${wrapperBg} ${className}`}
      style={{ width, height }}
    >
      <img
        src={src}
        alt={alt || asset.alt}
        draggable={false}
        style={{
          maxWidth: '100%',
          maxHeight: '100%',
          width: 'auto',
          height: '100%',
          objectFit: 'contain',
        }}
        className="block select-none pointer-events-none"
      />
    </span>
  )
}

export default BrandLogo
