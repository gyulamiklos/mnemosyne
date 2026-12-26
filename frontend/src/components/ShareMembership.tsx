/**
 * A word on one object: always, by the rules, or never, and what follows from it with the reason.
 * The reasons come from `backend/share_decide.py`; here they only get their words.
 */
import { useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../api'
import type { ShareButtonProps } from '../abilities'
import { useT } from '../SettingsContext'
import { Button, IconButton, Popover, Segmented, Skeleton } from '../ui'
import { useNameOf } from './PersonSelect'
import type { ShareBefore, ShareItem, ShareKind, ShareStay } from '../types'

/** What a standing answer is called. */
export function useStayName() {
  const t = useT()
  const nameOf = useNameOf()
  const { data: choices } = useQuery({ queryKey: ['share-stay-choices'], queryFn: api.share.stayChoices })
  return (entry: ShareStay): string => {
    if (entry.by === 'folder') {
      const root = choices?.folders.find(f => f.root === entry.root)?.name
      return [root, entry.path].filter(Boolean).join(' / ')
    }
    if (entry.by === 'period') return entry.from === entry.to ? `${entry.from}` : `${entry.from ?? ''}–${entry.to ?? ''}`
    if (entry.by === 'place') return entry.value
    const id = Object.entries(choices?.people ?? {}).find(([, stable]) => stable === entry.person)?.[0]
    return (id && nameOf({ person_id: Number(id) })) || '?'
  }
}

export function useReason() {
  const t = useT()
  const nameOf = useNameOf()
  const stayName = useStayName()
  return (kind: ShareKind, item: Omit<ShareItem, 'set'>): string => {
    const { reason, ref } = item
    const name = (id: number) => nameOf({ person_id: id }) ?? `#${id}`
    if (reason === 'event' || reason === 'document') return t(`share.why.${reason}`, { name: item.ref_label || t('share.untitledRecord') })
    if (ref && 'by' in ref) return t(`share.why.${reason}`, { name: stayName(ref) })
    if (reason === 'outsider' && Array.isArray(ref)) return t('share.why.outsider', { name: ref.map(name).join(', ') })
    if (reason === 'person' && ref && 'id' in ref) return t(kind === 'images' ? 'share.why.onIt' : 'share.why.belongs', { name: name(ref.id) })
    if (reason === 'nobody') return t(`share.why.nobody.${kind}`)
    if (reason === 'rule') return t(`share.why.rule.${item.answer}`)
    return t(`share.why.${reason}`)
  }
}

export default function ShareMembership({ kind, item, busy, onSet }: {
  kind: ShareKind
  item: ShareItem
  busy?: boolean
  onSet: (answer: ShareItem['set']) => void
}) {
  const t = useT()
  const reason = useReason()
  // A private object goes to nobody, so there is nothing to choose.
  const fixed = item.reason === 'private' || item.reason === 'placeholder'
  return (
    <section className="flex flex-col gap-3">
      <div>
        <h3 className="text-base font-semibold text-ink">{t(`share.item.${item.answer}`)}</h3>
        <p className="mt-0.5 text-sm text-soft">{reason(kind, item)}</p>
      </div>
      {!fixed && (
        <Segmented size="md" label={t('share.item.choice')} value={item.set} onChange={onSet} disabled={busy} className="self-start"
          options={[
            // A note is nothing without the person it is about, so it cannot be sent on its own.
            ...(kind === 'notes' ? [] : [{ value: 'always' as const, label: t('share.set.always') }]),
            { value: 'rules', label: t('share.set.rules') },
            { value: 'never', label: t('share.set.never') },
          ]} />
      )}
    </section>
  )
}

/**
 * *Sharing* on a photo, a document, an event or a person, and on many that are ticked: what each
 * profile does with them, and the word on it. The app hangs it into the abilities as `share`; the
 * hub does not have it.
 */
export function ShareButton({ kind, ids, iconOnly, ...look }: ShareButtonProps) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const common = { ref: button, 'aria-haspopup': 'dialog' as const, 'aria-expanded': open, ...look, onClick: (e: React.MouseEvent) => { e.stopPropagation(); setOpen(o => !o) } }
  return <>
    {/* Beside the way between two people, whose icon looks the same. */}
    {iconOnly ? <IconButton icon="upload" label={t('share.heading')} {...common} /> : <Button icon="share" {...common}>{t('share.heading')}</Button>}
    {open && (
      // Over the viewer of a document, and `over-photo` keeps the arrows from turning the page under it.
      <Popover anchor={button} label={t('share.whoGetsIt')} onClose={() => setOpen(false)} className="over-photo z-[850]! w-[23rem] max-w-[calc(100vw-1rem)]">
        <Profiles kind={kind} ids={ids} />
      </Popover>
    )}
  </>
}

function Profiles({ kind, ids }: { kind: ShareKind; ids: number[] }) {
  const t = useT()
  const qc = useQueryClient()
  const reason = useReason()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [undo, setUndo] = useState<{ profile: number; before: ShareBefore } | null>(null)
  const { data, error } = useQuery({
    queryKey: ['share-membership', kind, ids], queryFn: () => api.share.membership(kind, ids), staleTime: 0, gcTime: 0, retry: false,
  })

  async function change(work: () => Promise<unknown>) {
    setBusy(true)
    setFailed(false)
    try { await work() } catch { setFailed(true) }
    await Promise.all(['share-membership', 'share-profiles', 'share-items', 'share-item'].map(key => qc.invalidateQueries({ queryKey: [key] })))
    setBusy(false)
  }
  const set = (profile: number, answer: ShareItem['set']) => change(async () => {
    const { before } = await api.share.decide(profile, { kind, ids, answer, numbers: false })
    setUndo({ profile, before })
  })

  if (error) return <p role="alert" className="p-4 text-sm text-red-300">{t('share.failed')}</p>
  if (!data) return <div role="status" aria-label={t('common.loading')} className="flex flex-col gap-3 p-4"><Skeleton className="h-5 w-32" /><Skeleton className="h-9 w-full" /><Skeleton className="h-4 w-48" /></div>
  const many = data.count > 1, everywhere = data.anywhere === data.count
  if (data.private === data.count) return <p className="p-4 text-sm text-ink">{t(many ? 'share.on.privateMany' : 'share.on.private')}</p>

  return (
    <div className="flex flex-col p-4">
      <h3 className="text-base font-semibold text-ink">{t('share.whoGetsIt')}</h3>
      {failed && <p role="alert" className="mt-2 text-sm text-red-300">{t('share.notSaved')}</p>}
      {data.profiles.length === 0 && <p className="mt-2 text-sm text-soft">{t('share.empty')}</p>}
      <ul className="divide-y divide-line">
        {data.profiles.map(p => {
          const value = (['always', 'rules', 'never'] as const).find(v => p.set[v] === data.count)
          return (
            <li key={p.id} className="flex flex-col gap-2 py-3.5">
              <h4 className="text-sm font-semibold break-words text-ink">{p.name}</h4>
              <Segmented size="md" label={p.name} value={value ?? 'mixed'} disabled={busy || everywhere} className="self-start"
                onChange={v => { if (v !== 'mixed' && !busy && !everywhere) void set(p.id, v) }}
                options={(['always', 'rules', 'never'] as const).map(v => ({ value: v as typeof v | 'mixed', label: t(`share.set.${v}`) }))} />
              <div className="flex min-h-control items-center gap-2 text-sm text-soft">
                <span role="status" className="min-w-0 flex-1 break-words">
                  {p.lost ? t('share.on.lost')
                    : p.item ? <><span className="font-medium text-ink">{t(`share.item.${p.item.answer}`)}</span>{`: ${everywhere ? t('share.on.everywhere') : reason(kind, p.item)}`}</>
                    : (['go', 'wait', 'stay'] as const).filter(a => p.answers![a] > 0).map(a => t(`share.on.${a}`, { n: p.answers![a] })).join(', ')}
                </span>
                {undo?.profile === p.id && <Button size="md" variant="quiet" disabled={busy}
                  onClick={() => change(async () => { await api.share.restore(p.id, undo.before); setUndo(null) })}>{t('review.undo')}</Button>}
              </div>
            </li>
          )
        })}
      </ul>
      <Button size="md" active={everywhere} disabled={busy} className="mt-2 w-full"
        onClick={() => change(async () => { await api.share.neverAnywhere(kind, ids, !everywhere); setUndo(null) })}>{t('share.on.anywhere')}</Button>
      {data.anywhere > 0 && !everywhere && <p className="mt-2 text-sm text-soft">{t('share.on.anywhereSome', { n: data.anywhere })}</p>}
    </div>
  )
}
