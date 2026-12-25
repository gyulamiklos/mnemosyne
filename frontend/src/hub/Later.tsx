import { useT } from '../SettingsContext'
import { EmptyState } from '../ui'
import type { IconName } from '../ui'
import { Head, SECONDARY } from './bits'
import { href } from './route'

/** A page that only a computer has so far. */
export function Later({ title, icon }: { title: string; icon: IconName }) {
  const t = useT()
  return <><Head title={title} /><EmptyState icon={icon} title={t('hub.later.title')} hint={t('hub.later.hint')} action={<a href={href('home')} className={SECONDARY}>{t('hub.toHome')}</a>} /></>
}
