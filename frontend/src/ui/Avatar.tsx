import { useState } from 'react'
import { api } from '../api'

/** A face, or the initials where there is no photograph. The name stands beside it, so it is silent. */
export function Avatar({ faceId, initials, size = 32, className = '' }: {
  faceId?: number | null
  initials: string
  size?: number
  className?: string
}) {
  const [failed, setFailed] = useState<number | null>(null)
  const shape = `rounded-full shrink-0 ${className}`
  if (faceId != null && failed !== faceId) return (
    <img src={api.faceThumbnailUrl(faceId, size * 2)} alt="" loading="lazy" onError={() => setFailed(faceId)}
      className={`object-cover bg-raised ${shape}`} style={{ width: size, height: size }} />
  )
  return (
    <span aria-hidden="true" className={`inline-flex items-center justify-center bg-zinc-700 text-ink font-semibold ${shape}`}
      style={{ width: size, height: size, fontSize: Math.max(11, Math.round(size * 0.38)) }}>{initials}</span>
  )
}
