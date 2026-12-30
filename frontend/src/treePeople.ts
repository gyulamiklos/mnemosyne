/**
 * Who stands in the tree around one person, and in which row. Pure: relations go in, people come
 * out, so it can be run in Node (scripts/browser/layouts.mjs). Where they stand is branchLayout.ts.
 */
import type { RelationMaps } from './branchLayout'
import type { Relation } from './types'

export type TreeRelation = Pick<Relation, 'type' | 'person_a_id' | 'person_b_id'>

// ── Relation maps ─────────────────────────────────────────────────────────────
export function buildRelationMaps(relations: TreeRelation[], visibleIds: Set<number>): RelationMaps {
  const childrenOf = new Map<number, number[]>()
  const parentsOf  = new Map<number, number[]>()
  const spousesOf  = new Map<number, number[]>()
  const siblingOf  = new Map<number, number[]>()
  for (const r of relations) {
    if (!visibleIds.has(r.person_a_id) || !visibleIds.has(r.person_b_id)) continue
    if (r.type === 'parent') {
      if (!childrenOf.has(r.person_a_id)) childrenOf.set(r.person_a_id, [])
      childrenOf.get(r.person_a_id)!.push(r.person_b_id)
      if (!parentsOf.has(r.person_b_id)) parentsOf.set(r.person_b_id, [])
      parentsOf.get(r.person_b_id)!.push(r.person_a_id)
    } else if (r.type === 'spouse') {
      if (!spousesOf.has(r.person_a_id)) spousesOf.set(r.person_a_id, [])
      spousesOf.get(r.person_a_id)!.push(r.person_b_id)
      if (!spousesOf.has(r.person_b_id)) spousesOf.set(r.person_b_id, [])
      spousesOf.get(r.person_b_id)!.push(r.person_a_id)
    } else if (r.type === 'sibling') {
      if (!siblingOf.has(r.person_a_id)) siblingOf.set(r.person_a_id, [])
      siblingOf.get(r.person_a_id)!.push(r.person_b_id)
      if (!siblingOf.has(r.person_b_id)) siblingOf.set(r.person_b_id, [])
      siblingOf.get(r.person_b_id)!.push(r.person_a_id)
    }
  }
  // Derive implicit siblings: children who share both parents are siblings
  for (const [, children] of childrenOf) {
    for (let i = 0; i < children.length; i++) {
      for (let j = i + 1; j < children.length; j++) {
        const a = children[i], b = children[j]
        const aParents = parentsOf.get(a) ?? []
        const bParents = parentsOf.get(b) ?? []
        if (aParents.length < 2 || bParents.length < 2) continue
        const aSet = new Set(aParents)
        if (bParents.every(p => aSet.has(p))) {
          if (!siblingOf.has(a)) siblingOf.set(a, [])
          if (!siblingOf.get(a)!.includes(b)) siblingOf.get(a)!.push(b)
          if (!siblingOf.has(b)) siblingOf.set(b, [])
          if (!siblingOf.get(b)!.includes(a)) siblingOf.get(b)!.push(a)
        }
      }
    }
  }
  // Derive implicit spouses: co-parents (persons sharing a common child) are implicitly spouses,
  // also where the child itself is not in the tree: it is too far down, or its branch is closed.
  const together = new Map<number, number[]>()
  for (const r of relations) {
    if (r.type === 'parent' && visibleIds.has(r.person_a_id)) together.set(r.person_b_id, [...(together.get(r.person_b_id) ?? []), r.person_a_id])
  }
  for (const [, parents] of together) {
    for (let i = 0; i < parents.length; i++) {
      for (let j = i + 1; j < parents.length; j++) {
        const a = parents[i], b = parents[j]
        if (!spousesOf.has(a)) spousesOf.set(a, [])
        if (!spousesOf.get(a)!.includes(b)) spousesOf.get(a)!.push(b)
        if (!spousesOf.has(b)) spousesOf.set(b, [])
        if (!spousesOf.get(b)!.includes(a)) spousesOf.get(b)!.push(a)
      }
    }
  }
  return { childrenOf, parentsOf, spousesOf, siblingOf }
}

/** Who is left when the branches of `collapsed` are folded: without their descendants, and without whoever was in the tree only through one of these. */
export function unfolded(probandId: number, visible: Set<number>, collapsed: Set<number>, { childrenOf, parentsOf, spousesOf, siblingOf }: RelationMaps): Set<number> {
  const hidden = new Set<number>(), queue = [...collapsed].filter(id => visible.has(id))
  for (const id of queue) for (const child of childrenOf.get(id) ?? []) if (!hidden.has(child)) { hidden.add(child); queue.push(child) }
  if (!hidden.size || hidden.has(probandId)) return new Set([...visible].filter(id => !hidden.has(id)))
  const left = new Set([probandId])
  for (const id of left) for (const map of [childrenOf, parentsOf, spousesOf, siblingOf]) for (const next of map.get(id) ?? []) if (visible.has(next) && !hidden.has(next)) left.add(next)
  return left
}

// ── The relatives of the person in the middle ─────────────────────────────────────────────────
/** How far the tree reaches from the person in the middle. */
export interface TreeDepth {
  ancestors: number
  descendants: number
  /**
   * Side branches. At level n these are the brothers and sisters of the person and of the ancestors up
   * to n - 1 generations above, each with n - 1 generations below them:
   *   1  brothers and sisters
   *   2  also nephews and nieces, aunts and uncles, first cousins
   *   3  also their children, great-aunts and great-uncles with children and grandchildren (second cousins)
   */
  lateral: number
  /** Everybody a relative was married to, instead of one at a time. */
  everyMarriage?: boolean
}
/** Every blood relative and whom they married; not the parents of those who married in. */
export const WHOLE_TREE: TreeDepth = { ancestors: Infinity, descendants: Infinity, lateral: Infinity, everyMarriage: true }

function bloodRelatives(
  probandId: number,
  allIds: Set<number>,
  allRelations: TreeRelation[],
  { ancestors, descendants, lateral }: TreeDepth,
): { blood: Set<number>; ancestors: Set<number>; maps: RelationMaps } {
  const maps = buildRelationMaps(allRelations, allIds)
  const visible = new Set<number>([probandId])

  // Up: the ancestors, each at the nearest generation.
  const levelOf = new Map<number, number>([[probandId, 0]])
  for (const [id, level] of levelOf) {      // a Map also gives what is added on the way
    if (level >= ancestors) continue
    for (const p of maps.parentsOf.get(id) ?? []) if (!levelOf.has(p)) { levelOf.set(p, level + 1); visible.add(p) }
  }
  const ancestorIds = new Set(levelOf.keys())
  ancestorIds.delete(probandId)

  // Down: the person's own descendants.
  const below = new Map<number, number>([[probandId, 0]])
  for (const [id, level] of below) {
    if (level >= descendants) continue
    for (const c of maps.childrenOf.get(id) ?? []) if (!below.has(c)) { below.set(c, level + 1); visible.add(c) }
  }

  // Aside: whoever is reached in two ways goes down as far as the longer one allows.
  const reach = new Map<number, number>()
  const follow = (id: number, generations: number) => {
    if (levelOf.has(id) || (reach.get(id) ?? -1) >= generations) return
    reach.set(id, generations); visible.add(id)
    if (generations > 0) for (const c of maps.childrenOf.get(id) ?? []) follow(c, generations - 1)
  }
  for (const [id, level] of levelOf) {
    if (level > 0 && level <= lateral) for (const c of maps.childrenOf.get(id) ?? []) follow(c, lateral - 1)
  }

  // Brothers and sisters of whom no parents are known are linked directly, at any level. Those with
  // a known ancestor as a parent come at their own level, above.
  const besides = (id: number) => reach.get(id) ?? ((levelOf.get(id) ?? 0) < lateral ? lateral - 1 : 0)
  for (let found = true; found;) {
    found = false
    for (const r of allRelations) {
      if (r.type !== 'sibling') continue
      for (const [has, other] of [[r.person_a_id, r.person_b_id], [r.person_b_id, r.person_a_id]]) {
        if (!visible.has(has) || visible.has(other) || !allIds.has(other)) continue
        if ((maps.parentsOf.get(other) ?? []).some(p => ancestorIds.has(p))) continue
        follow(other, besides(has)); found = true
      }
    }
  }

  return { blood: visible, ancestors: ancestorIds, maps }
}

// ── Marriages ──────────────────────────────────────────────────────────────────
export interface TreePeople {
  ids: Set<number>
  /** Of whoever was married more than once and is in the tree: with whom they are shown. */
  shownWith: Map<number, number>
}

/**
 * The relatives, and whom they married. Of several spouses one is shown at a time, and the arrows at
 * the person change it (`picked`). Relatives come first and marriages go outwards from them, so nobody
 * is shown without the one through whom they belong to the tree: a chosen first wife, or the mother of
 * the chosen person, stands beside her husband though he had more children with another.
 * With `everyMarriage` nobody has to be chosen, and `shownWith` is empty.
 */
export function treePeople(
  probandId: number,
  allIds: Set<number>,
  relations: TreeRelation[],
  depth: TreeDepth,
  picked: ReadonlyMap<number, number>,
): TreePeople {
  const { blood, ancestors, maps } = bloodRelatives(probandId, allIds, relations, depth)
  if (depth.everyMarriage) return { ids: new Set([...blood, ...[...blood].flatMap(id => maps.spousesOf.get(id) ?? [])]), shownWith: new Map() }
  const married = new Map<number, number[]>()
  const add = (a: number, b: number) => { const has = married.get(a) ?? []; if (allIds.has(b) && !has.includes(b)) married.set(a, [...has, b]) }
  for (const r of relations) if (r.type === 'spouse') { add(r.person_a_id, r.person_b_id); add(r.person_b_id, r.person_a_id) }

  const shared = (a: number, b: number) => (maps.childrenOf.get(a) ?? []).filter(c => maps.childrenOf.get(b)?.includes(c)).length
  const closeness = (id: number) => id === probandId ? 3 : ancestors.has(id) ? 2 : blood.has(id) ? 1 : 0

  const ids = new Set(blood), shownWith = new Map<number, number>()
  /** Who brought a husband or wife into the tree. */
  const broughtBy = new Map<number, number>()
  for (const id of ids) {      // a Set also gives what is added on the way
    const spouses = married.get(id) ?? []
    let shown = spouses
    if (spouses.length > 1) {
      const by = broughtBy.get(id), wanted = picked.get(id)
      const best = [...spouses].sort((a, b) => Number(b === by) - Number(a === by) || closeness(b) - closeness(a) || shared(id, b) - shared(id, a))[0]
      const one = wanted !== undefined && spouses.includes(wanted) ? wanted : best
      shownWith.set(id, one)
      shown = [one]
    }
    // Whoever has a child together belongs together, also where no marriage is written down.
    for (const s of [...shown, ...(maps.spousesOf.get(id) ?? []).filter(s => !spouses.includes(s))]) {
      if (ids.has(s)) continue
      ids.add(s); broughtBy.set(s, id)
    }
  }
  return { ids, shownWith }
}

// ── Generation assignment ──────────────────────────────────────────────────────
export function assignGenerations(
  probandId: number,
  visibleIds: Set<number>,
  maps: RelationMaps,
): Map<number, number> {
  const genMap = new Map<number, number>()
  genMap.set(probandId, 0)
  const queue: number[] = [probandId]
  const visited = new Set<number>([probandId])

  while (queue.length) {
    const id = queue.shift()!
    const g = genMap.get(id)!
    for (const pid of maps.parentsOf.get(id) ?? []) {
      if (!visibleIds.has(pid) || visited.has(pid)) continue
      visited.add(pid); genMap.set(pid, g - 1); queue.push(pid)
    }
    for (const cid of maps.childrenOf.get(id) ?? []) {
      if (!visibleIds.has(cid) || visited.has(cid)) continue
      visited.add(cid); genMap.set(cid, g + 1); queue.push(cid)
    }
    for (const sid of maps.spousesOf.get(id) ?? []) {
      if (!visibleIds.has(sid) || visited.has(sid)) continue
      visited.add(sid); genMap.set(sid, g); queue.push(sid)
    }
    for (const sid of maps.siblingOf.get(id) ?? []) {
      if (!visibleIds.has(sid) || visited.has(sid)) continue
      visited.add(sid); genMap.set(sid, g); queue.push(sid)
    }
  }

  for (const id of visibleIds) { if (!genMap.has(id)) genMap.set(id, 0) }

  let changed = true
  for (let i = 0; i < 10 && changed; i++) {
    changed = false
    for (const id of visibleIds) {
      for (const sid of maps.spousesOf.get(id) ?? []) {
        if (!visibleIds.has(sid)) continue
        const ga = genMap.get(id) ?? 0, gb = genMap.get(sid) ?? 0
        if (ga !== gb) {
          const g = Math.abs(ga) <= Math.abs(gb) ? ga : gb
          genMap.set(id, g); genMap.set(sid, g); changed = true
        }
      }
      for (const cid of maps.childrenOf.get(id) ?? []) {
        if (!visibleIds.has(cid)) continue
        const gp = genMap.get(id) ?? 0, gc = genMap.get(cid) ?? 0
        if (gc <= gp) { genMap.set(cid, gp + 1); changed = true }
      }
    }
  }

  return settled(genMap, visibleIds, maps)
}

/**
 * Relatives of different generations who married pull each other up and down above. Going only down
 * always ends: the two of a couple share the lower row, and children stand below both. It does not end
 * where the relations contradict themselves (somebody is their own ancestor); then the rows stay as they are.
 */
function settled(genMap: Map<number, number>, visibleIds: Set<number>, maps: RelationMaps): Map<number, number> {
  const rows = new Map(genMap)
  for (let round = 0; round <= visibleIds.size; round++) {
    let changed = false
    const down = (id: number, to: number) => { if (rows.has(id) && rows.get(id)! < to) { rows.set(id, to); changed = true } }
    for (const id of visibleIds) {
      for (const s of maps.spousesOf.get(id) ?? []) down(s, rows.get(id)!)
      for (const c of maps.childrenOf.get(id) ?? []) down(c, rows.get(id)! + 1)
    }
    if (!changed) return rows
  }
  return genMap
}
