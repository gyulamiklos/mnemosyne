/**
 * The family tree as a surface to move around on. It places the cards, draws the lines and handles
 * hands and keys; how a card, a line or a handle looks comes from the page that uses it.
 *
 * `useTree` holds whose tree it is and what is open. `TreeStage` shows it.
 */
import { memo, useCallback, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type Ref } from 'react'
import { useCamera, type Bounds, type Camera, type Inset, type Limits, type View } from './camera'
import type { TreePeople } from './kin'
import { branchKey, childPath, couplePath, layoutTree, START_DEPTH, WHOLE_TREE, type Branch, type CardSize, type OpenBranches, type Toggle, type TreeLayout, type TreeNode } from './layout'

export interface Opened { root: number; whole: boolean; branches: OpenBranches }

/** `before`: what was open when this tree was left. */
export function useTree(people: TreePeople, root: number, size: CardSize, before?: Opened | null) {
  const [open, setOpen] = useState<Opened>(before ?? { root, whole: false, branches: new Map() })
  // Another person's tree starts closed again.
  const now = useMemo(() => open.root === root ? open : { root, whole: open.whole, branches: new Map<string, boolean>() }, [open, root])
  const layout = useMemo(() => layoutTree(people, root, size, now.whole ? WHOLE_TREE : START_DEPTH, now.branches), [people, root, size, now])
  return {
    root, layout, size, whole: now.whole, opened: now,
    toggle: (id: number, t: Toggle) => setOpen({ ...now, branches: new Map(now.branches).set(branchKey(id, t.branch), !t.open) }),
    setWhole: (whole: boolean) => setOpen({ root, whole, branches: new Map() }),
  }
}
export type Tree = ReturnType<typeof useTree>

/** Where on its card a handle sits: parents above, children below, brothers and sisters on the outer edge. */
function spot(node: TreeNode, branch: Branch, size: CardSize): { x: number; y: number } {
  if (branch === 'up') return { x: 0, y: -size.height / 2 }
  if (branch === 'down') return { x: 0, y: size.height / 2 }
  const side = node.role === 'root' ? -1 : node.x < 0 ? -1 : 1
  return { x: side * (size.face ? size.face / 2 + 9 : size.width / 2), y: -size.height / 2 + 10 }
}

/** The nearest card in the direction of an arrow key. What lies straight ahead wins. */
function nearest(nodes: TreeNode[], from: TreeNode, key: string): TreeNode | undefined {
  const [dx, dy] = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[key]!
  let best: TreeNode | undefined, least = Infinity
  for (const n of nodes) {
    const ahead = (n.x - from.x) * dx + (n.y - from.y) * dy, aside = Math.abs((n.x - from.x) * dy + (n.y - from.y) * dx)
    if (ahead <= 1 || (dx && aside > 1)) continue
    if (ahead + aside * 0.6 < least) { least = ahead + aside * 0.6; best = n }
  }
  return best
}

/** How the page draws it. Functions that stay the same between two drawings spare the cards that did not change. */
interface Drawn {
  renderCard: (node: TreeNode, state: { selected: boolean }) => ReactNode
  renderHandle: (toggle: Toggle, node: TreeNode) => ReactNode
  handleLabel: (toggle: Toggle, node: TreeNode) => string
  /** The full name of a card for a screen reader, with the years. */
  nameOf: (id: number) => string
}

export function TreeStage({ tree, label, help, selected, onSelect, renderLines, inset, limits, startScale = 1, startView, onLeave, camera: outer, children, ...drawn }: Drawn & {
  tree: Tree
  label: string
  /** Said to a screen reader: which keys do what. */
  help: string
  selected: number | null
  onSelect: (id: number) => void
  /** SVG content in the coordinates of the layout. Without it: `TreeLines`. */
  renderLines?: (layout: TreeLayout) => ReactNode
  inset?: Inset
  limits?: Limits
  startScale?: number
  /** Where one was when this tree was left. */
  startView?: View | null
  onLeave?: (opened: Opened, view: View) => void
  camera?: Ref<Camera>
  children?: ReactNode
}) {
  const { layout, size, root } = tree
  const frame = useRef<HTMLDivElement>(null), layer = useRef<HTMLDivElement>(null)
  const camera = useCamera(frame, layer, layout.bounds, inset, limits)
  useImperativeHandle(outer, () => camera, [camera])
  const byId = useMemo(() => new Map(layout.nodes.map(n => [n.id, n])), [layout])
  const [focused, setFocused] = useState(root)
  const current = byId.has(focused) ? focused : root

  // A new tree starts with its person in the middle. Within one, the touched card stays where it is.
  const touched = useRef<number | null>(null), before = useRef<{ root: number; byId: Map<number, TreeNode> } | null>(null)
  const first = useRef(startView)
  useLayoutEffect(() => {
    const was = before.current
    before.current = { root, byId }
    if (!was) {
      const v = first.current
      if (v) camera.restore(v); else camera.home(startScale, true)
      return
    }
    const from = was.byId.get(was.root === root ? touched.current ?? root : root), to = byId.get(was.root === root ? touched.current ?? root : root)
    if (from && to && was.byId !== byId) camera.hold(from, to)
    if (was.root !== root) { setFocused(root); touched.current = null; requestAnimationFrame(() => camera.home(startScale)) }
  }, [byId, root, camera, startScale])

  // Only what is near the screen is drawn: hundreds of prints in one layer are too much for a phone to
  // shift. Written straight to the elements, as the camera does it, so that moving renders nothing.
  useLayoutEffect(() => {
    const cards = [...layer.current!.querySelectorAll<HTMLElement>('.tree-node')], away = cards.map(c => c.style.display === 'none')
    let kept: Bounds | null = null
    return camera.watch(seen => {
      if (kept && seen.left > kept.left && seen.right < kept.right && seen.top > kept.top && seen.bottom < kept.bottom) return
      const w = seen.right - seen.left, h = seen.bottom - seen.top
      kept = { left: seen.left - w * 0.3, right: seen.right + w * 0.3, top: seen.top - h * 0.3, bottom: seen.bottom + h * 0.3 }
      // Twice as far as what calls for the next look, so that a card is there before it is seen.
      const l = seen.left - w * 0.6 - size.width, r = seen.right + w * 0.6 + size.width, t = seen.top - h * 0.6 - size.height, b = seen.bottom + h * 0.6 + size.height
      layout.nodes.forEach((n, i) => {
        const far = n.x < l || n.x > r || n.y < t || n.y > b
        if (far !== away[i]) { away[i] = far; cards[i].style.display = far ? 'none' : '' }
      })
    })
  }, [layout, camera, size])

  // A sheet that opens would cover the chosen person; somebody who was found may stand far away.
  const covered = inset?.bottom ?? 0, right = inset?.right ?? 0, there = selected != null && byId.has(selected)
  useLayoutEffect(() => {
    const n = selected == null ? null : byId.get(selected)
    if (n) camera.reveal({ left: n.x - size.width / 2, right: n.x + size.width / 2, top: n.y - size.height / 2, bottom: n.y + size.height / 2 })
  }, [selected, there, covered, right, camera])       // not when the layout changes: `hold` has just placed it

  const focus = useCallback((id: number) => {
    setFocused(id)
    const card = frame.current?.querySelector<HTMLElement>(`[data-card="${id}"]`)
    if (card?.parentElement) card.parentElement.style.display = ''      // it may stand away from the screen
    card?.focus({ preventScroll: true })
    const n = byId.get(id)
    if (n) camera.reveal({ left: n.x - size.width, right: n.x + size.width, top: n.y - size.height, bottom: n.y + size.height })
  }, [byId, camera, size])

  function onKeyDown(e: KeyboardEvent) {
    if (e.altKey || e.ctrlKey || e.metaKey) return
    if (e.key.startsWith('Arrow')) {
      const to = nearest(layout.nodes, byId.get(current)!, e.key)
      e.preventDefault()
      if (to) focus(to.id)
    } else if (e.key === 'Home') { e.preventDefault(); focus(root) }
    else if (e.key === '+' || e.key === '=') camera.zoomBy(1.3)
    else if (e.key === '-') camera.zoomBy(1 / 1.3)
    else if (e.key === '0') camera.fit()
  }

  // The cards get functions that never change, and these ask for what is right now.
  const latest = useRef({ tree, onSelect })
  latest.current = { tree, onSelect }
  const pick = useCallback((id: number) => latest.current.onSelect(id), [])
  const toggle = useCallback((id: number, t: Toggle) => { touched.current = id; latest.current.tree.toggle(id, t) }, [])

  const opened = tree.opened, leaving = useRef(() => {})
  leaving.current = () => onLeave?.(opened, camera.view())
  useLayoutEffect(() => () => leaving.current(), [])

  const helpId = `tree-help-${root}`
  return (
    <div ref={frame} className="tree-stage" role="group" aria-label={label} aria-describedby={helpId} onKeyDown={onKeyDown}>
      <p id={helpId} className="sr-only">{help}</p>
      <div ref={layer} className="tree-layer">
        <svg key={layout.nodes.length} className="tree-lines" width="1" height="1" aria-hidden="true">
          {renderLines ? renderLines(layout) : <TreeLines layout={layout} />}
        </svg>
        {layout.nodes.map(n => <Card key={n.id} node={n} size={size} selected={n.id === selected} current={n.id === current} onFocus={setFocused} onPick={pick} onToggle={toggle} {...drawn} />)}
      </div>
      {children}
    </div>
  )
}

interface CardProps extends Drawn { node: TreeNode; size: CardSize; selected: boolean; current: boolean; onFocus: (id: number) => void; onPick: (id: number) => void; onToggle: (id: number, t: Toggle) => void }
/** Every layout makes its nodes anew, also those that stay as they were. */
const sameNode = (a: TreeNode, b: TreeNode) => a === b || (a.id === b.id && a.x === b.x && a.y === b.y && a.role === b.role && a.line === b.line
  && a.toggles.length === b.toggles.length && a.toggles.every((t, i) => t.branch === b.toggles[i].branch && t.open === b.toggles[i].open && t.count === b.toggles[i].count))
const Card = memo(function Card({ node: n, size, selected, current, onFocus, onPick, onToggle, renderCard, renderHandle, handleLabel, nameOf }: CardProps) {
  return (
    <div className="tree-node" style={{ width: size.width, height: size.height, transform: `translate(${n.x - size.width / 2}px, ${n.y - size.height / 2}px)` }}>
      <button type="button" data-card={n.id} tabIndex={current ? 0 : -1} aria-label={nameOf(n.id)} aria-current={selected || undefined}
        className="block size-full" onFocus={() => onFocus(n.id)} onClick={() => onPick(n.id)}>
        {renderCard(n, { selected })}
      </button>
      {n.toggles.map(t => {
        const at = spot(n, t.branch, size)
        return (
          <button key={t.branch} type="button" data-handle={`${t.branch}:${n.id}`} tabIndex={current ? 0 : -1} aria-expanded={t.open} aria-label={handleLabel(t, n)}
            className="tree-handle" style={{ left: size.width / 2 + at.x, top: size.height / 2 + at.y }} onClick={() => onToggle(n.id, t)}>
            {renderHandle(t, n)}
          </button>
        )
      })}
    </div>
  )
}, (a, b) => sameNode(a.node, b.node) && (Object.keys(b) as (keyof CardProps)[]).every(k => k === 'node' || a[k] === b[k]))

/** The lines in the colours of the look: `--tree-descent` and `--tree-marriage`. */
export function TreeLines({ layout, style = 'corner', radius }: { layout: TreeLayout; style?: 'corner' | 'curve'; radius?: number }) {
  return (
    <g fill="none" strokeWidth={1.75}>
      {layout.families.map(f => f.children.map(c => <path key={`${f.parents.join('-')}-${c.id}`} d={childPath(f, c, style, radius)} stroke="var(--tree-descent)" />))}
      {layout.couples.map(c => <path key={`${c.a}-${c.b}`} d={couplePath(c)} stroke="var(--tree-marriage)" />)}
    </g>
  )
}
