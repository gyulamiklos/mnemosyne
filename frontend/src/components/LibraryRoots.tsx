import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../api'
import type { LibraryRoot } from '../types'
import FolderPicker from './FolderPicker'
import { useT } from '../SettingsContext'

/**
 * Photo folders ("library roots", see backend/library_roots.py): the banner
 * that asks where an unavailable folder is, and the list on the Scan tab.
 * Both locate through `LocateForm`, so the check-then-save flow exists once.
 */

function useRoots() {
  return useQuery<LibraryRoot[]>({ queryKey: ['library-roots'], queryFn: api.libraryRoots.list })
}

/** After a successful locate the backend re-runs the missing check; refresh
 *  everything once it has finished, so missing marks and thumbnails update. */
function useRefreshAfterCheck() {
  const qc = useQueryClient()
  const [watching, setWatching] = useState(false)
  const { data: status } = useQuery({
    queryKey: ['maintenance-status'],
    queryFn: api.scan.maintenanceStatus,
    enabled: watching,
    refetchInterval: 800,
  })
  useEffect(() => {
    if (watching && status && !status.running) {
      setWatching(false)
      qc.invalidateQueries()
    }
  }, [watching, status, qc])
  return () => {
    qc.invalidateQueries()
    setWatching(true)
  }
}

function LocateForm({ root, onDone }: { root: LibraryRoot; onDone: () => void }) {
  const t = useT()
  const refresh = useRefreshAfterCheck()
  const [path, setPath] = useState(root.location ?? '')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)

  async function submit() {
    if (!path.trim() || busy) return
    setBusy(true)
    setMessage(null)
    try {
      const res = await api.libraryRoots.locate(root.id, path.trim())
      if (res.ok) {
        refresh()
        onDone()
      } else {
        setMessage({ ok: false, text: res.is_folder ? t('roots.noMatch', { sampled: res.sampled }) : t('roots.noFolder', { path: path.trim() }) })
      }
    } catch (e) {
      setMessage({ ok: false, text: String(e instanceof Error ? e.message : e) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-2">
      <FolderPicker value={path} onChange={setPath} />
      <div className="flex items-center gap-2">
        <button
          onClick={submit}
          disabled={busy || !path.trim()}
          className="px-3 py-1.5 rounded-lg bg-brand-500 hover:bg-brand-400 text-white text-xs font-medium transition-colors disabled:opacity-50"
        >
          {busy ? t('roots.checking') : t('roots.useFolder')}
        </button>
        <button
          onClick={onDone}
          className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs font-medium transition-colors"
        >
          {t('roots.cancel')}
        </button>
        {message && (
          <span role="status" className={`text-xs ${message.ok ? 'text-zinc-300' : 'text-red-400'}`}>{message.text}</span>
        )}
      </div>
    </div>
  )
}

/** Shown above every tab while an external folder that holds photos is not
 *  reachable on this machine. */
export function RootsBanner() {
  const t = useT()
  const { data: roots = [] } = useRoots()
  const [locating, setLocating] = useState<number | null>(null)
  const unavailable = roots.filter(r => r.kind === 'external' && !r.reachable && r.image_count > 0)
  if (!unavailable.length) return null

  return (
    <div className="border-b border-amber-900/60 bg-zinc-900 px-6 py-2.5 space-y-2">
      {unavailable.map(root => (
        <div key={root.id} className="space-y-2">
          <div className="flex items-center gap-3 text-sm text-zinc-200">
            <svg className="w-4 h-4 text-amber-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m9-.75a9 9 0 11-18 0 9 9 0 0118 0zm-9 3.75h.008v.008H12v-.008z" />
            </svg>
            <span className="flex-1">
              {t('roots.unavailable', { name: root.name, n: root.image_count.toLocaleString() })}
            </span>
            {locating !== root.id && (
              <button
                onClick={() => setLocating(root.id)}
                className="px-3 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-xs font-medium transition-colors"
              >
                {t('roots.locate')}
              </button>
            )}
          </div>
          {locating === root.id && <LocateForm root={root} onDone={() => setLocating(null)} />}
        </div>
      ))}
    </div>
  )
}

/** The Scan tab's list of photo folders: rename, see where each is, relocate. */
export function LibraryRootsPanel() {
  const t = useT()
  const qc = useQueryClient()
  const { data: roots = [] } = useRoots()
  const [locating, setLocating] = useState<number | null>(null)
  const [renaming, setRenaming] = useState<{ id: number; name: string } | null>(null)

  async function saveName() {
    if (!renaming || !renaming.name.trim()) return
    await api.libraryRoots.rename(renaming.id, renaming.name.trim())
    setRenaming(null)
    qc.invalidateQueries({ queryKey: ['library-roots'] })
  }

  if (!roots.length) return null
  return (
    <div className="space-y-3">
      <p className="text-xs text-zinc-400">{t('roots.hint')}</p>
      <ul className="divide-y divide-zinc-800">
        {roots.map(root => (
          <li key={root.id} className="py-2.5 space-y-2">
            <div className="flex items-center gap-3">
              <div className="flex-1 min-w-0">
                {renaming?.id === root.id ? (
                  <div className="flex items-center gap-2">
                    <input
                      value={renaming.name}
                      onChange={e => setRenaming({ id: root.id, name: e.target.value })}
                      onKeyDown={e => { if (e.key === 'Enter') saveName(); if (e.key === 'Escape') setRenaming(null) }}
                      autoFocus
                      className="bg-zinc-800 border border-zinc-700 rounded-lg px-2 py-1 text-sm text-zinc-100 focus:outline-none focus:border-brand-400"
                    />
                    <button onClick={saveName} className="text-xs text-brand-300 hover:text-brand-200">{t('roots.save')}</button>
                    <button onClick={() => setRenaming(null)} className="text-xs text-zinc-400 hover:text-zinc-200">{t('roots.cancel')}</button>
                  </div>
                ) : (
                  <p className="text-sm text-zinc-100 font-medium truncate">
                    {root.kind === 'project' ? t('roots.projectFolder') : root.name}
                  </p>
                )}
                <p className="text-xs text-zinc-400 font-mono truncate" title={root.location ?? root.last_known_path ?? ''}>
                  {root.location ?? root.last_known_path ?? '—'}
                </p>
              </div>
              <div className="text-right shrink-0 text-xs tabular-nums">
                <p className="text-zinc-300">{t('roots.photos', { n: root.image_count.toLocaleString() })}</p>
                {root.missing_count > 0 && (
                  <p className="text-amber-300">{t('roots.missing', { n: root.missing_count.toLocaleString() })}</p>
                )}
                {!root.reachable && <p className="text-amber-300">{t('roots.notAvailable')}</p>}
              </div>
              {root.kind === 'external' && renaming?.id !== root.id && (
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    onClick={() => setRenaming({ id: root.id, name: root.name })}
                    className="px-2 py-1 rounded-md text-xs text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800 transition-colors"
                  >
                    {t('roots.rename')}
                  </button>
                  <button
                    onClick={() => setLocating(locating === root.id ? null : root.id)}
                    className="px-2 py-1 rounded-md text-xs text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800 transition-colors"
                  >
                    {t('roots.locate')}
                  </button>
                </div>
              )}
            </div>
            {locating === root.id && <LocateForm root={root} onDone={() => setLocating(null)} />}
          </li>
        ))}
      </ul>
    </div>
  )
}
