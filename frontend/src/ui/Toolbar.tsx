import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'

/** One row of controls over a list: filters and search on the left, the view on the right (`end`). */
export function Toolbar({ label, end, className = '', children }: { label: string; end?: ReactNode; className?: string; children?: ReactNode }) {
  return (
    <div role="group" aria-label={label} className={`flex flex-wrap items-center gap-x-3 gap-y-2 ${className}`}>
      {children}
      {end && <div className="ml-auto flex flex-wrap items-center justify-end gap-2">{end}</div>}
    </div>
  )
}

/** What can be done with the selected things. It floats, so that a long list keeps it in reach. */
export function SelectionBar({ count, children }: { count: ReactNode; children: ReactNode }) {
  return createPortal(
    <div role="group" aria-live="polite"
      className="fixed bottom-6 left-1/2 -translate-x-1/2 z-40 max-w-[calc(100vw-2rem)] flex flex-wrap items-center justify-center gap-2 pl-5 pr-3 py-2.5 rounded-2xl border border-edge bg-popover text-ink shadow-2xl">
      <span className="mr-2 text-sm font-semibold tabular-nums">{count}</span>
      {children}
    </div>,
    document.body,
  )
}
