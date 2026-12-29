// Photos, events and sending on a phone, against a real hub with the invented family: every step
// with fingers at 390 × 844, as a viewer, an editor, an administrator and a guest, with a connection
// that is cut while photos are being sent. Then 2000 photos are scrolled through several times:
// what the page holds must not grow, and Chrome must be able to give back the memory of the rest.
//
//   cd frontend && npm run build:hub && cd .. && node scripts/browser/hub_photos.mjs [--out <folder> for pictures] [--only viewer,editor,admin,guest,many]
//
// Its hubs take free ports and are stopped at the end.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sleep } from './chrome.mjs'
import { hands } from './hub_hands.mjs'

const opt = name => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? undefined : process.argv[i + 1] }
const out = opt('out'), only = opt('only')?.split(',')
if (out) mkdirSync(out, { recursive: true })
const failures = [], steps = new Map(), files = mkdtempSync(join(tmpdir(), 'hub-photos-'))
const fail = (where, what) => { failures.push(`${where}: ${what}`); console.log(`  ✗ ${where}: ${what}`) }
const { hub, visit, stop, checkPages, pages, ready } = hands({ fail, out })
/** A browser of its own, so that its memory is that of one page. */
let alone
const PHONE = { width: 390, height: 844 }, { width, height } = PHONE, MID = [width / 2, 300]
const MANY = 2000, MOST_PICTURES = 120
const check = (ok, what) => { if (!ok) throw new Error(what) }

async function enter(sample, role, open = visit) {
  const h = await open(sample.address, role === 'viewer' ? sample.viewerLink : '/', PHONE, role)
  h.expect('/api/session')
  if (role === 'viewer') await h.tap('button'); else await h.signIn(sample[role], sample.password)
  await h.sees({ text: 'Szia, ' })
  h.get = path => h.run(`fetch('/api${path}').then(r => r.json())`)
  h.step = what => steps.set(role, what)
  return h
}
/** A photo nobody else has, large enough to be cut in the middle. */
async function drawn(h, name, i) {
  const base64 = await h.run(`(async () => {
    const c = document.createElement('canvas'); c.width = 1500; c.height = ${i % 2 ? 1000 : 1900}; const g = c.getContext('2d'), sky = g.createLinearGradient(0, 0, 0, c.height)
    sky.addColorStop(0, 'hsl(${200 + i * 40} 45% 72%)'); sky.addColorStop(1, 'hsl(${40 + i * 30} 55% 78%)'); g.fillStyle = sky; g.fillRect(0, 0, c.width, c.height)
    for (let k = 0; k < 4; k++) { g.fillStyle = 'hsl(${100 + i * 25} 30% ' + (52 - k * 9) + '%)'; g.beginPath(); g.moveTo(0, c.height); for (let x = 0; x <= c.width; x += 20) g.lineTo(x, c.height * (0.5 + k * 0.12) + Math.sin(x / (170 + k * 40) + ${i} + k) * 70); g.lineTo(c.width, c.height); g.fill() }
    const d = g.getImageData(0, 0, c.width, c.height); for (let k = 0; k < d.data.length; k += 4) { const n = (Math.random() - 0.5) * 34; d.data[k] += n; d.data[k + 1] += n; d.data[k + 2] += n } g.putImageData(d, 0, 0)
    return c.toDataURL('image/jpeg', 0.93).split(',')[1] })()`)
  const path = join(files, `${name}-${i + 1}.jpg`)
  writeFileSync(path, Buffer.from(base64, 'base64'))
  return path
}

async function choose(h, paths) {
  const { root } = await h.send('DOM.getDocument'), { nodeId } = await h.send('DOM.querySelector', { nodeId: root.nodeId, selector: 'input[type=file]' })
  await h.send('DOM.setFileInputFiles', { nodeId, files: paths })
}
const net = (h, offline, upload = -1) => h.send('Network.emulateNetworkConditions', { offline, latency: 0, downloadThroughput: -1, uploadThroughput: upload })
const states = h => h.run(`[...document.querySelectorAll('[data-sending]')].map(e => e.dataset.sending)`)

/** Chooses, sends, loses the connection in the middle of the second photo, and gets it back. */
async function send(h, name, { note, meanwhile } = {}) {
  const made = []; for (let i = 0; i < 4; i++) made.push(await drawn(h, name, i))
  const bad = join(files, `${name}-text.jpg`); writeFileSync(bad, `this is no photo, ${name}`)
  await choose(h, [...made, bad]); await h.sees('[data-sending=chosen]')
  await h.until('the chosen photos have no pictures', `document.querySelectorAll('[data-sending] img').length === 4`)
  check((await states(h)).length === 5, 'not all that was chosen is there'); await h.see('chosen')
  await h.tap({ text: `Kiveszem: ${name}-4.jpg` }); await h.until('a photo cannot be taken out', `document.querySelectorAll('[data-sending]').length === 4`)
  if (note) await h.type('textarea[name=note]', note); else check(!await h.run(`!!document.querySelector('textarea[name=note]')`), 'a note is asked for that nobody would keep')
  await net(h, false, 700_000)
  await h.tap({ text: '4 kép küldése' })
  await h.until('the first photo does not arrive', `document.querySelectorAll('[data-sending=sent]').length >= 1 && !!document.querySelector('[data-sending=sending]')`, 400)
  h.expect('ERR_INTERNET_DISCONNECTED', 'ERR_NETWORK_CHANGED', 'status of 415')
  await sleep(250); await net(h, true); await h.sees('[data-sending=retrying]'); await h.sees({ text: 'Megszakadt a kapcsolat' }); await h.see('cut')
  const arrived = (await states(h)).filter(s => s === 'sent').length
  await sleep(2500); check((await states(h)).filter(s => s === 'sent').length === arrived, 'photos arrive without a connection')
  if (meanwhile) await meanwhile()
  await net(h, false)
  await h.until('it does not go on by itself when the connection is back', `document.querySelectorAll('[data-sending=sent]').length === 3`, 800)
  await h.sees('[data-sending=failed]'); await h.sees({ text: 'nem fénykép' })
  check(!await h.run(`[...document.querySelectorAll('button')].some(b => b.textContent === 'Újra küldöm')`), 'what is no photo can be sent again')
  await h.see('not-a-photo', { shot: false }); await h.tap({ text: `Kiveszem: ${name}-text.jpg` })
}

// ── A member ────────────────────────────────────────────────────────────────────────────────
async function journey(sample, role) {
  const h = await enter(sample, role), { step } = h, viewer = role === 'viewer'
  const { photos } = await h.get('/photos'), about = []
  for (const p of photos) about.push(await h.get(`/photos/${p.id}`))
  const hash = () => h.run('location.hash')

  step('all photos'); await h.tap('nav a[href="#/photos"]'); await h.sees('main [data-photo]')
  await h.sees({ text: `${photos.length} fénykép` }); await h.see('photos')
  const main = `document.querySelector('main')`, top = () => h.run(`${main}.scrollTop`)
  const years = [...new Set(photos.map(p => p.date?.slice(0, 4) ?? 'Dátum nélkül'))]
  step('the scale'); const line = await h.run(`(() => { const r = document.querySelector('.years-line').getBoundingClientRect(); return { x: r.x + r.width / 2, top: r.top, high: r.height } })()`)
  const at = i => [line.x, line.top + line.high * (i + 0.5) / years.length], near = (years.length >> 1), here = () => h.run(`document.querySelector('.years-now').textContent`)
  await h.drag(at(0), at(near)); await sleep(400)
  check(await here() === years[near], `the scale says ${await here()} for ${years[near]}`); check(await top() > 200, 'the scale does not lead the page')
  await h.sees('main [data-photo] img')
  await h.drag(at(near), at(0)); await sleep(400); check(await top() === 0, 'the scale does not lead back to the newest')
  await h.flick([150, 600], [150, 200]); await sleep(700); check(await top() > 100, 'the page does not scroll under a finger')

  step('a photo'); const known = about.find(a => a.faces.filter(f => f.person && !f.person.is_placeholder).length > 1), number = known.photo.id
  await h.run(`${main}.scrollTop = 0`); await h.go(`#/photos?photo=${number}&list=all`); await h.sees('.photo-stage')
  const count = () => h.run(`document.querySelector('[role=dialog] [aria-live]')?.textContent`), first = photos.findIndex(p => p.id === number) + 1
  await h.until('the photo has no place in the row', `document.querySelector('[role=dialog] [aria-live]')?.textContent === '${first} / ${photos.length}'`); await h.see('photo')
  const forward = first < photos.length, there = `${forward ? first + 1 : first - 1} / ${photos.length}`
  await h.flick([forward ? 330 : 60, 300], [forward ? 60 : 330, 300], 120); await sleep(400); check(await count() === there, `a swipe leads to ${await count()} and not to ${there}`)
  await h.flick([forward ? 60 : 330, 300], [forward ? 330 : 60, 300], 120); await sleep(400); check(await count() === `${first} / ${photos.length}`, 'a swipe back does not lead back')
  await h.fingers([[[MID[0] - 30, MID[1]], [MID[0] - 130, MID[1]]], [[MID[0] + 30, MID[1]], [MID[0] + 130, MID[1]]]], 300); await h.sees('.photo-stage[data-zoomed]')
  await h.fingers([[[MID[0] - 140, MID[1]], [MID[0] - 20, MID[1]]], [[MID[0] + 140, MID[1]], [MID[0] + 20, MID[1]]]], 300); await sleep(300); await h.gone('.photo-stage[data-zoomed]')
  step('names'); await h.tap({ in: '[role=dialog]', text: 'Nevek' }); await h.sees('.photo-face')
  check(await h.run(`document.querySelectorAll('.photo-face').length`) === known.faces.length, 'not every face is marked'); await h.see('names')
  const face = known.faces.find(f => f.person && !f.person.is_placeholder)
  await h.tap(`[data-face="${face.id}"]`); await h.sees({ text: 'Élete' }); check(await hash() === `#/person/${face.person.id}`, `a face leads to ${await hash()}`)
  await h.back(); await h.sees('.photo-stage'); await h.back(); await h.gone('.photo-stage')

  step('who is this'); const nameless = about.find(a => a.faces.some(f => !f.person)); check(nameless, 'every face of the sample has a name')
  const unknown = nameless.faces.find(f => !f.person)
  await h.go(`#/photos?photo=${nameless.photo.id}&list=all`); await h.tap({ in: '[role=dialog]', text: 'Nevek' }); await h.tap(`[data-face="${unknown.id}"]`)
  await h.sees({ text: 'Ki ez?' }); await h.type('.sheet input[type=search]', 'gabor peldahazy'); await h.sees('.sheet [data-person]'); await h.see('who')
  await h.tap('.sheet [data-person]'); await h.sees({ text: 'Ő az?' }); await h.see('who-sure', { shot: false })
  await h.tap({ text: viewer ? 'Igen, küldés' : 'Igen, ő az' }); await h.sees({ text: viewer ? 'Köszönjük, megérkezett' : role === 'editor' ? 'A vázlatodba került' : 'Bekerült a fába' }); await h.gone('.sheet')
  const now = await h.get(`/photos/${nameless.photo.id}`).catch(() => null), named = now?.faces?.find(f => JSON.stringify(f.box) === JSON.stringify(unknown.box))?.person
  check(viewer ? !named : named, viewer ? 'a name is there without a review' : `the face has no name in the tree: ${JSON.stringify(now).slice(0, 200)}`)
  if (viewer) await h.sees({ text: 'Már megnevezted' })
  await h.back(); await h.gone('.photo-stage')

  step('events'); await h.tap('nav a[href="#/events"]').catch(() => h.go('#/events')); await h.sees('main section h2'); await h.see('events')
  const { events } = await h.get('/timeline'), full = []
  for (const e of events) full.push(await h.get(`/timeline/${e.id}`))
  const one = full.find(e => e.photos.length > 1 && e.people.length) ?? full.find(e => e.photos.length)
  await h.tap(`main a[href="#/event/${one.event.id}"]`); await h.sees({ in: 'main', text: one.event.title }); await h.see('event')
  await h.tap('main [data-photo]'); await h.sees('.photo-stage'); check(await count() === `1 / ${one.photos.length}`, `the photos of an event: ${await count()}`)
  await h.back(); await h.gone('.photo-stage')
  if (one.people.length) { await h.tap('main [data-person]'); await h.sees({ text: 'Élete' }); await h.back() }

  if (viewer) {
    step('a story'); const id = face.person.id
    await h.go(`#/person/${id}`); await h.tap({ text: 'Tudok valamit' }); await h.sees('#give')
    await h.tap({ text: 'Küldés' }); await h.sees({ text: 'Előbb írj ide valamit.' })
    await h.type('textarea[name=story]', 'Minden nyáron ő sütötte a lángost.'); await h.see('story')
    await h.back(); await h.gone('.sheet')
    const metrics = w => h.send('Emulation.setDeviceMetricsOverride', { width: w, height, deviceScaleFactor: 2, mobile: true })
    await metrics(360); await h.see('person-360', { shot: false }); await metrics(width); await h.tap({ text: 'Tudok valamit' })
    check(await h.run(`document.querySelector('textarea[name=story]').value`) === 'Minden nyáron ő sütötte a lángost.', 'what was written is lost when the sheet closes')
    h.expect('ERR_INTERNET_DISCONNECTED'); await net(h, true); await h.tap({ text: 'Küldés' }); await h.sees({ text: 'Nem sikerült elküldeni.' }); await net(h, false)
    await h.tap({ text: 'Küldés' }); await h.sees({ text: 'Köszönjük, megérkezett' }); await h.gone('#give')
    step('a correction'); await h.go(`#/photos?photo=${number}&list=all`); await h.tap({ text: 'Tudok valamit' }); await h.tap({ in: '.sheet', text: 'Javítás' })
    await h.run(`(() => { const s = document.querySelector('select[name=field]'); s.value = 'date'; s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
    await h.type('input[name=value]', '1987. 6. 5.'); await h.see('correction', { shot: false }); await h.tap({ in: '.sheet', text: 'Küldés' }); await h.sees({ text: 'Köszönjük, megérkezett' }); await h.gone('#give')
    await h.back()
    check((await h.get(`/photos/${number}`)).photo.date === known.photo.date, 'a correction counts without a review')
  } else check(!await h.run(`[...document.querySelectorAll('button')].some(b => b.textContent.includes('Tudok valamit'))`), 'who can edit is asked to suggest')

  step('send'); await h.go('#/photos'); await h.tap('main a[href="#/send"]'); await h.sees({ text: 'Fényképek kiválasztása' }); await h.see('send', { shot: false })
  await send(h, role, { note: viewer && 'A kerti ünnep', meanwhile: async () => { await h.tap('nav a[href="#/"], nav a[href="#/home"]'); await h.sees({ text: 'Fényképek küldése' }); await h.go('#/send'); await h.sees('[data-sending]') } })
  await h.sees({ text: viewer ? 'Köszönjük!' : role === 'editor' ? 'Még egy lépés van hátra' : 'Minden elment' }); await h.see('done')
  const after = (await h.get('/photos')).photos.length
  check(after === photos.length + (viewer ? 0 : 3), `there are ${after} photos after 3 were sent to ${photos.length}`)
  if (!viewer) { await h.tap({ text: 'Megnézem a fotókat' }); await h.sees({ text: `${after} fénykép` }) }
}

/** What the viewer and the guest sent waits, each once, and only the administrator hears of it. */
async function reviewed(sample) {
  const h = await visit(sample.address, '/', PHONE, 'waiting'); h.expect('/api/session')
  await h.signIn(sample.admin, sample.password); await h.sees({ text: 'Szia, ' })
  const { items } = await h.run(`fetch('/api/review').then(r => r.json())`), told = []
  for (const i of items) told.push(JSON.stringify(i))
  const times = text => told.filter(t => t.includes(text)).length
  for (const [text, n] of [['Minden nyáron ő sütötte a lángost.', 1], ['1987-06-05', 1], ['identify', 1], ...['viewer', 'guest'].flatMap(w => [1, 2, 3].map(k => [`${w}-${k}.jpg`, 1])), ['viewer-4.jpg', 0], ['Vendég Vera', 1]])
    if (n ? times(text) < 1 : times(text)) fail('waiting', `“${text}” ${times(text)} times in the review`)
  for (const w of ['viewer', 'guest']) for (const k of [1, 2, 3]) { const seen = told.filter(t => t.includes(`${w}-${k}.jpg`)).length; if (seen > 1) fail('waiting', `${w}-${k}.jpg is there ${seen} times`) }
}

async function guest(sample) {
  const h = await visit(sample.address, sample.eventLink.replace(sample.address, ''), PHONE, 'guest'); h.step = what => steps.set('guest', what)
  h.step('the page'); await h.tap('button'); await h.sees({ text: 'Családi találkozó' }); await h.see('page')
  await h.tap({ text: 'Fényképek kiválasztása' }); await h.sees({ text: 'Előbb írd be a nevedet' })
  await h.type('input[name=guest]', 'Vendég Vera')
  h.step('nothing else'); h.expect('/api/')
  const answers = await h.run(`Promise.all(['photos', 'timeline', 'tree', 'people/1', 'photos/1', 'home', 'review'].map(p => fetch('/api/' + p).then(r => r.text().then(() => r.status))))`)
  check(answers.every(s => s === 401 || s === 403), `the hub answers a guest: ${answers}`); check(!await h.run(`!!document.querySelector('nav')`), 'a guest sees the pages of the family')
  h.step('send'); await send(h, 'guest', { note: 'A tortaszelés' })
  await h.sees({ text: 'Köszönjük, Vendég Vera!' }); await h.see('done'); await h.tap({ text: 'Küldök még' }); await h.sees({ text: 'Fényképek kiválasztása' })
}

// ── Many photos ─────────────────────────────────────────────────────────────────────────────
/** What the pages of the browser with this number take, with everything they have decoded, in MB. Only Linux tells. */
function memoryOf(browser) {
  const parent = new Map(), pages = []
  for (const pid of readdirSync('/proc').filter(n => /^\d+$/.test(n))) try {
    parent.set(pid, readFileSync(`/proc/${pid}/stat`, 'utf8').replace(/^.*\) /s, '').split(' ')[1])
    if (readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes('--type=renderer')) pages.push(pid)
  } catch { /* it has just ended */ }
  const mine = pid => { for (; pid && pid !== '1'; pid = parent.get(pid)) if (pid === String(browser)) return true; return false }
  return pages.filter(mine).reduce((sum, pid) => sum + Number(readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8').match(/^Pss:\s+(\d+)/m)[1]) / 1024, 0)
}
async function many(sample) {
  const own = () => readFileSync(`/proc/${process.pid}/task/${process.pid}/children`, 'utf8').trim().split(' '), before = own()
  alone = hands({ fail, out }); await alone.ready
  const browser = own().find(pid => !before.includes(pid)), h = await enter(sample, 'admin', alone.visit); await h.tap('nav a[href="#/photos"]'); await h.sees({ text: `${MANY} fénykép` }); await h.see('many')
  await h.send('Performance.enable')
  const long = await h.run(`document.querySelector('main').scrollHeight`), passes = []; let most = 0
  for (let pass = 0; pass < 5; pass++) {
    // A finger that throws and throws again: every screen of the page comes by and rests a moment.
    const stops = 40, seen = await h.run(`(async () => { const m = document.querySelector('main'); let most = 0
      for (let i = 0; i <= ${stops}; i++) { m.scrollTop = (${pass} % 2 ? ${stops} - i : i) / ${stops} * (m.scrollHeight - m.clientHeight); await new Promise(r => setTimeout(r, 190)); most = Math.max(most, m.querySelectorAll('img').length) }
      return most })()`)
    most = Math.max(most, seen); await h.page.idle(200)
    await h.send('HeapProfiler.collectGarbage')
    const { metrics } = await h.send('Performance.getMetrics'), of = name => metrics.find(m => m.name === name).value
    passes.push({ heap: of('JSHeapUsedSize') / 2 ** 20, nodes: of('Nodes'), memory: memoryOf(browser) })
  }
  const text = passes.map(p => `${p.heap.toFixed(1)}/${p.memory.toFixed(0)} MB/${p.nodes}`).join(', ')
  console.log(`  ${MANY} photos, ${long} px long, at most ${most} pictures in the page; heap, memory of the page and nodes after each pass: ${text}`)
  check(most > 5 && most <= MOST_PICTURES, `${most} pictures are in the page at once`)
  // Chrome keeps pictures it has drawn for as long as it has room. What it cannot give back is what the page holds on to.
  await h.send('Memory.simulatePressureNotification', { level: 'critical' }); await sleep(1500)
  const kept = memoryOf(browser), highest = Math.max(...passes.map(p => p.memory)), [first, second, , , last] = passes
  console.log(`  memory of the page when Chrome has to make room: ${kept.toFixed(0)} MB, at its highest ${highest.toFixed(0)} MB`)
  check(kept < first.memory * 1.25 + 40, `after five passes ${kept.toFixed(0)} MB cannot be given back, after one it had ${first.memory.toFixed(0)}`)
  check(highest < 1000, `${highest.toFixed(0)} MB are too much`)
  check(last.heap < second.heap * 1.15 + 1 && last.nodes < second.nodes * 1.15 + 200, `it goes on growing: ${text}`)
  await h.run(`document.querySelector('main').scrollTop = 40000`); await h.until('no pictures where it stopped', `[...document.querySelectorAll('main [data-photo] img')].filter(i => { const r = i.getBoundingClientRect(); return i.complete && i.naturalWidth && r.top < 700 && r.bottom > 0 }).length > 6`)
}

const began = Date.now()
const attempt = async (name, work) => {
  const at = Date.now(), before = pages.length
  try { await work(); console.log(`  ✓ ${name} (${((Date.now() - at) / 1000).toFixed(0)} s)`) } catch (e) {
    fail(name, `${steps.get(name) ?? ''}: ${e.message}`)
    if (out) for (const { page, where } of pages.slice(before).filter(p => p.where.startsWith(name))) writeFileSync(join(out, `FAILED-${where.replaceAll(' ', '-')}.png`), await page.shot().catch(() => ''))
  }
}
try {
  const wants = name => !only || only.includes(name)
  // What an administrator adds is in everybody's tree at once, so they have a hub of their own.
  const shared = ['viewer', 'editor', 'guest'].some(wants) && hub('shared'), own = wants('admin') && hub('own'), large = wants('many') && hub('many', '--photos', String(MANY))
  await Promise.all([ready, shared, own, large])
  await Promise.all([
    ...['viewer', 'editor'].filter(wants).map(role => attempt(role, async () => journey(await shared, role))),
    wants('admin') && attempt('admin', async () => journey(await own, 'admin')), wants('guest') && attempt('guest', async () => guest(await shared)), wants('many') && attempt('many', async () => many(await large)),
  ])
  if (wants('viewer') && wants('guest')) await attempt('waiting', async () => reviewed(await shared))
  checkPages(); alone?.checkPages()
} catch (e) { fail('start', e.message) } finally { await Promise.all([stop(), alone?.stop()]); rmSync(files, { recursive: true, force: true }) }
console.log(failures.length ? `FAILED: ${failures.length}` : `OK (${((Date.now() - began) / 1000).toFixed(0)} s)`)
process.exit(failures.length ? 1 : 0)
