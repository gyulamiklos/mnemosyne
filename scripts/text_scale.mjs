// Every size and weight of text on a page of the hub that is not one of those a phone has (DESIGN.md,
// Typography), for hub_fits.mjs. Runs in the page and looks at all of it, also at what has to be scrolled to.
// The numbers stand here once more and are not read from the page: a token that is changed is found as well.
export function measure() {
  const SIZES = [27.2, 20.4, 17, 15.3], WEIGHTS = ['400', '600']
  // The mark is a picture of a name, the initials in a large portrait stand for one, and the tree is a drawing that is made larger and smaller with two fingers.
  const DRAWN = '.word-mark, .brand, [aria-hidden=true].text-7xl, .tree-stage, .tree-strip'
  const found = new Set(), walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT), of = []
  while (walker.nextNode()) if (walker.currentNode.data.trim()) of.push([walker.currentNode.parentElement, walker.currentNode.data.trim()])
  for (const f of document.querySelectorAll('input:not([type=checkbox], [type=radio], [type=range], [type=file]), textarea, select')) of.push([f, f.value || f.placeholder || f.name])
  for (const [e, text] of of) {
    if (!e.getClientRects().length || e.closest(`${DRAWN}, .sr-only, script, style, option`)) continue
    const s = getComputedStyle(e), px = parseFloat(s.fontSize)
    if (!SIZES.some(size => Math.abs(size - px) < 0.05)) found.add(`${px} px is no size of the hub: “${text.slice(0, 30)}” <${e.tagName.toLowerCase()} ${String(e.getAttribute('class') ?? '').slice(0, 60)}>`)
    if (!WEIGHTS.includes(s.fontWeight)) found.add(`${s.fontWeight} is no weight of the hub: “${text.slice(0, 30)}” <${e.tagName.toLowerCase()} ${String(e.getAttribute('class') ?? '').slice(0, 60)}>`)
  }
  return [...found]
}
