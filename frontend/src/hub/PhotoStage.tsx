/**
 * One photo over everything. A finger swipes to the next one and pulls down to close, two fingers
 * or a double tap enlarge, the arrow keys turn the pages. What is written on it comes from the page
 * as `children`; `over` draws on the photo itself and is enlarged with it.
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useT } from '../SettingsContext'
import { useFrame } from './frame'

const GAP = 24
interface Zoom { k: number; x: number; y: number }
const WHOLE: Zoom = { k: 1, x: 0, y: 0 }

export function PhotoStage<P extends { id: number; width: number; height: number }>({ photos, src, at, onTurn, onClose, over, onTap, label, margin = 0, children }: {
  photos: P[]
  src: (photo: P) => string
  at: number
  onTurn: (to: number) => void
  onClose: () => void
  over?: (photo: P) => ReactNode
  /** A tap on the photo, for instance to hide the writing. */
  onTap?: () => void
  label: string
  /** What stays free around a whole photo, for a look that gives it an edge. */
  margin?: number
  children?: ReactNode
}) {
  const t = useT()
  const { width, height } = useFrame()
  const stage = useRef<HTMLDivElement>(null), track = useRef<HTMLDivElement>(null)
  const [zoomed, setZoomed] = useState(false)
  const [failed, setFailed] = useState<ReadonlySet<number>>(new Set())
  const zoom = useRef<Zoom>(WHOLE)
  const latest = useRef({ at, count: photos.length, width, height, onTurn, onClose, onTap })
  latest.current = { at, count: photos.length, width, height, onTurn, onClose, onTap }

  /** The photo as large as it fits. */
  const fit = (p: P) => { const f = Math.min((width - 2 * margin) / p.width, (height - 2 * margin) / p.height); return { w: p.width * f, h: p.height * f } }
  const size = photos[at] ? fit(photos[at]) : { w: 0, h: 0 }
  const sizeRef = useRef(size)
  sizeRef.current = size

  const place = (dx: number, dy: number, smooth: boolean) => {
    const el = track.current
    if (!el) return
    el.style.transition = smooth ? '' : 'none'
    el.style.transform = `translate3d(${-latest.current.at * (latest.current.width + GAP) + dx}px, ${dy}px, 0)`
    stage.current!.style.setProperty('--pulled', String(Math.min(1, Math.abs(dy) / 300)))
  }
  const showZoom = (z: Zoom, smooth = false) => {
    const { w, h } = sizeRef.current, f = latest.current
    const k = Math.min(5, Math.max(1, z.k)), mx = Math.max(0, (w * k - f.width) / 2), my = Math.max(0, (h * k - f.height) / 2)
    zoom.current = k === 1 ? WHOLE : { k, x: Math.min(mx, Math.max(-mx, z.x)), y: Math.min(my, Math.max(-my, z.y)) }
    const el = track.current?.querySelector<HTMLElement>('[data-current]')
    if (el) { el.style.transition = smooth ? 'transform 200ms ease-out' : 'none'; el.style.transform = `translate(${zoom.current.x}px, ${zoom.current.y}px) scale(${zoom.current.k})` }
    setZoomed(zoom.current.k > 1)
  }

  // The new photo slides in from wherever the finger let go.
  const photoId = photos[at]?.id
  useLayoutEffect(() => {
    zoom.current = WHOLE
    setZoomed(false)
    for (const el of track.current?.querySelectorAll<HTMLElement>('[data-slide]') ?? []) el.style.transform = ''
    place(0, 0, true)
  }, [at, photoId])
  // Another size, for instance when the look hides its controls: an enlarged photo stays enlarged.
  useLayoutEffect(() => { place(0, 0, true); showZoom(zoom.current) }, [width, height])

  useEffect(() => {
    const el = stage.current!
    const fingers = new Map<number, { x: number; y: number }>()
    let start = { x: 0, y: 0, t: 0 }, way: 'x' | 'y' | 'zoom' | null = null, pinch: { d: number; k: number } | null = null
    let tap = { t: 0, x: 0, y: 0 }, tapTimer: ReturnType<typeof setTimeout>, told = false, last = { x: 0, t: 0 }, speed = 0
    /** From the middle of the frame, which is where the photo is enlarged from. */
    const local = (e: { clientX: number; clientY: number }) => { const r = el.getBoundingClientRect(); return { x: e.clientX - r.left - r.width / 2, y: e.clientY - r.top - r.height / 2 } }
    const middle = () => { const p = [...fingers.values()]; return { x: (p[0].x + p[1].x) / 2, y: (p[0].y + p[1].y) / 2, d: Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) } }
    const zoomAt = (p: { x: number; y: number }, k: number, smooth = false) => { const z = zoom.current, f = Math.min(5, Math.max(1, k)) / z.k; showZoom({ k: z.k * f, x: p.x - (p.x - z.x) * f, y: p.y - (p.y - z.y) * f }, smooth) }

    const down = (e: PointerEvent) => {
      if (e.button || (e.target as Element).closest('button, a, [data-no-pan]')) return
      el.setPointerCapture(e.pointerId)
      fingers.set(e.pointerId, local(e))
      if (fingers.size === 1) { start = { ...local(e), t: e.timeStamp }; way = null; last = { x: start.x, t: e.timeStamp }; speed = 0 }
      else if (fingers.size === 2) { way = 'zoom'; place(0, 0, true); pinch = { d: middle().d, k: zoom.current.k } }
    }
    const move = (e: PointerEvent) => {
      const was = fingers.get(e.pointerId)
      if (!was) return
      const now = local(e)
      if (fingers.size === 2 && pinch) {
        const before = middle()
        fingers.set(e.pointerId, now)
        const m = middle()
        zoom.current = { ...zoom.current, x: zoom.current.x + m.x - before.x, y: zoom.current.y + m.y - before.y }
        zoomAt(m, pinch.k * m.d / Math.max(1, pinch.d))
        return
      }
      fingers.set(e.pointerId, now)
      const dx = now.x - start.x, dy = now.y - start.y
      if (!way) {
        if (Math.hypot(dx, dy) < 8) return
        way = zoom.current.k > 1 ? 'zoom' : Math.abs(dx) > Math.abs(dy) ? 'x' : 'y'
      }
      if (way === 'zoom') { showZoom({ ...zoom.current, x: zoom.current.x + now.x - was.x, y: zoom.current.y + now.y - was.y }); return }
      if (e.timeStamp > last.t) { speed = speed * 0.4 + (now.x - last.x) / (e.timeStamp - last.t) * 0.6; last = { x: now.x, t: e.timeStamp } }
      const { at, count } = latest.current
      const end = way === 'x' && ((dx > 0 && at === 0) || (dx < 0 && at === count - 1))
      place(way === 'x' ? (end ? dx / 4 : dx) : 0, way === 'y' ? Math.max(0, dy) : 0, false)
    }
    const up = (e: PointerEvent) => {
      if (!fingers.has(e.pointerId)) return
      const now = local(e)
      fingers.delete(e.pointerId)
      if (fingers.size) { pinch = null; way = 'zoom'; return }
      pinch = null
      const dx = now.x - start.x, dy = now.y - start.y, { at, count, width, onTurn, onClose, onTap } = latest.current
      if (e.type === 'pointercancel') { place(0, 0, true); return }
      if (way === 'x') {
        const far = Math.abs(dx) > width * 0.3 || (Math.abs(speed) > 0.35 && Math.sign(speed) === Math.sign(dx))
        const to = at - Math.sign(dx)
        if (far && to >= 0 && to < count) onTurn(to)
        else place(0, 0, true)
      } else if (way === 'y') {
        if (dy > 110) onClose()
        else place(0, 0, true)
      } else if (!way) {
        clearTimeout(tapTimer)
        if (e.timeStamp - tap.t < 280 && Math.hypot(now.x - tap.x, now.y - tap.y) < 40) {
          // On a slow phone the first tap may have counted already: taken back.
          if (told) onTap?.()
          told = false; tap.t = 0
          zoomAt(now, zoom.current.k > 1 ? 1 : 2.5, true)
        }
        else { tap = { t: e.timeStamp, x: now.x, y: now.y }; told = false; tapTimer = setTimeout(() => { told = true; onTap?.() }, 290) }
      }
    }
    const wheel = (e: WheelEvent) => { if ((e.target as Element).closest('[data-no-pan]')) return; e.preventDefault(); zoomAt(local(e), zoom.current.k * Math.exp(-Math.max(-120, Math.min(120, e.deltaY)) * (e.ctrlKey ? 0.01 : 0.0025))) }
    const key = (e: globalThis.KeyboardEvent) => {
      // Something lies over the photo, or somebody is typing.
      if (e.defaultPrevented || (e.target as Element).closest?.('input, textarea, select') || el.closest('[inert]')) return
      const { at, count, onTurn } = latest.current
      if (e.key === 'ArrowRight' && at < count - 1) onTurn(at + 1)
      else if (e.key === 'ArrowLeft' && at > 0) onTurn(at - 1)
      else if (e.key === 'Home') onTurn(0)
      else if (e.key === 'End') onTurn(count - 1)
      else if (e.key === '+') zoomAt({ x: 0, y: 0 }, zoom.current.k * 1.5, true)
      else if (e.key === '-') zoomAt({ x: 0, y: 0 }, zoom.current.k / 1.5, true)
      else return
      e.preventDefault()
    }
    el.addEventListener('pointerdown', down)
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
    el.addEventListener('wheel', wheel, { passive: false })
    addEventListener('keydown', key)
    return () => {
      clearTimeout(tapTimer)
      el.removeEventListener('pointerdown', down); el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); el.removeEventListener('wheel', wheel)
      removeEventListener('keydown', key)
    }
  }, [])

  return (
    <div ref={stage} role="group" aria-label={label} className="photo-stage on-photo" data-zoomed={zoomed || undefined}>
      <div ref={track} className="photo-track">
        {[at - 1, at, at + 1].map(i => {
          const p = photos[i]
          if (!p) return null
          const { w, h } = fit(p), current = i === at
          return (
            <div key={p.id} className="photo-slide" aria-hidden={!current || undefined} style={{ left: i * (width + GAP), width, height }}>
              <div data-slide data-current={current || undefined} className="relative" style={{ width: w, height: h }}>
                {failed.has(p.id)
                  ? <p className="absolute inset-0 grid place-items-center p-6 text-center text-ink">{t('hub.photoFailed')}</p>
                  : <img src={src(p)} alt={label} draggable={false} className="size-full" onError={() => setFailed(f => new Set(f).add(p.id))} />}
                {current && over?.(p)}
              </div>
            </div>
          )
        })}
      </div>
      {children}
    </div>
  )
}
