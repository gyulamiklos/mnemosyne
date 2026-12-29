/**
 * The four lines as streams through the tree of the mock-up (look `branches`). A father's lines and a
 * mother's leave their portraits towards each other, meet between them and run on side by side to the
 * children. Pure, so that scripts/browser/mockup.mjs can measure it.
 *
 * lineStrands.ts of the desktop app draws the same strands, but its fathers always stand on the left.
 * Here somebody married twice stands on the outside, so the order of the strands is inherited from
 * where the parents stand; otherwise two of them would cross right after they met.
 */
import type { FamilyLines, Line } from '../../src/familyLines.ts'
import { bend, type Strand } from '../../src/lineStrands.ts'
import type { TreeLayout } from '../../src/hub/tree/layout.ts'

export interface Place { x: number; y: number }
/** The radius of a portrait, and from the middle of one strand to the middle of the next. */
export interface StreamSize { radius: number; pitch: number }

/** How wide the bend is where two parents meet. */
const BEND = 36
const pairKey = (ids: number[]) => [...ids].sort((a, b) => a - b).join('-')

export function streams(layout: TreeLayout, places: ReadonlyMap<number, Place>, of: FamilyLines['of'], { radius, pitch }: StreamSize): Strand[] {
  const at = (id: number) => places.get(id)!
  const together = new Set(layout.couples.filter(c => !c.under).map(c => pairKey([c.a, c.b])))
  /** From left to right, as they came from the parents. */
  const order = new Map<number, Line[]>()
  const own = (id: number): Line[] => order.get(id) ?? of.get(id) ?? []
  const offset = (list: (Line | null)[], line: Line | null) => (list.indexOf(line) - (list.length - 1) / 2) * pitch

  const drawn: Strand[] = []
  const byRow = [...layout.families].sort((a, b) => at(a.parents[0]).y - at(b.parents[0]).y)
  for (const f of byRow) {
    const parents = [...f.parents].sort((a, b) => at(a).x - at(b).x), key = pairKey(parents)
    const known = [...new Set(parents.flatMap(own))]
    for (const c of f.children) if (known.length) order.set(c.id, [...known, ...(of.get(c.id) ?? []).filter(l => !known.includes(l))])
    // Beside somebody of the four lines, whoever married in needs no stream: the marriage shows them.
    const lines: (Line | null)[] = known.length ? known : [null], from = (id: number) => known.length ? own(id) : lines
    const half = (lines.length - 1) / 2 * pitch

    const pair = parents.length === 2 && together.has(key)
    let x = pair ? (at(parents[0]).x + at(parents[1]).x) / 2 : parents.length === 1 ? at(parents[0]).x : f.x
    if (pair) {
      // Between two parents they may as well fall straight on the child that is nearly under them.
      const free = radius + half + pitch
      const under = f.children.map(c => at(c.id).x).sort((a, b) => Math.abs(a - x) - Math.abs(b - x))[0]
      if (under > at(parents[0]).x + free && under < at(parents[1]).x - free && Math.abs(under - x) < 2 * radius) x = under
    }
    const y = pair ? at(parents[0]).y : f.y, middle = (y + f.barY) / 2
    const add = (id: string, d: string, line: Line | null, over = false) => drawn.push({ key: `${key}:${id}:${line}`, ribbon: `${key}:${id}`, over, d, line })

    // Beside a ribbon that falls straight down the others need no round corner to leave the bundle: most of it would be covered.
    const corner = f.children.some(c => Math.abs(at(c.id).x - x) < 1) ? pitch / 2 : BEND
    // The nearest child last, so that its ribbon lies on top where they part.
    for (const c of [...f.children].sort((a, b) => Math.abs(at(b.id).x - x) - Math.abs(at(a.id).x - x))) for (const line of lines) {
      const o = offset(lines, line), dx = at(c.id).x - x
      add(`${c.id}`, bend(x + o, middle, at(c.id).x + o, at(c.id).y, f.barY - Math.sign(dx) * o, corner), line, true)
    }
    // Last, so that the edges of the ribbons below do not cut into them.
    for (const p of parents) for (const line of from(p)) {
      const o = x + offset(lines, line), mine = offset(from(p), line), side = Math.sign(x - at(p).x)
      if (pair) {
        const level = at(p).y - side * mine, r = Math.min(BEND, Math.abs(o - at(p).x), middle - level)
        add(`from-${p}`, `M${at(p).x} ${level}H${o - side * r}Q${o} ${level} ${o} ${level + r}V${middle + 1}`, line)
      } else add(`from-${p}`, bend(at(p).x + mine, at(p).y, o, middle + 1, f.y - side * offset(lines, line)), line)
    }
  }
  return drawn
}
