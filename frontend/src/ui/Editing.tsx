/**
 * What an editor of a record is made of: groups of fields, a bar with Save that stays in view, and
 * a question before unsaved changes are lost. `EditWindow` puts them in a Dialog, in the middle or
 * with `side` at the edge.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useT } from '../SettingsContext'
import { Button } from './Button'
import { Dialog } from './Dialog'
import { Icon } from './Icon'

type Question = 'leave' | 'delete'

let unsaved = 0
/** Whether an editor with changes that are not saved is open anywhere. */
export const hasUnsaved = () => unsaved > 0

/** `leave` closes at once when nothing changed, and asks first when something did. */
export function useUnsaved(dirty: boolean, onClose: () => void) {
  const [asking, ask] = useState<Question | null>(null)
  useEffect(() => {
    if (!dirty) return
    unsaved++
    const unload = (e: BeforeUnloadEvent) => e.preventDefault()
    // The search and the assistant lead to other pages, where the draft would be gone.
    const keys = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'j')) { e.preventDefault(); e.stopImmediatePropagation() }
    }
    window.addEventListener('beforeunload', unload)
    window.addEventListener('keydown', keys, { capture: true })
    return () => { unsaved--; window.removeEventListener('beforeunload', unload); window.removeEventListener('keydown', keys, { capture: true }) }
  }, [dirty])
  return {
    asking, ask,
    /** For Cancel, Esc, the close button and a click beside the window. */
    leave: () => { if (asking) ask(null); else if (dirty) ask('leave'); else onClose() },
    discard: onClose,
  }
}

/** A few fields that belong together, under their name. */
export function EditGroup({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  const id = useId()
  return (
    <section role="group" aria-labelledby={id} className="min-w-0">
      <div className="mb-2.5 flex min-h-control items-center justify-between gap-3">
        <h3 id={id} className="min-w-0 text-base font-semibold text-ink">{title}</h3>
        {action}
      </div>
      <div className="space-y-3.5">{children}</div>
    </section>
  )
}

/** Cancel and Save; at the left what deletes the record. A question takes their place until it is answered. */
export function SaveBar({ guard, busy, error, onSave, onDelete, deleteQuestion }: {
  guard: ReturnType<typeof useUnsaved>
  busy: boolean
  error?: string | null
  onSave: () => void
  onDelete?: () => void
  deleteQuestion?: string
}) {
  const t = useT(), { asking, ask, leave, discard } = guard, safe = useRef<HTMLButtonElement>(null)
  useEffect(() => { if (asking) safe.current?.focus() }, [asking])
  return (
    <div className="flex w-full flex-wrap items-center justify-end gap-2">
      {error && !asking && (
        <p role="alert" className="flex basis-full items-start gap-2 text-sm text-red-300"><Icon name="warning" className="mt-0.5 h-4 w-4" />{error}</p>
      )}
      {asking ? (
        <>
          <p role="alert" className="min-w-48 flex-1 text-sm font-medium text-ink">{asking === 'leave' ? t('edit.unsaved') : deleteQuestion}</p>
          <Button ref={safe} size="md" disabled={busy} onClick={() => ask(null)}>{asking === 'leave' ? t('edit.goOn') : t('common.cancel')}</Button>
          <Button size="md" variant="danger" busy={busy && asking === 'delete'} onClick={asking === 'leave' ? discard : onDelete}>
            {asking === 'leave' ? t('edit.discard') : t('common.delete')}
          </Button>
        </>
      ) : (
        <>
          {onDelete && <Button size="md" variant="quiet" icon="trash" disabled={busy} className="mr-auto" onClick={() => ask('delete')}>{t('common.delete')}</Button>}
          <Button size="md" disabled={busy} onClick={leave}>{t('common.cancel')}</Button>
          <Button size="md" variant="primary" busy={busy} onClick={onSave}>{t('common.save')}</Button>
        </>
      )}
    </div>
  )
}

/** The window of an editor. `aside` stands beside the fields, and under them where it is narrow. */
export function EditWindow({ title, description, dirty, aside, side, onClose, children, ...bar }: {
  title: string
  description?: string
  dirty: boolean
  aside?: ReactNode
  /** At the right edge of the page instead of in the middle: the wide form of a side panel. */
  side?: boolean
  onClose: () => void
  children: ReactNode
} & Omit<Parameters<typeof SaveBar>[0], 'guard'>) {
  const guard = useUnsaved(dirty, onClose)
  return (
    <Dialog title={title} description={description} side={side} size={side ? 'lg' : aside ? 'xl' : 'md'} onClose={() => { if (!bar.busy) guard.leave() }} footer={<SaveBar guard={guard} {...bar} />}>
      <div className={aside ? 'grid gap-x-10 gap-y-7 md:grid-cols-2' : ''}>
        <div className="min-w-0 space-y-7">{children}</div>
        {aside && <div className="min-w-0 space-y-7">{aside}</div>}
      </div>
    </Dialog>
  )
}
