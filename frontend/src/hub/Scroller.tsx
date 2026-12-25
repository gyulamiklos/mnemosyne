import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react'
import { href, scrollOf, setScroller, useRoute, useStep } from './route'

/** The part of a page that scrolls. A new page starts at the top, a page one goes back to where it stood. */
export function Scroller({ className = '', children }: { className?: string; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null)
  const { screen, id } = useRoute()
  const page = href(screen, id), step = useStep(), first = useRef(true)
  useLayoutEffect(() => { setScroller(ref.current); return () => setScroller(null) }, [])
  useLayoutEffect(() => {
    const el = ref.current!, to = scrollOf(step)
    el.scrollTop = to
    if (!to) return
    // Rows of photos get their height a moment later; until then the page is too short to go there.
    const later = new ResizeObserver(() => { el.scrollTop = to })
    for (const child of el.children) later.observe(child)
    const stop = () => later.disconnect(), timer = setTimeout(stop, 1000)
    el.addEventListener('pointerdown', stop); el.addEventListener('wheel', stop)
    return () => { stop(); clearTimeout(timer); el.removeEventListener('pointerdown', stop); el.removeEventListener('wheel', stop) }
  }, [page])       // not on an overlay: the page has not moved
  // A keyboard and a screen reader go on from the new page, not from the link that is gone.
  useEffect(() => { if (first.current) first.current = false; else ref.current!.focus({ preventScroll: true }) }, [page])
  return <main ref={ref} tabIndex={-1} style={{ outline: 'none', overflowAnchor: 'none' }} className={`relative overflow-y-auto overflow-x-hidden overscroll-contain ${className}`}>{children}</main>
}
