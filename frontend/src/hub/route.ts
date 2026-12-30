/**
 * Where the reader is, in the address after `#`: `#/person/40`, `#/tree/40?sheet=11&photo=5`.
 *
 * What lies over a page (a sheet, a photo, a form) is a parameter, the topmost one last. Opening one
 * adds a step to the browser's history, so the phone's back button closes the topmost thing, and so
 * do Esc and a cross. See `useOverlay`.
 */
import { useMemo, useSyncExternalStore } from 'react'

export type Screen = 'home' | 'signin' | 'invite' | 'tree' | 'people' | 'person' | 'photos' | 'events' | 'event' | 'draft' | 'review' | 'settle' | 'send' | 'members' | 'documents' | 'connections' | 'history'
const SCREENS: Screen[] = ['home', 'signin', 'invite', 'tree', 'people', 'person', 'photos', 'events', 'event', 'draft', 'review', 'settle', 'send', 'members', 'documents', 'connections', 'history']

/** `list` says which photos the viewer turns through: `all`, `person:40` or `event:6`. */
export type Overlay = 'sheet' | 'photo' | 'edit' | 'search' | 'message' | 'who' | 'menu' | 'settings' | 'leave' | 'invite' | 'member' | 'text' | 'give' | 'look' | 'undo' | 'restore' | 'gathering' | 'settling' | 'code' | 'name' | 'password' | 'myself'
export interface Route { screen: Screen; id: string | null; list: string; over: Map<Overlay, string> }

function parse(hash: string): Route {
  const [path, query] = hash.replace(/^#\/?/, '').split('?')
  const [screen, id] = path.split('/')
  const params = new URLSearchParams(query)
  const list = params.get('list') ?? 'all'
  params.delete('list')
  return { screen: SCREENS.find(s => s === screen) ?? 'home', id: id || null, list, over: new Map(params) as Map<Overlay, string> }
}

export const href = (screen: Screen, id?: string | number | null) => `#/${screen}${id == null ? '' : `/${id}`}`

function write(r: Route): string {
  const params = new URLSearchParams([...r.over])
  if (r.list !== 'all') params.set('list', r.list)
  return href(r.screen, r.id) + (params.size ? `?${params}` : '')
}

interface Step { key: number; /** How many steps of the hub lie before it. */ at: number; /** This step only laid something over the page. */ over?: boolean }
const listeners = new Set<() => void>()
const scrolls = new Map<number, number>()
let scroller: HTMLElement | null = null
let lastKey = 0
let step: Step
let current: { hash: string; key: number; route: Route }

function changed() {
  current = { hash: location.hash, key: step.key, route: parse(location.hash) }
  listeners.forEach(l => l())
}
function keepScroll() { if (scroller) scrolls.set(step.key, scroller.scrollTop) }

let holds: (() => boolean) | null = null
/** Asked before Back or Forward puts another page in the place of this one: true keeps the reader here. */
export function holdBack(asks: () => boolean) { holds = asks; return () => { if (holds === asks) holds = null } }

history.scrollRestoration = 'manual'
step = { key: ++lastKey, at: (history.state as Step | null)?.at ?? 0 }
history.replaceState(step, '')
current = { hash: location.hash, key: step.key, route: parse(location.hash) }
addEventListener('popstate', e => {
  // The browser has moved already, so staying means going the same steps the other way.
  const moved = step.at - ((e.state as Step | null)?.at ?? step.at), to = parse(location.hash)
  if (moved && (to.screen !== current.route.screen || to.id !== current.route.id) && holds?.()) { history.go(moved); return }
  keepScroll()
  // Without a state the address was typed or a plain link was followed.
  step = (e.state as Step | null) ?? { key: ++lastKey, at: step.at + 1 }
  lastKey = Math.max(lastKey, step.key)
  if (!e.state) history.replaceState(step, '')
  changed()
})

function go(to: string, { replace = false, over = false } = {}) {
  if (to === location.hash) return
  keepScroll()
  // In place of an address that was opened with something over it, there is still nothing behind it.
  const next: Step = replace ? { key: step.key, at: step.at, over: over && step.over } : { key: ++lastKey, at: step.at + 1, over }
  // What is laid over a page leaves the page where it stands. Another page in its place begins at the top.
  if (over && !replace) scrolls.set(next.key, scrolls.get(step.key) ?? 0)
  else if (replace && !over && parse(to).screen !== current.route.screen) scrolls.delete(step.key)
  step = next
  if (replace) history.replaceState(step, '', to)
  else history.pushState(step, '', to)
  changed()
}

export const navigate = (to: string, options?: { replace?: boolean }) => go(to, options)
/** Out of a finished form: back where one came from, or to a page if there is nothing behind. */
export const goBack = (fallback: string) => { if (step.key > 1) history.back(); else go(fallback, { replace: true }) }

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }
export const useRoute = (): Route => useSyncExternalStore(subscribe, () => current.route)

export function openOver(name: Overlay, value: string | number = '1', list?: string) {
  const over = new Map(current.route.over)
  const isTop = [...over.keys()].pop() === name
  if (!isTop) over.delete(name)
  over.set(name, String(value))
  go(write({ ...current.route, over, list: list ?? current.route.list }), { replace: isTop, over: true })
}

/** Something else in the place of the topmost thing: going back does not return to that one. */
export function swapTop(name: Overlay, value: string | number) {
  const over = new Map(current.route.over)
  over.delete([...over.keys()].pop()!)
  over.set(name, String(value))
  go(write({ ...current.route, over }), { replace: true, over: true })
}

/** Closes the topmost thing. True if there was one. */
export function closeTop(): boolean {
  const names = [...current.route.over.keys()]
  if (!names.length) return false
  if (step.over) history.back()
  else {
    // The address was opened with it: there is no step to go back to.
    const over = new Map(current.route.over)
    over.delete(names[names.length - 1])
    go(write({ ...current.route, over }), { replace: true })
  }
  return true
}

/** Closes this one, if it is still the topmost. An answer that comes late must not close what was opened since. */
export function closeOnly(name: Overlay, value: string) {
  const [top] = [...current.route.over].slice(-1)
  if (top?.[0] === name && top[1] === value) closeTop()
}
/** Asked before something that takes a while: whether the reader is still where they were. */
export function stays(): () => boolean {
  const { key } = current
  return () => current.key === key
}

/** One thing that can lie over the page: its value while it is open, and whether it is on top. */
export function useOverlay(name: Overlay) {
  const { over } = useRoute()
  const value = over.get(name) ?? null
  const top = [...over.keys()].pop() === name
  return useMemo(() => ({
    value, top,
    open: (to: string | number = '1', list?: string) => openOver(name, to, list),
    close: () => { if (current.route.over.has(name)) closeTop() },
  }), [name, value, top])
}

/** Call with the element that scrolls: it returns to where it stood when somebody goes back. */
export function setScroller(el: HTMLElement | null) { scroller = el }
export const useStep = () => useSyncExternalStore(subscribe, () => current.key)
export const scrollOf = (key: number) => scrolls.get(key) ?? 0
