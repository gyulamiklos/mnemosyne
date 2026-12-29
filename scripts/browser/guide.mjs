// Tries the three styles in the app and in the mock-up of the hub, dark and light, with the mouse, and
// saves a picture of each. Style and mode are switched where the user switches them: in the settings,
// in the bar of the mock-up and in its own menu. The app has to run on the invented family (scripts/try-looks.sh).
//
//   node scripts/browser/guide.mjs --url http://127.0.0.1:<port> --out <folder> [--look base] [--mode light]
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { launch, settings, sleep } from './chrome.mjs'

const args = process.argv.slice(2)
const opt = name => { const i = args.indexOf(`--${name}`); return i < 0 ? undefined : args[i + 1] }
const url = opt('url'), out = opt('out')
if (!url || !out) { console.error('usage: node scripts/browser/guide.mjs --url <address> --out <folder>'); process.exit(2) }
mkdirSync(out, { recursive: true })
const LOOKS = { base: 'Alap', album: 'Album', branches: 'Ágak' }, MODES = { dark: 'Sötét', light: 'Világos' }
const { open, close } = await launch()
let failed = 0

function hands(page, look, mode) {
  // A CSS selector, or { text, in } for the innermost control with that name.
  const find = target => `(() => { const t = ${JSON.stringify(target)}, seen = e => e.getClientRects().length > 0
    if (typeof t === 'string') return [...document.querySelectorAll(t)].find(seen)
    const name = e => (e.getAttribute('aria-label') || e.textContent.trim() || e.title || '').trim()
    const all = [...document.querySelectorAll((t.in ?? 'body') + ' :is(button, a, label, h1, h2, h3)')].filter(seen)
    return all.find(e => name(e) === t.text) ?? all.find(e => name(e).startsWith(t.text) || e.title.startsWith(t.text)) })()`
  const until = async (what, expression) => {
    for (let i = 0; i < 80; i++) { if (await page.run(expression).catch(() => false)) return; await sleep(100) }
    throw new Error(what)
  }
  const h = {
    holds: until,
    sees: target => until(`not there: ${JSON.stringify(target)}`, `!!${find(target)}`),
    gone: target => until(`still there: ${JSON.stringify(target)}`, `!${find(target)}`),
    async click(target) {
      await h.sees(target); await page.idle(250)
      await page.run(`${find(target)}.scrollIntoView({ block: 'nearest' })`); await sleep(150)
      const at = await page.run(`(() => { const e = ${find(target)}, r = e.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2, top = document.elementFromPoint(x, y)
        return { x, y, free: e.contains(top) || !!top?.contains(e) } })()`)
      if (!at.free) throw new Error(`covered: ${JSON.stringify(target)}`)
      for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1 })
      await sleep(250)
    },
    type: text => page.send('Input.insertText', { text }),
    async press(key) { for (const type of ['keyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type, key, code: key }); await sleep(250) },
    async see(step) { await page.idle(400); await page.run('document.fonts.ready.then(() => 0)'); await sleep(500); writeFileSync(join(out, `${look}-${mode}-${step}.png`), await page.shot()) },
  }
  return h
}

const PHOTO = 'main [data-photo="8"]', person = text => `document.body.textContent.includes(${JSON.stringify(text)})`

async function app(h, look, mode) {
  await h.click({ text: 'Beállítások' }); await h.click({ text: LOOKS[look] })
  // Another style lays the frame out anew, and the menu is closed with it.
  if (look !== 'base') await h.click({ text: 'Beállítások' })
  await h.click({ text: MODES[mode] })
  await h.holds('style and mode changed', `document.documentElement.dataset.look === '${look}' && document.documentElement.dataset.mode === '${mode}'`); await h.press('Escape')
  await h.click('[data-tab=images]'); await h.sees(PHOTO); await h.see('1-photos')
  await h.click(PHOTO); await h.sees({ text: 'Események' }); await h.see('2-photo')
  if (look === 'album') { await h.click({ text: 'Teljes méret' }); await h.see('2-photo-full'); await h.press('Escape') }
  await h.press('Escape'); await h.holds('the photo is closed', `!document.body.textContent.includes('9 / 50')`)
  await h.click('[data-tab=genealogy]'); await h.sees('main [data-node]'); await h.see('3-tree')
  await h.click('main [data-node] button[title^="Példaházy Eszter"]')
  await h.holds('the panel is open', person('levéltáros')); await h.see('4-person')
  await h.click({ text: look === 'album' ? 'Kapcsolati útvonal…' : 'Kapcsolati útvonal keresése' })
  await h.click('.fixed input'); await h.type('Flóra'); await sleep(400); await h.click('.fixed .overflow-y-auto button')
  await h.holds('the kinship window', `document.body.textContent.includes('Vérrokonok')`); await h.see('5-kinship'); await h.press('Escape')
  await h.holds('Esc closes the kinship window and not the person', `!document.body.textContent.includes('Vérrokonok') && ${person('levéltáros')}`)
  await h.click({ text: 'Exportálás', in: 'main' }); await h.sees({ text: 'Exportálás PNG-ként' }); await h.press('Escape'); await h.gone({ text: 'Exportálás PNG-ként' })
  if (look === 'branches') {
    // The lines open again from whomever one clicks, and the button leads back to the pinned person.
    const whose = name => `document.querySelector('main .line-start p')?.textContent.includes('${name}')`
    await h.click('main [data-node] button[title^="Példaházy István"]')
    await h.holds('the lines of István', whose('Példaházy István')); await h.see('6-lines-of-istvan')
    await h.click({ text: 'Vissza: Példaházy Eszter', in: 'main' }); await h.holds('and back', whose('Példaházy Eszter')); await h.see('6-lines-of-eszter')
    await h.click('main [data-node] button[title^="Példaházy Eszter"]')
    await h.click({ text: 'Képek', in: '.person-panel' })
    await h.holds('only the photos of Eszter', `(n => n > 0 && n < 50)(document.querySelectorAll('main [data-photo]').length)`); await h.see('6-photos-of-eszter')
  }
}

async function hub(h, look, mode) {
  const bar = text => h.click({ text, in: '.mock-bar' }), here = text => h.click({ text, in: '.mock-frame' })
  const is = m => h.holds(`the page is ${m}`, `document.documentElement.dataset.mode === '${m}'`), other = mode === 'dark' ? 'light' : 'dark'
  await bar(LOOKS[look]); await bar(MODES[mode]); await is(mode); await h.see('7-hub-home')
  await here('Családfa'); await h.click('[data-card="26"]'); await h.sees('[role=dialog]'); await h.see('8-hub-tree')
  await here('Átnézés'); await h.click('[data-proposal]'); await here('Elfogadom'); await h.see('9-hub-review')
  await bar('Telefon'); await here('Családfa'); await h.sees('[data-card]'); await h.see('10-hub-phone')
  await h.click('[data-card="11"]'); await here('Teljes oldal'); await h.sees('article h1'); await h.see('11-hub-phone-person')
  // As a reader changes it.
  await h.click('.mock-frame nav a[href="#/home"]'); await here('Továbbiak'); await here(MODES[other]); await is(other); await h.see('12-hub-phone-menu'); await here(MODES[mode]); await is(mode)
}

async function walk(look, mode, part, path, steps) {
  const page = await open({ url: url + path, width: 1600, height: 1000, setup: settings({ lang: 'hu' }) })
  const h = hands(page, look, mode)
  try { await steps(h, look, mode); if (page.problems.length) throw new Error('console: ' + page.problems[0].slice(0, 200)); console.log(`ok      ${look}-${mode}/${part}`) }
  catch (e) { failed++; await h.see(`FAILED-${part}`); console.log(`FAILED  ${look}-${mode}/${part}: ${e.message}`) }
  await page.close()
}
const jobs = Object.keys(LOOKS).flatMap(look => Object.keys(MODES).map(mode => [look, mode])).filter(([look, mode]) => [undefined, look].includes(opt('look')) && [undefined, mode].includes(opt('mode')))
  .flatMap(which => [[...which, 'app', '/', app], [...which, 'hub', '/mockup.html', hub]])
await Promise.all(Array.from({ length: 4 }, async () => { for (let job; (job = jobs.shift());) await walk(...job) }))
await close()
process.exit(failed ? 1 : 0)
