// Tries the mock-up of the shared hub as a person would: every action of the table in
// docs/specs/2026-12-24-looks.md, with fingers at 390 px and with a mouse and keys at 1440 px.
// Fails when something is missing, covered or too small for a finger, when a page scrolls
// sideways, when the back button closes the wrong thing, or on an error in the console.
//
//   node scripts/browser/mockup.mjs                          its own Vite on a free port, then stops it
//   node scripts/browser/mockup.mjs --url <address>          a page that already runs
//       [--look base|album|branches]  [--mode dark|light]  [--out <folder> for a picture per step]  [--only tree,photos]
//
// It relies on the data-… marks and the Hungarian names of the plain screens. A look that draws a
// screen itself keeps those marks: data-card, data-handle, data-photo, data-proposal, data-change,
// data-question, data-answer, data-sending, data-field.
import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { launch, sleep } from './chrome.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '../..'), frontend = join(root, 'frontend')
const args = process.argv.slice(2)
const opt = (name, fallback) => { const i = args.indexOf(`--${name}`); return i < 0 ? fallback : args[i + 1] }
const look = opt('look', 'base'), mode = opt('mode', 'dark'), out = opt('out'), only = opt('only')?.split(',')
if (out) mkdirSync(out, { recursive: true })
const failures = []
const fail = (where, what) => { failures.push(`${where}: ${what}`); console.log(`  ✗ ${where}: ${what}`) }

// ── Without a browser: the layout of everybody's tree, and the invented proposals ────────────
const { readFamily, indexFamily, kinOf } = await import(join(frontend, 'mockup/model/family.ts'))
const { layoutTree, START_DEPTH, WHOLE_TREE } = await import(join(frontend, 'src/hub/tree/layout.ts'))
const { applyAll, isConflict, valueOf } = await import(join(frontend, 'mockup/model/changes.ts'))
const { streams } = await import(join(frontend, 'mockup/tree/streams.ts'))
const { familyLines } = await import(join(frontend, 'src/familyLines.ts'))
const seed = await import(join(frontend, 'mockup/model/seed.ts'))
const family = readFamily(JSON.parse(readFileSync(join(frontend, 'mockup/data/family.json'), 'utf8')))
const index = indexFamily(family)
{
  const sizes = [{ width: 168, height: 92, coupleGap: 22, gap: 30, rowGap: 72 }, { width: 88, height: 128, coupleGap: 10, gap: 12, rowGap: 52 }, { width: 88, height: 128, coupleGap: 6, gap: 12, rowGap: 42, families: 14 }, { width: 86, height: 138, coupleGap: 8, gap: 14, rowGap: 36, families: 18 }, { width: 80, height: 117, coupleGap: 14, gap: 16, rowGap: 46, families: 20, face: 62, top: 7, pitch: 7 }]
  let trees = 0
  for (const size of sizes) for (const depth of [START_DEPTH, WHOLE_TREE]) for (const p of family.persons) {
    const { nodes, families, couples } = layoutTree(index, p.id, size, depth, new Map()), shown = new Set(nodes.map(n => n.id))
    const near = size.width + Math.min(size.gap, size.coupleGap) - 1.01
    trees++
    if (shown.size !== nodes.length) fail('layout', `${p.name}: somebody is there twice`)
    if (nodes.some(a => nodes.some(b => a.id < b.id && a.row === b.row && Math.abs(a.x - b.x) < near))) fail('layout', `${p.name}: cards overlap`)
    if (nodes.some(n => kinOf(index, n.id).children.some(c => shown.has(c) && !families.some(f => f.parents.includes(n.id) && f.children.some(k => k.id === c))))) fail('layout', `${p.name}: a child without a line`)
    const at = new Map(nodes.map(n => [n.id, n])), above = id => at.get(id).role === 'line'
    if (size.families && families.some(f => f.parents.length === 2 && f.parents.every(above) && f.children.some(c => ['line', 'root'].includes(at.get(c.id).role) && Math.abs(c.x - f.x) > 1.5))) fail('layout', `${p.name}: a couple does not stand over its child`)
    // The four lines (look `branches`): each reaches every child it belongs to, and two that run side by side never cross on the way there.
    // They start from the chosen person, who may be anybody in the tree.
    if (size.face) for (const start of depth === WHOLE_TREE ? [p.id] : shown) {
      const { of } = familyLines(start, family.persons, family.relations), places = new Map(nodes.map(n => [n.id, { x: n.x, y: n.y - size.height / 2 + size.top + size.face / 2 }]))
      const drawn = streams({ nodes, families, couples }, places, of, { radius: size.face / 2, pitch: size.pitch })
      for (const s of drawn) if (/NaN|undefined|Infinity/.test(s.d)) fail('lines', `${p.name}: ${s.key} has no path: ${s.d}`)
      for (const f of families) for (const c of f.children) for (const l of new Set(f.parents.flatMap(q => of.get(q) ?? []))) if (!drawn.some(s => s.line === l && s.ribbon.endsWith(`:${c.id}`))) fail('lines', `${p.name}: line ${l} does not reach ${c.id}`)
      // Where two parents meet, the lines of the left one come out on the left.
      for (const f of families.filter(f => f.parents.length === 2)) {
        const [a, b] = [...f.parents].sort((q, r) => at.get(q).x - at.get(r).x), key = [a, b].sort((q, r) => q - r).join('-')
        const ends = q => drawn.filter(s => s.ribbon === `${key}:from-${q}`).map(s => Number(s.d.match(/([\d.-]+) [\d.-]+V[\d.-]+$/)?.[1]))
        if (Math.max(...ends(a)) > Math.min(...ends(b)) && !(of.get(a) ?? []).some(l => of.get(b)?.includes(l))) fail('lines', `${p.name}: the lines of ${a} and ${b} cross`)
      }
    }
  }
  const live = applyAll(family, [seed.MEANWHILE])
  const conflicts = seed.PROPOSALS.flatMap(p => p.changes.filter(c => isConflict(live, c)).map(c => c.id))
  if (conflicts.join() !== 'p1-2') fail('seed', `conflicts: ${conflicts.map(id => `${id} (now ${valueOf(live, seed.PROPOSALS.flatMap(p => p.changes).find(c => c.id === id))})`)}`)
  for (const c of seed.DRAFT) if (isConflict(live, c)) fail('seed', `${c.id} starts from ${c.before}, but it is ${valueOf(live, c)}`)
  console.log(`layout: ${trees} trees measured`)
}

// ── The page ──────────────────────────────────────────────────────────────────────────────────
let url = opt('url'), vite
if (!url) {
  const port = await new Promise(r => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)) }) })
  vite = spawn('node', ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: frontend, stdio: 'ignore' })
  url = `http://127.0.0.1:${port}`
  for (let i = 0; i < 100 && !await fetch(`${url}/mockup.html`).then(r => r.ok, () => false); i++) await sleep(100)
}
let browser

function hands(page, name, phone) {
  const { run, send } = page
  const find = target => `(() => {
    const t = ${JSON.stringify(target)}, seen = e => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden' && !e.closest('[inert]')
    if (typeof t === 'string') return [...document.querySelectorAll(t)].find(seen)
    const all = [...document.querySelectorAll((t.in ?? '.mock-frame') + ' :is(button, a, label, h1, h2, h3, p, span)')].filter(seen), says = e => (e.getAttribute('aria-label') ?? e.textContent).trim()
    const acts = all.filter(e => e.matches('button, a'))
    return acts.find(e => says(e) === t.text) ?? all.find(e => says(e) === t.text) ?? acts.find(e => says(e).startsWith(t.text)) ?? all.find(e => says(e).startsWith(t.text))
  })()`
  const label = target => typeof target === 'string' ? target : `“${target.text}”`
  const until = async (what, expression, tries = 60) => {
    for (let i = 0; i < tries; i++) { if (await run(expression).catch(() => false)) return; await sleep(50) }
    throw new Error(what)
  }
  // With the time of the finger: the browser may be busy with the picture of another page when it arrives.
  const touch = (type, points) => send('Input.dispatchTouchEvent', { type, timestamp: Date.now() / 1000, touchPoints: points.map(([x, y], id) => ({ x, y, id })) })
  const mouse = (type, x, y, more = {}) => send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' && !more.buttons ? 'none' : 'left', clickCount: 1, ...more })
  const h = {
    run, send, phone, until,
    sees: target => until(`not there: ${label(target)}`, `!!${find(target)}`),
    gone: target => until(`still there: ${label(target)}`, `!${find(target)}`),
    holds: (what, expression) => until(`does not hold: ${what}`, expression),
    async at(target) {
      await h.sees(target)
      await run(`(() => { const e = ${find(target)}; if (!e.closest('.tree-stage, .photo-stage')) e.scrollIntoView({ block: 'center' }) })()`)
      // Whatever still moves has to stand still first.
      for (let before = '', i = 0; i < 30; i++) { const now = await run(`JSON.stringify(${find(target)}?.getBoundingClientRect() ?? null)`); if (now === before) break; before = now; await sleep(50) }
      const at = await run(`(() => { const e = ${find(target)}, r = e.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2
        const top = document.elementFromPoint(x, y); return { x, y, free: e.contains(top) || !!top?.contains(e), top: top?.outerHTML.slice(0, 100) } })()`)
      if (!at.free) throw new Error(`covered: ${label(target)} by ${at.top}`)
      return at
    },
    async tap(target) {
      const { x, y } = await h.at(target)
      await h.tapAt(x, y)
      await sleep(60)
    },
    async tapAt(x, y) {
      if (phone) { await touch('touchStart', [[x, y]]); await touch('touchEnd', []) }
      else { await mouse('mouseMoved', x, y); await mouse('mousePressed', x, y); await mouse('mouseReleased', x, y) }
    },
    /** Sent without waiting for an answer in between: on a busy computer that takes longer than a double tap may. */
    async doubleTapAt(x, y) {
      const sent = []
      for (let i = 0; i < 2; i++) { if (i) await sleep(70); sent.push(touch('touchStart', [[x, y]]), touch('touchEnd', [])) }
      await Promise.all(sent)
    },
    /** A finger (or the mouse) goes from one point to another in `ms`. `hold` rests at the end, so nothing is thrown. */
    async drag(from, to, { ms = 160, hold = false } = {}) {
      const steps = 10, at = i => [from[0] + (to[0] - from[0]) * i / steps, from[1] + (to[1] - from[1]) * i / steps]
      if (phone) await touch('touchStart', [from]); else { await mouse('mouseMoved', ...from); await mouse('mousePressed', ...from) }
      for (let i = 1; i <= steps; i++) { await sleep(ms / steps); if (phone) { const sent = touch('touchMove', [at(i)]); if (i < steps || hold) await sent } else await mouse('mouseMoved', ...at(i), { buttons: 1 }) }
      if (hold) await sleep(150)
      if (phone) await touch('touchEnd', []); else await mouse('mouseReleased', ...to)
    },
    async pinch([x, y], from, to) {
      const fingers = d => [[x - d / 2, y], [x + d / 2, y]]
      await touch('touchStart', fingers(from))
      for (let i = 1; i <= 10; i++) { await touch('touchMove', fingers(from + (to - from) * i / 10)); await sleep(16) }
      await touch('touchEnd', [])
    },
    wheel: (x, y, deltaY, more = {}) => send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY, ...more }),
    async type(target, text) { await h.tap(target); await run(`document.activeElement.select?.()`); await send('Input.insertText', { text }); await sleep(60) },
    async press(key) {
      const code = { Escape: 27, Enter: 13, ArrowRight: 39, ArrowLeft: 37, ArrowDown: 40, ArrowUp: 38 }[key] ?? key.charCodeAt(0), event = { key, code: key, windowsVirtualKeyCode: code }
      await send('Input.dispatchKeyEvent', { type: key === 'Enter' ? 'keyDown' : 'rawKeyDown', ...event, ...(key === 'Enter' ? { text: '\r' } : {}) }); await send('Input.dispatchKeyEvent', { type: 'keyUp', ...event }); await sleep(80)
    },
    back: async () => { await run('history.back()'); await sleep(120) },
    async go(hash) { await run(`location.hash = ${JSON.stringify(hash)}`); await sleep(120) },
    async become(role) { await run(`(() => { const e = document.querySelector('.mock-bar.narrow .toggle[aria-expanded=false]'); e?.click() })()`); await sleep(40); await run(`document.querySelector('.mock-bar [data-set=${role}]').click()`); await run(`document.querySelector('.mock-bar.narrow .toggle')?.click()`); await sleep(120) },
    /** The page fits, and on a phone a finger can hit everything on it. */
    async see(step) {
      await page.idle(120)
      const wide = await run(`Math.max(document.documentElement.scrollWidth - innerWidth, ...[...document.querySelectorAll('main, .sheet-body')].map(e => e.scrollWidth - e.clientWidth))`)
      if (wide > 0) fail(name, `${step} scrolls sideways by ${wide} px`)
      if (phone) {
        const small = await run(`[...document.querySelectorAll('.mock-frame :is(button, a, input:not([type=checkbox]), select)')].filter(e => { const r = e.getBoundingClientRect(); return r.width && getComputedStyle(e).visibility !== 'hidden' && !e.closest('[inert], .story-text, .sr-only, .photo-face, .tree-layer, .sheet-pull') && r.height < 43.5 }).map(e => (e.getAttribute('aria-label') ?? e.textContent).trim().slice(0, 30) + ' ' + Math.round(e.getBoundingClientRect().height))`)
        if (small.length) fail(name, `${step}: too low for a finger: ${[...new Set(small)].slice(0, 5).join(', ')}`)
      }
      if (out) { await sleep(280); writeFileSync(join(out, `${look}-${mode}-${phone ? 390 : 1440}-${name.split(' ')[0]}-${step}.png`), await page.shot()) }
    },
  }
  return h
}

const card = id => `[data-card="${id}"]`
const handle = (branch, id) => `[data-handle="${branch}:${id}"]`
const VIEW = `(() => { const m = new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.tree-layer')).transform); return { x: m.m41, y: m.m42, k: m.m11 } })()`
const boxOf = id => `(() => { const r = document.querySelector('${card(id)}').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`
const photoAt = `new URLSearchParams(location.hash.split('?')[1]).get('photo')`
const ESZTER = 40, GABOR = 11, ISTVAN = 26

const FLOWS = {
  async signin(h) {
    await h.go('#/signin'); await h.sees({ text: 'Belépek' }); await h.see('empty')
    await h.tap({ text: 'Belépek' }); await h.sees({ text: 'Írd be a neved' })
    await h.type('input[autocomplete=username]', 'eszter'); await h.type('input[autocomplete=current-password]', 'nem jó')
    await h.tap({ text: 'Belépek' }); await h.sees({ text: 'A név vagy a jelszó nem jó' }); await h.see('error')
    await h.type('input[autocomplete=current-password]', seed.PASSWORD); await h.tap({ text: 'Belépek' })
    await h.sees({ text: 'Szia, Eszter!' })
    await h.go('#/invite'); await h.sees({ text: 'Szia,' })
    await h.type('input[autocomplete=new-password]', 'rövid'); await h.tap({ text: 'Elfogadom a meghívót' }); await h.sees({ text: 'Még 7 karakter' })
    await h.type('input[autocomplete=new-password]', 'jelszojelszo'); await h.tap({ text: 'Elfogadom a meghívót' }); await h.sees({ text: 'Ezt túl könnyű' })
    await h.type('input[autocomplete=new-password]', 'három kis malac'); await h.tap({ text: 'Elfogadom a meghívót' }); await h.sees({ text: 'A két jelszó nem' }); await h.see('invitation')
    await h.run(`document.querySelectorAll('input[autocomplete=new-password]')[1].focus()`); await h.send('Input.insertText', { text: 'három kis malac' })
    await h.tap({ text: 'Elfogadom a meghívót' }); await h.sees({ text: 'A vázlatodban 7 változás van' })
  },
  async home(h) {
    await h.go('#/home'); await h.sees({ text: 'Újdonságok' }); await h.sees({ text: 'Közelgő napok' }); await h.sees({ text: '3 javaslat vár rád' }); await h.see('admin')
    await h.become('editor'); await h.tap({ text: 'A vázlatodban 7 változás van' }); await h.holds('seven changes', `document.querySelectorAll('[data-change]').length === 7`); await h.see('draft')
    await h.tap({ text: 'Mégse kell' }); await h.holds('six changes', `document.querySelectorAll('[data-change]').length === 6`)
    await h.tap({ text: 'Beküldöm átnézésre' }); await h.see('submit'); await h.tap({ text: 'Beküldöm átnézésre', in: '[role=dialog]' }); await h.gone({ text: 'A vázlatodban' })
    await h.become('admin'); await h.sees({ text: '4 javaslat vár rád' })
    await h.tap({ text: 'Keresés' }); await h.type('input[type=search]', 'gabor'); await h.sees({ text: 'Példaházy Gábor', in: '[role=dialog]' }); await h.see('search')
    await h.tap(`[role=dialog] a[href="#/person/${GABOR}"]`); await h.sees('article h1')
    await h.back(); await h.holds('the search is still there', `document.querySelector('input[type=search]')?.value === 'gabor'`)
    await h.type('input[type=search]', 'xyxy'); await h.sees({ text: 'Nincs találat' })
    await h.back(); await h.gone('[role=dialog]'); await h.sees({ text: 'Szia, Eszter!' })
    // Dark and light as a reader changes them: in the menu of a phone, with one press on a computer.
    const other = mode === 'dark' ? 'light' : 'dark', words = { dark: ['Sötét', 'Sötétre váltok'], light: ['Világos', 'Világosra váltok'] }
    for (const to of [other, mode]) {
      if (h.phone && to === other) { await h.until('the message goes away', `!document.querySelector('.toasts > *')`, 200); await h.tap('button[aria-label="Továbbiak"]'); await h.see('menu') }
      await h.tap({ text: words[to][h.phone ? 0 : 1], in: '.mock-frame' })
      await h.holds(`the page is ${to}`, `document.documentElement.dataset.mode === '${to}' && localStorage.getItem('mnemosyne_mode') === '${to}'`)
    }
  },
  async tree(h) {
    await h.go('#/tree'); await h.sees(card(ESZTER)); await h.see('start')
    const first = await h.run(VIEW), [cx, cy] = h.phone ? [200, 420] : [700, 450]
    // Move it, and throw it.
    await h.drag([cx, cy], [cx + 60, cy + 70], { hold: true })
    const moved = await h.run(VIEW)
    if (Math.abs(moved.x - first.x - 60) > 12 || Math.abs(moved.y - first.y - 70) > 12) throw new Error(`moved by ${moved.x - first.x}, ${moved.y - first.y} instead of 60, 70`)
    await h.gone('[role=dialog]')
    await h.drag([cx + 60, cy], [cx - 60, cy], { ms: 90 })
    const released = await h.run(VIEW); await sleep(350)
    if (Math.abs((await h.run(VIEW)).x - released.x) < 15) throw new Error('it stops dead when it is thrown')
    // Enlarge it around the fingers or the pointer.
    await h.tap({ text: 'Középre' }); await sleep(320)
    const before = await h.run(VIEW)
    if (h.phone) await h.pinch([cx, cy], 100, 180); else for (let i = 0; i < 3; i++) await h.wheel(cx, cy, -100)
    await sleep(250)
    const after = await h.run(VIEW)
    if (after.k < before.k * 1.4) throw new Error(`enlarged only from ${before.k} to ${after.k}`)
    await h.run(`(() => { const e = document.querySelector('.tree-layer'); if (e.style.willChange) throw new Error('the cards stay blurred') })()`)
    if (h.phone) { await h.pinch([cx, cy], 220, 60); if ((await h.run(VIEW)).k > after.k * 0.6) throw new Error('two fingers do not make it smaller') }
    await h.tap({ text: 'Középre' }); await sleep(320)
    // Open and close: the touched card stands still.
    const count = `document.querySelectorAll('[data-card]').length`, small = await h.run(count), stood = await h.run(boxOf(ISTVAN))
    await h.tap(handle('side', ISTVAN)); await h.holds('more people', `${count} > ${small}`); await sleep(300)
    const stands = await h.run(boxOf(ISTVAN))
    if (Math.hypot(stands.x - stood.x, stands.y - stood.y) > 2) throw new Error(`the opened card jumped by ${stands.x - stood.x}, ${stands.y - stood.y}`)
    await h.see('opened')
    await h.tap(handle('side', ISTVAN)); await h.holds('as many as before', `${count} === ${small}`)
    // Choose somebody, pull the sheet up and down.
    await h.tap(card(ISTVAN)); await h.sees('[role=dialog]'); await h.see('chosen')
    await h.holds('the chosen card is not covered', `(() => { const r = document.querySelector('${card(ISTVAN)}').getBoundingClientRect(), s = document.querySelector('[role=dialog]').getBoundingClientRect(); return ${h.phone ? 'r.bottom <= s.top + 1' : 'r.right <= s.left + 1'} })()`)
    if (h.phone) {
      const top = `document.querySelector('[role=dialog]').getBoundingClientRect().top`, half = await h.run(top)
      await h.drag([200, half + 60], [200, 160]); await h.holds('pulled up', `${top} < 120`); await h.see('sheet')
      await h.drag([200, 600], [200, 300]); await h.holds('its content scrolls', `document.querySelector('.sheet-body').scrollTop > 100`)
      await sleep(600); await h.run(`document.querySelector('.sheet-body').scrollTo(0, 0)`)      // after it has come to rest
      await h.drag([200, 300], [200, 660]); await h.holds('half open again', `Math.abs(${top} - ${half}) < 2`)
      await h.drag([200, half + 12], [200, half + 230]); await h.gone('[role=dialog]')
    } else { await h.press('Escape'); await h.gone('[role=dialog]') }
    // Keys.
    await h.run(`document.querySelector('${card(ESZTER)}').focus()`)
    await h.press('ArrowUp'); await h.holds('up is a parent', `document.activeElement.dataset.card === '${ISTVAN}'`)
    await h.press('ArrowRight'); await h.holds('right is the next one', `document.activeElement.dataset.card === '33'`)
    await h.press('Enter'); await h.sees('[role=dialog]'); await h.press('Escape'); await h.gone('[role=dialog]')
    // Follow one line: the others step back.
    if (look === 'branches') {
      await h.tap('[data-line=B]'); await h.holds('only one line in full colour', `new Set([...document.querySelectorAll('[data-strand]')].filter(e => !e.getAttribute('stroke').startsWith('color-mix')).map(e => e.dataset.strand)).size === 1`); await h.see('line')
      await h.tap('[data-line=B]'); await h.holds('all lines again', `![...document.querySelectorAll('[data-strand]')].some(e => e.getAttribute('stroke').startsWith('color-mix'))`)
      // The lines start from whoever is chosen: a grandparent of theirs has one, whoever married in has none. Closed, they start from the reader again.
      const marks = id => `document.querySelector('${card(id)}').querySelectorAll('.ring-portrait .line-mark').length`, MARIA = 33
      const start = `${marks(GABOR)} === 1 && ${marks(ISTVAN)} === 2 && ${marks(MARIA)} === 2 && ${marks(ESZTER)} === 4`
      await h.holds('from whoever is signed in', start)
      await h.tap(card(ISTVAN)); await h.holds('from the chosen person', `${marks(GABOR)} === 2 && ${marks(ISTVAN)} === 4 && ${marks(MARIA)} === 0 && ${marks(ESZTER)} === 4`); await h.see('from-chosen')
      await h.back(); await h.gone('[role=dialog]'); await h.holds('and back', start); await sleep(300)
    }
    // Everybody, and somebody else's tree.
    await h.tap({ text: 'Az egész fa' }); await h.holds('everybody', `${count} >= 60`); await sleep(400); await h.see('whole')
    await h.tap({ text: 'Csak a közeliek' }); await h.holds('the close ones', `${count} === ${small}`); await sleep(300)
    await h.go(`#/tree/${GABOR}`); await h.sees(card(1)); await sleep(350); await h.tap({ text: 'Vissza hozzám' }); await h.holds('back to me', `location.hash === '#/tree'`)
  },
  async smooth(h) {
    // Everybody at once, on a processor six times slower: how long the frames take while a finger moves.
    if (!h.phone) return
    await h.go('#/tree'); await h.tap({ text: 'Az egész fa' }); await sleep(500)
    await h.send('Emulation.setCPUThrottlingRate', { rate: 6 })
    for (const [what, move] of [['moving', () => h.drag([320, 400], [60, 500], { ms: 700 })], ['pinching', () => h.pinch([200, 420], 80, 260)]]) {
      await h.run(`(() => { const mine = window.frames_ = []; requestAnimationFrame(function f(t) { mine.push(t); if (window.frames_ === mine) requestAnimationFrame(f) }) })()`)
      await move()
      const times = await h.run(`(() => { const all = frames_; frames_ = null; return all.slice(1).map((t, i) => t - all[i]).sort((a, b) => a - b) })()`)
      const middle = times[times.length >> 1], slow = times[Math.floor(times.length * 0.95)]
      console.log(`  ${what} 60 people, 6x slower: ${times.length} frames, median ${middle.toFixed(1)} ms, 95% under ${slow.toFixed(1)} ms`)
      if (middle > 20 || slow > 50) fail('smooth', `${what} is not smooth`)
    }
    await h.send('Emulation.setCPUThrottlingRate', { rate: 1 })
  },
  async person(h) {
    await h.go('#/people'); await h.type('input[type=search]', 'aranka'); await h.holds('one person', `document.querySelectorAll('main li').length === 1`); await h.see('list')
    await h.tap('main li a'); await h.sees({ text: 'Képzeletfy Aranka' }); await h.see('admin')
    for (const part of ['Élete', 'Család', 'Fotók', 'Történetek', 'Események']) await h.sees({ text: part, in: 'article' })
    await h.go(`#/person/${ESZTER}`); await h.sees({ text: 'Iratok', in: 'article' })
    await h.become('editor'); await h.go(`#/person/${GABOR}`)
    await h.tap({ text: 'Szerkesztés' }); await h.type('[data-field=death_date]', '1890'); await h.tap({ text: 'A vázlatba' }); await h.sees({ text: 'A halála nem lehet' }); await h.see('error')
    await h.type('[data-field=death_date]', '1983-11-09'); await h.type('[data-field=occupation]', 'fafaragó'); await h.tap({ text: 'A vázlatba' })
    await h.gone('[role=dialog]'); await h.sees({ text: 'A vázlatodba került.' }); await h.sees({ text: 'a vázlatodban' }); await h.see('edited')
    await h.tap({ text: 'Visszavonás' }); await h.gone({ text: 'a vázlatodban' })
    await h.become('admin'); await h.holds('others do not see a draft', `!document.querySelector('article').textContent.includes('fafaragó')`)
    await h.become('viewer'); await h.tap({ text: 'Történetet írok' }); await h.type('textarea', 'Volt egy kalapácsa, amelyet senki sem vehetett kézbe.'); await h.tap({ text: 'Elküldöm' }); await h.sees({ text: 'Elküldve.' })
    await h.become('admin'); await h.go('#/home'); await h.sees({ text: '4 javaslat vár rád' })
  },
  async photos(h) {
    await h.go('#/photos'); await h.sees('[data-photo]'); await h.see('grid')
    // A look may have a scale of years: the page follows the finger along it.
    if (await h.run(`!!document.querySelector('main input[type=range]')`)) {
      const scale = await h.run(`(() => { const r = document.querySelector('main input[type=range]').getBoundingClientRect(); return { x: r.x, y: r.y + r.height / 2, w: r.width } })()`)
      await h.drag([scale.x + scale.w * 0.95, scale.y], [scale.x + scale.w * 0.4, scale.y], { hold: true })
      await h.holds('the page follows the scale', `document.querySelector('main').scrollTop > 800`); await h.see('scale')
      await h.run(`document.querySelector('main').scrollTop = 0`)
    }
    // The picked line goes along from page to page, and the opened photo turns within it.
    if (look === 'branches') {
      const all = await h.run(`document.querySelectorAll('main [data-photo]').length`), fewer = n => `(n => n > 0 && n < ${n})(document.querySelectorAll('main [data-photo]').length)`
      await h.tap('[data-line=D]'); await h.holds('only photos of the line', fewer(all)); await h.see('line')
      const some = await h.run(`document.querySelectorAll('main [data-photo]').length`)
      await h.tap('[data-photo]'); await h.sees({ text: `1 / ${some}` }); await h.back(); await h.gone('.photo-stage'); await sleep(300)
      await h.go('#/events'); await h.holds('still picked on the timeline', `document.querySelector('[data-line=D]').ariaPressed === 'true'`); await h.see('events-line')
      await h.go('#/photos'); await h.tap('[data-line=D]'); await h.holds('all photos again', `document.querySelectorAll('main [data-photo]').length === ${all}`)
      if (!h.phone) {
        await h.tap('aside li button'); await h.holds('only photos of the chosen person', `document.querySelectorAll('main [data-photo]').length < ${all}`); await h.see('chosen')
        await h.go('#/tree'); await h.sees('[role=dialog]'); await h.go('#/photos'); await h.tap({ text: 'Bezárás', in: 'aside' }); await h.holds('and all again', `document.querySelectorAll('main [data-photo]').length === ${all}`)
      }
    }
    await h.run(`document.querySelectorAll('[data-photo]')[3].scrollIntoView({ block: 'center' })`)
    await h.tap('[data-photo]'); await h.sees('.photo-stage img'); await h.see('viewer'); await sleep(260)
    const first = await h.run(photoAt), y = 380, [left, right] = h.phone ? [60, 330] : [300, 1100]
    await h.drag([right, y], [left, y]); await h.holds('the next one', `${photoAt} !== '${first}'`); await sleep(300)
    const second = await h.run(photoAt)
    await h.drag([left, y], [right, y]); await h.holds('the one before', `${photoAt} === '${first}'`); await sleep(300)
    await h.drag([left, y], [right, y], { hold: true }); await sleep(300); await h.holds('nothing before the first', `${photoAt} === '${first}'`)
    await h.press('ArrowRight'); await h.holds('arrow to the right', `${photoAt} === '${second}'`)
    const scale = `new DOMMatrixReadOnly(getComputedStyle(document.querySelector('[data-current]')).transform).m11`
    if (h.phone) {
      await h.pinch([195, y], 80, 220); await h.holds('enlarged with two fingers', `${scale} > 1.8`)
      await h.drag([right, y], [left, y]); await sleep(200); await h.holds('a finger moves the enlarged photo, it does not turn', `${photoAt} === '${second}'`)
      await h.pinch([195, y], 260, 60); await h.holds('whole again', `${scale} === 1`)
      await h.doubleTapAt(195, y); await h.holds('enlarged by a double tap', `${scale} > 2`); await sleep(350)
      await h.doubleTapAt(195, y); await h.holds('and whole again', `${scale} === 1`); await sleep(350)
    } else { await h.wheel(700, 400, -200); await h.holds('enlarged with the wheel', `${scale} > 1.2`); await h.wheel(700, 400, 600); await h.holds('whole again', `${scale} === 1`) }
    // Names, and from a name to the person and back to the photo.
    await h.tap({ text: 'Nevek a képen' }); await h.sees('.photo-face button'); await h.see('names')
    await h.run(`document.querySelector('.photo-face button').click()`); await h.sees('article h1'); await h.back(); await h.holds('back at the photo', `${photoAt} === '${second}'`)
    await sleep(200)
    if (h.phone) await h.drag([195, 300], [195, 560]); else await h.press('Escape')
    await h.gone('.photo-stage'); await h.holds('at the photos', `location.hash === '#/photos'`)
    // Name an unknown face.
    const unknown = family.faces.find(f => f.person_id == null)
    if (unknown) {
      await sleep(400)      // Chrome swallows a tap right after a flick
      await h.go(`#/photos?photo=${unknown.image_id}`); await h.tap({ text: 'Nevek a képen' }); await h.sees({ text: 'Ki ő?', in: '.photo-face' })
      await h.run(`[...document.querySelectorAll('.photo-face button')].find(b => b.textContent === 'Ki ő?').click()`); await h.type('[role=dialog] input[type=search]', 'jakab'); await h.see('who')
      await h.tap({ text: 'Szomszédos', in: '[role=dialog]' }); await h.sees({ text: 'Bekerült a fába.' })
    }
  },
  async events(h) {
    await h.go('#/events'); await h.sees({ text: '1980-as évek' }); await h.sees({ text: '1990-es évek' }); await h.see('timeline')
    if (look === 'album') { await h.tap('.register button:nth-child(4)'); await h.holds('the page follows the register', `document.querySelector('main').scrollTop > 400`); await sleep(350); await h.run(`document.querySelector('main').scrollTop = 0`) }
    await h.tap('a[href="#/event/25"]'); await h.sees({ text: 'Akik ott voltak' }); await h.see('one')
    await h.tap('[data-photo]'); await h.sees('.photo-stage'); await h.back(); await h.gone('.photo-stage')
    // A look may let a finger turn from one event to the next; that is not a step for Back.
    if (h.phone && look === 'album') {
      await sleep(400); await h.run(`document.querySelector('main').scrollTop = 0`)
      await h.drag([320, 560], [80, 560]); await h.holds('the next page', `location.hash.startsWith('#/event/') && location.hash !== '#/event/25'`); await sleep(400)
      await h.drag([80, 560], [320, 560]); await h.holds('and the one before', `location.hash === '#/event/25'`); await sleep(400)
    }
    await h.back(); await h.holds('the timeline stands where it stood', `location.hash === '#/events' && document.querySelector('main').scrollTop >= 0`)
  },
  async review(h) {
    const button = (change, text) => ({ text, in: `[data-change="${change}"]` })
    await h.go('#/review'); await h.see('list'); await h.tap('[data-proposal=p1]'); await h.sees({ text: 'Közben más is módosította' }); await h.see('open')
    await h.tap(button('p1-1', 'Elfogadom'))
    await h.tap(button('p1-3', 'Elutasítom')); await h.sees(button('p1-4', 'Ehhez el kell fogadnod')); await h.gone('[data-change="p1-4"] button')
    await h.tap({ text: 'A többit elfogadom' }); await h.sees({ text: 'Még 1 döntés van hátra' })
    await h.holds('the conflict is still open', `document.querySelectorAll('[data-change="p1-2"] [aria-pressed=true]').length === 0`)
    await h.holds('cannot be finished yet', `[...document.querySelectorAll('button')].find(b => b.textContent === 'Lezárom').disabled`)
    await h.tap(button('p1-2', 'A javasolt kerül be')); await h.see('decided'); await h.tap({ text: 'Lezárom' })
    await h.sees({ text: '4 változás bekerült a fába.' }); await h.sees({ text: 'Részben elfogadva' })
    await h.go('#/person/12'); await h.holds('accepted', `document.querySelector('article').textContent.includes('erdészeti szakiskola')`)
    await h.go(`#/person/${GABOR}`); await h.holds('the proposed place', `document.querySelector('article').textContent.includes('Szőlőhegy')`)
    await h.go('#/person/42'); await h.holds('the refused child is not there', `!document.querySelector('article').textContent.includes('Boróka')`)
    await h.go('#/event/14'); await h.sees({ text: 'Ez az oldal nincs meg.' })
    // Sending one back to an editor, who finds it in the draft.
    await h.become('editor'); await h.go('#/draft'); await h.tap({ text: 'Beküldöm átnézésre' }); await h.tap({ text: 'Beküldöm átnézésre', in: '[role=dialog]' })
    await h.become('admin'); await h.go('#/review'); await h.tap('[data-proposal]'); await h.tap({ text: 'Visszaküldöm' }); await h.type('textarea', 'Honnan tudjuk a helyszínt?'); await h.see('back')
    await h.tap({ text: 'Visszaküldés', in: '[role=dialog]' }); await h.holds('at the list', `location.hash === '#/review'`)
    await h.become('editor'); await h.sees({ text: 'Visszakaptad a javaslatodat' }); await h.sees({ text: 'Honnan tudjuk a helyszínt?' })
  },
  async settle(h) {
    await h.become('editor'); await h.go('#/settle'); await h.sees({ text: 'Még 6 kérdés' }); await h.see('open')
    const answer = (q, a) => h.tap(`[data-question=${q}] [data-answer=${a}]`)
    await answer('q1', 'same'); await answer('q2', 'two'); await answer('q3', 'mine')
    await h.run(`(() => { const s = document.querySelector('[data-question=q4] select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, '3'); s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
    await h.type('[data-question=q5] input', '1891'); await h.tap({ text: 'Kijavítom' }); await h.sees({ text: 'A halála nem lehet' }); await h.see('error')
    await h.type('[data-question=q5] input', '1991-12-10'); await h.tap({ text: 'Kijavítom' })
    await h.holds('cannot be submitted yet', `[...document.querySelectorAll('button')].find(b => b.textContent === 'Beküldöm átnézésre').disabled`)
    await answer('q6', 'first'); await h.sees({ text: 'Minden kérdésre válaszoltál.' }); await h.see('done')
    await h.tap({ text: 'Mégis módosítom', in: '[data-question=q1]' }); await h.sees({ text: 'Még 1 kérdés' }); await answer('q1', 'same')
    await h.tap({ text: 'Beküldöm átnézésre' }); await h.sees({ text: 'A feltöltés beküldve.' })
    await h.become('admin'); await h.go('#/review'); await h.tap('[data-proposal]'); await h.sees({ text: 'Ködvári Emil' }); await h.tap({ text: 'A többit elfogadom' }); await h.tap({ text: 'Lezárom' })
    await h.go('#/person/3'); await h.holds('Emil is a child of Kelemen', `document.querySelector('article').textContent.includes('Ködvári Emil')`)
  },
  async send(h) {
    await h.become('viewer'); await h.go('#/send'); await h.tap({ text: 'Kipróbálom mintaképekkel' }); await h.holds('four photos', `document.querySelectorAll('[data-sending=chosen]').length === 4`)
    await h.type('textarea', 'A nagymama fiókjából.'); await h.see('chosen'); await h.tap({ text: '4 kép küldése' }); await h.sees('[role=progressbar]'); await h.see('sending')
    await h.sees({ text: '1 kép nem ment át' }); await h.tap({ text: 'Újra küldöm' }); await h.sees({ text: 'Köszönjük!' }); await h.see('done')
    await h.become('admin'); await h.go('#/review'); await h.tap('[data-proposal]'); await h.tap({ text: 'A többit elfogadom' }); await h.see('review'); await h.tap({ text: 'Lezárom' }); await h.sees({ text: '4 változás bekerült a fába.' })
    await h.go('#/photos'); await h.sees({ text: '93 fotó' })
  },
  async back(h) {
    // Sheet, form over it: each step back closes only the topmost thing. Then Esc the same way.
    for (const close of [() => h.back(), () => h.press('Escape')]) {
      await h.go('#/home'); await h.go('#/tree'); await h.tap(card(GABOR)); await h.sees('[role=dialog]'); await sleep(260)
      await h.tap({ text: 'Szerkesztés', in: '[role=dialog]' }); await h.sees('[data-field=occupation]')
      await close(); await h.gone('[data-field=occupation]'); await h.sees('[role=dialog]')
      await close(); await h.gone('[role=dialog]'); await h.sees(card(GABOR))
    }
    await h.back(); await h.holds('then the page before', `location.hash === '#/home'`)
    // Photo in a photo's place: turning pages is not a step.
    await h.go('#/event/25'); await h.tap('[data-photo]'); await h.sees('.photo-stage'); await h.press('ArrowRight'); await h.press('ArrowRight'); await h.back()
    await h.gone('.photo-stage'); await h.holds('at the event', `location.hash === '#/event/25'`)
    // An address that opens with something over the page.
    await h.go('#/photos?photo=83'); await h.sees('.photo-stage'); await h.press('Escape'); await h.gone('.photo-stage'); await h.holds('still at the photos', `location.hash === '#/photos'`)
    // A long page stands where it stood.
    await h.run(`document.querySelector('main').scrollTop = 900`); await h.run(`document.querySelectorAll('[data-photo]')[20].click()`); await h.sees('.photo-stage'); await h.back(); await h.gone('.photo-stage')
    await h.holds('not scrolled', `document.querySelector('main').scrollTop === 900`)
    await h.run(`location.hash = '#/person/40'`); await h.sees('article h1'); await h.holds('a new page starts at the top', `document.querySelector('main').scrollTop === 0`); await h.back(); await h.holds('and the old one where it was', `document.querySelector('main').scrollTop === 900`)
  },
}

async function flow(name, phone) {
  const where = `${name} ${phone ? 390 : 1440}`
  const began = Date.now(), page = await browser.open({ url: 'about:blank', width: phone ? 390 : 1440, height: phone ? 844 : 900 })
  try {
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] })
    if (phone) { await page.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }); await page.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 2 }) }
    await page.send('Page.navigate', { url: `${url}/mockup.html?look=${look}&mode=${mode}&role=admin` })
    const h = hands(page, where, phone)
    await h.until('the page does not start', `!!document.querySelector('.mock-frame main')`, 200)
    await FLOWS[name](h)
    console.log(`  ✓ ${where} (${((Date.now() - began) / 1000).toFixed(0)} s)`)
  } catch (e) {
    fail(where, e.message)
    if (out) writeFileSync(join(out, `${look}-${mode}-FAILED-${where.replace(' ', '-')}.png`), await page.shot().catch(() => ''))
  }
  for (const p of page.problems) fail(where, `console: ${p}`)
  await page.close()
}

try {
  browser = await launch()
  const jobs = Object.keys(FLOWS).filter(n => n !== 'smooth' && (!only || only.includes(n))).flatMap(n => [[n, true], [n, false]])
  await Promise.all(Array.from({ length: 4 }, async () => { for (let job; (job = jobs.shift());) await flow(...job) }))
  // Alone, because it measures time.
  if (!only || only.includes('smooth')) await flow('smooth', true)
} finally {
  await browser?.close()
  vite?.kill()
}
console.log(failures.length ? `FAILED: ${failures.length}` : `OK (${look}, ${mode})`)
process.exit(failures.length ? 1 : 0)
