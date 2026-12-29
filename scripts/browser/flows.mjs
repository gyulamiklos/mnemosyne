// Clicks through the main flows of every tab as a person would: with the mouse at the place of the
// thing and with keys, not with el.click(). Fails when something is missing, covered, does not
// close with Esc, or writes an error to the console. It changes nothing in the project.
//
//   node scripts/browser/flows.mjs --url http://127.0.0.1:5173 [--look base] [--mode dark] [--lang hu] [--size 1440x900] [--out <folder>]
//
// With --out it also saves a picture after every step that ends in `see(...)`, and the gallery of
// the shared pieces. The app has to run on the invented family (scripts/try-looks.sh).
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { launch, settings, sleep } from './chrome.mjs'

const args = process.argv.slice(2)
const opt = (name, fallback) => { const i = args.indexOf(`--${name}`); return i < 0 ? fallback : args[i + 1] }
const url = opt('url'), look = opt('look', 'base'), mode = opt('mode', 'dark'), lang = opt('lang', 'hu'), out = opt('out')
const [width, height] = opt('size', '1440x900').split('x').map(Number)
if (!url) { console.error('usage: node scripts/browser/flows.mjs --url <address> [--look <name>] [--mode dark|light] [--out <folder>]'); process.exit(2) }
if (out) mkdirSync(out, { recursive: true })
const tr = (hu, en) => lang === 'hu' ? hu : en
const { open, close } = await launch()
let failed = 0

/** What a flow can do. A target is a CSS selector, or { text, in } for the innermost element with that text or name. */
function hands(page, name) {
  const { run, send } = page
  const find = target => `(() => {
    const t = ${JSON.stringify(target)}
    const seen = e => e.getClientRects().length > 0
    if (typeof t === 'string') return [...document.querySelectorAll(t)].find(seen)
    const all = [...document.querySelectorAll((t.in ?? 'body') + ' :is(button, a, label, [role=menuitem], input, tr, h1, h2, p, span)')].filter(seen)
    return all.find(e => (e.getAttribute('aria-label') ?? e.textContent).trim() === t.text) ?? all.find(e => (e.getAttribute('aria-label') ?? e.textContent).trim().startsWith(t.text))
  })()`
  const until = async (what, expression) => {
    for (let i = 0; i < 80; i++) { if (await run(expression).catch(() => false)) return; await sleep(100) }
    throw new Error(what)
  }
  const label = target => typeof target === 'string' ? target : `"${target.text}"`
  const h = {
    run,
    sees: target => until(`not there: ${label(target)}`, `!!${find(target)}`),
    gone: target => until(`still there: ${label(target)}`, `!${find(target)}`),
    async click(target) {
      await h.sees(target); await page.idle(200)      // what is still loading may move it
      await run(`${find(target)}.scrollIntoView({ block: 'nearest' })`); await sleep(120)
      const at = await run(`(() => { const e = ${find(target)}, r = e.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + Math.min(r.height / 2, 200)
        const top = document.elementFromPoint(x, y); return { x, y, free: e.contains(top) || top?.contains(e), top: top?.outerHTML.slice(0, 90) } })()`)
      if (!at.free) throw new Error(`covered: ${label(target)} by ${at.top}`)
      for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1 })
      await sleep(150)
    },
    send,
    async move({ x, y }) { await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' }); await sleep(100) },
    /** Enter as a key that presses the button in focus: that needs the character too. */
    async enter() {
      const event = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }
      await send('Input.dispatchKeyEvent', { type: 'keyDown', text: '\r', ...event }); await send('Input.dispatchKeyEvent', { type: 'keyUp', ...event }); await sleep(150)
    },
    async type(target, text) { await h.click(target); await send('Input.insertText', { text }); await sleep(250) },
    async press(key, modifiers = 0) {
      const code = { Escape: 27, Tab: 9, Enter: 13, ArrowRight: 39, ArrowLeft: 37, ArrowDown: 40, ArrowUp: 38 }[key] ?? key.toUpperCase().charCodeAt(0)
      const event = { key, code: key.length === 1 ? `Key${key.toUpperCase()}` : key, windowsVirtualKeyCode: code, modifiers }
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...event }); await send('Input.dispatchKeyEvent', { type: 'keyUp', ...event }); await sleep(150)
    },
    /** Opens something, closes it with Esc, and the page under it is still the same. */
    async dialog(target, selector = '[role=dialog]') {
      await h.click(target); await h.sees(selector); await h.see(typeof target === 'string' ? 'dialog' : target.text)
      await h.press('Escape'); await h.gone(selector)
    },
    async holds(what, expression) { await until(`does not hold: ${what}`, expression) },
    async see(step) { if (out) { await page.idle(); await sleep(400); writeFileSync(join(out, `${look}-${name}-${step.replace(/\W+/g, '_')}.png`), await page.shot()) } },
  }
  return h
}

const tab = id => `[data-tab="${id}"]`
const count = selector => `document.querySelectorAll(${JSON.stringify(selector)}).length`
const PHOTO = '[data-photo]'
const SELECTION = 'body > [role=group][aria-live]'

const FLOWS = {
  async scan(h) {
    await h.click(tab('scan'))
    await h.sees({ text: tr('Beolvasás indítása', 'Start scan') })
    await h.click('main [role=switch]'); await h.click('main [role=switch]')
  },
  async clusters(h) {
    await h.click(tab('clusters')); await h.sees('main .grid img')
    const all = await h.run(count('main .grid > *'))
    await h.click({ text: tr('Névtelen', 'Unnamed'), in: 'main' })
    await h.holds('fewer clusters', `${count('main .grid > *')} < ${all}`)
    await h.click({ text: tr('Mind', 'All'), in: 'main' })
    await h.type('main input[type=search]', 'Eszter')
    await h.holds('found by name', `${count('main .grid > *')} < ${all} && ${count('main .grid > *')} > 0`)
    await h.dialog('main .grid img')
    await h.click('main .grid img'); await h.click({ text: tr('Fotók', 'Photos'), in: '[role=dialog]' }); await h.sees('[role=dialog] img')
    await h.press('Escape'); await h.gone('[role=dialog]')
    await h.click('main .grid [role=checkbox]'); await h.sees(SELECTION)
    await h.click({ text: tr('Törlés', 'Clear'), in: SELECTION }); await h.gone(SELECTION)
  },
  async images(h) {
    await h.click(tab('images'))
    await h.sees(PHOTO)
    const all = await h.run(count(PHOTO))
    await h.click({ text: tr('Nincs arc', 'No face'), in: 'main [role=radiogroup]' })
    await h.holds('fewer photos', `${count(PHOTO)} < ${all} && ${count(PHOTO)} > 0`)
    await h.click({ text: tr('Mind', 'All'), in: 'main' }); await h.holds('all photos again', `${count(PHOTO)} === ${all}`)
    await h.click(PHOTO)
    if (look === 'album') {   // first a page beside the gallery, from there over the whole window
      const shown = `document.querySelector('.photo-page img').src`
      await h.sees('.photo-page img'); await h.see('page'); await h.holds('the gallery is still there', `${count(PHOTO)} === ${all}`)
      const before = await h.run(shown)
      await h.press('ArrowRight'); await h.holds('right shows the next photo', `${shown} !== ${JSON.stringify(before)}`)
      await h.press('ArrowLeft'); await h.holds('left shows the first again', `${shown} === ${JSON.stringify(before)}`)
      await h.press('Escape'); await h.gone('.photo-page')
      await h.click(PHOTO); await h.click('.photo-page button[aria-label="' + tr('Teljes méret', 'Full size') + '"]')
    }
    await h.sees('.fixed img'); await h.see('viewer'); await h.press('Escape'); await h.gone('.fixed img')
    if (look === 'album') { await h.sees('.photo-page img'); await h.press('Escape'); await h.gone('.photo-page') }
    await h.holds('the focus is on the photo', `document.activeElement.dataset.photo === '0'`)
    await h.press('ArrowRight'); await h.holds('right goes to the next', `document.activeElement.dataset.photo === '1'`)
    await h.press('ArrowDown'); await h.holds('down goes to the next row', `+document.activeElement.dataset.photo > 1`)
    await h.click('.photo-tile input[type=checkbox]')
    await h.dialog({ text: tr('Eseményhez adás', 'Add to event') })
    await h.click({ text: tr('Törlés', 'Clear'), in: SELECTION }); await h.gone(SELECTION)
    await h.click({ text: tr('Lista', 'List'), in: 'main' }); await h.sees({ text: tr('Fájl', 'File'), in: 'main' })
  },
  /** Every face of a photo is listed, and who it is can be put right there. Esc takes only the choice away. */
  async faces(h) {
    const row = '[data-face]:has(button img)', pencil = `${row} button[aria-label="${tr('Ez valaki más', 'It is somebody else')}"]`
    await h.click(tab('images')); await h.click({ text: tr('Van arc', 'Has a face'), in: 'main [role=radiogroup]' }); await h.click(PHOTO)
    if (look === 'album') { await h.sees('.photo-page [data-face]'); await h.click('.photo-page button[aria-label="' + tr('Teljes méret', 'Full size') + '"]') }
    await h.sees('.photo-viewer [data-face]')
    const named = `!!document.querySelector(${JSON.stringify(`.photo-viewer ${pencil}`)})`      // the first photo may have only faces nobody named
    for (let i = 0; i < 20 && !await h.run(named); i++) { await h.press('ArrowRight'); await h.sees('.photo-viewer [data-face]') }
    await h.click(`.photo-viewer ${pencil}`); await h.sees('.over-photo input'); await h.see('who')
    await h.press('ArrowRight'); await h.press('Escape'); await h.gone('.over-photo'); await h.sees('.photo-viewer')
  },
  async events(h) {
    await h.click(tab('events')); await h.sees('main .grid img')
    await h.click({ text: tr('Mind', 'All'), in: 'main' })
    await h.click('main .grid img'); await h.sees('.ui-back'); await h.see('one')
    await h.click('main .grid button'); await h.sees('.fixed img'); await h.press('Escape'); await h.gone('.fixed img')
    await h.click('.ui-back')
    await h.dialog({ text: tr('Új esemény', 'New event') })
  },
  async genealogy(h) {
    await h.click(tab('genealogy')); await h.sees('main [data-node]')
    await h.click({ text: tr('Személyek listája', 'Person list') }); await h.type('main input[type=search]', 'Eszter')
    await h.holds('found by name', `${count('[data-person]')} > 0 && ${count('[data-person]')} < 5`); await h.see('list')
    await h.click({ text: tr('Személyek listája', 'Person list') }); await h.holds('the list is out of reach', `!!document.querySelector('.person-list[inert]')`)
    await h.dialog({ text: tr('Új személy', 'New person') })
    await h.click({ text: tr('Továbbiak', 'More') }); await h.sees('[role=menu]'); await h.see('menu'); await h.press('ArrowDown'); await h.press('Escape'); await h.gone('[role=menu]')
    await h.click({ text: tr('Statisztika', 'Statistics'), in: 'main' }); await h.gone('main [data-node]')
    await h.click({ text: tr('Fa', 'Tree'), in: 'main' }); await h.click('main [data-node]')
    await h.sees({ text: 'Bio', in: look === 'branches' ? '.person-panel' : 'main' }); await h.see('person')
  },
  /** A man with two wives: whichever is chosen, in the tree or by the search, stands beside him with her child. */
  async wives(h) {
    const name = { ilona: tr('Csillagszóró Ilona', 'Ilona Csillagszóró'), judit: tr('Meseszőllősy Judit', 'Judit Lujza Meseszőllősy'), odon: tr('Képzeletfy Ödön', 'Ödön Képzeletfy'), andor: tr('Képzeletfy Andor', 'Andor Képzeletfy'), maria: tr('Képzeletfy Mária', 'Mária Magdolna Képzeletfy') }
    const node = who => `[...document.querySelectorAll('main :is(.tree-print, .tree-oval, .tree-station)')].find(e => e.textContent.includes('${name[who].split(' ')[0]}') && e.textContent.includes('${name[who].split(' ').at(-1)}'))`
    const there = who => h.holds(`${who} is in the tree`, `!!${node(who)}`)
    const find = async who => { await h.press('k', 2); await h.type('.fixed input', name[who].split(' ')[lang === 'hu' ? 1 : 0]); await h.holds(`${who} is found`, `[...document.querySelectorAll('.fixed button')].some(e => e.textContent.includes('${name[who].split(' ')[0]}'))`); await h.enter(); await h.gone('.fixed input') }
    await h.click(tab('scan'))
    for (const [who, child] of [['ilona', 'andor'], ['judit', 'maria']]) {
      await find(who); await there(who); await there('odon'); await there(child); await h.see(who)
      await h.holds(`${who} stands in the row of her husband`, `Math.abs(${node(who)}.getBoundingClientRect().y - ${node('odon')}.getBoundingClientRect().y) < 2`)
    }
  },
  /** Branches: tree, list, key, panel and photos show the lines of whoever is chosen, and one step leads back to the pinned person. */
  async lines(h) {
    if (look !== 'branches') return
    const name = { eszter: tr('Példaházy Eszter', 'Eszter Példaházy'), istvan: tr('Példaházy István', 'István Példaházy'), gabor: tr('Példaházy Gábor', 'Gábor Példaházy'), ambrus: tr('Példaházy Ambrus', 'Ambrus Példaházy'),
      borbala: tr('Felhővári Borbála', 'Borbála Felhővári'), anna: tr('Példaházyné Mintavölgyi', 'Anna Mária'), maria: tr('Képzeletfy Mária', 'Mária Magdolna') }
    const station = who => `main .tree-station[title^="${name[who]}"]`
    const text = selector => `(document.querySelector('${selector}')?.textContent ?? '')`
    const back = { text: tr('Vissza: ', 'Back to ') + name.eszter }
    /** `wanted`: the letters of each person, in the tree and in the list. `key`: the letters of the key over the tree. */
    const shows = async (start, key, wanted) => {
      await h.holds(`the lines are those of ${start}`, `${text('main .line-start p')}.includes('${name[start]}')`)
      await h.holds(`the tree stands around ${start}`, `!!document.querySelector('${station(start)} [title="${tr('Fókusz személy', 'Focus person')}"]')`)
      await h.holds(`the key is ${key || 'empty'}`, `[...document.querySelectorAll('main .line-key li')].map(l => l.textContent.trim()[0]).join('') === '${key}'`)
      for (const [who, letters] of Object.entries(wanted)) {
        await h.holds(`${who} has "${letters}" in the tree of ${start}`, `!!document.querySelector('${station(who)}') && ${text(`${station(who)} .line-letters`)} === '${letters}'`)
        await h.holds(`${who} has "${letters}" in the list, from ${start}`, `(e => !!e && (e.querySelector('.line-letters')?.textContent ?? '') === '${letters}')(document.querySelector('[data-person] [title^="${name[who]}"]')?.closest('[data-person]'))`)
      }
    }
    await h.click(tab('genealogy')); await h.click({ text: tr('Személyek listája', 'Person list') })
    const pinned = () => shows('eszter', 'ABCD', { eszter: 'ABCD', istvan: 'AB', gabor: 'A', ambrus: 'A', anna: 'B', maria: 'CD' })
    await pinned(); await h.gone(back); await h.see('pinned')
    // Of the grandfather only the parents are known, so there are two lines and no empty letters.
    const grandfather = () => shows('gabor', 'AC', { gabor: 'AC', ambrus: 'A', borbala: 'C', anna: '', istvan: 'AC', eszter: 'AC' })
    await h.click(station('gabor')); await grandfather(); await h.sees(back); await h.see('grandfather')
    await h.holds('the panel shows his lines', `[...document.querySelectorAll('.person-panel header .rounded-full')].map(e => e.textContent).filter(s => /^[A-D]$/.test(s)).join('') === 'AC'`)
    await h.click(tab('images')); await h.sees(PHOTO)
    await h.holds('he is still beside the photos', `${text('.person-panel header')}.includes('${name.gabor}')`)
    await h.holds('his photos carry his letters', `(all => all.length > 0 && all.every(e => e.textContent.includes('A') && e.textContent.includes('C')))([...document.querySelectorAll('.photo-tile .line-letters')])`)
    await h.click(tab('genealogy')); await h.click({ text: tr('Személyek listája', 'Person list') }); await grandfather()
    await h.click(station('ambrus')); await shows('ambrus', '', { ambrus: '', gabor: '', eszter: '' })
    await h.sees({ text: tr('Itt nem ismert szülő', 'No parents are known'), in: 'main' }); await h.see('no_parents')
    await h.click(back); await h.gone('.person-panel'); await pinned(); await h.gone(back)
    // The father has four known grandparents: each letter begins again with one of them.
    await h.click(station('istvan')); await shows('istvan', 'ABCD', { istvan: 'ABCD', gabor: 'AB', ambrus: 'A', borbala: 'B', anna: 'CD', maria: '', eszter: 'ABCD' })
    await h.click({ text: tr('Bezár', 'Close'), in: '.person-panel' }); await pinned()
  },
  async documents(h) {
    await h.click(tab('documents')); await h.sees('main tbody tr')
    const all = await h.run(count('main tbody tr'))
    await h.type('main input[type=search]', 'Eszter'); await h.holds('fewer rows', `${count('main tbody tr')} < ${all}`)
    await h.press('Escape'); await h.holds('Esc empties the search', `${count('main tbody tr')} === ${all}`)
    await h.click('main tbody input[type=checkbox]'); await h.click({ text: tr('Törlés', 'Clear'), in: SELECTION }); await h.gone(SELECTION)
    await h.dialog({ text: tr('Új', 'New') }); await h.dialog({ text: tr('Típusok', 'Types') })
    await h.click({ text: tr('Új', 'New') }); await h.click('[role=dialog] .grid button:nth-child(2)')
    await h.sees({ text: tr('Dokumentum feltöltése', 'Upload document') }); await h.press('Escape'); await h.gone('[role=dialog]')
  },
  async connections(h) {
    await h.click(tab('connections')); await h.sees('main svg image, main svg circle')
    await h.click({ text: tr('Személyek szűrése', 'Filter persons'), in: 'main' })
    await h.click({ text: tr('Rangsor', 'Ranking'), in: 'main' }); await h.click({ text: tr('Növelés', 'Increase'), in: 'main' })
    await h.dialog('main button[aria-expanded]')
  },
  /** The rail folded to its icons: it stays so over tabs and a reload, and everything can still be reached. */
  async folding(h) {
    const button = '[data-fold]', rail = `document.getElementById('rail').getBoundingClientRect().width`
    const tip = `(document.querySelector('.rail-tip')?.textContent ?? '')`
    const folded = `document.querySelector('${button}').getAttribute('aria-expanded') === 'false' && ${rail} < 70`
    const open = `document.querySelector('${button}').getAttribute('aria-expanded') === 'true' && ${rail} > 200`
    await h.holds('the project has its name', `document.querySelector('.rail-project')?.textContent.trim().startsWith('Példaházy')`)
    const project = await h.run(`document.querySelector('.rail-project').textContent.trim()`)
    /** Menus are drawn over everything and lie inside the window. */
    const menu = async selector => { await h.sees(selector); await h.holds(`${selector} is not cut off`, `(e => { const r = e.getBoundingClientRect(), at = (x, y) => e.contains(document.elementFromPoint(x, y))
      return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && at(r.left + 12, r.top + 12) && at(r.right - 12, r.bottom - 12) })(document.querySelector('${selector}'))`) }
    await h.holds('it starts open', open)
    await h.holds('the project is as wide as the rail', `document.querySelector('.rail-project').getBoundingClientRect().width > ${rail} - 30`)
    await h.click('.rail-project'); await menu('.project-menu'); await h.see('project_open'); await h.press('Escape'); await h.gone('.project-menu')
    const places = `[...document.querySelectorAll('.rail-button svg')].map(e => Math.round(e.getBoundingClientRect().x) + ',' + Math.round(e.getBoundingClientRect().y)).join(' ')`
    const before = await h.run(places)
    await h.click(button); await h.holds('folded', folded)
    await h.holds('every icon stays where it was', `${places} === ${JSON.stringify(before)}`)
    await h.click(tab('images')); await h.sees(PHOTO); await h.holds('folded on another tab', `${folded} && document.querySelector('${tab('images')}').getAttribute('aria-current') === 'page'`)
    await h.holds('the word of the icon under the mouse', `!${tip}`)   // a click puts it away
    await h.run('location.reload()'); await sleep(300); await h.sees(tab('images')); await h.holds('folded after a reload', folded)
    // Every icon has a name; the mouse and the keyboard both show it.
    await h.holds('every icon has a name', `[...document.querySelectorAll('#rail button')].every(b => b.getAttribute('aria-label'))`)
    const at = await h.run(`(r => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 }))(document.querySelector('.rail-project').getBoundingClientRect())`)
    await h.move(at); await h.holds('the name of the project is shown', `${tip} === ${JSON.stringify(project)}`); await h.see('tip')
    await h.click('.rail-project'); await menu('.project-menu'); await h.holds('the menu names the project', `document.querySelector('.project-menu').textContent.includes(${JSON.stringify(project)})`)
    await h.see('project_folded'); await h.press('Escape'); await h.gone('.project-menu')
    await h.holds('the focus is back on the project', `document.activeElement.matches('.rail-project')`)
    await h.press('Tab'); await h.holds('Tab goes to the first tab and shows its name', `document.activeElement.matches('${tab('scan')}') && ${tip} === document.activeElement.getAttribute('aria-label')`)
    await h.press('Escape'); await h.holds('Esc puts the name away', `!${tip}`)
    const settings = '#rail [aria-label="' + tr('Beállítások', 'Settings') + '"]'
    await h.click(settings); await menu('body > [role=dialog]'); await h.press('Escape'); await h.gone('body > [role=dialog]')
    await h.press('k', 2); await h.sees('.fixed input'); await h.press('Escape'); await h.gone('.fixed input')
    // Pulled by its edge: open past the middle, and folded again without letting go.
    const mouse = (type, x) => h.send('Input.dispatchMouseEvent', { type, x, y: 400, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 })
    const pull = async (...xs) => { await mouse('mousePressed', xs[0]); for (const x of xs.slice(1)) { await mouse('mouseMoved', x); await sleep(60) } await mouse('mouseReleased', xs.at(-1)) }
    const edge = async () => await h.run(rail) + 3
    await pull(await edge(), 100, 180); await h.holds('pulled open', open)
    await pull(await edge(), 100, 180); await h.holds('pulled to and fro it stays open', open)
    await pull(await edge(), 150, 90); await h.holds('pulled shut', folded)
    // Unfolded with the keyboard.
    await h.run(`document.querySelector('${button}').focus()`); await h.enter(); await h.holds('open again', open)
    await h.run('location.reload()'); await sleep(300); await h.sees(tab('scan')); await h.holds('open after a reload', open)
  },
  async shell(h) {
    await h.sees(tab('scan'))
    await h.dialog({ text: tr('Beállítások', 'Settings') }); await h.dialog({ text: tr('Névjegy', 'About') })
    await h.press('k', 2); await h.sees('.fixed input'); await h.press('Escape'); await h.gone('.fixed input')
    await h.press('j', 2); await h.sees('.ai-panel'); await h.press('j', 2); await h.gone('.ai-panel')
    if (look === 'branches') { await h.click(tab('images')); await h.sees(PHOTO); const all = await h.run(count(PHOTO))
      await h.click(tab('genealogy')); await h.click(`main .tree-station[title^="${tr('Példaházy Gábor', 'Gábor Példaházy')}"]`); await h.sees('.person-panel')
      // Whoever is chosen stays chosen on every tab, and the tree and the photos show them.
      const same = `!!document.querySelector('.person-panel header')?.textContent.includes('${tr('Példaházy Gábor', 'Gábor Példaházy')}')`
      await h.click(tab('images')); await h.holds('fewer photos', `${count(PHOTO)} > 0 && ${count(PHOTO)} < ${all}`); await h.see('chosen')
      const photos = await h.run(count(PHOTO))
      for (const id of ['events', 'documents', 'genealogy']) { await h.click(tab(id)); await h.holds(`still chosen on ${id}`, same) }
      await h.holds('chosen in the tree', `${count('main .tree-station[aria-pressed=true]')} === 1`)
      await h.click({ text: tr('Képek', 'Photos'), in: '.person-panel' }); await h.holds('still chosen on images', same)
      await h.holds('the photos of this person', `${count(PHOTO)} === ${photos}`)
      await h.click({ text: tr('Bezár', 'Close'), in: '.person-panel' }); await h.gone('.person-panel')
      await h.holds('all photos again', `${count(PHOTO)} > ${photos}`)
    }
  },
}

// The gallery holds an avatar whose picture is missing, to show its initials: that one error is meant.
const MEANT = /\/api\/faces\/-1\//

/** The shared pieces: focus stays in a dialog, Esc closes one at a time, the menu goes with the arrows. */
async function gallery(h) {
  await h.sees({ text: 'PhotoGrid' })
  await h.see('top')
  await h.press('Tab'); await h.press('Tab'); await h.see('focus')
  await h.click({ text: 'Továbbiak' }); await h.holds('the first item has the focus', `document.activeElement.textContent.startsWith('Exportálás')`)
  await h.press('ArrowDown'); await h.press('ArrowDown'); await h.press('ArrowDown')
  await h.holds('the arrows pass over the disabled item', `document.activeElement.textContent.startsWith('Törlés')`); await h.see('menu')
  await h.press('Escape'); await h.holds('the focus is back', `document.activeElement.textContent.startsWith('Továbbiak')`)
  await h.dialog({ text: 'Popover', in: '.flex' })
  await h.click({ text: 'Dialog', in: '.flex' }); await h.holds('the field has the focus', `document.activeElement.matches('[role=dialog] input')`); await h.see('dialog')
  for (let i = 0; i < 6; i++) await h.press('Tab')
  await h.holds('Tab stays inside', `!!document.activeElement.closest('[role=dialog]')`)
  await h.click({ text: 'Személy létrehozása' }); await h.holds('two dialogs', `${count('[role=dialog]')} === 2`)
  await h.press('Escape'); await h.holds('one is left', `${count('[role=dialog]')} === 1`)
  await h.press('Escape'); await h.gone('[role=dialog]')
  await h.holds('the focus is back on the button', `document.activeElement.textContent === 'Dialog'`)
  await h.click('[role=radiogroup][aria-label=Szűrő] button'); await h.press('ArrowRight')
  await h.holds('the arrows choose', `document.activeElement.getAttribute('aria-checked') === 'true' && document.activeElement.textContent.startsWith('Van arc')`)
}

async function flow(name, address, steps, size = { width, height }) {
  const page = await open({ url: address, ...size, setup: settings({ look, mode, lang }) })
  const h = hands(page, name)
  try { await steps(h); console.log(`ok      ${look}/${name}`) }
  catch (e) { failed++; console.log(`FAILED  ${look}/${name}: ${e.message.split('\n')[0]}`); await h.see('FAILED') }
  for (const p of new Set(page.problems)) {
    if (name === 'gallery' && MEANT.test(p)) continue
    failed++; console.log(`  console: ${p.slice(0, 250)}`) }
  await page.close()
}

try {
  const only = opt('only')?.split(',')
  // Every flow has a browser context of its own, so they do not disturb each other.
  const jobs = Object.entries(FLOWS).map(([name, steps]) => [name, url, steps])
  jobs.push(['gallery', `${url}/?gallery`, gallery, { width, height: 3000 }])
  const queue = jobs.filter(([name]) => !only || only.includes(name))
  const worker = async () => { while (queue.length) await flow(...queue.shift()) }
  await Promise.all([worker(), worker(), worker(), worker()])
} finally { await close() }
process.exit(failed ? 1 : 0)
