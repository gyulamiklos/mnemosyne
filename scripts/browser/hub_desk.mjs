// The tree and the people on a computer, against a real hub with the invented family: an editor changes
// somebody, adds a child and a marriage, undoes one change and submits; an administrator is told that
// theirs are live at once; a viewer finds nothing to change anything with. Every call of the pages has
// to stand in docs/hub-access.md with a yes for that role.
//
//   cd frontend && npm run build:hub && cd .. && node scripts/browser/hub_desk.mjs [--out <folder> for pictures] [--look album] [--mode dark]
import { mkdirSync } from 'node:fs'
import { ask, check, checkCalls, controls, roles, strip } from './hub_desk_hands.mjs'
import { hands } from './hub_hands.mjs'

const opt = name => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? undefined : process.argv[i + 1] }
const out = opt('out'), look = opt('look'), mode = opt('mode'), failures = []
if (out) mkdirSync(out, { recursive: true })
const steps = {}
const fail = (where, what) => { failures.push(`${where}: ${what}`); console.log(`  ✗ ${where}: ${what}`) }
const { hub, visit, stop, checkPages, ready } = hands({ fail, out })
const { enter, newEditor } = roles({ visit, look, mode })

// ── Hands for the panel ─────────────────────────────────────────────────────────────────────
const PANEL = '.person-panel'
/** The parts of the panel have no names of their own: each is found by its heading. */
const part = async (h, heading) => { const at = `[data-part="${heading}"]`; await h.until(`no part “${heading}”`, `(() => { for (const s of document.querySelectorAll('.person-panel section')) s.dataset.part = s.querySelector('h3')?.textContent.replace(/ \\(.*/, '') ?? ''; return !!document.querySelector('${at}') })()`); return at }
const press = async (h, heading, text) => h.tap({ in: await part(h, heading), text })
/** The panel of somebody else stays until the page has followed the address. */
const who = (h, { first_name }) => h.until(`${first_name} is not in the panel`, `document.querySelector('${PANEL} h2')?.textContent.includes(${JSON.stringify(first_name)})`)
/** Another occupation, in the editor of the person. */
async function work(h, occupation) {
  await h.tap({ in: `${PANEL} header`, text: 'Szerkesztés' }); await h.type('[role=dialog] input[placeholder^="pl. tanár"]', occupation)
  await h.tap({ in: '[role=dialog]', text: 'Mentés' }); await h.gone('[role=dialog]')
}
/** One more, with where and since when. */
async function second(h) {
  const part = n => `[role=dialog] li[data-position=occupation]:nth-child(2) > div:first-child > div:nth-child(${n}) input`
  await h.tap({ in: `${PANEL} header`, text: 'Szerkesztés' }); await h.tap({ in: '[role=dialog]', text: 'Még egy foglalkozás' })
  await h.type(part(1), 'harangozó'); await h.type(part(2), 'falusi templom'); await h.type(part(3), '1931')
  await h.tap({ in: '[role=dialog]', text: 'Mentés' }); await h.gone('[role=dialog]')
}
const holds = (at, ...words) => `(t => ${JSON.stringify(words)}.every(w => t.includes(w)))(document.querySelector('${at}')?.textContent ?? '')`
async function newPerson(h, first, last) {
  await h.tap({ in: '.picker-scrim', text: 'Új személy létrehozása' })
  await h.type('.picker-scrim input[placeholder="pl. Béla"]', first); await h.type('.picker-scrim input[placeholder="pl. Nagy"]', last)
  await h.tap({ in: '.picker-scrim', text: 'Létrehozás és hozzáadás' }); await h.gone('.picker-scrim')
}
async function editor(sample) {
  const h = await newEditor(sample), people = await ask(h, '/persons'), relations = await ask(h, '/relations')
  const single = people.find(p => p.first_name && !p.is_placeholder && p.birth_year > 1900 && !relations.some(r => r.type === 'spouse' && (r.person_a_id === p.id || r.person_b_id === p.id)) && !relations.some(r => r.type === 'parent' && r.person_a_id === p.id))
  const gabor = people.find(p => p.first_name === 'Gábor').id, live = (await ask(h, '/member/tree')).live, before = people.find(p => p.id === gabor)
  steps.editor = 'the tree without a draft'
  await h.tap('#rail a[href="#/tree"]'); await strip(h, 'A vázlatodba kerül'); await h.sees('[data-node]')
  await h.go(`#/tree/${gabor}`); await h.sees(PANEL); await h.see('tree', { shot: false })
  // `tap` presses with the mouse, so a button something else lies over, or that takes no clicks, does nothing.
  const generations = () => h.run(`[...document.querySelectorAll('.tree-bar [role=group] .tabular-nums')].map(e => +e.textContent)`), [up, down, side] = await generations()
  await h.tap('[aria-label="Ősök: egy nemzedékkel kevesebb"]'); await h.tap('[aria-label="Leszármazottak: egy nemzedékkel több"]'); await h.tap('[aria-label="Oldalágak: távolabbi rokonok is"]')
  await h.until('the buttons for the generations and the side branches do nothing', `[...document.querySelectorAll('.tree-bar [role=group] .tabular-nums')].map(e => +e.textContent).join() === '${[up - 1, down + 1, side + 1]}'`)
  await h.tap('[aria-label="Ősök: egy nemzedékkel több"]'); await h.tap('[aria-label="Leszármazottak: egy nemzedékkel kevesebb"]'); await h.tap('[aria-label="Oldalágak: csak közelebbi rokonok"]')

  steps.editor = 'somebody is changed'
  await work(h, 'méhész'); await strip(h, 'A vázlatodban egy változás van')
  await h.until('the change is not in the panel', `document.querySelector('${PANEL}').textContent.includes('méhész')`)
  check(await h.run('location.hash') === `#/tree/${gabor}`, 'the page has lost its place')
  await second(h); await strip(h, 'A vázlatodban egy változás van')

  steps.editor = 'a child'
  await press(h, 'Kapcsolatok', 'Szerkesztés'); await press(h, 'Kapcsolatok', '+ Gyermek'); await newPerson(h, 'Hajnalka', 'Példaházy')
  await h.until('the child is not in the panel', `document.querySelector('${PANEL}').textContent.includes('Hajnalka')`)

  steps.editor = 'a marriage'
  await h.go(`#/person/${single.id}`); await who(h, single); await press(h, 'Kapcsolatok', 'Szerkesztés'); await press(h, 'Kapcsolatok', '+ Házastárs'); await newPerson(h, 'Lázár', 'Tollas')
  await press(h, 'Kapcsolatok', '+ házassági adatok'); await h.type(`${PANEL} input[placeholder="Házasság éve"]`, '1931'); await press(h, 'Kapcsolatok', 'Mentés')
  await h.until('the marriage is not in the panel', `/Házasság: 1931/.test(document.querySelector('${PANEL}').textContent)`)
  await press(h, 'Kapcsolatok', 'Kész')
  await h.until('the changed are not marked in the list', `document.querySelectorAll('main [data-person] .ui-tag, main [data-person]').length > 0 && [...document.querySelectorAll('main li')].filter(e => e.textContent.includes('a vázlatodban')).length >= 4`)
  await h.see('people')
  await h.go(`#/tree/${gabor}`); await who(h, before); await h.sees('[data-changed]')
  await h.until('the chosen one is not marked in the tree', `getComputedStyle(document.querySelector('.tree-print[aria-pressed=true]')).boxShadow !== 'none'`)
  await h.see('draft')

  steps.editor = 'a document from the panel'
  await h.tap({ in: '.person-tabs', text: 'Dokumentumok' }); await h.tap({ in: PANEL, text: '+ Feltöltés' }); await h.sees(`${PANEL} input[placeholder]`)
  await h.run(`(async () => { const x = document.createElement('canvas'); x.width = 300; x.height = 400; x.getContext('2d').fillRect(20, 20, 200, 200); const b = await new Promise(r => x.toBlob(r, 'image/png')), f = new DataTransfer(); f.items.add(new File([b], 'levél.png', { type: 'image/png' })); const i = document.querySelector('${PANEL} input[type=file]'); i.files = f.files; i.dispatchEvent(new Event('change', { bubbles: true })) })()`)
  await h.type(`${PANEL} input[placeholder="Évszám"], ${PANEL} input[type=number]`, '1931'); await h.tap({ in: PANEL, text: 'Feltöltés' }); await h.sees({ in: PANEL, text: 'levél.jpg' })
  const { id: draft } = await ask(h, '/member/tree'), papers = await ask(h, `/persons/${gabor}/documents?project=${draft}`), paper = papers.find(d => d.filename === 'levél.jpg')
  check(paper && paper.year === 1931, `the document came as ${JSON.stringify(paper)}`)

  steps.editor = 'a relation that cannot be'
  const parentsOf = id => relations.filter(r => r.type === 'parent' && r.person_b_id === id).map(r => r.person_a_id), old = people.find(p => p.first_name && !parentsOf(p.id).length && relations.some(r => r.type === 'parent' && parentsOf(r.person_a_id).includes(p.id)))
  const grandchild = people.find(p => p.id === relations.find(r => r.type === 'parent' && parentsOf(r.person_a_id).includes(old.id)).person_b_id)
  h.expect('/api/relations')
  await h.go(`#/person/${old.id}`); await who(h, old)
  await press(h, 'Kapcsolatok', 'Szerkesztés'); await press(h, 'Kapcsolatok', '+ Szülő'); await h.type('.picker-scrim input', grandchild.name); await h.tap('.picker-scrim .overflow-y-auto button')
  await h.until('nobody says why', `document.querySelector('.toasts')?.textContent.includes('Így nem lehetnek rokonok')`)
  await h.go(`#/tree/${gabor}`); await who(h, before)

  steps.editor = 'the shared tree'
  await h.tap({ in: '[data-strip]', text: 'A közös fa' }); await strip(h, 'Ezt a fát látja mindenki'); await h.sees(PANEL)
  await h.until('the draft shows in the shared tree', `!document.querySelector('${PANEL}').textContent.includes('Hajnalka') && !document.querySelector('${PANEL}').textContent.includes('méhész')`)
  const left = await controls(h); check(!left.length, `the shared tree can be edited: ${left}`)
  await h.tap({ in: '[data-strip]', text: 'A vázlatod' }); await h.until('the draft does not come back', `document.querySelector('${PANEL}')?.textContent.includes('Hajnalka')`)

  steps.editor = 'one change is undone'
  await h.tap({ in: '[data-strip]', text: 'Mi változott?' }); await h.sees('[data-change]')
  await h.until('the draft does not tell both occupations', holds('main', 'méhész;\nharangozó, falusi templom, 1931 –'))
  const row = await h.run(`[...document.querySelectorAll('[data-change]')].find(e => e.textContent.includes('méhész')).dataset.change`)
  await h.page.idle()      // the draft gets another number, and a portrait of the old one that still loads would come back refused
  await h.tap(`[data-change="${row}"] [data-undo]:enabled`); await h.gone(`[data-change="${row}"]`)
  await h.go(`#/tree/${gabor}`); await h.until('the undone change is still in the panel', `document.querySelector('${PANEL}') && !document.querySelector('${PANEL}').textContent.includes('méhész') && document.querySelector('${PANEL}').textContent.includes('Hajnalka')`)

  steps.editor = 'submitted'
  await h.tap({ in: '[data-strip]', text: 'Beküldöm átnézésre' }); await h.tap({ in: '[role=dialog]', text: 'Beküldöm átnézésre' }); await h.sees('[data-state=submitted]')
  await h.go(`#/tree/${gabor}`); await h.sees('[data-strip=submitted]'); await h.sees(PANEL)
  const still = await controls(h); check(!still.length, `what is submitted can be edited: ${still}`)
  // What everybody else sees has not moved.
  const now = await h.run(`fetch('/api/persons?project=${live}').then(r => r.json())`)
  check(now.length === people.length && now.find(p => p.id === gabor).occupation === before.occupation, 'a change has reached the shared tree')
  console.log(`  editor: ${checkCalls(h, 'editor', fail)} different calls, all allowed`)
}

async function administrator(sample) {
  const h = await enter(sample, 'administrator'), gabor = (await ask(h, '/persons')).find(p => p.first_name === 'Vilma' || p.first_name === 'Gábor').id
  steps.administrator = 'told before the first change'
  await h.go(`#/person/${gabor}`); await strip(h, 'azonnal bekerül a fába'); await h.sees(PANEL); await h.see('live')
  await work(h, 'tanító')
  await h.until('not in the panel', `document.querySelector('${PANEL}').textContent.includes('tanító') && !document.querySelector('${PANEL} input')`)
  check((await ask(h, '/persons')).find(p => p.id === gabor).occupation === 'tanító', 'it is not live')
  await h.tap({ in: '[data-strip]', text: 'Értem' }); await h.gone('[data-strip]'); await h.reload(); await h.sees(PANEL); await h.gone('[data-strip]')
  steps.administrator = 'a second occupation'
  await second(h)
  const both = at => h.until('not both occupations', holds(at, 'tanító', 'harangozó', 'falusi templom, 1931 –'))
  await both(PANEL); await h.see('panel-of-two')
  await h.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }); await h.go(`#/person/${gabor}`); await both('main'); await h.see('phone-of-two')
  await h.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }); await h.sees(PANEL)
  steps.administrator = 'a photo from the panel'
  await h.tap(`${PANEL} .photo-grid button`); await h.sees('.photo-viewer'); await h.escape(); await h.gone('.photo-viewer')

  steps.administrator = 'two people who are one'
  // Whoever stands in the panel stays. From the end of the list: the viewer looks at the first ones of this hub meanwhile.
  const [one, other] = (await ask(h, '/persons')).filter(p => p.first_name && !p.is_placeholder).slice(-2)
  await h.go(`#/person/${one.id}`); await who(h, one)
  await h.tap({ in: PANEL, text: 'Összevonás másik személlyel' }); await h.type('.picker-scrim input', other.name); await h.tap('.picker-scrim .overflow-y-auto button')
  await h.tap({ in: `${PANEL} .z-50`, text: 'Összevon' }); await h.gone(`${PANEL} .z-50`); await h.sees(PANEL)
  const left = (await ask(h, '/persons')).map(p => p.id)
  check(left.includes(one.id) && !left.includes(other.id), 'the two are not one')
  await h.go(`#/person/${gabor}`); await h.sees(PANEL)

  steps.administrator = 'a narrow window'
  await h.send('Emulation.setDeviceMetricsOverride', { width: 960, height: 700, deviceScaleFactor: 1, mobile: false }); await h.see('narrow')
  await h.tap({ in: PANEL, text: 'Bezár' }); await h.gone(PANEL); await h.go('#/tree'); await h.sees('[data-node]'); await h.see('narrow-tree', { shot: false })
  console.log(`  administrator: ${checkCalls(h, 'administrator', fail)} different calls, all allowed`)
}

async function viewer(sample) {
  const h = await enter(sample, 'viewer'), people = await ask(h, '/persons'), some = people.filter(p => p.first_name && !p.is_placeholder).slice(0, 12)
  steps.viewer = 'nothing to edit with'
  await h.tap('#rail a[href="#/tree"]'); await h.sees('[data-node]'); await h.gone('[data-strip]')
  for (const { id, first_name } of some) {
    await h.go(`#/${id % 2 ? 'tree' : 'person'}/${id}`); await who(h, { first_name })
    for (const tab of ['Bio', 'Események', 'Dokumentumok', 'Megjegyzések']) {
      await h.tap({ in: '.person-tabs', text: tab }); await h.page.idle(100)
      const found = await controls(h); if (found.length) fail('viewer', `can edit on ${tab} of ${id}: ${found.join(', ')}`)
    }
  }
  await h.tap({ in: '.person-tabs', text: 'Bio' }); await h.see('person')
  await h.tap({ in: PANEL, text: 'Tudok valamit' }); await h.sees('[role=dialog]'); await h.escape()
  console.log(`  viewer: ${checkCalls(h, 'viewer', fail)} different calls, all allowed`)
}

try {
  await ready
  const [mine, theirs] = await Promise.all([hub('editor'), hub('others')])
  const run = (role, does, sample) => does(sample).catch(e => fail(`${role}: ${steps[role] ?? 'signing in'}`, e.message))
  await Promise.all([run('editor', editor, mine), run('administrator', administrator, theirs), run('viewer', viewer, theirs)])
  checkPages()
} finally { await stop() }
console.log(failures.length ? `${failures.length} problems` : 'Everything as it should be.')
process.exit(failures.length ? 1 : 0)
