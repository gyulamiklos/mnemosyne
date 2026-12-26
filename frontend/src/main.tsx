import { StrictMode, Suspense, lazy } from 'react'
import { createRoot } from 'react-dom/client'
import './app.css'
import App from './App'
import { api } from './api'
import { AbilitiesContext, DESKTOP } from './abilities'
import { ShareButton } from './components/ShareMembership'
import ShareModal from './components/ShareModal'

const ABILITIES = { ...DESKTOP, share: ShareButton, shareDialog: ShareModal }

// The launcher quits the app with its window. Where the browser process does not tell it
// that the window is closed, these two do (backend/app_window.py).
const pageId = crypto.randomUUID()
window.addEventListener('pageshow', () => api.app.reportPage(pageId, true))
window.addEventListener('pagehide', () => api.app.reportPage(pageId, false))

// `/?gallery` shows the shared pieces (src/ui) in every state; the built app does not contain it.
const Gallery = import.meta.env.DEV && new URLSearchParams(location.search).has('gallery')
  ? lazy(() => import('./ui/Gallery')) : null

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {Gallery ? <Suspense><Gallery /></Suspense> : <AbilitiesContext value={ABILITIES}><App /></AbilitiesContext>}
  </StrictMode>,
)
