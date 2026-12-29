// Photos a phone takes back after they were chosen, against a real hub, as guest, viewer and editor at 390 × 844:
// files that can never be read, not in the first second, or only for a moment, and files that really change on the
// disk. What cannot be read says so at once and is chosen again, in both ways. Then 30 large photos at once,
// and the two forms for documents on a computer.
//
//   cd frontend && npm run build:hub && cd .. && node scripts/browser/hub_unreadable.mjs [--out <folder> for pictures] [--only guest,viewer,editor,documents]
//
// Chrome refuses a file whose time of change has moved since it was chosen, with the NotReadableError of the phone.
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sleep } from './chrome.mjs'
import { hands } from './hub_hands.mjs'

const opt = name => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? undefined : process.argv[i + 1] }
const out = opt('out'), only = opt('only')?.split(',')
if (out) mkdirSync(out, { recursive: true })
const failures = [], files = mkdtempSync(join(tmpdir(), 'hub-unreadable-'))
const fail = (where, what) => { failures.push(`${where}: ${what}`); console.log(`  ✗ ${where}: ${what}`) }
const { hub, visit, stop, checkPages, pages, ready } = hands({ fail, out })
const check = (ok, what) => { if (!ok) throw new Error(what) }
const MANY = 30, PHONE = { width: 390, height: 844 }

/** In the page: `unreadable(ms)` says for the chosen file, and not for a copy of it, whether it can be read so long after choosing. */
const TAKE_BACK = `(() => {
  const chosen = new WeakMap(), no = () => new DOMException('The requested file could not be read', 'NotReadableError')
  window.unreadable = () => false
  addEventListener('change', e => { for (const f of e.target.files ?? []) chosen.set(f, { at: performance.now(), rule: window.unreadable }) }, true)
  const lost = f => { const c = chosen.get(f); return !!c && c.rule(performance.now() - c.at) }
  for (const name of ['arrayBuffer', 'text']) { const real = Blob.prototype[name]; Blob.prototype[name] = function () { return lost(this) ? Promise.reject(no()) : real.call(this) } }
  const { stream, slice } = Blob.prototype, { send } = XMLHttpRequest.prototype, bitmap = window.createImageBitmap
  Blob.prototype.stream = function () { return lost(this) ? new ReadableStream({ start: c => c.error(no()) }) : stream.call(this) }
  Blob.prototype.slice = function (...a) { const part = slice.apply(this, a); if (chosen.has(this)) chosen.set(part, chosen.get(this)); return part }
  XMLHttpRequest.prototype.send = function (body) { if (lost(body)) setTimeout(() => this.onerror?.()); else send.call(this, body) }
  window.createImageBitmap = (f, ...a) => lost(f) ? Promise.reject(no()) : bitmap(f, ...a)
  // Which way of choosing a button opens; the window of the system itself stays shut.
  const { click } = HTMLInputElement.prototype
  HTMLInputElement.prototype.click = function () { if (this.type !== 'file') return click.call(this); document.querySelectorAll('[data-opened]').forEach(i => i.removeAttribute('data-opened')); this.setAttribute('data-opened', this.accept || 'any') }
})()`

async function put(h, paths) {
  const { root } = await h.send('DOM.getDocument'), { nodeId } = await h.send('DOM.querySelector', { nodeId: root.nodeId, selector: '[data-opened]' })
  check(nodeId, 'no way of choosing was opened')
  await h.send('DOM.setFileInputFiles', { nodeId, files: paths })
}
const way = h => h.run(`document.querySelector('[data-opened]')?.dataset.opened`)
const count = (h, state) => h.run(`document.querySelectorAll('[data-sending${state ? `=${state}` : ''}]').length`)
const rule = (h, js) => h.run(`void (window.unreadable = ${js})`)
/** The same picture under another name and with other bytes: its number stands in a comment. */
let shot
function photo(name) {
  const path = join(files, name), note = Buffer.from(name)
  writeFileSync(path, Buffer.concat([shot.subarray(0, 2), Buffer.from([0xff, 0xfe, 0, note.length + 2]), note, shot.subarray(2)]))
  return path
}
const touch = (paths, ahead = 60) => { const at = new Date(Date.now() + ahead * 1000); for (const p of paths) utimesSync(p, at, at) }

async function journey(sample, role) {
  const h = await visit(sample.address, role === 'guest' ? sample.eventLink.replace(sample.address, '') : role === 'viewer' ? sample.viewerLink : '/', PHONE, role)
  h.expect('/api/session')
  if (role === 'editor') await h.signIn(sample.editor, sample.password); else await h.tap('button')
  if (role === 'guest') { await h.sees({ text: 'Családi találkozó' }); await h.type('input[name=guest]', 'Vendég Vera') }
  else { await h.sees({ text: 'Szia, ' }); await h.go('#/send') }
  await h.run(TAKE_BACK)
  const photos = () => h.run(`fetch('/api/photos').then(r => r.json()).then(a => a.photos.length)`), before = role === 'editor' && await photos()
  const choose = { text: 'Fényképek kiválasztása' }, name = n => `${role}-${n}.jpg`, tile = n => ({ text: `Újra kiválasztom: ${name(n)}` })
  const sent = n => h.until(`not ${n} have arrived`, `document.querySelectorAll('[data-sending=sent]').length === ${n}`, 1200)

  // Never: it says so at once, on the photo, and the others can go.
  const [never, fine] = [photo(name('never')), photo(name('fine'))]
  await h.tap(choose); check(await way(h) === 'image/*', `the first way asks for ${await way(h)}`)
  await rule(h, '() => true'); await put(h, [never]); await h.sees(tile('never')); await h.sees({ text: 'Egy képet nem sikerült beolvasni.' }); await h.see('never-alone')
  await h.tap({ text: 'További fényképek' }); await rule(h, '() => false'); await put(h, [fine]); await h.sees('[data-sending=chosen] img'); await h.sees({ text: 'Kép küldése' }); await h.see('never')
  await h.tap(tile('never')); check(await way(h) === 'image/*', 'the photo itself opens another way')
  await rule(h, '() => true'); touch([never]); await put(h, [never]); await sleep(300)
  check(await count(h) === 2 && await count(h, 'failed') === 1, 'chosen again without success it does not stay in its place')
  await h.tap({ text: 'A fájlok közül' }); check(await way(h) === 'any', 'the second way is the same as the first')
  // From the files it may have another name.
  await rule(h, '() => false'); await put(h, [photo(name('files'))]); await h.gone(tile('never'))
  check(await count(h) === 2 && await count(h, 'chosen') === 2, 'the new choice does not take its place')

  // Not in the first second: that File is lost, one chosen later is not.
  const late = photo(name('late'))
  await h.tap({ text: 'További fényképek' }); await rule(h, 'age => age < 1000'); await put(h, [late]); await h.sees(tile('late'))
  await sleep(1200); check(await count(h, 'failed') === 1, 'it does not say what helps any more')
  await h.tap(tile('late')); await rule(h, '() => false'); touch([late]); await put(h, [late]); await h.gone(tile('late')); check(await count(h, 'chosen') === 3, 'the late one is not in its place')

  // Only for a moment, and one that really changes on the disk: the copies arrive long after.
  const brief = photo(name('brief')), changed = photo(name('changed'))
  await h.tap({ text: 'További fényképek' }); await rule(h, 'age => age > 400'); await put(h, [brief, changed]); await sleep(400); touch([changed]); await sleep(2600)
  check(await count(h, 'chosen') === 5, `${await count(h, 'chosen')} of 5 are ready`)
  // `chosen` stands there before the copy is whole; a picture is only made of a whole one. A busy computer takes longer.
  await h.until('not all have a picture', `document.querySelectorAll('[data-sending] img').length === 5`)
  await h.tap({ text: '5 kép küldése' }); await sent(5); await h.see('arrived')
  if (role !== 'viewer') await many(h, role, sent)
  if (role === 'editor') { const now = await photos(); check(now === before + 5 + MANY, `${now} photos in the draft, ${before} before`) }
}

/** The time of the files changes while they are read, and sending starts before all are copied. */
async function many(h, role, sent) {
  const paths = Array.from({ length: MANY }, (_, i) => photo(`${role}-many-${i + 1}.jpg`))
  await h.tap({ text: 'Küldök még' }); await h.tap({ text: 'Fényképek kiválasztása' }); await rule(h, '() => false')
  await put(h, paths); await h.run(`new Promise(r => setTimeout(r, 100))`); touch(paths)
  await h.tap({ text: `${MANY} kép küldése` }); await h.see('many')
  await sent(MANY); check(await count(h, 'failed') === 0, 'some of the many failed')
}

/** The two forms for a document of the desktop app's components, which stay open while something is written. */
async function documents(sample) {
  const h = await visit(sample.address, '/', null, 'documents'); h.expect('/api/session')
  await h.signIn(sample.editor, sample.password); await h.sees('#rail a[href="#/documents"]'); await h.run(TAKE_BACK)
  const list = () => h.run(`(async () => { const { id } = await fetch('/api/member/tree').then(r => r.json()); return fetch('/api/documents?project=' + id).then(r => r.json()) })()`)
  const there = async title => { const d = (await list()).find(d => d.title === title); check(d?.mime_type === 'image/jpeg', `the document came as ${JSON.stringify(d)}`) }
  const lost = photo('lost.jpg'), letter = photo('letter.jpg'), paper = photo('paper.jpg'), title = 'input[placeholder="Cím (opcionális)"]', told = `document.body.textContent.includes('nem sikerült beolvasni, válaszd ki újra: lost.jpg')`
  await h.tap('#rail a[href="#/documents"]'); await h.sees('main tbody tr'); await h.tap({ in: '.desk', text: 'Új' }); await h.tap({ in: '[role=dialog]', text: 'Meglévő fájl feltöltése' })
  await h.tap({ in: '[role=dialog]', text: 'Húzz ide fájlokat' })
  await rule(h, '() => true'); await put(h, [lost]); await h.until('the window does not say that the file is lost', told); await h.see('document-lost')
  await rule(h, 'age => age > 400'); await put(h, [letter]); await sleep(500); touch([letter]); await h.type(`[role=dialog] ${title}`, 'Egy levél')
  await h.tap({ in: '[role=dialog]', text: 'Feltöltés' }); await h.gone('[role=dialog]'); await there('Egy levél')
  const { people } = await h.run(`fetch('/api/tree').then(r => r.json())`)
  await h.go(`#/person/${people.find(p => p.first_name && !p.is_placeholder).id}`); await h.tap({ text: 'Dokumentumok (' }).catch(() => h.tap({ in: '.desk', text: 'Dokumentumok' })); await h.tap({ text: '+ Feltöltés' })
  await h.tap({ text: 'Húzd ide vagy kattints' }); await rule(h, '() => true'); await put(h, [lost]); await h.until('the person does not say that the file is lost', told)
  await rule(h, 'age => age > 400'); await put(h, [paper]); await sleep(500); touch([paper]); await h.type(`.desk ${title}`, 'Egy irat'); await h.tap({ in: '.desk', text: 'Feltöltés' }); await h.gone(`.desk ${title}`); await there('Egy irat')
}

/** What the hub has, seen by the administrator. */
async function reviewed(sample, roles) {
  const h = await visit(sample.address, '/', PHONE, 'waiting'); h.expect('/api/session')
  await h.signIn(sample.admin, sample.password); await h.sees({ text: 'Szia, ' })
  const told = await h.run(`(async () => { let all = '', n = 0; for (;;) { const a = await fetch('/api/review?limit=100&offset=' + n).then(r => r.json()); all += JSON.stringify(a.items); n += a.items.length; if (!a.items.length || n >= a.total) return all } })()`)
  for (const role of roles) for (const n of ['fine', 'files', 'late', 'brief', 'changed', ...role === 'guest' ? Array.from({ length: MANY }, (_, i) => `many-${i + 1}`) : []])
    if (!told.includes(`"${role}-${n}.jpg"`)) fail('waiting', `${role}-${n}.jpg has not arrived`)
}

const began = Date.now()
try {
  const roles = ['guest', 'viewer', 'editor', 'documents'].filter(r => !only || only.includes(r))
  const [sample, desk] = await Promise.all([hub('shared'), roles.includes('documents') && hub('desk'), ready])
  // Twelve megapixels, as a phone makes them.
  const paint = await visit(sample.address, '/', PHONE, 'paint'); paint.expect('/api/session')
  shot = Buffer.from(await paint.run(`(async () => { const c = document.createElement('canvas'); c.width = 4000; c.height = 3000; const g = c.getContext('2d'), sky = g.createLinearGradient(0, 0, 0, 3000)
    sky.addColorStop(0, '#9db8cc'); sky.addColorStop(1, '#c9b48a'); g.fillStyle = sky; g.fillRect(0, 0, 4000, 3000)
    const d = g.getImageData(0, 0, 4000, 3000); for (let k = 0; k < d.data.length; k += 4) { const n = (Math.random() - 0.5) * 40; d.data[k] += n; d.data[k + 1] += n; d.data[k + 2] += n } g.putImageData(d, 0, 0)
    return c.toDataURL('image/jpeg', 0.9).split(',')[1] })()`), 'base64')
  console.log(`  each photo has ${(shot.length / 2 ** 20).toFixed(1)} MB`)
  await Promise.all(roles.map(async role => {
    const at = Date.now()
    try { await (role === 'documents' ? documents(desk) : journey(sample, role)); console.log(`  ✓ ${role} (${((Date.now() - at) / 1000).toFixed(0)} s)`) } catch (e) {
      fail(role, e.message)
      if (out) for (const { page, where } of pages.filter(p => p.where.startsWith(role))) writeFileSync(join(out, `FAILED-${where.replaceAll(' ', '-')}.png`), await page.shot().catch(() => ''))
    }
  }))
  await reviewed(sample, roles.filter(r => r === 'guest' || r === 'viewer'))
  checkPages()
} catch (e) { fail('start', e.message) } finally { await stop(); rmSync(files, { recursive: true, force: true }) }
console.log(failures.length ? `FAILED: ${failures.length}` : `OK (${((Date.now() - began) / 1000).toFixed(0)} s)`)
process.exit(failures.length ? 1 : 0)
