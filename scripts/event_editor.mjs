// The editor of an event as a person uses it, in the three places that open it: the Events tab, a
// person's timeline, and the photos. What it stored is read back from the server after every save.
// It writes into the project, so the app has to run on a copy of the invented family
// (scripts/sample_archive.py), never on a real project.
//
//   node scripts/event_editor.mjs --url http://127.0.0.1:5173 [--out <folder> for pictures in every style]
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { launch, settings, sleep } from './chrome.mjs'
import { measure } from './drawn_contrast.mjs'

const opt = name => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? undefined : process.argv[i + 1] }
const url = opt('url'), out = opt('out')
if (!url) { console.error('usage: node scripts/event_editor.mjs --url <address> [--out <folder>]'); process.exit(2) }
if (out) mkdirSync(out, { recursive: true })
const { open, close } = await launch()
let failed = 0

const api = async (path, method = 'GET', body) => (await fetch(`${url}/api${path}`, { method, body: body && JSON.stringify(body), headers: { 'Content-Type': 'application/json' } })).json()
const event = async title => (await api('/events')).find(e => e.title === title)
const check = (ok, what) => { if (!ok) throw new Error(what) }
const same = (a, b, what) => check(JSON.stringify(a) === JSON.stringify(b), `${what}: ${JSON.stringify(a)} instead of ${JSON.stringify(b)}`)

const WINDOW = '[role=dialog]', TOP = '[role=dialog]:last-of-type'
const TITLE = `${WINDOW} input:not([type])`, tab = id => `[data-tab="${id}"]`

function hands(page) {
  const { run, send } = page
  // Of what has the same name, the one in the window on top: that is where a person looks.
  const find = t => `(() => {
    const t = ${JSON.stringify(t)}, windows = [...document.querySelectorAll('${WINDOW}')], root = t.page ? document : windows.at(-1) ?? document
    const seen = e => e.getClientRects().length > 0
    if (typeof t === 'string') return [...(t.startsWith('[role=dialog]') ? document : root).querySelectorAll(t)].filter(seen).at(0)
    const says = e => (e.getAttribute('aria-label') ?? e.textContent).trim(), all = [...root.querySelectorAll('button, a, [role=menuitem], h1, h2, h3, p, span')].filter(seen)
    return all.find(e => says(e) === t.text) ?? all.find(e => says(e).startsWith(t.text))
  })()`
  const until = async (what, expression) => { for (let i = 0; i < 100; i++) { if (await run(expression).catch(() => false)) return; await sleep(50) } throw new Error(what) }
  const name = t => typeof t === 'string' ? t : t.text
  const h = {
    page, run, until,
    sees: t => until(`not there: ${name(t)}`, `!!${find(t)}`),
    gone: t => until(`still there: ${name(t)}`, `!${find(t)}`),
    async click(t) {
      await h.sees(t); await page.idle(100); await run(`${find(t)}.scrollIntoView({ block: 'center' })`); await sleep(80)
      const at = await run(`(() => { const e = ${find(t)}, r = e.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2, top = document.elementFromPoint(x, y); return { x, y, free: e.contains(top) || top?.contains(e), top: top?.outerHTML.slice(0, 90) } })()`)
      check(at.free, `covered: ${name(t)} by ${at.top}`)
      for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1 })
      await sleep(80)
    },
    async type(t, text) { await h.click(t); await run(`${find(t)}.select?.()`); text ? await send('Input.insertText', { text }) : await h.press('Backspace', 8); await sleep(60) },
    async press(key, code, modifiers = 0) { const e = { key, code: key.length === 1 ? `Key${key.toUpperCase()}` : key, windowsVirtualKeyCode: code, modifiers }; await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...e }); await send('Input.dispatchKeyEvent', { type: 'keyUp', ...e }); await sleep(120) },
    escape: () => h.press('Escape', 27),
    /** A field of the browser's own, by the words before it. */
    async choose(at, value) { await h.sees(at); await run(`(() => { const e = ${find(at)}; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(e, ${JSON.stringify(value)}); e.dispatchEvent(new Event('change', { bubbles: true })) })()`); await sleep(60) },
    save: async () => { await h.click({ text: 'Mentés' }); await h.gone(WINDOW) },
    count: s => run(`document.querySelectorAll(${JSON.stringify(s)}).length`),
    async see(step) { if (out) { await page.idle(300); await sleep(250); writeFileSync(join(out, `${step}.png`), await page.shot()) } },
  }
  return h
}

const FLOWS = {
  /** A new event with everything in it, before it was ever saved. */
  async create(h) {
    await h.click(tab('events')); await h.click({ text: 'Új esemény' }); await h.sees(WINDOW)
    await h.until('the title has the focus', `document.activeElement.matches('${TITLE}')`)
    await h.escape(); await h.gone(WINDOW)                                   // nothing written, nothing asked
    await h.click({ text: 'Új esemény' })
    await h.type(TITLE, 'Próba: szüret')
    await h.choose(`${WINDOW} select`, 'travel')
    await h.type(`${WINDOW} input[type=number]`, '19')
    await h.click({ text: 'Mentés' }); await h.sees({ text: 'Az évszámot négy számjeggyel írd.' })
    await h.type(`${WINDOW} input[type=number]`, '1963'); await h.choose(`${WINDOW} select[aria-label*="hónap"]`, '10'); await h.choose(`${WINDOW} select[aria-label^="— nap"]`, '04')
    await h.type(`${WINDOW} [aria-label="Történet"]`, 'Gyalog mentek a **hegyre**.')

    await h.click({ text: 'Fotók hozzáadása' }); await h.sees(`${WINDOW} button[aria-pressed]`)
    const tiles = `[...[...document.querySelectorAll('${WINDOW}')].at(-1).querySelectorAll('button[aria-pressed]')]`
    await h.until('the photos are there', `${tiles}.length > 3`)
    await h.run(`${tiles}.slice(0, 2).forEach(b => b.click())`); await h.see('picker'); await h.click({ text: '2 hozzáadása' })
    await h.until('two photos', `document.querySelectorAll('[data-event-photos] img').length === 2`)

    await h.click({ text: 'Személyek hozzáadása' }); await h.type(`${TOP} input[type=search]`, 'Eszter')
    await h.until('found', `${tiles}.length > 0 && ${tiles}.length < 8`)
    check(await h.run(`/\\d{4}/.test(${tiles}[0].textContent) && /[♥↑↓~]/.test(${tiles}[0].textContent)`), 'a person in the list has no years or no relatives')
    await h.see('people'); await h.run(`${tiles}[0].click()`); await h.click({ text: '1 hozzáadása' })
    await h.until('one person', `document.querySelectorAll('[data-event-people] li').length === 1`)
    await h.click('[data-event-people] button[aria-label^="Fontos esemény"]')

    // Lost only when that is what they want.
    await h.press('k', 75, 2); await h.until('the search stays shut', `document.querySelectorAll('${WINDOW}').length === 1`)
    await h.escape(); await h.sees({ text: 'Nem mentetted a módosításokat.' }); await h.see('unsaved'); await h.click({ text: 'Folytatom' }); await h.sees({ text: 'Mentés' })
    await h.save()
    const made = await event('Próba: szüret'); check(made, 'the event was not made')
    same([made.event_type, made.date, made.year, made.description, made.images.length, made.persons.length, made.persons[0].featured, made.persons[0].role], ['travel', '1963-10-04', 1963, 'Gyalog mentek a **hegyre**.', 2, 1, true, 'participant'], 'the new event')
    await h.sees({ text: 'Próba: szüret' })                                   // its own page is open
  },
  /** Everything that can be changed on an event that is there, then nothing, then it is deleted. */
  async edit(h) {
    const [a, b, c] = (await api('/persons')).filter(p => p.first_name && !p.is_placeholder), pictures = (await api('/images?page_size=10')).items
    const old = await api('/events', 'POST', { title: 'Próba: régi', date: '1950-02', place: 'Példafalva', description: 'Szöveg [1]', person_id: a.id, extra_person_ids: [b.id] })
    await api(`/events/${old.id}/description-citations`, 'POST', { marker: 1, custom_label: 'Egy levél' }); for (const p of pictures) await api(`/events/${old.id}/images`, 'POST', { image_id: p.id })
    await h.page.send('Page.reload'); await sleep(300)
    await h.click(tab('events')); await h.click({ text: 'Próba: régi' }); await h.click({ text: 'Esemény szerkesztése' }); await h.sees(WINDOW)
    const untouched = (await event('Próba: régi')).updated_at
    await h.save(); same((await event('Próba: régi')).updated_at, untouched, 'a save without a change wrote something')

    await h.click({ text: 'Esemény szerkesztése' }); await h.sees({ text: 'még 1' }); await h.click({ text: 'még 1' })
    await h.until('all ten', `document.querySelectorAll('[data-event-photos] img').length === 10`)
    await h.click('[data-event-photos] button')
    await h.type(TITLE, 'Próba: új'); await h.type(`${WINDOW} input[type=number]`, ''); await h.type(`${WINDOW} [aria-label="Történet"]`, 'Más')
    check(await h.count('[data-event-people] button[aria-label$="eltávolítása"]') === 1, 'only the participant can be taken off')
    await h.click('[data-event-people] button[aria-label$="eltávolítása"]')
    // A mention brings the person along.
    await h.click(`${WINDOW} [aria-label="Történet"]`); for (const text of [' @', c.first_name]) await h.page.send('Input.insertText', { text })
    await sleep(300); await h.press('Enter', 13); await h.until('the mentioned person is there', `document.querySelectorAll('[data-event-people] li').length === 2`)
    await h.save()
    const now = await event('Próba: új'); check(now, 'the title was not stored')
    same([now.id, now.date, now.year, now.place, now.images.length, now.persons.length, now.persons[0].role, now.description_citations.length], [old.id, null, null, 'Példafalva', 9, 2, 'primary', 0], 'the changed event')
    check(!now.persons.some(p => p.person_id === b.id) || now.persons[1].person_id === b.id, 'the wrong person was taken off')

    // The connection breaks in the middle: it says so, and the next save finishes without doubling anything.
    await h.click({ text: 'Esemény szerkesztése' }); await h.type(TITLE, 'Próba: félbe'); await h.click('[data-event-photos] button')
    await h.page.send('Network.setBlockedURLs', { urls: ['*/api/event-images/*'] }); await h.click({ text: 'Mentés' }); await h.sees('[role=dialog] [role=alert]'); await h.see('failed')
    h.meant = /event-images/; await h.page.send('Network.setBlockedURLs', { urls: [] }); await h.save()
    same((await event('Próba: félbe')).images.length, 8, 'photos after the second try')

    await h.click({ text: 'Esemény szerkesztése' }); await h.click({ text: 'Törlés' }); await h.sees({ text: 'Törlöd az eseményt?' }); await h.click({ text: 'Mégse' }); await h.sees({ text: 'Mentés' })
    await h.click({ text: 'Törlés' }); await h.click({ text: 'Törlés' }); await h.gone(WINDOW); check(!await event('Próba: félbe'), 'the event is still there')
  },
  /** On a timeline the event is theirs, and a photo of the birth makes a birth. */
  async timeline(h) {
    await h.click(tab('genealogy')); await h.click('main [data-node]'); await h.sees({ text: 'Bio' }); await h.run(`[...document.querySelectorAll('button')].filter(b => b.textContent.trim() === 'Események').at(-1).click()`)
    await h.click({ text: '+ Esemény hozzáadása' }); await h.sees('[data-event-people] li'); await h.sees({ text: 'Főszereplő' })
    await h.type(TITLE, 'Próba: idősor'); await h.save()
    const made = await event('Próba: idősor'); same(made.persons.map(p => p.role), ['primary'], 'whose event it is')
    await h.sees({ text: 'Próba: idősor' })
    await h.click({ text: '+ Fotó csatolása' }); await h.sees(WINDOW)
    same(await h.run(`document.querySelector('${WINDOW} select').selectedOptions[0].textContent`), 'Születés', 'the type'); await h.escape(); await h.gone(WINDOW)
  },
  /** Chosen photos go into a new event together with the people on them. */
  async photos(h) {
    await h.click(tab('images')); await h.sees('[data-photo]')
    // One with several people on it.
    const shown = await h.run(`[...document.querySelectorAll('.photo-tile')].map(e => +(e.querySelector('img')?.src.match(/images\\/(\\d+)/)?.[1] ?? 0))`)
    let tile = -1; for (let i = 0; i < shown.length && tile < 0; i++) if (shown[i] && (await api(`/images/${shown[i]}/persons`)).length > 1) tile = i
    check(tile >= 0, 'no photo with several people'); await h.run(`document.querySelectorAll('.photo-tile')[${tile}].querySelector('input[type=checkbox]').click()`)
    await h.click({ text: 'Eseményhez adás' }); await h.click({ text: 'Új esemény' }).catch(() => h.click({ text: '+ Új' }))
    await h.sees('[data-event-photos] img'); await h.escape(); await h.sees({ text: 'Mégse' })      // back among the events
    await h.click({ text: 'Új esemény' }).catch(() => h.click({ text: '+ Új' })); await h.type(TITLE, 'Próba: fotókból'); await h.sees('[data-event-suggested] li'); await h.see('from-photos')
    await h.click('[data-event-suggested] li button'); await h.click({ text: 'Főszereplő' }); await h.save()
    const made = await event('Próba: fotókból')
    same([made.images.length, made.persons.map(p => p.role)], [1, ['primary']], 'the event of the photos')
  },
}

async function flow(name, steps, { look = 'base', mode = 'dark', width = 1440, height = 900 } = {}) {
  const page = await open({ url, width, height, setup: settings({ look, mode, lang: 'hu' }) }), h = hands(page)
  try { await steps(h); console.log(`ok      ${name}`) }
  catch (e) { failed++; console.log(`FAILED  ${name}: ${e.message.split('\n')[0]}`); await h.see(`FAILED-${name}`) }
  for (const p of new Set(page.problems)) if (!h.meant?.test(p)) { failed++; console.log(`  ${name}, console: ${p.slice(0, 250)}`) }
  await page.close()
}
const picture = name => async h => {
  await h.click(tab('events')); await h.click({ text: 'Mind' }); await h.click({ text: 'Családi találkozó' }); await h.click({ text: 'Esemény szerkesztése' }); await h.sees('[data-event-people] li')
  await sleep(500)                                                         // the window has faded in
  const wide = await h.run(`(() => { const e = document.querySelector('${WINDOW} .overflow-y-auto'); return e.scrollWidth - e.clientWidth })()`); check(wide <= 0, `scrolls sideways by ${wide} px`)
  const { found } = await h.run(`(${measure})()`); check(!found.length, `contrast: ${found.slice(0, 5).join(' | ')}`)
  await h.see(name)
}

try {
  const only = opt('only')?.split(',')
  const jobs = Object.entries(FLOWS).map(([name, steps]) => [name, steps])
  for (const look of ['base', 'album', 'branches']) for (const mode of ['dark', 'light']) jobs.push([`${look}-${mode}`, picture(`${look}-${mode}`), { look, mode }])
  for (const mode of ['dark', 'light']) jobs.push([`narrow-${mode}`, picture(`narrow-${mode}`), { mode, width: 480, height: 900 }])
  const queue = jobs.filter(([name]) => !only || only.includes(name))
  const worker = async () => { while (queue.length) await flow(...queue.shift()) }
  await Promise.all([worker(), worker(), worker()])
} finally { await close() }
process.exit(failed ? 1 : 0)
