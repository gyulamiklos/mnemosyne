// The tree and a person on a phone, against a real hub with the invented family: every step with
// fingers, at 390 × 844 and 360 × 740, as a viewer and as an editor. Then how long a frame takes
// while the tree moves, with 60 and with 400 people and a processor slowed down four times.
//
//   cd frontend && npm run build:hub && cd .. && node scripts/browser/hub_phone.mjs [--out <folder> for pictures] [--only viewer,editor,frames]
//
// Its hubs take free ports and are stopped at the end. The frames are measured alone, after the rest.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { sleep } from './chrome.mjs'
import { hands } from './hub_hands.mjs'

const opt = name => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? undefined : process.argv[i + 1] }
const out = opt('out'), only = opt('only')?.split(',') ?? ['viewer', 'editor', 'frames']
if (out) mkdirSync(out, { recursive: true })
const failures = [], steps = new Map()
const fail = (where, what) => { failures.push(`${where}: ${what}`); console.log(`  ✗ ${where}: ${what}`) }
const { hub, visit, stop, checkPages, pages, ready } = hands({ fail, out })
const SIZES = [{ width: 390, height: 844 }, { width: 360, height: 740 }]
/** The slowest frames that are still smooth for an eye: 95 of 100 come within two beats of a 60 Hz screen. */
const SMOOTH = 34

// ── The tree under the fingers ──────────────────────────────────────────────────────────────
function treeOf(h) {
  const { run } = h
  const t = {
    view: () => run(`(() => { const m = new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.tree-layer')).transform); return { x: m.m41, y: m.m42, k: m.a } })()`),
    count: () => run(`document.querySelectorAll('[data-card]').length`),
    title: () => run(`document.querySelector('h1').textContent`),
    root: () => run(`Number(document.querySelector('.print[data-root]').closest('[data-card]').dataset.card)`),
    box: id => run(`(() => { const r = document.querySelector('[data-card="${id}"]')?.getBoundingClientRect(); return r ? { x: r.x + r.width / 2, y: r.y + r.height / 2, left: r.left, right: r.right, top: r.top, bottom: r.bottom } : null })()`),
    /** Until nothing glides any more. */
    async still() { for (let was = '', i = 0; i < 60; i++) { const now = JSON.stringify(await t.view()); if (now === was) return; was = now; await sleep(60) } throw new Error('the tree does not come to rest') },
    check(ok, what) { if (!ok) throw new Error(what) },
  }
  return t
}
const near = (a, b, by) => Math.abs(a - b) <= by

async function enter(sample, role, size, name) {
  const h = await visit(sample.address, role === 'viewer' ? sample.viewerLink : '/', size, name)
  h.expect('/api/session')
  // The scripts stand still by default; here the movement is what is tried.
  await h.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] })
  if (role === 'viewer') { await h.until('the personal link opens nothing', `!!document.querySelector('button')`); if (!await h.run(`!!document.querySelector('nav')`)) await h.tap('button') }
  else await h.signIn(role === 'editor' ? sample.editor : sample.admin, sample.password)
  await h.sees({ text: 'Szia, ' })
  await h.tap('nav a[href="#/tree"]'); await h.sees('.print[data-root]')
  await h.page.idle(150)
  return h
}

async function journey(sample, role, size) {
  const h = await enter(sample, role, size, role), t = treeOf(h), { check } = t, { width, height } = size, mid = [width / 2, height * 0.42]
  const step = what => { steps.set(`${role} ${width}`, what) }

  step('starts at oneself')
  const me = await t.root(), title = await t.title(), first = await t.count()
  check(title.includes(role === 'viewer' ? 'Dorka' : 'Péter') && title.endsWith('családfája'), `the tree opens as: ${title}`)
  check(near((await t.box(me)).x, width / 2, width / 2), 'the person of the tree is not in sight')
  await h.see('tree')

  step('pan'); await t.still()
  let was = await t.view(); await h.drag([mid[0] + 60, mid[1]], [mid[0] - 40, mid[1] + 50])
  let now = await t.view(); check(near(now.x - was.x, -100, 12) && near(now.y - was.y, 50, 12), `100 left and 50 down moved it by ${now.x - was.x}, ${now.y - was.y}`)
  step('throw')
  was = now; await h.flick([mid[0] - 50, mid[1]], [mid[0] + 50, mid[1]]); const let_go = await t.view(); await t.still(); now = await t.view()
  check(now.x - was.x > 115 && now.x > let_go.x, `a throw of 100 went ${now.x - was.x}`)

  step('pinch')
  await h.fingers([[[mid[0] - 120, mid[1]], [mid[0] - 20, mid[1]]], [[mid[0] + 120, mid[1]], [mid[0] + 20, mid[1]]]], 350); await t.still()
  now = await t.view(); check(near(now.k, 0.7, 0.001), `at its smallest it is ${now.k}`)
  const far = await h.run(`(() => { const names = [...document.querySelectorAll('.print-name')].map(e => ({ text: e.textContent, high: parseFloat(getComputedStyle(e).fontSize) * ${now.k}, cut: e.scrollWidth > e.clientWidth + 1 })), marks = [...document.querySelectorAll('.tree-handle')].filter(e => e.getClientRects().length).map(e => e.getBoundingClientRect().width)
    return { low: names.filter(n => n.high < 10), cut: names.filter(n => n.cut).map(n => n.text), years: [...document.querySelectorAll('.print-years')].some(e => e.getClientRects().length), mark: Math.min(...marks, 99) } })()`)
  check(!far.low.length && !far.years && far.mark >= 36, `from afar: ${JSON.stringify(far)}`)
  if (far.cut.length) fail(h.where, `names cut off from afar: ${far.cut.join(', ')}`)
  await h.fingers([[[mid[0] - 30, mid[1]], [mid[0] - 130, mid[1]]], [[mid[0] + 30, mid[1]], [mid[0] + 130, mid[1]]]], 350)
  check((await t.view()).k > 1.5, 'two fingers apart do not enlarge it')
  step('to the middle'); await h.tap({ in: '.tree-tools', text: 'Vissza hozzám' }); await t.still()
  now = await t.view(); const home = await t.box(me); check(now.k > 0.8 && home.left >= 0 && home.right <= width && home.top > 0 && home.bottom < height - 60, 'the way back to oneself does not lead there')

  step('open a branch')
  const closed = () => h.run(`[...document.querySelectorAll('.tree-handle[aria-expanded=false]')].find(e => { const r = e.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2; return x > 12 && x < innerWidth - 12 && y > 70 && y < innerHeight - 145 && e.contains(document.elementFromPoint(x, y)) })?.dataset.handle`)
  let handle = await closed()
  // On a small screen the bar of the draft and the strip can cover the last one.
  for (const y of [120, -240]) if (!handle) { await h.drag([mid[0], mid[1]], [mid[0], mid[1] + y]); await t.still(); handle = await closed() }
  check(handle, 'no closed branch in sight')
  const owner = handle.split(':')[1], stood = await t.box(owner)
  await h.tap(`[data-handle="${handle}"]`); await sleep(350)
  const grown = await t.count(), stands = await t.box(owner)
  check(grown > first, 'a branch does not open'); check(near(stands.x, stood.x, 1.5) && near(stands.y, stood.y, 1.5), 'the touched card has moved away')
  await h.tap(`[data-handle="${handle}"]`); await sleep(350); check(await t.count() === first, 'the branch does not close')

  step('the whole tree')
  await h.tap({ text: 'Az egész fa' }); await sleep(350); await t.still()
  check(await t.count() > first, 'the whole tree is not larger'); await h.sees('.tree-strip')
  if (out) await h.see('whole')
  const strip = await h.run(`(() => { const r = document.querySelector('.tree-strip').getBoundingClientRect(); return { left: r.left, right: r.right, y: r.y + r.height / 2 } })()`)
  await h.drag([width / 2, strip.y], [strip.left + 14, strip.y]); await t.still()
  const window_ = () => h.run(`(() => { const r = document.querySelector('.tree-strip-window').getBoundingClientRect(); return (r.left + r.right) / 2 })()`)
  const atLeft = await window_(), someone = () => h.run(`[...document.querySelectorAll('[data-card]')].some(e => { const r = e.getBoundingClientRect(); return r.width && r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom < innerHeight - 130 })`)
  check(atLeft < width * 0.3 && await someone(), `the strip leads to ${atLeft}, or to an empty place`)
  await h.drag([strip.left + 14, strip.y], [strip.right - 14, strip.y]); await t.still()
  check(await window_() > width * 0.7 && await someone(), 'the strip does not lead to the other end')

  step('search in the tree')
  const found = async (who, name) => { await h.tap({ text: 'Keresés a fában' }); await h.type('input[type=search]', name); await h.tap(`.sheet-body button[data-person="${who.id}"]`); await h.sees('.person-head') }
  // Whoever stands farthest away.
  const goal = await h.run(`fetch('/api/tree').then(r => r.json()).then(a => { const far = [...document.querySelectorAll('[data-card]')].sort((x, y) => Math.abs(new DOMMatrixReadOnly(y.parentElement.style.transform).m41) - Math.abs(new DOMMatrixReadOnly(x.parentElement.style.transform).m41)).map(e => a.people.find(p => p.id === Number(e.dataset.card))); return far.find(p => p.last_name && p.id !== ${me}) })`), goalName = `${goal.last_name} ${goal.first_name}`
  await found(goal, goalName); await sleep(350); await t.still()
  const chosen = await h.run(`Number(document.querySelector('.print[data-chosen]')?.closest('[data-card]').dataset.card)`), box = await t.box(chosen)
  const top = await h.run(`document.querySelector('.sheet').getBoundingClientRect().top`)
  check(chosen && box.left >= 0 && box.right <= width && box.top >= 0 && box.bottom <= top, `who was found is not in sight: ${JSON.stringify(box)}, sheet from ${top}`)
  await h.page.idle(200); await h.see('sheet')

  step('the sheet')
  const sheetTop = async () => { await sleep(320); return h.run(`document.querySelector('.sheet')?.getBoundingClientRect().top ?? null`) }
  // The bar about the draft can stand above the tree.
  const from = await h.run(`document.querySelector('main').getBoundingClientRect().top`)
  await h.drag([width / 2, top + 14], [width / 2, from + 120]); check(await sheetTop() - from < 40, 'the sheet is not pulled up')
  await h.see('sheet-up')
  await h.drag([width / 2, from + 60], [width / 2, height * 0.6]); check(near(await sheetTop(), top, 3), 'the sheet does not go back to half')
  await h.back(); check(await sheetTop() === null, 'back does not close the sheet'); check(await h.run('location.hash') === '#/tree', 'back left the tree with the sheet')

  step('the page and back')
  await h.tap(`[data-card="${chosen}"]`); await t.still(); const left = await t.view()
  await h.tap({ text: 'Teljes oldal' }); await h.sees({ text: 'Élete' }); await h.sees({ text: 'Család' }); await h.sees({ text: 'Történetek' })
  await h.see('person')
  await h.back(); await h.sees('.tree-layer'); await t.still(); now = await t.view()
  check(near(now.x, left.x, 2) && near(now.y, left.y, 2) && now.k === left.k, 'the tree is not where it was left'); check(await h.run(`!!document.querySelector('.person-head')`), 'the sheet is not there any more')
  await h.back(); await sleep(300)

  step('somebody else’s tree')
  await h.tap({ text: 'Csak a közeliek' }); await sleep(400)
  const other = await h.run(`[...document.querySelectorAll('[data-card]:not([data-card="${me}"])')].find(e => { const r = e.getBoundingClientRect(); return r.left > 0 && r.right < innerWidth && r.top > 60 && r.bottom < innerHeight - 200 }).dataset.card`)
  await h.tap(`[data-card="${other}"]`); await h.tap({ text: 'Innen nézem' }); await sleep(400); await t.still()
  check(await t.root() !== me && !await h.run(`!!document.querySelector('.person-head')`), 'the tree does not start from the other one')
  await h.tap({ in: '.tree-tools', text: 'Vissza hozzám' }); await sleep(400); await t.still(); check(await t.root() === me, 'no way back to oneself')

  step('somebody nobody here descends from')
  await h.tap({ text: 'Az egész fa' }); await sleep(400)
  const apart = await h.run(`fetch('/api/tree').then(r => r.json()).then(a => a.people.find(p => p.last_name && !p.is_placeholder && !document.querySelector('[data-card="' + p.id + '"]')))`)
  check(apart, 'everybody is in this tree: there is nobody to look for'); await found(apart, `${apart.last_name} ${apart.first_name}`); await sleep(500); await t.still()
  check(await t.root() === apart.id && await h.run(`location.hash.startsWith('#/tree/${apart.id}')`), 'the tree does not start from who stands apart')
  await h.back(); await h.gone('.person-head'); check(await t.root() === apart.id, 'closing the sheet also left the tree'); await h.back(); await sleep(400); check(await t.root() === me, 'back does not lead to the own tree')

  step('photos, a story and a document')
  await h.tap('nav a[href="#/people"]'); await h.type('input[type=search]', 'gabor peldahazy'); await h.sees({ in: 'main ul', text: 'Példaházy Gábor' }); await h.see('people')
  await h.tap({ in: 'main ul', text: 'Példaházy Gábor' }); await h.sees({ text: 'Élete' })
  await h.tap('[data-photo]'); await h.sees('.photo-stage'); await h.sees({ text: '1 / ' }); await sleep(250)
  await h.flick([width - 60, height / 2], [60, height / 2], 120); await h.sees({ text: '2 / ' })
  await h.page.idle(200); await h.see('photo')
  await h.fingers([[[mid[0] - 30, mid[1]], [mid[0] - 130, mid[1]]], [[mid[0] + 30, mid[1]], [mid[0] + 130, mid[1]]]], 300)
  check(await h.run(`!!document.querySelector('.photo-stage[data-zoomed]')`), 'two fingers do not enlarge a photo')
  await h.back(); await h.gone('.photo-stage'); check((await h.run('location.hash')).startsWith('#/person/'), 'back left the page with the photo')
  const documents = await h.run(`Promise.all([...document.querySelectorAll('a[href*="/documents/"]')].map(a => fetch(a.href).then(r => r.status)))`)
  check(documents.length && documents.every(s => s === 200), `the documents answer ${documents}`)

  await h.tap({ text: 'Elolvasom' }); await h.sees('.sheet .story-text p'); await h.see('text'); await h.back(); await h.gone('.sheet')

  if (role === 'viewer') {
    step('a viewer cannot write')
    check(!await h.run(`[...document.querySelectorAll('button')].some(b => (b.getAttribute('aria-label') ?? b.textContent).includes('Szerkesztés'))`), 'a viewer is offered to edit')
    await h.go(`#/person/${chosen}?edit=${chosen}`); await sleep(300); check(!await h.run(`!!document.querySelector('#edit-person')`), 'an address opens the form for a viewer')
    h.expect('/api/persons/'); check(await h.run(`fetch('/api/tree').then(r => r.json()).then(a => fetch('/api/persons/${chosen}?project=' + a.tree, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: '{"occupation":"x"}' })).then(r => r.status)`) === 403, 'the hub lets a viewer write')
  } else {
    step('edit')
    await h.go(`#/person/${chosen}`); await h.sees({ text: 'Élete' })
    await h.tap({ text: 'Szerkesztés' }); await h.sees('#edit-person')
    await h.type('input[name=birth_date]', '1874. 13. 2.'); await h.tap({ text: 'A vázlatomba' }); await h.sees({ text: 'Így írd: 1911' }); await h.see('edit')
    await h.back(); await h.gone('#edit-person'); await h.sees({ text: 'Élete' })
    await h.tap({ text: 'Szerkesztés' }); await h.type('input[name=occupation]', `molnár ${width}`); await h.type('input[name=birth_date]', '1874. 3. 2.')
    // A suggestion lies over the fields under it until something else is touched.
    await h.tap({ text: 'Halálozás ideje' }); await h.tap({ text: 'A vázlatomba' }); await h.sees({ text: 'A vázlatodba került. Még csak te látod.' })
    await h.until("the page does not show the change", `document.querySelector("main dl").innerText.includes("molnár ${width}")`); await h.sees({ text: 'a vázlatodban' })
    const own = await h.run(`fetch('/api/people/${chosen}').then(r => r.json()).then(a => a.person.occupation + ' ' + a.person.birth_date)`)
    check(own === `molnár ${width} 1874-03-02`, `the draft has: ${own}`)
    await h.tap({ text: 'Családfa' }); await h.sees('.print[data-root]'); check(await h.run(`!!document.querySelector('[data-card="${chosen}"] .print-years svg')`), 'the tree does not mark who is changed in the draft')
    const others = await visit(sample.address, sample.viewerLink, size, 'others'); others.expect('/api/session')
    await others.until('the personal link opens nothing', `!!document.querySelector('button')`); if (!await others.run(`!!document.querySelector('nav')`)) await others.tap('button')
    await others.sees({ text: 'Szia, ' })
    check(!(await others.run(`fetch('/api/people/${chosen}').then(r => r.text())`)).includes('molnár'), 'others see what is only in a draft')
  }
}

/** The form is open while the draft is submitted, and while the administrator accepts it. */
async function meanwhile(sample) {
  const h = await enter(sample, 'editor', SIZES[0], 'meanwhile'), admin = await enter(sample, 'admin', SIZES[0], 'deciding')
  const post = (page, path, body) => page.run(`fetch('/api${path}', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: ${JSON.stringify(JSON.stringify(body))} }).then(async r => { const said = await r.text(); if (!r.ok) throw new Error(said); return said })`)
  const id = await h.run(`document.querySelector('.print[data-root]').closest('[data-card]').dataset.card`)
  h.expect('/api/persons/')
  await h.go(`#/person/${id}`); await h.tap({ text: 'Szerkesztés' }); await h.type('input[name=nickname]', 'Petya')
  await post(h, '/draft/submit', {})
  await h.tap({ text: 'A vázlatomba' }); await h.sees({ text: 'A vázlatodat beküldted' }); await h.see('submitted', { shot: false })
  await h.back(); await h.gone('.sheet')
  await admin.run(`fetch('/api/review').then(r => r.json()).then(async all => { const it = all.items.find(i => i.what === 'proposal'), seen = await fetch('/api/review/' + it.id).then(r => r.json())
    const r = await fetch('/api/review/' + it.id + '/decide', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ version: seen.version, rest: 'accept' }) }); if (!r.ok) throw new Error(await r.text()) })`)
  await h.reload(); await h.tap({ text: 'Szerkesztés' }); await h.type('input[name=nickname]', 'Petya')
  // They change something on another device: that begins a new draft, and this form still has the tree before it.
  await h.run(`fetch('/api/tree').then(r => r.json()).then(a => fetch('/api/persons/${id}?project=' + a.tree, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: '{"religion":"református"}' })).then(r => { if (!r.ok) throw new Error('the other device cannot write') })`)
  await h.tap({ text: 'A vázlatomba' }); await h.sees({ text: 'Közben megváltozott a fa' })
  const typed = await h.run(`document.querySelector('input[name=nickname]').value`); if (typed !== 'Petya') throw new Error(`what was typed is lost: ${typed}`)
  await h.tap({ text: 'A vázlatomba' }); await h.gone('#edit-person')
  await h.until('the change did not arrive', `fetch('/api/people/${id}').then(r => r.json()).then(a => a.person.nickname === 'Petya')`)
}

// ── How long a frame takes ──────────────────────────────────────────────────────────────────
async function frames(sample, people) {
  const h = await enter(sample, 'admin', SIZES[0], `frames ${people}`), t = treeOf(h)
  await h.tap({ text: 'Az egész fa' }); await sleep(500); await t.still()
  const drawn = await t.count()
  await h.send('Emulation.setCPUThrottlingRate', { rate: 4 })
  const measured = {}
  const measure = async (what, move, rest = 0) => {
    await h.run(`{ const f = window.frames_ = []; let on = true; window.stop_ = () => { on = false }; const beat = now => { f.push(now); if (on) requestAnimationFrame(beat) }; requestAnimationFrame(beat) }`)
    await move(); if (rest) await sleep(rest)
    const at = await h.run('stop_(), frames_'), gaps = at.slice(1).map((x, i) => x - at[i]).sort((a, b) => a - b)
    ;(measured[what] ??= []).push(...gaps)
  }
  for (let i = 0; i < 3; i++) {
    const y = 330, way = i % 2 ? [[60, y], [330, y + 40]] : [[330, y + 40], [60, y]]
    await measure('drag', () => h.fingers([way], 900, { hold: 100 }))
    await measure('throw', () => h.flick(way[0], way[1], 100), 700); await t.still()
    await measure('pinch', () => h.fingers(i % 2 ? [[[180, y], [80, y]], [[210, y], [310, y]]] : [[[80, y], [180, y]], [[310, y], [210, y]]], 700))
    await measure('strip', () => h.fingers([i % 2 ? [[30, 752], [360, 752]] : [[360, 752], [30, 752]]], 900)); await t.still()
  }
  const opening = await h.run(`(async () => { const b = document.querySelector('.tree-handle[aria-expanded=true]'), t = performance.now(); b.click(); await new Promise(r => requestAnimationFrame(() => setTimeout(r))); return performance.now() - t })()`)
  const row = Object.entries(measured).map(([what, gaps]) => {
    const at = p => { const s = gaps.sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(s.length * p))] }
    if (at(0.95) > SMOOTH) fail(h.where, `${what}: 95 % of the frames within ${at(0.95).toFixed(0)} ms`)
    return `${what} ${at(0.5).toFixed(0)}/${at(0.95).toFixed(0)}/${at(1).toFixed(0)}`
  })
  console.log(`  frames, ${people} people (${drawn} in the tree), 4 × slower, middle/95 %/slowest in ms: ${row.join(', ')}; a branch closes in ${opening.toFixed(0)}`)
}

const began = Date.now()
const attempt = async (name, work) => {
  const at = Date.now(), before = pages.length
  try { await work(); console.log(`  ✓ ${name} (${((Date.now() - at) / 1000).toFixed(0)} s)`) } catch (e) {
    const mine = pages.slice(before).filter(p => p.where.startsWith(name.split(' ')[0]))
    fail(name, `${steps.get(name) ?? ''}: ${e.message}`)
    if (out) for (const { page, where } of mine) writeFileSync(join(out, `FAILED-${where.replaceAll(' ', '-')}.png`), await page.shot().catch(() => ''))
  }
}
try {
  // An editor has one draft, so each size has a hub of its own.
  const roles = ['viewer', 'editor'].filter(r => only.includes(r)), small = roles.length ? SIZES.map((_, i) => hub(`size${i}`)) : []
  const large = only.includes('frames') ? [hub('sixty'), hub('four-hundred', '--people', '400')] : []
  await Promise.all([ready, ...small, ...large])
  await Promise.all(roles.flatMap(role => SIZES.map((size, i) => attempt(`${role} ${size.width}`, async () => journey(await small[i], role, size)))))
  if (only.includes('editor')) await attempt('meanwhile', async () => meanwhile(await small[0]))
  if (large.length) { await attempt('frames 60', async () => frames(await large[0], 60)); await attempt('frames 400', async () => frames(await large[1], 400)) }
  checkPages()
} catch (e) { fail('start', e.message) } finally { await stop() }
console.log(failures.length ? `FAILED: ${failures.length}` : `OK (${((Date.now() - began) / 1000).toFixed(0)} s)`)
process.exit(failures.length ? 1 : 0)
