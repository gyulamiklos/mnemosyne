/**
 * The whole tree in a strip as wide as the phone, everybody a small mark, with a window over what is
 * on the screen. A finger moves the window and the tree follows.
 *
 * A family is wide and not tall. Made small enough to be seen as a whole on a phone, nobody in it
 * could be read; so the tree itself stays readable, and this is where the whole of it is.
 */
import { useEffect, useMemo, useRef, useState, type PointerEvent, type RefObject } from 'react'
import type { Camera } from './camera'
import type { TreeLayout } from './layout'

const EDGE = 10, NAMES = 19, HEIGHT = 58, LETTER = 7.4

export function TreeStrip({ layout, camera, width, label, familyOf, root, className = '' }: {
  layout: TreeLayout
  camera: RefObject<Camera | null>
  width: number
  label: string
  /** The family name of somebody, for the names over the strip. */
  familyOf: (id: number) => string | null | undefined
  root: number
  className?: string
}) {
  const frame = useRef<SVGRectElement>(null), held = useRef(false)
  const [middle, setMiddle] = useState(0)
  const { left, right } = layout.bounds, k = (width - 2 * EDGE) / (right - left)
  const at = (x: number) => EDGE + (x - left) * k

  const marks = useMemo(() => {
    const rows = layout.nodes.map(n => n.row), first = Math.min(...rows), step = Math.min(8, (HEIGHT - NAMES - 6) / (Math.max(...rows) - first + 1))
    const w = Math.max(1.5, Math.min(5, 74 * k)), h = Math.min(5, step - 1.5)
    return layout.nodes.map(n => ({ id: n.id, x: EDGE + (n.x - left) * k - w / 2, y: NAMES + 2 + (n.row - first) * step, w, h }))
  }, [layout, left, k])

  /** From parents to children, so that it reads as a tree. */
  const lines = useMemo(() => {
    const y = new Map(marks.map(m => [m.id, m.y])), h = marks[0]?.h ?? 0, x = (at: number) => (EDGE + (at - left) * k).toFixed(1)
    return layout.families.map(f => f.children.map(c => { const to = y.get(c.id)!, from = y.get(f.parents[0])! + h; return `M${x(f.x)} ${from}V${(from + to) / 2}H${x(c.x)}V${to}` }).join('')).join('')
  }, [layout, marks, left, k])

  // The largest families first, each over the middle of its people, as long as there is room.
  const names = useMemo(() => {
    const of = new Map<string, number[]>()
    for (const n of layout.nodes) { const name = familyOf(n.id); if (name) { const all = of.get(name); if (all) all.push(n.x); else of.set(name, [n.x]) } }
    const placed: { name: string; x: number; half: number }[] = []
    for (const [name, xs] of [...of].sort((a, b) => b[1].length - a[1].length)) {
      if (xs.length < 3) break
      const half = name.length * LETTER / 2 + 5, middle = EDGE + (xs.sort((a, b) => a - b)[xs.length >> 1] - left) * k
      const x = Math.min(width - half - 2, Math.max(half + 2, middle))
      if (placed.every(p => Math.abs(p.x - x) >= p.half + half)) placed.push({ name, x, half })
    }
    return placed
  }, [layout, familyOf, left, k, width])

  useEffect(() => camera.current?.watch(seen => {
    const el = frame.current
    if (!el) return
    // Never smaller than what a finger can find again.
    const l = Math.max(left, Math.min(seen.left, right)), r = Math.min(right, Math.max(seen.right, left)), w = Math.max(16, (r - l) * k)
    el.setAttribute('width', String(w))
    el.style.transform = `translateX(${EDGE + ((l + r) / 2 - left) * k - w / 2}px)`
  }), [camera, left, right, k])

  const rowsAt = (x: number) => {
    const ys = layout.nodes.filter(n => Math.abs(n.x - x) < 130).map(n => n.y)
    return ys.length ? ys : [layout.nodes.reduce((a, b) => Math.abs(a.x - x) < Math.abs(b.x - x) ? a : b).y]
  }
  const go = (x: number, led: boolean) => { const to = Math.min(right, Math.max(left, x)); camera.current?.goTo(to, rowsAt(to), led) }
  const pointed = (e: PointerEvent) => (e.clientX - e.currentTarget.getBoundingClientRect().left - EDGE) / k + left
  const near = names.length ? names.reduce((a, b) => Math.abs(a.x - at(middle)) < Math.abs(b.x - at(middle)) ? a : b).name : ''
  return (
    <div className={`tree-strip ${className}`} style={{ height: HEIGHT }} data-no-pan
      onPointerDown={e => { if (e.button) return; held.current = true; e.currentTarget.setPointerCapture(e.pointerId); go(pointed(e), false) }}
      onPointerMove={e => { if (held.current) go(pointed(e), true) }}
      onPointerUp={e => { if (held.current) go(pointed(e), false); held.current = false }}
      onPointerCancel={() => { held.current = false }}>
      <svg width={width} height={HEIGHT} aria-hidden="true">
        {names.map(n => <text key={n.name} x={n.x} y={14} textAnchor="middle">{n.name}</text>)}
        <rect ref={frame} className="tree-strip-window" y={NAMES} height={HEIGHT - NAMES - 1} width={16} rx={4} />
        <path className="tree-strip-lines" d={lines} />
        {marks.map(m => <rect key={m.id} x={m.x} y={m.y} width={m.w} height={m.h} data-root={m.id === root || undefined} />)}
        <circle className="tree-strip-root" r={4.5} cx={at(0)} cy={(marks.find(m => m.id === root)?.y ?? 0) + (marks[0]?.h ?? 0) / 2} />
      </svg>
      <input type="range" aria-label={label} aria-valuetext={near || undefined} min={Math.round(left)} max={Math.round(right)} step={Math.max(1, Math.round((right - left) / 40))} value={middle}
        onChange={e => { setMiddle(Number(e.target.value)); go(Number(e.target.value), false) }} />
    </div>
  )
}
