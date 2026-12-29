/**
 * Which of the four grandparent lines somebody belongs to, seen from one starting person. The look
 * `branches` colours the tree, the lists and the photographs with it. Pure, so that it can be
 * measured in Node (scripts/browser/lines.mjs).
 *
 * A line is a grandparent with all their ancestors, and everybody who descends from any of these.
 * So the father has two lines, the starting person and their children all of them, a cousin the two
 * of one side, and a half-brother of the father only the one of the parent they share. Whoever
 * married in has none.
 *
 *   0  father's father   1  father's mother   2  mother's father   3  mother's mother
 */
export type Line = 0 | 1 | 2 | 3
/** Never colour alone: a line is always shown with its letter or its name. */
export const LINE_LETTERS = ['A', 'B', 'C', 'D'] as const

export interface LinePerson { id: number; sex?: string | null }
export interface LineRelation { type: string; person_a_id: number; person_b_id: number }

export interface FamilyLines {
  /** The lines of everybody who has one, in order. */
  of: Map<number, Line[]>
  /** The person each line is named after: the grandparent, or the parent where no grandparent is known. */
  heads: { line: Line; id: number }[]
}

function push(map: Map<number, number[]>, key: number, value: number) {
  const list = map.get(key)
  if (!list) map.set(key, [value])
  else if (!list.includes(value)) list.push(value)
}

export function familyLines(startId: number | null, people: LinePerson[], relations: LineRelation[]): FamilyLines {
  const sexOf = new Map(people.map(p => [p.id, p.sex]))
  const of = new Map<number, Line[]>(), heads: FamilyLines['heads'] = []
  if (startId === null || !sexOf.has(startId)) return { of, heads }

  const parentsOf = new Map<number, number[]>(), childrenOf = new Map<number, number[]>(), siblingsOf = new Map<number, number[]>()
  for (const { type, person_a_id: a, person_b_id: b } of relations) {
    if (a === b || !sexOf.has(a) || !sexOf.has(b)) continue
    if (type === 'parent') { push(parentsOf, b, a); push(childrenOf, a, b) }
    else if (type === 'sibling') { push(siblingsOf, a, b); push(siblingsOf, b, a) }
  }
  /** Brothers and sisters who were only entered as such. With parents of their own, those decide. */
  const loose = (id: number) => (siblingsOf.get(id) ?? []).filter(s => !parentsOf.has(s))

  /** [father, mother]. By sex; where it is not known, whoever is left takes the free place. */
  function parents(id: number): [number | undefined, number | undefined] {
    const known = [...(parentsOf.get(id) ?? [])].sort((a, b) => a - b)
    let father = known.find(p => sexOf.get(p) === 'M'), mother = known.find(p => sexOf.get(p) === 'F' && p !== father)
    for (const p of known) {
      if (p === father || p === mother) continue
      if (father === undefined) father = p
      else if (mother === undefined) mother = p
    }
    return [father, mother]
  }

  parents(startId).forEach((parent, side) => {
    if (parent === undefined) return
    const grandparents = parents(parent)
    // Nothing is known above this parent: the line begins with them.
    if (grandparents.every(g => g === undefined)) heads.push({ line: side * 2 as Line, id: parent })
    else grandparents.forEach((g, i) => { if (g !== undefined) heads.push({ line: side * 2 + i as Line, id: g }) })
  })

  for (const { line, id } of heads) {
    const above = new Set([id])
    for (const a of above) for (const p of parentsOf.get(a) ?? []) above.add(p)          // a Set grows while it is walked
    const all = new Set(above)
    for (const p of all) for (const next of [...(childrenOf.get(p) ?? []), ...loose(p)]) all.add(next)
    for (const p of all) of.set(p, [...(of.get(p) ?? []), line])
  }
  return { of, heads }
}

/** The lines of several people together, in order: what a photograph shows. */
export const unitedLines = (of: FamilyLines['of'], ids: Iterable<number>): Line[] =>
  [...new Set([...ids].flatMap(id => of.get(id) ?? []))].sort()
