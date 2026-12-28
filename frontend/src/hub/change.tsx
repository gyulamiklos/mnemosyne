/** One change in words a relative can read, for the review, the history and an editor's own draft. */
import { useState, type ReactNode } from 'react'
import { docTypeLabel } from '../docTypes'
import { personLifeSummary } from '../familyContext'
import { plainMarkdown } from '../markdown'
import { isPositions, usePositionText } from '../positions'
import { useT } from '../SettingsContext'
import { Button, Icon, Tag, type IconName } from '../ui'
import { faceUrl, photoUrl } from './api'
import { useOwnT } from './data'
import { PersonRow, Portrait, useDate, useNameOf, useWhen } from './people'
import { openOver } from './route'
import type { Brief, Card, Choice, PersonLine, Said } from './types'

/** Fields that say nothing to a reader when a whole record is told. */
const SILENT = new Set(['name', 'is_placeholder', 'hidden_auto_events', 'portrait', 'duplicate_of', 'bbox_json', 'dismissed', 'sort_order', 'role', 'featured', 'is_text', 'mime_type', 'description_sources', 'body_sources', 'content_sources', 'image'])
const FIELD: Record<string, string> = {
  last_name: 'hub.field.last_name', first_name: 'hub.field.first_name', nickname: 'hub.field.nickname', middle_name: 'merge.fieldMiddleName', sex: 'merge.fieldSex',
  birth_date: 'hub.field.birth_date', birth_place: 'hub.field.birth_place', death_date: 'hub.field.death_date', death_place: 'hub.field.death_place',
  christening_date: 'merge.fieldChristeningDate', christening_place: 'merge.fieldChristeningPlace', burial_date: 'merge.fieldBurialDate', burial_place: 'merge.fieldBurialPlace',
  occupation: 'hub.field.occupation', religion: 'merge.fieldReligion', nationality: 'merge.fieldNationality', education: 'merge.fieldEducation', cause_of_death: 'merge.fieldCauseOfDeath', notes: 'merge.fieldNotes',
  marriage_year: 'pull.field.marriageYear', marriage_place: 'pull.field.marriagePlace', divorce_year: 'pull.field.divorceYear', divorce_place: 'pull.field.divorcePlace',
  date: 'pull.field.date', year: 'pull.field.date', place: 'pull.field.place', location: 'pull.field.place', event_type: 'pull.field.type', doc_type: 'pull.field.type', source_type: 'pull.field.type',
  description: 'pull.field.text', body: 'pull.field.text', content: 'pull.field.text', author: 'pull.field.author', publisher: 'pull.field.publisher', url: 'pull.field.url',
  title: 'merge.fieldTitle', name: 'hub.change.name', exif_date: 'hub.field.date', given_date: 'hub.field.date', person: 'hub.change.who', portrait: 'hub.change.portrait', file: 'hub.change.file', filename: 'hub.change.file', caption: 'hub.change.caption', label: 'hub.change.name',
  event: 'hub.event', document: 'hub.change.documents', fact: 'hub.change.fact', detail: 'hub.change.detail',
  description_sources: 'hub.change.sources', body_sources: 'hub.change.sources', content_sources: 'hub.change.sources',
}
const EVENT_TYPES: Record<string, string> = {
  custom: 'timeline.typeCustom', military: 'timeline.typeMilitary', education: 'timeline.typeEducation', emigration: 'timeline.typeEmigration', immigration: 'timeline.typeImmigration',
  occupation: 'timeline.typeOccupation', award: 'timeline.typeAward', religious: 'timeline.typeReligious', travel: 'timeline.typeJourney',
}
const FACTS: Record<string, string> = { birth: 'hub.field.birth_date', death: 'hub.field.death_date', christening: 'merge.fieldChristeningDate', burial: 'merge.fieldBurialDate', occupation: 'hub.field.occupation', marriage: 'pull.field.marriageYear' }
const isBrief = (v: unknown): v is Brief => typeof v === 'object' && v !== null && 'kind' in v && 'key' in v
/** What was there before stands in the first tree that has it; a decision that is over names no tree, and its pictures are not kept. */
const pictureOf = (b: Brief, size: 320 | 640 = 320) => b.project && b.number != null ? b.kind === 'faces' ? faceUrl(b.project, b.number, 160) : photoUrl(b.project, b.number, size) : null
export const lineOfCard = (c: Card): PersonLine => ({ ...c, id: c.number ?? 0, face: c.portrait?.number ?? null, birth_date: null, death_date: null, birth_year: c.birth_year ?? null, death_year: c.death_year ?? null, birth_place: c.birth_place ?? null })

/** A person as they stand in every list: portrait, years, relatives. */
export const CardRow = ({ card, end }: { card: Card; end?: ReactNode }) => <PersonRow project={card.portrait?.project ?? ''} person={lineOfCard(card)} end={end} />

export function useWords() {
  const t = useT(), positions = usePositionText(), nameOf = useNameOf(), date = useDate(), when = useWhen()
  const fieldName = (field: string) => t(FIELD[field] ?? 'hub.change.other')
  /** The name of a record, with what tells it from a namesake. */
  function nameOfRecord(b: Brief): string {
    const text = (v: unknown) => typeof v === 'string' && v.trim() ? plainMarkdown(v) : null
    switch (b.kind) {
      case 'persons': return [nameOf(b), b.is_placeholder ? null : personLifeSummary({ birth_year: b.birth_year ?? undefined, death_year: b.death_year ?? undefined })].filter(Boolean).join(', ')
      case 'relations': return [b.person_a, b.person_b].filter(isBrief).map(nameOf).join(' – ')
      case 'images': return date((b.given_date ?? b.exif_date) as string | null) ?? t('hub.change.noDate')
      case 'faces': return isBrief(b.person) ? nameOf(b.person) : t('hub.unnamed')
      case 'event_persons': case 'document_persons': return isBrief(b.person) ? nameOf(b.person) : '?'
      case 'event_images': case 'document_images': return isBrief(b.image) ? nameOfRecord(b.image) : ''
      case 'events': return [text(b.title) ?? t(EVENT_TYPES[b.event_type as string] ?? 'hub.event'), when({ date: b.date as string | null, place: b.place as string | null })].filter(Boolean).join(', ')
      case 'document_types': return docTypeLabel(t, b.key, b.label as string | null)
      case 'document_files': return String(b.filename ?? '')
      case 'citations': return isBrief(b.source) ? nameOfRecord(b.source) : ''
      default: return text(b.title) ?? ''
    }
  }
  /** What a relation says about whom it is shown with. */
  function relation(r: Brief | Record<string, unknown>, about: string): { word: string; other: Brief | null } {
    const a = r.person_a as Brief, b = r.person_b as Brief, isA = a?.key === about
    return { word: t(`hub.relation.${r.type === 'parent' ? isA ? 'child' : 'parent' : r.type}`), other: isA ? b : a }
  }
  const kindName = (b: Brief, about = '') => b.kind === 'relations' && b.person_a && about ? relation(b, about).word : t(`hub.change.${b.kind}`)
  function value(field: string, v: unknown): ReactNode {
    if (isPositions(field, v)) return positions.lines(v, ';\n') || null
    if (v == null || v === '' || (Array.isArray(v) && !v.length)) return null
    if (typeof v === 'boolean') return t(v ? 'hub.change.yes' : 'hub.change.no')
    if (isBrief(v)) {
      const src = v.kind === 'images' || v.kind === 'faces' ? pictureOf(v) : null
      return src ? <img src={src} alt={nameOfRecord(v)} className="h-24 max-w-full rounded-md object-contain" /> : field === 'doc_type' ? docTypeLabel(t, v.key, v.label as string | null) : nameOfRecord(v)
    }
    if (Array.isArray(v)) return v.map(one => typeof one === 'string' ? one : isBrief(one?.source) ? nameOfRecord(one.source) : plainMarkdown(String(one?.label ?? one?.detail ?? '?'))).join(', ')
    if (typeof v === 'object') return String((v as { name?: unknown }).name ?? '')
    const said = String(v)
    if (field.endsWith('date')) return date(said)
    if (field === 'sex') return said === 'M' ? t('hub.change.male') : said === 'F' ? t('hub.change.female') : said
    if (field === 'event_type') return t(EVENT_TYPES[said] ?? 'hub.event')
    if (field === 'doc_type') return docTypeLabel(t, said, undefined)
    if (field === 'fact') return FACTS[said] ? t(FACTS[said]) : said
    return plainMarkdown(said)
  }
  return { fieldName, nameOfRecord, relation, kindName, value }
}

/** Long words in a row: the first lines, and the rest when it is asked for. */
function Long({ children }: { children: ReactNode }) {
  const t = useT(), [open, setOpen] = useState(false)
  if (typeof children !== 'string' || children.length < 260) return <span className="whitespace-pre-line">{children}</span>
  return <><span data-excerpt className={`whitespace-pre-line ${open ? '' : 'line-clamp-5'}`}>{children}</span><button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="min-h-control font-normal text-link underline underline-offset-3">{t(open ? 'hub.change.less' : 'hub.change.more')}</button></>
}

export interface Side { label: string; value: ReactNode; bright?: boolean; by?: string | null }
/** The value there was, soft, and the proposed one, bright, side by side. */
export function Values({ sides }: { sides: Side[] }) {
  const t = useT()
  return (
    <dl className={`mt-2 grid gap-x-5 gap-y-2.5 ${sides.length > 2 ? 'wide:grid-cols-3' : 'grid-cols-2'}`}>
      {sides.map(s => <div key={s.label} className="min-w-0"><dt className="text-sm text-soft">{s.label}</dt><dd className={`[overflow-wrap:anywhere] ${s.bright && s.value != null ? 'font-semibold' : 'text-soft'}`}>{s.value == null ? t('hub.change.empty') : <Long>{s.value}</Long>}</dd>{s.by && <dd className="text-sm text-soft">{s.by}</dd>}</div>)}
    </dl>
  )
}

/** Whom or what a group of changes is about. */
export function Subject({ about, card }: { about: Brief; card?: Card }) {
  const t = useT(), { nameOfRecord } = useWords()
  if (about.kind === 'persons') return card ? <div role="heading" aria-level={2}><CardRow card={card} /></div> : <h2 className="flex items-center gap-3 py-2"><Portrait project="" face={null} name={about} /><span className="font-medium">{nameOfRecord(about)}</span></h2>
  const picture = about.kind === 'images' ? pictureOf(about, 640) : null, icon: IconName = about.kind === 'events' ? 'calendar' : about.kind === 'images' ? 'photo' : 'document'
  return (
    <div className="flex items-center gap-3 py-2 wide:flex-wrap">
      {picture ? <PictureButton brief={about} src={picture} className="h-24 max-w-40 wide:h-auto wide:max-h-52 wide:max-w-full" /> : <span aria-hidden="true" className="person-face grid shrink-0 place-items-center rounded-md bg-raised text-soft"><Icon name={icon} className="size-6" /></span>}
      <h2 className="min-w-0"><span className="block text-sm font-normal text-soft">{t(`hub.change.${about.kind}`)}</span><span className="block font-medium">{nameOfRecord(about)}</span></h2>
    </div>
  )
}

/** Opens the picture large. */
export function PictureButton({ brief, src, className = '' }: { brief: Brief; src: string; className?: string }) {
  const t = useT(), { nameOfRecord } = useWords()
  return <button type="button" onClick={() => openOver('look', `${brief.project}:${brief.number}`)} aria-label={`${t('hub.photo')}: ${nameOfRecord(brief)}`} className="shrink-0"><img src={src} alt="" loading="lazy" className={`rounded-md object-contain ${className}`} /></button>
}

const SOME = 4
/** What goes along with a deletion, or comes back: said before anything is accepted. */
export function Along({ said, about }: { said: Said; about: string }) {
  const t = useT(), { nameOfRecord, kindName } = useWords(), [all, setAll] = useState(false)
  const { along, action } = said
  if (action !== 'deleted' && action !== 'restored') return null
  const list = all ? along : along.slice(0, SOME)
  return (
    <div className="mt-2">
      <p className={along.length ? 'font-medium' : 'text-soft'}>{t(along.length ? action === 'deleted' ? 'hub.change.along' : 'hub.change.alongBack' : action === 'deleted' ? 'hub.change.alone' : 'hub.change.aloneBack', { n: along.length })}</p>
      <ul className="mt-1 space-y-0.5">{list.map(b => { const what = b.kind === 'relations' ? about : ''
        return <li key={`${b.kind}/${b.key}`} className="flex gap-2 [overflow-wrap:anywhere]"><span className="text-soft">{kindName(b, what)}:</span><span className="min-w-0">{b.kind === 'relations' && [b.person_a, b.person_b].some(p => isBrief(p) && p.key === about) ? <OtherName relation={b} about={about} /> : nameOfRecord(b)}</span></li> })}</ul>
      {along.length > SOME && <button type="button" aria-expanded={all} onClick={() => setAll(!all)} className="min-h-control text-link underline underline-offset-3">{t(all ? 'hub.change.less' : 'hub.change.moreAlong', { n: along.length - SOME })}</button>}
    </div>
  )
}
function OtherName({ relation: r, about }: { relation: Brief; about: string }) {
  const { relation, nameOfRecord } = useWords(), { other } = relation(r, about)
  return <>{other && nameOfRecord(other)}</>
}

/** What a new or a deleted record says, field by field. The one it belongs to stands above already. */
function Whole({ said, about, people }: { said: Said; about: string; people: Record<string, Card> }) {
  const { fieldName, value, relation, nameOfRecord } = useWords()
  const record = (said.action === 'deleted' ? said.live ?? said.before : said.after ?? said.before) as Record<string, unknown> | null
  if (!record) return null
  const who = said.kind === 'relations' ? relation(record, about).other : isBrief(record.person) && record.person.key !== about ? record.person : null
  const picture = said.kind === 'images' ? said.record : isBrief(record.image) && record.image.key !== about ? record.image : null
  const face = said.kind === 'faces' && said.record.number != null ? pictureOf(said.record) : null, src = picture && pictureOf(picture, 640)
  const told = Object.entries(record).filter(([field, v]) => !SILENT.has(field) && v != null && v !== '' && !(isBrief(v) && (v.key === about || v.key === who?.key)) && !(said.kind === 'relations' && field === 'type') && !(field === 'event_type' && v === 'custom'))
  return (
    <>
      {(face || src) && <div className="mt-2 flex flex-wrap items-end gap-2">{face && <img src={face} alt="" className="size-24 rounded-md object-cover" />}{src && picture && picture.key !== about && <PictureButton brief={picture} src={src} className="h-24 max-w-full wide:h-36" />}</div>}
      {who && (people[who.key] ? <CardRow card={people[who.key]} /> : <p className="mt-1 font-semibold">{nameOfRecord(who)}</p>)}
      {told.length > 0 && <dl className="mt-1.5 space-y-1">{told.map(([field, v]) => <div key={field} className="[overflow-wrap:anywhere]"><dt className="inline text-soft">{fieldName(field)}: </dt><dd className={`inline ${said.action === 'deleted' ? '' : 'font-medium'}`}><Long>{value(field, v)}</Long></dd></div>)}</dl>}
    </>
  )
}

const DONE: Record<string, string> = { accept: 'hub.review.accepted', draft: 'hub.review.accepted', refuse: 'hub.review.refused', live: 'hub.review.refused' }
/** A change with what it says; `children` is what can be done about it. */
export function ChangeItem({ said, about, people, author, blockedBy, why, children }: {
  said: Said
  /** The key of the record it stands under. */
  about: string
  people: Record<string, Card>
  /** Whose the proposed value is, where there are others too. */
  author?: string
  blockedBy?: Said | null
  /** Why the hub did not take it. */
  why?: string | null
  children?: ReactNode
}) {
  const t = useOwnT(), { fieldName, kindName, value, nameOfRecord } = useWords()
  const { action, field, conflict, decision } = said, own = said.record.key === about
  const what = own && field ? fieldName(field) : [own ? t(`hub.change.${said.kind}`) : kindName(said.record, about), field ? [nameOfRecord(said.record), fieldName(field)].filter(Boolean).join(', ') : null].filter(Boolean).join(': ')
  const by = !conflict || !said.live_by ? null : said.live_by.direct ? t('hub.review.byAdmin') : said.live_by.names?.length ? t('hub.review.by', { name: said.live_by.names.join(', ') }) : null
  return (
    <li data-change={said.id} data-blocked={blockedBy ? '' : undefined} className="bg-sheet p-4 wide:flex wide:flex-wrap wide:items-start wide:gap-x-6 wide:gap-y-3 wide:px-5">
      <div className="min-w-0 flex-1 wide:basis-80">
        <h3 className="flex flex-wrap items-center gap-2 font-medium"><span className="min-w-0 [overflow-wrap:anywhere]">{what}</span>
          {action === 'deleted' && <Tag tone="danger" icon="trash">{t('hub.change.isDeleted')}</Tag>}{action === 'new' && <Tag icon="plus">{t('hub.change.isNew')}</Tag>}{action === 'restored' && <Tag icon="refresh">{t('hub.change.isBack')}</Tag>}
        </h3>
        {conflict && <p className="mt-2 flex items-start gap-2 rounded-md bg-raised px-3 py-2"><Icon name="warning" className="mt-1 size-4 shrink-0" /><span>{t(action === 'restored' ? 'hub.review.goneSince' : action === 'deleted' ? 'hub.review.changedSince' : 'hub.review.conflict')}{action === 'restored' && said.live_by ? ` ${said.live_by.direct ? t('hub.review.goneByAdmin') : t('hub.review.goneBy', { name: (said.live_by.names ?? []).join(', ') })}` : ''}</span></p>}
        {field ? <Values sides={[
          ...conflict ? [{ label: t('hub.review.wasThen'), value: value(field, said.before) }] : [],
          { label: t(conflict ? 'hub.review.isLive' : 'hub.review.before'), value: value(field, conflict ? said.live : said.before), bright: conflict, by },
          { label: t('hub.review.after'), value: value(field, said.after), bright: true, by: conflict && author ? t('hub.review.by', { name: author }) : null },
        ]} /> : <Whole said={said} about={about} people={people} />}
        <Along said={said} about={said.record.key} />
        {blockedBy && <p className="mt-2 flex items-start gap-2 text-soft"><Icon name="warning" className="mt-1 size-4 shrink-0" />{t('hub.review.blocked', { name: `${kindName(blockedBy.record)}: ${nameOfRecord(blockedBy.record)}` })}</p>}
        {why && <p role="alert" className="mt-2 text-red-300">{why}</p>}
        {decision != null && <p className="mt-2 flex items-center gap-1.5 text-soft"><Icon name={typeof decision === 'string' && DONE[decision] === 'hub.review.refused' ? 'close' : 'check'} className="size-4" />{typeof decision === 'string' ? t(DONE[decision]) : t('hub.review.tookOther', { value: decision.value || t('hub.change.empty') })}</p>}
      </div>
      {children}
    </li>
  )
}

/** Accept or refuse, as two buttons of which one stays pressed. For a conflict each says what stands afterwards. */
export function Decide({ said, choice, choose }: { said: Said; choice: Choice | undefined; choose: (c: Choice | null) => void }) {
  const t = useOwnT(), { conflict, action } = said, [writes, setWrites] = useState(typeof choice === 'object')
  const yes: Choice = conflict ? 'draft' : 'accept', no: Choice = conflict ? 'live' : 'refuse'
  const words = !conflict ? ['hub.review.accept', 'hub.review.refuse'] : action === 'restored' ? ['hub.review.bringBack', 'hub.review.staysGone'] : action === 'deleted' ? ['hub.review.delete', 'hub.review.keep'] : ['hub.review.takeTheirs', 'hub.review.keepLive']
  const pick = (c: Choice) => { setWrites(false); choose(choice === c ? null : c) }
  // Only words can be written anew; a day of a photo, a portrait or a source is one of the two.
  const open = conflict && action === 'changed' && WRITABLE.has(said.field ?? '')
    && ![said.before, said.live, said.after].some(v => isPositions(said.field ?? '', v))        // one text cannot say several occupations
  const about = `${said.record.kind}-${said.id}`
  return (
    <div className={`mt-3 buttons wide:mt-0 wide:shrink-0 ${conflict ? 'flex-col wide:w-56 *:flex-none' : ''}`} role="group" data-open={choice == null || undefined} aria-label={t('hub.review.decision')}>
      <Button size="md" icon="check" data-yes className="flex-1 scroll-my-28" active={choice === yes} onClick={() => pick(yes)}>{t(words[0])}</Button>
      <Button size="md" icon="close" data-no className="flex-1 scroll-my-28" active={choice === no} onClick={() => pick(no)}>{t(words[1])}</Button>
      {open && (writes
        ? <label className="block"><span className="mb-1 block text-sm text-soft">{t('hub.review.otherValue')}</span><input id={about} autoFocus maxLength={300} defaultValue={typeof choice === 'object' ? choice.value : ''} onChange={e => { const text = e.target.value.trim(); choose(text ? { value: text } : null) }} className="h-control w-full min-w-0 rounded-lg border border-edge bg-raised px-2.5 focus:outline-2 focus:-outline-offset-1 focus:outline-focus" /></label>
        : <Button size="md" icon="edit" variant="quiet" className="scroll-my-28" onClick={() => { setWrites(true); choose(null) }}>{t('hub.review.other')}</Button>)}
    </div>
  )
}
const WRITABLE = new Set(['last_name', 'first_name', 'middle_name', 'nickname', 'title', 'birth_place', 'death_place', 'christening_place', 'burial_place', 'occupation', 'religion', 'nationality', 'education', 'cause_of_death', 'marriage_place', 'divorce_place', 'place', 'caption', 'author', 'publisher', 'location'])
