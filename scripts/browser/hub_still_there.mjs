// What is made private at home after it was sent: the desktop app names it, each link opens the record on the
// hub, it is deleted there after a question, and the list is empty. With the app and the hub of
// scripts/hub_take_home.py, about half a minute.
//
//   cd frontend && npm run build && cd .. && node scripts/browser/hub_still_there.mjs [--out <folder for pictures>] [--look album] [--mode light]
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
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
  const app = async (path, method = 'GET', body) => {
    const answer = await fetch(sample.app + path, { method, ...body ? { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } } : {} })
    if (!answer.ok) throw new Error(`${method} ${path}: ${answer.status} ${await answer.text()}`)
    return answer.json()
  }
  step = 'a key of the administrator'
  const e = await visit(sample.address, '/', false, 'hub'); e.expect('/api/session')
  await e.signIn(sample.admin, sample.password); await e.sees({ text: 'Szia, ' })
  const { key } = await e.run(`fetch('/api/key', { method: 'POST' }).then(a => a.json())`)
  await app('/api/hub/settings', 'PUT', { url: sample.way, key })

  step = 'private at home'
  const heard = readdirSync(sample.said).length
  const photo = (await app('/api/images?page_size=50')).items.find(i => i.filename === 'clara.jpg').id
  const paper = (await app('/api/documents')).find(d => d.title === "Clara's letter").id
  const note = (await app(`/api/persons/${sample.ids.Clara}/notes`)).find(n => n.title === 'Childhood').id
  await app(`/api/persons/${sample.ids.Rosa}`, 'PATCH', { is_private: true })
  await app(`/api/images/${photo}/privacy`, 'PATCH', { is_private: true })
  await app(`/api/documents/${paper}`, 'PATCH', { is_private: true })
  await app(`/api/notes/${note}`, 'PATCH', { is_private: true })

  step = 'the list'
  const d = await visit(sample.app, '/', false, 'app')
  if (look || mode) { await d.run(`${look ? `localStorage.setItem('mnemosyne_look', '${look}');` : ''}${mode ? `localStorage.setItem('mnemosyne_mode', '${mode}')` : ''}`); await d.reload() }
  await d.tap({ text: 'Családi hub' }); await d.tap({ text: 'Hazahozás' }); await d.tap({ text: 'Összehasonlítom' })
  await d.sees('[data-still-there]'); await d.see('still-there')
  const rows = await d.run(`Object.fromEntries([...document.querySelectorAll('[data-still-there] li')].map(li => [li.dataset.kind, { text: li.innerText, to: li.querySelector('a')?.href }]))`)
  check(Object.keys(rows).join() === 'persons,images,documents,person_notes', `listed: ${Object.keys(rows)}`)
  check(rows.persons.text.includes('Rosa') && rows.persons.text.includes('1885') && rows.persons.text.includes('Clara'), `without years or relatives: ${rows.persons.text}`)
  const said = readdirSync(sample.said).slice(heard).map(f => readFileSync(join(sample.said, f), 'latin1'))
  check(said.length > 0, 'nothing was recorded')
  for (const s of said) check(/^GET \/api\/app\/(branch|package)\n/.test(s) && !/Rosa|Clara's letter|Childhood|clara\.jpg/.test(s), `the hub was told: ${s.slice(0, 80)}`)
  // A narrow window. Its picture is for looking at.
  await d.send('Emulation.setDeviceMetricsOverride', { width: 560, height: 900, deviceScaleFactor: 1, mobile: false }); await d.see('still-there-narrow')
  await d.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })

  // The hub's page asks before each of them.
  const open = async (kind, sees) => { step = `${kind} on the hub`; await e.run('window.asked = 0; window.confirm = () => { window.asked++; return true }'); await e.go(new URL(rows[kind].to).hash); await e.sees(sees) }
  const count = what => e.run(`fetch('${what}').then(a => a.json()).then(all => (all.items ?? all).length)`)
  await open('images', { text: '1 kijelölve' }); await e.see('photo-ticked')
  const before = await count('/api/images')
  e.expect('/api/faces/')      // the page still asks for the portrait that was cut from this photo
  await e.tap({ text: 'Törlés (1)' }); await e.gone({ text: '1 kijelölve' })
  check(await count('/api/images') === before - 1 && await e.run('window.asked') === 1, 'the photo is not deleted, or nobody was asked')
  for (const kind of ['documents', 'persons', 'person_notes']) {
    await open(kind, { text: kind === 'documents' ? "Clara's letter" : kind === 'persons' ? 'Example Rosa' : 'Sample Clara' })
    await e.see(kind)
    if (kind === 'persons') check(await e.run(`!!document.querySelector('[aria-label="Személy törlése"]') || [...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Személy törlése')`), 'the person cannot be deleted from there')
  }

  step = 'the rest is deleted'
  const tree = await e.run(`fetch('/api/member/tree').then(a => a.json()).then(t => t.id)`)
  const idOf = kind => rows[kind].to.split('/').pop()
  const noted = await e.run(`fetch('/api/persons/${idOf('person_notes')}/notes').then(a => a.json()).then(n => n[0].id)`)
  for (const path of [`/api/persons/${idOf('persons')}`, `/api/documents/${idOf('documents')}`, `/api/notes/${noted}`]) {
    check(await e.run(`fetch('${path}?project=${tree}', { method: 'DELETE' }).then(a => a.ok)`), `${path} is not deleted`)
  }

  step = 'compared again'
  await d.tap({ in: 'main', text: 'Vissza' }); await d.tap({ text: 'Összehasonlítom' }); await d.sees('[data-record]')
  check(!await d.run(`!!document.querySelector('[data-still-there]')`), 'the list is not empty')
  for (const u of [...d.page.asked]) if (/^https:\/\/fonts\.(googleapis|gstatic)\.com\//.test(u)) d.page.asked.delete(u)
}

const began = Date.now()
try {
  await ready
  await journey(await hub('home'))
  checkPages()
} catch (e) {
  fail(step, e.message)
  if (out) for (const { page, where } of pages) writeFileSync(join(out, `FAILED-${where.replaceAll(' ', '-')}.png`), await page.shot().catch(() => ''))
} finally { await stop() }
console.log(failures.length ? `FAILED: ${failures.length}` : `OK (${((Date.now() - began) / 1000).toFixed(0)} s)`)
process.exit(failures.length ? 1 : 0)
