/** The occupations or schools of a person in the form of the phone. Nothing is written here. */
import { useRef, useState } from 'react'
import SuggestInput, { type SuggestOption } from '../components/SuggestInput'
import { blankPosition, namelessPosition, saidPositions, type PositionDraft, type PositionKind } from '../positionDrafts'
import type { Position } from '../types'
import { Button, Field, IconButton, Input } from '../ui'
import { useOwnT } from './data'
import { isDate, readDate } from './dates'

/** A field with suggestions, to look as the others of the form do. */
export const SUGGEST = 'h-control w-full min-w-0 rounded-lg border border-edge bg-raised px-2.5 text-ink focus:outline-2 focus:-outline-offset-1 focus:outline-focus'

export const sentPositions = (draft: PositionDraft[]): Position[] => saidPositions(draft.map(p => ({ ...p, date_from: readDate(p.date_from), date_to: readDate(p.date_to) })))
const wrongDay = (typed: string) => { const date = readDate(typed); return !!date && !isDate(date) }
export const wrongPositions = (draft: PositionDraft[]) => draft.some(p => namelessPosition(p) || wrongDay(p.date_from) || wrongDay(p.date_to))
const isEmpty = (p: PositionDraft) => !saidPositions([p]).length

export function PositionFields({ kind, draft, onChange, tried, what, place }: {
  kind: PositionKind
  draft: PositionDraft[]
  onChange: (draft: PositionDraft[]) => void
  /** Save was pressed, so what is wrong is said. */
  tried: boolean
  /** What is offered while typing. */
  what: SuggestOption[]; place: SuggestOption[]
}) {
  const t = useOwnT(), [touched, setTouched] = useState<number[]>([]), [added, setAdded] = useState(0), more = useRef<HTMLButtonElement>(null)
  const set = (key: number, part: Partial<PositionDraft>) => onChange(draft.map(p => p.key === key ? { ...p, ...part } : p))
  const add = () => { const one = blankPosition(); setAdded(one.key); onChange([...draft, one]) }
  const remove = (key: number) => {
    const left = draft.filter(p => p.key !== key)
    onChange(left.length ? left : [blankPosition()])
    requestAnimationFrame(() => more.current?.focus({ preventScroll: true }))      // the button that had the focus is gone
  }
  const day = (p: PositionDraft, part: 'date_from' | 'date_to', label: string) => (
    <Field label={label} error={tried && wrongDay(p[part]) ? t('hub.edit.wrongDate') : undefined}>
      {ids => <Input {...ids} name={`${kind}_${part}`} maxLength={200} autoComplete="off" autoCapitalize="none" spellCheck={false} enterKeyHint="next" value={p[part]} onChange={e => set(p.key, { [part]: e.target.value })} />}
    </Field>
  )
  return (
    <div data-positions={kind} className="grid gap-4">
      <ul className="grid gap-8">
        {draft.map(p => {
          const empty = isEmpty(p)
          return (
            // An empty entry is one field, as long as nobody is in it.
            <li key={p.key} data-position className="grid gap-4" onFocus={() => { if (!touched.includes(p.key)) setTouched([...touched, p.key]) }}>
              <div className="flex items-start gap-2">
                <Field label={t(`person.${kind}`)} error={tried && namelessPosition(p) ? t('personEdit.nameless') : undefined} className="flex-1">
                  {ids => <SuggestInput roomy limit={5} options={what} value={p.what} onChange={v => set(p.key, { what: v })} autoFocus={added === p.key} field={{ ...ids, name: kind, maxLength: 300, enterKeyHint: 'next' }} className={SUGGEST} />}
                </Field>
                {(draft.length > 1 || !empty) && <IconButton size="md" icon="trash" className="mt-6" label={[t('personEdit.removePosition'), p.what || p.place].filter(Boolean).join(': ')} onClick={() => remove(p.key)} />}
              </div>
              {(!empty || touched.includes(p.key)) && <>
                <Field label={t(`personEdit.${kind}Where`)}>
                  {ids => <SuggestInput roomy limit={5} options={place} value={p.place} onChange={v => set(p.key, { place: v })} field={{ ...ids, name: `${kind}_place`, maxLength: 300, enterKeyHint: 'next' }} className={SUGGEST} />}
                </Field>
                <div className="grid grid-cols-2 gap-3">{day(p, 'date_from', t('personEdit.from'))}{day(p, 'date_to', t('personEdit.to'))}</div>
              </>}
            </li>
          )
        })}
      </ul>
      {draft.some(p => !isEmpty(p)) && <Button ref={more} size="md" icon="plus" className="justify-self-start" onClick={add}>{t(`personEdit.${kind}More`)}</Button>}
    </div>
  )
}
