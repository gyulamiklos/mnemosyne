/**
 * A word on one object: always, by the rules, or never, and what follows from it with the reason.
 * The reasons come from `backend/share_decide.py`; here they only get their words.
 */
import { useQuery } from '@tanstack/react-query'
import { api } from '../api'
import { useT } from '../SettingsContext'
import { Segmented } from '../ui'
import { useNameOf } from './PersonSelect'
import type { ShareItem, ShareKind, ShareStay } from '../types'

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
  return (kind: ShareKind, item: ShareItem): string => {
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
