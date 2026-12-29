// An editor hears on every page that their changes are not public yet, and can submit them from there; an editor
// who was made an administrator still finds the draft they had. Against a real hub with the invented family.
//
//   cd frontend && npm run build:hub && cd .. && node scripts/browser/hub_draft_bar.mjs [--out <folder> for pictures] [--only phone,computer]
import { mkdirSync } from 'node:fs'
import { hands } from './hub_hands.mjs'

const opt = name => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? undefined : process.argv[i + 1] }
const out = opt('out'), only = opt('only')?.split(',') ?? ['phone', 'computer']
if (out) mkdirSync(out, { recursive: true })
const failures = [], fail = (where, what) => { failures.push(what); console.log(`  ✗ ${where}: ${what}`) }
const { hub, visit, stop, checkPages, ready } = hands({ fail, out })
const BAR = '[data-draft-bar]', SUBMIT = { in: BAR, text: 'Beküldöm átnézésre' }
/** The page begins under the bar, and the bar is at the top of the screen. */
const above = h => h.until('the bar is not above the page', `(() => { const b = document.querySelector('${BAR}')?.getBoundingClientRect(), m = document.querySelector('main')?.getBoundingClientRect(); return b && m && b.top === 0 && m.top >= b.bottom - 1 && m.height > 200 })()`)
const enter = async (sample, phone, name, who) => { const h = await visit(sample.address, '/', phone, name); h.expect('401'); await h.signIn(who, sample.password); return h }

async function whole(name, phone) {
  const sample = await hub(name)
  const h = await enter(sample, phone, `${name}-editor`, sample.editor)
  // Those the desk draws have its own bar.
  const plain = phone ? ['home', 'tree', 'people', 'photos', 'events', 'send', 'settle'] : ['home', 'send', 'settle'], desk = phone ? [] : ['tree', 'people', 'photos', 'events', 'documents']
  for (const page of plain) { await h.go(`#/${page}`); await h.sees({ in: BAR, text: '2 változásodat még csak te látod.' }); await above(h); await h.see(page) }
  for (const page of desk) { await h.go(`#/${page}`); await h.sees('[data-strip=draft]'); await h.gone(BAR) }
  await h.go('#/draft'); await h.sees('[data-change]'); await h.gone(BAR)

  // Made an administrator with the draft still open, by the other one.
  const boss = await enter(sample, false, `${name}-administrator`, sample.admin)
  await boss.sees({ text: 'Szia, Eszter!' })
  const role = to => boss.run(`(async () => { const all = await (await fetch('/api/admin/members')).json(); const one = all.accounts.find(a => a.name === ${JSON.stringify(sample.editor)}); return (await fetch('/api/admin/members/' + one.id + '/role', { method: 'PUT', body: JSON.stringify({ role: '${to}' }), headers: { 'Content-Type': 'application/json' } })).status })()`)
  if (await role('administrator') !== 204) throw new Error('the role does not change')
  await h.reload(); await h.go('#/home'); await h.sees({ in: BAR, text: '2 korábbi változásod még nincs a fában.' }); await above(h); await h.see('promoted')
  await h.go('#/tree'); await h.sees(BAR); await h.see('promoted-tree')
  await h.tap(`${BAR} a`); await h.sees('[data-change]'); await h.gone({ in: 'main', text: 'Szerkesztés' }); await h.see('promoted-draft')

  // Submitted from a page that is not the draft, and accepted by themselves.
  await h.go('#/send'); await h.tap(SUBMIT); await h.sees({ in: '[role=dialog]', text: 'Az átnézéshez kerül' }); await h.see('submit')
  await h.tap({ in: '[role=dialog]', text: 'Beküldöm átnézésre' }); await h.until('not at the review', `location.hash === '#/review'`); await h.gone(BAR); await h.sees({ in: 'main', text: sample.editor })

  // An editor again, whose next change says it once more.
  if (await role('editor') !== 204) throw new Error('the role does not change back')
  await h.reload(); await h.go('#/home'); await h.sees({ text: 'A javaslatod átnézésre vár' }); await h.gone(BAR)
}

let done = 0
await ready
await Promise.all(only.map(name => whole(name, name === 'phone').then(() => { done++ }, error => fail(name, error.message))))
checkPages()
await stop()
console.log(failures.length || done !== only.length ? `FAILED (${failures.length})` : 'OK')
process.exit(failures.length || done !== only.length ? 1 : 0)
