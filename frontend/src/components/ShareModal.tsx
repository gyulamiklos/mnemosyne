/** Sharing a branch as a ZIP: the profiles, one of them open, and the review before the download. */
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { ShareDialogProps } from '../abilities'
import { api, downloadViaBrowser } from '../api'
import { useSettings, useT } from '../SettingsContext'
import { useFamilyContext } from '../familyContext'
import { Button, Dialog, EmptyState, SkeletonList } from '../ui'
import ShareProfile from './ShareProfile'
import ShareProfiles from './ShareProfiles'
import ShareReview from './ShareReview'
import type { ShareProfile as Profile } from '../types'

export default function ShareModal({ persons, relations, onClose, onPreviewOnTree }: ShareDialogProps) {
  const t = useT()
  const { nameOrder } = useSettings()
  const familyMap = useFamilyContext(persons, relations, nameOrder)
  const { data: profiles, error } = useQuery({ queryKey: ['share-profiles'], queryFn: api.share.list, staleTime: 0 })
  const [open, setOpen] = useState<Profile | 'new' | null>(null)
  const [reviewing, setReviewing] = useState<Profile | null>(null)
  const [sorting, setSorting] = useState(false)
  const editing = open !== null && !reviewing

  return (
    <Dialog title={reviewing ? t('review.title', { name: reviewing.name }) : t('share.heading')} size={editing ? 'full' : 'lg'} padded={!editing} onClose={onClose}
      actions={!editing && !reviewing && !!profiles?.length && <Button size="md" variant="primary" onClick={() => setOpen('new')}>{t('share.newProfile')}</Button>}>
      {reviewing ? (
        <ShareReview key={reviewing.id} profile={reviewing} persons={persons} familyMap={familyMap} actionLabel={t('share.download')}
          onAction={p => { downloadViaBrowser(api.share.exportUrl(p.id)); setReviewing(null); setOpen(null) }}
          onBack={p => { setSorting(false); setOpen(p); setReviewing(null) }} onSort={p => { setSorting(true); setOpen(p); setReviewing(null) }} />
      ) : editing ? (
        <div className="h-full border-t border-line">
          <ShareProfile sorting={sorting} profile={open === 'new' ? null : open} persons={persons} familyMap={familyMap} onBack={() => { setSorting(false); setOpen(null) }}
            onReview={p => { setOpen(p); setReviewing(p) }}
            onShowOnTree={onPreviewOnTree && ((ids, label) => { onPreviewOnTree(ids, label); onClose() })} />
        </div>
      ) : error ? <p role="alert" className="text-sm text-red-300">{t('share.failed')}</p>
        : !profiles ? <SkeletonList label={t('common.loading')} shape="rows" count={3} />
        : profiles.length === 0 ? (
          <EmptyState icon="share" title={t('share.empty')} hint={t('share.emptyHint')}
            action={<Button size="md" variant="primary" onClick={() => setOpen('new')}>{t('share.newProfile')}</Button>} />
        ) : <ShareProfiles profiles={profiles} onOpen={setOpen} />}
    </Dialog>
  )
}
