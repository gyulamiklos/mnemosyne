/** What everything of the hub is drawn in: the size of the design, and the colour of the bar above it. */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { token } from '../look'
import { useSettings } from '../SettingsContext'
import { FrameContext, WIDE_FROM } from './frame'

export function HubFrame({ children }: { children: ReactNode }) {
  const { lang, look, mode } = useSettings()
  const frame = useRef<HTMLDivElement>(null)
  const [box, setBox] = useState({ width: 0, height: 0 })
  useLayoutEffect(() => {
    // While a sheet of paper is printed (hub.css) the page has no size: it stays as it was, with all that is open in it.
    const read = () => { const { clientWidth: width, clientHeight: height } = frame.current!; if (width) setBox({ width, height }) }
    read()
    const watch = new ResizeObserver(read)
    watch.observe(frame.current!)
    return () => watch.disconnect()
  }, [])
  useEffect(() => { document.documentElement.lang = lang }, [lang])
  // The bar of the phone above the page has its colour.
  useEffect(() => { document.querySelector('meta[name="theme-color"]')?.setAttribute('content', token('--color-page')) }, [look, mode])
  return (
    <div ref={frame} data-arrangement="base" data-size={box.width >= WIDE_FROM ? 'wide' : 'phone'} className="hub-frame">
      {box.width > 0 && <FrameContext value={box}>{children}</FrameContext>}
    </div>
  )
}
