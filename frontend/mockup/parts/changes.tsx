/** Changes in words, and the form that makes them. The looks only lay them out. */
import { useState } from 'react'
import { PERSON_FIELDS, valueOf, type Change, type EventField, type Field, type PersonField } from '../model/changes'
import type { Index } from '../model/family'
import { useEditing, useFamily, useNameOf, type NewChange } from '../model/store'
import { useText, type TextKey } from '../texts'
import { useDate, yearsOf } from './people'

/** What a change is about and its values, ready to be read. `index` has the new things of the proposal. */
export function useChangeText(index: Index) {
  const t = useText(), date = useDate(), nameOf = useNameOf()
  const show = (field: Field | undefined, value: string | null | undefined): string | null => {
    if (value == null) return null
    if (field === 'person_id') return nameOf(index.person.get(Number(value)))
    return field?.endsWith('date') ? date(value) : value
  }
  return {
    show,
    label(c: Change): string {
      if (c.op === 'change') return t(`field.${c.field!}`)
      if (c.op === 'delete') return t(({ person: 'change.deletePerson', event: 'change.deleteEvent', photo: 'change.deletePhoto', story: 'change.deleteStory', relation: 'change.deleteRelation', face: 'change.deletePhoto' } as const)[c.kind])
      if (c.kind === 'relation') return t('change.relation', { names: (c.after ?? '').split(',').map(id => nameOf(index.person.get(Number(id)))).join(', ') })
      return t(`change.${c.kind}` as TextKey)
    },
    /** What a new thing says. */
    text(c: Change): string | null {
      const p = c.add?.persons?.[0], e = c.add?.events?.[0], s = c.add?.person_notes?.[0]
      return p ? [nameOf(p), yearsOf(p)].filter(Boolean).join(' · ') : e ? [e.title, date(e.date), e.place].filter(Boolean).join(' · ') : s ? `${s.title}: ${s.content}` : null
    },
  }
}

const DATE = /^\d{4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?)?$/
/** `1911`, `1911-07` or `1911-07-26`, and a day that exists. */
export const isDate = (text: string) => DATE.test(text) && (text.length < 10 || new Date(`${text}T12:00Z`).toISOString().startsWith(text))

const EVENT_FIELDS: EventField[] = ['title', 'date', 'place', 'description']

/** The form for a person or an event. `target` is `person:40` or `event:14`, as in the address. */
export function useEditForm(target: string) {
  const [kind, idText] = target.split(':') as ['person' | 'event', string]
  const id = Number(idText)
  const { family } = useFamily()
  const { keep, mode } = useEditing()
  const t = useText()
  const fields: (PersonField | EventField)[] = kind === 'person' ? [...PERSON_FIELDS] : EVENT_FIELDS
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(fields.map(f => [f, valueOf(family, { kind, on: id, field: f }) ?? ''])))
  const [tried, setTried] = useState(false)
  const errorOf = (f: string): string | null => {
    const v = values[f].trim()
    if (f.endsWith('date') && v && !isDate(v)) return t('date.wrong')
    if (f === 'death_date' && v && isDate(values.birth_date.trim()) && v < values.birth_date.trim().slice(0, v.length)) return t('date.order')
    return null
  }
  return {
    kind, id, mode,
    fields: fields.map(f => ({ name: f, label: t(`field.${f}`), value: values[f], isDate: f.endsWith('date'), long: f === 'description', error: tried ? errorOf(f) : null, set: (v: string) => setValues(all => ({ ...all, [f]: v })) })),
    /** False when something is wrong; the errors then show. */
    save(): boolean {
      setTried(true)
      if (fields.some(errorOf)) return false
      keep(fields.map((f): NewChange => ({ op: 'change', kind, on: id, field: f, after: values[f].trim() || null })))
      return true
    },
  }
}
