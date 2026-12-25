/** Above the tree and the people: whose changes these are, who sees them, and what can be done with them. */
import { useState } from 'react'
import { useT } from '../../SettingsContext'
import { Button, Icon, Segmented, type IconName } from '../../ui'
import { SECONDARY } from '../bits'
import { setToldLive, toldLive, useMay, useMe, useWork } from '../data'
import { counted } from '../Review'
import { href, openOver } from '../route'

/** The own draft with everything in it, or the tree everybody has. */
export type View = 'draft' | 'live'

export function DeskBar({ view, onView }: { view: View; onView: (view: View) => void }) {
  const t = useT(), { role } = useMe(), { edit: mayEdit } = useMay(), { draft } = useWork(), [told, setTold] = useState(toldLive)
  if (!mayEdit || (role === 'administrator' && told)) return null
  if (role === 'administrator') return <Strip state="live" icon="info" title={t('hub.desk.admin')}><Button size="md" onClick={() => { setToldLive(); setTold(true) }}>{t('hub.desk.known')}</Button></Strip>
  if (!draft || (!draft.count && draft.state === 'draft')) return <Strip state="none" icon="edit" hint={t('hub.edit.draft')} />

  const { state, count = 0 } = draft, live = view === 'live'
  const title = live ? t('hub.desk.isLive') : state === 'draft' ? counted(t, 'hub.start.draft', count) : t(state === 'returned' ? 'hub.start.returned' : 'hub.start.submitted')
  const hint = live ? t('hub.desk.isLiveHint') : state === 'draft' ? t('hub.start.draftHint') : state === 'submitted' ? t('hub.start.submittedHint') : `${counted(t, 'hub.review.n', count)}. ${t('hub.start.returnedHint')}`
  return (
    <Strip state={live ? 'live' : state!} icon={live ? 'people' : state === 'submitted' ? 'check' : state === 'returned' ? 'refresh' : 'edit'} title={title} hint={hint}>
      <Segmented<View> label={t('hub.desk.view')} value={view} onChange={onView} options={[{ value: 'draft', label: t('hub.desk.draft') }, { value: 'live', label: t('hub.desk.live') }]} />
      <a href={href('draft')} className={SECONDARY}>{t('hub.desk.what')}</a>
      {!live && state !== 'submitted' && count > 0 && <Button size="md" variant="primary" onClick={() => openOver('message', 'submit')}>{t(state === 'returned' ? 'hub.draft.again' : 'hub.draft.submit')}</Button>}
    </Strip>
  )
}

function Strip({ state, icon, title, hint, children }: { state: string; icon: IconName; title?: string; hint?: string; children?: React.ReactNode }) {
  return (
    <div role="status" data-strip={state} className="flex min-h-14 shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-line bg-sheet px-6 py-2">
      <Icon name={icon} className="size-5 shrink-0 text-link" />
      <p className="min-w-56 flex-1 text-sm">{title && <strong className="font-semibold">{title}</strong>}{title && hint && ' '}{hint && <span className="text-soft">{hint}</span>}</p>
      {children}
    </div>
  )
}
