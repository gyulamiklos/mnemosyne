/** Photographs in rows of equal height, in their true proportions. */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { clampRatio, photoRows } from '../ui/photoRows'

export function PhotoRows<P extends { id: number; width: number; height: number }>({ photos, src, label, onOpen, row, gap, frame = 0, below = 0, max, renderPhoto }: {
  photos: P[]
  src: (photo: P) => string
  label: (photo: P) => string
  onOpen: (photo: P) => void
  row: number
  gap: number
  /** A white edge, both sides together. */
  frame?: number
  /** Room under each row, for what `renderPhoto` writes there. */
  below?: number
  /** Only so many; the last one says how many more there are. */
  max?: number
  renderPhoto?: (photo: P, picture: ReactNode) => ReactNode
}) {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const watch = new ResizeObserver(([e]) => setWidth(e.contentRect.width))
    watch.observe(box.current!)
    return () => watch.disconnect()
  }, [])
  const shown = max && photos.length > max ? photos.slice(0, max) : photos
  const rows = useMemo(() => photoRows(shown.map(p => clampRatio(p.width / p.height)), width, row, gap, frame), [shown, width, row, gap, frame])
  return (
    <div ref={box} className="flex flex-col" style={{ gap: gap + below, paddingBottom: below }}>
      {rows.map((r, i) => (
        <div key={i} className="flex" style={{ gap }}>
          {r.boxes.map(b => {
            const p = shown[b.index], more = shown.length < photos.length && b.index === shown.length - 1 ? photos.length - shown.length : 0
            const picture = <img src={src(p)} alt="" loading="lazy" className="size-full object-cover" />
            return (
              <button key={p.id} type="button" data-photo={p.id} aria-label={label(p)} onClick={() => onOpen(p)}
                className="photo-tile relative block shrink-0 bg-raised" style={{ width: b.width + frame, height: r.height + frame }}>
                {renderPhoto ? renderPhoto(p, picture) : picture}
                {more > 0 && <span className="absolute inset-0 grid place-items-center bg-black/60 text-heading font-semibold text-white">+{more}</span>}
              </button>
            )
          })}
        </div>
      ))}
    </div>
  )
}
