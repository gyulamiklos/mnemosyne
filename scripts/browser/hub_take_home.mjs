// Point 6 of the end-to-end check in docs/specs/2026-12-24-shared-hub.md, with a real desktop backend and a
// real hub (scripts/hub_take_home.py): A takes the changes home, refuses one, sends something of theirs, and
// the private records of the computer are untouched. Every request of the app to the hub is searched.
//
//   cd frontend && npm run build && cd .. && node scripts/browser/hub_take_home.mjs [--out <folder for pictures>] [--look album] [--mode dark]
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { sleep } from './chrome.mjs'
import { hands } from './hub_hands.mjs'

const opt = name => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? undefined : process.argv[i + 1] }
const out = opt('out'), look = opt('look'), mode = opt('mode')
if (out) mkdirSync(out, { recursive: true })
const failures = []
const fail = (where, what) => { failures.push(`${where}: ${what}`); console.log(`  ✗ ${where}: ${what}`) }
const { hub, visit, stop, checkPages, pages, ready } = hands({ fail, out, script: 'hub_take_home.py' })
const check = (ok, what) => { if (!ok) throw new Error(what) }
let step = 'start'

async function journey(sample) {
  const rows = (sql, ...args) => { const db = new DatabaseSync(sample.db, { readOnly: true }); try { return db.prepare(sql).all(...args) } finally { db.close() } }
  const about = name => rows('SELECT * FROM persons WHERE id = ?', sample.ids[name])[0]
  // Whatever is private here, or says something private, row by row.
  const hidden = () => {
    const tables = rows("SELECT name FROM sqlite_master WHERE type = 'table'").map(t => t.name).filter(t => !['hub_pulls', 'sqlite_sequence'].includes(t))
    return JSON.stringify(tables.map(t => [t, rows(`SELECT * FROM "${t}"`).filter(r => r.is_private === 1 || JSON.stringify(r).includes(sample.secret))]))
  }
  const held = hidden(), before = about('Emil')
  check(held.length > 1000, 'nothing private is there to be kept')

  const d = await visit(sample.app, '/', false, 'app')
  if (look || mode) { await d.run(`${look ? `localStorage.setItem('mnemosyne_look', '${look}');` : ''}${mode ? `localStorage.setItem('mnemosyne_mode', '${mode}')` : ''}`); await d.reload() }
  const at = (kind, words) => `[...document.querySelectorAll('[data-record^="${kind}/"]')].find(e => e.textContent.includes(${JSON.stringify(words)}))`
  const row = async (kind, words) => { await d.until(`not listed: ${kind} ${words}`, `!!${at(kind, words)}`); return `[data-record="${await d.run(`${at(kind, words)}.dataset.record`)}"]` }
  const show = async (target, name) => { await d.run(`document.querySelector('${target}')?.scrollIntoView({ block: 'center' })`); await d.see(name) }
  const chosen = sel => d.run(`!!document.querySelector('${sel}')?.querySelector('input')?.checked`)

  step = 'the publisher key is not enough'
  await d.tap({ text: 'Családi hub' }); await d.tap({ text: 'Hazahozás' }); await d.sees({ text: 'A család fája és ez a gép' })
  check(!await d.run(`[...document.querySelectorAll('button')].some(b => b.textContent === 'Összehasonlítom')`), 'it can be compared with the key of the publisher')
  await d.see('needs-key')

  step = 'a key of one\'s own'
  const e = await visit(sample.address, '/', false, 'hub'); e.expect('/api/session')
  await e.signIn(sample.editor, sample.password); await e.sees({ text: 'Szia, ' })
  await e.go('#/settle'); await e.tap({ text: 'Kódot kérek' }); await e.sees('input[name=app-code]')
  const key = await e.run(`document.querySelector('input[name=app-key]').value`)
  await d.tap({ text: 'Vissza: Családi hub' }); await d.tap({ in: 'main', text: 'Kapcsolat' })
  // By hand: the code has the hub's own address, and what is said here has to pass the one that writes it down.
  await d.tap('main section summary'); await d.type('input[name=hub-address]', sample.way); await d.type('input[name=hub-key]', key); await d.tap({ in: 'main details', text: 'Kapcsolódom' })
  await d.sees({ text: 'Hazahozás' })

  step = 'the comparison'
  await d.tap({ text: 'Hazahozás' }); await d.see('home'); await d.tap({ text: 'Összehasonlítom' })
  await d.sees('[data-record]'); await d.see('compared')
  const clara = await row('persons', 'méhész'), emil = await row('persons', 'Milu')
  check(await chosen(`${clara} [data-field=occupation] [data-pick=theirs]`), 'what only the hub changed is not chosen')
  check(await chosen(`${emil} [data-pick=mine]`), 'where both changed something mine does not stay')
  check(!await d.run(`[...document.querySelectorAll('[data-pick=send] input, [data-record] input[type=radio]')].some(i => i.checked && /küldöm|törlöm/.test(i.closest('label').textContent))`), 'something is sent or deleted without being asked')
  await show(emil, 'both-changed')

  step = 'the choices'
  await d.tap(`${clara} [data-field=birth_place] [data-pick=mine]`)      // the one that is refused
  await show(clara, 'one-refused')
  const letter = await row('documents', 'Másik leírás'); await d.sees({ in: letter, text: 'A te szövegedben' }); await show(letter, 'private-in-the-text')
  const event = await row('events', 'Aratás'); await show(event, 'new')
  const leo = await row('persons', 'Leo'); await show(leo, 'gone')
  await d.tap({ in: leo, text: 'Itt is törlöm' })
  // Somebody private was at the one, and the other belongs to them.
  for (const held of [await row('events', 'Village fair'), await row('documents', 'Shared contract')]) check(await d.run(`[...document.querySelectorAll('${held} label')].find(l => l.textContent === 'Itt is törlöm').querySelector('input').disabled`), 'what belongs to somebody private can be deleted')
  await d.tap({ text: 'Csak itt módosult' }); const jonas = await row('persons', 'evangélikus')
  await d.tap(`${jonas} [data-field=religion] [data-pick=send]`); await show(jonas, 'mine')
  await d.tap({ text: 'Csak ezen a gépen van meg' }); const nina = await row('persons', '1999')
  await d.tap({ in: nina, text: 'Elküldöm a hubra' }); await show(nina, 'only-here')
  const ride = await row('events', 'Szánkózás'); await d.sees({ in: ride, text: 'Ha elküldöd, ezek a képek' })
  await d.tap({ in: ride, text: 'Elküldöm a hubra' }); await show(ride, 'photos-along')

  step = 'done'
  await d.tap({ text: 'Mehet' }); await d.sees({ text: 'Átvéve' }).catch(async () => { throw new Error(`it says: ${await d.run(`document.querySelector('main [role=status], main [role=alert]')?.textContent`)}`) })
  await d.see('done')
  check(about('Clara').occupation === 'méhész' && about('Clara').birth_place === null, 'Clara is not as it was chosen')
  check(about('Emil').nickname === 'Emi', 'the own nickname is lost')
  check(!about('Leo'), 'who was ticked is still here'); check(rows("SELECT id FROM events WHERE title = 'Village fair'").length === 1, 'the event is gone without a tick')
  check(rows("SELECT i.id FROM images i JOIN event_images x ON x.image_id = i.id JOIN events e ON e.id = x.event_id WHERE e.title = 'Aratás'").length === 1, 'the photo has not come along')
  check(rows("SELECT id FROM documents WHERE filename = 'berlet.txt'").length === 1, 'the document has not come along')
  check(hidden() === held, 'something private has changed')

  step = 'on the hub'
  await d.sees(`a[href="${sample.address}/#/settle"], a[href="${sample.way}/#/settle"]`)
  await e.reload(); await e.tap({ in: 'footer', text: 'Beküldöm átnézésre' })
  await e.tap({ in: '[role=dialog]', text: 'Beküldöm átnézésre' }); await e.sees('[data-state=submitted]')
  const people = await e.run(`fetch('/api/persons').then(a => a.json())`)
  check(people.some(p => p.first_name === 'Nina'), 'Nina has not arrived'); check(!people.some(p => p.first_name === sample.kept), 'somebody who was not chosen has arrived')

  const [there] = await e.run(`fetch('/api/timeline').then(a => a.json()).then(all => JSON.stringify(all).includes('Szánkózás') ? [1] : [])`)
  check(there, 'the event has not arrived')

  step = 'the second comparison'
  await d.tap({ text: 'Összehasonlítom' }); await d.sees({ text: 'Csak itt módosult' }); await d.see('again')
  check(!await d.run(`[...document.querySelectorAll('button')].some(b => /^(A hubon más|Új a hubon)/.test(b.textContent))`), 'it offers again what was settled')
  await d.tap({ in: 'main', text: 'Vissza' })

  step = 'taken back'
  await d.tap({ text: 'Az utolsó átvétel visszavonása' }); await d.until('it is not taken back', `!!document.querySelector('main [role=status]')`); await sleep(300)
  check(about('Leo') && about('Clara').occupation === null && JSON.stringify(about('Emil')) === JSON.stringify(before), 'not everything is as it was')
  check(hidden() === held, 'something private has changed with the undo')

  step = 'what was said'
  const said = readdirSync(sample.said).map(f => readFileSync(join(sample.said, f)))
  check(said.length > 5, 'no request was recorded')
  for (const [i, s] of said.entries()) for (const word of [sample.secret, sample.kept]) check(!s.includes(word), `request ${i} says ${word}: ${s.subarray(0, 80)}`)
  check(said.some(s => s.includes('Nina')) && said.some(s => s.includes('evangélikus')), 'the search does not find even what was sent')
  console.log(`  ✓ ${said.length} requests searched`)
  // The desktop app may ask for its fonts.
  for (const u of [...d.page.asked]) if (/^https:\/\/fonts\.(googleapis|gstatic)\.com\//.test(u)) d.page.asked.delete(u)
}

const began = Date.now()
try {
  await ready
  await journey(await hub('home'))
  await sleep(100); checkPages()
} catch (e) {
  fail(step, e.message)
  if (out) for (const { page, where } of pages) writeFileSync(join(out, `FAILED-${where.replaceAll(' ', '-')}.png`), await page.shot().catch(() => ''))
} finally { await stop() }
console.log(failures.length ? `FAILED: ${failures.length}` : `OK (${((Date.now() - began) / 1000).toFixed(0)} s)`)
process.exit(failures.length ? 1 : 0)
