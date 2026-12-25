import { useState } from 'react'
import { Button, EmptyState, Field, Input, SearchField } from '../../src/ui'
import { emptyEvent } from '../model/changes'
import type { Person } from '../model/family'
import { sortPeople, useDraft, useEditing, useFamily, useFamilyOf, useNameOf, useSession } from '../model/store'
import { useEditForm } from '../parts/changes'
import { StoryText, useDate, yearsOf } from '../parts/people'
import { DATA, PhotoRows, Portrait } from '../parts/pictures'
import { Sheet } from '../../src/hub/Sheet'
import { href, useOverlay, useRoute } from '../../src/hub/route'
import { useText } from '../texts'
import { Page, PersonRow, Section } from './bits'

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

export function People() {
  const t = useText()
  const index = useFamily()
  const [query, setQuery] = useState('')
  const people = sortPeople(index, index.family.persons.filter(p => fold(`${p.name} ${p.nickname ?? ''}`).includes(fold(query.trim()))))
  return (
    <Page title={t('nav.people')} about={t('people.n', { n: index.family.persons.length })}>
      <SearchField size="md" label={t('person.filter')} value={query} onChange={setQuery} className="mb-3" />
      {!people.length && <EmptyState icon="people" title={t('person.noMatch')} />}
      <ul className="gap-x-8 wide:columns-2">{people.map(p => <li key={p.id} className="break-inside-avoid border-b border-line"><PersonRow person={p} /></li>)}</ul>
    </Page>
  )
}

export function PersonPage() {
  const { id } = useRoute()
  const index = useFamily(), t = useText()
  const person = index.person.get(Number(id))
  if (!person) return <EmptyState icon="people" title={t('notFound')} hint={t('notFoundHint')} action={<a className="text-link underline" href={href('people')}>{t('nav.people')}</a>} />
  return <div className="mx-auto max-w-3xl wide:py-6"><PersonBody key={person.id} person={person} /></div>
}

/** Everything about somebody: the page, and in the tree the sheet. */
export function PersonBody({ person, inSheet }: { person: Person; inSheet?: boolean }) {
  const t = useText(), date = useDate(), nameOf = useNameOf()
  const index = useFamily()
  const { role } = useSession(), { touches } = useDraft()
  const edit = useOverlay('edit')
  const family = useFamilyOf(person.id)
  const photos = index.photosOf.get(person.id) ?? [], stories = index.storiesOf.get(person.id) ?? [], events = index.eventsOf.get(person.id) ?? [], documents = index.documentsOf.get(person.id) ?? []
  const facts = ([['birth_date', date(person.birth_date ?? (person.birth_year ? String(person.birth_year) : null))], ['birth_place', person.birth_place], ['death_date', date(person.death_date ?? (person.death_year ? String(person.death_year) : null))], ['death_place', person.death_place], ['nickname', person.nickname], ['occupation', person.occupation], ['religion', person.religion], ['education', person.education]] as const).filter(([, v]) => v)
  const relatives = [['parents', family.parents], ['spouses', family.spouses], ['children', family.children], ['siblings', family.siblings]] as const
  return (
    <article className="px-5 pt-3 pb-8">
      <header className="flex items-center gap-4 pr-12">
        <Portrait person={person} large className={`shrink-0 rounded-xl ${inSheet ? 'size-20' : 'size-28'}`} />
        <div className="min-w-0"><h1 className="font-title text-xl font-semibold leading-tight">{nameOf(person)}</h1><p className="mt-1 text-soft tabular-nums">{yearsOf(person)}</p></div>
      </header>
      <div className="mt-4 flex flex-wrap gap-2">
        {inSheet ? <a href={href('person', person.id)} className="inline-flex h-control items-center rounded-lg bg-action px-3.5 text-sm font-medium text-on-action">{t('person.open')}</a> : null}
        <a href={href('tree', person.id)} className="inline-flex h-control items-center rounded-lg border border-line bg-raised px-3.5 text-sm font-medium">{t(inSheet ? 'tree.root' : 'person.inTree')}</a>
        <Button size="md" icon="edit" onClick={() => edit.open(`person:${person.id}`)}>{t(role === 'viewer' ? 'person.correct' : 'edit')}</Button>
      </div>
      <div className="mt-6">
        <Section title={t('person.life')}>
          {!facts.length && <p className="text-soft">{t('person.none')}</p>}
          <dl>{facts.map(([f, v]) => <div key={f} className="flex flex-wrap gap-x-4 border-b border-line py-2"><dt className="w-36 shrink-0 text-soft">{t(`field.${f}`)}</dt><dd className="min-w-0 flex-1 basis-40">{v}{touches('person', person.id, f) && <span className="ml-2 text-sm text-link">{t('person.changed')}</span>}</dd></div>)}</dl>
        </Section>
        <Section title={t('person.family')}>
          {relatives.map(([kind, people]) => people.length > 0 && <div key={kind} className="mb-3"><h3 className="text-sm text-soft">{t(`person.${kind}`)}</h3>{people.map(p => <PersonRow key={p.id} person={p} />)}</div>)}
        </Section>
        <Section title={t('person.photos')}>{photos.length ? <PhotoRows photos={photos} list={`person:${person.id}`} row={120} gap={4} max={inSheet ? 6 : undefined} /> : <p className="text-soft">{t('person.noPhotos')}</p>}</Section>
        <Section title={t('person.stories')} action={<Button size="sm" icon="plus" onClick={() => edit.open(`story:${person.id}`)}>{t('person.addStory')}</Button>}>
          {!stories.length && <p className="text-soft">{t('person.noStories')}</p>}
          {stories.map(s => <div key={s.id} className="mb-4"><h3 className="font-semibold">{s.title}</h3><StoryText text={s.content} /></div>)}
        </Section>
        {events.length > 0 && <Section title={t('person.events')}>{events.map(e => <a key={e.id} href={href('event', e.id)} className="block min-h-11 py-2 hover:underline"><span className="block font-medium">{e.title}</span><span className="block text-sm text-soft">{date(e.date)}</span></a>)}</Section>}
        {documents.length > 0 && <Section title={t('person.documents')}>{documents.map(d => (
          <div key={d.id} className="border-b border-line py-3">
            <h3 className="font-medium">{d.title}</h3><p className="text-sm text-soft">{date(d.date)}</p>
            {d.file && d.mime_type.startsWith('image/') && <a href={DATA + d.file} target="_blank" rel="noreferrer" className="mt-2 inline-block"><img src={DATA + d.file} alt={d.title} loading="lazy" className="h-40 rounded" /></a>}
            {d.description && !d.is_text && <StoryText text={d.description} className="mt-1 text-sm" />}
          </div>
        ))}</Section>}
      </div>
    </article>
  )
}

/** The form over the page. `target`: `person:40`, `event:14`, or `story:40` for a new story about somebody. */
export function EditSheet({ target, onClose }: { target: string; onClose: () => void }) {
  return target.startsWith('story:') ? <StoryForm person={Number(target.slice(6))} onClose={onClose} /> : <FieldsForm target={target} onClose={onClose} />
}

export function useSaveText() {
  const t = useText(), { mode } = useEditing()
  return { hint: t(`edit.${mode}`), button: mode === 'live' ? t('save') : mode === 'draft' ? t('edit.toDraft') : t('edit.send') }
}

function FieldsForm({ target, onClose }: { target: string; onClose: () => void }) {
  const t = useText(), nameOf = useNameOf(), text = useSaveText()
  const index = useFamily()
  const form = useEditForm(target)
  const title = form.kind === 'person' ? nameOf(index.person.get(form.id)) : (index.event.get(form.id) ?? emptyEvent(0, {})).title
  const save = () => { if (form.save()) onClose() }
  return (
    <Sheet title={title} onClose={onClose} footer={<><Button size="md" variant="quiet" onClick={onClose}>{t('cancel')}</Button><Button size="md" variant="primary" onClick={save}>{text.button}</Button></>}>
      <form className="grid gap-4 px-5 pb-6 wide:grid-cols-2" onSubmit={e => { e.preventDefault(); save() }}>
        <p className="text-sm text-soft wide:col-span-2">{text.hint}</p>
        {form.fields.map((f, i) => (
          <Field key={f.name} label={f.label} hint={f.isDate ? t('date.hint') : undefined} error={f.error} className={f.long ? 'wide:col-span-2' : ''}>
            {ids => f.long
              ? <textarea {...ids} rows={4} value={f.value} onChange={e => f.set(e.target.value)} className="w-full rounded-lg border border-edge bg-raised px-2.5 py-2" />
              : <Input {...ids} data-field={f.name} data-autofocus={i === 0 || undefined} value={f.value} onChange={e => f.set(e.target.value)} />}
          </Field>
        ))}
        <button type="submit" className="hidden" />
      </form>
    </Sheet>
  )
}

function StoryForm({ person, onClose }: { person: number; onClose: () => void }) {
  const t = useText(), text = useSaveText()
  const { keep, newId } = useEditing()
  const [title, setTitle] = useState(''), [content, setContent] = useState('')
  const save = () => {
    const id = newId()
    keep([{ op: 'new', kind: 'story', on: person, add: { person_notes: [{ id, person_id: person, title: title.trim() || t('person.stories'), content: content.trim() }] } }])
    onClose()
  }
  return (
    <Sheet title={t('person.addStory')} onClose={onClose} footer={<><Button size="md" variant="quiet" onClick={onClose}>{t('cancel')}</Button><Button size="md" variant="primary" disabled={!content.trim()} onClick={save}>{text.button}</Button></>}>
      <div className="space-y-4 px-5 pb-6">
        <p className="text-sm text-soft">{text.hint}</p>
        <Field label={t('person.storyTitle')} optional={t('optional')}>{ids => <Input {...ids} data-autofocus value={title} onChange={e => setTitle(e.target.value)} />}</Field>
        <Field label={t('person.storyText')}>{ids => <textarea {...ids} rows={6} value={content} onChange={e => setContent(e.target.value)} className="w-full rounded-lg border border-edge bg-raised px-2.5 py-2" />}</Field>
      </div>
    </Sheet>
  )
}
