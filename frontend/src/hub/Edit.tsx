/** A few plain fields of one person. What an editor saves goes into their draft, what an administrator saves into the tree. */
import { useMemo, useState, type FormEvent } from 'react'
import SuggestInput, { type SuggestOption } from '../components/SuggestInput'
import { beginPositions, draftPositions, rebasePositions, saidPositions, type PositionDraft, type PositionKind, type PositionWork } from '../positionDrafts'
import { positionsOf } from '../positions'
import { useSettings } from '../SettingsContext'
import { Button, Field, Input } from '../ui'
import { ApiError, DRAFT_FROZEN, OTHER_TREE } from './api'
import { useChangePerson, useKept, useKnown, useMe, useOwnT, usePerson, useWork } from './data'
import { isBefore, isDate, readDate } from './dates'
import { useNameOf } from './people'
import { PositionFields, sentPositions, SUGGEST, wrongPositions } from './Positions'
import { Sheet } from './Sheet'
import { Problem, say } from './states'
import { PERSON_FIELDS, type KnownValue, type Life, type PersonField } from './types'

/** Occupations are a list of their own below; a viewer's correction speaks of the first only. */
const PLAIN = PERSON_FIELDS.filter(f => f !== 'occupation')
const LISTS = { occupation: 'occupations', education: 'educations' } as const, KINDS = Object.keys(LISTS) as PositionKind[]
const listOf = (p: Life | undefined, kind: PositionKind) => saidPositions(draftPositions(positionsOf(p?.[LISTS[kind]] ?? p?.[kind])))
const isDay = (f: PersonField) => f === 'birth_date' || f === 'death_date'
/** As the hub compares it, see `_present_value` in backend/main.py. */
export const valueOf = (p: Life, f: PersonField): string => (f === 'birth_date' ? p.birth_date ?? p.birth_year?.toString() : f === 'death_date' ? p.death_date ?? p.death_year?.toString() : p[f]) ?? ''

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

export function EditSheet({ id, onClose }: { id: number; onClose: () => void }) {
  const t = useOwnT(), nameOf = useNameOf(), { nameOrder } = useSettings(), { role } = useMe(), { draft } = useWork()
  const one = usePerson(id), person = one.data?.person, tree = one.data?.tree
  const known = useKnown(tree), { change, again } = useChangePerson()
  // Only what was touched: the rest stays what the tree says, also when that is loaded again. Kept when the sheet is only pushed away.
  const [typed, setTyped] = useKept<Partial<Record<PersonField, string>>>(['edit', String(id)], {})
  const [kept, setKept] = useKept<Partial<Record<PositionKind, PositionWork>>>(['edit-positions', String(id)], {})
  // Begun with what the tree says; whatever comes into the tree meanwhile comes in here too.
  const work = useMemo(() => Object.fromEntries(KINDS.map(kind => {
    const said = listOf(person, kind), mine = kept[kind]
    return [kind, !mine ? beginPositions(said) : same(saidPositions(mine.base), said) ? mine : rebasePositions(mine, said)]
  })) as Record<PositionKind, PositionWork>, [person, kept])
  const cancel = () => { setTyped({}); setKept({}); onClose() }
  const [tried, setTried] = useState(false), [busy, setBusy] = useState(false), [wrong, setWrong] = useState<string | null>(null)
  const title = person && !person.is_placeholder ? nameOf(person) : t('hub.person.edit')
  if (draft?.state === 'submitted') return <Sheet title={title} onClose={onClose}><p className="px-5 pb-8">{t('hub.edit.frozen')}</p></Sheet>
  if (!person || !tree || person.is_placeholder) return <Sheet title={title} onClose={onClose}><div className="px-5 pb-8">{one.error ? <Problem error={one.error} retry={() => one.refetch()} /> : <p role="status" className="text-soft">{t('hub.loading')}</p>}</div></Sheet>

  const now = (f: PersonField) => typed[f] ?? valueOf(person, f)
  const said = (f: PersonField) => isDay(f) ? readDate(now(f)) : now(f).trim()
  const changed = PLAIN.filter(f => typed[f] != null && said(f) !== valueOf(person, f))
  const changedLists = KINDS.filter(kind => !same(sentPositions(work[kind].draft), saidPositions(work[kind].base)))
  const errorOf = (f: PersonField): string | null => {
    if (f === 'last_name') return !said('last_name') && !said('first_name') && changed.some(c => c === 'last_name' || c === 'first_name') ? t('hub.edit.noName') : null
    if (!isDay(f) || !said(f)) return null
    if (changed.includes(f) && !isDate(said(f))) return t('hub.edit.wrongDate')
    return f === 'death_date' && (changed.includes(f) || changed.includes('birth_date')) && isDate(said(f)) && isDate(said('birth_date')) && isBefore(said('birth_date'), said(f)) ? t('hub.edit.order') : null
  }
  async function save(e: FormEvent) {
    e.preventDefault()
    setTried(true); setWrong(null)
    if (PLAIN.some(errorOf) || changedLists.some(kind => wrongPositions(work[kind].draft))) { requestAnimationFrame(() => document.querySelector<HTMLElement>('#edit-person [aria-invalid]')?.focus()); return }
    if (!changed.length && !changedLists.length) { cancel(); say(t('hub.edit.nothing')); return }
    setBusy(true)
    try {
      if (changedLists.length) {
        const fresh = await one.refetch()
        if (fresh.error) throw fresh.error
        if (changedLists.some(kind => !same(listOf(fresh.data?.person, kind), saidPositions(work[kind].base)))) { setWrong(t('hub.edit.again')); return }
      }
      await change(tree!, id, { ...Object.fromEntries(changed.map(f => [f, said(f) || null])), ...Object.fromEntries(changedLists.map(kind => [LISTS[kind], sentPositions(work[kind].draft)])) })
      cancel()
      say(t(role === 'editor' ? 'hub.edit.inDraft' : 'hub.edit.inTree'))
    } catch (error) {
      const about = error instanceof ApiError ? error : new ApiError(500)
      setWrong(t(about.status === 0 ? 'hub.offline' : about.status === 404 ? 'hub.gone' : about.detail === OTHER_TREE ? 'hub.edit.again' : about.detail === DRAFT_FROZEN ? 'hub.edit.frozen' : 'hub.error'))
      // What was typed stays; around it comes what the tree says now.
      if (about.status === 409) await again()
    } finally { setBusy(false) }
  }

  const places: SuggestOption[] = (known.places ?? []).map(p => ({ value: p.value, key: p.key, count: p.count, hint: p.is_settlement ? t('place.settlementOnly') : undefined, rowId: `${p.key}-${p.is_settlement}` }))
  const options = (values: KnownValue[] = []): SuggestOption[] => values.map(v => ({ value: v.value, key: v.key, count: v.count, hint: v.is_part ? t('vocab.oneOfSeveral') : undefined, rowId: `${v.key}-${v.is_part}` }))
  const field = (f: PersonField, className = '') => {
    const set = (value: string) => setTyped({ ...typed, [f]: value }), suggested = f.endsWith('place') ? places : null
    return (
      <Field key={f} label={t(`hub.field.${f}`)} hint={isDay(f) ? t('hub.edit.dateHint') : undefined} error={tried ? errorOf(f) : null} className={className}>
        {ids => suggested
          ? <SuggestInput roomy limit={5} options={suggested} value={now(f)} onChange={set} field={{ ...ids, name: f, maxLength: 300, enterKeyHint: 'next' }} className={SUGGEST} />
          : <Input {...ids} name={f} maxLength={200} autoComplete="off" autoCapitalize={isDay(f) ? 'none' : 'words'} spellCheck={false} enterKeyHint="next" value={now(f)} onChange={e => set(e.target.value)} />}
      </Field>
    )
  }
  const names: PersonField[] = nameOrder === 'hu' ? ['last_name', 'first_name'] : ['first_name', 'last_name']
  return (
    <Sheet title={title} onClose={onClose} footer={<>
      <Button size="md" onClick={cancel}>{t('hub.cancel')}</Button>
      <Button size="md" variant="primary" type="submit" form="edit-person" busy={busy}>{t(role === 'editor' ? 'hub.edit.toDraft' : 'hub.edit.save')}</Button></>}>
      <form id="edit-person" onSubmit={save} noValidate className="grid gap-4 px-5 pb-6">
        <p className="text-sm text-soft">{t(role === 'editor' ? 'hub.edit.draft' : 'hub.edit.live')}</p>
        {wrong && <p role="alert" className="rounded-lg border border-danger px-3 py-2">{wrong}</p>}
        <div className="grid grid-cols-2 gap-3">{names.map(f => field(f))}</div>
        {field('nickname')}{field('birth_date')}{field('birth_place')}{field('death_date')}{field('death_place')}
        {KINDS.map(kind => <PositionFields key={kind} kind={kind} draft={work[kind].draft} tried={tried && changedLists.includes(kind)} what={options(known.values?.[kind])} place={options(known.values?.[`${kind}_place`])}
          onChange={(draft: PositionDraft[]) => setKept({ ...kept, [kind]: { base: work[kind].base, draft } })} />)}
      </form>
    </Sheet>
  )
}
