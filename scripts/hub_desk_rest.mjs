// Photos, events, documents and connections on a computer, against a real hub with the invented family:
// an editor adds a photo, says who is on it and when it was, writes about it, makes an event and a
// document, and submits; the administrator accepts, and then everybody has it. A viewer finds nothing
// to change anything with, and an HTML or SVG document is only offered to be saved. Every call of the
// pages has to stand in docs/hub-access.md with a yes for that role.
//
//   cd frontend && npm run build:hub && cd .. && node scripts/hub_desk_rest.mjs [--out <folder> for pictures] [--look album] [--mode dark]
import { mkdirSync } from 'node:fs'
import { ask, check, checkCalls, roles, strip } from './hub_desk_hands.mjs'
import { hands } from './hub_hands.mjs'

const opt = name => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? undefined : process.argv[i + 1] }
const out = opt('out'), look = opt('look'), mode = opt('mode'), failures = []
if (out) mkdirSync(out, { recursive: true })
const steps = {}
const fail = (where, what) => { failures.push(`${where}: ${what}`); console.log(`  ✗ ${where}: ${what}`) }
const { hub, visit, stop, checkPages, ready } = hands({ fail, out })
const { enter, newEditor } = roles({ visit, look, mode })

/** A file into a field, as if it had been chosen. `make` is a script that gives a Blob. */
const give = (h, field, name, make) => h.run(`(async () => { const b = await (${make})(), f = new DataTransfer(); f.items.add(new File([b], ${JSON.stringify(name)}, { type: b.type })); const i = document.querySelector(${JSON.stringify(field)}); i.files = f.files; i.dispatchEvent(new Event('change', { bubbles: true })) })()`)
const PICTURE = `async () => { const x = document.createElement('canvas'); x.width = 1200; x.height = 800; const c = x.getContext('2d'); c.fillStyle = '#8a7a5c'; c.fillRect(0, 0, 1200, 800); c.fillStyle = '#e8c9a8'; for (const at of [350, 850]) { c.beginPath(); c.arc(at, 300, 110, 0, 7); c.fill() } return new Promise(r => x.toBlob(r, 'image/jpeg', 0.9)) }`
const PAPER = `async () => new Blob(['%PDF-1.4\\n1 0 obj<</Type/Catalog>>endobj\\ntrailer<</Root 1 0 R>>\\n%%EOF'], { type: 'application/pdf' })`
const VIEWER = '.photo-viewer', SAID = `${VIEWER} aside`
const says = (h, at, what) => h.until(`${at} does not say “${what}”`, `!!document.querySelector(${JSON.stringify(at)})?.textContent.includes(${JSON.stringify(what)})`)
/** Clicks on the open photo, by parts of its width and height. */
async function clickPhoto(h, x, y) {
  const at = await h.run(`(() => { const r = document.querySelector('${VIEWER} [data-mark]').getBoundingClientRect(); return { x: r.x + r.width * ${x}, y: r.y + r.height * ${y} } })()`)
  for (const type of ['mousePressed', 'mouseReleased']) await h.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 })
  await h.sees({ in: SAID, text: 'Igazítsd a négyzetet' })
}
async function pick(h, name) { await h.type('.picker-scrim input', name); await h.tap('.picker-scrim .overflow-y-auto button'); await h.gone('.picker-scrim') }
/** Whatever would change the tree, on whatever is drawn now. */
const CONTROLS = /^(Szerkesztés|Esemény szerkesztése|Dokumentum szerkesztése|Új|Új esemény|Fotók hozzáadása|Törlés|Eltávolítás.*|Kijelölés|Az összes kijelölése|Típusok.*|Használat forrásként|Priváttá.*|\+ .*|Megjelölök valakit|Írok róla|A fénykép napja|Ez valaki más|A név levétele|A jelölés törlése|Beolvasás.*|Exportálás.*|ZIP.*)$/
const controls = h => h.run(`[...document.querySelectorAll(':is(button, a, input[type=checkbox])')].filter(e => e.getClientRects().length && !e.closest('[inert]')).flatMap(e => [(e.getAttribute('aria-label') ?? e.closest('label')?.textContent ?? e.textContent).trim(), e.title]).filter(Boolean)`).then(all => [...new Set(all.filter(w => CONTROLS.test(w)))])

let handed          // what the editor has sent, for the administrator
async function editor(sample) {
  const h = await newEditor(sample), people = (await ask(h, '/persons')).filter(p => p.first_name && !p.is_placeholder), [one, other] = people, before = (await ask(h, '/photos')).photos.length
  steps.editor = 'a photo'
  await h.tap('#rail a[href="#/photos"]'); await strip(h, 'A vázlatodba kerül'); await h.sees('.photo-grid button'); await h.see('photos')
  check(!/[0-9a-f]{20}/.test(await h.run(`document.body.innerHTML.match(/aria-label="[^"]*"/g).join()`)), 'a photo has the name of its file')
  await h.tap({ in: '.desk', text: 'Fotók hozzáadása' }); await h.sees({ text: 'Fényképek kiválasztása' })
  await give(h, 'input[type=file]', 'nyári-kép.jpg', PICTURE); await h.sees('[data-sending=chosen]'); await h.tap({ text: 'Kép küldése' }); await h.sees('[data-sending=sent]')
  await h.tap('#rail a[href="#/photos"]'); await strip(h, 'A vázlatodban egy változás van')
  const { photos } = await ask(h, '/photos'), photo = Math.max(...photos.map(p => p.id)); check(photos.length === before + 1, 'the photo is not there')

  steps.editor = 'who is on it'
  await h.tap('.photo-grid button'); await h.sees(VIEWER); await says(h, SAID, 'Még senki sincs megjelölve')
  check(await h.run(`document.querySelector('${VIEWER} img').src.includes('/images/${photo}/')`), 'the newest photo is not the first')
  await h.tap({ in: SAID, text: 'Megjelölök valakit' }); await h.escape(); await h.sees(VIEWER); await h.gone('[data-mark]')
  for (const [person, x] of [[one, 350 / 1200], [other, 850 / 1200]]) {
    await h.tap({ in: SAID, text: 'Megjelölök valakit' }); await clickPhoto(h, x, 300 / 800); await h.tap({ in: SAID, text: 'Nagyobb' })
    await h.tap({ in: SAID, text: 'Ki ez?' }); await h.sees('.picker-scrim'); await pick(h, person.name); await says(h, SAID, person.first_name)
  }
  await h.gone('[data-mark]'); check(await h.run(`document.querySelectorAll('${SAID} [data-row]').length`) === 2, 'there are not two faces')
  // Where it was clicked, there the square is.
  const box = (await ask(h, `/photos/${photo}`)).faces[0].box; check(Math.abs((box[0] + box[2]) / 2 - 350) < 6 && Math.abs((box[1] + box[3]) / 2 - 300) < 6, `the square is at ${box}`)
  steps.editor = 'a name is taken off and given again'
  await h.tap(`${SAID} [data-row] [aria-label="A név levétele"]:enabled`); await h.sees({ in: SAID, text: 'Ki ez?' }); await h.tap({ in: SAID, text: 'Ki ez?' }); await h.sees('.picker-scrim')
  await h.escape(); await h.gone('.picker-scrim'); await h.sees(VIEWER)
  await h.tap({ in: SAID, text: 'Ki ez?' }); await h.sees('.picker-scrim'); await pick(h, one.name); await h.gone({ in: SAID, text: 'Ki ez?' })

  steps.editor = 'when it was'
  await h.tap({ in: SAID, text: 'A fénykép napja' })
  await h.run(`(() => { const i = document.querySelector('${SAID} input[type=date]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, '1963-07-14'); i.dispatchEvent(new Event('input', { bubbles: true })) })()`)
  await h.tap({ in: SAID, text: 'Mentés' }); await says(h, SAID, '1963. július 14')
  check(!(await h.run(`document.querySelector('${SAID}').textContent`)).includes('0:00'), 'midnight is shown as the time')

  steps.editor = 'a text about it'
  await h.tap({ in: SAID, text: 'Írok róla' }); await h.type('.over-photo input[placeholder="Cím…"]', 'A nyári kirándulás'); await h.type('.over-photo textarea[placeholder^="Írj Markdown"]', 'Gyalog mentünk a **tóig**.')
  await h.tap({ in: '.over-photo', text: 'Mentés' }); await h.gone('.over-photo'); await says(h, SAID, 'A nyári kirándulás'); await h.see('photo')
  await h.tap({ in: SAID, text: 'A nyári kirándulás' }); await h.until('the text is not shown', `[...document.querySelectorAll('.note-content strong')].some(e => e.textContent === 'tóig')`); await h.escape(); await h.sees(VIEWER)
  await h.escape(); await h.gone(VIEWER)

  steps.editor = 'an event with the photo'
  await h.tap('#rail a[href="#/events"]'); await h.sees({ in: '.desk', text: 'Új esemény' }); await h.see('events', { shot: false }); await h.tap({ in: '.desk', text: 'Új esemény' })
  await h.type('main input[placeholder="Cím (opcionális)"]', 'Kirándulás a tóhoz'); await h.type('main input[placeholder="Év"]', '1963'); await h.tap({ in: 'main', text: 'Mentés' })
  await h.tap({ in: 'main', text: 'Fotó hozzáadása' }); await h.tap(`body > .fixed .grid button:has(img[src*="/images/${photo}/"])`); await h.tap({ in: 'body > .fixed', text: 'Fotó hozzáadása' }); await h.gone('body > .fixed')
  await h.until('the photo is not at the event', `!!document.querySelector('main img[src*="/images/${photo}/"]')`)
  const event = (await ask(h, '/events')).find(e => e.title === 'Kirándulás a tóhoz'); check(event?.images.length === 1 && event.year === 1963, `the event came as ${JSON.stringify(event)}`)
  await h.go('#/events'); await h.go(`#/event/${event.id}`); await says(h, 'main', 'Fotók (1)'); await h.see('event')
  await h.back(); await h.sees({ in: '.desk', text: 'Új esemény' })

  steps.editor = 'a document'
  await h.tap('#rail a[href="#/documents"]'); await h.sees('main tbody tr'); await h.tap({ in: '.desk', text: 'Új' }); await h.tap({ in: '[role=dialog]', text: 'Meglévő fájl feltöltése' })
  await give(h, '[role=dialog] input[type=file]', 'jegy.pdf', PAPER); await h.type('[role=dialog] input[placeholder="Cím (opcionális)"]', 'Vonatjegy'); await h.type('[role=dialog] textarea', 'A tóhoz vitt minket.')
  await h.tap({ in: '[role=dialog]', text: 'Feltöltés' }); await h.gone('[role=dialog]'); await says(h, 'main tbody', 'Vonatjegy')
  const paper = (await ask(h, '/documents')).find(d => d.title === 'Vonatjegy'); check(paper?.description === 'A tóhoz vitt minket.' && paper.mime_type === 'application/pdf', `the document came as ${JSON.stringify(paper)}`)
  await h.go(`#/documents/${paper.id}`); await h.sees({ in: 'body > .fixed', text: 'PDF megnyitása' }); await h.see('document')
  await h.tap({ in: 'body > .fixed', text: 'Szerkesztés' }); await h.sees('[role=dialog]'); await h.type('[role=dialog] input[placeholder="Cím (opcionális)"]', 'A vonatjegy'); await h.tap({ in: '[role=dialog]', text: 'Mentés' }); await h.gone('[role=dialog]'); await says(h, 'main tbody', 'A vonatjegy')
  steps.editor = 'a note on it'
  await h.go(`#/documents/${paper.id}`); await h.tap({ in: 'body > .fixed', text: '+ Új' }); await h.type('body > .fixed textarea', 'A hátán egy cím van.'); await h.tap({ in: 'body > .fixed', text: 'Mentés' })
  await h.until('the note is not there', `document.querySelector('body > .fixed')?.textContent.includes('A hátán egy cím van.') && !document.querySelector('body > .fixed textarea')`)

  steps.editor = 'what cannot be shown'
  await odd(h)

  steps.editor = 'connections'
  await h.tap('#rail a[href="#/connections"]'); await h.sees('main svg'); await h.see('connections')
  await h.go(`#/photos/${one.id},${other.id}`); await h.until('the photos are not those of the two', `document.querySelectorAll('.photo-grid button img').length > 0`)
  const both = (await ask(h, `/images?person_ids=${one.id}&page=1&page_size=100`)).total; check(both >= 1, 'the photo is not theirs')

  steps.editor = 'a photo of the shared tree'
  await h.go('#/photos'); await h.tap({ in: '[data-strip]', text: 'A közös fa' }); await strip(h, 'Ezt a fát látja mindenki'); await h.until('the photo of the draft is in the shared tree', `document.querySelectorAll('.photo-grid button').length > 0 && !document.querySelector('.photo-grid img[src*="/images/${photo}/"]')`)
  await h.tap('.photo-grid button'); await h.sees({ in: SAID, text: 'A képen' }); const shared = await controls(h); check(!shared.length, `a photo of the shared tree can be edited: ${shared}`)
  await h.escape(); await h.gone(VIEWER); await h.tap({ in: '[data-strip]', text: 'A vázlatod' }); await h.sees(`.photo-grid img[src*="/images/${photo}/"]`)

  steps.editor = 'submitted'
  await h.go('#/photos'); await h.tap({ in: '[data-strip]', text: 'Beküldöm átnézésre' }); await h.tap({ in: '[role=dialog]', text: 'Beküldöm átnézésre' }); await h.sees('[data-state=submitted]')
  for (const page of ['#/photos', '#/events', `#/event/${event.id}`, '#/documents', `#/documents/${paper.id}`]) { await h.go(page); await h.sees('[data-strip=submitted]'); await h.page.idle(200); const left = await controls(h); check(!left.length, `what is submitted can be edited on ${page}: ${left}`) }
  await h.go('#/photos'); await h.sees('.photo-grid button'); await h.tap('.photo-grid button'); await says(h, SAID, one.first_name); const left = await controls(h); check(!left.length, `what is submitted can be edited in the viewer: ${left}`)
  handed = { one, other, before }
  console.log(`  editor: ${checkCalls(h, 'editor', fail)} different calls, all allowed`)

  const a = await enter(sample, 'administrator')
  steps.editor = 'the administrator accepts'
  check((await ask(a, '/photos')).photos.length === before, 'the photo is there before anybody has accepted it')
  await a.go('#/review')
  const id = (await ask(a, '/review')).items.find(i => i.what === 'proposal' && i.by === 'Klára')?.id ?? (await ask(a, '/review')).items.find(i => i.what === 'proposal' && JSON.stringify(i).includes('Klára')).id
  await a.go(`#/review/${id}`); await a.sees({ text: 'Mindet elfogadom' }); await a.tap({ text: 'Mindet elfogadom' }); await a.tap({ text: 'Lezárom' }); await a.tap({ in: '[role=dialog]', text: 'Beviszem a fába' })
  await a.until('it is not accepted', `fetch('/api/photos').then(r => r.json()).then(all => all.photos.length === ${before + 1})`)
  await a.until('the review does not go back to its list', `location.hash === '#/review'`)
  const live = await ask(a, '/photos'), now = await ask(a, `/photos/${live.photos.reduce((x, p) => p.id > x.id ? p : x).id}`)
  check(now.faces.filter(f => f.person).length === 2 && now.photo.date.startsWith('1963-07-14') && now.events[0].title === 'Kirándulás a tóhoz' && now.texts[0].title === 'A nyári kirándulás', `the photo arrived as ${JSON.stringify(now)}`)
  check((await ask(a, '/documents')).some(d => d.title === 'A vonatjegy' && d.description), 'the document did not arrive')
  steps.editor = 'the administrator changes what is live'
  await a.go('#/photos'); await a.tap('.photo-grid button'); await a.tap({ in: SAID, text: 'A fénykép napja' }); await a.escape(); await a.sees(VIEWER); await a.sees({ in: SAID, text: 'Megjelölök valakit' })
  await a.tap(`${SAID} [data-row] [aria-label="A név levétele"]:enabled`); await a.tap(`${SAID} [data-row] [aria-label="A jelölés törlése"]:enabled`)
  await a.until('the mark stays', `document.querySelectorAll('${SAID} [data-row]').length === 1`)
  checkCalls(a, 'administrator', fail)
}

/** An HTML and an SVG document: offered to be saved, and nothing of them ever runs or is drawn here. */
async function odd(h) {
  await h.go('#/documents'); await says(h, 'main tbody', 'honlap')
  for (const [title, type] of [['honlap', 'text/html'], ['címer', 'image/svg+xml']]) {
    const { id } = (await ask(h, '/documents')).find(d => d.title === title && d.mime_type === type)
    await h.go(`#/documents/${id}`); await h.sees({ in: 'body > .fixed', text: 'Ez a fájl itt nem jeleníthető meg' }); await h.sees({ in: 'body > .fixed', text: 'Letöltés' })
    if (title === 'címer') await h.see('odd')
    check(!await h.run(`!!document.querySelector(':is(img, iframe, object, embed, video, audio)[src*="/documents/${id}/"]')`), `${title} is drawn in the page`)
    const tree = (await ask(h, '/member/tree')).id, sent = await h.run(`fetch('/api/documents/${id}/file?project=${tree}').then(r => [r.headers.get('content-type'), r.headers.get('content-disposition'), r.headers.get('x-content-type-options')].join('; '))`)
    check(/^application\/octet-stream; attachment/.test(sent) && sent.includes('nosniff'), `${title} is sent as ${sent}`)
    await h.go('#/documents'); await h.gone('body > .fixed')
  }
  check(!await h.run('!!window.ranHere'), 'a script of a document ran')
}

async function viewer(sample) {
  const h = await enter(sample, 'viewer'), { events } = await ask(h, '/timeline'), docs = await ask(h, '/documents'), { photos } = await ask(h, '/photos')
  steps.viewer = 'nothing to edit with'
  for (const page of ['#/photos', '#/events', `#/event/${events.find(e => e.photos.length).id}`, '#/documents', `#/documents/${docs.find(d => d.is_text)?.id ?? docs[0].id}`, '#/connections']) {
    await h.go(page); await h.sees('.desk main'); await h.page.idle(250); await h.see(page.replace(/\W+/g, '-').slice(1), { shot: page === '#/documents' })
    const found = await controls(h); if (found.length) fail('viewer', `can edit on ${page}: ${found.join(', ')}`)
  }
  steps.viewer = 'a face nobody has named'
  let photo; for (const p of photos) { const { faces } = await ask(h, `/photos/${p.id}`); if (faces.some(f => !f.person)) { photo = p.id; break } }
  check(photo, 'the sample has no unnamed face')
  await h.go('#/photos')
  // From photo to photo until it is there: the grid says nothing about who is unnamed.
  await h.tap('.photo-grid button')
  for (let i = 0; !await h.run(`document.querySelector('${VIEWER} img').src.includes('/images/${photo}/')`); i++) { check(i < 200, 'the photo is not among them'); await h.press('ArrowRight') }
  await h.sees({ in: SAID, text: 'Ki ez?' }); const found = await controls(h); if (found.length) fail('viewer', `can edit a photo: ${found.join(', ')}`)
  await h.tap({ in: SAID, text: 'Ki ez?' }); await h.sees('.hub-over [role=dialog]'); await h.escape(); await h.gone('.hub-over [role=dialog]'); await h.sees(VIEWER)
  await h.tap({ in: SAID, text: 'Ki ez?' }); await h.type('.hub-over [role=dialog] input', 'Kovács néni'); await h.see('who'); await h.tap({ in: '.hub-over', text: 'Egyikük sem. Küldés' }).catch(() => h.tap({ in: '.hub-over', text: 'Küldés: Kovács néni' }))
  await h.gone('.hub-over [role=dialog]'); await says(h, SAID, 'Már megnevezted'); await says(h, '.toasts', 'Köszönjük')
  await h.tap({ in: SAID, text: 'Tudok valamit' }); await h.sees('.hub-over [role=dialog]'); await h.escape(); await h.gone('.hub-over [role=dialog]')
  await h.escape(); await h.gone(VIEWER)
  steps.viewer = 'a list that does not come'
  h.expect('/api/documents'); await h.go('#/events'); await h.send('Network.setBlockedURLs', { urls: ['*/api/documents?*'] }); await h.reload(); await h.go('#/documents'); await h.sees({ in: '.desk', text: 'Újra' })
  await h.send('Network.setBlockedURLs', { urls: [] }); await h.tap({ in: '.desk', text: 'Újra' }); await h.gone({ in: '.desk', text: 'Újra' }); await h.sees('main tbody tr')
  steps.viewer = 'what cannot be shown'; await odd(h)
  console.log(`  viewer: ${checkCalls(h, 'viewer', fail)} different calls, all allowed`)
}

// A page that hangs answers nothing, and the script would wait with it.
const late = setTimeout(async () => { console.log(`  ✗ hangs: ${JSON.stringify(steps)}`); await stop(); process.exit(1) }, 100_000)
try {
  await ready
  const [mine, theirs] = await Promise.all([hub('editor', '--odd-files'), hub('others', '--odd-files')])
  const run = (role, does, sample) => does(sample).catch(e => fail(`${role}: ${steps[role] ?? 'signing in'}`, e.message))
  await Promise.all([run('editor', editor, mine), run('viewer', viewer, theirs)])
  checkPages()
} finally { clearTimeout(late); await stop() }
console.log(failures.length ? `${failures.length} problems` : 'Everything as it should be.')
process.exit(failures.length ? 1 : 0)
