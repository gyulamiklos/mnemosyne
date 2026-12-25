import { useId, useRef, type ReactNode } from 'react'
import { useT } from '../SettingsContext'
import { IconButton } from './Button'

/** Details beside the work: the page stays usable. Esc closes it while the focus is inside. */
export function SidePanel({ title, subtitle, footer, width = '20rem', onClose, children }: {
  title: ReactNode
  subtitle?: ReactNode
  footer?: ReactNode
  width?: string
  onClose?: () => void
  children: ReactNode
}) {
  const t = useT()
  const id = useId()
  const panel = useRef<HTMLElement>(null)
  return (
    <aside ref={panel} aria-labelledby={id} style={{ width }}
      onKeyDown={e => { if (e.key === 'Escape' && onClose && panel.current?.contains(e.target as Node)) { e.stopPropagation(); onClose() } }}
      className="shrink-0 h-full flex flex-col bg-sheet border-l border-line text-ink">
      <header className="shrink-0 flex items-start gap-2 pl-4 pr-2 pt-3 pb-2">
        <div className="flex-1 min-w-0 pt-0.5">
          <h2 id={id} className="font-title text-base leading-tight font-semibold">{title}</h2>
          {subtitle && <p className="mt-0.5 text-xs text-soft">{subtitle}</p>}
        </div>
        {onClose && <IconButton icon="close" label={t('common.close')} onClick={onClose} />}
      </header>
      <div className="flex-1 min-h-0 overflow-y-auto px-4 pb-4">{children}</div>
      {footer && <footer className="shrink-0 flex flex-wrap gap-2 px-4 py-3 border-t border-line">{footer}</footer>}
    </aside>
  )
}
