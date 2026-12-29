// An administrator takes pages out of the menu of the hub: they are gone for everybody, their address leads home,
// one event still opens, and they come back. Against a real hub with the invented family.
//
//   cd frontend && npm run build:hub && cd .. && node scripts/browser/hub_pages.mjs [--out <folder> for pictures]
import { mkdirSync } from 'node:fs'
import { hands } from './hub_hands.mjs'

const i = process.argv.indexOf('--out'), out = i < 0 ? undefined : process.argv[i + 1]
if (out) mkdirSync(out, { recursive: true })
const failures = [], fail = (where, what) => { failures.push(what); console.log(`  ✗ ${where}: ${what}`) }
const { hub, visit, stop, checkPages, ready } = hands({ fail, out })
const RAIL = page => `#rail a[href="#/${page}"]`, FOOT = page => `nav a[href="#/${page}"]`
const turn = (h, name) => h.tap({ in: '[data-pages]', text: name })
// Also while a sheet lies over the menu, when `gone` would only mean that it cannot be reached.
const out_of = (h, link) => h.until(`still in the menu: ${link}`, `!document.querySelector(${JSON.stringify(link)})`)
const home = h => h.sees({ in: 'main', text: 'Újdonságok' })
try {
  await ready
  const sample = await hub('pages')
  const enter = async (phone, name, who) => { const h = await visit(sample.address, '/', phone, name); h.expect('401'); await h.signIn(who, sample.password); await h.sees({ text: 'Szia, ' }); return h }
  const [a, small, e] = await Promise.all([enter(false, 'administrator', sample.admin), enter(true, 'phone', sample.admin), enter(false, 'editor', sample.editor)])
  for (const page of ['photos', 'events', 'documents', 'connections']) await a.sees(RAIL(page))

  await a.tap({ text: 'Megjelenés és nyelv' }); await a.sees({ in: '[data-pages]', text: 'Oldalak a menüben' })
  await turn(a, 'Kapcsolatok'); await out_of(a, RAIL('connections')); await turn(a, 'Események'); await out_of(a, RAIL('events')); await a.see('switched-off')
  await a.escape(); await a.sees(RAIL('photos')); await a.sees(RAIL('documents'))
  await a.go('#/connections'); await home(a)
  const event = await a.run(`fetch('/api/timeline').then(r => r.json()).then(t => t.events[0].id)`)
  await a.go(`#/event/${event}`); await a.sees('[data-strip], main'); await a.until('one event does not open', `location.hash === '#/event/${event}' && !document.querySelector('main').textContent.includes('Újdonságok')`)

  // The others are told: at once when they open the page.
  await e.reload(); await e.sees(RAIL('photos')); await out_of(e, RAIL('connections')); await out_of(e, RAIL('events')); await e.tap({ text: 'Megjelenés és nyelv' }); await e.sees('[data-name]'); await e.gone('[data-pages]')
  await small.reload(); await small.sees(FOOT('photos')); await out_of(small, FOOT('events')); await small.tap({ text: 'Továbbiak' }); await small.sees('[data-pages]'); await small.run(`document.querySelector('[data-pages]').scrollIntoView()`); await small.see('phone')

  await turn(small, 'Események'); await turn(small, 'Kapcsolatok'); await small.sees({ in: '[data-pages]', text: 'Kapcsolatok' })
  await small.until('they are not switched on again', `[...document.querySelectorAll('[data-pages] [role=switch]')].every(s => s.ariaChecked === 'true')`)
  await a.reload(); await a.sees(RAIL('events')); await a.sees(RAIL('connections'))
  checkPages()
} catch (error) { fail('hub', error.message) } finally { await stop() }
console.log(failures.length ? `FAILED (${failures.length})` : 'OK')
process.exit(failures.length ? 1 : 0)
