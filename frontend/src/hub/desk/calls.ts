/**
 * How the components of the desktop app reach the hub: `api.ts` sends all its calls through here.
 * Each names the tree it is about. Changes go one after the other, because the first one of a draft
 * gives the reader another tree, and the next has to go there; the numbers in it are the same.
 */
import { setOpenProject, setSend } from '../../api'
import { ApiError, describeCall, documentCall, dropCall, OTHER_TREE, pageCall, type Call } from '../api'

export interface Host {
  /** With whom the tree begins. */
  start: () => Promise<number | null>
  /** What the reader is told, in their language. */
  words: (error: ApiError) => string
  /** Nothing the page knows about this tree may be true any more. */
  lost: () => void
  /** All changes that were made so far have an answer. `error`: that of the last one. */
  settled: () => void
  failed: (error: ApiError) => void
  /** Whether the reader may see photos and events, or everything there is. */
  sees: (what: 'photos' | 'everything') => boolean
  /** The change has made a draft. */
  begun: () => void
}
let host: Host | null = null, tree = ''
/** Counts the trees that were opened: a change that still waits belongs to the one it was made in. */
let opened = 0
let last: Promise<unknown> = Promise.resolve(), waiting = 0
/** A document of which not all pages have arrived. Pressed again, the same files go on where it stopped. */
let half: { files: File[]; about: string; id: number; pages: number; at: number } | null = null

/** From now on everything is about this tree. `same`: the draft that was just begun from the one before, so the numbers are the same. */
export function openTree(id: string, by: Host, same = false) {
  if (id !== tree && !same) opened++
  host = by
  follow(id)
}
export const treeNow = () => tree
function follow(id: string) { tree = id; setOpenProject(id) }

/** Also for what only the hub has: in its turn among the other changes, to the same tree. */
export async function send(url: string, init?: RequestInit): Promise<Response> {
  // The tree asks the project for the person it begins with.
  if (url === '/api/projects') return Response.json([{ id: 'hub', name: '', created: '', is_active: true, default_proband_id: await host!.start().catch(() => null) }])
  const reads = (init?.method ?? 'GET') === 'GET'
  // The components of the desktop app ask for all there is about somebody. What the hub would refuse is empty here.
  const path = url.split('?')[0], needs = /^\/api\/(documents|notes|sources|document-types)\b|\/(documents|citations|notes)$/.test(path) ? 'everything'
    : /^\/api\/(images|events|clusters|connections)\b|\/events$/.test(path) ? 'photos' : null
  if (reads && needs && !host!.sees(needs)) return Response.json(path === '/api/images' ? { total: 0, page: 1, page_size: 0, items: [] } : [])
  try {
    return await (reads ? reach(url, init) : change(url, init!))
  } catch (e) {
    const error = e instanceof ApiError ? e : new ApiError(500)
    // The components show an error as they find it.
    error.name = ''
    error.message = host!.words(error)
    if (error.status === 404 || error.status === 409) host!.lost()
    if (!reads) host!.failed(error)
    throw error
  }
}
setSend(send)

async function reach(url: string, init?: RequestInit): Promise<Response> {
  const address = new URL(url, location.origin)
  address.searchParams.set('project', tree)
  // The desktop app calls it JSON also when nothing is sent, and the hub takes a body at its word.
  const said = init?.body == null ? { ...init, headers: undefined } : init
  let response: Response
  try { response = await fetch(address.pathname + address.search, said) } catch { throw new ApiError(0) }
  if (response.ok) return response
  const why = await response.json().catch(() => null)
  throw new ApiError(response.status, typeof why?.detail === 'string' ? why.detail : '')
}

async function change(url: string, init: RequestInit): Promise<Response> {
  const at = opened
  const one = async (to: string, what: RequestInit) => {
    if (at !== opened) throw new ApiError(409, OTHER_TREE)
    const response = await reach(to, what), now = response.headers.get('X-Tree')
    if (now && now !== tree && at === opened) { follow(now); host!.begun() }
    return response
  }
  const turn = last.then(async () => {
    if (!(init.body instanceof FormData)) return one(url, init)
    const form = init.body, files = form.getAll('files') as File[], text = (name: string) => (form.get(name) as string | null) || undefined
    const facts = { title: text('title'), doc_type: text('doc_type'), date: text('date') ?? text('year'), person_ids: (text('person_ids') ?? '').split(',').filter(Boolean).map(Number) }
    const about = JSON.stringify(facts), begun = half?.at === at && half.files[0] === files[0] ? half : null
    let response: Response | undefined
    // Each answer is read before the next call, or it would keep its connection.
    const then = async (...call: Call) => { await response?.text(); response = await one(...call) }
    if (!begun || begun.about !== about || begun.pages > files.length || begun.files.some((f, n) => f !== files[n])) {
      // Something else is to be sent now, so the beginning of the other one goes.
      if (begun) { half = null; await then(...dropCall(begun.id)) }
      await then(...documentCall(files[0], facts))
      half = { files: [files[0]], about, id: (await response!.clone().json()).id, pages: 1, at }
    }
    const { id } = half!
    for (const file of files.slice(half!.pages)) { await then(...pageCall(id, file)); half!.files.push(file); half!.pages++ }
    // The hub takes a file with its bare facts; what is written about it follows.
    const description = text('description')
    if (description) await then(...describeCall(id, description))
    half = null
    return response!
  })
  waiting++
  last = turn.catch(() => { /* told to whoever asked */ })
  try { return await turn } finally { if (!--waiting) host!.settled() }
}
