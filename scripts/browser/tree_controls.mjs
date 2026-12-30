// The tools of the tree at a computer, in the desktop app and on the hub, with invented families: the
// side branches bring a cousin, the whole tree is in the window and the way back is as it was, somebody
// who is not in the picture is found by name, the bar covers nobody at 1024 and 1440 px in every style
// and both languages. In a family of a thousand the person in the middle can be found, names can be
// read after zooming in, and a picture that is too large is refused. Nobody private is on a saved picture.
//
//   cd frontend && npm run build:hub && cd .. && node scripts/browser/tree_controls.mjs [--out <folder> for pictures] [--only app,hub,bar,large,private]
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { sleep } from './chrome.mjs'
import { check, roles } from './hub_desk_hands.mjs'
import { hands } from './hub_hands.mjs'

const opt = name => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? undefined : process.argv[i + 1] }
const root = join(dirname(fileURLToPath(import.meta.url)), '../..'), out = opt('out'), only = opt('only')?.split(','), failures = []
if (out) mkdirSync(out, { recursive: true })
const fail = (where, what) => { failures.push(`${where}: ${what}`); console.log(`  ✗ ${where}: ${what}`) }
const { hub, visit, stop, ready } = hands({ fail })
const { enter } = roles({ visit })

// ── The desktop app, from the source ────────────────────────────────────────────────────────
const work = mkdtempSync(join(tmpdir(), 'tree-try-')), started = []
const venv = join(homedir(), '.venvs/mnemosyne/bin/python'), python = existsSync(venv) ? venv : 'python3'
const freePort = () => new Promise(r => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)) }) })
/** Everything started here works in the scratch folder, never on a real project. */
const run = (command, args, env = {}, cwd = root) => { const child = spawn(command, args, { cwd, env: { ...process.env, MNEMOSYNE_APP_DIR: work, ...env }, stdio: 'ignore' }); started.push(child); return child }
async function desktop() {
  const made = run(python, ['scripts/sample_archive.py', work])
  if (await new Promise(r => made.on('exit', r))) throw new Error('the invented family was not made')
  const api = await freePort(), web = await freePort()
  run(python, ['-m', 'uvicorn', 'backend.main:app', '--host', '127.0.0.1', '--port', `${api}`])
  run('node', ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', `${web}`, '--strictPort'], { MNEMOSYNE_BACKEND: `http://127.0.0.1:${api}` }, join(root, 'frontend'))
  const address = `http://127.0.0.1:${web}`
  for (let i = 0; i < 240; i++) { if (await fetch(`${address}/api/projects`).then(r => r.ok, () => false)) return address; await sleep(250) }
  throw new Error('the app does not start')
}

// ── What is in the tree ─────────────────────────────────────────────────────────────────────
const W = { more: 'Oldalágak: távolabbi rokonok is', less: 'Oldalágak: csak közelebbi rokonok', whole: 'Az egész fa', near: 'Csak a közeliek', fit: 'Visszaállítás', export: 'Exportálás', download: 'PNG letöltése' }
const ENGLISH = { whole: 'Whole tree', near: 'Close family only', fit: 'Reset' }
const BAR = '.tree-bar', CARD = '[data-node] > button[aria-pressed]', CHOSEN = '[data-node] > button[aria-pressed=true]'
const names = h => h.run(`[...document.querySelectorAll('${CARD}')].map(e => e.title.split('\\n')[0]).sort().join('|')`)
const values = h => h.run(`[...document.querySelectorAll('${BAR} [role=group] .tabular-nums')].map(e => +e.textContent).join()`)
const press = (h, text) => h.tap({ in: BAR, text })
const still = async h => { await h.page.idle(200); await sleep(150) }
/** Cards and tools as they lie on the screen. */
const lie = h => h.run(`(() => {
  const box = e => { const { left, right, top, bottom, width, height } = e.getBoundingClientRect(); return { left, right, top, bottom, width, height } }
  const bar = document.querySelector('${BAR}'), tools = bar.closest('[data-tools]'), view = box(tools.parentElement), b = box(bar)
  const cards = [...document.querySelectorAll('${CARD}')].map(box), foot = Math.min(...[...tools.firstElementChild.children].filter(e => e.getClientRects().length).map(e => box(e).top))
  return { bar: b, view, sticksOut: b.left < view.left - 1 || b.right > view.right + 1 || bar.scrollWidth > bar.clientWidth + 1,
    under: cards.filter(c => c.bottom > foot + 1).length, outside: cards.filter(c => c.left < view.left - 1 || c.right > view.right + 1 || c.top < view.top - 1).length }
})()`)
async function fitted(h, what) {
  const { sticksOut, under, outside } = await lie(h)
  check(!sticksOut, `${what}: the bar sticks out of the window`); check(!under && !outside, `${what}: ${under} under the tools, ${outside} outside the window`)
}
const picture = async (h, name) => { if (out) { await h.run('document.fonts.ready.then(() => 1)'); writeFileSync(join(out, `${name}.png`), await h.page.shot()) } }

/** Somebody with a first cousin. */
async function cousins(h) {
  const [people, relations] = await h.run(`Promise.all(['persons', 'relations'].map(w => performance.getEntriesByType('resource').map(e => e.name).find(n => new URL(n).pathname === '/api/' + w)).map(u => fetch(u).then(r => r.json())))`)
  const parents = id => relations.filter(r => r.type === 'parent' && r.person_b_id === id).map(r => r.person_a_id), children = id => relations.filter(r => r.type === 'parent' && r.person_a_id === id).map(r => r.person_b_id)
  for (const p of people) {
    const theirs = parents(p.id), aunts = theirs.flatMap(parents).flatMap(children).filter(a => !theirs.includes(a)), cousin = people.find(q => q.id === aunts.flatMap(children)[0])
    if (cousin?.first_name && !p.is_placeholder && p.first_name) return { person: p, cousin }
  }
  throw new Error('no cousins in the invented family')
}
const says = p => `(t => ${JSON.stringify([p.first_name, p.last_name].filter(Boolean))}.every(w => t.includes(w)))`
const has = (h, p) => h.run(`[...document.querySelectorAll('${CARD}')].some(e => ${says(p)}(e.title))`)

/** The same steps in the app and on the hub. */
async function tools(h, where) {
  await h.sees('[data-node]'); await still(h)
  check(await values(h) === '3,3,1', `it opens with ${await values(h)}`)
  const { person, cousin } = await cousins(h)
  if (!await h.run(`!!document.querySelector('.person-list:not([inert])')`)) await h.tap({ text: 'Személyek listája' })
  // Searching for somebody brings them into the picture, wherever they were.
  await h.type('.person-list input', person.first_name); await h.tap(`[data-person="${person.id}"]`)
  await h.until('the one searched for is not in the tree', `[...document.querySelectorAll('${CHOSEN}')].some(e => ${says(person)}(e.title))`); await still(h)
  check(!await has(h, cousin), 'the cousin is there already')
  const chosenAt = () => h.run(`(({ x, y }) => [x, y])(document.querySelector('${CHOSEN}').getBoundingClientRect())`), before = await chosenAt()
  await press(h, W.more); await still(h)
  check(await values(h) === '3,3,2' && await has(h, cousin), 'the side branches bring no cousin')
  const after = await chosenAt()
  check(Math.hypot(after[0] - before[0], after[1] - before[1]) < 2, `the chosen person jumps: ${before} to ${after}`)
  await picture(h, `${where}-cousin`)
  const near = await names(h)
  await press(h, W.whole); await still(h)
  check(await values(h) === '', 'the steppers stay beside the whole tree')
  check((await names(h)).split('|').length > near.split('|').length && await has(h, cousin), 'the whole tree has nobody more'); await fitted(h, 'the whole tree')
  check((await lie(h)).bar.height < 90, 'beside the list and the panel the bar takes three rows')
  check(!await h.run(`!!document.querySelector('.tree-spouses')`), 'a marriage can be chosen though all are there')
  await picture(h, `${where}-whole`)
  await press(h, W.near); await still(h)
  check(await values(h) === '3,3,2' && await names(h) === near, 'the way back is not as it was')
  // Whoever is not in the picture is still found by name.
  await press(h, W.less); await press(h, W.less); await still(h)
  check(await values(h) === '3,3,0' && await h.run(`document.querySelector('${BAR} [aria-label="${W.less}"]').disabled`), 'the side branches do not end at 0')
  check(!await has(h, cousin), 'the cousin stays without side branches')
  await h.type('.person-list input', cousin.first_name); await h.tap(`[data-person="${cousin.id}"]`)
  await h.until('somebody outside the picture is not found', `[...document.querySelectorAll('${CHOSEN}')].some(e => ${says(cousin)}(e.title))`)
}

/** Keeps what the page gives the browser to save. */
const CATCH = `window.saved = null; { const make = URL.createObjectURL; URL.createObjectURL = b => { if (b.type === 'image/png') window.saved = b; return make.call(URL, b) }; HTMLAnchorElement.prototype.click = function () {} }`
async function exported(h, name) {
  await h.run(CATCH); await press(h, W.export); await h.tap({ in: '.fixed', text: W.download })
  await h.until('no picture is made', '!!window.saved', 600)
  const size = await h.run(`createImageBitmap(window.saved).then(b => [b.width, b.height])`), said = await h.run(`[...document.querySelectorAll('.fixed .tabular-nums')].map(e => e.textContent.replace(/[^0-9×]/g, '')).find(t => t.includes('×'))`)
  check(size.join('×') === said, `the picture is ${size.join('×')}, the window said ${said}`)
  if (out) writeFileSync(join(out, `${name}.png`), Buffer.from(await h.run(`new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result.split(',')[1]); f.readAsDataURL(window.saved) })`), 'base64'))
  await h.escape()
}

/** Somebody private at the end of a branch is not on the picture, somebody between two others is a question mark. */
async function secrets(address) {
  const h = await visit(address, '/', null, 'private')
  const [people, relations] = await h.run(`Promise.all(['persons', 'relations'].map(w => fetch('/api/' + w).then(r => r.json())))`)
  const parents = id => relations.filter(r => r.type === 'parent' && r.person_b_id === id).map(r => r.person_a_id), children = id => relations.filter(r => r.type === 'parent' && r.person_a_id === id).map(r => r.person_b_id)
  // The parent through whom the person in the middle has grandparents, the other one has none.
  const middle = people.find(p => !p.is_private && parents(p.id).filter(q => parents(q).length).length === 1), between = middle && people.find(p => parents(middle.id).includes(p.id) && parents(p.id).length)
  const end = people.find(p => p.is_private && !children(p.id).length && parents(p.id).length)
  if (!between || !end) throw new Error('the invented family has nobody for this')
  const ok = await h.run(`fetch('/api/persons/${between.id}', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: '{"is_private":true}' }).then(r => String(r.status))`)
  check(ok === '200', `nobody can be made private: ${ok}`)
  // The tree opens on them, so no list lies over the tools.
  await h.run(`fetch('/api/projects').then(r => r.json()).then(all => fetch('/api/projects/' + encodeURIComponent(all.find(p => p.is_active).id), { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: '{"default_proband_id":${middle.id}}' })).then(r => r.status)`)
  for (const look of ['base', 'album', 'branches']) {
    await h.run(`localStorage.setItem('mnemosyne_look', '${look}')`); await h.reload(); await h.tap('[data-tab=genealogy]'); await h.sees('[data-node]')
    await press(h, W.whole); await still(h)
    check(await has(h, between), `${look}: somebody private is missing on the screen`)
    await h.run(`window.drawn = null; { const make = URL.createObjectURL; URL.createObjectURL = b => { if (b.type === 'image/svg+xml') window.drawn = b; return make.call(URL, b) } }`)
    await exported(h, `private-${look}`)
    const texts = await h.run(`window.drawn.text().then(t => [...new DOMParser().parseFromString(t, 'image/svg+xml').querySelectorAll('text')].map(e => e.textContent.trim()))`)
    check(texts.includes('?'), `${look}: no question mark between two others`)
    check(!texts.some(t => t.includes(end.first_name)), `${look}: ${end.first_name} is on the picture`)
    if (people.filter(p => p.first_name === between.first_name).length === 1) check(!texts.some(t => t.includes(between.first_name)), `${look}: ${between.first_name} is on the picture`)
  }
  errors(h, 'private')
}

const sized = (h, width, height) => h.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
/** Every style, dark and light, in both languages, at both widths. */
async function bars(h, where) {
  for (const look of ['base', 'album', 'branches']) for (const lang of ['hu', 'en']) for (const mode of lang === 'hu' ? ['dark', 'light'] : ['light']) {
    const T = lang === 'hu' ? W : ENGLISH
    await h.run(`for (const [k, v] of Object.entries({ look: '${look}', mode: '${mode}', lang: '${lang}' })) localStorage.setItem('mnemosyne_' + k, v)`)
    await h.reload(); if (where === 'app') await h.tap('[data-tab=genealogy]')
    await h.sees('[data-node]')
    for (const width of [1440, 1024]) {
      const what = `${look} ${mode} ${lang} ${width}`
      try {
        await sized(h, width, width === 1440 ? 900 : 768); await still(h); await press(h, T.fit); await still(h)
        const { bar, view } = await lie(h); console.log(`  ${where} ${what}: the bar is ${Math.round(bar.width)} × ${Math.round(bar.height)} in ${Math.round(view.width)}`)
        await picture(h, `${where}-bar-${look}-${mode}-${lang}-${width}`)
        await fitted(h, what); check(bar.height < 90, `${what}: the bar is ${Math.round(bar.height)} px high`)
        await press(h, T.whole); await still(h); await fitted(h, `${what}, whole`); await press(h, T.near)
      } catch (e) { fail(where, e.message) }
    }
  }
}

// ── A thousand people ───────────────────────────────────────────────────────────────────────
/** The page gets this family instead of the one of the server: ten generations, three children each, thinned out. */
const LARGE = `{ const real = window.fetch; let made
  const make = (like, relation) => {
    const people = [], relations = [], link = (type, a, b) => relations.push({ ...relation, id: relations.length + 1, type, person_a_id: a, person_b_id: b })
    const add = gen => { const id = people.length + 1; people.push({ ...like, id, first_name: 'Próba', last_name: 'Nemzedék ' + gen, name: 'Nemzedék ' + gen + ' Próba', nickname: null, birth_year: 1700 + gen * 28, death_year: null, thumbnail_face_id: null, face_count: 0, is_private: false, sex: id % 2 ? 'M' : 'F' }); return id }
    let row = [add(0)]
    for (let gen = 0; gen < 9; gen++) {
      const next = []
      for (const id of row) { if (next.length > 150) break; const mate = add(gen); link('spouse', id, mate); for (let c = 0; c < 3; c++) { const child = add(gen + 1); link('parent', id, child); link('parent', mate, child); next.push(child) } }
      row = next
    }
    return { people, relations, last: row[Math.floor(row.length / 3)] } }
  window.fetch = async (url, init) => {
    const path = new URL(url?.url ?? url, location.href).pathname
    if (path !== '/api/persons' && path !== '/api/relations') return real(url, init)
    made ??= Promise.all([real('/api/persons').then(r => r.json()), real('/api/relations').then(r => r.json())]).then(([p, r]) => { const m = make(p.find(q => !q.is_placeholder), r[0]); window.lastOne = m.last; return m })
    const m = await made; return new Response(JSON.stringify(path === '/api/persons' ? m.people : m.relations), { headers: { 'Content-Type': 'application/json' } }) } }`
async function large(address) {
  const h = await visit(address, '/', null, 'large')
  await h.send('Page.addScriptToEvaluateOnNewDocument', { source: LARGE }); await h.reload()
  await h.tap('[data-tab=genealogy]'); await h.until('nobody is there', `!!window.lastOne && !!document.querySelector('[data-person="' + window.lastOne + '"]')`)
  await h.run(`document.querySelector('[data-person="' + window.lastOne + '"]').click()`); await sleep(500)
  const began = Date.now(); await press(h, W.whole); await h.until('the whole tree does not come', `document.querySelectorAll('${CARD}').length > 800`)
  console.log(`  large: ${(await names(h)).split('|').length} people after ${Date.now() - began} ms`); await still(h); await picture(h, 'large-whole'); await fitted(h, 'a thousand people')
  const pin = await h.run(`document.querySelector('[data-pin]').getBoundingClientRect().width`)
  check(pin > 20 && pin < 40, `the pin is ${pin} px`)
  // The wheel over the person in the middle leaves them there, until the name can be read. The mouse stands
  // on whole pixels and aims again before every turn, as a hand does.
  const card = `document.querySelector('${CHOSEN}')`, turns = []; let slipped = 0
  const middle = () => h.run(`(r => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 }))(${card}.getBoundingClientRect())`)
  for (let i = 0, at = await middle(); i < 34; i++) {
    const t = Date.now(); await h.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: Math.round(at.x), y: Math.round(at.y), deltaX: 0, deltaY: -100 }); await h.run('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(1))))'); turns.push(Date.now() - t)
    const now = await middle(); slipped = Math.max(slipped, Math.hypot(now.x - at.x, now.y - at.y)); at = now
  }
  await sleep(200); turns.sort((a, b) => a - b)
  console.log(`  large: a turn of the wheel takes ${turns[17]} ms, at most ${turns.at(-1)} ms`)
  const now = await h.run(`(e => { const r = e.getBoundingClientRect(), sizes = [...e.querySelectorAll('span')].filter(s => !s.children.length && s.textContent.includes('Próba')).map(s => parseFloat(getComputedStyle(s).fontSize)); return { name: Math.max(...sizes) * r.width / e.offsetWidth } })(${card})`)
  check(slipped < 2, `the wheel loses what is under it by ${slipped} px`); check(now.name >= 11, `names are ${now.name} px after zooming in`)
  await press(h, W.fit); await still(h); await h.tap(`${BAR} button[title="Vissza 100%-ra"]`); await still(h)
  const { view } = await lie(h), full = await h.run(`(r => ({ x: r.x, y: r.y, right: r.right }))(${card}.getBoundingClientRect())`)
  check(full.x > view.left && full.right < view.right && full.y > view.top, 'at 100% the person in the middle is out of sight')
  await picture(h, 'large-100')
  await h.run(CATCH); await press(h, W.export); await h.tap({ in: '.fixed', text: W.download })
  await h.until('a picture that is too large is not refused', `[...document.querySelectorAll('.fixed')].some(e => e.textContent.includes('Ekkora képet a böngésző nem tud elkészíteni'))`, 400)
  check(await h.run('window.saved === null'), 'a file is saved though it is refused'); await picture(h, 'large-refused')
}

// ── The run ─────────────────────────────────────────────────────────────────────────────────
const wanted = name => !only || only.includes(name)
const part = async (name, does) => { const t = Date.now(); try { await does(); console.log(`${name}: ${Math.round((Date.now() - t) / 1000)} s`) } catch (e) { fail(name, e.message) } }
const inApp = async address => { const h = await visit(address, '/', null, 'app'); await h.tap('[data-tab=genealogy]'); return h }
const onHub = async sample => { const h = await enter(sample, 'viewer'); await h.go('#/tree'); return h }
const errors = (h, where) => { for (const p of h.page.problems) if (!/\/api\/session|fonts\.g/.test(p)) fail(where, `console: ${p.slice(0, 200)}`) }
try {
  await ready
  await Promise.all([
    (async () => {
      if (!['app', 'bar', 'large', 'private'].some(wanted)) return
      const address = await desktop()
      await Promise.all([
        wanted('app') && part('app', async () => { const h = await inApp(address); await tools(h, 'app'); await press(h, W.whole); await still(h); await exported(h, 'app-png'); errors(h, 'app') }),
        wanted('large') && part('large', () => large(address)),
        wanted('bar') && part('app, bar', async () => bars(await inApp(address), 'app')),
      ])
      // After the others: it changes the family they look at.
      if (wanted('private')) await part('private', () => secrets(address))
    })().catch(e => fail('app', e.message)),
    (async () => {
      if (!['hub', 'bar'].some(wanted)) return
      const sample = await hub('tree')
      await Promise.all([
        wanted('hub') && part('hub', async () => { const h = await onHub(sample); await tools(h, 'hub'); errors(h, 'hub') }),
        wanted('bar') && part('hub, bar', async () => bars(await onHub(sample), 'hub')),
      ])
    })().catch(e => fail('hub', e.message)),
  ])
} finally {
  await stop()
  for (const c of started) if (c.exitCode === null && !c.signalCode) { const gone = new Promise(r => c.on('exit', r)); c.kill('SIGTERM'); await gone }
  rmSync(work, { recursive: true, force: true })
}
console.log(failures.length ? `${failures.length} failed` : 'ok')
process.exit(failures.length ? 1 : 0)
