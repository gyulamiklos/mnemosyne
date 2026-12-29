/**
 * Photos on their way to the hub. They go one after the other and outside of the page that shows
 * them, so somebody can look around meanwhile. After a lost connection each is sent again until it
 * has arrived: the hub knows a photo by its content, so nothing is there twice.
 */
import { useSyncExternalStore } from 'react'
import { copyOf } from '../fileCopy'
import { ApiError, DRAFT_FROZEN, OTHER_TREE } from './api'

/** The limit of hub/submissions.py. Checked here too, so that nobody waits for a refusal. */
const MAX_PHOTO_BYTES = 30 * 2 ** 20
const LONGEST_PAUSE = 30, THUMB = 480

export type Trouble = 'tooLarge' | 'notPhoto' | 'unreadable' | 'full' | 'expired' | 'frozen' | 'failed'
export interface Item {
  id: number
  /** What was chosen: only what it is called. Its content may be out of reach a moment later, so `copy` is shown and sent. */
  file: File
  /** Null if it cannot be read; nothing once it has arrived. */
  copy?: Promise<File | null>
  /** A small picture of it, null while it is made or if this browser cannot read it. */
  thumb: string | null
  state: 'chosen' | 'waiting' | 'sending' | 'retrying' | 'sent' | 'failed'
  part: number
  trouble?: Trouble
}
export type Send = (file: File, onPart: (part: number) => void) => Promise<void>
export type Phase = 'choose' | 'chosen' | 'sending' | 'failed' | 'done'
/** `note`: what is said about all of them. */
export interface Sending { items: Item[]; phase: Phase; sent: number; failed: number; note: string }

/** What concerns every photo and not this one. */
const STOPS_ALL: Trouble[] = ['expired', 'full', 'frozen']
/** Sending the same file again would end the same way. */
export const HOPELESS: Trouble[] = ['tooLarge', 'notPhoto', 'unreadable']

function troubleOf({ status, detail }: ApiError): Trouble | 'again' | 'later' {
  if (status === 401) return 'expired'
  if (status === 413) return 'tooLarge'
  if (status === 415 || (status === 422 && detail === 'The picture is damaged')) return 'notPhoto'
  if (status === 507) return 'full'
  if (status === 409) return detail === DRAFT_FROZEN ? 'frozen' : detail === OTHER_TREE ? 'again' : 'failed'
  return status === 0 || status === 429 || status >= 500 ? 'later' : 'failed'
}
/** A browser that runs out of room drops a copy, which looks like a lost connection while sending. */
const readable = (file: File) => file.slice(0, 1).arrayBuffer().then(() => true, () => false)

async function small(file: File): Promise<string | null> {
  try {
    const picture = await createImageBitmap(file, { resizeWidth: THUMB, resizeQuality: 'medium' })
    const canvas = document.createElement('canvas')
    canvas.width = picture.width; canvas.height = picture.height
    canvas.getContext('2d')!.drawImage(picture, 0, 0)
    picture.close()
    const made = await new Promise<Blob | null>(done => canvas.toBlob(done, 'image/jpeg', 0.8))
    return made && URL.createObjectURL(made)
  } catch { return null }      // a format only the hub reads
}

const NOTHING: Sending = { items: [], phase: 'choose', sent: 0, failed: 0, note: '' }
let now = NOTHING, lastId = 0, sendNow: Send | null = null, running = false
/** Changes when everything is forgotten: whatever was still under way belongs to nobody any more. */
let round = 0, wake: (() => void) | null = null, drawing: Promise<void> = Promise.resolve()
const listeners = new Set<() => void>()

const busyOf = (items: Item[]) => items.some(i => i.state === 'waiting' || i.state === 'sending' || i.state === 'retrying')
const warn = (e: BeforeUnloadEvent) => e.preventDefault()
const online = () => wake?.()

function set(items: Item[], note = now.note) {
  const was = busyOf(now.items), busy = busyOf(items), failed = items.filter(i => i.state === 'failed').length
  now = { items, note, failed, sent: items.filter(i => i.state === 'sent').length, phase: !items.length ? 'choose' : busy ? 'sending' : items.some(i => i.state === 'chosen') ? 'chosen' : failed ? 'failed' : 'done' }
  if (busy !== was) {
    const how = busy ? 'addEventListener' : 'removeEventListener'
    window[how]('beforeunload', warn as EventListener); window[how]('online', online)
  }
  listeners.forEach(l => l())
}
const change = (id: number, to: Partial<Item>) => set(now.items.map(i => i.id === id ? { ...i, ...to } : i))

const pause = (seconds: number) => new Promise<void>(resolve => {
  const go = () => { clearTimeout(timer); wake = null; resolve() }
  const timer = setTimeout(go, seconds * 1000)
  wake = go
})

/** What ended it, or nothing once it has arrived. */
async function sendOne({ id, copy }: Item, mine: number): Promise<Trouble | undefined> {
  const file = await copy
  if (mine !== round) return
  if (!file) return 'unreadable'
  for (let attempt = 0, again = 0; ; attempt++) {
    if (!await readable(file)) return 'unreadable'
    if (mine !== round) return
    change(id, { state: 'sending', part: 0, trouble: undefined })
    try {
      return void await sendNow!(file, part => { if (mine === round) change(id, { part }) })
    } catch (error) {
      const what = troubleOf(error instanceof ApiError ? error : new ApiError(400))
      if (what === 'again' && again++ < 5) continue
      if (what !== 'later') return what === 'again' ? 'failed' : what
    }
    if (mine !== round) return
    change(id, { state: 'retrying' })
    await pause(Math.min(2 ** (attempt + 1), LONGEST_PAUSE))
    if (mine !== round) return
  }
}

async function run() {
  if (running) return
  running = true
  const mine = round
  for (let next; mine === round && (next = now.items.find(i => i.state === 'waiting'));) {
    const { id } = next, trouble = await sendOne(next, mine)
    if (mine !== round) break
    change(id, trouble ? { state: 'failed', trouble } : { state: 'sent', part: 1, copy: undefined })
    if (trouble && STOPS_ALL.includes(trouble)) set(now.items.map(i => i.state === 'waiting' ? { ...i, state: 'failed', trouble } : i))
  }
  running = false
  if (now.items.some(i => i.state === 'waiting')) void run()       // chosen after everything was forgotten
}

export const sending = {
  /**
   * While others are being sent, the new ones go with them. `place`: the photo that is chosen again.
   * Call it in the event that brings the files (fileCopy.ts).
   */
  add(files: Iterable<File>, place?: number) {
    const same = (a: File, b: File) => a.name === b.name && a.size === b.size && a.lastModified === b.lastModified
    // A phone gives a photo a new time each time it is chosen, and each way of choosing its own name.
    const again = (i: Item, f: File) => i.state === 'failed' && (same(i.file, f) || i.trouble === 'unreadable' && i.file.size === f.size && (place !== undefined || i.file.name === f.name))
    const items = [...now.items], more: Item[] = [], others: Item[] = [], state = busyOf(items) ? 'waiting' : 'chosen'
    const put = (at: number, item: Item) => { forgetThumb(items[at]); items[at] = item }
    for (const file of files) {
      if (items.some(i => i.state !== 'failed' && same(i.file, file)) || others.some(i => same(i.file, file))) continue
      const item: Item = file.size > MAX_PHOTO_BYTES ? { id: ++lastId, file, thumb: null, state: 'failed', trouble: 'tooLarge', part: 0 }
        : { id: ++lastId, file, copy: copyOf(file), thumb: null, state, part: 0 }
      const at = items.findIndex(i => again(i, file))
      more.push(item)
      if (at < 0) others.push(item); else put(at, item)
    }
    // Nothing tells that it is the same photo, but it was chosen for this place.
    const empty = items.findIndex(i => i.id === place && i.state === 'failed')
    if (empty >= 0 && others.length) put(empty, others.shift()!)
    set([...items, ...others])
    const mine = round, there = (id: number) => mine === round && now.items.some(i => i.id === id)
    for (const { id, copy } of more) void copy?.then(file => {
      if (!there(id)) return
      if (!file) { change(id, { state: 'failed', trouble: 'unreadable' }); return }
      // One after the other: a phone cannot hold twenty open photos of its camera.
      drawing = drawing.then(async () => {
        if (!there(id)) return
        const thumb = await small(file)
        if (thumb && there(id)) change(id, { thumb })
        else if (thumb) URL.revokeObjectURL(thumb)
      })
    })
  },
  remove(id: number) { now.items.filter(i => i.id === id).forEach(forgetThumb); set(now.items.filter(i => i.id !== id)) },
  start(send: Send) { sendNow = send; set(now.items.map(i => i.state === 'chosen' ? { ...i, state: 'waiting' } : i)); void run() },
  /** Those that failed, except where it would be for nothing. */
  retry(send: Send) { sendNow = send; set(now.items.map(i => i.state === 'failed' && !HOPELESS.includes(i.trouble!) ? { ...i, state: 'waiting', part: 0, trouble: undefined } : i)); void run() },
  say(note: string) { set(now.items, note) },
  /** Does not wait for the next attempt. */
  hurry: () => wake?.(),
  /** What has arrived is with the family or the administrator now: the page that says “only you see it” is of before. */
  passedOn() { if (now.phase === 'done') sending.clear() },
  clear() { round++; now.items.forEach(forgetThumb); set([], ''); wake?.() },
}
const forgetThumb = (i: Item) => { if (i.thumb) URL.revokeObjectURL(i.thumb) }

export const useSending = () => useSyncExternalStore(l => { listeners.add(l); return () => { listeners.delete(l) } }, () => now)
