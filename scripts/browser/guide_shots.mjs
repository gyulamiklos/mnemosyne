// The pictures of the relatives' guide: one picture of a page and, beside it in shots.json, where the marked
// buttons stand, as shares of the screen. The page of the guide draws its numbers there. For
// relatives_guide.mjs (the hub) and relatives_guide_app.mjs (the desktop app); each writes its own names and
// leaves those of the other as they are.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export function shooter(out, fail) {
  mkdirSync(out, { recursive: true })
  const shots = {}, file = join(out, 'shots.json')
  /** `marks` are CSS selectors or the Hungarian names of buttons, in the order of their numbers. */
  async function shot(h, name, marks = []) {
    await h.page.idle(300); await h.run('document.fonts.ready.then(() => 1)')
    const { boxes, width, height } = await h.run(`(() => {
      const seen = e => e.getClientRects().length > 0 && !e.closest('[inert]'), says = e => (e.getAttribute('aria-label') ?? e.textContent).trim()
      const boxes = ${JSON.stringify(marks)}.map(t => {
        const all = [...document.querySelectorAll(typeof t === 'string' ? t : (t.in ?? 'body') + ' :is(button, a, label, summary, h1, h2, h3, h4)')].filter(seen)
        const e = typeof t === 'string' ? all[0] : all.find(e => says(e) === t.text) ?? all.find(e => says(e).startsWith(t.text)) ?? all.find(e => (e.title ?? '').startsWith(t.text)) ?? all.find(e => says(e).includes(t.text))
        if (!e) return null
        const r = e.getBoundingClientRect(), of = (v, whole) => Math.round(v / whole * 1000) / 1000
        return { x: of(r.x, innerWidth), y: of(r.y, innerHeight), w: of(r.width, innerWidth), h: of(r.height, innerHeight) } })
      return { boxes, width: innerWidth, height: innerHeight } })()`)
    boxes.forEach((b, i) => { if (!b || b.y < 0 || b.y + b.h / 2 > 1) fail(name, `mark ${i + 1} is not on the picture: ${JSON.stringify(marks[i])} ${JSON.stringify(b)}`) })
    const { data } = await h.send('Page.captureScreenshot', { format: 'webp', quality: 84 })
    writeFileSync(join(out, `${name}.webp`), Buffer.from(data, 'base64'))
    shots[name] = { width, height, marks: boxes }
  }
  /** A computer's window, small enough that its letters can be read in the guide. */
  const desk = h => h.send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 750, deviceScaleFactor: 1.4, mobile: false })
  const save = () => {
    const all = { ...existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}, ...shots }
    writeFileSync(file, JSON.stringify(Object.fromEntries(Object.entries(all).sort(([a], [b]) => a < b ? -1 : 1)), null, 1) + '\n')
    return Object.keys(shots).length
  }
  return { shot, desk, save }
}
/** Side by side, and what goes wrong in one does not end the others. */
export const together = (journeys, only, fail) => Promise.all(Object.entries(journeys).filter(([name]) => !only || only.includes(name)).map(([name, go]) => go().catch(e => fail(name, e.message))))
