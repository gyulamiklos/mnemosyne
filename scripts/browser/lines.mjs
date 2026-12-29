// Checks who belongs to which of the four grandparent lines (frontend/src/familyLines.ts), and the
// streams the tree draws from it (lineStrands.ts), without a browser.
//
//   node scripts/browser/lines.mjs        needs Node 22.18 or newer (it reads the TypeScript files itself)
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const src = join(dirname(fileURLToPath(import.meta.url)), '../../frontend/src')
const { familyLines, unitedLines } = await import(join(src, 'familyLines.ts'))
const { PITCH, ringParts, stations, strands } = await import(join(src, 'lineStrands.ts'))
const { layoutBranches } = await import(join(src, 'branchLayout.ts'))
const { treeGeometry } = await import(join(src, 'treeGeometry.ts'))

let failed = 0, checks = 0
const same = (what, got, wanted) => {
  checks++
  if (JSON.stringify(got) !== JSON.stringify(wanted)) { failed++; console.log(`FAILED  ${what}: ${JSON.stringify(got)}, not ${JSON.stringify(wanted)}`) }
}
const holds = (what, ok) => same(what, !!ok, true)

/** [father, mother, ...children]; 0 is somebody unknown. Even numbers are men, odd ones women, unless `sexes` says otherwise. */
function family(couples, { siblings = [], sexes = {} } = {}) {
  const ids = new Set([...couples.flat(), ...siblings.flat()].filter(Boolean)), relations = []
  for (const [f, m, ...children] of couples) {
    if (f && m) relations.push({ type: 'spouse', person_a_id: f, person_b_id: m })
    for (const p of [f, m]) if (p) for (const c of children) relations.push({ type: 'parent', person_a_id: p, person_b_id: c })
  }
  for (const [a, b] of siblings) relations.push({ type: 'sibling', person_a_id: a, person_b_id: b })
  return { people: [...ids].map(id => ({ id, sex: id in sexes ? sexes[id] : id % 2 ? 'F' : 'M' })), relations }
}
const linesOf = (start, f) => familyLines(start, f.people, f.relations)
/** 'ABCD' for somebody with all four lines, '' for nobody's relative. */
const letters = result => id => (result.of.get(id) ?? []).map(l => 'ABCD'[l]).join('')
const heads = result => result.heads.map(h => 'ABCD'[h.line] + h.id).join(' ')

// The start is 1; the parents are 2 and 3, the grandparents 4 5 and 6 7, a great-grandfather 8.
const GRAND = [[2, 3, 1], [4, 5, 2], [6, 7, 3]]

{ // ── The plain case ──
  const all = linesOf(1, family([...GRAND, [8, 9, 4], [10, 11, 7]])), is = letters(all)
  same('each line has its grandparent', heads(all), 'A4 B5 C6 D7')
  same('the start has all four', is(1), 'ABCD')
  same('the father has his two', is(2), 'AB'); same('the mother has hers', is(3), 'CD')
  same('a line goes up', [8, 9, 10, 11].map(is), ['A', 'A', 'D', 'D'])
}
{ // ── Shared descendants, and who married in ──
  // 1 married 20, children 21 and 22; 22 married 23. The father's brother 30 with a wife 31 and a son 32. A brother 40.
  const is = letters(linesOf(1, family([[2, 3, 1, 40], ...GRAND.slice(1), [4, 5, 2, 30], [20, 1, 21, 22], [22, 23, 24], [30, 31, 32], [8, 9, 4, 50], [50, 51, 52]])))
  same('children and grandchildren have all four', [21, 22, 24].map(is), ['ABCD', 'ABCD', 'ABCD'])
  same('a brother too', is(40), 'ABCD')
  same('uncle and cousin have the two of one side', [30, 32].map(is), ['AB', 'AB'])
  same('whoever married in has none', [20, 23, 31, 51].map(is), ['', '', '', ''])
  same('the brother of a grandfather, and his child, have one', [50, 52].map(is), ['A', 'A'])
}
{ // ── Second marriages ──
  // The grandfather 4 married 41 too: a son 42. The mother 3 has a daughter 43 with 44.
  const is = letters(linesOf(1, family([...GRAND, [4, 41, 42], [44, 3, 43], [42, 45, 46]])))
  same('the half-brother of the father has only the shared line', [42, 46].map(is), ['A', 'A'])
  same('the second wife has none', is(41), '')
  same('a half-sister has the lines of the shared mother', is(43), 'CD')
}
{ // ── Unknown parents ──
  const one = linesOf(1, family([[2, 3, 1], [4, 5, 2]]))
  same('a parent without parents begins the line', heads(one), 'A4 B5 C3')
  same('and has it', [1, 3].map(letters(one)), ['ABC', 'C'])
  const half = linesOf(1, family([[2, 3, 1], [0, 5, 2], [6, 0, 3]]))
  same('one known grandparent on each side keeps its own place', heads(half), 'B5 C6')
  same('father, mother and start', [2, 3, 1].map(letters(half)), ['B', 'C', 'BC'])
  same('only a mother is known', heads(linesOf(1, family([[0, 3, 1], [6, 7, 3]]))), 'C6 D7')
  same('no parents: no lines', [heads(linesOf(1, family([[1, 2, 5]]))), linesOf(1, family([[1, 2, 5]])).of.size], ['', 0])
  same('the sexes are not known', heads(linesOf(1, family(GRAND, { sexes: { 2: null, 3: null, 4: null, 5: null } }))), 'A4 B5 C6 D7')
  same('only the mother\'s sex is known', heads(linesOf(1, family([[3, 2, 1]], { sexes: { 2: null } }))), 'A2 C3')
}
{ // ── From somebody else of the same family ──
  // A grandfather 4 with his own four grandparents 12 to 15 over 8 and 9; his wife 5 has none known; 20 married 1.
  const f = family([...GRAND, [8, 9, 4], [12, 13, 8], [14, 15, 9], [20, 1, 21], [0, 25, 20]])
  const grandfather = linesOf(4, f), is = letters(grandfather)
  same('from a grandfather: his own four grandparents', heads(grandfather), 'A12 B13 C14 D15')
  same('he, his son and his granddaughter have all four', [4, 2, 1, 21].map(is), ['ABCD', 'ABCD', 'ABCD', 'ABCD'])
  same('his parents have two each', [8, 9].map(is), ['AB', 'CD'])
  same('his wife, and the side of the mother, have none', [5, 3, 6, 7, 20].map(is), ['', '', '', '', ''])
  same('and his letters are not those of the start 1', letters(linesOf(1, f))(8), 'A')
  const wife = linesOf(7, family([...GRAND, [10, 11, 7]]))
  same('a grandmother with known parents only: two lines, no empty letters', heads(wife), 'A10 C11')
  same('her husband has none, her daughter both', [6, 3, 1].map(letters(wife)), ['', 'AC', 'AC'])
  const married = linesOf(20, f)
  same('from somebody who married in: only their own mother', heads(married), 'C25')
  same('the child has that line, the spouse and their ancestors none', [20, 21, 1, 2, 4].map(letters(married)), ['C', 'C', '', '', ''])
  const oldest = linesOf(12, f)
  same('from somebody without parents: nothing', [heads(oldest), oldest.of.size], ['', 0])
}
{ // ── Nobody chosen, or somebody who is gone ──
  for (const start of [null, 999]) { const none = linesOf(start, family(GRAND)); same(`start ${start}`, [none.of.size, none.heads.length], [0, 0]) }
}
{ // ── Relatives who share ancestors, brothers without parents, a circle ──
  // Father and mother are cousins: 4 and 6 are brothers, sons of 8 and 9.
  const is = letters(linesOf(1, family([...GRAND, [8, 9, 4, 6]])))
  same('the shared ancestor has both lines', is(8), 'AC'); same('and so has everybody below', [2, 3, 1].map(is), ['ABC', 'ACD', 'ABCD'])
  const loose = letters(linesOf(1, family([...GRAND, [60, 61, 62]], { siblings: [[4, 60], [4, 62]] })))
  same('a brother entered without parents belongs to the line, with his children', [60, 62].map(loose), ['A', 'A'])
  same('his wife does not', loose(61), '')
  const circle = family(GRAND); circle.relations.push({ type: 'parent', person_a_id: 1, person_b_id: 4 })
  holds('a wrong circle ends', linesOf(1, circle).of.size > 0)
}
same('a photograph shows the lines of all on it', unitedLines(linesOf(1, family(GRAND)).of, [4, 3, 4, 999]), [0, 2, 3])

// ── The streams ───────────────────────────────────────────────────────────────
{
  const geometry = treeGeometry('branches'), { NH, VG } = geometry
  const f = family([[2, 3, 1, 40, 41], [4, 5, 2], [6, 7, 3], [8, 9, 4], [20, 1, 21]]), rows = new Map([[1, 0], [40, 0], [41, 0], [20, 0], [21, 1], [2, -1], [3, -1], [4, -2], [5, -2], [6, -2], [7, -2], [8, -3], [9, -3]])
  const maps = { childrenOf: new Map(), parentsOf: new Map(), spousesOf: new Map(), siblingOf: new Map() }
  const add = (map, a, b) => map.set(a, [...(map.get(a) ?? []), b])
  for (const { type, person_a_id: a, person_b_id: b } of f.relations)
    if (type === 'parent') { add(maps.childrenOf, a, b); add(maps.parentsOf, b, a) } else { add(maps.spousesOf, a, b); add(maps.spousesOf, b, a) }
  const x = layoutBranches({ probandId: 1, visibleIds: new Set(rows.keys()), maps, genMap: rows, sexOf: id => id % 2 ? 'F' : 'M', geometry })
  const nodes = [...x].map(([id, at]) => ({ id, x: at, y: rows.get(id) * (NH + VG) }))
  const couples = f.relations.filter(r => r.type === 'spouse').map(r => [r.person_a_id, r.person_b_id])
  const places = stations(nodes, couples, geometry), { of } = linesOf(1, f), drawn = strands(places, maps.parentsOf, of, geometry)

  for (const [a, b] of couples) {
    const [l, r] = places.get(a).x < places.get(b).x ? [a, b] : [b, a]
    same(`${a} and ${b} stand face to face`, [places.get(l).label, places.get(r).label], ['left', 'right'])
  }
  holds('every number in a path is a number', drawn.every(s => !/NaN|undefined|Infinity/.test(s.d)))
  same('no strand is drawn twice', new Set(drawn.map(s => s.key)).size, drawn.length)
  holds('every strand goes down', drawn.every(s => { const y = [...s.d.matchAll(/V(-?[\d.]+)/g)].map(m => +m[1]); return y.every((v, i) => !i || v >= y[i - 1]) }))
  /** Of an only child the key names the parent too: both parents may bring the same line. */
  const into = child => new Set(drawn.filter(s => s.key.split(':')[1].split('-').pop() === `${child}` && s.d.endsWith(`V${places.get(child).y}`)).map(s => s.line)).size
  same('one strand for each line reaches the child', [1, 40, 2, 3, 4, 21].map(into), [4, 4, 2, 2, 1, 4])
  holds('the bundle is narrower than the portrait', 4 * PITCH < NH)
  same('a ring has a part for each line', [1, 2, 4].map(n => ringParts([0, 1, 2, 3].slice(0, n), 0, 0, 10).length), [1, 2, 4])
}

console.log(`${checks} checks, ${failed} failed`)
process.exit(failed ? 1 : 0)
