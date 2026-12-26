import { useRef, useState, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from './api'
import { LOOKS, MODES, type Look, type Mode } from './look'
import { displayPersonName, useSettings, useT, type Lang, type NameOrder } from './SettingsContext'
import type { AiSettings, WindowBrowser } from './types'
import { RailButton } from './rail'
import { Popover, Segmented, Select, Switch } from './ui'

// Author credit in the About popover. Stored structured rather than as one
// string so it follows the name-order setting like every other person name:
// "Miklós Gyula" in Hungarian order, "Gyula Miklós" in western order.
const AUTHOR = { first_name: 'Gyula', last_name: 'Miklós' }

/**
 * The assistant's on/off state is stored by the backend rather than in localStorage: it belongs
 * with the API key, is per-installation rather than per-browser, and survives auto-updates.
 */
export function useAssistantEnabled() {
  const { data } = useQuery<AiSettings>({ queryKey: ['ai-settings'], queryFn: api.ai.getSettings })
  return data?.enabled !== false
}

export function SettingsMenu() {
  const t = useT()
  const qc = useQueryClient()
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const { nameOrder, setNameOrder, autoCheckUpdates, setAutoCheckUpdates, lang, setLang, look, setLook, mode, setMode } = useSettings()
  const aiEnabled = useAssistantEnabled()
  const toggleAi = useMutation({
    mutationFn: (v: boolean) => api.ai.saveSettings({ enabled: v }),
    onSuccess: s => {
      qc.setQueryData(['ai-settings'], s)
      qc.invalidateQueries({ queryKey: ['ai-settings'] })
    },
  })
  const { data: browser } = useQuery<WindowBrowser>({ queryKey: ['app-browser'], queryFn: api.app.browser, enabled: open })
  const chooseBrowser = useMutation({
    mutationFn: api.app.chooseBrowser,
    onSuccess: b => qc.setQueryData(['app-browser'], b),
  })
  return (
    <>
      <RailButton ref={button} icon="settings" label={t('app.settings')}
        aria-expanded={open} onClick={() => setOpen(o => !o)} />
      {open && (
        <Popover anchor={button} align="start" onClose={() => setOpen(false)} label={t('app.settings')} className="w-72 p-4">
          <p className="mb-3 text-sm font-semibold">{t('app.settings')}</p>
          <div className="space-y-3">
            <Choice label={t('app.language')}>
              <Segmented<Lang> label={t('app.language')} value={lang} onChange={setLang} className="w-full *:flex-1"
                options={[{ value: 'en', label: 'English' }, { value: 'hu', label: 'Magyar' }]} />
            </Choice>
            <Choice label={t('app.nameOrder')} hint={t(`app.nameOrder.${nameOrder}.ex`)}>
              <Segmented<NameOrder> label={t('app.nameOrder')} variant="plain" value={nameOrder} onChange={setNameOrder} className="*:border *:border-line"
                options={[{ value: 'en', label: t('app.nameOrder.en') }, { value: 'hu', label: t('app.nameOrder.hu') }]} />
            </Choice>
            <Choice label={t('app.look')}>
              <Segmented<Look> label={t('app.look')} variant="plain" value={look} onChange={setLook} className="*:border *:border-line"
                options={LOOKS.map(l => ({ value: l, label: t(`app.look.${l}`) }))} />
            </Choice>
            <Choice label={t('app.mode')}>
              <Segmented<Mode> label={t('app.mode')} value={mode} onChange={setMode} className="w-full *:flex-1"
                options={MODES.map(m => ({ value: m, label: t(`app.mode.${m}`) }))} />
            </Choice>
            {!!browser?.browsers.length && (
              <Choice label={t('app.browser')} hint={chooseBrowser.isSuccess ? t('app.browser.next') : undefined}>
                <Select size="md" className="w-full" aria-label={t('app.browser')} value={chooseBrowser.isPending ? chooseBrowser.variables : browser.choice} onChange={e => chooseBrowser.mutate(e.target.value)}>
                  {browser.browsers.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
                  <option value="tab">{t('app.browser.tab')}</option>
                </Select>
                {chooseBrowser.isError && <p role="alert" className="mt-1 text-xs text-red-400">{(chooseBrowser.error as Error).message}</p>}
              </Choice>
            )}
            <div className="pt-3 border-t border-line">
              <Switch checked={aiEnabled} onChange={v => toggleAi.mutate(v)} label={t('app.aiEnabled')} className="justify-between" />
              {!aiEnabled && <p className="mt-1 text-xs text-soft">{t('app.aiEnabled.off')}</p>}
            </div>
            <div className="pt-3 border-t border-line">
              <Switch checked={autoCheckUpdates} onChange={setAutoCheckUpdates} label={t('app.autoCheck')} className="justify-between" />
              {!autoCheckUpdates && <p className="mt-1 text-xs text-soft">{t('app.autoCheck.off')}</p>}
            </div>
          </div>
        </Popover>
      )}
    </>
  )
}

function Choice({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div>
      <p className="mb-1.5 text-xs text-soft">{label}</p>
      {children}
      {hint && <p className="mt-1 text-xs text-soft">{hint}</p>}
    </div>
  )
}

export function AboutMenu() {
  const t = useT()
  const { nameOrder } = useSettings()
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  return (
    <>
      <RailButton ref={button} icon="info" label={t('app.about')}
        aria-expanded={open} onClick={() => setOpen(o => !o)} />
      {open && (
        <Popover anchor={button} align="start" onClose={() => setOpen(false)} label={t('app.about')} className="w-60 p-4">
          <p className="text-sm font-semibold">Mnemosyne</p>
          <p className="mt-0.5 text-xs text-soft">{t('app.about.desc')}</p>
          <p className="mt-3 pt-3 border-t border-line text-xs">{t('app.about.by')} <span className="font-medium">{displayPersonName(AUTHOR, nameOrder)}</span></p>
          <p className="mt-0.5 text-xs text-soft">© 2026, MIT License</p>
        </Popover>
      )}
    </>
  )
}

export function QuitButton({ onQuit }: { onQuit: () => void }) {
  const t = useT()
  return <RailButton icon="power" label={t('shell.quit')} onClick={onQuit} />
}
