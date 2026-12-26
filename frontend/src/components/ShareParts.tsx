/**
 * The parts of a share profile, each one line that opens in place: who, the living, what goes, what
 * stays at home. They change the rules and options they are given and save nothing themselves.
 */
import { useId, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api } from '../api'
import { displayPersonName, formatPartialDate, useDateLocale, useSettings, useT } from '../SettingsContext'
import { FamilyContextLines, personLifeSummary, type useFamilyContext } from '../familyContext'
import { plainMentions } from '../markdown'
import { useRecordOptions } from '../shareRecords'
import { complete, CONTENT_KINDS, KIND_LABEL, leavesOutPeople, leftOutByName, RULE_FIELDS, RULE_ORDER } from '../shareRules'
import { Button, Checkbox, Dialog, Field, Icon, IconButton, Input, SearchField, Segmented, Select, Switch } from '../ui'
import { FOCUS } from '../ui/Button'
import { PersonFilterCombobox, PersonMultiSelect } from './PersonSelect'
import { useStayName } from './ShareMembership'
import type { ShareView } from './ShareItems'
import type { LivingPolicy, PersonFull, ShareKind, ShareOptions, SharePreview, ShareProfile, ShareRule, ShareRules, ShareStay } from '../types'

export interface PartProps {
  rules: ShareRules
  options: ShareOptions
  onRules: (change: (rules: ShareRules) => ShareRules) => void
  onOptions: (change: (options: ShareOptions) => ShareOptions) => void
  persons: PersonFull[]
  familyMap: ReturnType<typeof useFamilyContext>
  preview?: SharePreview
}

export function Part({ title, count, summary, warm, open, onToggle, children }: {
  title: string
  count?: number
  summary: ReactNode
  /** Something waits for an answer here. */
  warm?: boolean
  open?: boolean
  onToggle: () => void
  /** Without it the line leads somewhere instead of opening. */
  children?: ReactNode
}) {
  const locale = useDateLocale()
  const id = useId()
  return (
    <section className="border-b border-line">
      <h3>
        <button type="button" aria-expanded={children ? !!open : undefined} aria-controls={open ? id : undefined} onClick={onToggle}
          className={`flex w-full items-start gap-3 px-5 py-3.5 text-left transition-colors hover:bg-veil/8 ${FOCUS} focus-visible:-outline-offset-2`}>
          <span className="min-w-0 flex-1">
            <span className="block text-base font-semibold text-ink">{title}</span>
            <span className="block font-sans text-sm font-normal text-soft break-words">{summary}</span>
          </span>
          {count != null && <span className={`font-sans text-base font-semibold tabular-nums ${warm ? 'text-amber-300' : 'text-ink'}`}>{count.toLocaleString(locale)}</span>}
          <Icon name={open ? 'chevron-down' : 'chevron-right'} className="mt-1 size-4 shrink-0 text-soft" />
        </button>
      </h3>
      {open && children && <div id={id} className="flex flex-col gap-4 px-5 pt-1 pb-5">{children}</div>}
    </section>
  )
}

const Head = ({ children }: { children: ReactNode }) => <h4 className="text-sm font-semibold text-ink">{children}</h4>
const Toggle = ({ label, ...rest }: { label: string; checked: boolean; onChange: (on: boolean) => void }) =>
  <Switch label={<span className="text-sm">{label}</span>} className="justify-between py-0.5" {...rest} />

function PersonLines({ id, persons, familyMap }: { id: number; persons: PersonFull[]; familyMap: PartProps['familyMap'] }) {
  const { nameOrder } = useSettings()
  const p = persons.find(x => x.id === id)
  if (!p) return null
  const life = personLifeSummary(p)
  return (
    <span className="block min-w-0 flex-1">
      <span className="block text-sm font-medium text-ink truncate">{displayPersonName(p, nameOrder)}</span>
      {life && <span className="block text-xs text-soft truncate">{life}</span>}
      <FamilyContextLines fam={familyMap.get(id)} />
    </span>
  )
}

/** What the first rule says, for the closed line and for the name of a new profile. */
export function useRuleSentence(persons: PersonFull[]) {
  const t = useT()
  const { nameOrder } = useSettings()
  return (rule: ShareRule): string => {
    const id = rule.person_id ?? (rule.ids?.length === 1 ? rule.ids[0] : null)
    const person = id != null ? persons.find(p => p.id === id) : undefined
    const about = person ? displayPersonName(person, nameOrder) : rule.value?.trim() || (rule.ids?.length ? String(rule.ids.length) : '')
    return about ? `${t(`share.rule.${rule.rule}`)}: ${about}` : t(`share.rule.${rule.rule}`)
  }
}

// ── who ───────────────────────────────────────────────────────────────────────

function RuleRow({ rule, types, persons, familyMap, onChange, onRemove, children }: {
  rule: ShareRule
  types: ShareRule['rule'][]
  persons: PersonFull[]
  familyMap: PartProps['familyMap']
  onChange: (rule: ShareRule) => void
  onRemove?: () => void
  children?: ReactNode
}) {
  const t = useT()
  const fields = RULE_FIELDS[rule.rule] ?? {}
  const number = (key: 'max_generations' | 'max_steps', label: string, max: number) => (
    <Field label={label}>
      {ids => <Input {...ids} type="number" min={1} max={max} value={rule[key] ?? ''} placeholder={t('share.noLimit')} className="max-w-36"
        onChange={e => onChange({ ...rule, [key]: e.target.value === '' ? null : Number(e.target.value) })} />}
    </Field>
  )
  return (
    <div className="flex flex-col gap-2.5 rounded-lg border border-line p-3">
      <div className="flex items-center gap-1">
        <Select size="md" aria-label={t('share.rule')} value={rule.rule} className="flex-1"
          onChange={e => onChange({ rule: e.target.value as ShareRule['rule'], person_id: rule.person_id ?? null, ...(rule.content && { content: rule.content }) })}>
          {types.map(r => <option key={r} value={r}>{t(`share.rule.${r}`)}</option>)}
        </Select>
        {onRemove && <IconButton size="md" icon="trash" label={t('share.removeRule')} onClick={onRemove} />}
      </div>
      {fields.person && (
        <PersonFilterCombobox block persons={persons} familyMap={familyMap} value={rule.person_id ?? null}
          onChange={id => onChange({ ...rule, person_id: id })} emptyLabel={t('share.pickSomeone')} />
      )}
      {fields.people && (
        <PersonMultiSelect persons={persons} familyMap={familyMap} selectedIds={new Set(rule.ids ?? [])}
          onToggle={id => onChange({ ...rule, ids: rule.ids?.includes(id) ? rule.ids.filter(x => x !== id) : [...rule.ids ?? [], id] })} />
      )}
      {fields.text && <Input aria-label={t('share.ruleSurname')} placeholder={t('share.ruleSurname')} value={rule.value ?? ''} onChange={e => onChange({ ...rule, value: e.target.value })} />}
      {fields.generations && number('max_generations', t('share.ruleGenerations'), 40)}
      {fields.steps && number('max_steps', t('share.ruleSteps'), 20)}
      {children}
    </div>
  )
}

/** The rows of one list of rules. `mine` picks those that belong here; the others keep their place. */
function RuleList({ list, mine, seed, add, without = [], props, extra }: {
  list: 'include' | 'exclude'
  mine: (rule: ShareRule) => boolean
  seed: ShareRule
  add: string
  without?: ShareRule['rule'][]
  props: PartProps
  extra?: (rule: ShareRule, change: (rule: ShareRule) => void) => ReactNode
}) {
  const all = props.rules[list] ?? []
  const set = (next: (rules: ShareRule[]) => ShareRule[]) => props.onRules(r => ({ ...r, [list]: next(r[list] ?? []) }))
  return (
    <>
      {all.map((rule, at) => {
        if (!mine(rule)) return null
        const change = (to: ShareRule) => set(rows => rows.map((r, i) => i === at ? to : r))
        return (
          <RuleRow key={at} rule={rule} types={RULE_ORDER.filter(r => r === rule.rule || !without.includes(r))} persons={props.persons} familyMap={props.familyMap}
            onChange={change} onRemove={list === 'include' && all.length === 1 ? undefined : () => set(rows => rows.filter((_, i) => i !== at))}>
            {extra?.(rule, change)}
          </RuleRow>
        )
      })}
      <Button size="md" icon="plus" className="self-start" onClick={() => set(rows => [...rows, seed])}>{add}</Button>
    </>
  )
}

export function WhoPart({ profile, onDecide, onShowOnTree, ...props }: PartProps & {
  profile: ShareProfile | null
  onDecide: (kind: ShareKind, ids: number[], answer: 'never' | 'rules') => void
  onShowOnTree?: () => void
}) {
  const t = useT()
  const { rules, onRules, persons, familyMap, preview } = props
  const [adding, setAdding] = useState(false)
  const named = profile ? leftOutByName(profile.rules) : []
  const closure = (next: ShareRules['closure']) => onRules(r => ({ ...r, closure: { ...r.closure, ...next } }))
  return (
    <>
      <RuleList list="include" mine={() => true} seed={{ rule: 'descendants_of', person_id: null }} add={t('share.addPeople')} props={props} />
      <div className="flex flex-col gap-2">
        <Toggle label={t('share.closureSpouses')} checked={rules.closure?.spouses ?? true} onChange={v => closure({ spouses: v })} />
        <Toggle label={t('share.closureParents')} checked={rules.closure?.parents_of_included ?? false} onChange={v => closure({ parents_of_included: v })} />
      </div>
      <Head>{t('share.whoNot')}</Head>
      {named.map(id => (
        <div key={id} className="flex items-start gap-2">
          <PersonLines id={id} persons={persons} familyMap={familyMap} />
          <Button size="md" variant="quiet" onClick={() => onDecide('persons', [id], 'rules')}>{t('review.undo')}</Button>
        </div>
      ))}
      {adding && (
        <PersonFilterCombobox block persons={persons.filter(p => !named.includes(p.id))} familyMap={familyMap} value={null} emptyLabel={t('share.pickSomeone')}
          onChange={id => { if (id != null) onDecide('persons', [id], 'never'); setAdding(false) }} />
      )}
      {profile && !adding && <Button size="md" icon="plus" className="self-start" onClick={() => setAdding(true)}>{t('share.leaveOutSomebody')}</Button>}
      <RuleList list="exclude" mine={leavesOutPeople} seed={{ rule: 'descendants_of', person_id: null, content: ['persons'] }}
        without={['persons', 'only_person', 'everyone']} add={t('share.leaveOutBranch')} props={props} />
      {onShowOnTree && !!preview?.person_ids.length && <Button size="md" variant="quiet" icon="tree" className="self-start" onClick={onShowOnTree}>{t('share.showOnTree')}</Button>}
    </>
  )
}

// ── the living ────────────────────────────────────────────────────────────────

export function LivingPart({ options, onOptions }: PartProps) {
  const t = useT()
  const policy: LivingPolicy = options.living_policy ?? 'redact'
  return (
    <>
      <Segmented size="md" label={t('share.living')} value={policy} onChange={living_policy => onOptions(o => ({ ...o, living_policy }))} className="self-start"
        options={(['include', 'redact', 'exclude'] as const).map(p => ({ value: p, label: t(`share.living.${p}.short`) }))} />
      <p className="text-sm text-soft">{t(`share.living.${policy}.desc`)}</p>
      {policy !== 'include' && (
        <Field label={t('share.lifespan')} hint={t('share.lifespanDesc')}>
          {ids => <Input {...ids} type="number" min={20} max={130} value={options.lifespan_years ?? 100} className="max-w-28"
            onChange={e => onOptions(o => ({ ...o, lifespan_years: Number(e.target.value) || 100 }))} />}
        </Field>
      )}
    </>
  )
}

// ── what goes ─────────────────────────────────────────────────────────────────

/** Each kind of material with its switch, and its number where the server counts it. */
export const SWITCHES: { key: 'include_images' | 'include_documents' | 'include_events' | 'include_notes' | 'include_sources'; label: string; count?: 'images' | 'documents' | 'events' | 'notes' }[] = [
  { key: 'include_images', label: 'share.content.images', count: 'images' },
  { key: 'include_documents', label: 'share.content.documents', count: 'documents' },
  { key: 'include_events', label: 'share.content.events', count: 'events' },
  { key: 'include_notes', label: 'share.content.notes', count: 'notes' },
  { key: 'include_sources', label: 'export.sources' },
]
// By the relationship each degree reaches: nobody picks a bare "4".
const DEGREES = [1, 2, 3, 4, 5, 6]

export function WhatPart(props: PartProps) {
  const t = useT()
  const locale = useDateLocale()
  const { options, onOptions, persons, familyMap, preview } = props
  const kinship = options.photo_kinship
  const near = (next: Partial<NonNullable<ShareOptions['photo_kinship']>>) =>
    onOptions(o => ({ ...o, photo_kinship: { person_id: null, max_degree: 4, include_spouses: true, ...o.photo_kinship, ...next } }))
  return (
    <>
      <div className="flex flex-col gap-2">
        {SWITCHES.map(({ key, label, count }) => {
          const n = count && preview?.counts[count]
          return <Toggle key={key} label={n ? `${t(label)} · ${n.toLocaleString(locale)}` : t(label)} checked={options[key] !== false} onChange={v => onOptions(o => ({ ...o, [key]: v }))} />
        })}
      </div>
      <div className="border-t border-line pt-4">
        <Toggle label={t('share.askDoubtful')} checked={!!props.rules.ask} onChange={v => props.onRules(r => ({ ...r, ask: v ? {} : null }))} />
      </div>
      {options.include_images !== false && (
        <div className="flex flex-col gap-3 border-t border-line pt-4">
          <Toggle label={t('share.photoScope')} checked={!!kinship} onChange={v => v ? near({}) : onOptions(o => ({ ...o, photo_kinship: null }))} />
          {kinship && (
            <>
              <PersonFilterCombobox block persons={persons} familyMap={familyMap} value={kinship.person_id ?? null} onChange={id => near({ person_id: id })} emptyLabel={t('share.photoScopeAnchor')} />
              {kinship.person_id == null && <p className="text-sm text-amber-300">{t('share.photoScopeNoPerson')}</p>}
              <Field label={t('share.photoScopeDegree')}>
                {ids => <Select {...ids} size="md" className="w-full" value={kinship.max_degree ?? 4} onChange={e => near({ max_degree: Number(e.target.value) })}>
                  {DEGREES.map(d => <option key={d} value={d}>{t(`share.degree.${d}`)}</option>)}
                </Select>}
              </Field>
              <Toggle label={t('share.photoScopeSpouses')} checked={kinship.include_spouses !== false} onChange={v => near({ include_spouses: v })} />
            </>
          )}
        </div>
      )}
      <div className="flex flex-col gap-3 border-t border-line pt-4">
        <Head>{t('share.holdBack')}</Head>
        <RuleList list="exclude" mine={r => !leavesOutPeople(r)} seed={{ rule: 'descendants_of', person_id: null, content: ['images'] }} add={t('share.holdBackAdd')} props={props}
          extra={(rule, change) => (
            <div role="group" aria-label={t('share.excludeWhat')} className="flex flex-wrap gap-x-4 gap-y-2">
              {CONTENT_KINDS.map(kind => (
                <Checkbox key={kind} label={t(`share.content.${kind}`)} className="text-sm!" checked={!!rule.content?.includes(kind)}
                  onChange={e => change({ ...rule, content: e.target.checked ? [...rule.content ?? [], kind] : (rule.content ?? []).filter(k => k !== kind) })} />
              ))}
              {!rule.content?.length && <p className="w-full text-sm text-amber-300">{t('share.stripNothing')}</p>}
            </div>
          )} />
      </div>
    </>
  )
}

// ── what stays at home ────────────────────────────────────────────────────────

export const useCount = () => {
  const t = useT()
  const locale = useDateLocale()
  return (kind: ShareKind, n: number) => `${n.toLocaleString(locale)} ${t(n === 1 ? `share.one.${kind}` : `share.count${kind[0].toUpperCase()}${kind.slice(1)}`)}`
}

function HomeRow({ title, about, cover, onLook, onRemove, children }: {
  title: string
  about: string
  cover?: number | null
  onLook?: () => void
  onRemove: () => void
  children?: ReactNode
}) {
  const t = useT()
  return (
    <li className="flex flex-col gap-2 rounded-lg border border-line p-3">
      <div className="flex items-start gap-3">
        {cover != null && <img src={api.imageViewUrl(cover, 300)} alt="" loading="lazy" className="h-11 w-14 shrink-0 rounded object-cover bg-raised" />}
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-ink break-words">{title}</p>
          <p className="text-xs text-soft">{about}</p>
        </div>
        <IconButton size="md" icon="close" label={`${t('share.letGo')}: ${title}`} onClick={onRemove} />
      </div>
      {children}
      {onLook && <Button size="md" variant="quiet" className="-mb-1 -ml-2 self-start text-link!" onClick={onLook}>{t('share.look')}</Button>}
    </li>
  )
}

export function HomePart({ profile, onDecide, onLook, ...props }: PartProps & {
  profile: ShareProfile
  onDecide: (kind: ShareKind, ids: number[], answer: 'never' | 'rules') => void
  onLook: (view: ShareView) => void
}) {
  const t = useT()
  const count = useCount()
  const locale = useDateLocale()
  const stayName = useStayName()
  const [adding, setAdding] = useState(false)
  const { rules, onRules, preview } = props
  const home = preview?.at_home
  const stay = rules.stay ?? []
  const list = (parts: [ShareKind, number][]) => parts.filter(([, n]) => n > 0).map(([kind, n]) => count(kind, n)).join(', ')
  const look = (ask: string, name: string, n: { images: number; documents: number }) => () =>
    onLook({ kind: n.images || !n.documents ? 'images' : 'documents', answer: 'stay', because: { ask, name } })
  return (
    <>
      <ul className="flex flex-col gap-2 empty:hidden">
        {home?.events.map(e => {
          const name = plainMentions(e.label) || t('share.untitledRecord'), along = list([['images', e.images], ['documents', e.documents]])
          return (
            <HomeRow key={`event-${e.id}`} title={name} cover={e.cover} onRemove={() => onDecide('events', [e.id], 'rules')}
              about={[e.date && formatPartialDate(e.date, locale), along ? t('share.staysWithIt', { what: along }) : t('share.kind.event')].filter(Boolean).join(' · ')}
              onLook={along ? look(`event:${e.id}`, name, e) : undefined}>
              {e.still_go.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 text-sm text-ink">
                  <span className="flex-1">{t('share.stillGo', { n: e.still_go.length })}</span>
                  <Button size="md" onClick={() => onDecide('images', e.still_go, 'never')}>{t('share.keepThoseToo')}</Button>
                </div>
              )}
            </HomeRow>
          )
        })}
        {stay.map((entry, at) => {
          // The numbers belong to the saved rules: while a change is on its way there are none.
          const n = JSON.stringify(profile.rules.stay?.[at]) === JSON.stringify(entry) ? home?.stay[at] : undefined
          const name = stayName(entry), along = n && list([['events', n.events], ['images', n.images], ['documents', n.documents]])
          return (
            <HomeRow key={JSON.stringify(entry)} title={name} cover={n?.cover} about={[t(`share.kind.${entry.by}`), along].filter(Boolean).join(' · ')}
              onRemove={() => onRules(r => ({ ...r, stay: r.stay?.filter((_, i) => i !== at) }))}
              onLook={n && n.images + n.documents ? look(`stay:${at}`, name, n) : undefined} />
          )
        })}
      </ul>
      {(['images', 'documents', 'notes'] as const).filter(kind => home?.singles[kind]).map(kind => (
        <div key={kind} className="flex items-center gap-2">
          <span className="flex-1 text-sm text-ink">{t('share.oneByOne', { what: count(kind, home!.singles[kind]) })}</span>
          <Button size="md" variant="quiet" className="text-link!" onClick={() => onLook({ kind, answer: 'stay', because: { ask: 'reason:never', name: t('share.why.never') } })}>{t('share.look')}</Button>
        </div>
      ))}
      <Button size="md" icon="plus" className="w-full" onClick={() => setAdding(true)}>{t(stay.length || home?.events.length ? 'share.keepMore' : 'share.keepSomething')}</Button>
      {adding && (
        <KeepDialog {...props} left={home?.events.map(e => e.id) ?? []} onClose={() => setAdding(false)}
          onEvent={id => { onDecide('events', [id], 'never'); setAdding(false) }}
          onStay={entry => { onRules(r => ({ ...r, stay: [...r.stay ?? [], entry] })); setAdding(false) }} />
      )}
    </>
  )
}

const SHOWN = 100
const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

function KeepDialog({ persons, familyMap, left, onEvent, onStay, onClose }: PartProps & {
  /** Events that stay already. */
  left: number[]
  onEvent: (id: number) => void
  onStay: (entry: ShareStay) => void
  onClose: () => void
}) {
  const t = useT()
  const count = useCount()
  const [by, setBy] = useState<'event' | ShareStay['by']>('event')
  const [q, setQ] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [kinds, setKinds] = useState<('images' | 'documents' | 'events')[]>(['images', 'documents', 'events'])
  const events = useRecordOptions(by === 'event' ? 'events' : undefined, persons)
  const { data: choices } = useQuery({ queryKey: ['share-stay-choices'], queryFn: api.share.stayChoices })

  const rows: { key: string; title: string; about: string; pick: () => void }[] =
    by === 'event' ? events.rows.filter(e => !left.includes(e.id)).map(e => ({ key: String(e.id), title: e.label || t('share.untitledRecord'), about: e.hint, pick: () => onEvent(e.id) }))
      : by === 'folder' ? (choices?.folders ?? []).map(f => ({
        key: `${f.root}/${f.path}`, title: f.path || f.name, about: [f.path && f.name, count('images', f.images)].filter(Boolean).join(' · '),
        pick: () => onStay({ by, root: f.root, path: f.path }) }))
      : by === 'place' ? (choices?.places ?? []).map(p => ({ key: p.value, title: p.value, about: count('events', p.events), pick: () => onStay({ by, value: p.value }) }))
      : []
  const found = rows.filter(r => fold(`${r.title} ${r.about}`).includes(fold(q.trim())))
  const year = (s: string) => s.trim() === '' ? null : Number(s)
  const first = year(from), last = year(to)
  const wrong = first != null && last != null && first > last

  return (
    <Dialog title={t('share.keepSomething')} onClose={onClose}
      footer={by === 'period' ? (
        <Button size="md" variant="primary" disabled={first == null && last == null || wrong || kinds.length === 0} onClick={() => onStay({ by, from: first, to: last, kinds })}>{t('review.keepAtHome')}</Button>
      ) : undefined}>
      <div className="flex min-h-96 flex-col gap-4">
        <Segmented variant="plain" size="md" label={t('share.keepSomething')} value={by} onChange={v => { setBy(v); setQ('') }}
          options={(['event', 'folder', 'period', 'place', 'photos_with'] as const).map(value => ({ value, label: t(`share.kind.${value}`) }))} />
        {by === 'period' ? (
          <>
            <div className="flex gap-3">
              <Field label={t('share.fromYear')}>{ids => <Input {...ids} type="number" min={1000} max={2200} value={from} onChange={e => setFrom(e.target.value)} />}</Field>
              <Field label={t('share.toYear')} error={wrong ? t('share.yearsWrong') : undefined}>{ids => <Input {...ids} type="number" min={1000} max={2200} value={to} onChange={e => setTo(e.target.value)} />}</Field>
            </div>
            <div className="flex flex-wrap gap-4">
              {(['images', 'documents', 'events'] as const).map(kind => (
                <Checkbox key={kind} label={t(KIND_LABEL[kind])} className="text-sm!" checked={kinds.includes(kind)}
                  onChange={e => setKinds(k => e.target.checked ? [...k, kind] : k.filter(x => x !== kind))} />
              ))}
            </div>
            <p className="text-sm text-soft">{t('share.periodAbout')}</p>
          </>
        ) : by === 'photos_with' ? (
          <>
            <p className="text-sm text-soft">{t('share.photosWithAbout')}</p>
            <PersonFilterCombobox block persons={persons} familyMap={familyMap} value={null} emptyLabel={t('share.pickSomeone')}
              onChange={id => { const person = id != null && choices?.people[id]; if (person) onStay({ by, person }) }} />
          </>
        ) : (
          <>
            <SearchField size="md" label={t('common.search')} value={q} onChange={setQ} />
            <ul className="-mx-2 flex flex-col">
              {found.slice(0, SHOWN).map(r => (
                <li key={r.key}>
                  <button type="button" onClick={r.pick} className={`w-full rounded-lg px-2 py-2.5 text-left transition-colors hover:bg-veil/8 ${FOCUS}`}>
                    <span className="block text-sm font-medium text-ink break-words">{r.title}</span>
                    <span className="block text-xs text-soft">{r.about}</span>
                  </button>
                </li>
              ))}
            </ul>
            {found.length === 0 && !events.loading && <p className="text-sm text-soft">{t('docs.noResults')}</p>}
            {found.length > SHOWN && <p className="text-sm text-soft">{t('share.searchForMore')}</p>}
          </>
        )}
      </div>
    </Dialog>
  )
}

/** Whether a new profile says enough to be kept. */
export const choosesSomebody = (rules: ShareRules) => !!rules.include?.some(complete)
