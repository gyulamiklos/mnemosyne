import { useState } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { api } from '../api'
import { useT } from '../SettingsContext'
import type { useFamilyContext } from '../familyContext'
import type { PersonFull } from '../types'
import { PersonFilterCombobox } from './PersonSelect'
import LockIcon from './LockIcon'

const PAGE = 60

/** Tick single photos by thumbnail. The chosen ones stay in view above the search. */
export default function PhotoPicker({ ids, persons, familyMap, onChange }: {
  ids: number[]
  persons: PersonFull[]
  familyMap: ReturnType<typeof useFamilyContext>
  onChange: (ids: number[]) => void
}) {
  const t = useT()
  const [open, setOpen] = useState(ids.length === 0)
  const [search, setSearch] = useState('')
  const [personId, setPersonId] = useState<number | null>(null)
  const [page, setPage] = useState(1)
  const chosen = new Set(ids)

  const { data, isLoading } = useQuery({
    queryKey: ['images', 'share-picker', page, search, personId],
    queryFn: () => api.images.list(page, PAGE, 'all', search, 'exif_date_desc', personId != null ? [personId] : []),
    enabled: open,
    placeholderData: keepPreviousData,
  })
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / PAGE))

  function toggle(id: number) {
    onChange(chosen.has(id) ? ids.filter(x => x !== id) : [...ids, id])
  }

  return (
    <div className="w-full flex flex-col gap-1.5">
      <button onClick={() => setOpen(o => !o)}
        className="self-start text-[11px] text-brand-300 hover:text-brand-200 transition-colors">
        {t('share.recordsChosen', { n: ids.length })} {open ? '▴' : '▾'}
      </button>
      {ids.length > 0 && (
        <div className="flex flex-wrap gap-1 max-h-28 overflow-y-auto">
          {ids.map(id => (
            <button key={id} onClick={() => toggle(id)} title={t('share.unpickPhoto')}
              className="relative w-12 h-12 rounded-md overflow-hidden bg-zinc-800 border border-brand-500/60 group">
              <img src={api.imageViewUrl(id, 200)} alt="" loading="lazy" className="w-full h-full object-cover" />
              <span className="absolute inset-0 hidden group-hover:flex items-center justify-center bg-black/60 text-white text-xs">✕</span>
            </button>
          ))}
        </div>
      )}
      {open && (
        <div className="rounded-lg border border-zinc-800 bg-zinc-950/60 p-2 flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <input
              value={search} onChange={e => { setSearch(e.target.value); setPage(1) }}
              placeholder={t('images.searchPlaceholder')}
              className="flex-1 bg-zinc-800 border border-zinc-700 rounded-lg px-2 py-1.5 text-[11px] text-zinc-100 placeholder-zinc-500 outline-none focus:border-brand-400"
            />
            <PersonFilterCombobox persons={persons} familyMap={familyMap} value={personId}
              onChange={id => { setPersonId(id); setPage(1) }} />
          </div>
          {isLoading && <p className="text-[11px] text-zinc-500">{t('common.loading')}</p>}
          {data && data.items.length === 0 && <p className="text-[11px] text-zinc-600 italic">{t('docs.noResults')}</p>}
          <div className="grid grid-cols-6 gap-1.5 max-h-64 overflow-y-auto">
            {(data?.items ?? []).map(img => (
              <button key={img.id} onClick={() => toggle(img.id)} title={img.filename}
                aria-pressed={chosen.has(img.id)}
                className={`relative aspect-square rounded-md overflow-hidden bg-zinc-800 border-2 transition-colors ${
                  chosen.has(img.id) ? 'border-brand-400' : 'border-transparent hover:border-zinc-500'}`}>
                <img src={api.imageViewUrl(img.id, 200)} alt="" loading="lazy" className="w-full h-full object-cover" />
                {chosen.has(img.id) && (
                  <span className="absolute top-0.5 right-0.5 w-4 h-4 rounded bg-brand-500 text-white text-[10px] leading-4">✓</span>
                )}
                {img.is_private && (
                  <span className="absolute top-0.5 left-0.5 p-0.5 rounded on-photo bg-black/60 text-amber-400" title={t('images.private')}>
                    <LockIcon className="w-3 h-3" />
                  </span>
                )}
              </button>
            ))}
          </div>
          {pages > 1 && (
            <div className="flex items-center justify-center gap-3 text-[11px] text-zinc-400">
              <button disabled={page <= 1} onClick={() => setPage(p => p - 1)} className="px-2 disabled:opacity-30 hover:text-zinc-100">‹</button>
              <span className="tabular-nums">{page} / {pages}</span>
              <button disabled={page >= pages} onClick={() => setPage(p => p + 1)} className="px-2 disabled:opacity-30 hover:text-zinc-100">›</button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
