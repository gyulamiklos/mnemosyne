// A script in every text somebody can type (hub_sample.py --hostile), and every page of the hub that
// shows one, as each role, on a phone and on a computer. Nothing may run, and nothing of it may be
// more than letters, nor bring a button or a picture from another site: the Content-Security-Policy would stop a script as well, but it is the second lock.
//
//   cd frontend && npm run build:hub && cd .. && node scripts/browser/hub_attack.mjs [--out <folder> for pictures]
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { hands } from './hub_hands.mjs'

const at = process.argv.indexOf('--out'), out = at < 0 ? undefined : process.argv[at + 1]
if (out) mkdirSync(out, { recursive: true })
const failures = [], seen = {}
const fail = (where, what) => { failures.push(`${where}: ${what}`); console.log(`  ✗ ${where}: ${what}`) }
const { hub, visit, stop, checkPages, ready } = hands({ fail })

async function look(h, page) {
  await h.page.idle(150)
  const found = await h.run(`(() => {
    const all = [...document.querySelectorAll('*')], acts = all.flatMap(e => [...e.attributes].filter(a => /^on/i.test(a.name) || /^\\s*(javascript|data:text)/i.test(a.value) && /^(href|src|action|xlink:href)$/i.test(a.name)).map(a => e.tagName + ' ' + a.name))
    const foreign = [...document.querySelectorAll('.foreign, [style="top:0"], img[src*="elsewhere.example"]')].map(e => e.tagName)
    return { ran: !!window.ranHere, acts, foreign, scripts: [...document.scripts].filter(s => !s.src).length, shown: document.body.innerText.includes('onerror=') || [...document.querySelectorAll('input, textarea')].some(i => i.value.includes('onerror=')) }
  })()`)
  if (found.ran) fail(h.where, `${page}: a script has run`)
  if (found.acts.length) fail(h.where, `${page}: ${[...new Set(found.acts)].join(', ')}`)
  if (found.foreign.length) fail(h.where, `${page}: a text brought ${[...new Set(found.foreign)].join(', ')}`)
  if ([...h.page.asked].some(a => a.includes('elsewhere.example'))) fail(h.where, `${page}: another site was asked`)
  if (found.scripts) fail(h.where, `${page}: a script stands in the page`)
  if (found.shown) (seen[h.where] ??= []).push(page)
  if (out) writeFileSync(join(out, `${h.where.replaceAll(' ', '-')}-${page.replace(/\W+/g, '-')}.png`), await h.page.shot())
}

async function member(sample, role, phone) {
  const h = await visit(sample.address, role === 'viewer' ? sample.viewerLink : '/', phone, role)
  h.expect('/api/session', `${sample.address}/x`)     // the picture that is none: allowed in a note, and only from the hub itself
  if (role === 'viewer') { await h.until('the personal link opens nothing', `!!document.querySelector('button')`); if (!await h.run(`!!document.querySelector('nav')`)) await h.tap('button') }
  else await h.signIn(sample[role], sample.password)
  await h.until('the home page does not open', `!!document.querySelector('nav a[href="#/photos"]')`); await look(h, 'home')
  const get = path => h.run(`fetch('/api${path}').then(r => r.json())`)
  const people = await get('/persons'), me = people.find(p => p.first_name?.startsWith('Eszter')), postman = people.find(p => p.first_name?.startsWith('Piroska'))
  const { photos } = await get('/photos'), { events } = await get('/timeline')
  const pages = ['tree', `tree/${me.id}?sheet=${me.id}`, 'people', `person/${me.id}`, `person/${postman.id}`, 'photos', `photos?photo=${photos[0].id}`, 'events', `event/${events[0].id}`, 'documents', 'connections', 'send', 'home?search=1', 'home?menu=1',
    ...role === 'viewer' ? [`person/${me.id}?give=1`] : ['draft', `person/${me.id}?edit=${me.id}`], ...role === 'admin' ? ['members', 'review', 'history'] : []]
  if (role === 'admin') for (const i of (await get('/review')).items) pages.push(`review/${i.what === 'contribution' ? 'sent-' : ''}${i.id}`)
  for (const page of pages) { await h.go(`#/${page}`); await look(h, page) }
}

async function guest(sample) {
  const h = await visit(sample.address, sample.eventLink, true, 'guest')
  await h.tap('button'); await h.sees({ text: 'Fényképek kiválasztása' }); await look(h, 'upload')
}

try {
  await ready
  const sample = await hub('hostile', '--hostile')
  await Promise.all([...['viewer', 'editor', 'admin'].flatMap(role => [true, false].map(phone => [role, () => member(sample, role, phone)])), ['guest', () => guest(sample)]]
    .map(([who, way]) => way().catch(e => fail(who, e.message))))
  for (const [where, pages] of Object.entries(seen)) console.log(`${where}: shown as letters on ${pages.length} pages: ${pages.join(', ')}`)
  if (Object.values(seen).flat().length < 40) fail('the check', 'the texts are hardly shown anywhere, so this proves little')
  checkPages()
} catch (e) { fail('the check', e.message) } finally { await stop() }
console.log(failures.length ? `FAILED: ${failures.length}` : 'OK')
process.exit(failures.length ? 1 : 0)
