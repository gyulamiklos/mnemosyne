import { useState, useRef, useCallback, useEffect, DragEvent } from 'react'
import type { ReactNode } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Button, Field, Icon, IconButton, Input, PageHeader, Switch } from '../ui'
import { api } from '../api'
import FolderPicker from './FolderPicker'
import { LibraryRootsPanel } from './LibraryRoots'
import DuplicateReviewModal from './DuplicateReviewModal'
import { useT } from '../SettingsContext'

const LAST_PATH_KEY = 'organizer_scan_path'
const SKIP_DUPES_KEY = 'organizer_skip_duplicates'
const DUPE_BANNER_DISMISSED_AT_KEY = 'organizer_dupe_banner_dismissed_at'

export default function ScanTab() {
  const t = useT()
  const [path, setPath] = useState(() => localStorage.getItem(LAST_PATH_KEY) ?? '')
  const [skipDuplicates, setSkipDuplicates] = useState(() => localStorage.getItem(SKIP_DUPES_KEY) === 'true')
  const [eps, setEps] = useState(0.5)
  const [minSamples, setMinSamples] = useState(3)
  const [minDetScore, setMinDetScore] = useState(0.65)
  const [clusterResult, setClusterResult] = useState<{
    clusters: number; noise: number
  } | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const [importing, setImporting] = useState(false)
  const [importResult, setImportResult] = useState<{ count: number; message: string } | null>(null)
  const [importError, setImportError] = useState<string | null>(null)
  const [showDupeReview, setShowDupeReview] = useState(false)
  // Dismissing hides the banner at its current count; a later scan that finds
  // more duplicates than that surfaces it again rather than staying silent.
  // Persisted — the tab unmounts on every navigation away, so component state
  // alone forgets the dismissal the moment the user switches tabs and back.
  const [dupeBannerDismissedAt, setDupeBannerDismissedAtState] = useState(() => {
    const saved = parseInt(localStorage.getItem(DUPE_BANNER_DISMISSED_AT_KEY) ?? '')
    return Number.isFinite(saved) ? saved : 0
  })
  function setDupeBannerDismissedAt(n: number) {
    setDupeBannerDismissedAtState(n)
    localStorage.setItem(DUPE_BANNER_DISMISSED_AT_KEY, String(n))
  }
  const fileInputRef = useRef<HTMLInputElement>(null)

  const qc = useQueryClient()

  const { data: status } = useQuery({
    queryKey: ['scan-status'],
    queryFn: api.scan.status,
    refetchInterval: 1_000,
  })

  const { data: stats } = useQuery({
    queryKey: ['stats'],
    queryFn: api.stats,
    refetchInterval: status?.running ? 3_000 : 10_000,
  })

  const startMut = useMutation({
    mutationFn: () => {
      localStorage.setItem(LAST_PATH_KEY, path)
      return api.scan.start(path, skipDuplicates)
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['scan-status'] }),
  })

  // Photos of the library that no scan has looked at: pulled from the hub, accepted, or left by a stopped scan.
  const waitingMut = useMutation({
    mutationFn: api.scan.startPending,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['scan-status'] }),
  })

  const wasRunning = useRef(false)
  useEffect(() => {
    if (!status) return
    if (wasRunning.current && !status.running) qc.invalidateQueries()
    wasRunning.current = status.running
  }, [status, qc])

  function toggleSkipDuplicates(val: boolean) {
    setSkipDuplicates(val)
    localStorage.setItem(SKIP_DUPES_KEY, String(val))
  }

  const stopMut = useMutation({
    mutationFn: api.scan.stop,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['scan-status'] }),
  })

  const clusterMut = useMutation({
    mutationFn: () => api.cluster.run(eps, minSamples, minDetScore),
    onSuccess: data => {
      setClusterResult(data)
      qc.invalidateQueries({ queryKey: ['clusters'] })
      qc.invalidateQueries({ queryKey: ['stats'] })
    },
  })

  const handleImport = useCallback(async (files: File[]) => {
    const imageFiles = files.filter(f => /\.(jpe?g|png|bmp|tiff?|webp|heic|heif)$/i.test(f.name))
    if (!imageFiles.length) {
      setImportError(t('scan.noImages'))
      return
    }
    setImporting(true)
    setImportResult(null)
    setImportError(null)
    try {
      const result = await api.scan.importFiles(imageFiles)
      setImportResult({ count: result.count, message: t('scan.imported', { n: result.count, unit: t(result.count === 1 ? 'scan.importedUnit.one' : 'scan.importedUnit.many') }) })
      qc.invalidateQueries({ queryKey: ['scan-status'] })
    } catch (e) {
      setImportError(String((e as Error).message))
    } finally {
      setImporting(false)
    }
  }, [qc])

  const onDrop = useCallback((e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setDragOver(false)
    const files = Array.from(e.dataTransfer.files)
    if (files.length) handleImport(files)
  }, [handleImport])

  const isRunning = status?.running ?? false
  const progress =
    status && status.total > 0
      ? Math.round((status.processed / status.total) * 100)
      : 0
  const hasFaces = (stats?.total_faces ?? 0) > 0

  return (
    <div className="max-w-3xl mx-auto space-y-5">
      <PageHeader title={t('tab.scan')} />

      {!!stats?.pending && !isRunning && (
        <Panel>
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex-1 min-w-52 text-sm text-ink">
              <p>{t(stats.pending === 1 ? 'scan.waiting.one' : 'scan.waiting.many', { n: stats.pending.toLocaleString() })}</p>
              {!!status?.not_found && <p className="mt-1 text-soft">{t('images.pendingNotFound', { n: status.not_found.toLocaleString() })}</p>}
              {waitingMut.isError && <p role="alert" className="mt-1 text-red-400">{String((waitingMut.error as Error).message)}</p>}
            </div>
            <Button size="md" variant="primary" icon="faces" onClick={() => waitingMut.mutate()} busy={waitingMut.isPending}>{t('images.pendingScan')}</Button>
          </div>
        </Panel>
      )}

      {status?.error && !isRunning && (
        <p role="alert" className="px-4 py-3 rounded-xl border border-line bg-sheet text-sm text-red-400">{t('scan.failed', { error: status.error })}</p>
      )}
      {isRunning && status?.processed === status?.total && (
        <p role="status" className="px-4 py-3 rounded-xl border border-line bg-sheet text-sm text-soft">{t('scan.preparing')}</p>
      )}

      {/* Folder picker */}
      <Panel title={t('scan.sourceFolder')}>
        <FolderPicker value={path} onChange={setPath} />

        <div className="flex items-center gap-3 pt-1">
          {isRunning ? (
            <Button size="md" variant="danger" onClick={() => stopMut.mutate()}>{t('scan.stopScan')}</Button>
          ) : (
            <Button size="md" variant="primary" onClick={() => startMut.mutate()} busy={startMut.isPending} disabled={!path.trim()}>
              {startMut.isPending ? t('scan.starting') : t('scan.startScan')}
            </Button>
          )}
          {startMut.isError && (
            <span className="text-sm text-red-400">
              {String((startMut.error as Error).message)}
            </span>
          )}
        </div>

        {/* Duplicate skip option */}
        <Switch checked={skipDuplicates} onChange={toggleSkipDuplicates} disabled={isRunning} className="flex-row-reverse w-fit"
          label={skipDuplicates ? t('scan.skipDupes.on') : t('scan.skipDupes.off')} />
      </Panel>

      {/* Folders the project's photos are read from */}
      <Panel title={t('roots.title')}>
        <LibraryRootsPanel />
      </Panel>

      {/* Individual file import */}
      <Panel title={t('scan.importFiles')}>
        <div
          onDragOver={e => { e.preventDefault(); setDragOver(true) }}
          onDragLeave={() => setDragOver(false)}
          onDrop={onDrop}
          onClick={() => fileInputRef.current?.click()}
          className={`relative border-2 border-dashed rounded-xl px-6 py-8 text-center cursor-pointer transition-colors select-none
            ${dragOver
              ? 'border-brand-400 bg-brand-400/10 text-brand-300'
              : 'border-zinc-700 hover:border-zinc-500 text-zinc-500 hover:text-zinc-400'
            }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".jpg,.jpeg,.png,.bmp,.tiff,.tif,.webp,.heic,.heif"
            className="sr-only"
            onChange={e => {
              const files = Array.from(e.target.files ?? [])
              if (files.length) handleImport(files)
              e.target.value = ''
            }}
          />
          <Icon name="upload" className="w-7 h-7 mx-auto mb-2" />
          {importing ? (
            <p className="text-sm text-brand-400">{t('scan.uploading')}</p>
          ) : (
            <>
              <p className="text-sm font-medium">{t('scan.dropImages')}</p>
              <p className="text-xs mt-1">{t('scan.browseFiles')}</p>
              <p className="text-xs mt-1">{t('scan.supportedFormats')}</p>
            </>
          )}
        </div>
        {importResult && !importing && (
          <p className="flex items-center gap-1.5 text-sm text-emerald-400"><Icon name="check" />{importResult.message}</p>
        )}
        {importError && (
          <p className="text-sm text-red-400">{importError}</p>
        )}
      </Panel>

      {/* Progress bar */}
      {status && status.total > 0 && (
        <Panel>
          <div className="flex justify-between text-sm">
            <span className={isRunning ? 'text-brand-400' : 'text-zinc-400'}>
              {isRunning ? t('scan.scanning') : t('scan.complete')}
            </span>
            <span className="text-zinc-400 tabular-nums flex items-center gap-3">
              {status.dupes_skipped > 0 && (
                <span className="text-amber-400 text-xs">
                  {t('scan.dupesSkipped', { n: status.dupes_skipped })}
                </span>
              )}
              {status.processed.toLocaleString()} / {status.total.toLocaleString()}
              {status.errors > 0 && (
                <span className="text-red-400 ml-2">{t('scan.errors', { n: status.errors })}</span>
              )}
            </span>
          </div>
          <div className="h-1.5 bg-zinc-800 rounded-full overflow-hidden">
            <div
              className="h-full rounded-full transition-all duration-500"
              style={{ width: `${progress}%`, background: 'var(--color-action)' }}
            />
          </div>
        </Panel>
      )}

      {/* Stats */}
      {stats && (
        <section className="space-y-3">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 items-stretch">
            <StatCard label={t('scan.totalImages')} value={stats.total_images} />
            <StatCard
              label={t('scan.scanned')}
              value={stats.scanned}
              sub={stats.no_face > 0 ? t('scan.noFace', { n: stats.no_face }) : undefined}
            />
            <StatCard label={t('scan.facesFound')} value={stats.total_faces} />
            <StatCard label={t('scan.pending')} value={stats.pending} />
          </div>
          {(stats.duplicates ?? 0) > dupeBannerDismissedAt && (
            <div className="flex items-center gap-4 px-4 py-3 rounded-xl bg-warning/7 border border-warning/18">
              <Icon name="copy" className="w-4 h-4 text-amber-400" />
              <span className="text-xs text-amber-300 flex-1">
                <span className="font-semibold">{stats.duplicates}</span>{' '}
                {t('scan.dupeBanner', { n: stats.duplicates })}
                {!skipDuplicates && t('scan.dupeBannerStored')}
              </span>
              {!skipDuplicates && (
                <Button onClick={() => setShowDupeReview(true)}>{t('scan.dupeReview')}</Button>
              )}
              <IconButton icon="close" label={t('app.dismiss')} onClick={() => setDupeBannerDismissedAt(stats.duplicates ?? 0)} />
            </div>
          )}
        </section>
      )}

      {showDupeReview && <DuplicateReviewModal onClose={() => setShowDupeReview(false)} />}

      {/* Clustering */}
      {hasFaces && (
        <Panel title={t('scan.clustering')}>
          <div className="flex flex-wrap items-end gap-4">
            <NumberInput
              label={t('scan.eps')}
              value={eps}
              onChange={setEps}
              step={0.05}
              min={0.1}
              max={1}
            />
            <NumberInput
              label={t('scan.minSamples')}
              value={minSamples}
              onChange={setMinSamples}
              step={1}
              min={1}
              max={20}
            />
            <NumberInput
              label={t('scan.minConf')}
              value={minDetScore}
              onChange={setMinDetScore}
              step={0.05}
              min={0}
              max={1}
            />
            <Button size="md" icon="faces" onClick={() => clusterMut.mutate()} busy={clusterMut.isPending}>
              {clusterMut.isPending ? t('scan.clusteringBusy') : t('scan.runClustering')}
            </Button>
            {clusterMut.isError && (
              <span className="text-sm text-red-400 self-center">
                {String((clusterMut.error as Error).message)}
              </span>
            )}
            {clusterResult && !clusterMut.isPending && (
              <span className="text-sm text-zinc-400 self-center">
                {t('scan.clusterResult', { clusters: clusterResult.clusters, noise: clusterResult.noise })}
              </span>
            )}
          </div>
        </Panel>
      )}
    </div>
  )
}

// Shared surface for every scan section, so the page reads as one system
// instead of a stack of loose blocks.
function Panel({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section
      className="rounded-2xl border p-5 space-y-3"
      style={{
        borderColor: 'color-mix(in srgb, var(--color-veil) 7%, transparent)',
        background: 'var(--color-sheet)',
      }}
    >
      {title && (
        <h2 className="text-sm font-semibold text-ink">{title}</h2>
      )}
      {children}
    </section>
  )
}

function StatCard({
  label, value, sub, accent,
}: {
  label: string; value: number; sub?: string; accent?: boolean
}) {
  return (
    <div
      className={`relative border rounded-xl p-4 overflow-hidden ${accent ? 'ring-1 ring-brand-500/25' : ''}`}
      style={{
        borderColor: accent ? 'color-mix(in srgb, var(--color-brand-500) 30%, transparent)' : 'color-mix(in srgb, var(--color-veil) 7%, transparent)',
        background: accent ? 'var(--color-raised)' : 'var(--color-sheet)',
      }}
    >
      {accent && <div className="absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-brand-600 via-brand-400 to-brand-600" />}
      <div className={`text-3xl font-bold tabular-nums ${accent ? 'text-brand-400' : 'text-zinc-100'}`}>
        {value.toLocaleString()}
      </div>
      <div className="text-xs text-soft mt-1">{label}</div>
      {sub && <div className="text-xs text-soft mt-0.5">{sub}</div>}
    </div>
  )
}

function NumberInput({
  label, value, onChange, step, min, max,
}: {
  label: string; value: number; onChange: (v: number) => void
  step: number; min: number; max: number
}) {
  return (
    <Field label={label} className="w-28">
      {ids => <Input {...ids} type="number" step={step} min={min} max={max} value={value} onChange={e => onChange(parseFloat(e.target.value))} className="tabular-nums" />}
    </Field>
  )
}
