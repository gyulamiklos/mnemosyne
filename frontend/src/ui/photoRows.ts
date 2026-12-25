/**
 * Rows of equal height for pictures in their true proportions, as on an album page.
 * Pure, so that it can be run outside the browser.
 */
export interface PhotoBox { index: number; width: number }
export interface PhotoRow { height: number; boxes: PhotoBox[] }

/**
 * Takes pictures until the row, stretched to the full width, is no higher than `target`.
 * `frame` is what each picture has around it on both sides together (a white edge), `gap` lies
 * between two. The last row keeps the target height and stays open at the end.
 */
export function photoRows(ratios: number[], width: number, target: number, gap = 0, frame = 0): PhotoRow[] {
  const rows: PhotoRow[] = []
  if (width <= 0 || target <= 0) return rows
  const heightOf = (n: number, ratioSum: number) => (width - gap * (n - 1) - frame * n) / ratioSum
  for (let from = 0; from < ratios.length;) {
    let to = from, sum = 0
    do sum += ratios[to++]
    while (to < ratios.length && heightOf(to - from, sum) > target)
    let height = heightOf(to - from, sum)
    if (height > target) height = target                    // the end: nothing left to fill the row with
    else if (to - from > 1) {
      // Without its last picture the row may be nearer to the target.
      const without = heightOf(to - from - 1, sum - ratios[to - 1])
      if (without - target < target - height) { to--; height = without }
    }
    rows.push({ height, boxes: ratios.slice(from, to).map((ratio, i) => ({ index: from + i, width: ratio * height })) })
    from = to
  }
  return rows
}

/** Panoramas and strips are cut to this range; one of them would empty its row otherwise. */
export const clampRatio = (ratio: number) => Math.min(3, Math.max(0.45, ratio || 1.4))
