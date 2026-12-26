/** The share profiles, one row each. The whole row opens the profile. */
import { useQuery } from '@tanstack/react-query'
import { api } from '../api'
import { formatPartialDate, useDateLocale, useT } from '../SettingsContext'
import { Icon, Skeleton } from '../ui'
import { FOCUS } from '../ui/Button'
import { useCount } from './ShareParts'
import type { ShareProfile } from '../types'

export default function ShareProfiles({ profiles, sent, disabled, onOpen }: {
  profiles: ShareProfile[]
  /** When it was last sent, in words, where that is not the last ZIP. */
  sent?: (profile: ShareProfile) => string | null
  disabled?: boolean
  onOpen: (profile: ShareProfile) => void
}) {
  return (
    <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-sheet">
      {profiles.map(p => <Row key={p.id} profile={p} sent={sent?.(p)} disabled={disabled} onOpen={() => onOpen(p)} />)}
    </ul>
  )
}

function Row({ profile: p, sent, disabled, onOpen }: { profile: ShareProfile; sent?: string | null; disabled?: boolean; onOpen: () => void }) {
  const t = useT()
  const locale = useDateLocale()
  const count = useCount()
  // The same question the profile asks when it opens, so its numbers are there at once.
  const { data, error } = useQuery({
    queryKey: ['share-preview', p.id, p.updated_at], queryFn: () => api.share.preview(p.rules, p.options, p.id), retry: false, staleTime: 0,
  })
  const waiting = data ? data.waiting.images + data.waiting.documents : 0
  return (
    <li>
      <button type="button" onClick={onOpen} disabled={disabled}
        className={`flex w-full items-center gap-4 px-5 py-4 text-left transition-colors hover:bg-veil/8 disabled:opacity-45 ${FOCUS} focus-visible:-outline-offset-2`}>
        <span className="flex min-w-0 flex-1 flex-col gap-x-4 sm:flex-row sm:items-center">
          <span className="min-w-0 flex-1">
          <span className="block text-base font-semibold text-ink break-words">{p.name}</span>
          <span className="mt-0.5 block text-sm text-soft">
            {data ? `${count('persons', data.counts.persons)} · ${count('images', data.counts.images)}`
              : error ? <span className="text-red-300">{t('share.failed')}</span> : <Skeleton className="mt-1 h-3.5 w-40" />}
          </span>
        </span>
        <span className="shrink-0 text-sm text-soft sm:text-right">
          {waiting > 0 && <span className="block font-medium text-amber-300">{t('share.waitingFor', { n: waiting.toLocaleString(locale) })}</span>}
          {sent ?? (p.last_exported_at ? t('share.lastSent', { date: formatPartialDate(p.last_exported_at.slice(0, 10), locale) }) : t('share.neverSent'))}
        </span>
        </span>
        <Icon name="chevron-right" className="size-4 shrink-0 text-soft" />
      </button>
    </li>
  )
}
