// A gathering from its link to the tree, against a real hub with the invented family: the administrator
// makes the link of an event and its sheet of paper, two guests and a viewer send from phones, and the
// administrator looks everything through, with fingers at 390 × 844 and with a mouse at 1440 × 900.
//
//   cd frontend && npm run build:hub && cd .. && node scripts/browser/hub_gathering.mjs [--out <folder> for pictures] [--only 390,1440] [--look album] [--mode dark]
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sleep } from './chrome.mjs'
import { hands } from './hub_hands.mjs'

const opt = name => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? undefined : process.argv[i + 1] }
const out = opt('out'), only = opt('only')?.split(',') ?? ['390', '1440'], look = opt('look'), mode = opt('mode')
if (out) mkdirSync(out, { recursive: true })
const failures = [], steps = {}, files = mkdtempSync(join(tmpdir(), 'hub-gathering-'))
const fail = (where, what) => { failures.push(`${where}: ${what}`); console.log(`  ✗ ${where}: ${what}`) }
const { hub, visit, stop, checkPages, pages, ready } = hands({ fail, out })
const check = (ok, what) => { if (!ok) throw new Error(what) }
const EVENT = 'A régi ház felújítása', DAY = '2024-08-17', PHONE = { width: 390, height: 844 }, inside = text => ({ in: '[role=dialog]', text })

/** People at a table outside. Another `i` is another evening; another `width` the same picture made smaller, as a messenger does. */
async function drawn(h, name, i, width = 1600) {
  const base64 = await h.run(`(() => {
    const c = document.createElement('canvas'); c.width = 1600; c.height = 1200; const g = c.getContext('2d'); let seed = ${i * 977 + 13}; const dice = () => (seed = seed * 16807 % 2147483647) / 2147483647
    const sky = g.createLinearGradient(0, 0, 0, 700); sky.addColorStop(0, 'hsl(' + dice() * 360 + ' 40% 60%)'); sky.addColorStop(1, 'hsl(' + dice() * 360 + ' 50% 82%)'); g.fillStyle = sky; g.fillRect(0, 0, 1600, 1200)
    for (let k = 0; k < 6; k++) { g.fillStyle = 'hsl(' + (80 + dice() * 70) + ' 30% ' + (25 + dice() * 35) + '%)'; g.beginPath(); g.arc(dice() * 1600, 420 + dice() * 240, 120 + dice() * 200, 0, 7); g.fill() }
    g.fillStyle = 'hsl(' + dice() * 60 + ' 35% 45%)'; g.fillRect(0, 820, 1600, 380)
    for (let k = 0; k < 4; k++) { const x = 220 + k * 370 + dice() * 90, y = 520 + dice() * 120; g.fillStyle = 'hsl(' + dice() * 360 + ' 55% 45%)'; g.fillRect(x - 95, y + 80, 190, 330); g.fillStyle = 'hsl(28 45% ' + (62 + dice() * 18) + '%)'; g.beginPath(); g.arc(x, y, 88, 0, 7); g.fill() }
    const s = document.createElement('canvas'); s.width = ${width}; s.height = ${width} * 0.75; s.getContext('2d').drawImage(c, 0, 0, s.width, s.height)
    return s.toDataURL('image/jpeg', ${width < 1600 ? 0.6 : 0.92}).split(',')[1] })()`)
  const path = join(files, `${name}.jpg`)
  writeFileSync(path, Buffer.from(base64, 'base64'))
  return path
}
async function choose(h, paths) {
  await h.sees({ text: 'Fényképek kiválasztása' })
  const { root } = await h.send('DOM.getDocument'), { nodeId } = await h.send('DOM.querySelector', { nodeId: root.nodeId, selector: 'input[type=file]' })
  await h.send('DOM.setFileInputFiles', { nodeId, files: paths })
}

async function journey(sample, size) {
  const step = what => { steps[size] = what }, ask = (h, path, method = 'GET', body = null) => h.run(`fetch(${JSON.stringify('/api' + path)}, { method: '${method}', ${body ? `body: ${JSON.stringify(JSON.stringify(body))}, headers: { 'Content-Type': 'application/json' }` : ''} }).then(async r => ({ status: r.status, said: await r.json().catch(() => null) }))`)
  const phone = size === '390', a = await visit(sample.address, '/', phone && PHONE, 'admin'); a.expect('/api/session')
  if (look || mode) { await a.run(`localStorage.setItem('mnemosyne_look', ${JSON.stringify(look ?? '')}); localStorage.setItem('mnemosyne_mode', ${JSON.stringify(mode ?? 'light')})`); await a.reload() }
  await a.signIn(sample.admin, sample.password); await a.sees({ text: 'Szia, ' })
  const get = async path => (await ask(a, path)).said, event = (await get('/timeline')).events.find(e => e.title === EVENT), before = (await get(`/timeline/${event.id}`)).photos.length

  step('the link and its paper')
  if (phone) { await a.go(`#/event/${event.id}`); await a.sees({ in: 'main', text: EVENT }); await a.tap({ text: 'Link a vendégeknek' }) }
  else { await a.tap('nav a[href="#/members"]'); await a.tap({ text: 'Link egy összejövetelhez' }); await a.until('there are no events to choose from', `document.querySelectorAll('[role=dialog] select option').length > 1`); await a.run(`(() => { const s = document.querySelector('[role=dialog] select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, '${event.id}'); s.dispatchEvent(new Event('change', { bubbles: true })) })()`) }
  await a.until('the event does not give the link its name', `document.querySelector('[name=gathering]')?.value === ${JSON.stringify(EVENT)}`); await a.see('link')
  await a.type('[name=gathering]', ''); await a.tap(inside('Elkészítem a linket')); await a.sees({ text: 'Írd be, minek hívjátok.' }); await a.type('[name=gathering]', EVENT)
  await a.tap(inside('Elkészítem a linket')); await a.sees('[name=link]'); await a.sees('[role=dialog] img'); await a.see('link-ready')
  const link = await a.run(`document.querySelector('[name=link]').value`); check(link.startsWith(`${sample.address}/e/`), `the link is ${link}`)
  await a.run(`window.print = () => { window.printed = true }`); await a.tap(inside('Kinyomtatom')); check(await a.run('window.printed'), 'nothing is printed')
  const pdf = Buffer.from((await a.send('Page.printToPDF', { preferCSSPageSize: true, paperWidth: 8.27, paperHeight: 11.69 })).data, 'base64')
  check((pdf.toString('latin1').match(/\/Type\s*\/Page\b/g) ?? []).length === 1, 'the paper is not one page')
  if (out) writeFileSync(join(out, `paper-${size}.pdf`), pdf)
  await a.send('Emulation.setEmulatedMedia', { media: 'print' })
  const paper = await a.run(`(() => { const p = document.querySelector('.paper'), i = p.querySelector('img'), g = getComputedStyle(document.querySelector('.hub-frame').closest('body > *')).display; return { text: p.innerText, qr: i.naturalWidth > 0 && i.getBoundingClientRect().width > 300, page: g } })()`)
  check(paper.qr && paper.page === 'none' && [EVENT, link, 'kameráját'].every(w => paper.text.includes(w)) && !paper.text.includes('camera'), `the paper says ${JSON.stringify(paper)}`)
  await a.send('Emulation.setEmulatedMedia', { media: '', features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
  await a.tap(inside('Kész')); await a.gone('[role=dialog]'); check(!await a.run(`!!document.querySelector('.paper')`), 'the paper stays in the page')

  step('two guests send')
  const guest = async (who, some) => {
    const g = await visit(sample.address, link.replace(sample.address, ''), PHONE, who); g.expect('/api/event', '/api/session'); await g.tap('button'); await g.sees({ text: EVENT }); await g.type('input[name=guest]', who)
    await choose(g, await some(g)); await g.sees('[data-sending=chosen]'); await g.see('chosen', { shot: false }); await g.tap({ text: `${(await g.run(`document.querySelectorAll('[data-sending]').length`))} kép küldése` }); await g.sees({ text: `Köszönjük, ${who}!` }); await g.see('sent', { shot: false })
    return g
  }
  const inTurn = async (h, some) => { const made = []; for (const [n, i, w] of some) made.push(await drawn(h, `${size}-${n}`, i, w)); return made }
  // One after the other: the first of those that are alike is the first that came.
  const vera = await guest('Vendég Vera', g => inTurn(g, [['v1', 1], ['v2', 2], ['v3', 3], ['v4', 4], ['v5', 5]]))
  await guest('Vendég Vili', g => inTurn(g, [['w1', 1, 640], ['w2', 6], ['w3', 7]]))

  step('a viewer sends')
  const v = await visit(sample.address, sample.viewerLink, PHONE, 'viewer'); v.expect('/api/session'); await v.tap('button'); await v.sees({ text: 'Szia, ' })
  await v.go('#/send'); await choose(v, await inTurn(v, [['d1', 8]])); await v.sees('[data-sending=chosen]'); await v.tap({ text: 'Kép küldése' }); await v.sees({ text: 'Köszönjük' })
  const { photos } = (await ask(v, '/photos')).said; let faced = null, dated = null
  for (const p of photos) { const one = (await ask(v, `/photos/${p.id}`)).said; faced ??= one.faces.some(f => !f.person) ? one : null; if (!dated && p.date && p !== faced?.photo) dated = one }
  const nameless = faced.faces.find(f => !f.person)
  await v.go(`#/photos?photo=${faced.photo.id}&list=all`); await v.tap(inside('Nevek')); await v.tap(`[data-face="${nameless.id}"]`); await v.type('.sheet input[type=search]', 'gabor peldahazy'); await v.sees('.sheet [data-person]')
  const named = Number(await v.run(`document.querySelector('.sheet [data-person]').dataset.person`)); await v.tap('.sheet [data-person]'); await v.tap({ text: 'Igen, küldés' }); await v.sees({ text: 'Köszönjük, megérkezett' })
  for (const [value, reason] of [['1999-05-06', 'A hátulján ez állt.'], ['1998 nyara', 'Vagy előző évben.']])
    check((await ask(v, `/contributions?project=${(await ask(v, '/photos')).said.tree}`, 'POST', { client_id: Math.random().toString(16).slice(2).padEnd(16, '0'), kind: 'correction', photo: dated.photo.id, field: 'date', seen: dated.photo.date, value, reason })).status === 201, 'a day of a photo is not taken')
  v.expect('/api/review', '/api/admin/gatherings'); check((await ask(v, '/review')).status === 403 && (await ask(v, '/review/alike')).status === 403 && (await ask(v, '/admin/gatherings')).status === 403, 'a viewer sees what waits')

  step('all of the gathering is one row')
  await a.go('#/home'); await a.go('#/review'); await a.sees({ in: 'main', text: EVENT }); await a.sees({ text: '8 fénykép, 2 vendégtől' }); await a.see('list')
  await a.tap(await a.run(`'[data-proposal="' + [...document.querySelectorAll('[data-proposal]')].find(e => e.textContent.includes('vendégtől')).dataset.proposal + '"]'`))
  step('alike beside each other'); await a.sees('[data-alike="2"]'); await a.sees({ text: 'A többit elfogadom' })
  check(await a.run(`document.querySelectorAll('[data-alike]').length`) === 1 && await a.run(`(() => { const t = document.querySelector('[data-alike]').textContent; return t.includes('Vendég Vera') && t.includes('Vendég Vili') })()`), 'not just the picture that came twice is alike')
  check(await a.run(`document.querySelector('main select').value`) === String(event.id), 'the event of the link is not offered'); await a.sees({ text: '8 képnek nincs dátuma: az esemény napját kapják (2024. augusztus 17.)' }); await a.see('photos')
  await a.tap({ text: 'A többit elfogadom' }); check(!await a.run(`!!document.querySelector('[data-alike] [data-chosen]')`), 'one that is alike is accepted without a question')
  await a.tap('[data-alike] [data-sent] [data-yes]'); await a.tap({ text: 'A többi nem kell' }); await a.sees({ text: 'Minden eldőlt' })
  step('one by one'); await a.tap('main > * [data-sent][data-chosen=accept]:not([data-alike] *) > button'); await a.sees('.photo-stage'); await a.until('the picture has no shape', `document.querySelector('[data-current] img')?.naturalWidth > 0`); await a.see('one'); await a.tap('[role=dialog] [data-no]')
  await a.tap(inside('Következő')); await sleep(300); await a.tap(inside('Bezárás')); await a.gone('[role=dialog]')
  await a.run(`document.querySelector('main').scrollTop = 0`); await a.see('decided')
  await a.run(`[...document.querySelectorAll('[data-sent]')].pop().scrollIntoView({ block: 'center' })`); await a.see('grid')
  check(await a.run(`document.querySelectorAll('[data-chosen=accept]').length`) === 6 && await a.run(`document.querySelectorAll('[data-chosen=refuse]').length`) === 2, 'not what was chosen')
  await a.tap({ text: 'Beviszem a fába' }); await a.sees({ text: '6 bekerült a fába.' })
  const there = await get(`/timeline/${event.id}`), came = there.photos.length - before
  check(came === 6, `${came} of 6 photos stand at the event`); const known = new Set((await get('/photos')).photos.map(p => p.id)); check(there.photos.every(p => known.has(p.id)), 'a photo of the event is not among all of them')

  step('a photo stands on a person')
  const fresh = there.photos.map(p => p.id).sort((x, y) => y - x)[0]; check(there.photos.find(p => p.id === fresh).date === DAY, `its day is ${there.photos.find(p => p.id === fresh).date}`)
  await a.go(`#/${phone ? `event/${event.id}` : 'home'}?photo=${fresh}&list=event:${event.id}`); await a.tap(inside('Megjelölök valakit')); await a.sees('[data-mark]'); await sleep(200)
  const spot = await a.run(`(() => { const r = document.querySelector('[data-mark]').getBoundingClientRect(); return { x: r.x + r.width * 0.2, y: r.y + r.height * 0.5 } })()`)
  if (phone) for (const type of ['touchStart', 'touchEnd']) await a.send('Input.dispatchTouchEvent', { type, timestamp: Date.now() / 1000, touchPoints: type === 'touchStart' ? [spot] : [] })
  else for (const type of ['mousePressed', 'mouseReleased']) await a.send('Input.dispatchMouseEvent', { type, ...spot, button: 'left', clickCount: 1 })
  await a.sees({ text: 'Igazítsd a négyzetet az archoz.' }); await a.tap(inside('Nagyobb')); await a.see('mark'); await a.tap(inside('Ki ez?'))
  await a.sees('[role=dialog] input[type=search]'); await a.type('[role=dialog] input[type=search]', 'piroska'); await a.sees('[role=dialog] [data-person]'); await a.see('mark-who')
  const person = Number(await a.run(`document.querySelector('[role=dialog] [data-person]').dataset.person`)); await a.tap('[role=dialog] [data-person]'); await a.tap(inside('Igen, ő az')); await a.sees({ text: 'Bekerült a fába' }); await a.gone('.sheet, .sheet-dialog')
  check((await get(`/people/${person}`)).photos.some(p => p.id === fresh), 'the photo is not on the person'); await a.back(); await a.gone('[role=dialog]')

  step('what the viewer has sent')
  await a.go('#/review'); await a.sees({ in: 'main', text: 'Dorka' }); await a.tap(await a.run(`'[data-proposal="' + [...document.querySelectorAll('[data-proposal]')].find(e => e.textContent.includes('Dorka')).dataset.proposal + '"]'`))
  await a.sees('[data-alike]'); await a.see('viewer')
  const day = await a.run(`'[data-sent="' + [...document.querySelectorAll('[data-sent]')].find(e => e.textContent.includes('A hátulján ez állt.')).dataset.sent + '"]'`); await a.run(`document.querySelector('${day}').scrollIntoView({ block: 'center' })`); await a.see('viewer-day')
  await a.tap({ text: await a.run(`[...document.querySelectorAll('footer button')].find(b => /elfogadom/.test(b.textContent)).textContent`) })
  while (await a.run(`!!document.querySelector('[data-alike] [data-sent]:not([data-chosen]) [data-yes]')`)) await a.tap('[data-alike] [data-sent]:not([data-chosen]) [data-yes]')
  await a.sees({ text: 'Minden eldőlt' }); await a.tap({ text: 'Beviszem a fába' }); await a.sees({ text: '5 bekerült a fába.' })
  const after = await get(`/photos/${dated.photo.id}`); check(after.photo.date === '1999-05-06', `the day of the photo is ${after.photo.date}`); check(after.texts.length === dated.texts.length + 1, 'what is no date is no text beside the photo')
  check((await get(`/photos/${faced.photo.id}`)).faces.find(f => f.id === nameless.id || JSON.stringify(f.box) === JSON.stringify(nameless.box)).person?.id === named, 'the face has no name')
  check((await get(`/people/${named}`)).photos.some(p => p.id === faced.photo.id), 'the photo is not on the person who was named')

  step('the link is withdrawn')
  await a.go('#/members'); await a.sees('[data-gathering]'); await a.run(`document.querySelector('[data-gathering]').scrollIntoView({ block: 'center' })`); await a.see('members')
  await a.tap(await a.run(`'[data-gathering="' + [...document.querySelectorAll('[data-gathering]')].find(e => e.textContent.includes(${JSON.stringify(EVENT)})).dataset.gathering + '"]'`)); await a.sees({ text: '8 kép érkezett.' }); await a.see('gathering')
  await a.tap(inside('Visszavonom a linket')); await a.sees({ text: 'A link és minden kinyomtatott' }); await a.tap({ in: '[role=dialog]', text: 'Visszavonom a linket' }); await a.sees({ text: 'A link vissza van vonva.' })
  vera.expect('/api/'); check((await ask(vera, '/event')).status === 401, 'a guest is still inside')
}

const began = Date.now()
try {
  await ready
  await Promise.all(only.map(async size => {
    const at = Date.now(), sample = await hub(`gathering${size}`)
    try { await journey(sample, size); console.log(`  ✓ ${size} (${((Date.now() - at) / 1000).toFixed(0)} s)`) } catch (e) {
      fail(size, `${steps[size] ?? ''}: ${e.message}`)
      if (out) for (const { page, where } of pages.filter(p => p.address === sample.address)) writeFileSync(join(out, `FAILED-${size}-${where.replaceAll(' ', '-')}.png`), await page.shot().catch(() => ''))
    }
  }))
  await sleep(100)
  // The picture inside Chrome's own field for a day is part of its address: nobody is asked for it.
  for (const { page } of pages) for (const address of page.asked) if (address.startsWith('data:image/svg+xml;')) page.asked.delete(address)
  checkPages()
} catch (e) { fail('start', e.message) } finally { await stop(); rmSync(files, { recursive: true, force: true }) }
console.log(failures.length ? `FAILED: ${failures.length}` : `OK (${((Date.now() - began) / 1000).toFixed(0)} s)`)
process.exit(failures.length ? 1 : 0)
