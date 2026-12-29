// The pictures of the relatives' guide (docs/utmutato/): what an editor sees, because everybody in the family
// is one. On a phone from the invitation to a photo that was published, the same at a computer (`gep-…`), and
// what the questions are about. A real hub with the invented family; nobody in the pictures exists. After a change of the
// hub's look this script is run again and the marks move along (guide_shots.mjs).
//
//   cd frontend && npm run build:hub && cd .. && node scripts/browser/relatives_guide.mjs [--only first,asker,editor] [--out docs/utmutato/kepek]
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sleep } from './chrome.mjs'
import { shooter, together } from './guide_shots.mjs'
import { hands } from './hub_hands.mjs'

const at = process.argv.indexOf('--out'), out = at < 0 ? join(import.meta.dirname, '../../docs/utmutato/kepek') : process.argv[at + 1]
const failures = [], fail = (where, what) => { failures.push(`${where}: ${what}`) }
process.env.LANGUAGE = 'hu'                     // the date fields of Chrome speak the language of the computer
const { hub, visit: visit_, stop, ready } = hands({ fail }), files = mkdtempSync(join(tmpdir(), 'guide-'))
const { shot, desk, save } = shooter(out, fail)
const PHONE = { width: 390, height: 844 }, SECRET = 'öt kedves lámpás', CALLED = 'peldahazyzoltan'
const inside = text => ({ in: '[role=dialog]', text }), main = text => ({ in: 'main', text }), SEARCH = 'input[type=search]'
async function choose(h, paths) {
  const { root } = await h.send('DOM.getDocument'), { nodeId } = await h.send('DOM.querySelector', { nodeId: root.nodeId, selector: 'input[type=file]' })
  await h.send('DOM.setFileInputFiles', { nodeId, files: paths })
}

/** The home page opens with the photo of another event every day; in the guide always with the same. */
const LEAD = `{ const asked = window.fetch; window.fetch = async (...a) => { const r = await asked(...a); if (!String(a[0]?.url ?? a[0]).includes('/api/home')) return r
  const home = await r.clone().json(); if (!home?.lead) return r
  const { events } = await asked('/api/timeline').then(t => t.json()), event = events.find(e => e.title === 'A nagy szüret'), one = event && await asked('/api/timeline/' + event.id).then(t => t.json())
  return one?.photos[0] ? new Response(JSON.stringify({ ...home, lead: { photo: one.photos[0], event: one.event } }), { headers: { 'Content-Type': 'application/json' } }) : r } }`
const visit = async (...a) => { const h = await visit_(...a); await h.send('Page.addScriptToEvaluateOnNewDocument', { source: LEAD }); await h.reload(); return h }
const enter = async (sample, who, phone = PHONE) => { const h = await visit(sample.address, '/', phone, who); if (!phone) await desk(h); await h.signIn(sample[who], sample.password); await h.sees({ text: 'Szia, ' }); return h }
const top = h => h.run(`document.activeElement?.blur()`)

/** Everybody in the family is an editor: a link of their own, once, and then name and password. */
const invite = async (sample, name, person, linked = person) => {
  const admin = await visit(sample.address, '/', false, 'admin'); await admin.signIn(sample.admin, sample.password); await admin.sees({ text: 'Szia, ' })
  return admin.run(`(async () => { const { people, relations } = await fetch('/api/tree').then(r => r.json()), kin = (p, side) => relations.some(r => r.type.includes('parent') && r[side] === p.id)
    const taken = new Set((await fetch('/api/admin/members').then(r => r.json())).accounts.map(m => m.person_id))
    const me = people.find(p => !p.is_placeholder && p.birth_year > 1950 && !p.death_year && !p.death_date && !taken.has(p.id) && ${person ? 'kin(p, "a") && kin(p, "b")' : 'true'})
    if (!me) throw new Error('nobody in the sample has both parents and a child')
    const r = await fetch('/api/admin/invitations', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: ${JSON.stringify(name)}, role: 'editor', person_id: ${linked ? 'me.id' : 'null'} }) })
    if (r.status !== 201) throw new Error('invitation ' + r.status); return { me, link: (await r.json()).path } })()`)
}
const accept = async (h, name) => {
  await h.sees('input[name=again]'); await h.type('[name=username]', name); await h.type('[name=new-password]', SECRET); await h.type('[name=again]', SECRET)
  await h.run(`document.activeElement.blur(); document.querySelectorAll('*').forEach(e => { if (e.scrollTop) e.scrollTop = 0 })`)
}

const first = sample => async () => {
  const { me, link } = await invite(sample, 'Zoltán', true, false), h = await visit(sample.address, link, PHONE, 'relative')
  await accept(h, CALLED); await shot(h, 'belepes', ['[name=username]', '[name=new-password]', { text: 'Elfogadom a meghívót' }])
  // Who comes in without being linked to a person, as with the family's code, says who they are.
  await h.tap({ text: 'Elfogadom a meghívót' }); await h.sees({ text: 'Ki vagy a családfában?' }); await h.type(SEARCH, me.first_name); await h.sees(`[data-person="${me.id}"]`); await top(h)
  await shot(h, 'ki-vagy', [SEARCH, `[data-person="${me.id}"]`]); await h.tap(`[data-person="${me.id}"]`); await h.tap({ text: 'Ez én vagyok' }); await h.sees('.print[data-root]')
  await h.go('#/home'); await h.sees({ text: 'Megnyitom a családfát' }); await sleep(500)
  await shot(h, 'kezdolap', [{ text: 'Megnyitom a családfát' }, 'main a[href="#/send"]', '.ui-search', 'header button[aria-label="Továbbiak"]', 'nav a[href="#/photos"]'])

  await h.tap({ text: 'Megnyitom a családfát' }); await h.sees('.print[data-root]'); await sleep(500)
  await shot(h, 'csaladfa', ['.print[data-root]', '.tree-handle[aria-expanded=false]', { in: '.tree-tools', text: 'Vissza hozzám' }])
  await h.tap('.print[data-root]'); await h.sees('.person-head'); await sleep(400)
  await shot(h, 'adatlap', [{ text: 'Teljes oldal' }, 'article button[aria-label="Szerkesztés"]'])
  await h.back(); await h.go('#/home')

  await h.tap('.ui-search'); await h.sees(`[role=dialog] ${SEARCH}`); await h.type(`[role=dialog] ${SEARCH}`, 'Mária'); await h.sees('[role=dialog] [data-person], [role=dialog] a[href*="person"]')
  await shot(h, 'kereses', [`[role=dialog] ${SEARCH}`, '[role=dialog] :is([data-person], a[href*="person"])'])
  const about = await h.run(`Number(document.querySelector('[role=dialog] [data-person]')?.dataset.person)`)
  await h.back(); await h.go(`#/person/${about}`); await h.sees({ text: 'Szerkesztés' })
  await shot(h, 'szemely', [{ text: 'Szerkesztés' }]); await h.tap({ text: 'Szerkesztés' }); await h.sees('[role=dialog] [name=nickname]')
  await h.type('[role=dialog] [name=nickname]', 'Mari néni'); await top(h)
  await shot(h, 'atiras', ['[role=dialog] [name=nickname]', { in: '[role=dialog]', text: 'A vázlatomba' }])
  await h.tap({ in: '[role=dialog]', text: 'A vázlatomba' }); await h.gone('[role=dialog]'); await h.go('#/home'); await h.sees('[data-draft-bar]'); await sleep(5000)
  await shot(h, 'vazlat-sav', ['[data-draft-bar] a', '[data-draft-bar] button'])
  await h.tap('[data-draft-bar] button'); await h.sees('[role=dialog]'); await sleep(300)
  await shot(h, 'kozzetetel', ['[role=dialog] footer button:last-child']); await h.tap('[role=dialog] footer button:last-child'); await h.gone('[data-draft-bar]')

  await sleep(6000)       // what it said about the last step has gone
  await shot(h, 'foto-1', ['main a[href="#/send"]']); await h.tap('main a[href="#/send"]'); await h.sees({ text: 'Fényképek kiválasztása' })
  // Two pictures of the sample, mirrored, so that they are photos the hub does not have.
  const paths = []
  for (const i of [3, 9]) {
    const base64 = await h.run(`(async () => { const a = await fetch('/api/photos').then(r => r.json()), p = a.photos.filter(p => p.width > p.height)[${i}]
      const bitmap = await createImageBitmap(await fetch('/api/images/' + p.id + '/view?max_size=1280&project=' + a.tree).then(r => { if (!r.ok) throw new Error('photo ' + r.status); return r.blob() }))
      const c = document.createElement('canvas'); c.width = bitmap.width; c.height = bitmap.height; const g = c.getContext('2d'); g.scale(-1, 1); g.drawImage(bitmap, -c.width, 0); return c.toDataURL('image/jpeg', .9).split(',')[1] })()`)
    const path = join(files, `nyaralas-${i}.jpg`); writeFileSync(path, Buffer.from(base64, 'base64')); paths.push(path)
  }
  await choose(h, paths); await h.until('no pictures', `document.querySelectorAll('[data-sending] img').length === 2`); await top(h)
  await shot(h, 'foto-2', [{ text: '2 kép küldése' }])
  await h.tap({ text: '2 kép küldése' }); await h.sees({ text: 'Még egy lépés van hátra' }); await sleep(400); await shot(h, 'foto-3', [{ text: 'Közzéteszem' }])
  await h.tap({ text: 'Közzéteszem' }); await h.sees('[role=dialog]'); await h.tap('[role=dialog] footer button:last-child'); await h.gone('[data-draft-bar]')

  // The same person at a computer, with the name and the password from the phone.
  const c = await visit(sample.address, '/', false, 'relative'); await desk(c); await c.signIn(CALLED, SECRET); await c.sees({ text: 'Szia, ' })
  await shot(c, 'gep-kezdolap', ['a[href="#/tree"]', '.ui-search', 'a[href="#/send"]', { text: 'Beállítások' }])
  await c.tap({ text: 'Beállítások' }); await c.sees('[role=dialog]'); await sleep(300); await shot(c, 'gep-beallitas', ['[role=dialog] [data-name]']); await c.back()
  await c.go('#/tree'); await c.sees('[data-node]'); await c.go(`#/tree/${me.id}`); await c.sees('.person-panel'); await settled(c)
  await c.run(`[...document.querySelectorAll('[data-node]')].find(e => e.textContent.includes('${me.first_name}')).dataset.node = 'me'`)
  await shot(c, 'gep-fa', ['[data-node=me]', '.person-panel h2', { text: 'Visszaállítás' }])
  await c.go('#/home'); await c.tap('.ui-search'); await c.type(`[role=dialog] ${SEARCH}`, 'Mária'); await c.sees('[role=dialog] :is([data-person], a[href*="person"])')
  await shot(c, 'gep-kereses', [`[role=dialog] ${SEARCH}`, '[role=dialog] :is([data-person], a[href*="person"])']); await c.back()
  await c.go(`#/person/${about}`); await c.sees('.person-panel'); await settled(c); await shot(c, 'gep-szemely', [{ in: '.person-panel', text: 'Szerkesztés' }, { in: '.person-panel', text: 'Megjegyzések' }, { in: '.person-panel', text: 'A fában' }])
  await c.go('#/send'); await c.sees({ text: 'Fényképek kiválasztása' }); await choose(c, paths); await c.until('no pictures', `document.querySelectorAll('[data-sending] img').length === 2`); await top(c)
  await shot(c, 'gep-foto', ['a[href="#/send"]', { text: '2 kép küldése' }])
}

/** A face without a name, an event, the whole tree, a note: what the questions of the guide are about. */
const asker = sample => async () => {
  const { link } = await invite(sample, 'Eszter', false), h = await visit(sample.address, link, false, 'asker'); await desk(h)
  await accept(h, 'mintaeszter'); await h.tap({ text: 'Elfogadom a meghívót' }); await h.tap({ text: 'Majd később' }); await h.sees('a[href="#/tree"]')
  const get = path => h.run(`fetch('/api${path}').then(r => r.json())`), { photos } = await get('/photos')
  let photo, face
  for (const p of photos) { const one = await get(`/photos/${p.id}`); face = one.faces.find(f => !f.person); if (face && one.faces.length > 2 && one.faces.length < 9) { photo = p; break } }
  const known = (await get(`/photos/${photo.id}`)).faces.find(f => f.person), picture = `.desk img[src*="/images/${photo.id}/"]`
  await h.go(`#/photos/${known.person.id}`); await h.sees(picture); await settled(h); await h.run(`document.querySelector('${picture}').click()`); await h.sees(`[data-row="${face.id}"]`); await settled(h)
  await h.run(`document.querySelector('[data-row="${face.id}"]').scrollIntoView({ block: 'center' })`)
  await shot(h, 'gep-nevek', [`[data-row="${face.id}"] button`])
  await h.tap(`[data-row="${face.id}"] button`); await h.until('nothing asks for a name', `document.activeElement?.matches('input')`)
  await h.run(`document.activeElement.dataset.asks = 1`); await h.send('Input.insertText', { text: 'Gábor' }); await settled(h)
  await h.run(`[...document.querySelectorAll('button, [role=option], li')].filter(e => e.getClientRects().length && e.textContent.includes('Példaházy Gábor')).pop().dataset.found = 1`)
  await shot(h, 'gep-ki-ez', ['[data-asks]', '[data-found]'])
  await h.reload(); await h.go('#/home'); await h.sees({ text: 'Szia, ' })
  const event = await gathering(h)
  await h.go('#/events'); await h.sees({ text: event.title }); await settled(h); await shot(h, 'gep-esemenyek', ['a[href="#/events"]'])
  await h.go(`#/event/${event.id}`); await h.sees({ text: 'Rejtekhelyi Zsófia' }); await settled(h); await shot(h, 'gep-esemeny')
  await h.go('#/tree'); await h.sees('[data-node]'); await settled(h)
  await h.tap({ text: 'Oldalágak: távolabbi rokonok is' }); await settled(h); await shot(h, 'gep-oldalagak', [{ text: 'Oldalágak: távolabbi rokonok is' }, { text: 'Az egész fa' }])
  await h.tap({ text: 'Az egész fa' }); await h.sees({ text: 'Csak a közeliek' }); await settled(h); await shot(h, 'gep-egesz-fa', [{ text: 'Csak a közeliek' }, { text: 'Mind' }, { text: 'Személyek listája' }])
  const { people } = await get('/tree'), about = people.find(p => p.first_name?.startsWith('Mária') && p.birth_date) ?? people.find(p => p.birth_date)
  await h.go(`#/person/${about.id}`); await h.tap({ in: '.person-panel', text: 'Megjegyzések' }); await settled(h); await shot(h, 'gep-megjegyzes', [{ in: '.person-panel', text: 'Megjegyzések' }, { in: '.person-panel', text: '+ Hozzáad' }])
}
const gathering = h => h.run(`fetch('/api/timeline').then(r => r.json()).then(t => t.events.find(e => e.title === 'Családi találkozó'))`)
const settled = async h => { await h.page.idle(400); await sleep(700) }

/** An editor at a computer; the sample gives them a draft and has them reviewed, which a new editor is not. */
const editor = sample => async () => {
  const boss = await enter(sample, 'admin', false)
  await boss.run(`(async () => { const one = (await fetch('/api/admin/members').then(r => r.json())).accounts.find(a => a.name === ${JSON.stringify(sample.editor)}); const { status } = await fetch('/api/admin/members/' + one.id + '/publishes', { method: 'PUT', body: '{"publishes": true}', headers: { 'Content-Type': 'application/json' } }); if (status !== 204) throw new Error('publishes ' + status) })()`)
  const c = await enter(sample, 'editor', false), { people } = await c.run(`fetch('/api/tree').then(r => r.json())`), gabor = people.find(p => p.first_name === 'Gábor')
  await c.go(`#/tree/${gabor.id}`); await c.sees('.person-panel'); await settled(c)
  await shot(c, 'gep-szerkeszto', [{ in: '[data-strip]', text: 'Mi változott?' }, { in: '.person-panel', text: 'Szerkesztés' }, { in: '[data-strip]', text: 'Közzéteszem' }])
  await c.tap({ in: '.person-panel', text: 'Szerkesztés' }); await c.sees({ in: '.fixed', text: 'Mentés' }); await settled(c); await shot(c, 'gep-szerkesztes', [{ in: '.fixed', text: 'Mentés' }])
  await c.reload(); await c.go('#/draft'); await c.sees('[data-change]'); await settled(c); await shot(c, 'gep-vazlat', [{ in: '[data-change]', text: 'Visszavonom' }, { in: 'main', text: 'Közzéteszem' }])
  const event = await gathering(c)
  await c.go('#/events'); await c.sees({ text: 'Új esemény' }); await settled(c); await shot(c, 'gep-uj-esemeny', ['a[href="#/events"]', { text: 'Új esemény' }])
  await c.go(`#/event/${event.id}`); await c.tap({ text: 'Esemény szerkesztése' }); await c.sees({ in: '.fixed', text: 'Mentés' }); await settled(c)
  await shot(c, 'gep-esemeny-szerkesztes', [{ in: '.fixed', text: 'Fotók hozzáadása' }, { in: '.fixed', text: 'Személyek hozzáadása' }, { in: '.fixed', text: 'Mentés' }])
}

try {
  await ready
  const sample = await hub('guide'), only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1].split(',') : null
  await together({ first: first(sample), asker: asker(sample), editor: editor(sample) }, only, fail)
} catch (e) { fail('start', e.message) } finally { await stop(); rmSync(files, { recursive: true, force: true }) }
console.log([`${save()} pictures in ${out}`, ...failures].join('\n'))
process.exitCode = failures.length ? 1 : 0
