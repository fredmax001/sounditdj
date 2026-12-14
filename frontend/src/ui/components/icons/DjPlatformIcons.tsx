import React from 'react'
import { BrandLogo, DJ_PLATFORM_COLORS } from './BrandLogo'

export { BrandLogo, DJ_PLATFORM_COLORS }

export function DjPlatformIcon({
  platform,
  className = 'h-7 w-auto',
  presentation = 'card',
  surface = 'dark',
}: {
  platform: string
  className?: string
  presentation?: 'card' | 'icon' | 'wordmark'
  surface?: 'dark' | 'light'
}) {
  return (
    <BrandLogo
      brand={platform}
      className={className}
      presentation={presentation}
      surface={surface}
    />
  )
}
