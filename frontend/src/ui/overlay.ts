import { useEffect, useRef, type RefObject } from 'react'

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/** Everything in `root` that Tab stops at, in order. What lies `inert` under something else is not. */
export function focusable(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(el => el.getClientRects().length > 0 && !el.closest('[inert]'))
}

/** Gives the focus back to the element that had it, when an overlay closes. */
export function useReturnFocus() {
  const before = useRef(document.activeElement)
  useEffect(() => {
    const el = before.current
    return () => { if (el instanceof HTMLElement && el.isConnected) el.focus({ preventScroll: true }) }
  }, [])
}

/**
 * Esc closes the overlay on top and nothing under it. The stack knows the overlays of this folder.
 * The older modals listen on their own; `covered` finds one of those lying over this panel.
 */
const stack: symbol[] = []

export function useEscape(panel: RefObject<HTMLElement | null>, onClose: () => void) {
  const close = useRef(onClose)
  useEffect(() => { close.current = onClose })
  useEffect(() => {
    const me = Symbol()
    stack.push(me)
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || stack[stack.length - 1] !== me || covered(panel.current)) return
      e.preventDefault()
      close.current()
    }
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('keydown', onKey); stack.splice(stack.indexOf(me), 1) }
  }, [panel])
}

function covered(panel: HTMLElement | null): boolean {
  if (!panel) return false
  const r = panel.getBoundingClientRect()
  const over = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('.fixed')
  return !!over && over !== panel.closest('.fixed')
}
