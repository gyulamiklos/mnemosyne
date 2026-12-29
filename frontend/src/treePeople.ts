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

// ── The relatives of the person in the middle ─────────────────────────────────────────────────
// lateralDepth: how many generations DOWN to follow from each ancestor
// (0 = off, 1 = aunts/uncles, 2 = aunts/uncles + cousins, ...)
function bloodRelatives(
  probandId: number,
  allIds: Set<number>,
  allRelations: TreeRelation[],
  ancestorDepth: number,
  descendantDepth: number,
  lateralDepth: number,
): { blood: Set<number>; ancestors: Set<number>; maps: RelationMaps } {
  const maps = buildRelationMaps(allRelations, allIds)
  const visible = new Set<number>([probandId])

  // BFS up: collect direct ancestors, track by level for cousin-depth expansion
  const ancestorIds = new Set<number>()
  const ancestorsByLevel = new Map<number, Set<number>>()
  const ancQueue: Array<[number, number]> = [[probandId, 0]]
  while (ancQueue.length) {
    const [id, depth] = ancQueue.shift()!
    if (depth >= ancestorDepth) continue
    for (const pid of maps.parentsOf.get(id) ?? []) {
      if (!visible.has(pid)) {
        visible.add(pid)
        ancestorIds.add(pid)
        const lvl = depth + 1
        if (!ancestorsByLevel.has(lvl)) ancestorsByLevel.set(lvl, new Set())
        ancestorsByLevel.get(lvl)!.add(pid)
        ancQueue.push([pid, depth + 1])
      }
    }
  }

  // BFS down: direct descendants
  const descQueue: Array<[number, number]> = [[probandId, 0]]
  while (descQueue.length) {
    const [id, depth] = descQueue.shift()!
    if (depth >= descendantDepth) continue
    for (const cid of maps.childrenOf.get(id) ?? []) {
      if (!visible.has(cid)) { visible.add(cid); descQueue.push([cid, depth + 1]) }
    }
  }

  // Cousin-depth expansion (proband-centric semantics):
  //   j=1: proband's siblings (parents' other children)
  //   j=2: aunts/uncles (gen-1) + first cousins (gen-0)
  //   j=3: great-aunts/uncles (gen-2) + second cousins chain
  for (let j = 1; j <= Math.min(lateralDepth, ancestorDepth); j++) {
    for (const ancId of ancestorsByLevel.get(j) ?? []) {
      for (const child of maps.childrenOf.get(ancId) ?? []) {
        if (ancestorIds.has(child) || child === probandId) continue
        if (!allIds.has(child)) continue
        const q: [number, number][] = [[child, 0]]
        const seen = new Set<number>([child])
        while (q.length) {
          const [lid, d] = q.shift()!
          if (!visible.has(lid)) visible.add(lid)
          if (d < j - 1) {
            for (const cid of maps.childrenOf.get(lid) ?? []) {
              if (!seen.has(cid) && allIds.has(cid)) { seen.add(cid); q.push([cid, d + 1]) }
            }
          }
        }
      }
    }
  }

  // Include persons connected via direct sibling relations (fixpoint).
  // Only for siblings whose parents are NOT tracked in this dataset — persons
  // with known ancestors are reached via the cousin-depth loop above, which
  // correctly respects lateralDepth.
  let sibChanged = true
  while (sibChanged) {
    sibChanged = false
    for (const r of allRelations) {
      if (r.type !== 'sibling') continue
      const tryAdd = (newId: number) => {
        if (!allIds.has(newId) || visible.has(newId)) return
        // Skip if any of the person's parents is a known ancestor — they will be
        // added (at the right lateralDepth) by the cousin-depth loop instead.
        if ((maps.parentsOf.get(newId) ?? []).some(pid => ancestorIds.has(pid))) return
        visible.add(newId); sibChanged = true
      }
      if (visible.has(r.person_a_id)) tryAdd(r.person_b_id)
      if (visible.has(r.person_b_id)) tryAdd(r.person_a_id)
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
 */
export function treePeople(
  probandId: number,
  allIds: Set<number>,
  relations: TreeRelation[],
  depth: { ancestors: number; descendants: number; lateral: number },
  picked: ReadonlyMap<number, number>,
): TreePeople {
  const { blood, ancestors, maps } = bloodRelatives(probandId, allIds, relations, depth.ancestors, depth.descendants, depth.lateral)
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

  return genMap
}
