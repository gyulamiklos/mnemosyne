import { StrictMode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { SettingsProvider } from '../SettingsContext'
import './language'
import { App } from './App'
import { newClient } from './data'
import './hub.css'

function Root() {
  const [client] = useState(() => newClient())
  return <QueryClientProvider client={client}><SettingsProvider><App /></SettingsProvider></QueryClientProvider>
}

createRoot(document.getElementById('root')!).render(<StrictMode><Root /></StrictMode>)
