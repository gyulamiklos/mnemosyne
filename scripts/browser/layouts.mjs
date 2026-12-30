// Measures the two layouts that are plain arithmetic, without a browser: the family tree that
// follows the branches (frontend/src/branchLayout.ts, and treePeople.ts for who is in it) and the kinship
// window (kinshipLayout.ts). Fails when somebody covers somebody, a couple does not stand over its child,
// a line is missing, or a husband or wife is left out of the tree of the chosen person.
//
//   node scripts/browser/layouts.mjs        with --times also how long large families take; needs Node 22.18 or newer (it reads the TypeScript files itself)
import { createHash } from 'node:crypto'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const src = join(dirname(fileURLToPath(import.meta.url)), '../../frontend/src')
const { layoutBranches } = await import(join(src, 'branchLayout.ts'))
const { WHOLE_TREE, assignGenerations, buildRelationMaps, treePeople, unfolded } = await import(join(src, 'treePeople.ts'))
const { treeGeometry } = await import(join(src, 'treeGeometry.ts'))
const { withoutPrivate } = await import(join(src, 'treePicture.ts'))
const { drawKinship, layoutKinship } = await import(join(src, 'kinshipLayout.ts'))

let failed = 0, checks = 0
const holds = (what, ok) => { checks++; if (!ok) { failed++; console.log(`FAILED  ${what}`) } }
const same = (what, got, wanted) => holds(`${what}: ${JSON.stringify(got)}, not ${JSON.stringify(wanted)}`, JSON.stringify(got) === JSON.stringify(wanted))

// ── The kinship window ────────────────────────────────────────────────────────

/** 'UUD' is up, up, down; M a marriage, S brother or sister. People are 0, 1, 2 … along the path. */
const LABEL = { U: 'child', D: 'parent', M: 'spouse', S: 'sibling' }
const pathOf = steps => [...steps].map((s, i) => ({ fromId: i, toId: i + 1, label: LABEL[s], blood: s !== 'M' }))
const grid = steps => layoutKinship(0, pathOf(steps)).places.map(p => [p.col, p.row])

same('straight down', grid('DDD'), [[0, 0], [0, 1], [0, 2], [0, 3]])
same('straight up', grid('UU'), [[0, 2], [0, 1], [0, 0]])
same('cousins', grid('UUDD'), [[0, 2], [0, 1], [0, 0], [1, 1], [1, 2]])
same('the wife of a cousin', grid('UUDDM'), [[0, 2], [0, 1], [0, 0], [1, 1], [1, 2], [2, 2]])
same('a parent-in-law', grid('MU'), [[0, 1], [1, 1], [1, 0]])
same('a path that turns twice', grid('UDDU'), [[0, 1], [0, 0], [1, 1], [1, 2], [2, 1]])
same('brothers without known parents', grid('S'), [[0, 0], [1, 0]])
same('the child of such a brother', grid('SD'), [[0, 0], [1, 0], [1, 1]])
same('the same person', grid(''), [[0, 0]])

const SIZES = { cardW: 140, cardH: 142, gapX: 84, gapY: 44, lineY: 34 }
let paths = ['']
for (let length = 1; length <= 7; length++) {
  paths = paths.flatMap(p => [...'UDMS'].map(s => p + s))
  for (const steps of paths) {
    const path = pathOf(steps), { cards, links, width, height } = drawKinship(layoutKinship(0, path), path, SIZES)
    const taken = new Set(cards.map(c => `${c.x},${c.y}`))
    holds(`${steps}: somebody covers somebody`, taken.size === cards.length)
    holds(`${steps}: somebody is outside the picture`, cards.every(c => c.x >= 0 && c.y >= 0 && c.x + SIZES.cardW <= width && c.y + SIZES.cardH <= height))
    holds(`${steps}: a line is missing`, links.length === path.length)
    path.forEach(({ label }, i) => {
      const down = cards[i + 1].y - cards[i].y
      holds(`${steps}: step ${i} is in the wrong row`, label === 'parent' ? down > 0 : label === 'child' ? down < 0 : down === 0)
    })
    // A line may touch the edge of a card, never cross one.
    for (const { points } of links) for (let i = 1; i < points.length; i++) {
      const [[ax, ay], [bx, by]] = [points[i - 1], points[i]]
      holds(`${steps}: a line crosses a card`, !cards.some(c => Math.max(ax, bx) > c.x && Math.min(ax, bx) < c.x + SIZES.cardW && Math.max(ay, by) > c.y && Math.min(ay, by) < c.y + SIZES.cardH))
    }
  }
}

// ── The tree ──────────────────────────────────────────────────────────────────

/** A family from its couples: [father, mother, ...children]. 0 is somebody unknown. */
function familyOf(couples, men, siblings = []) {
  const maps = { childrenOf: new Map(), parentsOf: new Map(), spousesOf: new Map(), siblingOf: new Map() }, ids = new Set()
  const add = (map, a, b) => map.set(a, [...new Set([...(map.get(a) ?? []), b])])
  for (const [f, m, ...children] of couples) {
    const parents = [f, m].filter(Boolean)
    if (parents.length === 2) { add(maps.spousesOf, f, m); add(maps.spousesOf, m, f) }
    for (const p of parents) { ids.add(p); for (const c of children) { ids.add(c); add(maps.childrenOf, p, c); add(maps.parentsOf, c, p) } }
  }
  for (const [a, b] of siblings) { ids.add(a); ids.add(b); add(maps.siblingOf, a, b); add(maps.siblingOf, b, a) }
  return { maps, ids, sexOf: id => men.has(id) ? 'M' : 'F' }
}
/** Rows by walking from the person, as TreeView does it. */
function rowsOf({ maps }, start) {
  const rows = new Map([[start, 0]]), queue = [start]
  while (queue.length) {
    const id = queue.shift()
    for (const [map, step] of [[maps.parentsOf, -1], [maps.childrenOf, 1], [maps.spousesOf, 0], [maps.siblingOf, 0]])
      for (const o of map.get(id) ?? []) if (!rows.has(o)) { rows.set(o, rows.get(id) + step); queue.push(o) }
  }
  return rows
}
const overlaps = (x, rows, { NW }) => [...x].some(([a, ax]) => [...x].some(([b, bx]) => a < b && rows.get(a) === rows.get(b) && Math.abs(ax - bx) < NW + 5))

/** Every invented family of the checks below, as couples. */
const invented = []
for (const look of ['base', 'album', 'branches']) {
  const geometry = treeGeometry(look), { NW, branches } = geometry
  const lay = (family, probandId) => {
    const genMap = rowsOf(family, probandId), visibleIds = new Set(family.ids)
    const x = layoutBranches({ probandId, visibleIds, maps: family.maps, genMap, sexOf: family.sexOf, geometry })
    holds(`${look}: somebody has no place`, x.size === visibleIds.size && [...x.values()].every(Number.isFinite))
    holds(`${look}: cards overlap`, !overlaps(x, genMap, geometry))
    return x
  }
  const over = (x, a, b, child) => Math.abs((x.get(a) + x.get(b)) / 2 - x.get(child)) < 0.5

  // Four generations of ancestors, all known: 1, his parents 2 and 3, theirs 4 to 7, …
  const couples = [], men = new Set()
  for (let child = 1; child < 16; child++) { couples.push([child * 2, child * 2 + 1, child]); men.add(child * 2) }
  const full = lay(familyOf(couples, men), 1)
  for (let child = 1; child < 16; child++) holds(`${look}: the parents of ${child} are not over their child`, over(full, child * 2, child * 2 + 1, child))
  const top = Array.from({ length: 16 }, (_, i) => full.get(16 + i)), gaps = top.slice(1).map((x, i) => x - top[i] - NW)
  holds(`${look}: the lines of the family are out of order`, gaps.every(g => g > 0))
  holds(`${look}: a couple is not closer than two families`, gaps.every((g, i) => i % 2 === 0 ? Math.abs(g - branches.couple) < 0.5 : g >= branches.families - 0.5))
  holds(`${look}: the two sides are not apart`, gaps[7] >= branches.sides - 0.5 && branches.couple < branches.families && branches.families < branches.sides)

  // One line known further back than the other.
  const uneven = lay(familyOf([[2, 3, 1], [4, 5, 2], [8, 9, 4]], new Set([2, 4, 8])), 1)
  holds(`${look}: one long line`, over(uneven, 2, 3, 1) && over(uneven, 4, 5, 2) && over(uneven, 8, 9, 4))

  // A spouse, children, brothers with their wives, a half-brother with his mother.
  const large = lay(familyOf([[2, 3, 1, 10, 11], [1, 20, 30, 31, 32], [10, 21], [2, 4, 12], [30, 40, 50, 51]], new Set([2, 1, 10, 11, 12, 30, 50])), 1)
  holds(`${look}: the parents are not over their children`, Math.abs((large.get(2) + large.get(3)) / 2 - (Math.min(...[1, 10, 11].map(i => large.get(i))) + Math.max(...[1, 10, 11].map(i => large.get(i)))) / 2) < 0.5)
  holds(`${look}: the children are not under their parents`, Math.abs((large.get(1) + large.get(20)) / 2 - (large.get(30) + large.get(32)) / 2) < 0.5)
  holds(`${look}: the half-brother is not on his father's side`, large.get(12) < large.get(1) && large.get(4) < large.get(2))
  holds(`${look}: a wife does not stand beside her husband`, Math.abs(large.get(10) - large.get(21)) - NW - branches.couple < 0.5)

  lay(familyOf([], new Set(), [[1, 2], [2, 3]]), 1)                                        // brothers and sisters, no parents
  lay(familyOf([[2, 3, 1], [4, 5, 2], [4, 5, 3], [6, 7, 4]], new Set([2, 4, 6])), 1)      // parents who share their parents
  lay(familyOf([[1, 2, 10], [1, 3, 11], [1, 4, 12], [5, 2, 13]], new Set([1, 5])), 1)     // several marriages

  // Many invented families, seen from everybody in them.
  let seed = 7
  const chance = n => (seed = (seed * 48271) % 2147483647) % n
  for (let round = 0; round < 60; round++) {
    const list = [], boys = new Set([1]); let next = 3, now = [[1, 2]]
    for (let g = 0; g < 4; g++) {
      const later = []
      for (const pair of now) {
        const children = Array.from({ length: 1 + chance(3) }, () => next++)
        list.push([...pair, ...children])
        for (const c of children) {
          if (chance(2)) boys.add(c)
          if (chance(3)) { const mate = next++; if (!boys.has(c)) boys.add(mate); later.push(boys.has(c) ? [c, mate] : [mate, c]); if (chance(3) === 0) list.push([next++, next++, mate]) }
        }
      }
      now = later
    }
    const family = familyOf(list, boys)
    if (look === 'base') invented.push(list)
    for (const id of [...family.ids].filter((_, i) => i % 5 === round % 5)) lay(family, id)
  }
}

// ── Who is in the tree when somebody married more than once ───────────────────

/** Relations from couples: [one, other, ...children]. */
const relationsOf = couples => couples.flatMap(([a, b, ...children]) => [{ type: 'spouse', person_a_id: a, person_b_id: b },
  ...children.flatMap(c => [a, b].map(p => ({ type: 'parent', person_a_id: p, person_b_id: c })))])
const DEPTH = { ancestors: 3, descendants: 3, lateral: 1 }
function treeOf(couples, probandId, picked = new Map(), look = 'base') {
  const relations = relationsOf(couples), all = new Set(couples.flat()), geometry = treeGeometry(look)
  const { ids, shownWith } = treePeople(probandId, all, relations, DEPTH, picked)
  const maps = buildRelationMaps(relations, ids), rows = assignGenerations(probandId, ids, maps)
  const x = layoutBranches({ probandId, visibleIds: ids, maps, genMap: rows, sexOf: () => null, geometry })
  return { ids, shownWith, maps, rows, x, geometry, relations }
}
const beside = ({ x, rows, geometry }, a, b) => x.has(a) && x.has(b) && rows.get(a) === rows.get(b) && Math.abs(Math.abs(x.get(a) - x.get(b)) - geometry.NW - geometry.branches.couple) < 0.5
/** Everybody can be reached from the person in the middle along lines that are drawn. */
function whole({ ids, maps }, start) {
  const reached = new Set([start])
  for (const id of reached) for (const map of [maps.parentsOf, maps.childrenOf, maps.spousesOf, maps.siblingOf]) for (const o of map.get(id) ?? []) if (ids.has(o)) reached.add(o)
  return reached.size === ids.size
}

// 1 married 2, with one child, then 3, with two; 4 and 5 are the parents of 2; 20 is the wife of 10.
const TWICE = [[1, 2, 10], [1, 3, 11, 12], [4, 5, 2], [10, 20, 30]]
for (const look of ['base', 'album', 'branches']) for (const [who, couples] of [['wives', TWICE], ['husbands', TWICE.map(([a, b, ...c]) => [b, a, ...c])]]) {
  const of = (id, picked) => treeOf(couples, id, picked, look), is = (what, ok) => holds(`${look}, two ${who}: ${what}`, ok)
  const first = of(2)
  is('the chosen first one stands beside', beside(first, 1, 2) && first.shownWith.get(1) === 2 && !first.ids.has(3))
  is('with their child and own parents', [10, 30, 4, 5].every(id => first.ids.has(id)) && first.x.get(10) === (first.x.get(1) + first.x.get(2)) / 2)
  const second = of(3)
  is('the chosen second one stands beside', beside(second, 1, 3) && [11, 12].every(id => second.ids.has(id)) && !second.ids.has(2))
  is('with nobody asked for, the one with more children', of(1).shownWith.get(1) === 3)
  is('the arrows show the other one', beside(of(1, new Map([[1, 2]])), 1, 2) && !of(1, new Map([[1, 2]])).ids.has(3))
  const both = of(2, new Map([[1, 3]]))
  is('the arrows never take away the chosen one', beside(both, 1, 2) && beside(both, 1, 3) && both.shownWith.get(1) === 3)
  is('the mother of the chosen child is there', beside(of(10), 1, 2) && of(10).shownWith.get(1) === 2)
  is('a daughter stays in the tree of her father', of(4).ids.has(2) && beside(of(4), 1, 2))
}
// 2 is married to 1 and to 6, who both married somebody else as well.
const chain = treeOf([[1, 2, 10], [1, 3, 11, 12], [6, 2, 13, 14], [6, 7, 15, 16, 17]], 2)
holds('several marriages in a row: nobody hangs in the air', whole(chain, 2) && beside(chain, 6, 2) && !chain.ids.has(7) && !chain.ids.has(3))

// 1 and 2 have 3; 3 has 5 with 4, and 5 has 7 with 6. No marriage is written down.
for (const look of ['base', 'album', 'branches']) for (const descendants of [1, 2, 3]) {
  const relations = relationsOf([[1, 2, 3, 8], [3, 4, 5], [5, 6, 7]]).filter(r => r.type === 'parent')
  const { ids } = treePeople(1, new Set([1, 2, 3, 4, 5, 6, 7, 8]), relations, { ...DEPTH, descendants }, new Map())
  const place = (visible, what) => {
    const maps = buildRelationMaps(relations, visible), rows = assignGenerations(1, visible, maps), geometry = treeGeometry(look)
    const x = layoutBranches({ probandId: 1, visibleIds: visible, maps, genMap: rows, sexOf: () => null, geometry })
    for (const [a, b] of [[1, 2], [3, 4], [5, 6]]) if (visible.has(a)) holds(`${look}, ${descendants} down, ${what}: ${b} does not stand beside ${a}`, beside({ x, rows, geometry }, a, b))
  }
  place(ids, 'the last child is not shown')
  place(new Set([...ids].filter(id => id !== 7)), 'closed under the last couple')
}

{ // Many invented families in which every third person marries again, seen from everybody.
  let seed = 11
  const chance = n => (seed = (seed * 48271) % 2147483647) % n
  for (let round = 0; round < 80; round++) {
    const couples = []; let next = 2, now = [1]
    for (let g = 0; g < 4; g++) now = now.flatMap(id => Array.from({ length: chance(3) ? 1 : 2 }, () => {
      const mate = next++, children = Array.from({ length: chance(3) }, () => next++)
      couples.push([id, mate, ...children])
      if (chance(3) === 0) couples.push([mate, next++, ...Array.from({ length: chance(3) }, () => next++)])
      if (chance(4) === 0) couples.push([next++, next++, mate])
      return children
    }).flat())
    invented.push(couples)
    for (const id of new Set(couples.flat())) {
      const tree = treeOf(couples, id), of = (map) => map.get(id) ?? []
      const all = buildRelationMaps(tree.relations, new Set(couples.flat()))
      const what = `family ${round}, seen from ${id}`
      holds(`${what}: somebody hangs in the air`, whole(tree, id))
      holds(`${what}: a parent or child is missing`, [...of(all.parentsOf), ...of(all.childrenOf)].every(o => tree.ids.has(o)))
      holds(`${what}: no husband or wife is there`, !of(all.spousesOf).length || of(all.spousesOf).some(s => tree.ids.has(s)))
      holds(`${what}: cards overlap`, !overlaps(tree.x, tree.rows, tree.geometry))
      for (const [one, other] of tree.shownWith) holds(`${what}: ${one} is shown with somebody who is not there`, tree.ids.has(other))
    }
  }
}

// ── Side branches ─────────────────────────────────────────────────────────────

/** Relations, with brothers and sisters of whom no parents are known. */
const withSiblings = (couples, linked) => [...relationsOf(couples), ...linked.map(([a, b]) => ({ type: 'sibling', person_a_id: a, person_b_id: b }))]
/** Everybody the person shares an ancestor with, walked independently of treePeople.ts, and whom they married. */
function relatives(relations, id) {
  const up = new Set([id]), near = (type, from, to) => o => relations.filter(r => r.type === type && r[from] === o).map(r => r[to])
  const linked = o => [...near('sibling', 'person_a_id', 'person_b_id')(o), ...near('sibling', 'person_b_id', 'person_a_id')(o)]
  for (const o of up) near('parent', 'person_b_id', 'person_a_id')(o).forEach(p => up.add(p))
  const blood = new Set(up)
  for (const o of blood) for (const c of [...near('parent', 'person_a_id', 'person_b_id')(o), ...linked(o)]) blood.add(c)
  const all = new Set(blood)
  for (const o of blood) {
    for (const s of [...near('spouse', 'person_a_id', 'person_b_id')(o), ...near('spouse', 'person_b_id', 'person_a_id')(o)]) all.add(s)
    for (const c of near('parent', 'person_a_id', 'person_b_id')(o)) near('parent', 'person_b_id', 'person_a_id')(c).forEach(p => all.add(p))
  }
  return { blood, all }
}
function drawTree(relations, id, depth, look, men = new Set()) {
  const everybody = new Set([id, ...relations.flatMap(r => [r.person_a_id, r.person_b_id])]), geometry = treeGeometry(look)
  const { ids, shownWith } = treePeople(id, everybody, relations, depth, new Map())
  const maps = buildRelationMaps(relations, ids), rows = assignGenerations(id, ids, maps)
  const x = layoutBranches({ probandId: id, visibleIds: ids, maps, genMap: rows, sexOf: o => men.has(o) ? 'M' : 'F', geometry })
  return { ids, shownWith, maps, rows, x, geometry, relations }
}
/** The same as overlaps(), quick enough for a large family. */
function covers({ x, rows, geometry }) {
  const line = [...x].sort(([a, ax], [b, bx]) => rows.get(a) - rows.get(b) || ax - bx)
  return line.some(([a, ax], i) => i > 0 && rows.get(a) === rows.get(line[i - 1][0]) && ax - line[i - 1][1] < geometry.NW + 5)
}
/** What holds in every tree, however far it reaches. */
function sound(what, tree, start) {
  const { ids, maps, rows, x, relations } = tree
  holds(`${what}: somebody has no place`, x.size === ids.size && [...x.values()].every(Number.isFinite))
  holds(`${what}: cards overlap`, !covers(tree))
  holds(`${what}: somebody hangs in the air`, whole(tree, start))
  holds(`${what}: a child is not below its parents`, relations.every(r => r.type !== 'parent' || !ids.has(r.person_a_id) || !ids.has(r.person_b_id) || rows.get(r.person_a_id) < rows.get(r.person_b_id)))
  holds(`${what}: a couple is not in one row`, [...ids].every(id => (maps.spousesOf.get(id) ?? []).every(s => rows.get(s) === rows.get(id))))
}
/** Ancestors stand over their child, and the children of everybody else are centred under them. For families in which no relatives married each other. */
function overTheirs(what, { ids, maps, x }, start) {
  const line = new Set([start]), at = id => x.get(id), of = (map, id) => (map.get(id) ?? []).filter(o => ids.has(o))
  for (const id of line) of(maps.parentsOf, id).forEach(p => line.add(p))
  const middle = list => (Math.min(...list) + Math.max(...list)) / 2
  for (const id of ids) {
    const parents = of(maps.parentsOf, id)
    if (id !== start && line.has(id) && parents.length === 2) holds(`${what}: the parents of ${id} are not over their child`, Math.abs(middle(parents.map(at)) - at(id)) < 0.5)
    const children = of(maps.childrenOf, id), mates = of(maps.spousesOf, id)
    if (line.has(id) || !children.length || !parents.length || mates.length > 1 || mates.some(m => of(maps.spousesOf, m).length > 1)) continue
    holds(`${what}: the children of ${id} are not under their parents`, Math.abs(middle([id, ...mates].map(at)) - middle(children.map(at))) < 0.5)
  }
}
const LEVEL = n => ({ ancestors: 3, descendants: 3, lateral: n })
const sorted = ids => [...ids].sort((a, b) => a - b)

// 1 with a wife and a child, a brother with two generations below, an aunt, a great-uncle, and theirs.
const DEEP = [[2, 3, 1, 10], [1, 20, 21], [10, 11, 12], [12, 13, 14], [14, 15, 16],
  [4, 5, 2, 30], [30, 31, 32], [32, 33, 34], [34, 35, 36], [8, 9, 4, 40], [40, 41, 42], [42, 43, 44], [44, 45, 46],
  [6, 7, 3, 50], [50, 51, 52], [60, 61, 31]]
const DEEP_MEN = new Set([2, 1, 10, 12, 14, 4, 30, 32, 34, 8, 40, 42, 44, 6, 50, 60])
{
  const always = [1, 2, 3, 4, 5, 6, 7, 8, 9, 20, 21], one = [10, 11], two = [12, 13, 30, 31, 32, 33, 50, 51, 52], three = [14, 15, 34, 35, 40, 41, 42, 43, 44, 45]
  const at = depth => sorted(drawTree(relationsOf(DEEP), 1, depth, 'base').ids)
  same('level 0', at(LEVEL(0)), sorted(always))
  same('level 1: brothers and sisters', at(LEVEL(1)), sorted([...always, ...one]))
  same('level 2: nephews, aunts, first cousins', at(LEVEL(2)), sorted([...always, ...one, ...two]))
  same('level 3: their children, great-uncles, second cousins', at(LEVEL(3)), sorted([...always, ...one, ...two, ...three]))
  same('the whole tree: all but the parents of who married in', at(WHOLE_TREE), sorted([...always, ...one, ...two, ...three, 16, 36, 46]))
}
const LINKED = withSiblings([[1, 2, 3], [4, 5, 6], [6, 7, 8]], [[1, 4], [4, 9]])
same('linked brothers: only themselves and whom they married at level 1', sorted(drawTree(LINKED, 1, LEVEL(1), 'base').ids), [1, 2, 3, 4, 5, 9])
same('linked brothers: with everybody below them in the whole tree', sorted(drawTree(LINKED, 1, WHOLE_TREE, 'base').ids), [1, 2, 3, 4, 5, 6, 7, 8, 9])
same('linked brothers, seen from a child', sorted(drawTree(LINKED, 3, WHOLE_TREE, 'base').ids), [1, 2, 3, 4, 5, 6, 7, 8, 9])

/** Families with something in them that a plain tree does not have. */
const CASES = {
  'several levels': relationsOf(DEEP),
  'second marriages in side branches': relationsOf([...DEEP, [30, 70, 71, 72], [70, 73, 74], [40, 75, 76], [5, 77, 78], [78, 79, 80], [52, 81, 82], [52, 83, 84], [52, 85]]),
  'half-brothers': relationsOf([[2, 3, 1, 10], [2, 4, 11, 12], [5, 3, 13], [11, 14, 15, 16], [13, 17, 18], [6, 7, 2, 20], [6, 8, 21], [9, 7, 22], [21, 23, 24], [22, 25, 26, 27]]),
  'cousins who married each other': relationsOf([[2, 3, 1], [4, 5, 2, 10, 11, 12], [10, 13, 14, 15], [11, 16, 17], [14, 17, 18, 19], [18, 20, 21], [12, 22, 23]]),
  'the person married a cousin': relationsOf([[2, 3, 1, 9], [4, 5, 2, 10], [10, 11, 12, 13], [1, 12, 14, 15], [13, 16, 17]]),
  'parents who are cousins': relationsOf([[2, 3, 1, 20], [4, 5, 2, 21], [6, 7, 3, 22], [8, 9, 4, 7, 23], [23, 24, 25], [21, 26, 27], [22, 28, 29]]),
  'an uncle who married his niece': relationsOf([[2, 3, 1, 10], [4, 5, 2, 11, 12], [10, 13, 14], [11, 14, 15, 16], [12, 17, 18], [15, 19, 20]]),
  'two brothers who married two sisters': relationsOf([[2, 3, 1], [4, 5, 2, 10], [6, 7, 3, 11], [10, 11, 12, 13], [12, 14, 15]]),
  'widowed grandparents who married each other': relationsOf([[2, 3, 1], [4, 5, 2, 10], [6, 7, 3, 11], [4, 7, 12], [12, 13, 14]]),
  'a widow and her daughter married the same man': relationsOf([[2, 3, 1, 10], [10, 11, 12], [30, 11, 13], [10, 13, 14]]),
  'linked brothers with families': LINKED,
  'linked brothers of a grandfather': withSiblings([[2, 3, 1], [4, 5, 2, 10], [20, 21, 22, 23], [22, 24, 25], [30, 31, 32]], [[4, 20], [5, 30], [20, 40]]),
  'only one line is known': relationsOf([[2, 1, 10], [3, 2, 11], [4, 3, 12], [11, 13, 14], [12, 15, 16], [16, 17, 18]]),
}
for (const look of ['base', 'album', 'branches']) for (const [name, relations] of Object.entries(CASES)) {
  const people = new Set(relations.flatMap(r => [r.person_a_id, r.person_b_id]))
  for (const id of people) {
    for (const lateral of [0, 1, 2, 3, 4]) {
      const tree = drawTree(relations, id, LEVEL(lateral), look, DEEP_MEN)
      if (!name.startsWith('a widow and')) sound(`${look}, ${name}, level ${lateral}, seen from ${id}`, tree, id)
      else holds(`${look}, ${name}, seen from ${id}: cards overlap`, !covers(tree))
    }
    const tree = drawTree(relations, id, WHOLE_TREE, look, DEEP_MEN), what = `${look}, ${name}, whole, seen from ${id}`
    // There the rows contradict each other: mother, daughter and husband cannot all share one.
    if (!name.startsWith('a widow and')) sound(what, tree, id)
    else holds(`${what}: cards overlap`, tree.x.size === tree.ids.size && !covers(tree))
    same(`${what}: who is in it`, sorted(tree.ids), sorted(relatives(relations, id).all))
    holds(`${what}: a husband or wife is chosen though all are there`, tree.shownWith.size === 0)
    if (['several levels', 'only one line is known'].includes(name)) overTheirs(what, tree, id)
  }
}
{ // The side of the father stays on the left of the mother's, in every row.
  for (const look of ['base', 'album', 'branches']) {
    const { x, rows } = drawTree(relationsOf(DEEP), 1, WHOLE_TREE, look, DEEP_MEN)
    const left = [30, 32, 34, 36, 40, 42, 44, 46], right = [50, 52]
    holds(`${look}: the two sides are mixed`, left.every(a => right.every(b => rows.get(a) !== rows.get(b) || x.get(a) < x.get(b))) && left.every(a => x.get(a) < 0) && right.every(b => x.get(b) > 0))
  }
}

/** An invented family of about `size` people: couples of six generations; some marry twice, some a relative. */
function largeFamily(size, seed, mixed) {
  const chance = n => (seed = (seed * 48271) % 2147483647) % n
  const couples = []; let next = 1, grown = []
  const settle = id => {
    const mate = next++, children = Array.from({ length: 1 + chance(4) }, () => next++)
    couples.push([id, mate, ...children])
    if (mixed && chance(5) === 0) { const more = Array.from({ length: chance(3) }, () => next++); couples.push([chance(2) ? id : mate, next++, ...more]); children.push(...more) }
    if (chance(6) === 0) couples.push([next++, next++, mate])
    return children
  }
  let now = [next++, next++, next++]
  while (next < size) {
    const later = []
    for (const id of now) { if (next >= size) break; if (chance(6)) later.push(...settle(id)) }
    if (mixed && later.length > 8) { const a = later[0], b = later[later.length - 1]; couples.push([a, b, next++, next++]); later.splice(later.length - 1, 1); later.shift() }
    grown = later.length ? later : [next++]
    if (!later.length) couples.push([now[0], next++, ...grown])
    now = grown
  }
  // The three families at the top come together, so that everybody has relatives.
  couples.push([next++, next++, 1, 2, 3])
  return { relations: relationsOf(couples), last: now[now.length >> 1] }
}
for (const mixed of [false, true]) for (let seed = 1; seed <= 4; seed++) {
  const { relations, last } = largeFamily(300, seed * 7, mixed), people = [...new Set(relations.flatMap(r => [r.person_a_id, r.person_b_id]))]
  for (const look of ['base', 'album', 'branches']) for (const id of [last, ...people.filter((_, i) => i % 29 === seed)]) {
    const tree = drawTree(relations, id, WHOLE_TREE, look), what = `${look}, ${people.length} people${mixed ? ', mixed' : ''}, seed ${seed}, seen from ${id}`
    sound(what, tree, id)
    if (look === 'base') same(`${what}: who is in it`, sorted(tree.ids), sorted(relatives(relations, id).all))
    if (!mixed) overTheirs(what, tree, id)
  }
}

if (process.argv.includes('--times')) for (const size of [330, 1150]) for (const mixed of [false, true]) {
  const { relations, last } = largeFamily(size, 7, mixed)
  let tree
  const times = Array.from({ length: 7 }, () => { const start = performance.now(); tree = drawTree(relations, last, WHOLE_TREE, 'base'); return performance.now() - start })
  console.log(`${tree.ids.size} people in the tree${mixed ? ', with second marriages and cousins who married' : ''}: ${Math.round(times[0])} ms at first, then ${Math.round(times.slice(1).sort((a, b) => a - b)[3])} ms`)
}

{ // A folded branch takes along whoever married into it, but nobody who belongs to the tree another way.
  const folded = (couples, id, ...closed) => { const { ids, maps } = drawTree(relationsOf(couples), id, WHOLE_TREE, 'base'); return sorted(unfolded(id, ids, new Set(closed), maps)) }
  same('nothing folded', folded(DEEP, 1), sorted(drawTree(relationsOf(DEEP), 1, WHOLE_TREE, 'base').ids))
  same('a brother whose son is married', folded([[1, 2, 3, 4], [4, 5, 6], [6, 7, 8]], 3, 4), [1, 2, 3, 4, 5])
  same('a cousin who married a cousin', folded([[1, 2, 3, 4, 5], [4, 6, 7], [5, 8, 9], [7, 9, 10]], 3, 4), [1, 2, 3, 4, 5, 6, 8, 9])
}

// ── The saved picture: nobody private ─────────────────────────────────────────

{ // 1 and 2 have 3 and 4; 3 married 5, their child is 6; 6 married 7, their child is 8.
  const couples = [[1, 2, 3, 4], [3, 5, 6], [6, 7, 8]]
  const seen = (secret, of = couples) => { const { gone, unknown } = withoutPrivate(new Set(of.flat()), new Set(secret), relationsOf(of)); return [sorted(gone), sorted(unknown)] }
  same('nobody is private', seen([]), [[], []])
  same('a private child at the end', seen([8]), [[8], []])
  same('a private brother without a family', seen([4]), [[4], []])
  same('a private husband whose child has the mother', seen([7]), [[7], []])
  same('one of two grandparents', seen([1]), [[1], []])
  same('somebody between the grandparents and a child', seen([3]), [[], [3]])
  same('two in a row between others', seen([3, 6]), [[], [3, 6]])
  same('a whole branch', seen([6, 7, 8]), [[6, 7, 8], []])
  same('both parents of a brother and a sister: one is enough', seen([1, 2], [[1, 2, 3, 4]]), [[1], [2]])
  same('everybody is private', seen([1, 2, 3, 4], [[1, 2, 3, 4]]), [[1, 2, 3, 4], []])
}

// ── The tree as it opens: 3 up, 3 down, 1 aside ───────────────────────────────

{ // Whoever changes these places on purpose writes the new sums here.
  const SUMS = { base: '940cf88058fb8d29', album: '7a9892e01460d406', branches: '72f77094808f80d3' }
  for (const look of ['base', 'album', 'branches']) {
    const sum = createHash('sha256')
    for (const couples of [...invented, TWICE]) for (const id of new Set(couples.flat())) {
      const { x, rows } = treeOf(couples, id, new Map(), look)
      sum.update(JSON.stringify([...x].sort(([a], [b]) => a - b).map(([who, at]) => [who, Math.round(at * 10) + 0, rows.get(who)])))
    }
    same(`${look}: places in the tree as it opens`, sum.digest('hex').slice(0, 16), SUMS[look])
  }
}

console.log(failed ? `${failed} of ${checks} checks failed` : `ok: ${checks} checks`)
process.exit(failed ? 1 : 0)
