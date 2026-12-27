/** What somebody with a link has sent: photos, names, stories, corrections. Each may wait longer than the others. */
import { useState, type ReactNode } from 'react'
import { useT } from '../SettingsContext'
import { Button, Icon, Tag } from '../ui'
import { api, faceUrl, sentFileUrl } from './api'
import { Back, Foot } from './bits'
import { CardRow, Subject, Values, useWords } from './change'
import { useAlike, useDoing, useVerdicts } from './data'
import { isDate, readDate } from './dates'
import { useWide } from './frame'
import { PersonRow, useAgo, useNameOf } from './people'
import { href, navigate, stays } from './route'
import { PersonPicker } from './Search'
import { counted, Frame, LIST, secondsOf, stateKey, titleOf, TONE, useSentWords } from './Review'
import { SentPhotos, useWhere } from './SentPhotos'
import { say } from './states'
import type { PersonLine, Sent, SentVerdict } from './types'

/** The hub takes at most so many in one step. */
const AT_ONCE = 200
const text = (v: unknown) => typeof v === 'string' ? v : ''
const isDay = (s: Sent) => text(s.payload.field).endsWith('_date')
/** A field of a person that is written over; anything else becomes a text about them. */
const writes = (s: Sent) => s.kind === 'correction' && s.about_person && s.payload.field !== 'other'
/** Somebody knows the whole day of a photo: it is written into the photo. A year alone becomes a text beside it. */
const days = (s: Sent) => s.kind === 'correction' && s.about_photo && s.payload.field === 'date' && !!s.suggested_value
/** What goes along with accepting it just so. */
const along = (s: Sent): Partial<SentVerdict> => days(s) ? { date: s.suggested_value! } : {}
/** What it is about is gone, so it can only be refused. */
const lost = (s: Sent) => s.kind === 'identify' ? s.face_id == null : s.about_person ? s.person_id == null : s.about_photo ? s.image_id == null : s.kind === 'photo' && !s.file?.saved
/** Accepted just so, without a question. */
const plain = (s: Sent) => !lost(s) && !s.conflict && !(s.kind === 'identify' && s.person_id == null) && !(writes(s) && isDay(s) && !!s.suggested_value && !isDate(s.suggested_value))

/** `all` is everything of everybody: two people may have sent the same photo. */
export function SentOne({ some, all, live }: { some: Sent[]; all: Sent[]; live?: string }) {
  const t = useT(), ago = useAgo(), wide = useWide(), sentWords = useSentWords(), { choices, why, choose, explain } = useVerdicts(), { busy, run } = useDoing()
  const [wrong, setWrong] = useState<string | null>(null), first = some[0], open = first.status === 'new'
  const photos = some.filter(s => s.kind === 'photo'), words = some.filter(s => s.kind !== 'photo')
  const decided = some.filter(s => choices[s.id]), accepted = decided.filter(s => choices[s.id].decision === 'accept'), where = useWhere(photos), alike = useAlike(open && photos.length > 0)
  // Of photos that are alike somebody has to choose, so they are not among the rest.
  const looking = open && photos.length > 0 && !alike.error && (!alike.data || alike.data.left > 0), similar = new Set(alike.data?.groups.flatMap(g => g.sent.map(s => s.id)))
  const rest = some.filter(s => !choices[s.id] && plain(s) && !similar.has(s.id))
  async function send(decisions: ({ id: string; version: string } & SentVerdict)[], done: string) {
    setWrong(null)
    const here = stays(), error = await run(() => api.decideSent(live!, decisions))
    if (!error) {
      choose(Object.fromEntries(decisions.map(d => [d.id, null]))); say(done)
      if (decisions.length >= some.length && here()) navigate(href('review'), { replace: true })
      return
    }
    const which = error.about.id
    if (which) { explain({ [which]: t(error.status === 409 ? 'hub.review.changedMeanwhile' : 'hub.sent.cannot') }); setWrong(t('hub.review.notTaken')); requestAnimationFrame(() => document.querySelector(`[data-sent="${CSS.escape(which)}"]`)?.scrollIntoView({ block: 'center' })) }
    else setWrong(t(error.status === 0 ? 'hub.offline' : error.status === 409 ? 'hub.review.changedMeanwhile' : 'hub.error'))
  }
  const finish = () => send(decided.slice(0, AT_ONCE).map(s => ({ id: s.id, version: s.version, ...choices[s.id], ...choices[s.id].decision === 'accept' ? where.of(s) : {} })), accepted.length ? counted(t, 'hub.sent.applied', Math.min(accepted.length, AT_ONCE)) : t('hub.review.appliedNone'))
  const pair = (s: Sent, more: Partial<SentVerdict> = {}, ready = true, labels = ['hub.review.accept', 'hub.review.refuse']) => {
    const now = choices[s.id]?.decision, set = (decision: 'accept' | 'refuse') => choose({ [s.id]: now === decision ? null : { decision, ...decision === 'accept' ? more : {} } })
    return <>
      {!lost(s) && <Button size="md" icon="check" data-yes className="flex-1 scroll-my-28" disabled={!ready} active={now === 'accept'} onClick={() => set('accept')}>{t(labels[0])}</Button>}
      <Button size="md" icon="close" data-no className="flex-1 scroll-my-28" active={now === 'refuse'} onClick={() => set('refuse')}>{t(labels[1])}</Button>
    </>
  }
  const state = <span className="min-w-0 flex-1 text-soft tabular-nums" aria-live="polite">{busy && accepted.length > 5 ? t('hub.sent.working') : looking ? t('hub.sent.looking') : some.length === decided.length ? t('hub.review.ready') : counted(t, 'hub.sent.left', some.length - decided.length)}</span>
  const yes = <>
    {(rest.length > 0 || looking) && <Button size="md" className="flex-1 wide:flex-none" disabled={busy || looking} onClick={() => choose(Object.fromEntries(rest.map(s => [s.id, { decision: 'accept' as const, ...along(s) }])))}>{t(rest.length === some.length ? 'hub.review.acceptAll' : 'hub.review.acceptRest')}</Button>}
    <Button size="md" variant="primary" className="flex-1 wide:flex-none" disabled={!decided.length || !live} busy={busy} onClick={finish}>{t(accepted.length || !decided.length ? 'hub.review.apply' : 'hub.review.refuse')}</Button>
  </>
  return (
    <>
      <Frame title={titleOf(some)} about={`${sentWords(some)}, ${ago(secondsOf(first.decided_at ?? first.sent_at))}`}>
        {!open && first.status !== 'new' && <div className="mb-6 flex flex-wrap items-center gap-3"><Tag tone={TONE[first.status]}>{t(stateKey(first.status))}</Tag>
          {first.status === 'rejected' && live && <Button size="md" busy={busy} onClick={() => send(some.slice(0, AT_ONCE).map(s => ({ id: s.id, version: s.version, decision: 'reopen' })), t('hub.sent.reopened'))}>{t('hub.sent.reopen')}</Button>}</div>}
        {wrong && <p role="alert" className="mb-5 rounded-lg border border-danger px-3 py-2">{wrong}</p>}
        {photos.length > 0 && <SentPhotos photos={photos} all={all} open={open} where={where} alike={alike.data} looking={looking} />}
        {words.map(s => (
          <section key={s.id} data-sent={s.id} className="mb-6 wide:grid wide:items-start wide:grid-cols-[clamp(13rem,20vw,17rem)_minmax(0,1fr)] wide:gap-6">
            <div className="mb-3 wide:mb-0">{s.person && s.kind !== 'identify' ? <CardRow card={s.person} /> : s.photo && <Subject about={s.photo} />}</div>
            <div className={LIST}><div className="bg-sheet p-4 wide:flex wide:flex-wrap wide:items-start wide:gap-6 wide:px-5"><Said s={s} live={live} chosen={choices[s.id]} choose={v => choose({ [s.id]: v })} pair={open ? pair : null} why={why[s.id]} /></div></div>
          </section>))}
      </Frame>
      {open ? wide ? <Foot column="list" className="flex items-center gap-2">{state}{yes}</Foot>
        : <Foot><div className="flex items-center gap-3 pb-1"><Back to={href('review')} />{state}</div><div className="buttons">{yes}</div></Foot> : !wide && <Foot className="flex"><Back to={href('review')} /></Foot>}
    </>
  )
}

function Said({ s, live, chosen, choose, pair, why }: {
  s: Sent
  live?: string
  chosen?: SentVerdict
  choose: (v: SentVerdict | null) => void
  pair: ((s: Sent, more?: Partial<SentVerdict>, ready?: boolean, labels?: string[]) => ReactNode) | null
  why?: string
}) {
  const t = useT(), nameOf = useNameOf(), { fieldName, value } = useWords()
  const [picked, setPicked] = useState<{ who: PersonLine; tree: string } | null>(null)
  const badDay = writes(s) && isDay(s) && !!s.suggested_value && !isDate(s.suggested_value), [day, setDay] = useState('')
  const { payload } = s, field = text(payload.field), gone = lost(s) && s.status === 'new'
  const note = (words: string) => <p className="mt-2 text-sm text-soft">{words}</p>
  let title: string, body: ReactNode, buttons: ReactNode = pair?.(s)
  if (s.kind === 'identify') {
    const name = text(payload.name), needs = !s.person && s.status === 'new'
    title = t('hub.sent.isNamed')
    body = <>
      {live && s.face_id != null && <img src={faceUrl(live, s.face_id, 160)} alt="" className="mt-2 size-28 rounded-md object-cover" />}
      {s.person ? <CardRow card={s.person} /> : name && <p className="mt-2 font-semibold">{name}</p>}
      {s.conflict && s.face_person && <div className="mt-2"><p className="flex gap-2 rounded-md bg-raised px-3 py-2"><Icon name="warning" className="mt-1 size-4 shrink-0" />{t('hub.sent.otherName')}</p><CardRow card={s.face_person} /></div>}
      {needs && !gone && pair && (picked ? <PersonRow project={picked.tree} person={picked.who} end={<Button size="md" variant="quiet" onClick={() => { setPicked(null); choose(null) }}>{t('hub.invite.notThem')}</Button>} />
        : <div className="mt-3"><p className="mb-1.5 text-sm text-soft">{t('hub.sent.whoIs', { name })}</p><PersonPicker label={t('hub.member.find')} onPick={(who, tree) => { choose(null); setPicked({ who, tree }) }} /></div>)}
    </>
    buttons = pair?.(s, { ...picked ? { person_id: picked.who.id } : {}, ...s.conflict && s.face_person_id != null ? { replaces: String(s.face_person_id) } : {} }, !needs || !!picked, s.conflict ? ['hub.sent.rename', 'hub.sent.keepName'] : undefined)
  } else if (s.kind === 'story') {
    title = t('hub.sent.tells')
    body = s.file ? s.file.saved ? <audio controls preload="none" src={sentFileUrl(s.id)} className="mt-3 w-full max-w-md" /> : null : <p className="mt-2 max-w-[62ch] whitespace-pre-line [overflow-wrap:anywhere]">{text(payload.text)}</p>
  } else if (s.kind === 'relative') {
    const { relation, note: more, ...rest } = payload as Record<string, unknown>
    title = t(`hub.relation.${text(relation)}`)
    body = <><p className="mt-1 font-semibold">{nameOf({ last_name: text(rest.last_name), first_name: text(rest.first_name) })}</p>
      <dl>{Object.entries(rest).filter(([f, v]) => !['person', 'last_name', 'first_name'].includes(f) && v).map(([f, v]) => <div key={f}><dt className="inline text-soft">{fieldName(f)}: </dt><dd className="inline font-medium">{value(f, isDate(text(v)) ? v : text(v)) ?? text(v)}</dd></div>)}</dl>{text(more) && <p className="mt-2">{text(more)}</p>}</>
  } else {
    title = t(`hub.field.${field}`)
    const seen = text(payload.seen), show = (v: string | null) => v ? isDay(s) && !isDate(v) ? v : value(field, v) : null
    body = writes(s) || days(s)
      ? <><Values sides={[...s.conflict ? [{ label: t('hub.sent.saw'), value: show(seen) }] : [], { label: t(s.conflict ? 'hub.review.isLive' : 'hub.review.before'), value: show(s.present_value ?? seen), bright: s.conflict }, { label: t('hub.review.after'), value: show(s.suggested_value ?? text(payload.value)), bright: true }]} />
        {badDay && pair && <label className="mt-3 block max-w-xs"><span className="mb-1 block text-sm text-soft">{t('hub.edit.wrongDate')}</span><input name="day" value={day} maxLength={40} onChange={e => { setDay(e.target.value); choose(null) }} className="h-control w-full rounded-lg border border-edge bg-raised px-2.5" /></label>}
        {text(payload.reason) && <p className="mt-2 max-w-[62ch]">{text(payload.reason)}</p>}</>
      : <><p className="mt-2 max-w-[62ch] whitespace-pre-line [overflow-wrap:anywhere]">{text(payload.value)}</p>{text(payload.reason) && <p className="mt-2 max-w-[62ch]">{text(payload.reason)}</p>}{s.status === 'new' && note(t(s.about_photo ? 'hub.sent.becomesText' : 'hub.sent.becomesStory'))}</>
    buttons = pair?.(s, { ...along(s), ...s.conflict ? { replaces: s.present_value ?? '' } : {}, ...badDay ? { value: readDate(day) } : {} }, !badDay || isDate(readDate(day)), s.conflict ? ['hub.review.takeTheirs', 'hub.review.keepLive'] : undefined)
  }
  const wideButtons = s.conflict ? 'flex-col wide:w-56 *:flex-none' : ''
  return (
    <>
      <div className="min-w-0 flex-1 wide:basis-80">
        <h3 className="font-medium">{title}</h3>
        {s.conflict && s.kind === 'correction' && <p className="mt-2 flex gap-2 rounded-md bg-raised px-3 py-2"><Icon name="warning" className="mt-1 size-4 shrink-0" />{t('hub.sent.changed')}</p>}
        {body}
        {gone && <p className="mt-2 flex gap-2"><Icon name="warning" className="mt-1 size-4 shrink-0" />{t('hub.sent.lost')}</p>}
        {why && <p role="alert" className="mt-2 text-red-300">{why}</p>}
      </div>
      {buttons && <div role="group" aria-label={t('hub.review.decision')} data-chosen={chosen?.decision} className={`mt-3 buttons wide:mt-0 wide:shrink-0 ${wideButtons}`}>{buttons}</div>}
    </>
  )
}
