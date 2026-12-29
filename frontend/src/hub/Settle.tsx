/** What somebody's own desktop app has sent: the questions only they can answer, then into the draft and on to the review. Below it the key their app comes with, and on a hub without a tree the way to the first one. */
import { useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useT } from '../SettingsContext'
import { Button, Field, Icon, Input, Segmented } from '../ui'
import { api, ApiError } from './api'
import { Column, Foot, Head } from './bits'
import { useWords } from './change'
import { newAnswers, useAppKey, useDoing, useHasTree, useKept, useMe, useNewUpload, useOwnT, useUpload } from './data'
import { isDate, readDate } from './dates'
import { useDay } from './Members'
import { PersonRow, Portrait, useAgo, useNameOf } from './people'
import { counted, LoadingRows, secondsOf, useWrong, Words } from './Review'
import { href, navigate, openOver, stays } from './route'
import { PersonPicker } from './Search'
import { sending } from './sending'
import { Sheet } from './Sheet'
import { Problem, say } from './states'
import type { Brief, SentCard, Upload, UploadAnswer, UploadQuestion } from './types'

type Given = string | Record<string, string>

export function Settle() {
  const t = useT(), found = useUpload(true), upload = found.data
  if (!useHasTree()) return <><Head column="reading" title={t('hub.connect')} /><Column className="pb-10"><FirstTree /></Column></>
  if (upload === undefined) return <><Head column="reading" title={t('hub.connect')} /><Column>{found.error ? <Problem error={found.error} retry={() => found.refetch()} /> : <LoadingRows />}</Column></>
  if (upload) return <Questions upload={upload} />
  return (
    <>
      <Head column="reading" title={t('hub.connect')} />
      <Column className="pb-10 wide:pt-4"><p className="mb-6 text-soft">{t('hub.connect.about')}</p><Connection /></Column>
    </>
  )
}

function Questions({ upload }: { upload: Upload }) {
  const t = useOwnT(), client = useQueryClient(), show = useNewUpload(), wrongWords = useWrong(), { busy, run } = useDoing()
  const [sending, setSending] = useState<string | null>(null), [wrong, setWrong] = useState<{ id: string; text: string } | null>(null), list = useRef<HTMLDivElement>(null)
  const { questions, open, taken } = upload
  async function answer(q: UploadQuestion, given: Given | null) {
    setSending(q.id); setWrong(null)
    try {
      show(await api.answerUpload(q.id, given))
      // The buttons are gone with the question: the keyboard goes on at the next open one.
      requestAnimationFrame(() => {
        const all = [...list.current?.querySelectorAll<HTMLElement>('[data-question]') ?? []], at = all.findIndex(e => e.dataset.question === q.id)
        const next = given === null ? all[at] : [...all.slice(at + 1), ...all.slice(0, Math.max(at, 0))].find(e => e.dataset.answered == null)
        next?.focus({ preventScroll: true })
        next?.scrollIntoView({ block: 'nearest' })
      })
    } catch (error) {
      const e = error instanceof ApiError ? error : new ApiError(500)
      if (e.status === 409 || e.status === 404 || e.status === 401) await newAnswers(client)
      if (e.status === 409) say(t('hub.settle.another'))
      setWrong({ id: q.id, text: e.status === 422 ? t('hub.settle.noFit') : wrongWords(e) })
    } finally { setSending(null) }
  }
  async function close() {
    const error = await run(() => api.takeUpload(false))
    say(error ? wrongWords(error) : t('hub.settle.closed'))
  }
  return (
    <>
      <Head column="reading" title={t('hub.settle.title')} />
      <Column className="pb-8 wide:pt-4">
        <div className="mb-6 text-soft">
          <p className="[overflow-wrap:anywhere]">{t(questions.length || taken ? 'hub.settle.about' : 'hub.settle.nothing', { people: upload.people, photos: upload.photos, certain: upload.certain })}</p>
          {taken > 0 && <p className="mt-2">{t('hub.settle.keeps')}</p>}
        </div>
        <div ref={list} className="space-y-2">
          {questions.map(q => <Question key={q.id} question={q} project={upload.project} busy={sending === q.id} wait={sending != null} wrong={wrong?.id === q.id ? wrong.text : null} answer={given => answer(q, given)} />)}
        </div>
        <Button size="md" variant="quiet" icon="trash" className="mt-6 -ml-3.5" onClick={() => openOver('settling', 'drop')}>{t('hub.settle.drop')}</Button>
        <div className="mt-8"><Connection /></div>
      </Column>
      <Foot column="reading" className="buttons items-center">
        <span className="min-w-0 flex-1 basis-32 text-soft tabular-nums" aria-live="polite">{open ? counted(t, 'hub.settle.left', open) : questions.length ? t('hub.settle.ready') : ''}</span>
        <Button size="md" variant="primary" disabled={open > 0 || sending != null} busy={busy} onClick={taken ? () => openOver('settling', 'send') : close}>
          {t(!taken && !open ? 'hub.settle.finish' : upload.at_once ? 'hub.settle.atOnceGo' : 'hub.draft.submit')}
        </Button>
      </Foot>
    </>
  )
}

/** Its title, what an answer says once it is given, and the names in it. */
function useAsked(q: UploadQuestion) {
  const t = useT(), nameOf = useNameOf(), { fieldName, value, nameOfRecord } = useWords()
  const said = (v: unknown, otherwise: string): ReactNode => { const shown = value(q.field ?? '', v); return typeof shown === 'string' && shown.length <= 40 ? shown : t(otherwise) }
  const [first] = q.options, isDay = q.field?.endsWith('date')
  const title = t(q.kind === 'differs' ? isDay ? 'hub.ask.date' : 'hub.ask.value' : q.kind === 'impossible' ? q.field ? 'hub.ask.impossible' : 'hub.ask.apart' : `hub.ask.${q.kind}`)
  const about: string | null = q.kind === 'alone' && q.theirs ? t('hub.ask.alone.about', { name: nameOf(q.theirs) })
    : q.kind === 'parents' && q.theirs ? t('hub.ask.parents.about', { name: nameOf(q.theirs) })
      : q.kind === 'loop' ? isPair(q) ? t('hub.ask.loop.two', { a: nameOf(first.parent), b: nameOf(first.child) }) : t('hub.ask.loop.more')
        : q.kind !== 'impossible' ? null
          : q.why === 'future' ? t('hub.ask.future')
            : first ? t(q.why === 'after_death' ? 'hub.ask.afterDeath' : 'hub.ask.tooYoung', { parent: nameOf(first.parent), child: nameOf(first.child) })
              : (([later, earlier]) => t('hub.ask.before', { later: fieldName(later).toLocaleLowerCase(), earlier: fieldName(earlier).toLocaleLowerCase() }))((q.why ?? '').split('<'))
  const words = (a: UploadAnswer): ReactNode => {
    if (typeof a !== 'string') {
      if ('date' in a) return value('birth_date', a.date)
      const [how, who] = Object.entries(a)[0] as ['child' | 'parent' | 'spouse', Brief]
      return t(`hub.ask.alone.is${how[0].toUpperCase()}${how.slice(1)}`, { name: nameOf(who) })
    }
    switch (a) {
      case 'same': return t('hub.ask.same.yes')
      case 'two': return t('hub.ask.same.no')
      case 'here': return said(q.values?.here, 'hub.ask.keep')
      case 'upload': return said(q.values?.upload, 'hub.ask.take')
      case 'skip': case 'keep': return t(`hub.ask.alone.${a}`)
      case 'empty': return t('hub.ask.empty')
    }
    const not = q.options.find(o => o.relation === a), other = isPair(q) ? q.options.find(o => o.relation !== a) : undefined
    return other ? t('hub.ask.loop.is', { name: nameOf(other.parent) }) : not ? t('hub.ask.notTrue.done', { parent: nameOf(not.parent), child: nameOf(not.child) }) : null
  }
  const who = q.theirs ? nameOf(q.theirs) : q.record ? nameOfRecord(q.record) : q.options.flatMap(o => [o.parent, o.child]).filter((p, i, all) => all.findIndex(x => x.key === p.key) === i).map(nameOf).join(', ')
  return { title, about, words, who, fieldName, value }
}
/** Two people who are each other's parents: the answer can be who the parent is. */
const isPair = (q: UploadQuestion) => q.kind === 'loop' && q.options.length === 2 && q.options[0].parent.key === q.options[1].child.key && q.options[0].child.key === q.options[1].parent.key

function Question({ question: q, project, busy, wait, wrong, answer }: { question: UploadQuestion; project: string; busy: boolean; wait: boolean; wrong: string | null; answer: (given: Given | null) => void }) {
  const t = useT(), nameOf = useNameOf(), { title, about, words, who, fieldName, value } = useAsked(q)
  const shape = 'rounded-xl bg-sheet scroll-mt-20 scroll-mb-24 focus-visible:outline-offset-[-2px]'
  const failed = wrong && <p role="alert" className="mt-3 text-red-300">{wrong}</p>
  if (q.answer != null) return (
    <section data-question={q.id} data-kind={q.kind} data-answered tabIndex={-1} aria-label={`${title} ${who}`} aria-busy={busy || undefined} className={`${shape} py-2.5 pl-4 pr-2`}>
      <div className="flex items-center gap-3">
        <Icon name="check" className="size-5 text-link" />
        <p className="min-w-0 flex-1 [overflow-wrap:anywhere]"><span className="block font-medium">{who}</span><span className="block text-sm text-soft">{q.kind === 'differs' && q.field ? `${fieldName(q.field)}: ` : ''}{words(q.answer)}</span></p>
        <Button size="md" variant="quiet" disabled={wait} onClick={() => answer(null)}>{t('hub.settle.change')}</Button>
      </div>
      {failed}
    </section>
  )
  const press = (given: string, label?: ReactNode) => <Button key={given} size="md" className="h-auto! min-h-control grow basis-[calc(50%-0.25rem)] py-2 whitespace-normal! wide:grow-0 wide:basis-auto" disabled={wait} data-answer={given} onClick={() => answer(given)}>{label ?? words(given)}</Button>
  const apart = q.options[0]
  return (
    <section data-question={q.id} data-kind={q.kind} tabIndex={-1} aria-label={`${title} ${who}`} aria-busy={busy || undefined} className={`${shape} p-4 wide:p-5`}>
      <h2 className="text-heading font-semibold">{title}</h2>
      {about && <p className="mt-1 max-w-[62ch] [overflow-wrap:anywhere]">{about}</p>}
      {q.here && q.theirs ? <Both here={q.here} theirs={q.theirs} asked={q.kind === 'differs' ? q.field : null} values={q.values} />
        : q.kind === 'differs' && q.record ? <OneValue question={q} />
          : (q.kind === 'loop' || q.kind === 'parents') && !isPair(q) ? (
            <ul className="mt-3 space-y-3">{q.options.map(o => (
              <li key={o.relation} className="rounded-lg border border-line p-3 wide:flex wide:items-center wide:gap-4">
                <div className="grid min-w-0 flex-1 gap-2 wide:grid-cols-2 wide:gap-5"><Alone over={t('hub.ask.parentOf')} person={o.parent} brief /><Alone over={t('hub.ask.childOf')} person={o.child} brief /></div>
                <Button size="md" className="mt-3 w-full wide:mt-0 wide:w-auto" disabled={wait} data-answer={o.relation} onClick={() => answer(o.relation)}>{t('hub.ask.notTrue')}</Button>
              </li>))}</ul>
          ) : <div className="mt-3 grid grid-cols-2 gap-5">{(isPair(q) || apart ? [apart.parent, apart.child] : q.theirs ? [q.theirs] : []).map(p => <Alone key={p.key} person={p} />)}</div>}
      {q.kind === 'alone' && <Connect question={q} wait={wait} answer={answer} />}
      {q.says.includes('date') && q.field && <RightDate label={apart && q.theirs ? `${nameOf(q.theirs)}, ${fieldName(q.field).toLocaleLowerCase()}` : fieldName(q.field)} now={value(q.field, q.theirs?.facts[q.field])} wait={wait} answer={date => answer({ date })} />}
      <div className="mt-4 flex flex-wrap gap-2 empty:hidden">
        {q.kind === 'same' && [press('same'), press('two')]}
        {q.kind === 'differs' && [press('here'), press('upload')]}
        {q.kind === 'alone' && [press('keep'), press('skip')]}
        {isPair(q) && [...q.options].reverse().map(o => press(o.relation))}
        {q.says.includes('empty') && press('empty')}
        {q.kind === 'impossible' && apart && q.says.includes(apart.relation) && press(apart.relation, t('hub.ask.notRelated'))}
      </div>
      {failed}
    </section>
  )
}

const FACTS = ['birth_date', 'birth_place', 'christening_date', 'death_date', 'death_place', 'burial_date', 'occupation']
const KIN = { spouses: 'spouse', parents: 'parent', children: 'child' } as const
/** What a side of a question says about somebody: the facts, then the closest relatives. */
function useFacts() {
  const t = useT(), nameOf = useNameOf(), { fieldName, value } = useWords()
  return (p: SentCard) => [
    ...FACTS.map(f => ({ key: f, label: fieldName(f), said: value(f, p.facts[f]) })),
    ...(Object.keys(KIN) as (keyof typeof KIN)[]).map(k => ({ key: k, label: t(`hub.relation.${KIN[k]}`), said: p.family[k].map(o => nameOf(o)).join(', ') || null })),
  ]
}
const Face = ({ person, className }: { person: SentCard; className: string }) => <Portrait project={person.portrait?.project ?? ''} face={person.portrait?.number ?? null} name={person} className={className} />

/** The two side by side, fact by fact. What differs is bright; what is the same steps back. `asked` is what the question is about. */
function Both({ here, theirs, asked, values }: { here: SentCard; theirs: SentCard; asked: string | null; values: UploadQuestion['values'] }) {
  const t = useT(), nameOf = useNameOf(), factsOf = useFacts(), { fieldName, value } = useWords()
  const right = factsOf(theirs), rows = factsOf(here).map((l, i) => ({ ...l, left: l.said, right: right[i].said })).filter(r => r.key !== asked && (r.left || r.right))
  if (asked) rows.unshift({ key: asked, label: fieldName(asked), said: null, left: value(asked, values?.here), right: value(asked, values?.upload) })
  const cell = (v: ReactNode, bright: boolean) => <td className={`w-1/2 pr-4 align-top [overflow-wrap:anywhere] ${bright && v ? 'font-semibold' : 'text-soft'}`}>{v ?? '–'}</td>
  const head = (over: string, p: SentCard) => <th scope="col" className="w-1/2 pr-4 pb-1 text-left align-top font-normal"><span className="flex flex-col gap-3 wide:flex-row wide:items-center"><Face person={p} className="size-20! text-heading" /><span className="min-w-0"><span className="block text-sm text-soft">{over}</span><span className="block font-semibold leading-snug [overflow-wrap:anywhere]">{nameOf(p)}</span></span></span></th>
  return (
    <table className="mt-4 w-full table-fixed border-collapse">
      <thead><tr>{head(t('hub.settle.here'), here)}{head(t('hub.settle.yours'), theirs)}</tr></thead>
      {rows.map(r => (
        <tbody key={r.key}>
          <tr><th scope="rowgroup" colSpan={2} className="pt-2.5 text-left text-sm font-normal text-soft">{r.label}</th></tr>
          <tr>{cell(r.left, asked ? r.key === asked : r.left !== r.right)}{cell(r.right, asked ? r.key === asked : r.left !== r.right)}</tr>
        </tbody>
      ))}
    </table>
  )
}

/** A difference in something that is not a person: an event, a story, a photo, a marriage. */
function OneValue({ question: q }: { question: UploadQuestion }) {
  const t = useT(), { fieldName, value, nameOfRecord } = useWords(), record = q.record!
  return (
    <div className="mt-2">
      <p className="[overflow-wrap:anywhere]"><span className="text-soft">{t(`hub.change.${record.kind}`)}: </span>{nameOfRecord(record)}</p>
      <p className="mt-3 text-sm text-soft">{fieldName(q.field!)}</p>
      <dl className="mt-1 grid grid-cols-2 gap-5">{(['here', 'upload'] as const).map(side => <div key={side} className="min-w-0"><dt className="text-sm text-soft">{t(side === 'here' ? 'hub.settle.here' : 'hub.settle.yours')}</dt><dd className="max-h-60 overflow-y-auto font-semibold whitespace-pre-line [overflow-wrap:anywhere]">{value(q.field!, q.values?.[side]) ?? '–'}</dd></div>)}</dl>
    </div>
  )
}

function Alone({ person, over, brief }: { person: SentCard; over?: string; /** Only when they lived. */ brief?: boolean }) {
  const nameOf = useNameOf(), facts = useFacts()(person).filter(f => f.said && (!brief || f.key === 'birth_date' || f.key === 'death_date'))
  return (
    <div className="flex min-w-0 flex-wrap content-start items-start gap-3">
      <Face person={person} className="size-14!" />
      <div className="min-w-0 flex-1 basis-32">
        {over && <p className="text-sm text-soft">{over}</p>}
        <p className="font-semibold leading-snug [overflow-wrap:anywhere]">{nameOf(person)}</p>
        <dl>{facts.map(f => <div key={f.key} className="mt-1.5 [overflow-wrap:anywhere]"><dt className="text-sm text-soft">{f.label}</dt><dd>{f.said}</dd></div>)}</dl>
      </div>
    </div>
  )
}

/** Somebody without a connection gets one: what they are, then to whom. */
function Connect({ question: q, wait, answer }: { question: UploadQuestion; wait: boolean; answer: (given: Given) => void }) {
  const t = useT(), nameOf = useNameOf(), ways = (['child', 'parent', 'spouse'] as const).filter(w => q.says.includes(w)), [how, setHow] = useState(ways[0])
  return (
    <div className="mt-4 space-y-3">
      {q.others.length > 0 && <p className="[overflow-wrap:anywhere]"><span className="text-soft">{t('hub.ask.alone.with')}</span> {q.others.map(nameOf).join(', ')}</p>}
      <Segmented label={t('hub.ask.alone.how')} value={how} onChange={setHow} disabled={wait} className="w-full *:h-control! *:flex-1 wide:max-w-md" options={ways.map(w => ({ value: w, label: t(`hub.ask.alone.${w}`) }))} />
      <PersonPicker label={t('hub.ask.alone.pick')} onPick={p => { if (!wait) answer({ [how]: String(p.id) }) }} />
    </div>
  )
}

function RightDate({ label, now, wait, answer }: { label: string; now: ReactNode; wait: boolean; answer: (date: string) => void }) {
  const t = useT(), [typed, setTyped] = useState(''), [tried, setTried] = useState(false), date = readDate(typed)
  const send = (e: FormEvent) => { e.preventDefault(); setTried(true); if (isDate(date)) answer(date) }
  return (
    <form className="mt-4 wide:max-w-md" onSubmit={send} noValidate>
      <p className="mb-2 [overflow-wrap:anywhere]"><span className="text-soft">{label}: </span><strong className="font-semibold">{now}</strong></p>
      <Field label={t('hub.ask.correct')} hint={t('hub.edit.dateHint')} error={tried && !isDate(date) ? <span role="alert">{t('hub.edit.wrongDate')}</span> : null}>
        {ids => <span className="flex gap-2"><Input {...ids} name="date" autoComplete="off" maxLength={40} value={typed} onChange={e => setTyped(e.target.value)} /><Button type="submit" size="md" disabled={wait}>{t('hub.ask.fix')}</Button></span>}
      </Field>
    </form>
  )
}

/** `send` brings it into the draft, or on to the review; `drop` throws it away. */
export function SettlingSheet({ what, onClose }: { what: string; onClose: () => void }) {
  const t = useOwnT(), { publishes } = useMe(), upload = useUpload().data, { busy, run } = useDoing(), wrongWords = useWrong(), [text, setText] = useKept(['settle'], ''), [wrong, setWrong] = useState<string | null>(null), [pressed, setPressed] = useState('')
  const [opened] = useState(upload), shown = opened ?? upload
  if (!shown || (!busy && !upload)) return <Sheet title={t('hub.settle.title')} onClose={onClose}><p className="px-5 pb-8">{t(upload === undefined ? 'hub.loading' : 'hub.appKey.none')}</p></Sheet>
  const { at_once, taken, draft_changes } = shown
  /** `other` is what an answer of the hub makes of it, if that is not what the button said. */
  async function go<T>(which: string, does: () => Promise<T>, done: string, to: Parameters<typeof href>[0] | null, other?: (answer: T) => typeof to) {
    setPressed(which); setWrong(null)
    let answer: T | undefined
    const here = stays(), error = await run(async () => { answer = await does() })
    if (error) { setWrong(error.status === 409 && error.about.open ? t('hub.settle.stillOpen') : wrongWords(error)); return }
    setText('')
    const instead = other?.(answer as T)
    if (which === 'submit' && instead !== 'draft') sending.passedOn()
    if (instead) { done = instead === 'home' ? 'hub.settle.inTree' : 'hub.draft.decide'; to = instead }
    if (!to) onClose(); else if (here()) navigate(href(to), { replace: true })
    say(t(done))
  }
  const alert = wrong && <p role="alert" className="rounded-lg border border-danger px-3 py-2">{wrong}</p>
  if (what === 'drop') return (
    <Sheet title={t('hub.settle.dropSure')} onClose={onClose} footer={<><Button size="md" data-autofocus onClick={onClose}>{t('hub.cancel')}</Button><Button size="md" variant="danger" busy={busy} onClick={() => go('drop', api.dropUpload, 'hub.settle.dropped', null)}>{t('hub.settle.dropGo')}</Button></>}>
      <div className="space-y-4 px-5 pb-6">{alert}<p>{t('hub.settle.dropAbout')}</p></div>
    </Sheet>
  )
  return (
    <Sheet title={t(at_once ? 'hub.settle.atOnceGo' : 'hub.draft.submit')} onClose={onClose} footer={at_once
      ? <><Button size="md" onClick={onClose}>{t('hub.cancel')}</Button><Button size="md" variant="primary" data-autofocus busy={busy} onClick={() => go('live', () => api.takeUpload(false), 'hub.settle.inTree', 'home')}>{t('hub.settle.atOnceGo')}</Button></>
      : <><Button size="md" className="flex-1 wide:flex-none" busy={busy && pressed === 'draft'} disabled={busy} onClick={() => go('draft', () => api.takeUpload(false), 'hub.settle.inDraft', 'draft')}>{t('hub.settle.toDraft')}</Button><Button size="md" variant="primary" className="flex-1 wide:flex-none" busy={busy && pressed === 'submit'} disabled={busy} onClick={() => go('submit', () => api.takeUpload(true, publishes ? '' : text.trim()), 'hub.draft.sent', 'draft', a => a.published ? 'home' : a.submitted ? null : 'draft')}>{t('hub.draft.submit')}</Button></>}>
      <div className="space-y-4 px-5 pb-6">
        {alert}
        <p>{counted(t, 'hub.settle.brings', taken)} {!at_once && draft_changes > 0 && counted(t, 'hub.settle.withDraft', draft_changes)}</p>
        <p>{t(at_once ? 'hub.settle.atOnce' : 'hub.draft.submitHint')}</p>
        {!at_once && !publishes && <Words autoFocus optional label={t('hub.draft.message')} value={text} onChange={setText} />}
      </div>
    </Sheet>
  )
}

/** The own key, and the code with it while this page is open: the hub keeps only the fingerprint of the key, so it is shown once. */
function useOwnKey() {
  const t = useT(), key = useAppKey(), { busy, run } = useDoing(), wrongWords = useWrong()
  const [made, setMade] = useState<Made | null>(null), [wrong, setWrong] = useState<string | null>(null)
  async function does(what: () => Promise<unknown>, done?: string) {
    setWrong(null)
    const error = await run(what)
    if (error) setWrong(wrongWords(error)); else if (done) say(done)
  }
  return {
    key, made, busy, wrong, there: !!key.data?.created_at, used: !!key.data?.used_at,
    make: () => does(async () => setMade(await api.makeAppKey(t('hub.first.title')))),
    withdraw: () => does(async () => { await api.withdrawAppKey(); setMade(null) }, t('hub.appKey.withdrawn')),
  }
}
type OwnKey = ReturnType<typeof useOwnKey>
interface Made { key: string; code: string }

/** It has the address this page was opened at. */
function Code({ made }: { made: Made }) {
  const t = useT(), [copied, setCopied] = useState(false)
  async function copy() {
    // Without HTTPS, as at home, there is no clipboard but the old command.
    try { await navigator.clipboard.writeText(made.code); setCopied(true) }
    catch { document.querySelector<HTMLInputElement>('[name="app-code"]')?.select(); setCopied(document.execCommand('copy')) }
  }
  return (
    <div className="space-y-4">
      <Field label={t('hub.appKey.code')} hint={t('hub.appKey.once')}>{ids => <Input {...ids} name="app-code" readOnly value={made.code} onFocus={e => e.target.select()} />}</Field>
      <Button size="md" variant="primary" icon={copied ? 'check' : 'copy'} onClick={copy}>{t(copied ? 'hub.invite.copied' : 'hub.appKey.copy')}</Button>
      <details>
        <summary className="cursor-pointer py-3 text-soft">{t('hub.appKey.apart')}</summary>
        <div className="space-y-4 pt-2">
          <Field label={t('hub.appKey.address')}>{ids => <Input {...ids} readOnly value={location.origin} onFocus={e => e.target.select()} />}</Field>
          <Field label={t('hub.appKey.key')}>{ids => <Input {...ids} name="app-key" readOnly value={made.key} onFocus={e => e.target.select()} />}</Field>
        </div>
      </details>
    </div>
  )
}

/** That a new code ends the old one is only said where there is an old one. */
const Again = ({ own }: { own: OwnKey }) => {
  const t = useT()
  return (
    <div>
      <div className="buttons">
        <Button size="md" busy={own.busy} onClick={own.make}>{t('hub.appKey.again')}</Button>
        <Button size="md" variant="quiet" disabled={own.busy} onClick={own.withdraw}>{t('hub.appKey.withdraw')}</Button>
      </div>
      <p className="mt-2 text-sm text-soft">{t('hub.appKey.againHint')}</p>
    </div>
  )
}
const Trouble = ({ own: { key, wrong } }: { own: OwnKey }) => <>
  {key.error && !key.data && <Problem error={key.error} retry={() => key.refetch()} />}
  {wrong && <p role="alert" className="text-red-300">{wrong}</p>}
</>

/** The connection of one's own app: one sentence and one button, or the code, or since when it is there. */
function Connection() {
  const t = useT(), day = useDay(), ago = useAgo(), own = useOwnKey(), { key, made, there, used, busy, make } = own
  return (
    <section aria-label={t('hub.appKey.title')} data-key={there ? '' : undefined} className="space-y-4 rounded-xl bg-sheet p-5 wide:p-6">
      <div>
        <h2 className="text-heading font-semibold">{t('hub.appKey.title')}</h2>
        {key.data && <p className="mt-1 text-soft">{made && !used ? t('hub.appKey.how') : !there ? t('hub.appKey.about')
          : <><span className="block">{t('hub.appKey.there', { date: day(key.data.created_at!) })}</span>{used ? t('hub.appKey.used', { ago: ago(secondsOf(key.data.used_at!)) }) : t('hub.appKey.unused')}</>}</p>}
      </div>
      {made && !used && <Code key={made.key} made={made} />}
      <Trouble own={own} />
      {key.data && (there ? (!made || used) && <Again own={own} /> : <Button size="md" variant="primary" busy={busy} onClick={make}>{t('hub.appKey.make')}</Button>)}
    </section>
  )
}

/** On a hub without a tree, for an administrator: the one way to the first one, on Home and on the page of the connection. The page goes on by
 *  itself when the app has used the code, and gives way to the tree when that has come (`useSession`). */
export function FirstTree() {
  const t = useT(), own = useOwnKey(), { key, made, there, used, busy, make } = own
  const now = !there ? 1 : used ? 3 : 2
  const step = (n: number, inside?: ReactNode) => (
    <li key={n} data-step={n} data-done={n < now || undefined} aria-current={n === now ? 'step' : undefined} className="flex gap-4 p-5 wide:p-6">
      <span className={`grid size-8 shrink-0 place-items-center rounded-full font-semibold tabular-nums ${n === now ? 'bg-action text-on-action' : 'bg-raised text-ink'}`}>{n < now ? <><Icon name="check" className="size-5 text-link" /><span className="sr-only">{t('hub.first.done')}</span></> : n}</span>
      <div className="min-w-0 flex-1 space-y-4">
        <div className="pt-0.5"><h3 className="font-semibold">{t(`hub.first.step${n}`)}</h3>{n >= now && n > 1 && <p className="mt-1 text-soft">{t(`hub.first.step${n}.how`)}</p>}</div>
        {inside}
      </div>
    </li>
  )
  return (
    <section aria-label={t('hub.first.steps')} className="wide:pt-4">
      <h2 className="mb-4 text-heading font-semibold">{t('hub.first.steps')}</h2>
      {!key.data ? key.error ? <Trouble own={own} /> : <LoadingRows /> : (
        <ol className="divide-y divide-line rounded-xl bg-sheet">
          {step(1, <>
            {made && !used && <Code key={made.key} made={made} />}
            <Trouble own={own} />
            {!there ? <Button size="md" variant="primary" busy={busy} onClick={make}>{t('hub.appKey.make')}</Button> : (!made || used) && <Again own={own} />}
          </>)}
          {step(2)}
          {step(3)}
        </ol>
      )}
      <p role="status" className="mt-4 text-center text-soft">{key.data && now > 1 && t(now === 2 ? 'hub.first.waitsApp' : 'hub.first.waitsTree')}</p>
    </section>
  )
}
