/**
 * Looking around in something larger than the screen: drag, throw, wheel, pinch, double tap.
 *
 * The position lives outside React and is written straight to the element, so that moving never
 * renders anything: 60 cards on a slow phone are one layer that the browser shifts.
 */
import { useEffect, useMemo, useRef, type RefObject } from 'react'

export interface Bounds { left: number; top: number; right: number; bottom: number }
/** A point p of the drawing is shown at p * k + (x, y). */
export interface View { x: number; y: number; k: number }
/** What covers the edges of the frame, for instance a sheet: things are centred in the rest. */
export interface Inset { top?: number; right?: number; bottom?: number; left?: number }
export interface Limits {
  /** Never smaller than this, however large the drawing is: smaller, the names could not be read. */
  least?: number
  /** Below this size the drawing has `data-far`. */
  far?: number
}

const MAX = 2.5
const FAR = 0.68
const FRICTION = 0.0032        // per ms: a throw fades to a third in 340 ms
const EASE = 'cubic-bezier(.2, .8, .2, 1)'
export const MOVE_MS = 220
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches

export interface Camera {
  view: () => View
  /** Brings a point of the drawing to the middle of what is free. */
  centre: (x: number, y: number, k?: number, instant?: boolean) => void
  /** The person of the tree in the middle; all generations in sight if there is room for them. */
  home: (k?: number, instant?: boolean) => void
  fit: (instant?: boolean) => void
  /** At this size with the person of the tree in sight, and as little empty room around as that allows. */
  overview: (k: number) => void
  zoomBy: (factor: number) => void
  /** Brings a box into sight if it is not, and leaves everything else alone. */
  reveal: (box: Bounds) => void
  /** The drawing changed: what stood at `from` now stands at `to`. It stays put on the screen. */
  hold: (from: { x: number; y: number }, to: { x: number; y: number }) => void
  /** Goes sideways to `x`, and as far up or down as it takes to have one of `ys` in sight there. While a finger leads, a part of that way at a time. */
  goTo: (x: number, ys: number[], led: boolean) => void
  /** Exactly the place and size that `view` gave earlier. */
  restore: (view: View) => void
  /** Calls with what can be seen of the drawing, now and after every move, until the returned function is called. */
  watch: (told: (seen: Bounds) => void) => () => void
}

export function useCamera(frame: RefObject<HTMLElement | null>, layer: RefObject<HTMLElement | null>, bounds: Bounds, inset: Inset = {}, { least, far = FAR }: Limits = {}): Camera {
  const live = useRef({ view: { x: 0, y: 0, k: 1 }, bounds, inset, raf: 0, rest: 0 as ReturnType<typeof setTimeout> | 0, told: new Set<(seen: Bounds) => void>() })
  live.current.bounds = bounds
  live.current.inset = inset

  const camera = useMemo(() => {
    const s = live.current
    const size = () => ({ w: frame.current?.clientWidth ?? 0, h: frame.current?.clientHeight ?? 0 })
    const free = () => {
      const { w, h } = size(), { top = 0, right = 0, bottom = 0, left = 0 } = s.inset
      return { w: w - left - right, h: h - top - bottom, cx: left + (w - left - right) / 2, cy: top + (h - top - bottom) / 2 }
    }
    const fitScale = () => {
      const { w, h } = free(), b = s.bounds
      return Math.min((w - 32) / (b.right - b.left), (h - 48) / (b.bottom - b.top), 1.25)
    }
    const minScale = () => least ?? Math.min(fitScale(), 0.5)
    const seen = (): Bounds => {
      const { w, h, cx, cy } = free(), v = s.view
      return { left: (cx - w / 2 - v.x) / v.k, right: (cx + w / 2 - v.x) / v.k, top: (cy - h / 2 - v.y) / v.k, bottom: (cy + h / 2 - v.y) / v.k }
    }
    const tell = () => { if (s.told.size) { const now = seen(); s.told.forEach(told => told(now)) } }

    /** The tree cannot be lost: some of it is always in the middle. */
    const hold = (v: View): View => {
      const k = Math.min(MAX, Math.max(minScale(), v.k)), { cx, cy } = free(), b = s.bounds
      return {
        k,
        x: Math.min(cx - b.left * k, Math.max(cx - b.right * k, v.x)),
        y: Math.min(cy - b.top * k, Math.max(cy - b.bottom * k, v.y)),
      }
    }
    const show = (v: View) => {
      s.view = v
      tell()
      const el = layer.current
      if (!el) return
      el.style.transition = 'none'; el.style.transform = `translate3d(${v.x}px, ${v.y}px, 0) scale(${v.k})`
      // For the cards of a look: seen from afar only the most important can be read.
      el.toggleAttribute('data-far', v.k < far)
    }
    const stop = () => { cancelAnimationFrame(s.raf); s.raf = 0 }
    /** While the size changes the cards are stretched as a picture; at rest they are drawn sharp again. */
    const stretching = () => {
      const el = layer.current
      if (!el) return
      el.style.willChange = 'transform'
      clearTimeout(s.rest)
      s.rest = setTimeout(() => { el.style.willChange = '' }, 160)
    }
    const zoomAt = (px: number, py: number, k: number) => {
      const v = s.view, next = Math.min(MAX, Math.max(minScale(), k)), f = next / v.k
      stretching()
      show(hold({ k: next, x: px - (px - v.x) * f, y: py - (py - v.y) * f }))
    }
    const glide = (to: View, instant = false) => {
      stop()
      const end = hold(to), from = s.view
      if (instant || still()) return show(end)
      const t0 = performance.now()
      if (end.k !== from.k) stretching()
      const frameOf = (now: number) => {
        const p = Math.min(1, (now - t0) / 260), e = 1 - (1 - p) ** 3
        // The size changes in proportion, and the place with it, so that the way is a straight one.
        const k = from.k * (end.k / from.k) ** e, f = end.k === from.k ? e : (k - from.k) / (end.k - from.k)
        show({ k, x: from.x + (end.x - from.x) * f, y: from.y + (end.y - from.y) * f })
        s.raf = p < 1 ? requestAnimationFrame(frameOf) : 0
      }
      s.raf = requestAnimationFrame(frameOf)
    }
    const throwIt = (vx: number, vy: number) => {
      if (still() || Math.hypot(vx, vy) < 0.15) return
      let last = performance.now()
      const frameOf = (now: number) => {
        const dt = Math.min(64, now - last), slow = Math.exp(-FRICTION * dt), way = (1 - slow) / FRICTION
        last = now
        const before = s.view
        show(hold({ k: before.k, x: before.x + vx * way, y: before.y + vy * way }))
        vx *= slow; vy *= slow
        const stuck = s.view.x === before.x && s.view.y === before.y && dt > 0
        s.raf = Math.hypot(vx, vy) > 0.02 && !stuck ? requestAnimationFrame(frameOf) : 0
      }
      s.raf = requestAnimationFrame(frameOf)
    }
    const api: Camera = {
      view: () => s.view,
      centre(x, y, k = s.view.k, instant) { const { cx, cy } = free(); glide({ k, x: cx - x * k, y: cy - y * k }, instant) },
      home(k = 1, instant) {
        const b = s.bounds, room = (free().h - 28) / (b.bottom - b.top)
        // A little smaller if that shows them all, but never too small to read.
        if (room < k && room >= k * 0.82) k = room
        // A tree that fits from side to side stands in the middle as a whole.
        const fits = (b.right - b.left) * k <= free().w - 32
        api.centre(fits ? (b.left + b.right) / 2 : 0, room >= k ? (b.top + b.bottom) / 2 : 0, k, instant)
      },
      fit(instant) {
        const b = s.bounds, k = fitScale(), { cx, cy } = free()
        glide({ k, x: cx - (b.left + b.right) / 2 * k, y: cy - (b.top + b.bottom) / 2 * k }, instant)
      },
      overview(k) {
        const b = s.bounds, { w, h, cx, cy } = free(), pad = 16
        /** Where 0 of the drawing goes, along one side of what is free. */
        const along = (from: number, to: number, room: number, middle: number) => (to - from) * k <= room - 2 * pad ? middle - (from + to) / 2 * k
          : Math.min(middle - room / 2 + pad - from * k, Math.max(middle + room / 2 - pad - to * k, middle))
        glide({ k, x: along(b.left, b.right, w, cx), y: along(b.top, b.bottom, h, cy) })
      },
      zoomBy(factor) {
        const { cx, cy } = free(), v = s.view, k = Math.min(MAX, Math.max(minScale(), v.k * factor)), f = k / v.k
        glide({ k, x: cx - (cx - v.x) * f, y: cy - (cy - v.y) * f })
      },
      reveal(box) {
        const v = s.view, { w, h, cx, cy } = free(), pad = 16
        const l = box.left * v.k + v.x, r = box.right * v.k + v.x, t = box.top * v.k + v.y, b = box.bottom * v.k + v.y
        const dx = l < cx - w / 2 + pad ? cx - w / 2 + pad - l : r > cx + w / 2 - pad ? cx + w / 2 - pad - r : 0
        const dy = t < cy - h / 2 + pad ? cy - h / 2 + pad - t : b > cy + h / 2 - pad ? cy + h / 2 - pad - b : 0
        // From far away it comes to the middle: at the edge nobody would see among whom it stands.
        if (Math.abs(dx) > w / 2 || Math.abs(dy) > h / 2) { api.centre((box.left + box.right) / 2, (box.top + box.bottom) / 2); return }
        if (dx || dy) glide({ k: v.k, x: v.x + dx, y: v.y + dy })
      },
      hold(from, to) {
        stop()
        const v = s.view, el = layer.current
        // Not clamped: the new outline may be smaller, and nothing should jump away under the finger.
        const next = { k: v.k, x: v.x + (from.x - to.x) * v.k, y: v.y + (from.y - to.y) * v.k }
        s.view = next
        tell()
        if (!el) return
        // The same time and curve as the cards have, so the touched card stands still.
        el.style.transition = still() ? 'none' : `transform ${MOVE_MS}ms ${EASE}`
        el.style.transform = `translate3d(${next.x}px, ${next.y}px, 0) scale(${next.k})`
      },
      goTo(x, ys, led) {
        const { cx, cy, h } = free(), v = s.view, room = h / 2 - 60
        const off = ys.map(y => y * v.k + v.y - cy).sort((a, b) => Math.abs(a) - Math.abs(b))[0] ?? 0
        const dy = Math.abs(off) > room ? Math.sign(off) * room - off : 0
        if (!led) { glide({ k: v.k, x: cx - x * v.k, y: v.y + dy }); return }
        stop()
        show(hold({ k: v.k, x: cx - x * v.k, y: v.y + dy * 0.25 }))
      },
      restore(view) { stop(); show(hold(view)) },
      watch(told) { s.told.add(told); told(seen()); return () => { s.told.delete(told) } },
    }
    return { api, s, show, stop, hold, zoomAt, glide, throwIt }
  }, [frame, layer, least, far])

  useEffect(() => {
    const el = frame.current!, { s, show, stop, hold, zoomAt, glide, throwIt, api } = camera
    const fingers = new Map<number, { x: number; y: number }>()
    let trail: { x: number; y: number; t: number }[] = []
    let start = { x: 0, y: 0 }, moved = false, pinch: { d: number; k: number } | null = null
    let tap = { t: 0, x: 0, y: 0 }

    const local = (e: PointerEvent | WheelEvent) => {
      const r = el.getBoundingClientRect(), f = r.width / el.offsetWidth || 1
      return { x: (e.clientX - r.left) / f, y: (e.clientY - r.top) / f }
    }
    const middle = () => { const p = [...fingers.values()]; return { x: (p[0].x + p[1].x) / 2, y: (p[0].y + p[1].y) / 2, d: Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) } }

    const down = (e: PointerEvent) => {
      if (e.button || (e.target as Element).closest('[data-no-pan]')) return
      stop()
      if (!fingers.size) moved = false
      fingers.set(e.pointerId, local(e))
      start = local(e)
      trail = [{ ...start, t: e.timeStamp }]
      if (fingers.size === 2) {
        moved = true
        const m = middle()
        pinch = { d: m.d, k: s.view.k }
        for (const id of fingers.keys()) el.setPointerCapture(id)
      }
    }
    const move = (e: PointerEvent) => {
      const was = fingers.get(e.pointerId)
      if (!was) return
      const now = local(e)
      if (fingers.size === 1) {
        if (!moved) {
          if (Math.hypot(now.x - start.x, now.y - start.y) < (e.pointerType === 'mouse' ? 4 : 8)) return
          // Only now: a captured pointer would take the click away from the card.
          moved = true
          el.setPointerCapture(e.pointerId)
          el.dataset.moving = ''
        }
        fingers.set(e.pointerId, now)
        show(hold({ ...s.view, x: s.view.x + now.x - was.x, y: s.view.y + now.y - was.y }))
        trail = [...trail.filter(p => e.timeStamp - p.t < 90), { ...now, t: e.timeStamp }]
      } else if (fingers.size === 2 && pinch) {
        const before = middle()
        fingers.set(e.pointerId, now)
        const m = middle()
        show({ ...s.view, x: s.view.x + m.x - before.x, y: s.view.y + m.y - before.y })
        zoomAt(m.x, m.y, pinch.k * m.d / Math.max(1, pinch.d))
      }
    }
    const up = (e: PointerEvent) => {
      if (!fingers.delete(e.pointerId)) return
      if (fingers.size) {
        // One finger of a pinch is left: it goes on as a drag from where it is.
        pinch = null
        trail = []
        return
      }
      delete el.dataset.moving
      const first = trail[0], last = trail[trail.length - 1]
      if (moved && !pinch && first && last && e.timeStamp - last.t < 60 && last.t > first.t) throwIt((last.x - first.x) / (last.t - first.t), (last.y - first.y) / (last.t - first.t))
      pinch = null
      if (!moved && e.type === 'pointerup' && !(e.target as Element).closest('button')) {
        if (e.timeStamp - tap.t < 300 && Math.hypot(start.x - tap.x, start.y - tap.y) < 30) {
          const v = s.view, k = v.k < 0.95 ? 1 : v.k < 1.7 ? 1.8 : 1, f = k / v.k
          glide({ k, x: start.x - (start.x - v.x) * f, y: start.y - (start.y - v.y) * f })
          tap.t = 0
        } else tap = { t: e.timeStamp, x: start.x, y: start.y }
      }
    }
    // The end of a drag is not a click on whatever is under it.
    const click = (e: MouseEvent) => { if (moved && e.detail > 0) { e.preventDefault(); e.stopPropagation(); moved = false } }
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      stop()
      const unit = e.deltaMode === 1 ? 24 : 1, dx = e.deltaX * unit, dy = e.deltaY * unit, p = local(e)
      // Two fingers sideways on a touch pad, or Shift with the wheel, move; the wheel and a pinch zoom.
      if (!e.ctrlKey && (e.shiftKey || Math.abs(dx) > Math.abs(dy))) show(hold({ ...s.view, x: s.view.x - (dx || dy), y: s.view.y - (dx ? dy : 0) }))
      else zoomAt(p.x, p.y, s.view.k * Math.exp(-Math.max(-120, Math.min(120, dy)) * (e.ctrlKey ? 0.01 : 0.0022)))
    }

    el.addEventListener('pointerdown', down)
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
    el.addEventListener('click', click, true)
    el.addEventListener('wheel', wheel, { passive: false })
    // The browser scrolls a focused card into view by itself; the camera does that.
    const noScroll = () => { el.scrollTop = 0; el.scrollLeft = 0 }
    el.addEventListener('scroll', noScroll)
    let width = el.clientWidth, height = el.clientHeight
    const resized = new ResizeObserver(() => {
      const dx = (el.clientWidth - width) / 2, dy = (el.clientHeight - height) / 2
      width = el.clientWidth; height = el.clientHeight
      if (dx || dy) show(hold({ ...api.view(), x: s.view.x + dx, y: s.view.y + dy }))
    })
    resized.observe(el)
    return () => {
      stop()
      clearTimeout(s.rest)
      resized.disconnect()
      el.removeEventListener('pointerdown', down); el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up)
      el.removeEventListener('click', click, true); el.removeEventListener('wheel', wheel); el.removeEventListener('scroll', noScroll)
    }
  }, [camera, frame])

  return camera.api
}
