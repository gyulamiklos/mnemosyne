import { createContext, useContext, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

/**
 * Where the shell wants the title and the main action of the page: in its bar. A tab writes one
 * PageHeader; without a shell (the gallery of the pieces) it is drawn where it stands.
 * `null` as a slot: the shell has one, but it is not on the page yet.
 */
export interface HeaderSlots { title: HTMLElement | null; action: HTMLElement | null }
export const HeaderSlotsContext = createContext<HeaderSlots | undefined>(undefined)

/** Where a page may put details that stand beside it, from the bar to the foot of the window. */
export const BesideContext = createContext<HTMLElement | null>(null)

/** Name of the page, what is in it, and the one main action. `actions` are the lesser ones. */
export function PageHeader({ title, meta, onBack, backLabel, actions, primary, className = '' }: {
  title: ReactNode
  /** A count or another short fact about the page. */
  meta?: ReactNode
  onBack?: () => void
  /** Where `onBack` leads. */
  backLabel?: string
  actions?: ReactNode
  primary?: ReactNode
  className?: string
}) {
  const slots = useContext(HeaderSlotsContext)
  const heading = (
    <div className="ui-heading min-w-0">
      {onBack && (
        <button type="button" onClick={onBack} className="ui-back text-soft hover:text-ink hover:underline underline-offset-2 rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">
          <span aria-hidden="true">‹ </span>{backLabel}
        </button>
      )}
      <h1 className="ui-title min-w-0 truncate">{title}</h1>
      {meta && <p className="ui-meta text-soft tabular-nums whitespace-nowrap">{meta}</p>}
    </div>
  )
  const buttons = (actions || primary) && <div className="ui-actions flex items-center gap-2 shrink-0">{actions}{primary}</div>
  if (slots) return (
    <>
      {slots.title && createPortal(heading, slots.title)}
      {slots.action && createPortal(buttons, slots.action)}
    </>
  )
  return <div className={`ui-page-header flex items-center justify-between gap-4 ${className}`}>{heading}{buttons}</div>
}
