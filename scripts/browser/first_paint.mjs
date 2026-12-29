// What stands on <html> after a start, for everything that may be stored about style and mode:
// nothing, the names of the trial, nonsense, and every choice there is. index.html decides it before
// the first paint and look.ts again when the app runs, so both are asked and have to agree. Then the
// settings menu is used as a person would, and the choice has to be there after a reload. The rail is
// asked too: folded or not, it has to be drawn at its width from the start.
//
//   node scripts/browser/first_paint.mjs --url http://127.0.0.1:<port>
import { launch, sleep } from './chrome.mjs'

const url = process.argv[process.argv.indexOf('--url') + 1]
if (!url?.startsWith('http')) { console.error('usage: node scripts/browser/first_paint.mjs --url <address>'); process.exit(2) }
const CASES = [   // stored look, stored mode, what is drawn
  [null, null, 'base dark'], ['darkroom', null, 'base dark'], ['today', null, 'base dark'], ['nonsense', 'nonsense', 'base dark'],
  ['base', 'light', 'base light'], ['darkroom', 'light', 'base light'], ['base', 'dark', 'base dark'],
  ['album', null, 'album dark'], ['album', 'dark', 'album dark'], ['album', 'light', 'album light'],
  ['branches', null, 'branches dark'], ['branches', 'dark', 'branches dark'], ['branches', 'light', 'branches light'],
]
const { open, close } = await launch()
let failed = 0
const NOW = `(d => d.look + ' ' + d.mode)(document.documentElement.dataset)`
const FONTS = `[...document.querySelectorAll('link[data-font-for]')].filter(l => !l.disabled).map(l => l.dataset.fontFor).join()`
const until = async (page, expression) => { for (let i = 0; i < 100; i++) { if (await page.run(expression).catch(() => false)) return true; await sleep(100) } return false }
const report = (what, ok, got) => { if (!ok) failed++; console.log(`${ok ? 'ok    ' : 'FAILED'}  ${what}${ok ? '' : `: ${got}`}`) }

await Promise.all(CASES.map(async ([look, mode, wanted]) => {
  // The first <body> on the page is after the script in the head and before the app.
  const setup = `${look === null ? '' : `localStorage.setItem('mnemosyne_look', '${look}');`}${mode === null ? '' : `localStorage.setItem('mnemosyne_mode', '${mode}');`}
    new MutationObserver((_, o) => { if (document.body) { window.first = ${NOW}; o.disconnect() } }).observe(document, { childList: true, subtree: true })`
  const page = await open({ url, width: 1440, height: 900, setup })
  await until(page, `!!document.querySelector('[data-tab]')`)
  const got = [await page.run('window.first'), await page.run(NOW), await page.run(FONTS)].join(' / ')
  report(`${look} + ${mode} is ${wanted}`, got === [wanted, wanted, wanted.split(' ')[0]].join(' / '), got)
  await page.close()
}))

// The rail as it is first drawn: open or folded as chosen, and until then folded in a narrow window.
await Promise.all([[null, 1440, 'open'], [null, 1000, 'folded'], ['folded', 1440, 'folded'], ['open', 1000, 'open'], ['nonsense', 1440, 'open']].map(async ([stored, width, wanted]) => {
  const setup = `${stored ? `localStorage.setItem('mnemosyne_rail', '${stored}');` : ''} window.widths = []
    new MutationObserver(() => { const w = document.getElementById('rail')?.getBoundingClientRect().width; if (w && w !== widths.at(-1)) widths.push(w) }).observe(document, { childList: true, subtree: true, attributes: true })`
  const page = await open({ url, width, height: 900, setup })
  await until(page, `!!document.querySelector('[data-tab]')`); await page.idle()
  const got = await page.run('widths')
  report(`the rail, ${stored} at ${width} px, is ${wanted}`, got.length === 1 && (got[0] < 70 ? 'folded' : 'open') === wanted, got)
  await page.close()
}))

const page = await open({ url, width: 1440, height: 900 })
const click = (name, scope = 'body') => until(page, `(b => b && (b.click(), true))([...document.querySelectorAll('${scope} button')].find(b => (b.getAttribute('aria-label') || b.textContent).trim() === '${name}'))`)
await click('Settings'); await click('Light')
report('Light in the menu', await until(page, `${NOW} === 'base light'`), await page.run(NOW))
await click('Album')
report('Album is light too', await until(page, `${NOW} === 'album light'`), await page.run(NOW))
await click('Dark')
report('and has a dark version', await until(page, `${NOW} === 'album dark'`), await page.run(NOW))
await click('Branches')
report('Branches is dark as well', await until(page, `${NOW} === 'branches dark'`), await page.run(NOW))
await click('Default'); await click('Light'); await page.run('location.reload()'); await sleep(500)
report('Light is remembered', await until(page, `!!document.querySelector('[data-tab]') && ${NOW} === 'base light'`), await page.run(NOW))
for (const p of page.problems) report('no error in the console', false, p)
await close()
process.exit(failed ? 1 : 0)
