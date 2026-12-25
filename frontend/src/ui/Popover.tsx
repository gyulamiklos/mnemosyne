import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { useEscape, useReturnFocus } from './overlay'

const GAP = 6, MARGIN = 8

/**
 * A small surface hanging from its button. It is drawn in <body>, so no toolbar clips it, and it
 * opens upwards or sideways where there is no room below. A click elsewhere or Esc closes it.
 */
export function Popover({ anchor, onClose, align = 'end', label, role = 'dialog', className = '', children }: {
  anchor: RefObject<HTMLElement | null>
  onClose: () => void
  /** Which edge of the button it lines up with. */
  align?: 'start' | 'end'
  label: string
  role?: 'dialog' | 'menu'
  className?: string
  children: ReactNode
}) {
  const panel = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState<{ left: number; top: number; maxHeight: number } | null>(null)
  useReturnFocus()
  useEscape(panel, onClose)

  useLayoutEffect(() => {
    const place = () => {
      const a = anchor.current?.getBoundingClientRect(), p = panel.current
      if (!a || !p) return
      const width = p.offsetWidth, height = p.scrollHeight
      const below = innerHeight - a.bottom - GAP - MARGIN, above = a.top - GAP - MARGIN
      const down = height <= below || below >= above
      const maxHeight = Math.max(160, down ? below : above)
      setAt({
        left: Math.max(MARGIN, Math.min(align === 'end' ? a.right - width : a.left, innerWidth - width - MARGIN)),
        top: down ? a.bottom + GAP : Math.max(MARGIN, a.top - GAP - Math.min(height, maxHeight)),
        maxHeight,
      })
    }
    place()
    const grown = new ResizeObserver(place)
    if (panel.current) for (const child of panel.current.children) grown.observe(child)
    window.addEventListener('resize', place)
    return () => { grown.disconnect(); window.removeEventListener('resize', place) }
  }, [anchor, align])

  const close = useRef(onClose)
  useLayoutEffect(() => { close.current = onClose })
  useLayoutEffect(() => {
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node
      if (!panel.current?.contains(target) && !anchor.current?.contains(target)) close.current()
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [anchor])

  return createPortal(
    <div ref={panel} role={role} aria-label={label} onClick={e => e.stopPropagation()}
      className={`fixed z-[600] overflow-y-auto rounded-xl border border-line bg-popover shadow-menu text-ink ${className}`}
      style={at ?? { left: 0, top: 0, visibility: 'hidden' }}>
      {children}
    </div>,
    document.body,
  )
}
