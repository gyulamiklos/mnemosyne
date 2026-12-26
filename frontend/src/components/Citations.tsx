/**
 * The sources of one fact, under the fact: a pill that opens into the list and the picker. Used where
 * a person is read, and there every change is written at once; and in the person editor, where it is a
 * draft until Save. The caller decides that with `onAdd` and `onRemove`.
 */
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useAbilities } from '../abilities'
import { api } from '../api'
import { docTypeLabel } from '../docTypes'
import { plainMentions } from '../markdown'
import { useT } from '../SettingsContext'
import type { Citation, PersonDocument, Source } from '../types'
import { Button, IconButton, Input, SearchField, Segmented } from '../ui'

/** What was picked: a source of the library, or any document, which becomes one when it is stored. */
export interface NewCitation { source?: Source; document?: PersonDocument; detail: string }

/** `promote-to-source` gives a document that is in the library already its old source, so nothing doubles. */
export async function storeCitation(personId: number, fact: string, { source, document, detail }: NewCitation, relationId?: number) {
  const from = source ?? await api.documents.promoteToSource(document!.id, document!.title || document!.filename)
  return api.citations.add(personId, { source_id: from.id, fact, relation_id: relationId, detail: detail.trim() || undefined })
}

/** One that is not stored yet, in the shape of the others. */
export const draftCitation = (id: number, personId: number, fact: string, { source, document, detail }: NewCitation): Citation => ({
  id, fact, detail, person_id: personId, relation_id: null, notes: null, source_id: source?.id ?? 0,
  source_title: source?.title ?? plainMentions(document!.title || document!.filename), source_type: source?.source_type ?? null,
  source_document_id: source ? source.document_id : document!.id, source_year: source ? source.year : document!.year, source_author: source?.author ?? null,
})

const TYPES = ['register', 'census', 'book', 'audio', 'website', 'oral', 'other']

export const BookIcon = () => (
  <svg className="w-3 h-3 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
    <path strokeLinecap="round" strokeLinejoin="round" d="M12 6.042A8.967 8.967 0 006 3.75c-1.052 0-2.062.18-3 .512v14.25A8.987 8.987 0 016 18c2.305 0 4.408.867 6 2.292m0-14.25a8.966 8.966 0 016-2.292c1.052 0 2.062.18 3 .512v14.25A8.987 8.987 0 0018 18a8.967 8.967 0 00-6 2.292m0-14.25v14.25" />
  </svg>
)

export function CitationsInline({ citations, sources, onAdd, onRemove, onDetail }: {
  citations: Citation[]
  sources: Source[]
  onAdd: (added: NewCitation) => void | Promise<unknown>
  onRemove: (id: number) => void | Promise<unknown>
  /** For a draft: what is picked is in the list at once, and its page is written there. Such a one has a negative id. */
  onDetail?: (id: number, detail: string) => void
}) {
  const t = useT(), { edit: canEdit } = useAbilities()
  const [expanded, setExpanded] = useState(false), [adding, setAdding] = useState(false)
  const [picked, setPicked] = useState<NewCitation | null>(null), [detail, setDetail] = useState('')
  const [from, setFrom] = useState<'source' | 'document'>('source'), [search, setSearch] = useState('')
  const [saving, setSaving] = useState(false), [error, setError] = useState<string | null>(null)

  const { data: allDocs = [] } = useQuery<PersonDocument[]>({
    queryKey: ['docs-all'], queryFn: api.documents.listAll, enabled: adding && from === 'document', staleTime: 60_000,
  })

  const count = citations.length
  if (!canEdit && count === 0) return null

  const typeOf = (type: string | null) => type && (TYPES.includes(type) ? t(`sourceType.${type}`) : type)
  const stopAdding = () => { setAdding(false); setPicked(null); setSearch(''); setDetail(''); setError(null); setFrom('source') }
  async function attempt(work: () => void | Promise<unknown>) {
    setSaving(true); setError(null)
    try { await work(); return true }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); return false }
    finally { setSaving(false) }
  }
  async function pick(one: NewCitation) {
    if (!onDetail) { setPicked(one); return }
    await onAdd(one)
    stopAdding()
  }
  const add = async () => { if (picked && await attempt(() => onAdd({ ...picked, detail }))) stopAdding() }

  if (!expanded) return (
    <div className="cite mt-1">
      <button type="button" data-cited={count > 0 || undefined} onClick={() => { setExpanded(true); if (count === 0) setAdding(true) }}
        className={`inline-flex items-center gap-1 text-xs font-medium rounded-full px-2 py-0.5 border transition-colors ${
          count > 0 ? 'border-amber-700/60 text-amber-400 bg-amber-900/20 hover:bg-amber-900/40' : 'border-line text-soft hover:border-edge hover:text-ink'}`}>
        <BookIcon />
        {count > 1 ? t('person.citeSrcCountPlural', { n: count }) : count ? t('person.citeSrcCount', { n: count }) : t('person.citeSrc')}
      </button>
    </div>
  )

  const words = search.trim().toLowerCase()
  const rows: { id: number; title: string; about: string; one: NewCitation }[] = from === 'source'
    ? sources.map(s => ({ id: s.id, title: s.title, about: [typeOf(s.source_type), s.year, s.author].filter(Boolean).join(' · '), one: { source: s, detail: '' } }))
    : allDocs.map(d => ({ id: d.id, title: plainMentions(d.title || d.filename), about: [docTypeLabel(t, d.doc_type, undefined), d.year].filter(Boolean).join(' · '), one: { document: d, detail: '' } }))
  const found = rows.filter(r => r.title.toLowerCase().includes(words)).slice(0, 40)

  return (
    <div className="cite mt-1">
      <div className="rounded-lg border border-line">
        <div className="flex items-center justify-between pl-3 pr-1 py-0.5 border-b border-line">
          <span className="text-xs font-semibold text-soft">{t('person.sources')}</span>
          <IconButton icon="close" label={t('common.close')} onClick={() => { setExpanded(false); stopAdding() }} />
        </div>
        <div className="p-3 space-y-3">
          {count === 0 && !adding && <p className="text-xs text-soft">{t('person.noSources')}</p>}
          {citations.map(c => (
            <div key={c.id} className="flex items-start gap-2">
              <div className="min-w-0 flex-1 space-y-0.5">
                {c.source_document_id != null
                  ? <a href={api.documents.fileUrl(c.source_document_id)} target="_blank" rel="noreferrer" title={t('person.viewDocument')}
                      className="block text-xs font-medium text-amber-300 underline underline-offset-2 break-words hover:text-amber-200">{c.source_title}</a>
                  : <p className="text-xs font-medium text-amber-300 break-words">{c.source_title}</p>}
                <p className="text-xs text-soft">{[typeOf(c.source_type), c.source_year, c.source_author].filter(Boolean).join(' · ')}</p>
                {onDetail && c.id < 0
                  ? <Input value={c.detail ?? ''} aria-label={t('person.citationPh')} placeholder={t('person.citationPh')} onChange={e => onDetail(c.id, e.target.value)} />
                  : c.detail && <p className="text-xs text-soft">{t('person.sourcePagePrefix')} {c.detail}</p>}
              </div>
              {canEdit && <IconButton icon="close" label={t('person.removeCitation')} disabled={saving} onClick={() => attempt(() => onRemove(c.id))} />}
            </div>
          ))}
          {error && <p role="alert" className="text-xs text-red-300">{error}</p>}

          {canEdit && !adding && <Button variant="quiet" className="-ml-2" onClick={() => setAdding(true)}>{t('person.addCitation')}</Button>}
          {canEdit && adding && (
            <div className="space-y-2">
              {picked ? (
                <>
                  <div className="flex items-center gap-2 text-amber-300">
                    <BookIcon /><span className="min-w-0 flex-1 truncate text-xs">{picked.source?.title ?? plainMentions(picked.document!.title || picked.document!.filename)}</span>
                    <IconButton icon="close" label={t('person.changeSource')} onClick={() => setPicked(null)} />
                  </div>
                  <Input value={detail} aria-label={t('person.citationPh')} placeholder={t('person.citationPh')} onChange={e => setDetail(e.target.value)} />
                </>
              ) : (
                <>
                  <Segmented label={t('person.sources')} value={from} onChange={v => { setFrom(v); setSearch('') }}
                    options={[{ value: 'source', label: t('person.fromSources') }, { value: 'document', label: t('person.fromDocuments') }]} />
                  <SearchField label={t('docs.search')} value={search} onChange={setSearch} />
                  <div className="max-h-48 overflow-y-auto rounded-lg border border-line" data-cite-rows>
                    {found.length === 0 && <p className="px-3 py-2 text-xs text-soft">{from === 'source' && sources.length === 0 ? t('person.noSourcesLibHint') : t('docs.noResults')}</p>}
                    {found.map(r => (
                      <button key={r.id} type="button" onClick={() => pick(r.one)} className="block w-full px-3 py-2 text-left transition-colors hover:bg-raised focus-visible:bg-raised">
                        <span className="block truncate text-xs text-ink">{r.title}</span>
                        <span className="block truncate text-xs text-soft">{r.about}</span>
                      </button>
                    ))}
                  </div>
                </>
              )}
              <div className="flex gap-2">
                {!onDetail && <Button disabled={!picked} busy={saving} onClick={add}>{t('person.save')}</Button>}
                <Button variant="quiet" onClick={() => { stopAdding(); if (count === 0) setExpanded(false) }}>{t('person.cancel')}</Button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
