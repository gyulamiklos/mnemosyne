import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { api } from '../api'
import { clampRatio, photoRows } from './photoRows'

export interface GridPhoto {
  id: number
  /** The name of the picture for a screen reader, and its tooltip. */
  label: string
  /** Width by height. Unknown: a guess, put right when the picture has loaded. */
  ratio?: number
  /** Drawn in place of a picture that cannot be read. */
  stand?: ReactNode
}

/**
 * Photographs in rows of equal height, never cropped to a common shape. How high the rows are,
 * the gap and the edge around a picture come from the look (`--photo-*`).
 *
 * Every picture is one button: Tab enters the gallery once, the arrows walk through it.
 * `overlay` lies on the picture and may hold controls of its own, `caption` stands under it.
 */
export function PhotoGrid<P extends GridPhoto>({ label, photos, selected, openId, rowHeight, onOpen, overlay, caption, photoProps }: {
  label: string
  photos: P[]
  selected?: ReadonlySet<number>
  /** The photo whose details stand beside the gallery. It stays in sight when the rows are laid out again. */
  openId?: number
  /** Instead of the height the look gives. */
  rowHeight?: number
  onOpen: (index: number) => void
  overlay?: (photo: P, index: number) => ReactNode
  caption?: (photo: P) => ReactNode
  /** Mouse handlers for the whole tile, for selecting with a drag. */
  photoProps?: (photo: P) => { onMouseDown?: (e: MouseEvent) => void; onMouseEnter?: () => void }
}) {
  const box = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0, gap: 0, frame: 0 })
  const [measured, setMeasured] = useState<Record<number, number>>({})
  const [at, setAt] = useState(0)

  useLayoutEffect(() => {
    const el = box.current!
    const read = () => {
      const style = getComputedStyle(el), px = (name: string) => parseFloat(style.getPropertyValue(name)) || 0
      setSize({ width: el.clientWidth, height: px('--photo-row'), gap: px('--photo-gap'), frame: 2 * px('--photo-frame') })
    }
    read()
    const resized = new ResizeObserver(read); resized.observe(el)
    const look = new MutationObserver(read); look.observe(document.documentElement, { attributeFilter: ['data-look'] })
    return () => { resized.disconnect(); look.disconnect() }
  }, [])

  const rows = useMemo(() => photoRows(
    photos.map(p => clampRatio(p.ratio ?? measured[p.id])), size.width, rowHeight ?? size.height, size.gap, size.frame,
  ), [photos, measured, size, rowHeight])

  useEffect(() => {
    if (openId != null) box.current!.querySelector('[data-open]')?.scrollIntoView({ block: 'nearest' })
  }, [openId, size.width])

  const current = Math.min(at, photos.length - 1)
  function onKeyDown(e: KeyboardEvent) {
    const button = (e.target as HTMLElement).closest('[data-photo]')
    if (!button) return
    let to: number | undefined
    if (e.key === 'ArrowRight') to = current + 1
    else if (e.key === 'ArrowLeft') to = current - 1
    else if (e.key === 'Home') to = 0
    else if (e.key === 'End') to = photos.length - 1
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const row = rows.findIndex(r => r.boxes.some(b => b.index === current))
      const next = rows[row + (e.key === 'ArrowDown' ? 1 : -1)]
      if (next) to = nearest(next.boxes, middle(rows[row].boxes, current, size), size)
    }
    if (to === undefined || to < 0 || to >= photos.length) return
    e.preventDefault()
    setAt(to)
    const el = box.current!.querySelector<HTMLElement>(`[data-photo="${to}"]`)
    el?.focus({ preventScroll: true })
    el?.scrollIntoView({ block: 'nearest' })
  }

  return (
    <div ref={box} role="list" aria-label={label} onKeyDown={onKeyDown} className="photo-grid flex flex-col" style={{ gap: 'var(--photo-gap)' }}>
      {rows.map(row => (
        <div key={photos[row.boxes[0].index].id} role="presentation" className="flex items-start" style={{ gap: 'var(--photo-gap)' }}>
          {row.boxes.map(({ index, width }) => {
            const photo = photos[index], on = selected?.has(photo.id)
            return (
              <div key={photo.id} role="listitem" data-selected={on || undefined} data-open={photo.id === openId || undefined} style={{ width: width + size.frame }}
                className="photo-tile group/photo relative shrink-0 min-w-0" {...photoProps?.(photo)}>
                <div className="photo-print relative">
                  <button type="button" data-photo={index} tabIndex={index === current ? 0 : -1} aria-label={photo.label} title={photo.label}
                    onFocus={() => setAt(index)} onClick={e => { e.currentTarget.focus({ preventScroll: true }); onOpen(index) }}
                    className="photo-open block w-full overflow-hidden bg-raised outline-none" style={{ height: row.height }}>
                    {photo.stand ?? (
                      <img src={api.imageViewUrl(photo.id, row.height > 300 ? 1000 : 600)} alt="" loading="lazy" decoding="async" draggable={false}
                        onLoad={photo.ratio ? undefined : e => {
                          const { naturalWidth: w, naturalHeight: h } = e.currentTarget
                          if (h) setMeasured(m => m[photo.id] ? m : { ...m, [photo.id]: w / h })
                        }}
                        className="w-full h-full object-cover" />
                    )}
                  </button>
                  {overlay?.(photo, index)}
                </div>
                {caption && <div className="photo-caption">{caption(photo)}</div>}
              </div>
            )
          })}
        </div>
      ))}
    </div>
  )
}

type Boxes = { index: number; width: number }[]
type Spacing = { gap: number; frame: number }

function middle(boxes: Boxes, index: number, { gap, frame }: Spacing): number {
  let x = 0
  for (const b of boxes) { if (b.index === index) return x + (b.width + frame) / 2; x += b.width + frame + gap }
  return x
}
function nearest(boxes: Boxes, x: number, spacing: Spacing): number {
  return boxes.reduce((best, b) => Math.abs(middle(boxes, b.index, spacing) - x) < Math.abs(middle(boxes, best, spacing) - x) ? b.index : best, boxes[0].index)
}
