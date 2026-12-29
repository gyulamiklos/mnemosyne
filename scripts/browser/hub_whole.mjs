// The whole end-to-end check of docs/specs/2026-12-24-shared-hub.md in one go. Points 1 to 8 are
// tests/test_hub_whole.py, played by hub_whole.py; point 9 is here: the hub that is left after them on
// a phone, 390 × 844 with fingers, as a viewer, an editor and a guest. Nothing scrolls sideways, nothing
// is too small for a finger or too pale to read, and the consoles stay empty.
//
//   cd frontend && npm run build:hub && cd .. && node scripts/browser/hub_whole.mjs [--out <folder> for pictures]
import { mkdirSync } from 'node:fs'
import { hands } from './hub_hands.mjs'

const at = process.argv.indexOf('--out'), out = at < 0 ? undefined : process.argv[at + 1]
if (out) mkdirSync(out, { recursive: true })
const failures = []
const fail = (where, what) => { failures.push(`${where}: ${what}`); console.log(`  ✗ ${where}: ${what}`) }
const { hub, visit, stop, checkPages, ready } = hands({ fail, out, script: 'hub_whole.py' })

async function member(sample, role) {
  const h = await visit(sample.address, role === 'viewer' ? sample.viewerLink : '/', true, role)
  h.expect('/api/session')
  if (role === 'viewer') { await h.until('the personal link opens nothing', `!!document.querySelector('button')`); if (!await h.run(`!!document.querySelector('nav')`)) await h.tap('button') }
  else await h.signIn(sample.editor, sample.password)
  await h.sees({ text: 'Szia, ' }); await h.see('home')
  const get = path => h.run(`fetch('/api${path}').then(r => r.json())`)
  const clara = (await get('/persons')).find(p => p.first_name === 'Clara'), { events } = await get('/timeline'), honey = events.find(e => e.title === 'First honey')
  if (clara.occupation !== 'beekeeper since 1930' || !honey) throw new Error('what was accepted in points 3 to 5 is not there')
  await h.tap('nav a[href="#/tree"]'); await h.sees('.print[data-root]'); await h.see('tree')
  await h.go(`#/person/${clara.id}`); await h.sees({ text: 'Élete' }); await h.until('the person page does not say what C has written', `document.querySelector('main').innerText.includes('beekeeper since 1930')`); await h.see('person')
  await h.tap('nav a[href="#/photos"]'); await h.sees('main [data-photo] img'); await h.see('photos')
  await h.tap('main [data-photo]'); await h.sees('.photo-stage'); await h.see('photo'); await h.back(); await h.gone('.photo-stage')
  await h.go('#/events'); await h.sees({ in: 'main', text: 'First honey' }); await h.see('events')
  await h.tap(`main a[href="#/event/${honey.id}"]`); await h.sees('main [data-photo]'); await h.see('event')
}

async function guest(sample) {
  const h = await visit(sample.address, sample.guestLink, true, 'guest')
  await h.tap('button'); await h.sees({ text: 'Fényképek kiválasztása' }); await h.see('page')
}

try {
  await ready
  console.log('points 1 to 8, about a minute')
  const sample = await hub('whole')
  console.log('point 9')
  await Promise.all([['viewer', member], ['editor', member], ['guest', guest]].map(([who, way]) => way(sample, who).catch(e => fail(who, e.message))))
  checkPages()
} catch (e) { fail('the check', e.message) } finally { await stop() }
console.log(failures.length ? `FAILED: ${failures.length}` : 'OK: points 1 to 9')
process.exit(failures.length ? 1 : 0)
