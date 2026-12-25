import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { applyLook, LOOKS, MODES, storedLook, storedMode } from '../src/look'
import { SettingsProvider, useSettings } from '../src/SettingsContext'
import { EmptyState } from '../src/ui'
import './language'
import { Mockup, type Size } from './Mockup'
import { readFamily, type Family } from './model/family'
import type { Role } from './model/seed'
import { HubProvider } from './model/store'
import { DATA } from './parts/pictures'
import { useText } from './texts'
import './mockup.css'

// ?look=album&mode=light&role=editor&size=phone: for links and scripts. What is not named keeps its usual start.
const wish = new URLSearchParams(location.search)
applyLook(LOOKS.find(l => l === wish.get('look')) ?? storedLook(), MODES.find(m => m === wish.get('mode')) ?? storedMode())
const role = (['admin', 'editor', 'viewer'] as Role[]).find(r => r === wish.get('role')) ?? 'admin'
const size: Size = wish.get('size') === 'phone' ? 'phone' : 'fill'

function Start() {
  const t = useText()
  const settings = useSettings()
  const [family, setFamily] = useState<Family | 'failed' | null>(null)
  useEffect(() => {
    fetch(`${DATA}family.json`).then(r => r.ok ? r.json() : Promise.reject(r.status)).then(raw => setFamily(readFamily(raw))).catch(() => setFamily('failed'))
  }, [])
  useEffect(() => { document.documentElement.lang = settings.lang }, [settings.lang])
  if (family === 'failed') return <div className="grid h-dvh place-items-center bg-page text-ink"><EmptyState icon="warning" title={t('loadFailed')} hint={t('loadHint')} /></div>
  if (!family) return <p role="status" className="grid h-dvh place-items-center bg-page text-soft">{t('loading')}</p>
  return <HubProvider family={family} role={role}><Mockup look={settings.look} startSize={size} /></HubProvider>
}

createRoot(document.getElementById('root')!).render(<StrictMode><SettingsProvider><Start /></SettingsProvider></StrictMode>)
