/** Before a key goes to a hub at home without encryption: who can read along, and a yes. The backend asks for it once for each address. */
import { useT } from '../SettingsContext'
import { PRIMARY, QUIET } from './hubShared'

export function OpenNetworkQuestion({ address, onYes, onNo }: { address: string; onYes: () => void; onNo: () => void }) {
  const t = useT()
  return (
    <section role="alertdialog" aria-label={t('hubTab.open.title')} className="flex flex-col gap-3 rounded-xl border border-amber-500/40 bg-amber-500/5 p-4">
      <h4 className="text-sm font-semibold text-amber-300">{t('hubTab.open.title')}</h4>
      <p className="text-sm leading-relaxed text-zinc-200 break-words">{t('hubTab.open.text', { address })}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={onYes} className={PRIMARY}>{t('hubTab.open.yes')}</button>
        <button type="button" onClick={onNo} autoFocus className={QUIET}>{t('common.cancel')}</button>
      </div>
    </section>
  )
}
