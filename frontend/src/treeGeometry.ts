import type { Look } from './look'

/**
 * Family tree node geometry — shared by the interactive view and the PNG export.
 *
 * These must be one definition, not two. `TreeView` computes node positions from
 * them, while `TreeExportModal` only *draws* cards at those positions; if the two
 * copies drift, the exported image gets correctly-placed cards of the wrong size
 * and they overlap or leave gaps.
 *
 * Sizing is driven by the text a card has to hold; see the budget beside each size.
 */

export interface TreeGeometry {
  /** Node width. */
  NW: number
  /** Node height. */
  NH: number
  /** Horizontal gap between sibling nodes. */
  HG: number
  /** Vertical gap between generations. */
  VG: number
  /** Padding around the whole tree. */
  PAD: number
  /**
   * What branchLayout.ts works with: the gap within a couple, between two
   * families, and between the father's and the mother's side. HG is then the gap between brothers
   * and sisters. A tree fitted to a window is short of height, not of width, so these are generous.
   */
  branches: { couple: number; families: number; sides: number }
  /** Height of the face. The text is under it, or beside it at a station. */
  face: number
  /** Width of the face where it is an oval that stands free, without a card. Otherwise it is as wide as the node. */
  oval?: number
  /** A round portrait with the name beside it, and streams in place of lines (lineStrands.ts). The portrait is as high as the node. */
  station?: boolean
}

/** Under the face: 6 + three lines of name (3 x 20) + the years (20) + 8 = 94. */
const PORTRAIT: TreeGeometry = { NW: 152, NH: 230, HG: 24, VG: 64, PAD: 28, branches: { couple: 24, families: 88, sides: 176 }, face: 136 }
/** Under the oval: 8 + two lines of the largest name (2 x 28) + the years (24) = 88. Wide, because a tree fitted to a window is short of height. */
const OVAL: TreeGeometry = { NW: 200, NH: 220, HG: 20, VG: 44, PAD: 28, branches: { couple: 16, families: 60, sides: 140 }, face: 132, oval: 108 }
/** With 38 between the two of a couple one of them stands exactly over the child, so that line runs straight. Beside the portrait: 10 + 120 for the name. Low and wide, so the space between the rows goes to the streams. */
const STATION: TreeGeometry = { NW: 222, NH: 92, HG: 20, VG: 148, PAD: 24, branches: { couple: 38, families: 40, sides: 84 }, face: 92, station: true }

const GEOMETRY: Record<Look, TreeGeometry> = { base: PORTRAIT, album: OVAL, branches: STATION }
export const treeGeometry = (look: Look): TreeGeometry => GEOMETRY[look]

/** Where the line of a marriage starts at a person: how far from the middle, and how far from the middle of the node's height. */
export const spouseAnchor = ({ NW, NH, face, oval }: TreeGeometry) => oval
  ? { reach: oval / 2, dy: (face - NH) / 2 }
  : { reach: NW / 2, dy: 0 }

/**
 * The line from a couple (or one parent) to an only child. Portraits stand close together, so the
 * line first leaves the row between the two cards and bends only in the free space above the child;
 * a plain curve would pass behind the parent's card and look broken.
 */
export function onlyChildPath({ x1, y1, x2, y2 }: { x1: number; y1: number; x2: number; y2: number }, { VG }: TreeGeometry): string {
  const from = Math.max(y1, y2 - VG), mid = (from + y2) / 2
  return `M ${x1} ${y1} V ${from} C ${x1} ${mid}, ${x2} ${mid}, ${x2} ${y2}`
}
