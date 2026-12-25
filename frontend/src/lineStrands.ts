/**
 * The streams of the tree in the look `branches`: from every parent one strand per family line runs
 * to the child. Where the parents of several children meet, their strands join into one bundle that
 * splits again below. Pure, like branchLayout.ts; the tree and the PNG draw the same paths.
 */
import type { FamilyLines, Line } from './familyLines'
import type { TreeGeometry } from './treeGeometry'

export interface Station { x: number; y: number; /** The name stands on this side of the portrait. */ label: 'left' | 'right' }
/** `ribbon`: strands of one ribbon lie side by side. `over`: it passes over the ribbons before it and needs an edge. */
export interface Strand { key: string; ribbon: string; over: boolean; d: string; line: Line | null }

/** Width of a strand, and from the middle of one to the middle of the next. */
export const STRAND = 8, PITCH = 10
/** The edge in the colour of the page that keeps two crossing ribbons apart. */
export const CASING = STRAND + 7
/** How wide the bends are. */
const BEND = 36

/**
 * Where the portrait of everybody is. A couple stands face to face with the names outside, so that
 * nothing written lies between the two.
 */
export function stations(nodes: { id: number; x: number; y: number }[], couples: [number, number][], { NW, NH }: TreeGeometry): Map<number, Station> {
  const at = new Map(nodes.map(n => [n.id, n]))
  const matesOnTheRight = new Set<number>()
  for (const [a, b] of couples) {
    const p = at.get(a), q = at.get(b)
    if (p && q && p.y === q.y) matesOnTheRight.add(p.x < q.x ? a : b)
  }
  const shift = (NW - NH) / 2
  return new Map(nodes.map(({ id, x, y }): [number, Station] => {
    const left = matesOnTheRight.has(id)
    return [id, { x: left ? x + shift : x - shift, y, label: left ? 'left' : 'right' }]
  }))
}

/** Down, across at the height `y`, and down again, with round corners. `first` is the most the first one may take. */
export function bend(x1: number, y1: number, x2: number, y2: number, y: number, first = BEND): string {
  const dx = x2 - x1, side = Math.sign(dx)
  if (Math.abs(dx) < 0.5) return `M${x1} ${y1}V${y2}`
  const room = Math.min(y - y1, y2 - y)
  if (Math.abs(dx) < 2 * BEND) {
    const reach = Math.min(room, Math.max(BEND, Math.abs(dx)))
    return `M${x1} ${y1}V${y - reach}C${x1} ${y} ${x2} ${y} ${x2} ${y + reach}V${y2}`
  }
  const r = Math.max(0, Math.min(BEND, room)), r1 = Math.min(r, first)
  return `M${x1} ${y1}V${y - r1}Q${x1} ${y} ${x1 + side * r1} ${y}H${x2 - side * r}Q${x2} ${y} ${x2} ${y + r}V${y2}`
}

export function strands(places: Map<number, Station>, parentsOf: Map<number, number[]>, of: FamilyLines['of'], { NW, NH, VG }: TreeGeometry): Strand[] {
  const families = new Map<string, { parents: number[]; children: number[] }>()
  for (const [child, all] of parentsOf) {
    const parents = all.filter(p => places.has(p)).sort((a, b) => places.get(a)!.x - places.get(b)!.x)
    if (!places.has(child) || !parents.length) continue
    const key = parents.join('-')
    if (!families.has(key)) families.set(key, { parents, children: [] })
    families.get(key)!.children.push(child)
  }

  const drawn: Strand[] = []
  const bars: { from: number; to: number; y: number }[] = []
  for (const [key, { parents, children }] of families) {
    const at = (id: number) => places.get(id)!
    const own = (id: number): (Line | null)[] => of.get(id) ?? []
    // Beside somebody of the four lines whoever married in needs no strand: the marriage shows them.
    const all = [...new Set(parents.flatMap(own))].sort() as (Line | null)[]
    const lines = all.length ? all : [null]
    const linesOf = (id: number) => all.length ? own(id) : [null]
    const offset = (list: (Line | null)[], line: Line | null) => (list.indexOf(line) - (list.length - 1) / 2) * PITCH
    /** Strands that go to the right are bent the other way round than those to the left; so none crosses its neighbour. */
    const height = (y: number, dx: number, o: number) => y - Math.sign(dx) * o

    const foot = Math.max(...parents.map(p => at(p).y)) + NH / 2
    const top = Math.min(...children.map(c => at(c).y)) - NH / 2
    const xs = [...parents, ...children].map(id => at(id).x), from = Math.min(...xs), to = Math.max(...xs)
    /** Two families in the same row whose children reach under each other do not share a height. */
    const level = (y: number) => {
      const wide = (lines.length + 1) * PITCH
      while (y > foot + wide && bars.some(b => b.from < to && b.to > from && Math.abs(b.y - y) < wide)) y -= wide / 2
      bars.push({ from, to, y })
      return y
    }
    const add = (id: string, d: string, line: Line | null, over = false) => drawn.push({ key: `${key}:${id}:${line}`, ribbon: `${key}:${id}`, over, d, line })

    if (children.length === 1) {
      const child = children[0], y = level((Math.max(foot, top - VG) + top) / 2)
      for (const p of parents) for (const line of linesOf(p)) {
        const x1 = at(p).x + offset(linesOf(p), line), o = offset(lines, line), x2 = at(child).x + o
        add(`${p}-${child}`, bend(x1, at(p).y, x2, at(child).y, height(y, x2 - x1, o)), line)
      }
      continue
    }
    const sources = parents.filter(p => linesOf(p).length)
    let middle = sources.reduce((s, p) => s + at(p).x, 0) / sources.length
    // Between two parents the bundle may as well fall straight on the child that is nearly under them.
    const under = children.map(c => at(c).x).sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle))[0]
    if (sources.length > 1 && Math.abs(under - middle) < NW / 2) middle = under
    const split = level(top - VG * 0.3), join = Math.min(foot + VG * 0.24, split - 2 * PITCH), half = (join + split) / 2
    // The nearest child last, so that its ribbon lies on top where they part.
    const byDistance = [...children].sort((a, b) => Math.abs(at(b).x - middle) - Math.abs(at(a).x - middle))
    // Under a ribbon that runs straight down, the others need no round corner to leave the bundle.
    const hidden = byDistance.some(c => Math.abs(at(c).x - middle) < 1) ? PITCH / 2 : BEND
    for (const child of byDistance) for (const line of lines) {
      const o = offset(lines, line), dx = at(child).x - middle
      add(`${child}`, bend(middle + o, half, at(child).x + o, at(child).y, height(split, dx, o), hidden), line, true)
    }
    // Last, so that the edges of the ribbons below do not cut into it.
    for (const p of parents) for (const line of linesOf(p)) {
      const x1 = at(p).x + offset(linesOf(p), line), o = offset(lines, line), x2 = middle + o
      add(`${p}`, bend(x1, at(p).y, x2, half + 1, height(join, x2 - x1, o)), line)
    }
  }
  return drawn
}

/** The strands one ribbon after the other, for drawing. */
export function ribbons(all: Strand[]): Strand[][] {
  const found = new Map<string, Strand[]>()
  for (const s of all) found.set(s.ribbon, [...(found.get(s.ribbon) ?? []), s])
  return [...found.values()]
}

/** The ring of a portrait: a full circle, or one equal part for each line, from the foot over the left side. */
export function ringParts(lines: Line[], cx: number, cy: number, r: number): { line: Line; d: string }[] {
  const n = lines.length
  if (n === 1) return [{ line: lines[0], d: `M${cx} ${cy + r}A${r} ${r} 0 1 1 ${cx} ${cy - r}A${r} ${r} 0 1 1 ${cx} ${cy + r}` }]
  const point = (part: number) => { const a = Math.PI / 2 + part / n * 2 * Math.PI; return `${+(cx + r * Math.cos(a)).toFixed(2)} ${+(cy + r * Math.sin(a)).toFixed(2)}` }
  return lines.map((line, i) => ({ line, d: `M${point(i)}A${r} ${r} 0 0 1 ${point(i + 1)}` }))
}
