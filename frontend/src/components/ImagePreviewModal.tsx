import { useState, useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { ImageItem, ImagePerson, PersonEvent } from '../types'
import { api } from '../api'
import { useAbilities } from '../abilities'
import { useT } from '../SettingsContext'
import { Button, Tag, type Tone } from '../ui'
import { forTheViewer, PhotoFacts, PhotoPage, PhotoViewer } from './PhotoViewer'

const STATUS_TONE: Record<string, Tone> = { done: 'success', no_face: 'neutral', error: 'danger', pending: 'warning' }
const STATUS_KEY: Record<string, string> = {
  done:    'images.statusDone',
  no_face: 'images.statusNoFace',
  error:   'images.statusError',
  pending: 'images.statusPending',
}

function parseMeta(metaJson: string | null | undefined): { width?: number; height?: number; make?: string; model?: string } {
  if (!metaJson) return {}
  try { return JSON.parse(metaJson) } catch { return {} }
}

export function ImagePreviewModal({
  imageIds: listed,
  startIdx,
  onClose,
  onNavToCluster,
  onNavToEvent,
  onTogglePrivacy,
  onIndex,
}: {
  imageIds: number[]
  startIdx: number
  onClose: () => void
  onNavToCluster?: (clusterId: number) => void
  onNavToEvent?: (eventId: number) => void
  onTogglePrivacy?: (id: number, isPrivate: boolean) => void
  /** The list stays usable, and the photo stands beside it until it is opened full size (Album). The
   *  list hears which photo is shown and may change it with `startIdx`. */
  onIndex?: (idx: number) => void
}) {
  const [ownIdx, setOwnIdx] = useState(startIdx)
  // The list may change behind it, by what is said about the photo here; the open photo stays.
  const [atFirst] = useState(listed), imageIds = onIndex ? listed : atFirst
  const [full, setFull] = useState(false)
  const idx = onIndex ? startIdx : ownIdx
  const step = (by: 1 | -1) => (onIndex ?? setOwnIdx)(Math.max(0, Math.min(imageIds.length - 1, idx + by)))
  const imageId = imageIds[idx]
  const t = useT(), can = useAbilities()

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      // Beside a list the keys may belong to something else: a field, a menu, the gallery itself.
      if (onIndex && !full && (e.defaultPrevented || document.querySelector('[role=dialog], [role=menu]')
        || (e.target as HTMLElement).closest?.('input, textarea, select, [role=radiogroup]'))) return
      if (!forTheViewer(e)) return
      if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); if (full) setFull(false); else onClose() }
      else if (e.key === 'ArrowLeft') step(-1)
      else if (e.key === 'ArrowRight') step(1)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  })

  const { data: img } = useQuery<ImageItem>({
    queryKey: ['image-detail', imageId],
    queryFn: () => api.images.get(imageId),
    enabled: !!imageId,
    staleTime: 60_000,
  })

  const { data: persons = [] } = useQuery<ImagePerson[]>({
    queryKey: ['image-persons', imageId],
    queryFn: () => api.images.persons(imageId),
    staleTime: 120_000,
    enabled: !!imageId,
  })

  const { data: linkedEvents = [] } = useQuery<PersonEvent[]>({
    queryKey: ['image-events', imageId],
    queryFn: () => api.events.listForImage(imageId),
    staleTime: 30_000,
    enabled: !!imageId,
  })

  if (!imageId) return null

  const exifMeta = parseMeta(img?.meta_json)

  const viewer = {
    imageId, label: can.files && img ? img.filename : t('ui.photo'), index: idx, count: imageIds.length, onStep: step,
    children: img && (
      <PhotoFacts img={img} persons={persons} events={linkedEvents}
        camera={[exifMeta.make, exifMeta.model].filter(Boolean).join(' ')}
        size={exifMeta.width && exifMeta.height ? `${exifMeta.width} × ${exifMeta.height}` : undefined}
        onPerson={p => onNavToCluster && p.cluster_id != null ? () => { onNavToCluster(p.cluster_id!); onClose() } : undefined}
        onEvent={ev => { onNavToEvent?.(ev.id); onClose() }}>
        {can.files && STATUS_KEY[img.scan_status] && <Tag tone={STATUS_TONE[img.scan_status]}>{t(STATUS_KEY[img.scan_status])}</Tag>}
        {onTogglePrivacy && (
          <Button icon={img.is_private ? 'lock' : 'lock-open'} active={img.is_private} title={img.is_private ? t('images.privacyOn') : t('images.privacyOff')}
            onClick={() => onTogglePrivacy(img.id, !img.is_private)}>{img.is_private ? t('images.private') : t('images.makePrivate')}</Button>
        )}
      </PhotoFacts>
    ),
  }

  return <>
    {onIndex && <PhotoPage {...viewer} onClose={onClose} onFull={() => setFull(true)} />}
    {(full || !onIndex) && <PhotoViewer {...viewer} onClose={onIndex ? () => setFull(false) : onClose} />}
  </>
}
