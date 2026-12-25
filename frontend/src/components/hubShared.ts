/** What the files of the hub screen share. */
import type { HubJob } from '../types'

export const FIELD = 'bg-zinc-800 border border-zinc-700 rounded-lg px-3 py-1.5 text-xs text-zinc-100 placeholder-zinc-500 outline-none focus:border-brand-400 w-full'
export const PRIMARY = 'px-4 py-1.5 text-xs font-medium rounded-lg bg-brand-500 hover:bg-brand-400 disabled:opacity-40 disabled:cursor-not-allowed text-white transition-colors shrink-0'
export const QUIET = 'px-3 py-1.5 text-xs rounded-lg border border-zinc-700 text-zinc-300 hover:text-zinc-100 hover:border-zinc-500 disabled:opacity-40 disabled:cursor-not-allowed transition-colors shrink-0'

/** Jobs of this window whose outcome has not been on screen: the part that started one may be closed by its end. */
const untold = new Set<string>()
export const told = (id: string) => { untold.delete(id) }
/** The part of the screen that was open last. A job that ends while the screen is closed is told there. */
let lastPart: string | null = null
export const partLeft = () => untold.size > 0 ? lastPart : null
export const partOpened = (part: string | null) => { lastPart = part }
/** Another project was opened: what ends now is not about this one. */
export const forgetJobs = () => { untold.clear(); lastPart = null }

/** What a part finds when it is opened: a job that runs, or one that ended while it was closed. */
export async function leftBehind<T>(status: () => Promise<HubJob<T>>, kinds: string[]): Promise<string | null> {
  const job = await status()
  return job.id && kinds.includes(job.kind ?? '') && untold.has(job.id) ? job.id : null
}

/** Follow a job to its end. Throws if it failed or a newer one took its place. */
export async function follow<T>(
  status: () => Promise<HubJob<T>>, id: string, onProgress: (job: HubJob<T>) => void,
): Promise<HubJob<T>> {
  untold.add(id)
  for (;;) {
    const job = await status()
    if (job.id !== id) { told(id); throw new Error('superseded') }
    if (!job.running) return job
    onProgress(job)
    await new Promise(resolve => window.setTimeout(resolve, 400))
  }
}

export function stageText(t: (key: string, vars?: Record<string, string | number>) => string, job: HubJob<unknown> | null): string {
  if (!job?.stage) return t('hubTab.stage.connecting')
  if (job.stage === 'photos' || job.stage === 'hashing') return t(`hubTab.stage.${job.stage}`, { n: job.done ?? 0, total: job.total ?? 0 })
  if (job.stage === 'sending' || job.stage === 'receiving') return t(`hubTab.stage.${job.stage}`, { n: job.total ? Math.min(100, Math.floor(100 * (job.done ?? 0) / job.total)) : 0 })
  return t(`hubTab.stage.${job.stage}`)
}

type Words = (key: string, vars?: Record<string, string | number>) => string

/** What a failed call says: `api.ts` throws the body, which is `{"detail": "…", "code": "…"}`. */
export function refusal(e: unknown): { detail: string; code?: string; address?: string } {
  const text = e instanceof Error ? e.message : String(e)
  try {
    const said = JSON.parse(text)
    return { detail: typeof said.detail === 'string' ? said.detail : text, code: said.code ?? undefined, address: said.address ?? undefined }
  } catch {
    return { detail: text }
  }
}
/** In the user's language where the code is known, otherwise as the backend puts it. */
export function errorText(e: unknown, t?: Words): string {
  const { detail, code } = refusal(e), key = `hubTab.wrong.${code}`
  return t && code && t(key) !== key ? t(key) : detail
}
/** A job that failed, for `errorText`. */
export const failed = (error: HubJob<unknown>['error']) => new Error(JSON.stringify({ detail: error?.message ?? '', code: error?.code }))
