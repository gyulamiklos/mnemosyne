import { useState } from 'react'
import { Button, EmptyState, Field, Icon, Input } from '../../src/ui'
import type { Question, Theirs } from '../model/seed'
import { sortPeople, useFamily, useNameOf, useUpload, type Answer } from '../model/store'
import { isDate } from '../parts/changes'
import { shortPlace, useDate, useRelatives, yearsOf } from '../parts/people'
import { Portrait } from '../parts/pictures'
import { href, navigate } from '../../src/hub/route'
import { useText } from '../texts'
import { Page } from './bits'

export function Settle() {
  const t = useText()
  const { file, people, photos, certain, questions, answers, answer, left, sent, submit } = useUpload()
  if (sent) return <EmptyState icon="upload" title={t('settle.none')} hint={t('settle.noneHint')} />
  return (
    <Page title={t('settle.title')} about={t('settle.about', { file, people, photos, certain })}>
      {questions.map(q => <Card key={q.id} question={q} answer={answers[q.id] ?? null} set={a => answer(q.id, a)} />)}
      <footer className="sticky bottom-0 -mx-4 flex items-center gap-3 border-t border-line bg-page px-4 py-3 wide:mx-0">
        <span className="flex-1 text-sm text-soft" aria-live="polite">{left ? t('settle.left', { n: left }) : t('settle.allDone')}</span>
        <Button size="md" variant="primary" disabled={left > 0} onClick={() => { submit(); navigate(href('home')) }}>{t('settle.submit')}</Button>
      </footer>
    </Page>
  )
}

/** The answers a question can have, and what an answer says once it is given. */
export function useAnswers(q: Question) {
  const t = useText(), date = useDate(), nameOf = useNameOf()
  const index = useFamily()
  const name = nameOf(q.theirs)
  const text = (a: Answer): string => {
    switch (a.kind) {
      case 'same': return t('q.same.yes.done')
      case 'two': return t('q.same.no.done')
      case 'mine': return q.kind === 'date' ? date(index.person.get(q.person)?.[q.field]) ?? '' : ''
      case 'theirs': return q.kind === 'date' ? date(q.theirs[q.field]) ?? '' : ''
      case 'child': return t('q.alone.child', { name: nameOf(index.person.get(a.of)) })
      case 'skip': return t('q.alone.skip')
      case 'keep': return t('q.alone.keep')
      case 'fix': return date(a.date) ?? ''
      case 'drop': return t('q.impossible.drop')
      case 'first': return t('q.loop.parent', { a: name })
      case 'second': return q.kind === 'loop' ? t('q.loop.parent', { a: nameOf(q.other) }) : ''
    }
  }
  /** Those that are one press. A parent is picked and a date is typed besides. */
  const choices: Answer[] = q.kind === 'same' ? [{ kind: 'same' }, { kind: 'two' }] : q.kind === 'date' ? [{ kind: 'mine' }, { kind: 'theirs' }]
    : q.kind === 'alone' ? [{ kind: 'keep' }, { kind: 'skip' }] : q.kind === 'impossible' ? [{ kind: 'drop' }] : [{ kind: 'first' }, { kind: 'second' }]
  const about = q.kind === 'alone' ? t('q.alone.text', { name }) : q.kind === 'impossible' ? t('q.impossible.text', { name }) : q.kind === 'loop' ? t('q.loop.text', { a: name, b: nameOf(q.other) }) : null
  return { title: t(`q.${q.kind}`), about, choices, text }
}

function Card({ question: q, answer, set }: { question: Question; answer: Answer | null; set: (a: Answer | null) => void }) {
  const t = useText(), nameOf = useNameOf()
  const index = useFamily(), relatives = useRelatives(), dates = useDates()
  const { title, about, choices, text } = useAnswers(q)
  const [date, setDate] = useState(''), [tried, setTried] = useState(false)
  const hub = 'person' in q ? index.person.get(q.person) : undefined
  const wrong = q.kind === 'impossible' && !isDate(date) ? t('date.wrong') : q.kind === 'impossible' && date < (q.theirs.birth_date ?? '').slice(0, date.length) ? t('date.order') : null
  if (answer) return (
    <section data-question={q.id} data-answered className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-line p-4">
      <Icon name="check" className="size-5 text-green-400" />
      <p className="min-w-0 flex-1 basis-48"><span className="block font-medium">{nameOf(q.theirs)}</span><span className="block text-sm text-soft">{text(answer)}</span></p>
      <Button size="sm" variant="quiet" onClick={() => set(null)}>{t('settle.change')}</Button>
    </section>
  )
  return (
    <section data-question={q.id} className="mb-4 rounded-xl border border-line bg-sheet p-4">
      <h2 className="font-semibold">{title}</h2>
      {about && <p className="mt-1">{about}</p>}
      <div className="mt-3 grid grid-cols-2 gap-3">
        {hub && <Side title={t('settle.hub')} name={nameOf(hub)} portrait={<Portrait person={hub} className="size-14 rounded-full" />} lines={[dates(hub), shortPlace(hub.birth_place), hub.occupation, ...relatives(hub.id)]} />}
        <TheirSide title={t('settle.yours')} person={q.theirs} />
        {q.kind === 'loop' && <TheirSide title={t('settle.yours')} person={q.other} />}
      </div>
      {q.kind === 'alone' && (
        <select aria-label={t('q.alone.pick')} className="mt-3 h-control w-full rounded-lg border border-edge bg-raised px-2" value="" onChange={e => set({ kind: 'child', of: Number(e.target.value) })}>
          <option value="">{t('q.alone.pick')}</option>
          {sortPeople(index, index.family.persons).map(p => <option key={p.id} value={p.id}>{[nameOf(p), yearsOf(p), relatives(p.id)[0]].filter(Boolean).join(' · ')}</option>)}
        </select>
      )}
      {q.kind === 'impossible' && (
        <form className="mt-3 flex items-end gap-2" onSubmit={e => { e.preventDefault(); setTried(true); if (!wrong) set({ kind: 'fix', date }) }}>
          <Field label={t(`field.${q.field}`)} error={tried ? wrong : null} hint={t('date.hint')} className="flex-1">{ids => <Input {...ids} value={date} onChange={e => setDate(e.target.value)} />}</Field>
          <Button type="submit" size="md" className="mb-6">{t('q.impossible.fix')}</Button>
        </form>
      )}
      <div className="mt-3 flex flex-wrap gap-2">{choices.map(a => <Button key={a.kind} size="md" data-answer={a.kind} onClick={() => set(a)}>{text(a)}</Button>)}</div>
    </section>
  )
}

/** Both days in full: a difference in them is what the question is about. */
function useDates() {
  const date = useDate()
  return (p: Pick<Theirs, 'birth_date' | 'death_date'>) => p.birth_date && p.death_date ? `${date(p.birth_date)} – ${date(p.death_date)}` : p.birth_date ? `* ${date(p.birth_date)}` : p.death_date ? `† ${date(p.death_date)}` : null
}

function TheirSide({ title, person }: { title: string; person: Theirs }) {
  const nameOf = useNameOf(), dates = useDates()
  const { parents, spouse, children } = person.family
  return <Side title={title} name={nameOf(person)} lines={[dates(person), shortPlace(person.birth_place), person.occupation, spouse && `♥ ${spouse}`, parents && `↑ ${parents}`, children && `↓ ${children}`]} />
}

function Side({ title, name, portrait, lines }: { title: string; name: string; portrait?: React.ReactNode; lines: (string | null | undefined)[] }) {
  return (
    <div className="min-w-0 rounded-lg bg-raised p-3">
      <p className="text-sm text-soft">{title}</p>
      {portrait}
      <p className="font-medium">{name}</p>
      {lines.filter(Boolean).map((l, i) => <p key={i} className="text-sm text-soft">{l}</p>)}
    </div>
  )
}
