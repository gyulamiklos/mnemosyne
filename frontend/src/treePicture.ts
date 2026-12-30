/**
 * Who is on the saved picture of the family tree. Pure, so it can be run in Node
 * (scripts/browser/layouts.mjs). The picture may be passed on, so private people are not on it.
 */
import type { TreeRelation } from './treePeople'

/**
 * `gone`: private people who are left out. `unknown`: those without whom two others would no longer
 * hang together in the tree; a question mark stands in their place. The lines that count are the ones
 * the tree draws: parent and child, a marriage, and two people with a child in common.
 */
export function withoutPrivate(drawn: Iterable<number>, privateIds: Set<number>, relations: TreeRelation[]): { gone: Set<number>; unknown: Set<number> } {
  const left = new Set(drawn), linked = new Map<number, Set<number>>([...left].map(id => [id, new Set()]))
  const link = (a: number, b: number) => { if (a !== b && left.has(a) && left.has(b)) { linked.get(a)!.add(b); linked.get(b)!.add(a) } }
  const parentsOf = new Map<number, number[]>()
  for (const { type, person_a_id: a, person_b_id: b } of relations) {
    if (type === 'sibling') continue      // not drawn
    link(a, b)
    if (type === 'parent') parentsOf.set(b, [...(parentsOf.get(b) ?? []), a])
  }
  for (const parents of parentsOf.values()) for (const a of parents) for (const b of parents) link(a, b)

  const open = [...left].filter(id => !privateIds.has(id))
  /** Into how many pieces the others fall. */
  const pieces = () => {
    const seen = new Set<number>()
    let count = 0
    for (const start of open) {
      if (seen.has(start)) continue
      count++; seen.add(start)
      const queue = [start]
      for (const id of queue) for (const next of linked.get(id)!) if (left.has(next) && !seen.has(next)) { seen.add(next); queue.push(next) }
    }
    return count
  }
  const gone = new Set<number>(), unknown = new Set<number>(), whole = pieces()
  for (const id of [...left].filter(id => privateIds.has(id))) {
    left.delete(id)
    if (pieces() === whole) gone.add(id)
    else { left.add(id); unknown.add(id) }
  }
  return { gone, unknown }
}
