/**
 * Time at the side of a long page: one line per year or decade, as long as there is much from it.
 * The thumb runs along it and the page follows. Above is what the page begins with.
 */
import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { useFrame } from './frame'

export interface Mark { id: string; text: string; count: number }

/** So far from each other the written ones stand. */
const APART = 46

/** The page has an element with each id, at the top of what belongs to it. */
export function YearScale({ label, marks }: { label: string; marks: Mark[] }) {
  const box = useRef<HTMLDivElement>(null), held = useRef(false), led = useRef(0)
  const [at, setAt] = useState(0), [holding, setHolding] = useState(false), [height, setHeight] = useState(0), frame = useFrame()
  const ids = marks.map(m => m.id).join()
  useEffect(() => {
    const main = box.current!.closest('main')!, read = () => setHeight(main.clientHeight)
    read()
    const watch = new ResizeObserver(read)
    watch.observe(main)
    return () => watch.disconnect()
  }, [frame])
  useEffect(() => {
    const main = box.current!.closest('main')!
    const read = () => {
      // While the thumb leads, the last ones cannot reach the top of the page.
      if (held.current || performance.now() - led.current < 300) return
      const edge = main.getBoundingClientRect().top + 100, tops = ids.split(',').map(id => document.getElementById(id)?.getBoundingClientRect().top ?? Infinity)
      setAt(Math.max(0, tops.filter(top => top <= edge).length - 1))
    }
    read()
    main.addEventListener('scroll', read, { passive: true })
    return () => main.removeEventListener('scroll', read)
  }, [ids])

  const n = marks.length, most = Math.max(1, ...marks.map(m => m.count)), now = Math.min(at, n - 1)
  const step = Math.max(1, Math.ceil(APART / Math.max(1, (height - 32) / n)))
  const go = (to: number) => {
    led.current = performance.now()
    if (to === now && holding) return
    setAt(to)
    const main = box.current!.closest('main')!
    if (to === 0) main.scrollTop = 0
    else document.getElementById(marks[to].id)?.scrollIntoView()
  }
  const lead = (e: PointerEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    go(Math.min(n - 1, Math.max(0, Math.floor((e.clientY - r.top) / r.height * n))))
  }
  const letGo = () => { held.current = false; led.current = performance.now(); setHolding(false) }
  const where = (i: number) => `${(i + 0.5) / n * 100}%`
  return (
    <div ref={box} className="years" style={{ height }}>
      {n > 1 && <div className="years-line"
        onPointerDown={e => { if (e.button) return; held.current = true; setHolding(true); e.currentTarget.setPointerCapture(e.pointerId); lead(e) }}
        onPointerMove={e => { if (held.current) lead(e) }} onPointerUp={letGo} onPointerCancel={letGo}>
        {marks.map((m, i) => i % step === 0 && Math.abs(i - now) * (height - 32) / n > 20
          ? <span key={m.id} aria-hidden="true" className="years-text" style={{ top: where(i) }}>{short(m.text)}</span>
          : i !== now && <span key={m.id} aria-hidden="true" className="years-bar" style={{ top: where(i), width: `${6 + 18 * m.count / most}px` }} />)}
        <span aria-hidden="true" className="years-now" style={{ top: where(now) }}>{short(marks[now].text)}</span>
        {holding && <span aria-hidden="true" className="years-held" style={{ top: where(now) }}>{marks[now].text}</span>}
        <input type="range" min={0} max={n - 1} value={now} aria-label={label} aria-valuetext={marks[now].text} onChange={e => go(Number(e.target.value))} />
      </div>}
    </div>
  )
}
/** `1930-as évek` is `1930` beside the page, and what has no date is a dash. */
const short = (text: string) => text.match(/^\d+/)?.[0] ?? '–'
