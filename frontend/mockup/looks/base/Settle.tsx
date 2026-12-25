import { useState } from 'react'
import { Button, EmptyState, Field, Icon, Input } from '../../../src/ui'
import type { Person } from '../../model/family'
import type { Question, Theirs } from '../../model/seed'
import { sortPeople, useFamily, useFamilyOf, useNameOf, useUpload, type Answer } from '../../model/store'
import { isDate } from '../../parts/changes'
import { shortPlace, useDate, useRelatives, yearsOf } from '../../parts/people'
import { Portrait } from '../../parts/pictures'
import { href, navigate } from '../../../src/hub/route'
import { useAnswers } from '../../screens/Settle'
import { useText } from '../../texts'
import { Foot, Head } from '../../../src/hub/bits'

export function Settle() {
  const t = useText()
  const { file, people, photos, certain, questions, answers, answer, left, sent, submit } = useUpload()
  if (sent) return <EmptyState icon="upload" title={t('settle.none')} hint={t('settle.noneHint')} />
  return (
    <>
      <Head title={t('settle.title')} />
      <div className="px-4 pb-8 wide:w-full wide:max-w-4xl wide:px-6">
        <p className="mb-6 max-w-[62ch] text-soft">{t('settle.about', { file, people, photos, certain })}</p>
        {questions.map(q => <Card key={q.id} question={q} answer={answers[q.id] ?? null} set={a => answer(q.id, a)} />)}
      </div>
      <Foot className="flex items-center gap-3">
        <span className="flex-1 text-soft tabular-nums" aria-live="polite">{left ? t('settle.left', { n: left }) : t('settle.allDone')}</span>
        <Button size="md" variant="primary" disabled={left > 0} onClick={() => { submit(); navigate(href('home')) }}>{t('settle.submit')}</Button>
      </Foot>
    </>
  )
}

function Card({ question: q, answer, set }: { question: Question; answer: Answer | null; set: (a: Answer | null) => void }) {
  const t = useText(), nameOf = useNameOf()
  const index = useFamily(), relatives = useRelatives()
  const { title, about, choices, text } = useAnswers(q)
  const [date, setDate] = useState(''), [tried, setTried] = useState(false)
  const hub = 'person' in q ? index.person.get(q.person) : undefined
  const wrong = q.kind === 'impossible' && !isDate(date) ? t('date.wrong') : q.kind === 'impossible' && date < (q.theirs.birth_date ?? '').slice(0, date.length) ? t('date.order') : null
  if (answer) return (
    <section data-question={q.id} data-answered className="mb-2 flex items-center gap-3 rounded-xl bg-sheet py-2.5 pl-4 pr-2">
      <Icon name="check" className="size-5 text-link" />
      <p className="min-w-0 flex-1"><span className="block font-medium">{nameOf(q.theirs)}</span><span className="block text-sm text-soft">{text(answer)}</span></p>
      <Button size="sm" variant="quiet" onClick={() => set(null)}>{t('settle.change')}</Button>
    </section>
  )
  return (
    <section data-question={q.id} className="mb-2 rounded-xl bg-sheet p-4 wide:p-5">
      <h2 className="text-[1.15rem] font-semibold">{title}</h2>
      {about && <p className="mt-1">{about}</p>}
      {hub ? <Both hub={hub} theirs={q.theirs} /> : (
        <div className="mt-3 grid grid-cols-2 gap-5">{[q.theirs, ...(q.kind === 'loop' ? [q.other] : [])].map(p => <Alone key={nameOf(p)} person={p} />)}</div>
      )}
      {q.kind === 'alone' && (
        <select aria-label={t('q.alone.pick')} className="mt-4 h-control w-full rounded-lg border border-edge bg-raised px-2" value="" onChange={e => set({ kind: 'child', of: Number(e.target.value) })}>
          <option value="">{t('q.alone.pick')}</option>
          {sortPeople(index, index.family.persons).map(p => <option key={p.id} value={p.id}>{[nameOf(p), yearsOf(p), relatives(p.id)[0]].filter(Boolean).join(' · ')}</option>)}
        </select>
      )}
      {q.kind === 'impossible' && (
        <form className="mt-4" onSubmit={e => { e.preventDefault(); setTried(true); if (!wrong) set({ kind: 'fix', date }) }}>
          <Field label={t(`field.${q.field}`)} error={tried ? wrong : null} hint={t('date.hint')}>{ids => <span className="flex gap-2"><Input {...ids} value={date} onChange={e => setDate(e.target.value)} /><Button type="submit" size="md">{t('q.impossible.fix')}</Button></span>}</Field>
        </form>
      )}
      <div className="mt-4 flex flex-wrap gap-2">{choices.map(a => <Button key={a.kind} size="md" className="grow basis-[calc(50%-0.25rem)] whitespace-normal! wide:grow-0 wide:basis-auto" data-answer={a.kind} onClick={() => set(a)}>{text(a)}</Button>)}</div>
    </section>
  )
}

const LABELS = ['field.birth_date', 'field.death_date', 'field.birth_place', 'field.occupation', 'person.spouses', 'person.parents', 'person.children'] as const

function useTheirFacts() {
  const date = useDate()
  return (p: Theirs) => [date(p.birth_date), date(p.death_date), shortPlace(p.birth_place), p.occupation, p.family.spouse, p.family.parents, p.family.children]
}

/** The two side by side, fact by fact. What differs is bright; what is the same steps back. */
function Both({ hub, theirs }: { hub: Person; theirs: Theirs }) {
  const t = useText(), nameOf = useNameOf(), date = useDate(), factsOf = useTheirFacts()
  const kin = useFamilyOf(hub.id), names = (all: Person[]) => all.map(nameOf).join(', ') || null
  const day = (kind: 'birth' | 'death') => date(hub[`${kind}_date`] ?? (hub[`${kind}_year`] ? String(hub[`${kind}_year`]) : null))
  const left = [day('birth'), day('death'), shortPlace(hub.birth_place), hub.occupation, names(kin.spouses), names(kin.parents), kin.children.map(p => p.first_name ?? p.name).join(', ') || null], right = factsOf(theirs)
  const rows = LABELS.map((label, i) => ({ label, left: left[i], right: right[i] })).filter(r => r.left || r.right)
  const cell = (v: string | null | undefined, differs: boolean) => <td className={`w-1/2 pr-4 align-top [overflow-wrap:anywhere] ${differs && v ? 'font-semibold' : 'text-soft'}`}>{v ?? '–'}</td>
  const head = (over: string, name: string, picture: React.ReactNode) => <th scope="col" className="w-1/2 pr-4 pb-1 text-left align-top font-normal"><span className="flex flex-col gap-3 wide:flex-row wide:items-center">{picture}<span className="min-w-0"><span className="block text-sm text-soft">{over}</span><span className="block text-[1.05rem] font-semibold leading-snug">{name}</span></span></span></th>
  return (
    <table className="mt-4 w-full table-fixed border-collapse">
      <thead><tr>
        {head(t('settle.hub'), nameOf(hub), <Portrait person={hub} className="size-20 shrink-0 rounded-md text-2xl" />)}
        {head(t('settle.yours'), nameOf(theirs), <span aria-hidden="true" className="grid size-20 shrink-0 place-items-center rounded-md bg-raised text-soft"><Icon name="faces" className="size-8" /></span>)}
      </tr></thead>
      {rows.map(r => (
        <tbody key={r.label}>
          <tr><th scope="rowgroup" colSpan={2} className="pt-2.5 text-left text-sm font-normal text-soft">{t(r.label)}</th></tr>
          <tr>{cell(r.left, r.left !== r.right)}{cell(r.right, r.left !== r.right)}</tr>
        </tbody>
      ))}
    </table>
  )
}

function Alone({ person }: { person: Theirs }) {
  const t = useText(), nameOf = useNameOf(), facts = useTheirFacts()(person)
  return (
    <div className="min-w-0">
      <p className="text-[1.05rem] font-semibold">{nameOf(person)}</p>
      <dl>{LABELS.map((label, i) => facts[i] && <div key={label} className="mt-1.5"><dt className="text-sm text-soft">{t(label)}</dt><dd>{facts[i]}</dd></div>)}</dl>
    </div>
  )
}
