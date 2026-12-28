// The pictures of the relatives' guide (docs/utmutato/): what somebody who got the family's code sees on
// a phone, from the first tap to a photo that was sent, and the same at a computer (`gep-…`); then what a
// viewer, an editor and an administrator do at a computer, and a guest on a phone. A real hub with the invented family; nobody in the pictures exists. After a change of the
// hub's look this script is run again and the marks move along (guide_shots.mjs).
//
//   cd frontend && npm run build:hub && cd .. && node scripts/relatives_guide.mjs [--only first,viewer,editor,administrator,guest] [--out docs/utmutato/kepek]
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sleep } from './chrome.mjs'
import { shooter, together } from './guide_shots.mjs'
import { hands } from './hub_hands.mjs'

const at = process.argv.indexOf('--out'), out = at < 0 ? join(import.meta.dirname, '../docs/utmutato/kepek') : process.argv[at + 1]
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

const first = sample => async () => {
  const admin = await visit(sample.address, '/', false, 'admin')
  await admin.signIn(sample.admin, sample.password); await admin.sees({ text: 'Szia, ' })
  const { people, relations } = await admin.run(`fetch('/api/tree').then(r => r.json())`)
  const members = await admin.run(`fetch('/api/admin/members').then(r => r.json())`)
  const taken = new Set([...members.accounts, ...members.viewers].flatMap(m => [m.person_id, m.claims_id]))
  // Somebody whose parents and child are in the tree as well, so that there is something to see around them.
  const kin = (p, side) => relations.some(r => r.type.includes('parent') && r[side] === p.id)
  const me = people.find(p => !p.is_placeholder && p.birth_year > 1950 && !p.death_year && !p.death_date && !taken.has(p.id) && kin(p, 'a') && kin(p, 'b'))
  if (!me) throw new Error('nobody in the sample has both parents and a child')
  await admin.go('#/members'); await admin.tap(main('Új kód')); await admin.type('[name=code]', 'Nagycsalád')
  await admin.tap(inside('Elkészítem a kódot')); await admin.sees('[name=link]')
  const link = await admin.run(`document.querySelector('[name=link]').value`); await admin.tap(inside('Kész'))

  const h = await visit(sample.address, link.replace(sample.address, ''), PHONE, 'relative')
  await h.sees('input[name=again]')
  await h.type('[name=username]', CALLED); await h.type('[name=new-password]', SECRET); await h.type('[name=again]', SECRET)
  await h.run(`document.activeElement.blur(); document.querySelectorAll('*').forEach(e => { if (e.scrollTop) e.scrollTop = 0 })`)
  await shot(h, 'belepes', ['[name=username]', '[name=new-password]', { text: 'Belépek' }])
  await h.tap({ text: 'Belépek' }); await h.sees({ text: 'Ki vagy a családfában?' })
  await h.type(SEARCH, me.first_name); await h.sees(`[data-person="${me.id}"]`)
  await shot(h, 'ki-vagy', [SEARCH, `[data-person="${me.id}"]`])
  await h.tap(`[data-person="${me.id}"]`); await h.sees({ text: 'Ez én vagyok' }); await h.tap({ text: 'Ez én vagyok' })
  await h.sees('[data-newcomer]'); await shot(h, 'varakozas', ['[data-newcomer]'])

  const other = await enter(sample, 'admin', false); await other.go('#/members'); await other.sees('[data-newcomer]'); await settled(other); await shot(other, 'gep-uj-tag', [{ in: '[data-newcomer]', text: 'Jóváhagyom' }, { in: '[data-newcomer]', text: 'Részletek' }])
  await admin.reload(); await admin.go('#/members'); await admin.tap({ in: '[data-newcomer]', text: 'Jóváhagyom' }); await admin.gone('[data-newcomer]')
  await h.reload(); await h.go('#/home'); await h.sees({ text: 'Szia, ' }); await h.gone('[data-newcomer]')
  await shot(h, 'kezdolap', [{ text: 'Megnyitom a családfát' }, '.ui-search', 'header button[aria-label="Továbbiak"]', 'nav a[href="#/photos"]'])

  await h.tap({ text: 'Megnyitom a családfát' }); await h.sees('.print[data-root]'); await sleep(500)
  await shot(h, 'csaladfa', ['.print[data-root]', '.tree-handle[aria-expanded=false]', { in: '.tree-tools', text: 'Vissza hozzám' }])
  await h.tap('.print[data-root]'); await h.sees('.person-head'); await sleep(400)
  await shot(h, 'adatlap', [{ text: 'Teljes oldal' }])
  await h.back(); await h.go('#/home')

  await h.tap('.ui-search'); await h.sees(`[role=dialog] ${SEARCH}`); await h.type(`[role=dialog] ${SEARCH}`, 'Mária'); await h.sees('[role=dialog] [data-person], [role=dialog] a[href*="person"]')
  await shot(h, 'kereses', [`[role=dialog] ${SEARCH}`, '[role=dialog] :is([data-person], a[href*="person"])'])

  const about = await h.run(`Number(document.querySelector('[role=dialog] [data-person]')?.dataset.person)`)
  await h.back(); await h.go(`#/person/${about}`); await h.sees({ text: 'Tudok valamit' })
  await shot(h, 'szemely', [{ text: 'Tudok valamit' }]); await h.tap({ text: 'Tudok valamit' }); await h.sees('[role=dialog] textarea')
  await h.type('[role=dialog] textarea', 'Minden nyáron nála szedtük a meggyet, és este lekvárt főztünk.'); await h.run('document.activeElement.blur()')
  await shot(h, 'tortenet', ['[role=dialog] textarea', '[role=dialog] footer button:last-child'])
  await h.back(); await h.go('#/home')

  await h.tap('header button[aria-label="Továbbiak"]'); await h.sees('[role=dialog]')
  await shot(h, 'tovabbiak', ['[role=dialog] a[href="#/send"]', '[role=dialog] [role=group], [role=dialog] [role=radiogroup]'])
  await h.tap('[role=dialog] a[href="#/send"]'); await h.sees({ text: 'Fényképek kiválasztása' })
  // Two pictures of the sample, mirrored, so that they are photos the hub does not have.
  const paths = []
  for (const i of [3, 9]) {
    const base64 = await h.run(`(async () => { const a = await fetch('/api/photos').then(r => r.json()), p = a.photos.filter(p => p.width > p.height)[${i}]
      const bitmap = await createImageBitmap(await fetch('/api/images/' + p.id + '/view?max_size=1280&project=' + a.tree).then(r => { if (!r.ok) throw new Error('photo ' + r.status); return r.blob() }))
      const c = document.createElement('canvas'); c.width = bitmap.width; c.height = bitmap.height; const g = c.getContext('2d'); g.scale(-1, 1); g.drawImage(bitmap, -c.width, 0); return c.toDataURL('image/jpeg', .9).split(',')[1] })()`)
    const path = join(files, `nyaralas-${i}.jpg`); writeFileSync(path, Buffer.from(base64, 'base64')); paths.push(path)
  }
  await choose(h, paths); await h.until('no pictures', `document.querySelectorAll('[data-sending] img').length === 2`)
  await h.type('textarea[name=note]', '2019 nyara. Az első képen Lilla és Olivér.'); await h.run('document.activeElement.blur()')
  await shot(h, 'foto-2', ['textarea[name=note]', { text: '2 kép küldése' }])
  await h.tap({ text: '2 kép küldése' }); await h.sees({ text: 'Köszönjük' }); await shot(h, 'foto-3')
  arrived()

  // The same person at a computer, with the name and the password from the phone.
  const c = await visit(sample.address, '/', false, 'relative'); await desk(c); await c.signIn(CALLED, SECRET); await c.sees({ text: 'Szia, ' })
  await shot(c, 'gep-kezdolap', ['a[href="#/tree"]', '.ui-search', 'a[href="#/send"]', { text: 'Megjelenés és nyelv' }])
  await c.tap({ text: 'Megjelenés és nyelv' }); await c.sees('[role=dialog]'); await sleep(300); await shot(c, 'gep-beallitas', ['[role=dialog] [data-name]']); await c.back()
  await c.go('#/tree'); await c.sees('[data-node]'); await c.go(`#/tree/${me.id}`); await c.sees('.person-panel'); await settled(c)
  await c.run(`[...document.querySelectorAll('[data-node]')].find(e => e.textContent.includes('${me.first_name}')).dataset.node = 'me'`)
  await shot(c, 'gep-fa', ['[data-node=me]', '.person-panel h2', { text: 'Visszaállítás' }])
  await c.go('#/home'); await c.tap('.ui-search'); await c.type(`[role=dialog] ${SEARCH}`, 'Mária'); await c.sees('[role=dialog] :is([data-person], a[href*="person"])')
  await shot(c, 'gep-kereses', [`[role=dialog] ${SEARCH}`, '[role=dialog] :is([data-person], a[href*="person"])']); await c.back()
  await c.go(`#/person/${about}`); await c.sees('.person-panel'); await settled(c); await shot(c, 'gep-szemely', [{ in: '.person-panel', text: 'Tudok valamit' }, { in: '.person-panel', text: 'A fában' }])
  await c.tap({ in: '.person-panel', text: 'Tudok valamit' }); await c.type('[role=dialog] textarea', 'Minden nyáron nála szedtük a meggyet, és este lekvárt főztünk.'); await top(c)
  await shot(c, 'gep-tortenet', ['[role=dialog] textarea', '[role=dialog] footer button:last-child']); await c.back()
  await c.go('#/send'); await c.sees({ text: 'Fényképek kiválasztása' }); await choose(c, paths); await c.until('no pictures', `document.querySelectorAll('[data-sending] img').length === 2`)
  await c.type('textarea[name=note]', '2019 nyara. Az első képen Lilla és Olivér.'); await top(c)
  await shot(c, 'gep-foto', ['a[href="#/send"]', 'textarea[name=note]', { text: '2 kép küldése' }])
}

/** Somebody with a personal link: a face without a name, a correction, an event, the whole tree. */
const viewer = sample => async () => {
  const h = await visit(sample.address, sample.viewerLink, false, 'viewer'); await desk(h); await h.tap('button'); await h.sees({ text: 'Szia, ' })
  const get = path => h.run(`fetch('/api${path}').then(r => r.json())`), { photos } = await get('/photos')
  let photo, face
  for (const p of photos) { const one = await get(`/photos/${p.id}`); face = one.faces.find(f => !f.person); if (face && one.faces.length > 2 && one.faces.length < 9) { photo = p; break } }
  const known = (await get(`/photos/${photo.id}`)).faces.find(f => f.person), picture = `.desk img[src*="/images/${photo.id}/"]`
  await h.go(`#/photos/${known.person.id}`); await h.sees(picture); await settled(h); await h.run(`document.querySelector('${picture}').click()`); await h.sees(`[data-row="${face.id}"]`); await settled(h)
  await h.run(`document.querySelector('[data-row="${face.id}"]').scrollIntoView({ block: 'center' })`)
  await shot(h, 'gep-nevek', [`[data-row="${face.id}"] button`])
  await h.tap(`[data-row="${face.id}"] button`); await h.sees({ text: 'Ki ez?' }); await h.type(`[role=dialog] ${SEARCH}`, 'Gábor'); await h.sees('[role=dialog] [data-person]'); await top(h)
  await shot(h, 'gep-ki-ez', [`[role=dialog] ${SEARCH}`, '[role=dialog] [data-person]'])
  await h.reload(); await h.go('#/home'); await h.sees({ text: 'Szia, ' })
  const { people } = await get('/tree'), about = people.find(p => p.first_name?.startsWith('Mária') && p.birth_date) ?? people.find(p => p.birth_date)
  await h.go(`#/person/${about.id}`); await h.tap({ in: '.person-panel', text: 'Tudok valamit' }); await h.tap({ in: '[role=dialog]', text: 'Javítás' })
  await h.run(`(() => { const s = document.querySelector('select[name=field]'); s.value = 'birth_date'; s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
  await h.type('input[name=value]', '1946'); await h.type('input[name=reason]', 'Az anyakönyvi kivonatán ez áll.'); await top(h)
  await shot(h, 'gep-javitas', ['select[name=field]', 'input[name=value]', 'input[name=reason]', '[role=dialog] footer button:last-child'])
  await h.back()
  const event = await gathering(h)
  await h.go('#/events'); await h.sees({ text: event.title }); await settled(h); await shot(h, 'gep-esemenyek', ['a[href="#/events"]'])
  await h.go(`#/event/${event.id}`); await h.sees({ text: 'Rejtekhelyi Zsófia' }); await settled(h); await shot(h, 'gep-esemeny')
  await h.go('#/tree'); await h.sees('[data-node]'); await settled(h); await shot(h, 'gep-egesz-fa', [{ text: 'Mind' }, { text: 'Személyek listája' }])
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

let arrived
const sent = new Promise(done => { arrived = done })
const administrator = sample => async () => {
  const h = await enter(sample, 'admin', false)
  await sent       // the two photos of the first journey are what is looked through
  await h.go('#/review'); await h.sees('[data-proposal]'); await h.until('nothing came from the first journey', `document.querySelectorAll('[data-proposal]').length > 1`)
  const its = await h.run(`'[data-proposal="' + [...document.querySelectorAll('[data-proposal]')].find(e => e.textContent.includes('${CALLED}')).dataset.proposal + '"]'`)
  await shot(h, 'gep-atnezes', [its]); await h.tap(its); await h.sees({ text: 'Elfogadom' }); await shot(h, 'gep-dontes', [{ in: 'main', text: 'Elfogadom' }, { in: 'main', text: 'Elutasítom' }])
  await h.go('#/members'); await h.tap(main('Új kód')); await h.sees(inside('Hogyan jönnek be')); await top(h); await shot(h, 'gep-uj-kod', [inside('Azonnal'), inside('Jóváhagyás után'), inside('Elkészítem a kódot')])
  await h.back(); await h.gone('[role=dialog]'); await h.tap(main('Link egy összejövetelhez')); await h.sees('[name=gathering]'); await h.type('[name=gathering]', 'Nagymama 80. születésnapja'); await top(h)
  await shot(h, 'gep-osszejovetel', ['[name=gathering]', inside('Elkészítem a linket')])
  await h.back(); await h.gone('[role=dialog]')
  const who = await h.run(`fetch('/api/admin/members').then(r => r.json()).then(m => m.viewers[0].id)`)
  await h.tap(`[data-member="${who}"]`); await h.sees('[role=dialog] [data-sight]'); await shot(h, 'gep-tag', ['[data-sight]'])
}

const guest = sample => async () => {
  const h = await visit(sample.address, sample.eventLink, PHONE, 'guest'); await h.tap('button').catch(() => {}); await sleep(500); await shot(h, 'vendeg')
}

try {
  await ready
  const sample = await hub('guide'), only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1].split(',') : null
  if (only && !only.includes('first')) arrived()
  await together(Object.fromEntries(Object.entries({ first, viewer, editor, administrator, guest }).map(([name, go]) => [name, name === 'first' ? () => go(sample)().finally(arrived) : go(sample)])), only, fail)
} catch (e) { fail('start', e.message) } finally { await stop(); rmSync(files, { recursive: true, force: true }) }
console.log([`${save()} pictures in ${out}`, ...failures].join('\n'))
process.exitCode = failures.length ? 1 : 0
