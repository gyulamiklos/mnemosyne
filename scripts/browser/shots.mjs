// Screenshots of the running desktop app in headless Chrome, and a check of the text contrast
// as it is really drawn.
//
//   node scripts/browser/shots.mjs --url http://127.0.0.1:5173 --out <folder> [--look base] [--mode dark] [--audit]
//                          [--only scan,images] [--lang hu] [--size 1440x900]
//
// The app has to run on an invented project, never on a real one. Views are the seven tabs and
// a few screens behind them (see VIEWS). --audit prints every text below WCAG AA with its
// colours; text on a photograph or on a gradient cannot be measured this way and is only counted.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { launch, settings, sleep } from './chrome.mjs'
import { measure } from './drawn_contrast.mjs'

const args = process.argv.slice(2)
const opt = (name, fallback) => { const i = args.indexOf(`--${name}`); return i < 0 ? fallback : args[i + 1] }
const url = opt('url'), out = opt('out'), look = opt('look', 'base'), mode = opt('mode', 'dark'), lang = opt('lang', 'hu')
const audit = args.includes('--audit'), only = opt('only')?.split(',')
const [width, height] = opt('size', '1440x900').split('x').map(Number)
if (!url || !out) { console.error('usage: node scripts/browser/shots.mjs --url <address> --out <folder> [--look <name>] [--mode dark|light] [--audit]'); process.exit(2) }

const TABS = ['scan', 'clusters', 'images', 'events', 'genealogy', 'documents', 'connections']
const tab = i => `document.querySelector('[data-tab="${TABS[i]}"]').click()`
// Clicks the innermost element with this text (or title), as a person would find it.
const click = (text, scope = 'body') => `(() => {
  const all = [...document.querySelectorAll(${JSON.stringify(scope)} + ' *')].filter(e => e.getClientRects().length)
  const el = all.find(e => e.title?.startsWith(${JSON.stringify(text)})) ?? all.filter(e => e.textContent.includes(${JSON.stringify(text)})).pop()
  if (!el) throw new Error('nothing to click: ' + ${JSON.stringify(text)})
  el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })) })()`
const first = selector => `document.querySelector(${JSON.stringify(selector)}).click()`
const key = (k, ctrl) => `window.dispatchEvent(new KeyboardEvent('keydown', { key: '${k}', ctrlKey: ${!!ctrl} }))`
const tr = (hu, en) => lang === 'hu' ? hu : en
const TREE = [tab(4), click(tr('Visszaállítás', 'Reset'), 'main')]     // without it the zoom depends on timing
const VIEWS = {
  scan: [tab(0)], clusters: [tab(1)], images: [tab(2)], events: [tab(3)],
  genealogy: TREE, documents: [tab(5)], connections: [tab(6)],
  settings: [tab(0), click(tr('Beállítások', 'Settings'))],
  search: [tab(0), key('k', true)],
  assistant: [tab(0), key('j', true)],
  'cluster-open': [tab(1), first('main .grid img')],
  'photo-grid': [tab(2), `localStorage.setItem('img_view_mode', 'grid'); location.reload()`, tab(2)],
  'photo-open': [tab(2), first('main img')],
  'photo-people': [tab(2), first('[data-photo="8"]')],
  'event-open': [tab(3), first('main .grid img')],
  'event-new': [tab(3), click(tr('Új esemény', 'New event'))],
  person: [...TREE, first('main [data-node]')],
  statistics: [tab(4), click(tr('Statisztika', 'Statistics'), 'main')],
  'tree-export': [...TREE, click(tr('Exportálás', 'Export'), 'main')],
  share: [tab(4), click(tr('Megosztás', 'Share'))],
  'document-open': [tab(5), first('main tbody tr:nth-child(2)')],
  'document-edit': [tab(5), first(`main tbody button[title="${tr('Szerkesztés', 'Edit')}"]`)],
  'document-types': [tab(5), click(tr('Típusok', 'Types'))],
  'connections-list': [tab(6), click(tr('Rangsor', 'Ranking'), 'main')],
  kinship: [...TREE, first('main [data-node]'), click(tr('Kapcsolati útvonal keresése', 'Find relationship path')),
    `[...document.querySelectorAll('.fixed .overflow-y-auto button')].at(-1).click()`],
  hub: [click(tr('Családi hub', 'Family hub'))],
}

const { open, close, problems } = await launch()

const START = `!!document.querySelector('[data-tab]')`
// Until nothing was requested for half a second, and the pictures and fonts are there.
const SETTLED = `(async () => {
  for (let n = -1, quiet = 0, i = 0; quiet < 5 && i < 60; i++) {
    const now = performance.getEntriesByType('resource').length
    quiet = now === n && [...document.images].every(m => m.complete || m.loading === 'lazy') ? quiet + 1 : 0
    n = now; await new Promise(r => setTimeout(r, 100))
  }
  await document.fonts.ready })()`
let bad = 0
async function shoot(name, steps) {
  const page = await open({ url, width, height, setup: settings({ look, mode, lang }) })
  const run = page.run
  const ready = async () => { for (let i = 0; i < 150 && !await run(START).catch(() => false); i++) await sleep(100) }
  let report = `${look}-${mode}/${name}`
  try {
    for (const s of steps) {
      await ready(); await page.idle(); await run(SETTLED)
      // What a step clicks on may still be loading.
      for (let i = 0; ; i++) { try { await run(s); break } catch (e) { if (i > 40) throw e; await sleep(250) } }
      await sleep(400)
    }
    await page.idle(); await run(SETTLED); await sleep(700); await run(SETTLED)
  } catch (e) { bad++; report += `: STEP FAILED ${e.message.split('\n')[0]}` }
  writeFileSync(join(out, `${name}.png`), await page.shot())
  if (audit) {
    const m = await run(`(${measure})()`)
    bad += m.found.length
    report += `: ${m.texts} texts, ${m.unmeasured} on a picture or gradient, ${m.found.length} kinds below AA`
    for (const f of m.found) report += '\n   ' + f
  }
  if (audit || report.includes('FAILED')) console.log(report)
  await page.close()
}

try {
  mkdirSync(out, { recursive: true })
  const queue = Object.entries(VIEWS).filter(([name]) => !only || only.includes(name))
  await Promise.all(Array.from({ length: 5 }, async () => { while (queue.length) await shoot(...queue.shift()) }))
  for (const p of new Set(problems)) console.log('console: ' + p.slice(0, 300))
} finally {
  await close()
}
process.exit(bad ? 1 : 0)
