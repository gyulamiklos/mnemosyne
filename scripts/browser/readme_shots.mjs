// The pictures of README.md (docs/images/), in English and with the invented family. Nobody in them exists.
//
//   scripts/try-looks.sh                                              in another terminal
//   cd frontend && npm run build:hub && cd ..                         for the pictures of the hub
//   node scripts/browser/readme_shots.mjs --url <its address> [--only tree,hub] [--out docs/images]
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { sleep } from './chrome.mjs'
import { together } from './guide_shots.mjs'
import { hands } from './hub_hands.mjs'

const opt = name => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? undefined : process.argv[i + 1] }
const url = opt('url'), out = opt('out') ?? join(import.meta.dirname, '../../docs/images')
if (!url) { console.error('usage: node scripts/browser/readme_shots.mjs --url <address>'); process.exit(2) }
const failures = [], fail = (where, what) => { failures.push(`${where}: ${what}`) }
process.env.LANGUAGE = 'en'
const { hub, visit, stop, ready } = hands({ fail }), main = text => ({ in: 'main', text })
mkdirSync(out, { recursive: true })

async function shot(h, name) {
  await settled(h); await h.run('document.fonts.ready.then(() => 1)')
  const { data } = await h.send('Page.captureScreenshot', { format: 'webp', quality: 86 })
  writeFileSync(join(out, `${name}.webp`), Buffer.from(data, 'base64'))
}
const signIn = async (h, sample) => { await h.type('input[name=username]', sample.editor); await h.type('input[name=password]', sample.password); await h.tap({ text: 'Sign in' }); await h.gone('input[name=password]') }
const desk = h => h.send('Emulation.setDeviceMetricsOverride', { width: 1360, height: 850, deviceScaleFactor: 1.4, mobile: false })
const settled = async h => { await h.page.idle(500); await h.until('the pictures do not come', `[...document.images].every(m => m.complete || m.loading === 'lazy')`, 200).catch(() => {}); await sleep(500) }
const press = async (h, selector) => { await h.until(`not there: ${selector}`, `!!document.querySelector(${JSON.stringify(selector)})`); await h.run(`document.querySelector(${JSON.stringify(selector)}).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))`); await settled(h) }

async function app(tab, mode = 'light') {
  const h = await visit(url, '/', false, `${tab} ${mode}`, 'en'); await desk(h)
  await h.until('the app does not open', `!!document.querySelector('[data-tab]')`, 600)
  await h.run(`localStorage.setItem('mnemosyne_mode', '${mode}'); localStorage.setItem('mnemosyne_look', 'base'); localStorage.setItem('mnemosyne_autoCheckUpdates', 'false')`)
  await h.reload(); await h.until('the app does not open again', `!!document.querySelector('[data-tab]')`, 600)
  await h.tap(`[data-tab="${tab}"]`); await settled(h)
  return h
}
const tree = mode => async () => { const h = await app('genealogy', mode); await h.tap(main('Reset')); await settled(h); await press(h, 'main [data-node]'); await shot(h, `tree-${mode}`) }

const journeys = {
  tree: tree('light'), dark: tree('dark'),
  async faces() { await shot(await app('clusters'), 'faces') },
  async photos() { await shot(await app('images'), 'photos') },
  async documents() { await shot(await app('documents'), 'documents') },
  async connections() { const h = await app('connections'); await sleep(1500); await shot(h, 'connections') },
  async hub() {
    const sample = await hub('hub')
    const computer = await visit(sample.address, '/', false, 'hub', 'en'); await desk(computer); await signIn(computer, sample); await settled(computer); await shot(computer, 'hub')
    const phone = await visit(sample.address, '/', { width: 390, height: 844 }, 'hub phone', 'en'); await signIn(phone, sample); await settled(phone); await shot(phone, 'hub-phone')
  },
}
try { await ready; await together(journeys, opt('only')?.split(','), fail) } finally { await stop() }
console.log([`pictures in ${out}`, ...failures].join('\n')); process.exitCode = failures.length ? 1 : 0
