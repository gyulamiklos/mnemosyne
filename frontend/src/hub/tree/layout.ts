/**
 * Where everybody stands in the tree of one person. Pure: people and what is open go in,
 * coordinates come out (scripts/browser/mockup.mjs measures it in Node).
 *
 * The layout of TreeView.tsx could not be taken over: its cards have one fixed size, it shows one
 * of several marriages, and it hides only whole branches downwards. A phone needs a tree that
 * starts small and opens where it is touched.
 *
 *   - The chosen person is at 0,0. A generation is a row; ancestors have negative ones.
 *   - Ancestors stand close together above, the father's side left and the mother's side right.
 *   - Brothers and sisters of an ancestor open outwards, each with everything below them, and are
 *     pushed out until nothing overlaps. So opening a branch never moves the ancestors.
 *   - With `families` a father and a mother stand as far apart as their own parents need.
 */
import { birthOf, kinOf, type TreePeople } from './kin.ts'

export interface CardSize {
  width: number
  height: number
  /** Between two cards of a couple, between brothers and sisters, between generations. */
  coupleGap: number
  gap: number
  rowGap: number
  /**
   * Every couple of ancestors stands over its child, and two families are at least this far apart.
   * Without it the ancestors stand as close to the middle as they can.
   */
  families?: number
  /** The width of a portrait that is narrower than its card: the handle for brothers and sisters stays at it. */
  face?: number
}

/** `up` parents of an ancestor, `side` their brothers and sisters, `down` children. */
export type Branch = 'up' | 'side' | 'down'
export interface Toggle { branch: Branch; open: boolean; count: number }
export interface TreeNode {
  id: number
  /** The centre of the card. */
  x: number
  y: number
  row: number
  /** `line`: an ancestor. `blood`: a descendant of somebody here. `married`: joined by marriage. */
  role: 'root' | 'line' | 'blood' | 'married'
  /** For an ancestor and their side branch: 2 father, 3 mother, 4 father's father … (Ahnentafel). 0 below. */
  line: number
  toggles: Toggle[]
}
export interface CoupleEdge { a: number; b: number; x1: number; x2: number; y: number; /** Somebody stands between: the line runs under them. */ under: boolean }
export interface ChildrenEdge {
  parents: number[]
  /** Where the line leaves the parents, and the height at which it runs to the children. */
  x: number
  y: number
  barY: number
  children: { id: number; x: number; y: number }[]
}
export interface TreeLayout {
  nodes: TreeNode[]
  couples: CoupleEdge[]
  families: ChildrenEdge[]
  bounds: { left: number; top: number; right: number; bottom: number }
}

/** What the reader has opened (true) or closed (false); the rest follows `depth`. */
export type OpenBranches = ReadonlyMap<string, boolean>
export const branchKey = (id: number, branch: Branch) => `${branch}:${id}`

export interface TreeDepth { up: number; down: number; /** Side branches of all ancestors. */ sides: boolean }
export const START_DEPTH: TreeDepth = { up: 2, down: 3, sides: false }
export const WHOLE_TREE: TreeDepth = { up: 99, down: 99, sides: true }

interface Placed { id: number; x: number; row: number; role: TreeNode['role']; line: number; toggles: Toggle[] }
/** Somebody and everything under them, x relative to them. */
interface Block { nodes: Placed[]; left: Map<number, number>; right: Map<number, number> }

export function layoutTree(people: TreePeople, root: number, size: CardSize, depth: TreeDepth, open: OpenBranches): TreeLayout {
  const half = size.width / 2
  const couple = size.width + size.coupleGap
  const kin = (id: number) => kinOf(people, id)
  const isOpen = (id: number, branch: Branch, byDepth: boolean) => open.get(branchKey(id, branch)) ?? byDepth
  /** Everybody is drawn once, also when cousins married. */
  const seen = new Set<number>([root])

  // ── Blocks and their outlines ─────────────────────────────────────────────────
  const outline = (nodes: Placed[]): Block => {
    const left = new Map<number, number>(), right = new Map<number, number>()
    for (const n of nodes) {
      left.set(n.row, Math.min(left.get(n.row) ?? Infinity, n.x - half))
      right.set(n.row, Math.max(right.get(n.row) ?? -Infinity, n.x + half))
    }
    return { nodes, left, right }
  }
  /** How far `block` has to go so that it stands clear of `others` on the given side. */
  const clear = (others: Block, block: Block, side: 1 | -1, gap = size.gap): number => {
    let shift = -Infinity
    for (const row of block.left.keys()) {
      const mine = side > 0 ? block.left.get(row)! : -block.right.get(row)!
      const theirs = side > 0 ? others.right.get(row) : others.left.get(row)
      if (theirs != null) shift = Math.max(shift, theirs * side + gap - mine)
    }
    return shift * side
  }
  const moved = (block: Block, dx: number): Placed[] => block.nodes.map(n => ({ ...n, x: n.x + dx }))

  function descendantsOf(id: number, found = new Set<number>()): Set<number> {
    for (const child of kin(id).children) if (!found.has(child)) { found.add(child); descendantsOf(child, found) }
    return found
  }

  /** One person with their marriages beside them and their children below. */
  function family(id: number, row: number, line: number, level: number, role: TreeNode['role']): Block {
    const spouses = kin(id).spouses.filter(s => !seen.has(s))
    for (const s of spouses) seen.add(s)
    // The first of two marriages stands on the left, so that both touch the person they share.
    const before = spouses.length > 1 ? spouses.slice(0, 1) : []
    const after = spouses.slice(before.length)
    const beside = new Map<number, number>([...before.map(s => [s, -couple] as const), ...after.map((s, i) => [s, (i + 1) * couple] as const)])

    const mine: Placed = { id, x: 0, row, role, line, toggles: [] }
    const nodes: Placed[] = [mine, ...spouses.map(s => ({ id: s, x: beside.get(s)!, row, role: 'married' as const, line: 0, toggles: [] }))]

    const children = kin(id).children.filter(c => !seen.has(c))
    if (children.length) {
      const shown = isOpen(id, 'down', level < depth.down)
      mine.toggles.push({ branch: 'down', open: shown, count: descendantsOf(id).size })
      if (shown) {
        for (const c of children) seen.add(c)
        const partner = (c: number) => kin(c).parents.find(p => p !== id && beside.has(p))
        const from = (c: number) => { const p = partner(c); return p == null ? 0 : beside.get(p)! / 2 }
        const ordered = [...children].sort((a, b) => from(a) - from(b))
        let row1 = outline([])
        const at: number[] = []
        for (const c of ordered) {
          const block = family(c, row + 1, line, level + 1, 'blood')
          const x = at.length ? clear(row1, block, 1) : 0
          at.push(x)
          row1 = outline([...row1.nodes, ...moved(block, x)])
        }
        const middle = ordered.reduce((sum, c) => sum + from(c), 0) / ordered.length
        nodes.push(...moved(row1, middle - (at[0] + at[at.length - 1]) / 2))
      }
    }
    return outline(nodes)
  }

  // ── The person, and brothers and sisters on both sides by age ─────────────────
  let all = family(root, 0, 0, 0, 'root')
  const add = (block: Block, dx: number) => { all = outline([...all.nodes, ...moved(block, dx)]) }
  const rootNode = all.nodes[0]
  const siblings = kin(root).siblings
  if (siblings.length) {
    const shown = isOpen(root, 'side', true)
    rootNode.toggles.push({ branch: 'side', open: shown, count: siblings.length })
    if (shown) {
      const born = (id: number) => birthOf(people.person.get(id))
      const older = siblings.filter(s => born(s) < born(root)).reverse(), younger = siblings.filter(s => born(s) >= born(root))
      for (const s of siblings) seen.add(s)
      for (const [side, list] of [[-1, older], [1, younger]] as const) {
        for (const s of list) { const block = family(s, 0, 0, 1, 'blood'); add(block, clear(all, block, side)) }
      }
    }
  }

  // ── Ancestors: a row at a time, as close to the middle as their children allow ─
  interface Ancestor { id: number; x: number; line: number; child: number }
  const rows: Ancestor[][] = [[{ id: root, x: 0, line: 1, child: 0 }]]
  const placed = new Map<number, Placed>([[root, rootNode]]), parentsOf = new Map<number, number[]>()
  const couples: [number, number][] = []
  for (let up = 1; rows[up - 1].length; up++) {
    const next: Ancestor[] = []
    for (const side of [-1, 1] as const) {
      /** How far this side is taken, from the middle. */
      let edge = size.gap / 2
      const from = rows[up - 1].filter(a => up === 1 || Math.sign(a.x) === side).sort((a, b) => Math.abs(a.x) - Math.abs(b.x))
      for (const child of from) {
        const parents = kin(child.id).parents.filter(p => !seen.has(p) || placed.has(p))
        const fresh = parents.filter(p => !seen.has(p))
        if (!fresh.length) continue
        const shown = isOpen(child.id, 'up', up <= depth.up)
        if (side < 0 || up > 1) placed.get(child.id)!.toggles.push({ branch: 'up', open: shown, count: fresh.length })
        if (!shown) continue
        if (up === 1) {
          // The two parents stand on either side of the middle; one alone stands on it.
          if (side > 0) continue
          fresh.forEach((id, i) => next.push({ id, x: fresh.length === 1 ? 0 : (i ? 1 : -1) * couple / 2, line: 2 + Number(people.person.get(id)?.sex === 'F' || i > 0), child: root }))
        } else {
          // Who was married twice stands on the outside, next to the other marriage.
          const pair = side < 0 ? [...fresh].reverse() : [...fresh]
          if (pair.length === 2 && kin(pair[0]).spouses.length > 1 && kin(pair[1]).spouses.length === 1) pair.reverse()
          const inner = Math.max(edge + half, Math.abs(child.x) - (pair.length - 1) * couple / 2)
          pair.forEach((id, i) => next.push({ id, x: side * (inner + i * couple), line: child.line * 2 + Number(people.person.get(id)?.sex === 'F'), child: child.id }))
          edge = inner + (pair.length - 1) * couple + half + size.gap
        }
        for (const id of fresh) seen.add(id)
        if (fresh.length === 2) couples.push([fresh[0], fresh[1]])
      }
    }
    // One known parent of the root stands in the middle; the row above needs a side for them.
    for (const a of next) {
      parentsOf.set(a.child, [...(parentsOf.get(a.child) ?? []), a.id])
      if (a.x === 0) a.x = a.line % 2 ? 0.01 : -0.01
      const node: Placed = { id: a.id, x: a.x, row: -up, role: 'line', line: a.line, toggles: [] }
      placed.set(a.id, node)
    }
    rows.push(next)
  }
  if (size.families != null) {
    /** An ancestor in the middle, everybody above them on both sides. The order from left to right stays. */
    const above = (id: number): Block => {
      const mine = outline([{ ...placed.get(id)!, x: 0 }])
      const pair = (parentsOf.get(id) ?? []).sort((a, b) => placed.get(a)!.x - placed.get(b)!.x)
      if (!pair.length) return mine
      if (pair.length === 1) return outline([...mine.nodes, ...above(pair[0]).nodes])
      const [left, right] = pair.map(above)
      const apart = Math.max(couple, clear(left, right, 1, size.families)) / 2
      return outline([...mine.nodes, ...moved(left, -apart), ...moved(right, apart)])
    }
    for (const { id, x } of above(root).nodes) if (id !== root) placed.get(id)!.x = x
  }
  all = outline([...all.nodes, ...[...placed.values()].filter(n => n !== rootNode)])

  // ── Side branches: outwards, the nearest generation first ─────────────────────
  for (let up = 1; up < rows.length; up++) {
    for (const a of rows[up]) {
      const side: 1 | -1 = a.x < 0 ? -1 : 1
      const node = placed.get(a.id)!
      const { parents, siblings: found } = kin(a.id)
      // Brothers and sisters hang from the parents, so those have to be in sight.
      if (!parents.some(p => placed.has(p))) continue
      const list = found.filter(s => !seen.has(s))
      if (!list.length) continue
      const shown = isOpen(a.id, 'side', depth.sides)
      node.toggles.push({ branch: 'side', open: shown, count: list.length })
      if (!shown) continue
      for (const s of list) seen.add(s)
      // The children of an earlier or later marriage go last, with that parent above them.
      const full = list.filter(s => parents.every(p => kin(s).parents.includes(p)))
      const others = list.filter(s => !full.includes(s))
      for (const s of side < 0 ? full.reverse() : full) {
        const block = family(s, -up, a.line, up, 'blood')
        add(block, clear(all, block, side))
      }
      for (const s of others) {
        const block = family(s, -up, a.line, up, 'blood')
        const x = clear(all, block, side)
        add(block, x)
        for (const p of kin(s).parents) {
          if (seen.has(p) || placed.has(p)) continue
          seen.add(p)
          const step = outline([{ id: p, x: 0, row: -up - 1, role: 'married', line: 0, toggles: [] }])
          const shared = kin(s).parents.find(q => placed.has(q))
          const near = shared == null ? x : placed.get(shared)!.x + side * couple
          const free = clear(all, step, side)
          add(step, side > 0 ? Math.max(near, free === -Infinity ? near : free - size.gap + size.coupleGap) : Math.min(near, free === Infinity ? near : free + size.gap - size.coupleGap))
        }
      }
    }
  }

  // ── Lines ─────────────────────────────────────────────────────────────────────
  const step = size.height + size.rowGap
  const nodes: TreeNode[] = all.nodes.map(n => ({ id: n.id, x: Math.round(n.x), y: n.row * step, row: n.row, role: n.role, line: n.line, toggles: n.toggles }))
  const at = new Map(nodes.map(n => [n.id, n]))
  const pairs = new Map<string, [TreeNode, TreeNode]>()
  for (const n of nodes) for (const s of kin(n.id).spouses) {
    const other = at.get(s)
    if (other && other.row === n.row) pairs.set([n.id, s].sort((a, b) => a - b).join('-'), n.x < other.x ? [n, other] : [other, n])
  }
  const coupleEdges: CoupleEdge[] = [...pairs.values()].map(([a, b]) => {
    const under = nodes.some(n => n.row === a.row && n.x > a.x && n.x < b.x)
    return { a: a.id, b: b.id, x1: under ? a.x : a.x + half, x2: under ? b.x : b.x - half, y: under ? a.y + size.height / 2 + 9 : a.y, under }
  })

  const byParents = new Map<string, ChildrenEdge>()
  for (const n of nodes) {
    const parents = kin(n.id).parents.map(p => at.get(p)).filter(p => p != null).filter(p => p.row === n.row - 1)
    if (!parents.length) continue
    const key = parents.map(p => p.id).sort((a, b) => a - b).join('-')
    let edge = byParents.get(key)
    if (!edge) {
      const pair = coupleEdges.find(c => parents.length === 2 && parents.some(p => p.id === c.a) && parents.some(p => p.id === c.b))
      edge = {
        parents: parents.map(p => p.id),
        x: parents.reduce((sum, p) => sum + p.x, 0) / parents.length,
        y: pair ? pair.y : parents[0].y + size.height / 2,
        barY: 0, children: [],
      }
      byParents.set(key, edge)
    }
    edge.children.push({ id: n.id, x: n.x, y: n.y - size.height / 2 })
  }
  // Lines of one gap that would run into each other get heights of their own, the wider one higher.
  const gaps = new Map<number, ChildrenEdge[]>()
  for (const e of byParents.values()) { const y = e.children[0].y; gaps.set(y, [...(gaps.get(y) ?? []), e]) }
  for (const [y, edges] of gaps) {
    const span = (e: ChildrenEdge) => { const xs = [e.x, ...e.children.map(c => c.x)]; return [Math.min(...xs), Math.max(...xs)] }
    const lanes: ChildrenEdge[][] = []
    for (const e of edges.sort((a, b) => (span(a)[1] - span(a)[0]) - (span(b)[1] - span(b)[0]))) {
      const [l, r] = span(e)
      let lane = 0
      lanes.forEach((others, i) => { if (others.some(o => { const [ol, or] = span(o); return l < or + 6 && ol < r + 6 })) lane = i + 1 })
      ;(lanes[lane] ??= []).push(e)
    }
    lanes.forEach((lane, i) => { for (const e of lane) e.barY = y - size.rowGap * (i + 1) / (lanes.length + 1) })
  }

  const xs = nodes.map(n => n.x), ys = nodes.map(n => n.y)
  return {
    nodes, couples: coupleEdges, families: [...byParents.values()],
    bounds: { left: Math.min(...xs) - half, right: Math.max(...xs) + half, top: Math.min(...ys) - size.height / 2, bottom: Math.max(...ys) + size.height / 2 },
  }
}

/** The line from the parents to one child: with corners (rounded by `radius`), or one calm curve. */
export function childPath(edge: ChildrenEdge, child: ChildrenEdge['children'][number], style: 'corner' | 'curve' = 'corner', radius = 10): string {
  const { x, y, barY } = edge
  if (Math.abs(child.x - x) < 1) return `M${x} ${y}V${child.y}`
  if (style === 'curve') return `M${x} ${y}V${barY - 14}C${x} ${barY + 14} ${child.x} ${barY - 14} ${child.x} ${barY + 14}V${child.y}`
  const side = Math.sign(child.x - x), r = Math.min(radius, Math.abs(child.x - x) / 2, barY - y, child.y - barY)
  return `M${x} ${y}V${barY - r}Q${x} ${barY} ${x + side * r} ${barY}H${child.x - side * r}Q${child.x} ${barY} ${child.x} ${barY + r}V${child.y}`
}

export function couplePath(edge: CoupleEdge): string {
  if (!edge.under) return `M${edge.x1} ${edge.y}H${edge.x2}`
  return `M${edge.x1} ${edge.y - 9}V${edge.y}H${edge.x2}V${edge.y - 9}`
}
