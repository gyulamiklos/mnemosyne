import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useBackdropClose } from '../modalBackdrop'
import { useT } from '../SettingsContext'
import { IconButton } from './Button'
import { focusable, useEscape, useReturnFocus } from './overlay'

const WIDTH = { sm: 'max-w-md', md: 'max-w-xl', lg: 'max-w-3xl', xl: 'max-w-5xl', full: 'max-w-[90rem] h-full' }

/**
 * A window over the page that has to be finished or closed first. The focus stays inside and goes
 * back afterwards; Esc and a click beside it close it. The title bar and the footer stand still,
 * the content scrolls. Put `data-autofocus` on the element that takes the focus first.
 */
export function Dialog({ title, description, actions, footer, size = 'md', side = false, padded = true, onClose, children }: {
  title: ReactNode
  description?: ReactNode
  /** Controls in the title bar, before the close button. */
  actions?: ReactNode
  footer?: ReactNode
  size?: keyof typeof WIDTH
  /** At the right edge, as high as the page, where the panel it belongs to stands. */
  side?: boolean
  padded?: boolean
  onClose: () => void
  children: ReactNode
}) {
  const t = useT()
  const id = useId()
  const panel = useRef<HTMLDivElement>(null)
  const backdrop = useBackdropClose(onClose)
  useReturnFocus()
  useEscape(panel, onClose)

  useEffect(() => {
    const root = panel.current!
    if (root.contains(document.activeElement)) return       // an autoFocus inside was faster
    (root.querySelector<HTMLElement>('[data-autofocus]') ?? root).focus({ preventScroll: true })
  }, [])

  function keepInside(e: KeyboardEvent) {
    if (e.key !== 'Tab') return
    const all = focusable(panel.current!), last = all[all.length - 1]
    if (!panel.current!.contains(e.target as Node)) return  // a dialog opened from this one
    if (e.shiftKey && (e.target === all[0] || e.target === panel.current)) { e.preventDefault(); last?.focus() }
    else if (!e.shiftKey && e.target === last) { e.preventDefault(); all[0].focus() }
  }

  return createPortal(
    <div className={`ui-scrim fixed inset-0 z-50 flex ${side ? 'justify-end' : 'items-center justify-center p-4'}`} {...backdrop}>
      <div ref={panel} role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} aria-describedby={description ? `${id}-about` : undefined}
        tabIndex={-1} onKeyDown={keepInside} onClick={e => e.stopPropagation()}
        className={`ui-dialog w-full ${WIDTH[size]} max-h-full flex flex-col ${side ? 'h-full border-l' : 'rounded-2xl border'} border-line bg-sheet text-ink shadow-2xl outline-none`}>
        <header className="shrink-0 flex items-start gap-2 pl-5 pr-3 pt-3.5 pb-3">
          <div className="flex-1 min-w-0 pt-1">
            <h2 id={`${id}-title`} className="font-title text-lg leading-tight font-semibold">{title}</h2>
            {description && <p id={`${id}-about`} className="mt-1 text-xs text-soft">{description}</p>}
          </div>
          {actions}
          <IconButton icon="close" label={t('common.close')} size="md" onClick={onClose} />
        </header>
        <div className={`flex-1 min-h-0 overflow-y-auto ${padded ? 'px-5 pt-1 pb-5' : ''}`}>{children}</div>
        {footer && <footer className="shrink-0 flex items-center justify-end gap-2 px-5 py-3 border-t border-line">{footer}</footer>}
      </div>
    </div>,
    document.body,
  )
}
