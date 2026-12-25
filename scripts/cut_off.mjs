// What of a page does not fit, for hub_fits.mjs: a button, a link or a text that reaches beyond the
// screen, or that is cut off by whatever it stands in.
//
// Runs in the page, and looks at all of it, also at what has to be scrolled to. `pans` are the places
// that are meant to go on beyond their edge, `pulls` those of which more comes into sight below, by a finger
// or a tap: each by its selector.
export function measure(pans, pulls) {
  const W = document.documentElement.clientWidth, H = innerHeight, found = new Set(), HAIR = 0.6      // half a pixel is rounding
  const shown = e => e.getClientRects().length > 0 && e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && !e.closest('[inert], .sr-only') && !e.closest(pans)
  const styles = new Map(), style = e => { let s = styles.get(e); if (!s) styles.set(e, s = getComputedStyle(e)); return s }
  const words = e => (e.getAttribute('aria-label') ?? (e.textContent.trim() || e.name || e.tagName)).trim().replace(/\s+/g, ' ').slice(0, 40)
  const nameOf = e => `${e.tagName.toLowerCase()}.${String(e.getAttribute('class') ?? '').split(/\s+/).slice(0, 4).join('.')}`

  /** `band` is as high as it may not be cut: of a line of text its middle, where the letters are. */
  function judge(box, what, from) {
    if (box.left < -HAIR || box.right > W + HAIR) { found.add(`${what} reaches beyond the screen: ${Math.round(box.left)} to ${Math.round(box.right)} of ${W}`); return true }
    let scrolls = !!from?.closest(pulls)
    for (let a = from; a && a !== document.documentElement; a = a.parentElement) {
      const s = style(a); if (s.overflowX === 'visible' && s.overflowY === 'visible') continue
      const r = a.getBoundingClientRect(), left = r.left + a.clientLeft, top = r.top + a.clientTop
      if (s.overflowX !== 'visible' && (box.left < left - HAIR || box.right > left + a.clientWidth + HAIR)) { found.add(`${what} is cut off at the side by ${nameOf(a)}`); return true }
      if (/auto|scroll/.test(s.overflowY)) scrolls = true
      else if (!scrolls && s.overflowY !== 'visible' && (box.top < top - HAIR || box.bottom > top + a.clientHeight + HAIR)) { found.add(`${what} is cut off above or below by ${nameOf(a)}`); return true }
    }
    if (!scrolls && document.scrollingElement.scrollHeight <= H && (box.top < -HAIR || box.bottom > H + HAIR)) found.add(`${what} reaches beyond the screen: down to ${Math.round(box.bottom)} of ${H}`)
  }

  const controls = [...document.querySelectorAll('button, a, input:not([type=file]), select, textarea')].filter(shown)
  for (const e of controls) judge(e.getBoundingClientRect(), `“${words(e)}”`, e.parentElement)

  let texts = 0
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  while (walker.nextNode()) {
    const node = walker.currentNode, e = node.parentElement, text = node.data.trim().replace(/\s+/g, ' ')
    if (!text || e.closest('option, script, style, noscript, textarea') || !shown(e)) continue
    texts++
    const range = document.createRange(); range.selectNodeContents(node)
    const size = parseFloat(style(e).fontSize), inside = e.closest('button, a:not(.story-text a), [role=radio]')
    for (const r of range.getClientRects()) {
      if (!r.width) continue
      const mid = (r.top + r.bottom) / 2, box = { left: r.left, right: r.right, top: mid - size * 0.35, bottom: mid + size * 0.35 }, what = `text “${text.slice(0, 40)}”`
      // The lines after the last one an excerpt shows are laid out below it, where nobody sees them.
      const excerpt = e.closest('[data-excerpt]'); if (excerpt && style(excerpt).overflowY !== 'visible' && r.top >= excerpt.getBoundingClientRect().bottom - HAIR) continue
      if (judge(box, what, e) || !inside || style(inside).display === 'inline') continue
      const own = inside.getBoundingClientRect()
      if (box.left < own.left - HAIR || box.right > own.right + HAIR || box.top < own.top - HAIR || box.bottom > own.bottom + HAIR) found.add(`${what} is larger than its button`)
    }
  }

  // The words in a field have no box of their own. What somebody has typed scrolls in it.
  const pen = document.createElement('canvas').getContext('2d')
  for (const e of controls) {
    const said = e.tagName === 'SELECT' ? e.selectedOptions[0]?.text : !e.value && e.placeholder; if (!said) continue
    const s = style(e), room = e.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight)
    pen.font = `${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`
    const wide = pen.measureText(said).width; texts++
    if (wide > room + HAIR) found.add(`“${said.slice(0, 40)}” is longer than its field: ${Math.round(wide)} of ${Math.round(room)}`)
  }
  return { found: [...found], texts }
}
