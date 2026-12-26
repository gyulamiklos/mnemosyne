import { useQuery } from '@tanstack/react-query'
import { api } from './api'
import { displayPersonName, formatPartialDate, useDateLocale, useSettings, useT } from './SettingsContext'
import { EVENT_TYPE_OPTIONS } from './components/EventTimeline'
import { plainMarkdown, plainMentions } from './markdown'
import type { PersonDocument, PersonEvent, PersonFull } from './types'

export type RecordKind = 'documents' | 'events' | 'notes'
export interface RecordOption { id: number; label: string; hint: string }

/** The project's documents, events or notes as pickable rows, loaded only when asked for. */
export function useRecordOptions(
  kind: RecordKind | undefined, persons: PersonFull[],
): { loading: boolean; rows: RecordOption[] } {
  const { nameOrder } = useSettings()
  const t = useT()
  const locale = useDateLocale()
  const when = (r: { date?: string | null; year?: number | null }) => r.date ? formatPartialDate(r.date, locale) : r.year ? String(r.year) : ''
  const docs = useQuery({
    queryKey: ['docs-all'], queryFn: api.documents.listAll,
    enabled: kind === 'documents',
  })
  const events = useQuery({
    queryKey: ['events'], queryFn: () => api.events.list(),
    enabled: kind === 'events',
  })
  const notes = useQuery({
    queryKey: ['notes-all'], queryFn: api.notes.listAll,
    enabled: kind === 'notes',
  })
  if (kind === 'documents') {
    return {
      loading: docs.isLoading,
      rows: (docs.data ?? []).map((d: PersonDocument) => ({
        id: d.id,
        // A stored title holds mention markup, so it is never printed raw.
        label: plainMentions(d.title || '') || d.filename,
        hint: [d.doc_type, when(d)]
          .filter(Boolean).join(' · '),
      })),
    }
  }
  if (kind === 'events') {
    return {
      loading: events.isLoading,
      rows: (events.data ?? []).map((e: PersonEvent) => ({
        id: e.id,
        label: plainMentions(e.title || ''),
        hint: [e.event_type !== 'custom' && t(EVENT_TYPE_OPTIONS.find(o => o.value === e.event_type)?.key ?? 'timeline.typeCustom'), when(e), e.place]
          .filter(Boolean).join(' · '),
      })),
    }
  }
  if (kind === 'notes') {
    const byId = new Map(persons.map(p => [p.id, p]))
    return {
      loading: notes.isLoading,
      rows: (notes.data ?? []).map(n => {
        const about = byId.get(n.person_id)
        return {
          id: n.id,
          label: plainMentions(n.title || '') || plainMarkdown(n.content).slice(0, 80),
          hint: about ? displayPersonName(about, nameOrder) : '',
        }
      }),
    }
  }
  return { loading: false, rows: [] }
}
