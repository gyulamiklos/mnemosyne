/**
 * Where everybody stands from left to right in a tree that follows the branches (all three
 * looks). Pure: who is related to whom goes in, coordinates come out, so it can be measured in
 * Node (scripts/browser/layouts.mjs).
 *
 * Every family is laid out on its own and then moved beside the next one as a whole, until nobody
 * is closer than the gap of that row allows. So a couple stands over its child, the parents of two
 * different people never stand as close as the two of one couple, and the father's side is left of
 * the mother's side in every row.
 *
 * Aunts, uncles and cousins come last. Each brother or sister of an ancestor is a family of their
 * own and goes outwards, the father's to the left and the mother's to the right, the nearest first,
 * until there is room in every row. So they never move whoever stands already.
 */
import type { TreeGeometry } from './treeGeometry'

export interface RelationMaps {
  childrenOf: Map<number, number[]>
  parentsOf:  Map<number, number[]>
  spousesOf:  Map<number, number[]>
  siblingOf:  Map<number, number[]>
}

export interface BranchInput {
  probandId: number
  visibleIds: Set<number>
  maps: RelationMaps
  /** The row of everybody; ancestors have smaller numbers. */
  genMap: Map<number, number>
  sexOf: (id: number) => string | null | undefined
  geometry: TreeGeometry
}

/** People who move together: where each stands, and how far every row reaches. */
interface Block { x: Map<number, number>; rows: Map<number, [number, number]> }

export function layoutBranches({ probandId, visibleIds, maps, genMap, sexOf, geometry }: BranchInput): Map<number, number> {
  const { NW, HG, branches: { couple, families, sides } } = geometry
  const row = (id: number) => genMap.get(id) ?? 0
  const placed = new Set<number>()
  const free = (ids: number[] | undefined) => [...new Set(ids)].filter(id => visibleIds.has(id) && !placed.has(id))
  /** The person in the middle and the ancestors. They have places of their own, also when relatives married each other. */
  const line = new Set([probandId])
  for (const id of line) for (const p of maps.parentsOf.get(id) ?? []) if (visibleIds.has(p) && row(p) < row(id)) line.add(p)
  const aside = (ids: number[] | undefined) => free(ids).filter(id => !line.has(id))
  const matesOf = (id: number) => aside(maps.spousesOf.get(id)).filter(s => row(s) === row(id))
  const childrenOf = (ids: number[]) => aside(ids.flatMap(p => (maps.childrenOf.get(p) ?? []).filter(c => row(c) > row(p))))
  /** Father first, so that his side is on the left. */
  const inOrder = (parents: number[]) => [...parents].sort((a, b) =>
    (Number(sexOf(b) === 'M') - Number(sexOf(a) === 'M')) || (Number(sexOf(a) === 'F') - Number(sexOf(b) === 'F')) || a - b)

  // ── Blocks ──
  const one = (id: number): Block => { placed.add(id); return { x: new Map([[id, 0]]), rows: new Map([[row(id), [-NW / 2, NW / 2]]]) } }
  const move = (b: Block, by: number) => {
    for (const [id, x] of b.x) b.x.set(id, x + by)
    for (const [r, [left, right]] of b.rows) b.rows.set(r, [left + by, right + by])
    return b
  }
  /** Takes `b` into `a`. */
  const unite = (a: Block, b: Block): Block => {
    for (const [r, [left, right]] of b.rows) {
      const has = a.rows.get(r)
      a.rows.set(r, has ? [Math.min(has[0], left), Math.max(has[1], right)] : [left, right])
    }
    for (const [id, x] of b.x) a.x.set(id, x)
    return a
  }
  /** Moves `b` beside `a`: `side` 1 to its right, -1 to its left. `a` stays where it is. */
  const beside = (a: Block, b: Block, side: 1 | -1, gap: (row: number) => number): Block => {
    let by = -Infinity
    for (const [r, [left, right]] of a.rows) {
      const other = b.rows.get(r)
      if (other) by = Math.max(by, side > 0 ? right + gap(r) - other[0] : other[1] + gap(r) - left)
    }
    return unite(a, move(b, Number.isFinite(by) ? by * side : 0))
  }

  /** A person with whom they married and everybody below. The person is at 0. */
  function family(id: number): Block {
    let block = one(id)
    const mates = matesOf(id)
    // One stands to the right; of several, half stand on each side, so that each touches the person.
    const left = mates.slice(0, Math.floor(mates.length / 2)), right = mates.slice(left.length)
    for (const m of right) block = beside(block, one(m), 1, () => couple)
    for (const m of left)  block = beside(block, one(m), -1, () => couple)

    // The children stand in the order of the couples above them.
    const members = [...block.x.keys()].sort((a, b) => block.x.get(a)! - block.x.get(b)!)
    const above = (child: number) => {
      const at = (maps.parentsOf.get(child) ?? []).filter(p => block.x.has(p)).map(p => block.x.get(p)!)
      return at.reduce((s, x) => s + x, 0) / Math.max(1, at.length)
    }
    const children = childrenOf(members).sort((a, b) => above(a) - above(b))
    if (!children.length) return block
    const middle = (Math.min(...children.map(above)) + Math.max(...children.map(above))) / 2
    let below: Block | null = null
    const heads: number[] = []
    for (const child of children) {
      if (placed.has(child)) continue       // married to a brother or sister who came first
      const next = family(child)
      heads.push(child)
      below = below ? beside(below, next, 1, r => r === row(child) ? between(below!, next, r) : families) : next
    }
    if (!below) return block
    const centre = (below.x.get(heads[0])! + below.x.get(heads[heads.length - 1])!) / 2
    return unite(block, move(below, middle - centre))
  }
  /** Brothers and sisters stand close, unless one of them brings a family. */
  const alone = (b: Block) => b.rows.size === 1 && [...b.rows.values()].every(([left, right]) => right - left <= NW + 1)
  const between = (a: Block, b: Block, r: number) => a.rows.has(r) && alone(a) && alone(b) ? HG : families

  /** An ancestor with everybody above. Who else belongs to them stands on the outer side. The ancestor is at 0. */
  function ancestor(id: number, outer: 1 | -1): Block {
    let block = one(id)
    for (const m of matesOf(id)) block = beside(block, one(m), outer, () => couple)
    // Who is only linked as a brother or sister and has nobody below stays beside them; the others are side branches.
    for (const s of aside(maps.siblingOf.get(id)).filter(s => row(s) === row(id) && !childrenOf([s, ...matesOf(s)]).length && !(maps.parentsOf.get(s) ?? []).some(p => line.has(p))))
      if (!placed.has(s)) block = beside(block, family(s), outer, () => families)
    const above = parents(id, families)
    return above ? unite(block, above) : block
  }
  /** The parents of somebody who is at 0, with everybody above them. */
  function parents(id: number, gap: number): Block | null {
    const [first, second] = inOrder(free(maps.parentsOf.get(id)).filter(p => row(p) < row(id)))
    if (first === undefined) return null
    if (second === undefined) return ancestor(first, -1)
    placed.add(first); placed.add(second)
    const both = beside(ancestor(first, -1), ancestor(second, 1), 1, r => r === row(first) ? couple : gap)
    return move(both, -(both.x.get(first)! + both.x.get(second)!) / 2)
  }

  // ── The person in the middle, brothers and sisters, and both directions ──
  const ownParents = inOrder((maps.parentsOf.get(probandId) ?? []).filter(p => visibleIds.has(p)))
  const siblings = aside([...ownParents.flatMap(p => maps.childrenOf.get(p) ?? []), ...(maps.siblingOf.get(probandId) ?? [])])
    .filter(s => row(s) === row(probandId))
  const married = matesOf(probandId).length > 0
  siblings.forEach(s => placed.add(s))
  let tree = family(probandId)
  siblings.forEach(s => placed.delete(s))
  // A half-brother stands on the side of the parent they share.
  const side = (s: number): 1 | -1 | 0 => {
    const shared = (maps.parentsOf.get(s) ?? []).filter(p => ownParents.includes(p))
    return ownParents.length < 2 || shared.length !== 1 ? 0 : shared[0] === ownParents[0] ? -1 : 1
  }
  const full = siblings.filter(s => !side(s))
  // The person's own spouse is on the right, so an odd one goes to the left.
  const half = married ? Math.ceil(full.length / 2) : Math.floor(full.length / 2)
  const put = (ids: number[], to: 1 | -1) => {
    for (const s of ids) {
      if (placed.has(s)) continue
      const next = family(s)
      tree = beside(tree, next, to, r => r === row(s) ? between(tree, next, r) : families)
    }
  }
  put(full.slice(0, half).reverse(), -1); put(full.slice(half), 1)
  put(siblings.filter(s => side(s) < 0), -1); put(siblings.filter(s => side(s) > 0), 1)
  const above = parents(probandId, sides)
  if (above) {
    // Over all the children of the two, not only over the person in the middle.
    const own = [0, ...full.map(s => tree.x.get(s)!)]
    tree = unite(tree, move(above, (Math.min(...own) + Math.max(...own)) / 2))
  }

  // ── Side branches, the nearest generation first ──
  const outwards = (ids: number[], to: 1 | -1) => {
    let last: { row: number; alone: boolean } | undefined
    for (const id of ids) {
      if (placed.has(id)) continue
      const next = family(id), mine = { row: row(id), alone: alone(next) }
      const close = last?.alone && mine.alone && last.row === mine.row
      tree = beside(tree, next, to, r => close && r === mine.row ? HG : families)
      last = mine
    }
  }
  const sideOf = new Map<number, 1 | -1>()
  ownParents.slice(0, 2).forEach((p, i) => sideOf.set(p, i ? 1 : -1))
  for (const [id, to] of sideOf) {      // a Map also gives what is added on the way
    const ofBoth = (c: number) => (maps.parentsOf.get(c) ?? []).filter(p => line.has(p)).length
    const theirs = childrenOf([id])
    outwards((to < 0 ? theirs.reverse() : theirs).sort((a, b) => ofBoth(b) - ofBoth(a)), to)
    outwards(aside(maps.siblingOf.get(id)), to)
    // The outer one of two grandparents has the shorter way to brothers and sisters.
    const next = inOrder((maps.parentsOf.get(id) ?? []).filter(p => line.has(p)))
    for (const p of to < 0 ? next : next.reverse()) if (!sideOf.has(p)) sideOf.set(p, to)
  }

  // ── Whoever is reached in no other way: beside the nearest relative, where there is room ──
  const x = tree.x
  const nearest = (id: number, wanted: number, gap: number) => {
    const others = [...x].filter(([o]) => row(o) === row(id))
    // Between two who are married runs their line.
    const lines = others.flatMap(([a, ax]) => (maps.spousesOf.get(a) ?? []).filter(b => x.has(b) && row(b) === row(a) && x.get(b)! > ax).map(b => [ax, x.get(b)!]))
    const fits = (at: number) => others.every(([, o]) => Math.abs(o - at) >= NW + gap - 0.5) && lines.every(([a, b]) => at <= a || at >= b)
    return [wanted, ...others.flatMap(([, o]) => [o - NW - gap, o + NW + gap])].filter(fits)
      .sort((a, b) => Math.abs(a - wanted) - Math.abs(b - wanted))[0]
  }
  for (let found = true; found;) {
    found = false
    for (const id of visibleIds) {
      if (x.has(id)) continue
      const known = (ids: number[] | undefined, sameRow: boolean) => (ids ?? []).find(o => x.has(o) && (!sameRow || row(o) === row(id)))
      const mate = known(maps.spousesOf.get(id), true)
      const anchor = mate ?? known(maps.siblingOf.get(id), true) ?? known(maps.parentsOf.get(id), false) ?? known(maps.childrenOf.get(id), false)
      if (anchor === undefined) continue
      found = true
      // With somebody below them they are a family like the others.
      if (childrenOf([id, ...matesOf(id)]).length) { tree = beside(tree, family(id), x.get(anchor)! < x.get(probandId)! ? -1 : 1, () => families); continue }
      unite(tree, move(one(id), nearest(id, x.get(anchor)!, mate === undefined ? families : couple)))
    }
  }
  for (const id of visibleIds) if (!x.has(id)) x.set(id, nearest(id, Math.max(...x.values()) + NW + families, families))

  // Rows can mix when somebody is an ancestor in two generations: then nobody may cover anybody.
  const byRow = new Map<number, number[]>()
  for (const id of x.keys()) byRow.set(row(id), [...(byRow.get(row(id)) ?? []), id])
  for (const ids of byRow.values()) {
    ids.sort((a, b) => x.get(a)! - x.get(b)!)
    ids.forEach((id, i) => { if (i) x.set(id, Math.max(x.get(id)!, x.get(ids[i - 1])! + NW + Math.min(couple, HG))) })
  }
  const own = x.get(probandId)!
  return new Map([...x].map(([id, at]) => [id, at - own]))
}
