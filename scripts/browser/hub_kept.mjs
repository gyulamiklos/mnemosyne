// What was typed or half sent is not lost, against a real hub with the invented family: a text that is
// written while the draft begins elsewhere, a document whose second page did not get through, a form that
// is pushed away, and an answer that comes when something else is open.
//
//   cd frontend && npm run build:hub && cd .. && node scripts/browser/hub_kept.mjs
import { sleep } from './chrome.mjs'
import { ask, check, roles } from './hub_desk_hands.mjs'
import { hands } from './hub_hands.mjs'

const failures = []
const fail = (where, what) => { failures.push(`${where}: ${what}`); console.log(`  ✗ ${where}: ${what}`) }
const { hub, visit, stop, checkPages, ready } = hands({ fail })
const { newEditor } = roles({ visit })
const PAGE = n => `new File(['%PDF-1.4\\n% page ${n}\\n1 0 obj<</Type/Catalog>>endobj\\ntrailer<</Root 1 0 R>>\\n%%EOF'], 'page${n}.pdf', { type: 'application/pdf' })`
/** Something changes on another device: that begins the draft. */
const elsewhere = (h, id) => h.run(`fetch('/api/tree').then(r => r.json()).then(a => fetch('/api/persons/${id}?project=' + a.tree, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: '{"religion":"református"}' })).then(r => { if (!r.ok) throw new Error('the other device cannot write') })`)
let step = 'start'

async function computer(sample) {
  const h = await newEditor(sample), [one] = (await ask(h, '/persons')).filter(p => p.first_name && !p.is_placeholder)
  step = 'a text while the draft begins elsewhere'
  await h.tap('#rail a[href="#/documents"]'); await h.sees('main tbody tr'); await h.tap({ in: '.desk', text: 'Új' }); await h.tap({ in: '[role=dialog]', text: 'Új szöveges dokumentum' })
  await h.type('.desk .fixed input[placeholder="Cím…"]', 'A malom'); await h.type('.desk .fixed textarea', 'Hosszú történet a malomról.')
  await elsewhere(h, one.id); h.expect('/api/documents/text')
  await h.tap({ in: '.desk .fixed:has(textarea)', text: 'Mentés' }); await sleep(1200)
  check(await h.run(`document.querySelector('.desk .fixed textarea')?.value`) === 'Hosszú történet a malomról.', 'the text is lost')
  await h.tap({ in: '.desk .fixed:has(textarea)', text: 'Mentés' }); await h.gone('.desk .fixed textarea')
  const texts = (await ask(h, '/documents')).filter(d => d.title === 'A malom'); check(texts.length === 1, `the text is there ${texts.length} times`)

  step = 'a document of which one page did not get through'
  await h.go('#/events'); await h.go('#/documents'); await h.sees('main tbody tr'); await h.tap({ in: '.desk', text: 'Új' }); await h.tap({ in: '[role=dialog]', text: 'Meglévő fájl feltöltése' })
  await h.run(`(() => { const f = new DataTransfer(); for (const x of [${PAGE(1)}, ${PAGE(2)}, ${PAGE(3)}]) f.items.add(x); const i = document.querySelector('[role=dialog] input[type=file]'); i.files = f.files; i.dispatchEvent(new Event('change', { bubbles: true })) })()`)
  await h.type('[role=dialog] input[placeholder="Cím (opcionális)"]', 'Levél'); h.expect('/page')
  await h.send('Network.setBlockedURLs', { urls: ['*/page?*'] }); await h.tap({ in: '[role=dialog]', text: 'Feltöltés' }); await sleep(1200)
  check(await h.run(`!!document.querySelector('[role=dialog]')`), 'the window closed although a page is missing')
  await h.send('Network.setBlockedURLs', { urls: [] }); await h.tap({ in: '[role=dialog]', text: 'Feltöltés' }); await h.gone('[role=dialog]')
  const letters = (await ask(h, '/documents')).filter(d => d.title === 'Levél'); check(letters.length === 1 && letters[0].files.length === 2, `the letter came as ${JSON.stringify(letters.map(l => l.files.length))}`)
}

async function phone(sample) {
  const h = await visit(sample.address, '/', { width: 390, height: 844 }, 'phone'); h.expect('/api/session')
  await h.signIn(sample.editor, sample.password); await h.sees({ text: 'Szia, ' })
  const [one, other] = (await ask(h, '/persons')).filter(p => p.first_name && !p.is_placeholder)
  step = 'a form that is pushed away'
  await h.go(`#/person/${one.id}`); await h.tap({ text: 'Szerkesztés' }); await h.type('input[name=nickname]', 'Malmos'); await h.back(); await h.gone('#edit-person')
  await h.tap({ text: 'Szerkesztés' }); await h.sees('#edit-person'); check(await h.run(`document.querySelector('input[name=nickname]').value`) === 'Malmos', 'what was typed is gone')
  await h.tap({ in: '.sheet', text: 'Mégse' }); await h.gone('#edit-person'); await h.tap({ text: 'Szerkesztés' }); await h.sees('#edit-person')
  check(await h.run(`document.querySelector('input[name=nickname]').value`) !== 'Malmos', 'what was cancelled is still there')
  step = 'an answer that comes late'
  await h.run(`{ const now = window.fetch; window.fetch = async (to, how) => { if (how?.method === 'PATCH') await new Promise(r => setTimeout(r, 1500)); return now(to, how) } }`)
  await h.type('input[name=nickname]', 'Elsőke'); await h.tap({ text: 'A vázlatomba' }); await h.back(); await h.gone('#edit-person')
  await h.go(`#/person/${other.id}`); await h.tap({ text: 'Szerkesztés' }); await h.type('input[name=nickname]', 'Másodka')
  await h.until('the first one was not saved', `fetch('/api/people/${one.id}').then(r => r.json()).then(a => a.person.nickname === 'Elsőke')`); await sleep(500)
  check(await h.run(`document.querySelector('input[name=nickname]')?.value`) === 'Másodka', 'the answer closed the form of somebody else')
}

const late = setTimeout(async () => { console.log(`  ✗ hangs at: ${step}`); await stop(); process.exit(1) }, 90_000)
try {
  await ready
  const [first, second] = await Promise.all([hub('computer'), hub('phone')])
  for (const [name, does, sample] of [['computer', computer, first], ['phone', phone, second]]) await does(sample).catch(e => fail(`${name}, ${step}`, e.message))
  checkPages()
} finally { clearTimeout(late); await stop() }
console.log(failures.length ? `${failures.length} problems` : 'Nothing is lost.')
process.exit(failures.length ? 1 : 0)
