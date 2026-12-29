/**
 * The path between two people as a small family tree: the row is the generation. Pure, for the
 * window and for the exported picture (RelationPathModal.tsx), and tested in Node
 * (scripts/browser/layouts.mjs).
 *
 * A parent stands over the child; spouses, and brothers and sisters joined directly, stand side by
 * side. The path only ever moves on to the right: one column for each step to the side, and one
 * where it turns from going up to going down or back. Inside a column it runs one way, so nobody
 * can land on anybody.
 */
export type EdgeLabel = 'parent' | 'child' | 'sibling' | 'spouse'

export interface PathEdge {
  fromId: number
  toId: number
  /** What `fromId` is to `toId`: a `parent` edge leads down to the child, a `child` edge up to the parent. */
  label: EdgeLabel
  blood: boolean
}

export interface KinshipPlace { id: number; col: number; row: number }
export interface KinshipGrid { places: KinshipPlace[]; cols: number; rows: number }

export function layoutKinship(startId: number, path: PathEdge[]): KinshipGrid {
  const places: KinshipPlace[] = [{ id: startId, col: 0, row: 0 }]
  let col = 0, row = 0, way = 0       // way: 1 down, -1 up, 0 to the side or not yet
  for (const { toId, label } of path) {
    const step = label === 'parent' ? 1 : label === 'child' ? -1 : 0
    if (!step || (way && way !== step)) col++
    row += step; way = step
    places.push({ id: toId, col, row })
  }
  const top = Math.min(...places.map(p => p.row))
  for (const p of places) p.row -= top
  return { places, cols: col + 1, rows: Math.max(...places.map(p => p.row)) + 1 }
}

export interface KinshipSizes {
  cardW: number
  cardH: number
  /** Between two columns, and between two generations. */
  gapX: number
  gapY: number
  /** How far under the top of a card the lines to the side run. */
  lineY: number
}
export interface KinshipLink { edge: PathEdge; points: [number, number][] }
export interface KinshipPicture {
  width: number
  height: number
  /** The left top corner of every card, in the order of the path. */
  cards: { id: number; x: number; y: number }[]
  /** One line for every step of the path, straight or with corners. */
  links: KinshipLink[]
}

export function drawKinship({ places, cols, rows }: KinshipGrid, path: PathEdge[], { cardW, cardH, gapX, gapY, lineY }: KinshipSizes): KinshipPicture {
  const cards = places.map(p => ({ id: p.id, x: p.col * (cardW + gapX), y: p.row * (cardH + gapY) }))
  const links = path.map((edge, i): KinshipLink => {
    const a = cards[i], b = cards[i + 1]
    if (a.y === b.y) return { edge, points: [[a.x + cardW, a.y + lineY], [b.x, b.y + lineY]] }
    const [parent, child] = a.y < b.y ? [a, b] : [b, a]
    const from = parent.x + cardW / 2, to = child.x + cardW / 2, bottom = parent.y + cardH, middle = bottom + gapY / 2
    return { edge, points: from === to ? [[from, bottom], [to, child.y]] : [[from, bottom], [from, middle], [to, middle], [to, child.y]] }
  })
  return { width: cols * cardW + (cols - 1) * gapX, height: rows * cardH + (rows - 1) * gapY, cards, links }
}
