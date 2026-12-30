/**
 * The family tree on a phone. The tree is never drawn so small that nobody can be read; the whole of
 * it is in the strip under it (tree/Strip.tsx). A tap on somebody opens their sheet over the tree.
 */
import { useCallback, useRef, useState, type CSSProperties } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useSettings, useT } from '../SettingsContext'
import { Button, EmptyState, Icon, IconButton, Skeleton } from '../ui'
import { ApiError, faceUrl } from './api'
import { PRIMARY } from './bits'
import { useFamily, useMe, useMyChanges, type Family } from './data'
import { useFrame } from './frame'
import { PersonSheet } from './Person'
import { Portrait, useNameOf, yearsOf } from './people'
import { href, navigate, openOver, swapTop, useOverlay, useRoute } from './route'
import { SearchSheet } from './Search'
import { Sheet } from './Sheet'
import { Problem } from './states'
import type { Camera, Limits, View } from './tree/camera'
import { layoutTree, WHOLE_TREE, type CardSize, type Toggle, type TreeNode } from './tree/layout'
import { TreeStrip } from './tree/Strip'
import { TreeStage, useTree, type Opened } from './tree/TreeStage'

/** Four grandparents side by side are as wide as a phone. Every couple stands over its child. */
const PHONE: CardSize = { width: 88, height: 152, coupleGap: 6, gap: 12, rowGap: 42, families: 14 }
/** At `least` a name is still 10 px high; from `far` on it stands alone, larger and without the years. */
const LIMITS = { least: 0.7, far: 0.85 } satisfies Limits
/** How much of the sheet is seen when somebody is chosen: the portrait, the name, what can be done, and a little of what follows. More for a long name. */
const PEEK = 236, BELOW = 27
const TOOLS = 60, STRIP = 58

/** The tree as it was left, for whoever comes back from a person. */
let left: { opened: Opened; view: View } | null = null

/**
 * The size at which a whole name fits its card: as large as `most`, smaller for a long word or for more
 * than `LINES` lines, but never under `least`.
 */
const LINES = 3, sizes = new Map<string, number>()
let pen: CanvasRenderingContext2D | null
function fit(name: string, width: number, least: number, most: number): number {
  const key = `${name}/${width}`
  let size = sizes.get(key)
  if (size == null) {
    pen ??= document.createElement('canvas').getContext('2d')
    if (pen) pen.font = `600 100px ${getComputedStyle(document.body).fontFamily}`
    const long = (text: string) => (pen?.measureText(text).width || text.length * 55) / 100, words = name.split(/\s+/)
    const lines = (at: number) => words.reduce(([n, used], w) => used && used + long(` ${w}`) * at <= width ? [n, used + long(` ${w}`) * at] : [n + 1, long(w) * at], [0, 0])[0]
    size = Math.max(least, Math.min(most, width / Math.max(...words.map(long))))
    while (size > least && lines(size) > LINES) size = Math.max(least, size - 0.5)
    if (document.fonts.status === 'loaded') sizes.set(key, size)
  }
  return size
}

export function TreeScreen() {
  const t = useT(), family = useFamily(), me = useMe()
  if (family.data?.whole.start != null) return <Shown family={family.data} />
  if (family.isPending && !family.error) return <Coming />
  const missing = family.data || (family.error instanceof ApiError && family.error.status === 404)
  return <div className="grid h-full place-items-center">{missing
    ? <EmptyState icon="tree" title={t('hub.emptyTitle')} hint={t(me.role === 'administrator' ? 'hub.start.emptyAdmin' : 'hub.empty')} action={me.role === 'administrator' && <a href={href('settle')} className={PRIMARY}>{t('hub.start.toCode')}</a>} />
    : <Problem error={family.error} retry={() => family.refetch()} />}</div>
}

/** Prints that are still to come, where the first of them will lie. */
function Coming() {
  const t = useT()
  return (
    <div role="status" aria-busy="true" aria-label={t('hub.loading')} className="absolute inset-0 grid content-center justify-items-center gap-10 pb-28">
      {[4, 2, 3].map(n => <div key={n} className="flex gap-3">{Array.from({ length: n }, (_, i) => <Skeleton key={i} className="h-32 w-[5.25rem]" />)}</div>)}
    </div>
  )
}

function Shown({ family }: { family: Family }) {
  const t = useT(), nameOf = useNameOf(), { nameOrder } = useSettings()
  const { width, height } = useFrame(), { id } = useRoute(), { person, whole } = family
  const start = whole.start!, root = person.has(Number(id)) ? Number(id) : start
  const sheet = useOverlay('sheet'), search = useOverlay('search'), changes = useMyChanges()
  const chosen = person.get(Number(sheet.value)), before = left?.opened.root === root ? left : null
  const tree = useTree(family, root, PHONE, before?.opened), { layout, setWhole } = tree
  const camera = useRef<Camera>(null)
  const [head, setHead] = useState(0), peek = Math.min(Math.max(PEEK, head + BELOW), height * 0.6)
  const { left: from, right: to } = layout.bounds, strip = to - from > width * 1.4
  // Somebody who was found can stand in a branch that is not open.
  if (chosen && !tree.whole && !layout.nodes.some(n => n.id === chosen.id) && inWholeTree(family, root, chosen.id)) setWhole(true)

  const toggleWhole = () => {
    setWhole(!tree.whole)
    // After the cards have been placed.
    requestAnimationFrame(() => requestAnimationFrame(() => tree.whole ? camera.current?.home() : camera.current?.overview(LIMITS.least)))
  }
  const name = useCallback((n: number) => nameOf(person.get(n)!), [person, nameOrder, t])
  const renderCard = useCallback((n: TreeNode, { selected }: { selected: boolean }) => {
    const p = person.get(n.id)!, called = nameOf(p)
    return (
      <span className="print" data-root={n.role === 'root' || undefined} data-chosen={selected || undefined}>
        <Print project={whole.tree} face={p.face} shape={p.face_shape} person={p} />
        <span className="print-text">
          <span className="print-name" style={{ '--near': `${fit(called, PHONE.width - 11, 11.5, 15)}px`, '--far': `${fit(called, PHONE.width - 7, 14.5, 24)}px` } as CSSProperties}>{called}</span>
          <span className="print-years">{yearsOf(p)}{changes.has(n.id) && <Icon name="edit" className="ml-1 inline size-3.5 align-[-2px]" />}</span>
        </span>
      </span>
    )
  }, [person, whole.tree, changes, nameOrder, t])
  // Whoever has not said who they are must not take the person it begins with for themselves.
  const title = root === start && whole.me == null ? t('hub.nav.tree') : t('hub.tree.of', { name: name(root) })
  const handleLabel = useCallback((h: Toggle, n: TreeNode) => t(`hub.tree.${h.branch}.${h.open ? 'close' : 'open'}`, { name: name(n.id), n: h.count }), [t, name])
  const label = useCallback((n: number) => [name(n), yearsOf(person.get(n)!)].filter(Boolean).join(', '), [name, person])
  const familyName = useCallback((n: number) => person.get(n)?.last_name, [person])
  const leave = useCallback((opened: Opened, view: View) => { left = { opened, view } }, [])
  return (
    <>
      <h1 className="pointer-events-none absolute left-2 top-[calc(0.375rem+var(--safe-top))] z-10 max-w-[calc(100%-1rem)] rounded-md bg-page/85 px-2 py-1 text-sm font-medium text-soft">{title}</h1>
      <div className="tree-readable absolute inset-x-0 bottom-0 top-(--safe-top)">
        <TreeStage tree={tree} camera={camera} label={title} help={t('hub.tree.help')} selected={chosen?.id ?? null} onSelect={sheet.open} limits={LIMITS} startView={before?.view} onLeave={leave}
          inset={chosen ? { top: 40, bottom: peek } : { top: 44, bottom: TOOLS + (strip ? STRIP : 0) }}
          nameOf={label} handleLabel={handleLabel} renderHandle={renderHandle} renderCard={renderCard} />
      </div>
      <div className="tree-tools absolute inset-x-0 bottom-0" inert={!!chosen}>
        {root !== start && <div className="px-3 pb-2"><Button size="md" onClick={() => navigate(href('tree'))}>{t(whole.me != null ? 'hub.tree.me' : 'hub.tree.start')}</Button></div>}
        <div className="flex items-center gap-2 px-3 pb-2">
          <Button size="md" onClick={toggleWhole}>{t(tree.whole ? 'hub.tree.near' : 'hub.tree.whole')}</Button>
          <span className="flex-1" />
          <IconButton size="md" variant="secondary" icon="search" label={t('hub.tree.find')} onClick={() => search.open()} />
          <IconButton size="md" variant="secondary" icon="target" label={t(root === whole.me ? 'hub.tree.me' : 'hub.tree.center')} onClick={() => camera.current?.home()} />
        </div>
        {strip && <TreeStrip layout={layout} camera={camera} width={width} root={root} familyOf={familyName} label={t('hub.tree.strip')} />}
      </div>
      {chosen && (
        <Sheet title={nameOf(chosen)} hideTitle peek={peek} wide="side" onClose={sheet.close}>
          <PersonSheet key={chosen.id} id={chosen.id} known={chosen} project={whole.tree} onHead={setHead} />
        </Sheet>
      )}
    </>
  )
}

const renderHandle = (h: Toggle) => <span className="branch-mark" data-open={h.open || undefined}>{h.open ? <Icon name="minus" className="size-3" /> : `+${h.count}`}</span>

/** The face fills the upper part of its card; sharp also on a phone with many pixels. */
const Print = ({ project, face, shape, person }: { project: string; face?: number; shape?: number; person: Parameters<typeof Portrait>[0]['name'] }) =>
  <Portrait project={project} face={face ?? null} shape={shape} name={person} plain src={f => faceUrl(project, f, devicePixelRatio > 1.8 ? 320 : 160)} className="print-face text-3xl" />

const inWholeTree = (family: Family, root: number, id: number) => layoutTree(family, root, PHONE, WHOLE_TREE, new Map()).nodes.some(n => n.id === id)

/** Somebody was found by name while the tree is open: they are shown in it, and nobody is left behind. */
export function TreeSearch({ onClose }: { onClose: () => void }) {
  const client = useQueryClient(), family = useFamily().data, { id: rootId } = useRoute()
  const pick = (id: number) => {
    // They came after the tree was loaded.
    if (family && !family.person.has(id)) client.invalidateQueries({ queryKey: ['tree'] })
    const root = family?.person.has(Number(rootId)) ? Number(rootId) : family?.whole.start
    if (family && root != null && inWholeTree(family, root, id)) swapTop('sheet', id)
    // Not related by blood to anybody here, such as the parents of a wife: the tree is seen from them.
    else { navigate(href('tree', id), { replace: true }); openOver('sheet', id) }
  }
  return <SearchSheet onClose={onClose} onPick={pick} />
}
