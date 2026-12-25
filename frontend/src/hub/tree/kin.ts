/**
 * Who belongs to whom, from the bare list of relations. Free of React and of the network: the
 * layout is built on it, and scripts measure that in Node.
 */
export interface Kin { parents: number[]; spouses: number[]; children: number[]; siblings: number[] }
/** What the tree has to know about somebody. */
export interface TreePerson { id: number; sex?: string | null; birth_date?: string | null; birth_year?: number | null }
/** `a` is the parent, or one of the two spouses. */
export interface TreeRelation { type: string; a: number; b: number; marriage_year?: number | null }
export interface TreePeople { person: ReadonlyMap<number, TreePerson>; kin: ReadonlyMap<number, Kin> }

const NOBODY: Kin = { parents: [], spouses: [], children: [], siblings: [] }
export const kinOf = (people: TreePeople, id: number): Kin => people.kin.get(id) ?? NOBODY
export const birthOf = (p: TreePerson | undefined) => p?.birth_date ?? (p?.birth_year != null ? String(p.birth_year) : '9999')

/** The values of a key, each once, in the order they came. */
export function group<T>(pairs: Iterable<readonly [number, T]>): Map<number, T[]> {
  const map = new Map<number, T[]>()
  for (const [key, value] of pairs) {
    const list = map.get(key)
    if (!list) map.set(key, [value])
    else if (!list.includes(value)) list.push(value)
  }
  return map
}

export function kinship(person: ReadonlyMap<number, TreePerson>, relations: TreeRelation[]): Map<number, Kin> {
  const known = (type: string) => relations.filter(r => r.type === type && person.has(r.a) && person.has(r.b))
  const parentRows = known('parent')
  const parentsOf = group(parentRows.map(r => [r.b, r.a] as const))
  const childrenOf = group(parentRows.map(r => [r.a, r.b] as const))
  const spousesOf = group([
    ...known('spouse').sort((a, b) => (a.marriage_year ?? 9999) - (b.marriage_year ?? 9999)).flatMap(r => [[r.a, r.b], [r.b, r.a]] as [number, number][]),
    // Two people with a child in common belong together, whether or not a marriage is known.
    ...[...parentsOf.values()].filter(p => p.length === 2).flatMap(([a, b]) => [[a, b], [b, a]] as [number, number][]),
  ])
  const byBirth = (a: number, b: number) => birthOf(person.get(a)).localeCompare(birthOf(person.get(b))) || a - b
  return new Map([...person.keys()].map(id => {
    const parents = [...(parentsOf.get(id) ?? [])].sort((a, b) => Number(person.get(a)?.sex === 'F') - Number(person.get(b)?.sex === 'F'))
    const siblings = [...new Set(parents.flatMap(p => childrenOf.get(p) ?? []))].filter(s => s !== id).sort(byBirth)
    return [id, { parents, siblings, spouses: spousesOf.get(id) ?? [], children: [...(childrenOf.get(id) ?? [])].sort(byBirth) }]
  }))
}
