/** Sending photos as a member. A viewer's wait for the review; those of an editor go into the draft, an administrator's into the tree. */
import { useEffect, useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useT } from '../SettingsContext'
import { api } from './api'
import { CARD, Column, Head, SECONDARY } from './bits'
import { newAnswers, useMe, useWork } from './data'
import { href } from './route'
import { SendPhotos } from './SendPhotos'
import { sending, useSending } from './sending'

export function SendPage() {
  const t = useT(), { role } = useMe(), { draft } = useWork(), { phase } = useSending(), viewer = role === 'viewer'
  const head = <Head column="reading" title={t('hub.nav.send')} />
  if (draft?.state === 'submitted' && phase === 'choose') return <>{head}<Column><p className={`${CARD} text-soft`}>{t('hub.edit.frozen')}</p></Column></>
  const kind = viewer ? 'Viewer' : role === 'editor' ? 'Editor' : 'Admin'
  return (
    <SendPhotos head={head} about={t(`hub.send.about${kind}`)} note={viewer} make={note => viewer ? api.sendPhoto.viewer(note) : api.sendPhoto.member}
      thanks={t(viewer ? 'hub.send.thanks' : role === 'editor' ? 'hub.send.inDraft' : 'hub.send.finished')} arrived={n => `${t(n === 1 ? 'hub.send.arrivedOne' : 'hub.send.arrived', { n })} ${t(`hub.send.after${kind}`)}`}
      after={<a href={href('photos')} className={`${SECONDARY} grow wide:grow-0`}>{t('hub.send.toPhotos')}</a>} />
  )
}

/** For as long as somebody is signed in, on whatever page: what was sent shows up, and nothing goes on without them. */
export function useSendingBehind() {
  const client = useQueryClient(), { role } = useMe(), { phase, sent } = useSending(), told = useRef(0)
  const resting = phase !== 'sending'
  useEffect(() => {
    if (resting && sent > told.current && role !== 'viewer') void newAnswers(client)
    if (resting) told.current = sent
  }, [resting, sent, role, client])
  useEffect(() => () => sending.clear(), [])
}
