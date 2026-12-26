/** The list of a person's occupations, or of their schools, in the person editor. A draft: nothing is written here. */
import { useRef } from 'react'
import { useT } from '../SettingsContext'
import type { Position } from '../types'
import { Button, Field, IconButton } from '../ui'
import { FIELD } from '../ui/Field'
import { DatePartPicker } from './DatePartPicker'
import VocabInput from './VocabInput'

export type PositionKind = 'occupation' | 'education'
export type PositionDraft = Required<Record<keyof Position, string>> & { key: number }

let last = 0
const blank = (): PositionDraft => ({ key: ++last, what: '', place: '', date_from: '', date_to: '' })
/** With nothing stored there is one empty entry to write in. */
export const draftPositions = (said: Position[]): PositionDraft[] => said.length ? said.map(p => ({ ...blank(), ...p })) : [blank()]
/** As they are sent: no empty entry and no empty part. */
export const saidPositions = (draft: PositionDraft[]): Position[] => draft.map(({ key: _, ...p }) =>
  Object.fromEntries(Object.entries(p).map(([part, text]) => [part, text.trim()]).filter(([, text]) => text)) as Position).filter(p => Object.keys(p).length)

const wrongYear = (date: string) => !!date && !/^\d{4}$/.test(date.split('-')[0])
const nameless = (p: PositionDraft) => !p.what.trim() && !p.place.trim() && !!(p.date_from || p.date_to)
export const wrongPosition = (p: PositionDraft) => nameless(p) || wrongYear(p.date_from) || wrongYear(p.date_to)

export function PositionsEditor({ kind, draft, onChange, tried }: {
  kind: PositionKind
  draft: PositionDraft[]
  onChange: (draft: PositionDraft[]) => void
  /** Save was pressed, so what is wrong is said. */
  tried: boolean
}) {
  const t = useT(), added = useRef(0)
  const set = (key: number, part: Partial<PositionDraft>) => onChange(draft.map(p => p.key === key ? { ...p, ...part } : p))
  const add = () => { const one = blank(); added.current = one.key; onChange([...draft, one]) }
  const up = (at: number) => onChange(draft.map((p, i) => i === at - 1 ? draft[at] : i === at ? draft[at - 1] : p))
  const remove = (key: number) => { const left = draft.filter(p => p.key !== key); onChange(left.length ? left : [blank()]) }
  const several = draft.length > 1

  const day = (p: PositionDraft, part: 'date_from' | 'date_to', label: string) => {
    const wrong = tried && wrongYear(p[part])
    return (
      <div data-wrong={wrong || undefined}>
        <Field label={label} error={wrong ? t('edit.wrongYear') : undefined}>{ids => <DatePartPicker size="md" field={ids} value={p[part]} onChange={v => set(p.key, { [part]: v })} />}</Field>
      </div>
    )
  }
  return (
    <>
      <ul className="space-y-5">
        {draft.map((p, i) => (
          <li key={p.key} data-position={kind} className={`flex items-start gap-2 ${i ? 'border-t border-line pt-5' : ''}`}>
            <div className="grid min-w-0 flex-1 items-start gap-x-6 gap-y-3.5 md:grid-cols-2">
              <div data-wrong={tried && nameless(p) || undefined}>
                <Field label={t(`person.${kind}`)} error={tried && nameless(p) ? t('personEdit.nameless') : undefined}>
                  {ids => <VocabInput field={kind} ids={ids} value={p.what} onChange={what => set(p.key, { what })} autoFocus={added.current === p.key} placeholder={t(`person.${kind}Ph`)} className={FIELD} />}
                </Field>
              </div>
              <Field label={t(`personEdit.${kind}Where`)}>
                {ids => <VocabInput field={`${kind}_place`} ids={ids} value={p.place} onChange={place => set(p.key, { place })} placeholder={t(`personEdit.${kind}WherePh`)} className={FIELD} />}
              </Field>
              {day(p, 'date_from', t('personEdit.from'))}
              {day(p, 'date_to', t('personEdit.to'))}
            </div>
            {several && (
              <div className="flex flex-col gap-1 pt-5">
                <IconButton size="md" icon="trash" label={t('personEdit.removePosition')} onClick={() => remove(p.key)} />
                {i > 0 && <IconButton size="md" icon="chevron-up" label={t('personEdit.up')} onClick={() => up(i)} />}
              </div>
            )}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button size="md" icon="plus" onClick={add}>{t(`personEdit.${kind}More`)}</Button>
        {several && <p className="text-sm text-soft">{t('personEdit.firstShows')}</p>}
      </div>
    </>
  )
}
