// The contrast of every text as it is really drawn, for shots.mjs and mockup_shots.mjs.
//
// Runs in the page. What lies under a text is read from the elements at its middle point, so a
// badge over a photograph is recognised as such.
export function measure() {
  const cv = document.createElement('canvas'); cv.width = cv.height = 1
  const cx = cv.getContext('2d', { willReadFrequently: true })
  const rgba = c => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = c; cx.fillRect(0, 0, 1, 1); const d = cx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255] }
  const over = (a, b) => a.slice(0, 3).map((v, i) => v * a[3] + b[i] * (1 - a[3]))
  const lum = c => { const [r, g, b] = c.map(v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
  const hex = c => '#' + c.map(v => Math.round(v).toString(16).padStart(2, '0')).join('')
  const found = new Map(); let texts = 0, unmeasured = 0
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  const items = []
  while (walker.nextNode()) if (walker.currentNode.data.trim()) items.push([walker.currentNode.parentElement, walker.currentNode.data.trim(), walker.currentNode])
  for (const f of document.querySelectorAll('input, textarea, select')) if (f.value || f.placeholder) items.push([f, f.value || f.placeholder, null, !f.value])
  for (const [el, text, node, isPlaceholder] of items) {
    let box
    if (node) { const r = document.createRange(); r.selectNodeContents(node); box = r.getBoundingClientRect() } else box = el.getBoundingClientRect()
    const x = box.x + box.width / 2, y = box.y + box.height / 2
    if (box.width < 2 || x < 0 || y < 0 || x > innerWidth || y > innerHeight) continue
    const stack = document.elementsFromPoint(x, y)
    const at = stack.findIndex(e => e === el || el.contains(e))
    if (at < 0 || !stack.includes(el)) continue            // covered or clipped
    if (stack.slice(0, stack.indexOf(el)).some(e => !el.contains(e) && !e.contains(el) && rgba(getComputedStyle(e).backgroundColor)[3] > 0.5)) continue
    const st = getComputedStyle(el, isPlaceholder ? '::placeholder' : undefined)
    if (st.visibility === 'hidden' || /^\p{Extended_Pictographic}+$/u.test(text)) continue
    const off = !!el.closest('[disabled], [aria-disabled="true"]')      // may be faint, not invisible
    texts++
    let opacity = 1; for (let p = el; p; p = p.parentElement) opacity *= +getComputedStyle(p).opacity
    if (opacity < 0.05) continue
    if (st.backgroundClip === 'text') { unmeasured++; continue }
    const layers = []; let solid = false, image = false
    for (const e of stack.slice(stack.indexOf(el))) {
      if (['IMG', 'CANVAS', 'VIDEO', 'image'].includes(e.tagName)) { image = true; break }
      const s = getComputedStyle(e)
      if (s.backgroundImage !== 'none') { image = true; break }
      const c = rgba(e instanceof SVGElement && !(e instanceof SVGSVGElement) && e !== el && !e.contains(el) ? s.fill : s.backgroundColor)
      if (c[3] > 0) layers.push(c)
      if (c[3] > 0.995) { solid = true; break }
    }
    if (image) { unmeasured++; continue }
    let back = solid ? [0, 0, 0] : [255, 255, 255]
    for (const l of layers.reverse()) back = over(l, back)
    const ink = rgba(el instanceof SVGElement ? st.fill : st.color); ink[3] *= opacity
    const front = over(ink, back), a = lum(front), b = lum(back)
    const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
    const px = parseFloat(st.fontSize), large = px >= 24 || (px >= 18.66 && +st.fontWeight >= 700)
    if (ratio < (off ? 1.5 : large ? 3 : 4.5)) {
      const cls = String(el.className?.baseVal ?? el.className).slice(0, 110)
      const key = hex(front) + hex(back) + cls
      if (!found.has(key)) found.set(key, `${ratio.toFixed(2)}  ${hex(front)} on ${hex(back)}  "${text.slice(0, 30)}"  <${el.tagName.toLowerCase()} ${cls}>`)
    }
  }
  return { texts, unmeasured, found: [...found.values()].sort() }
}
