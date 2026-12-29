/**
 * The one editor of a person: every detail in one wide panel at the side, with one Save. It is a
 * draft until then, the sources too, and Save sends only what differs from the stored person.
 * Relations and notes have editors of their own.
 */
import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { api } from '../api'
import { personLifeSummary } from '../familyContext'
import { displayPersonName, useSettings, useT } from '../SettingsContext'
import type { Citation, PersonFull, Position, Source } from '../types'
import { EditGroup, EditWindow, Field, Segmented } from '../ui'
import { FIELD } from '../ui/Field'
import { CitationsInline, draftCitation, storeCitation, type NewCitation } from './Citations'
import { DatePartPicker } from './DatePartPicker'
import NameEditor from './NameEditor'
import { refreshNames } from './PersonSelect'
import PlaceInput from './PlaceInput'
import { draftPositions, saidPositions } from '../positionDrafts'
import { PositionsEditor, wrongPosition } from './PositionsEditor'
import VocabInput from './VocabInput'

const TEXTS = ['title', 'last_name', 'first_name', 'middle_name', 'nickname', 'sex', 'birth_place', 'christening_place', 'death_place', 'burial_place',
  'cause_of_death', 'religion', 'nationality'] as const
const LIFE = ['birth', 'christening', 'death', 'burial'] as const
type Life = typeof LIFE[number]
type Vocab = 'cause_of_death' | 'religion' | 'nationality'
type Draft = Record<typeof TEXTS[number] | `${Life}_date`, string>

function draftOf(p: PersonFull): Draft {
  const draft = {} as Draft
  for (const key of TEXTS) draft[key] = p[key] ?? ''
  // A year alone is a date too, but it was stored as a year and stays one unless it is changed.
  for (const fact of LIFE) draft[`${fact}_date`] = p[`${fact}_date`] ?? (p[`${fact}_year`] != null ? String(p[`${fact}_year`]) : '')
  return draft
}

/** Only what is different; an emptied field is null, and one that was empty is not a change. */
function changes(was: Draft, now: Draft): Partial<Record<keyof Draft, string | null>> {
  const keys = (Object.keys(now) as (keyof Draft)[]).filter(key => now[key].trim() !== was[key].trim())
  return Object.fromEntries(keys.map(key => [key, now[key].trim() || null]))
}

const PARTS = ['what', 'place', 'date_from', 'date_to'] as const
const samePositions = (a: Position[], b: Position[]) => a.length === b.length && a.every((p, i) => PARTS.every(k => (p[k] ?? '') === (b[i][k] ?? '')))

const wrongYear = (date: string) => !!date && !/^\d{4}$/.test(date.split('-')[0])

export function PersonEditor({ person, citations, sources, onClose }: {
  person: PersonFull
  /** What is stored for this person; those of a marriage are left alone. */
  citations: Citation[]
  sources: Source[]
  onClose: () => void
}) {
  const t = useT(), qc = useQueryClient(), { nameOrder } = useSettings()
  // What the server holds. A save that broke off half way moves it on, so the next one continues.
  const [stored, setStored] = useState(() => draftOf(person)), [draft, setDraft] = useState(stored)
  const [storedWork, setStoredWork] = useState(() => ({ occupations: person.occupations, educations: person.educations }))
  const [work, setWork] = useState(() => ({ occupations: draftPositions(person.occupations), educations: draftPositions(person.educations) }))
  const [added, setAdded] = useState<{ id: number; fact: string; what: NewCitation }[]>([]), [removed, setRemoved] = useState<number[]>([])
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), [tried, setTried] = useState(false)
  const next = useRef(-1)

  const change = (part: Partial<Draft>) => setDraft(d => ({ ...d, ...part }))
  const lists = { occupations: saidPositions(work.occupations), educations: saidPositions(work.educations) }
  const listed = (['occupations', 'educations'] as const).filter(k => !samePositions(lists[k], storedWork[k]))
  const changed = { ...changes(stored, draft), ...Object.fromEntries(listed.map(k => [k, lists[k]])) }, dirty = Object.keys(changed).length > 0 || added.length > 0 || removed.length > 0
  const wrong = (fact: Life) => wrongYear(changed[`${fact}_date`] ?? '')

  async function save() {
    setTried(true)
    if (LIFE.some(wrong) || [...work.occupations, ...work.educations].some(wrongPosition)) { document.querySelector<HTMLElement>('[role=dialog] [data-wrong] input')?.focus(); return }
    if (!dirty) { onClose(); return }
    setBusy(true); setError(null)
    let left = added
    try {
      if (Object.keys(changed).length) {
        await api.persons.update(person.id, changed as Parameters<typeof api.persons.update>[1])
        setStored(draft); setStoredWork(lists)
      }
      for (const id of removed) { await api.citations.delete(id); setRemoved(ids => ids.filter(x => x !== id)) }
      for (const one of added) { await storeCitation(person.id, one.fact, one.what); left = left.filter(x => x !== one) }
      onClose()
    } catch (e) {
      setAdded(left)
      setError(t('edit.failed', { why: e instanceof Error ? e.message : String(e) }))
      setBusy(false)
    }
    refreshNames(qc)
    // A new place, word or source is offered everywhere from now on.
    for (const key of ['places', 'field-values', 'person-citations', 'sources']) qc.invalidateQueries({ queryKey: [key] })
  }

  const cited = (fact: string) => (
    <CitationsInline sources={sources}
      citations={[...citations.filter(c => c.fact === fact && c.relation_id == null && !removed.includes(c.id)), ...added.filter(a => a.fact === fact).map(a => draftCitation(a.id, person.id, fact, a.what))]}
      onAdd={what => setAdded(all => [...all, { id: next.current--, fact, what }])}
      onRemove={id => id < 0 ? setAdded(all => all.filter(a => a.id !== id)) : setRemoved(ids => [...ids, id])}
      onDetail={(id, detail) => setAdded(all => all.map(a => a.id === id ? { ...a, what: { ...a.what, detail } } : a))} />
  )
  const word = (key: Vocab, label: string, placeholder: string) => (
    <Field label={label}>{ids => <VocabInput field={key} ids={ids} value={draft[key]} onChange={v => change({ [key]: v })} placeholder={placeholder} className={FIELD} />}</Field>
  )
  const life = (fact: Life, title: string) => (
    <EditGroup title={title}>
      <div data-wrong={tried && wrong(fact) || undefined}>
        <Field label={t('eventEdit.date')} error={tried && wrong(fact) ? t('edit.wrongYear') : undefined}>
          {ids => <DatePartPicker size="md" field={ids} value={draft[`${fact}_date`]} onChange={v => change({ [`${fact}_date`]: v })} />}
        </Field>
      </div>
      <Field label={t('person.place')}>{ids => <PlaceInput field={ids} value={draft[`${fact}_place`]} onChange={v => change({ [`${fact}_place`]: v })} className={FIELD} />}</Field>
      {fact === 'death' && word('cause_of_death', t('person.causeOfDeath'), t('person.causeOfDeathPh'))}
      {cited(fact)}
    </EditGroup>
  )

  return (
    <EditWindow side title={displayPersonName(person, nameOrder)} description={personLifeSummary(person) || undefined} dirty={dirty} busy={busy} error={error} onSave={save} onClose={onClose}>
      <EditGroup title={t('personEdit.name')}>
        <NameEditor size="md" value={draft} onChange={({ title, last_name, first_name, middle_name, nickname }) => change({ title, last_name, first_name, middle_name, nickname })} />
        <div>
          <p className="mb-1 text-xs font-medium text-soft">{t('person.sex')}</p>
          <Segmented size="md" label={t('person.sex')} value={draft.sex} onChange={sex => change({ sex })}
            options={[{ value: '', label: t('personEdit.sexUnknown') }, { value: 'F', label: t('person.sexFemale') }, { value: 'M', label: t('person.sexMale') }]} />
        </div>
      </EditGroup>
      <div className={PAIR}>
        {life('birth', t('person.birth'))}
        {life('christening', t('person.christening'))}
      </div>
      <div className={PAIR}>
        {life('death', t('person.death'))}
        {life('burial', t('person.burial'))}
      </div>
      <EditGroup title={t('personEdit.work')}>
        <PositionsEditor kind="occupation" draft={work.occupations} onChange={occupations => setWork(w => ({ ...w, occupations }))} tried={tried} />
        {cited('occupation')}
      </EditGroup>
      <EditGroup title={t('personEdit.school')}>
        <PositionsEditor kind="education" draft={work.educations} onChange={educations => setWork(w => ({ ...w, educations }))} tried={tried} />
      </EditGroup>
      <EditGroup title={t('personEdit.belonging')}>
        <div className={PAIR}>
          {word('religion', t('person.religion'), t('person.religionPh'))}
          {word('nationality', t('person.nationality'), t('person.nationalityPh'))}
        </div>
      </EditGroup>
    </EditWindow>
  )
}

const PAIR = 'grid items-start gap-x-6 gap-y-7 md:grid-cols-2'
