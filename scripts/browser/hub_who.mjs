// Who one is in the tree, asked of those whose choice counts at once, on a real hub with the invented family. With the code
// for editors: the question, the choice, and the tree opens on them, also after they come back. With a personal invitation:
// *Later*, the tree says of nobody that it is the reader, the line on the first page, somebody who is taken, then
// themselves. Whom the invitation has linked is not asked, and a newcomer still reads that an administrator will check it.
// With fingers at 390 × 844 and with a mouse at 1440 × 900.
//
//   cd frontend && npm run build:hub && cd .. && node scripts/browser/hub_who.mjs [--out <folder> for pictures] [--only 390,1440]
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { hands } from './hub_hands.mjs'

const opt = name => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? undefined : process.argv[i + 1] }
const out = opt('out'), only = opt('only')?.split(',') ?? ['390', '1440'], failures = [], steps = {}
if (out) mkdirSync(out, { recursive: true })
const fail = (where, what) => { failures.push(`${where}: ${what}`); console.log(`  ✗ ${where}: ${what}`) }
const { hub, visit, stop, checkPages, pages, ready } = hands({ fail, out })
const check = (ok, what) => { if (!ok) throw new Error(what) }
const SECRET = 'öt kedves lámpás', SEARCH = 'input[type=search]', ASKED = 'Ki vagy a családfában?', ME = 'Ez én vagyok'

async function journey(sample, size) {
  const step = what => { steps[size] = what }, phone = size === '390'
  const ask = (h, path, method = 'GET', body) => h.run(`fetch(${JSON.stringify(`/api${path}`)}, ${JSON.stringify({ method, ...body && { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } } })}).then(async r => ({ status: r.status, said: await r.json().catch(() => null) }))`)
  const text = h => h.run('document.body.innerText'), called = p => `${p.last_name} ${p.first_name}`
  const a = await visit(sample.address, '/', phone, 'admin'); a.expect('/api/session'); await a.signIn(sample.admin, sample.password); await a.sees({ text: 'Szia, ' })
  const { people, start: hers, relations } = (await ask(a, '/tree')).said
  const { accounts, viewers } = (await ask(a, '/admin/members')).said, taken = new Set([...accounts, ...viewers].map(m => m.person_id))
  const near = p => relations.some(r => r.a === p.id || r.b === p.id)
  // Somebody without a second name or a nickname: the card then says just what is compared here.
  const [mine, second, third] = people.filter(p => !p.is_placeholder && p.birth_year && p.birth_place && near(p) && !p.death_year && !p.title && !p.middle_name && !taken.has(p.id) && p.id !== hers)
  check(mine && second && third, 'the sample has too few people')
  const invite = async (name, role, person_id = null) => (await ask(a, '/admin/invitations', 'POST', { name, role, person_id })).said.path.replace(sample.address, '')
  const code = async role => { const made = await ask(a, '/admin/codes', 'POST', { name: `Kód: ${role}`, role }); check(made.status < 300, `no code: ${JSON.stringify(made)}`); return made.said.path.replace(sample.address, '') }

  const comeIn = async (path, who, button) => {
    const h = await visit(sample.address, path, phone, who); h.expect('/api/session'); await h.sees('input[name=again]')
    await h.type('[name=username]', who); await h.type('[name=new-password]', SECRET); await h.type('[name=again]', SECRET); await h.tap({ text: button }); await h.gone('[name=again]')
    return h
  }
  const find = async (h, p) => {
    await h.type(SEARCH, p.first_name); await h.sees(`[data-person="${p.id}"]`); await h.page.idle(250)
    const rows = await h.run(`[...document.querySelectorAll('[data-person]')].map(e => e.innerText)`)
    const row = await h.run(`document.querySelector('[data-person="${p.id}"]').innerText`)
    check(row.includes(String(p.birth_year)) && row.includes(p.birth_place.split(',')[0]) && /[♥↑↓~] \S/.test(row), `years, place or relatives are missing: ${row}`)
    check(rows.every(r => r.trim().includes('\n')), `a bare name in the list: ${rows.join(' / ')}`)
  }
  /** The person in the middle of the tree, and what stands above it. */
  const middle = h => h.run(phone ? `(() => { const e = document.querySelector('[data-root] .print-name'); return e && e.textContent })()`
    : `(() => { const e = document.querySelector('[title="Fókusz személy"]')?.closest('[data-node]')?.querySelector('button[aria-pressed]'); return e ? e.title.split('\\n')[0] : null })()`)
  const opensOn = async (h, p) => {
    await h.until('the tree is not the page', `location.hash.startsWith('#/tree') && location.pathname === '/'`)
    let on; for (let i = 0; i < 100; i++) { on = await middle(h).catch(() => null); if (on?.includes(called(p))) break; await h.page.idle(100) }
    check(on?.includes(called(p)), `the tree opens on ${on}, not on ${called(p)}`); await h.gone('[role=dialog]')
    if (phone) await h.sees({ in: 'main', text: `${called(p)} családfája` }).catch(() => h.until('the title does not name them', `document.querySelector('h1').textContent.includes(${JSON.stringify(called(p))})`))
  }

  step('with the code for editors'); const anna = await comeIn(await code('editor'), 'Anna', 'Belépek')
  await anna.sees({ text: ASKED }); { const said = await text(anna); check(said.includes('veled a középpontban') && !said.includes('majd megnézi'), `the question says: ${said}`) } await anna.see('asked')
  await find(anna, mine); await anna.see('found'); await anna.tap(`[data-person="${mine.id}"]`); await anna.sees({ text: 'Később csak adminisztrátor módosíthatja.' }); await anna.see('sure')
  await anna.tap({ text: ME }); await opensOn(anna, mine); await anna.see('tree')
  check((await ask(anna, '/session')).said.person_id === mine.id, 'the choice is not kept')
  step('coming back'); await anna.reload(); await opensOn(anna, mine); await anna.go('#/home'); await anna.sees({ text: 'Szia, ' }); await anna.page.idle(200); check(!(await text(anna)).includes(ASKED), 'they are asked again')

  const settings = async h => { await h.tap({ text: phone ? 'Továbbiak' : 'Beállítások' }); await h.sees('[role=dialog] [data-myself]') }
  step('in the settings'); await settings(anna); await anna.until('the settings do not say who they are', `document.querySelector('[role=dialog] [data-myself]').textContent.includes(${JSON.stringify(called(mine))})`); await anna.see('settings')
  await anna.tap('[role=dialog] [data-myself]'); await anna.sees({ text: 'Nem te vagy az? Szólj egy adminisztrátornak, ő módosíthatja.' }); check(!await anna.run(`!!document.querySelector('[role=dialog] ${SEARCH}')`), 'they can choose anew'); await anna.see('settings-mine')
  step('Later'); const bea = await comeIn(await invite('Bea', 'editor'), 'Bea', 'Elfogadom a meghívót')
  await bea.sees({ text: ASKED }); await bea.tap({ text: 'Majd később' }); await bea.sees({ text: 'Szia, Bea!' })
  // Nobody is invited as an administrator, they are made one.
  if (!phone) { const { id } = (await ask(a, '/admin/members')).said.accounts.find(m => m.name === 'Bea'); check((await ask(a, `/admin/members/${id}/role`, 'PUT', { role: 'administrator' })).status === 204, 'not made an administrator'); await bea.reload(); await bea.sees({ text: 'Szia, Bea!' }) }
  await bea.sees({ in: 'main', text: ASKED })
  await bea.run(`[...document.querySelectorAll('main button')].find(e => e.textContent.includes(${JSON.stringify(ASKED)})).scrollIntoView({ block: 'center' })`); await bea.see('later')
  step('the tree of nobody'); await bea.go('#/tree'); let first; for (let i = 0; i < 100 && !first; i++) { first = await middle(bea).catch(() => null); if (!first) await bea.page.idle(100) }
  check(first, 'the tree does not open'); { const title = await bea.run(`document.querySelector('h1').textContent.trim()`); check(title === 'Családfa', `above the tree of nobody stands “${title}”`) } await bea.see('tree-of-nobody')
  check(!(await text(bea)).includes('Vissza hozzám'), 'the tree speaks of the reader')
  step('the settings of nobody'); await bea.go('#/home'); await settings(bea); await bea.sees({ in: '[role=dialog]', text: 'Még nem mondtad meg, ki vagy' }); await bea.tap('[role=dialog] [data-myself]'); await bea.sees(`[role=dialog] ${SEARCH}`); await bea.back(); await bea.back(); await bea.gone('[role=dialog]')
  step('somebody who is taken'); await bea.tap({ in: 'main', text: ASKED }); await bea.sees(`[role=dialog] ${SEARCH}`)
  await find(bea, mine); await bea.tap(`[role=dialog] [data-person="${mine.id}"]`); bea.expect('/api/session/person', 'status of 409'); await bea.tap({ text: ME })
  await bea.until('nothing says that they are taken', `document.querySelector('[role=alert]')?.textContent.includes('szólj egy adminisztrátornak')`); await bea.see('taken')
  step('then themselves'); await bea.tap({ text: 'Nem én' }); await find(bea, second); await bea.tap(`[role=dialog] [data-person="${second.id}"]`); await bea.tap({ text: ME }); await opensOn(bea, second); await bea.see('tree-after-line')
  await bea.back(); await bea.sees({ text: 'Szia, ' }); await bea.page.idle(200); check(await bea.run(`location.hash.replace('#/home', '') === '' && !document.body.innerText.includes(${JSON.stringify(ASKED)})`), 'going back does not lead to the first page without the line')

  step('linked by the invitation'); const cili = await comeIn(await invite('Cili', 'editor', third.id), 'Cili', 'Elfogadom a meghívót')
  await cili.sees({ text: 'Szia, ' }); check(!(await text(cili)).includes(ASKED), 'who is linked is asked'); await cili.go('#/tree'); await opensOn(cili, third)
  step('a newcomer'); const dani = await comeIn(await code('viewer'), 'Dani', 'Belépek')
  await dani.sees({ text: ASKED }); check((await text(dani)).includes('Az adminisztrátor majd megnézi.'), 'a newcomer does not read who checks it')
  await find(dani, mine); await dani.tap(`[data-person="${mine.id}"]`); await dani.tap({ text: ME }); await dani.sees({ text: 'Szia, ' }); await dani.sees('[data-newcomer]')
  { const { said } = await ask(dani, '/session'); check(said.claims_id === mine.id && said.person_id == null, `a newcomer is ${JSON.stringify(said)}`) }
}

const began = Date.now()
try {
  await ready
  await Promise.all(only.map(async size => {
    const at = Date.now(), sample = await hub(`who${size}`)
    try { await journey(sample, size); console.log(`  ✓ ${size} (${((Date.now() - at) / 1000).toFixed(0)} s)`) } catch (e) {
      fail(size, `${steps[size] ?? ''}: ${e.message}`)
      if (out) for (const { page, where } of pages.filter(p => p.address === sample.address)) writeFileSync(join(out, `FAILED-${size}-${where.replaceAll(' ', '-')}.png`), await page.shot().catch(() => ''))
    }
  }))
  checkPages()
} catch (e) { fail('start', e.message) } finally { await stop() }
console.log(failures.length ? `FAILED: ${failures.length}` : `OK (${((Date.now() - began) / 1000).toFixed(0)} s)`)
process.exit(failures.length ? 1 : 0)
