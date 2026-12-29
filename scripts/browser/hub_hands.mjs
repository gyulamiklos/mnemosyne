// A hub with the invented family (scripts/hub_sample.py) and hands on its page: with fingers on a phone,
// with a mouse on a computer. For hub.mjs and hub_phone.mjs; their targets are the Hungarian names of the buttons.
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { launch, sleep } from './chrome.mjs'
import { measure } from './drawn_contrast.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '../..')

/** `fail(where, what)` hears of whatever is wrong; with `out` every `see` keeps a picture there. `script` starts the hub. */
export function hands({ fail, out, script = 'hub_sample.py' }) {
let browser
const pages = [], ready = launch().then(b => { browser = b })
// ── The hubs ────────────────────────────────────────────────────────────────────────────────
const work = mkdtempSync(join(tmpdir(), 'hub-try-')), started = []
const venv = join(homedir(), '.venvs/mnemosyne/bin/python'), python = existsSync(venv) ? venv : 'python3'
function hub(name, ...more) {
  const child = spawn(python, [join(root, 'scripts', script), join(work, name), ...more], { env: { ...process.env, MNEMOSYNE_APP_DIR: join(work, 'app') }, stdio: ['ignore', 'pipe', 'pipe'] })
  started.push(child)
  return new Promise((resolve, reject) => {
    let said = '', wrong = ''
    child.stderr.on('data', d => { wrong += d })
    child.stdout.on('data', d => { said += d; if (said.includes('\n')) resolve(JSON.parse(said.split('\n')[0])) })
    child.on('exit', () => reject(new Error(`the hub ${name} did not start: ${wrong.slice(-1500)}`)))
  })
}
async function stop() {
  await browser?.close()
  await Promise.all(started.map(c => c.exitCode !== null || c.signalCode ? null : new Promise(r => { c.on('exit', r); c.kill('SIGTERM') })))
  rmSync(work, { recursive: true, force: true })
}

// ── A page and the hands on it ──────────────────────────────────────────────────────────────
/** `phone`: with fingers at 390 × 844, or at the size it names; without it a mouse at 1440 × 900. */
async function visit(address, path, phone, name, lang = 'hu') {
  const { width, height } = phone?.width ? phone : phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }
  const page = await browser.open({ url: 'about:blank', width, height, setup: `if (location.protocol === 'http:' && !localStorage.getItem('mnemosyne_lang')) { localStorage.setItem('mnemosyne_lang', '${lang}'); localStorage.setItem('mnemosyne_nameOrder', '${lang}') }` })
  if (phone) { await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: true }); await page.send('Emulation.setTouchEmulationEnabled', { enabled: true }) }
  await page.send('Page.navigate', { url: address + path })
  const { run, send } = page, expected = []
  const where = `${name} ${width}`
  const find = target => `(() => {
    const t = ${JSON.stringify(target)}, seen = e => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden' && !e.closest('[inert]')
    if (typeof t === 'string') return [...document.querySelectorAll(t)].find(seen)
    const all = [...document.querySelectorAll((t.in ?? 'body') + ' :is(button, a, label, summary, h1, h2, h3, p, span)')].filter(seen), says = e => (e.getAttribute('aria-label') ?? e.textContent).trim()
    const acts = all.filter(e => e.matches('button, a'))
    return acts.find(e => says(e) === t.text) ?? all.find(e => says(e) === t.text) ?? acts.find(e => says(e).startsWith(t.text)) ?? all.find(e => says(e).startsWith(t.text))
  })()`
  const label = t => typeof t === 'string' ? t : `“${t.text}”`
  const until = async (what, expression, tries = 160) => {
    for (let i = 0; i < tries; i++) { if (await run(expression).catch(() => false)) return; await sleep(50) }
    throw new Error(what)
  }
  const h = {
    page, run, send, phone, where, until,
    /** An error the console is right to have, such as the 401 of somebody who is not signed in. */
    expect: (...some) => expected.push(...some),
    sees: t => until(`not there: ${label(t)}`, `!!${find(t)}`),
    gone: t => until(`still there: ${label(t)}`, `!${find(t)}`),
    async tap(t) {
      await h.sees(t)
      await until('the page goes on loading', `!document.querySelector('[aria-busy=true]')`)
      await run(`${find(t)}.scrollIntoView({ block: 'center' })`)
      for (let before = '', i = 0; i < 30; i++) { const now = await run(`JSON.stringify(${find(t)}?.getBoundingClientRect() ?? null)`); if (now === before) break; before = now; await sleep(40) }
      const at = await run(`(() => { const e = ${find(t)}, r = e.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2, top = document.elementFromPoint(x, y); return { x, y, free: e.contains(top) || !!top?.contains(e), top: top?.outerHTML.slice(0, 120) } })()`)
      if (!at.free) throw new Error(`covered: ${label(t)} by ${at.top}`)
      // With the time of the finger, or a busy browser takes a late one for a long press.
      if (phone) for (const type of ['touchStart', 'touchEnd']) await send('Input.dispatchTouchEvent', { type, timestamp: Date.now() / 1000, touchPoints: type === 'touchStart' ? [{ x: at.x, y: at.y }] : [] })
      else for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1 })
      await sleep(60)
    },
    // ── Fingers that move. A point is [x, y]; `ms` is how long the way takes.
    async fingers(ways, ms = 200, { hold = 0 } = {}) {
      const steps = Math.max(2, Math.round(ms / 16)), at = i => ways.map(([from, to], id) => ({ id, x: from[0] + (to[0] - from[0]) * i / steps, y: from[1] + (to[1] - from[1]) * i / steps }))
      // Every event has the time the finger was there, also when a busy computer delivers it late.
      const began = Date.now(), touch = (type, touchPoints, after = 0) => send('Input.dispatchTouchEvent', { type, touchPoints, timestamp: (began + after) / 1000 })
      await touch('touchStart', at(0))
      for (let i = 1; i <= steps; i++) { await sleep(Math.max(0, began + ms * i / steps - Date.now())); await touch('touchMove', at(i), ms * i / steps) }
      if (hold) await sleep(hold)
      await touch('touchEnd', [], ms + hold + 4)
    },
    drag: (from, to, ms = 300) => h.fingers([[from, to]], ms, { hold: 120 }),      // stands still before it lets go: no throw
    flick: (from, to, ms = 90) => h.fingers([[from, to]], ms),
    back: async () => { await run('history.back()'); await sleep(120) },
    async type(t, text) { await h.tap(t); await run(`${find(t)}.select()`); await send('Input.insertText', { text }); await sleep(40) },
    async escape() { const key = { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }; await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...key }); await send('Input.dispatchKeyEvent', { type: 'keyUp', ...key }); await sleep(100) },
    // ── The keyboard alone ─────────────────────────────────────────────────────────────────
    async press(key, { shift = false } = {}) {
      const codes = { Tab: 9, Enter: 13, Escape: 27, ' ': 32, ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39 }
      const about = { key, code: key === ' ' ? 'Space' : key, windowsVirtualKeyCode: codes[key], modifiers: shift ? 8 : 0 }, text = { Enter: '\r', ' ': ' ' }[key]
      await send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...about, ...text ? { text } : {} }); await send('Input.dispatchKeyEvent', { type: 'keyUp', ...about })
      await sleep(15)
    },
    /** With Tab, or with Shift and Tab, until the target has the focus; it has to be in sight and not covered. */
    async reach(t, { back = false, most = 250 } = {}) {
      await h.sees(t); await until('the page goes on loading', `!document.querySelector('[aria-busy=true]')`)
      const there = `(() => { const e = ${find(t)}, on = document.activeElement; return !!e && (e === on || e.contains(on) && on !== document.body) })()`
      for (let i = 0; !await run(there); i++) { if (i > most) throw new Error(`the keyboard does not reach ${label(t)}`); await h.press('Tab', { shift: back }) }
      const seen = await run(`(() => { const e = document.activeElement, r = e.getBoundingClientRect(), top = document.elementFromPoint(r.x + Math.min(r.width / 2, 200), r.y + r.height / 2); return { ok: !!top && (e.contains(top) || top.contains(e)), ring: getComputedStyle(e).outlineStyle !== 'none' || e.matches('input, textarea'), top: top?.outerHTML.slice(0, 90) } })()`)
      if (!seen.ok) throw new Error(`focused but out of sight: ${label(t)}, under ${seen.top}`)
      if (!seen.ring) throw new Error(`the focus cannot be seen on ${label(t)}`)
    },
    async enter(t, options) { await h.reach(t, options); await h.press('Enter'); await sleep(60) },
    async write(t, text) { await h.reach(t); await run('document.activeElement.select?.()'); await send('Input.insertText', { text }); await sleep(40) },
    /** The old page answers for a moment after the command: what is tapped on it is lost. */
    async reload() { await run('window.old = true'); await send('Page.reload'); await until('the page does not load again', '!window.old && !!document.body') },
    async go(hash) { await run(`location.hash = ${JSON.stringify(hash)}`); await sleep(100) },
    signIn: async (who, password) => { await h.type('input[name=username]', who); await h.type('input[name=password]', password); await h.tap({ text: 'Belépek' }) },
    /** What is on the screen fits, can be hit and can be read. */
    async see(step, { shot = true } = {}) {
      await page.idle(150)
      await run('document.fonts.ready.then(() => 1)')
      const wide = await run(`Math.max(document.documentElement.scrollWidth - innerWidth, ...[...document.querySelectorAll('main, .sheet-body, .hub-frame')].map(e => e.scrollWidth - e.clientWidth))`)
      if (wide > 0) fail(where, `${step} scrolls sideways by ${wide} px`)
      if (phone) {
        const small = await run(`[...document.querySelectorAll(':is(button, a, input:not([type=checkbox]), select)')].filter(e => { const r = e.getBoundingClientRect(); return r.width && getComputedStyle(e).visibility !== 'hidden' && !e.closest('[inert], .sr-only') && r.height < 43.5 }).map(e => (e.getAttribute('aria-label') ?? e.textContent).trim().slice(0, 30) + ' ' + Math.round(e.getBoundingClientRect().height))`)
        if (small.length) fail(where, `${step}: too low for a finger: ${[...new Set(small)].slice(0, 6).join(', ')}`)
      }
      const { found, texts } = await run(`(${measure})()`)
      if (!texts) fail(where, `${step}: no text to measure`)
      for (const f of found) fail(where, `${step}: contrast ${f}`)
      if (out && shot) writeFileSync(join(out, `${where.replaceAll(' ', '-')}-${step}.png`), await page.shot())
    },
  }
  h.address = address
  pages.push({ page, where, expected, address })
  return h
}

/** The errors in the consoles that nobody expected, and requests to another host. */
function checkPages() {
  for (const { page, where, expected, address } of pages) {
    for (const p of page.problems) if (!expected.some(e => p.includes(e))) fail(where, `console: ${p}`)
    for (const a of page.asked) if (!a.startsWith(address + '/') && !a.startsWith(`blob:${address}/`) && a !== 'about:blank') fail(where, `asked elsewhere: ${a}`)
  }
}
return { hub, visit, stop, checkPages, pages, ready }
}

const call = async (address, path, method = 'GET', body) => (await fetch(address + path, { method, ...body ? { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } } : {} })).json()
/** The desktop app of hub_two_apps.py sends its tree with this key: what the app's own page calls. */
export async function sendFrom(sample, key) {
  const finished = async job => { for (;;) { const state = await call(sample.app, '/api/hub/publish/status'); if (!state.running) { if (state.id !== job || state.error) throw new Error(`the app: ${JSON.stringify(state.error)}`); return state.result } await sleep(50) } }
  const selection = { rules: { include: [{ rule: 'everyone' }], ask: null }, options: { living_policy: 'include' } }
  await call(sample.app, '/api/hub/settings', 'PUT', { url: sample.address, key })
  const profile = await call(sample.app, '/api/share-profiles', 'POST', { name: 'Unokatestvérek', ...selection })
  const seen = (await finished((await call(sample.app, '/api/hub/review', 'POST', selection)).job)).hub
  return finished((await call(sample.app, '/api/hub/publish', 'POST', { profile_id: profile.id, digest: seen.digest })).job)
}
