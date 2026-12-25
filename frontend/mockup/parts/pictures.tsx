/** Photographs: addresses, a face cut out of its photo, and rows in true proportions. */
import { useState, type CSSProperties, type ReactNode } from 'react'
import { displayInitials } from '../../src/SettingsContext'
import { LineRing, useLines } from '../../src/lineMarks'
import { PhotoRows as Rows } from '../../src/hub/PhotoRows'
import type { Person, Photo } from '../model/family'
import { useFamily, useNameOf } from '../model/store'
import { openOver } from '../../src/hub/route'
import { useText } from '../texts'

/** Next to the page, in `vite` as in the built folder. */
export const DATA = 'mockup/data/'
export const photoUrl = (p: Photo) => p.mine ? p.file : DATA + p.file
export const thumbUrl = (p: Photo) => p.mine ? p.file : DATA + p.thumb

/**
 * The face of somebody, or the initials where there is no photograph. It fills its box, so the look
 * decides on size and shape. The name stands beside it, so it is silent. `room` is how much is seen
 * around the face: 1 is the face alone.
 */
export function Portrait({ person, room = 1.7, large, className = '', style }: { person: Person; room?: number; large?: boolean; className?: string; style?: CSSProperties }) {
  const index = useFamily()
  const face = index.portrait.get(person.id), photo = face && index.photo.get(face.image_id)
  const [failed, setFailed] = useState(false)
  if (!face || !photo || failed) return (
    <span aria-hidden="true" className={`portrait-none relative grid place-items-center overflow-hidden bg-raised font-semibold text-soft ${className}`} style={style}>{displayInitials(person)}</span>
  )
  const [x1, y1, x2, y2] = face.box, w = photo.width, h = photo.height
  const side = Math.min(Math.max(x2 - x1, y2 - y1) * room, w, h)
  const left = Math.min(Math.max((x1 + x2 - side) / 2, 0), w - side), top = Math.min(Math.max((y1 + y2 - side) / 2, 0), h - side)
  return (
    <span aria-hidden="true" className={`portrait relative block overflow-hidden bg-raised ${className}`} style={style}>
      <span className="portrait-square">
        <img src={(large ? photoUrl : thumbUrl)(photo)} alt="" loading="lazy" draggable={false} onError={() => setFailed(true)} className="absolute max-w-none"
          style={{ width: `${w / side * 100}%`, height: `${h / side * 100}%`, left: `${-left / side * 100}%`, top: `${-top / side * 100}%` }} />
      </span>
    </span>
  )
}

/** The portrait on a round station, with a ring in the colours of the person's lines (look `branches`). */
export function RingPortrait({ person, size, className = '', ...rest }: { person: Person; size: number; room?: number; large?: boolean; className?: string }) {
  const own = useLines()?.of.get(person.id) ?? []
  const ring = Math.max(3, Math.round(size * 0.07)), gap = size < 60 ? 1.5 : 2, face = size - 2 * (ring + gap)
  return (
    <span aria-hidden="true" className={`ring-portrait relative grid shrink-0 place-items-center rounded-full ${className}`} style={{ width: size, height: size }}>
      <LineRing lines={own} size={size} width={ring} />
      <Portrait person={person} {...rest} className="rounded-full" style={{ width: face, height: face, fontSize: size * 0.3 }} />
    </span>
  )
}

/** What a photo shows, for its label: the names, or only that it is a photo. */
export function usePhotoLabel() {
  const index = useFamily(), t = useText(), nameOf = useNameOf()
  return (p: Photo) => {
    const names = [...new Set((index.facesOn.get(p.id) ?? []).flatMap(f => f.person_id == null ? [] : [f.person_id]))].flatMap(id => index.person.has(id) ? [nameOf(index.person.get(id))] : [])
    return names.length ? t('photo.of', { names: names.join(', ') }) : t('photo.plain')
  }
}

/** Rows of equal height. `row`, `gap` and `frame` (a white edge, both sides together) are the look's. */
export function PhotoRows({ photos, list, ...rest }: {
  photos: Photo[]
  /** What the viewer turns through: `all`, `person:40`, `event:6`. */
  list: string
  row: number
  gap: number
  frame?: number
  /** Room under each row, for what `renderPhoto` writes there. */
  below?: number
  /** Only so many; the last one says how many more there are. */
  max?: number
  renderPhoto?: (photo: Photo, picture: ReactNode) => ReactNode
}) {
  const labelOf = usePhotoLabel()
  return <Rows photos={photos} src={thumbUrl} label={labelOf} onOpen={p => openOver('photo', p.id, list)} {...rest} />
}
