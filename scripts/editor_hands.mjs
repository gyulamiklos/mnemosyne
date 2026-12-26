// What the scripts for the editors share (event_editor.mjs, person_editor.mjs): a mouse and a keyboard,
// the data as the server has it, and the run over the flows and then over every style.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { launch, settings, sleep } from './chrome.mjs'
import { measure } from './drawn_contrast.mjs'

const opt = name => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? undefined : process.argv[i + 1] }
export const url = opt('url'), out = opt('out')
if (!url) { console.error('usage: node scripts/<editor>.mjs --url <address> [--out <folder>]'); process.exit(2) }
if (out) mkdirSync(out, { recursive: true })
const { open, close } = await launch()
let failed = 0

export const api = async (path, method = 'GET', body) => (await fetch(`${url}/api${path}`, { method, body: body && JSON.stringify(body), headers: { 'Content-Type': 'application/json' } })).json()
export const check = (ok, what) => { if (!ok) throw new Error(what) }
export const same = (a, b, what) => check(JSON.stringify(a) === JSON.stringify(b), `${what}: ${JSON.stringify(a)} instead of ${JSON.stringify(b)}`)

export const WINDOW = '[role=dialog]', TOP = '[role=dialog]:last-of-type'
export const tab = id => `[data-tab="${id}"]`

function hands(page) {
  const { run, send } = page
  // Of what has the same name, the one in the window on top: that is where a person looks.
  const find = t => `(() => {
    const t = ${JSON.stringify(t)}, windows = [...document.querySelectorAll('${WINDOW}')], root = t.page ? document : windows.at(-1) ?? document
    const seen = e => e.getClientRects().length > 0
    if (typeof t === 'string') return [...(t.startsWith('[role=dialog]') ? document : root).querySelectorAll(t)].filter(seen).at(0)
    const says = e => (e.getAttribute('aria-label') ?? e.textContent).trim(), all = [...root.querySelectorAll('button, a, [role=menuitem], h1, h2, h3, p, span')].filter(seen)
    return all.find(e => says(e) === t.text) ?? all.find(e => says(e).startsWith(t.text))
  })()`
  const until = async (what, expression) => { for (let i = 0; i < 100; i++) { if (await run(expression).catch(() => false)) return; await sleep(50) } throw new Error(what) }
  const name = t => typeof t === 'string' ? t : t.text
  const h = {
    page, run, until,
    sees: t => until(`not there: ${name(t)}`, `!!${find(t)}`),
    gone: t => until(`still there: ${name(t)}`, `!${find(t)}`),
    async click(t) {
      await h.sees(t); await page.idle(100); await run(`${find(t)}.scrollIntoView({ block: 'center' })`); await sleep(80)
      const at = await run(`(() => { const e = ${find(t)}, r = e.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2, top = document.elementFromPoint(x, y); return { x, y, free: e.contains(top) || top?.contains(e), top: top?.outerHTML.slice(0, 90) } })()`)
      check(at.free, `covered: ${name(t)} by ${at.top}`)
      for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1 })
      await sleep(80)
    },
    async type(t, text) { await h.click(t); await run(`${find(t)}.select?.()`); text ? await send('Input.insertText', { text }) : await h.press('Backspace', 8); await sleep(60) },
    async press(key, code, modifiers = 0) { const e = { key, code: key.length === 1 ? `Key${key.toUpperCase()}` : key, windowsVirtualKeyCode: code, modifiers }; await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...e }); await send('Input.dispatchKeyEvent', { type: 'keyUp', ...e }); await sleep(120) },
    escape: () => h.press('Escape', 27),
    /** A field of the browser's own, by the words before it. */
    async choose(at, value) { await h.sees(at); await run(`(() => { const e = ${find(at)}; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(e, ${JSON.stringify(value)}); e.dispatchEvent(new Event('change', { bubbles: true })) })()`); await sleep(60) },
    save: async () => { await h.click({ text: 'Mentés' }); await h.gone(WINDOW) },
    count: s => run(`document.querySelectorAll(${JSON.stringify(s)}).length`),
    async see(step) { if (out) { await page.idle(300); await sleep(250); writeFileSync(join(out, `${step}.png`), await page.shot()) } },
  }
  return h
}

async function flow(name, steps, { look = 'base', mode = 'dark', width = 1440, height = 900 } = {}) {
  const page = await open({ url, width, height, setup: settings({ look, mode, lang: 'hu' }) }), h = hands(page)
  try { await steps(h); console.log(`ok      ${name}`) }
  catch (e) { failed++; console.log(`FAILED  ${name}: ${e.message.split('\n')[0]}`); await h.see(`FAILED-${name}`) }
  for (const p of new Set(page.problems)) if (!h.meant?.test(p)) { failed++; console.log(`  ${name}, console: ${p.slice(0, 250)}`) }
  await page.close()
}

/** The open window neither scrolls sideways nor has words that are hard to read. */
export async function drawn(h) {
  await sleep(500)                                                         // the window has faded in
  const wide = await h.run(`(() => { const e = document.querySelector('${WINDOW} .overflow-y-auto'); return e.scrollWidth - e.clientWidth })()`); check(wide <= 0, `scrolls sideways by ${wide} px`)
  const { found } = await h.run(`(${measure})()`); check(!found.length, `contrast: ${found.slice(0, 5).join(' | ')}`)
}

/** Every flow, then `picture` in each style, dark and light, and in a narrow window. --only names some of them. */
export async function runAll(flows, picture) {
  try {
    const only = opt('only')?.split(',')
    const jobs = Object.entries(flows).map(([name, steps]) => [name, steps])
    for (const look of ['base', 'album', 'branches']) for (const mode of ['dark', 'light']) jobs.push([`${look}-${mode}`, picture(`${look}-${mode}`), { look, mode }])
    for (const mode of ['dark', 'light']) jobs.push([`narrow-${mode}`, picture(`narrow-${mode}`), { mode, width: 480, height: 900 }])
    const queue = jobs.filter(([name]) => !only || only.includes(name))
    const worker = async () => { while (queue.length) await flow(...queue.shift()) }
    await Promise.all([worker(), worker(), worker()])
  } finally { await close() }
  process.exit(failed ? 1 : 0)
}

export { sleep }
