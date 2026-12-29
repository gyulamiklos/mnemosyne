// From an empty hub to the family tree with one code and no terminal, over the real hub and the real app
// (scripts/hub_two_apps.py --empty), by clicking only. Once without any branch, on a computer, and once with
// the empty branch somebody has made in the terminal, on a phone. The page has to notice by itself that the
// app has connected and that the tree has come. An empty hub open for 10 seconds may ask only a handful:
// an endless reload there got past every other check and was seen in the server's log alone.
//
//   cd frontend && npm run build && cd .. && node scripts/browser/hub_empty.mjs [--out <folder> for pictures] [--look album] [--mode dark]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { sleep } from './chrome.mjs'
import { hands } from './hub_hands.mjs'

const opt = name => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? undefined : process.argv[i + 1] }
const out = opt('out'), look = opt('look'), mode = opt('mode')
if (out) mkdirSync(out, { recursive: true })
const HANDFUL = 12, failures = []
const fail = (where, what) => { failures.push(`${where}: ${what}`); console.log(`  ✗ ${where}: ${what}`) }
const { hub, visit, stop, checkPages, ready } = hands({ fail, out, script: 'hub_two_apps.py' })
const check = (ok, what) => { if (!ok) throw new Error(what) }

async function journey(kind, phone) {
  const sample = await hub(kind, `--${kind}`), step = n => `[data-step="${n}"][aria-current=step]`
  const asked = () => readFileSync(sample.log, 'utf8').split('\n').filter(l => /"[A-Z]+ \/api\//.test(l))
  const h = await visit(sample.address, '/', phone && { width: 390, height: 844 }, kind); h.expect('/api/session')
  if (!phone) await h.send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false })
  await h.signIn(sample.admin, sample.password); await h.sees(step(1))
  if (look || mode) { await h.run(`${look ? `localStorage.setItem('mnemosyne_look', '${look}');` : ''}${mode ? `localStorage.setItem('mnemosyne_mode', '${mode}')` : ''}`); await h.reload(); await h.sees(step(1)) }
  await h.see('home')

  // Both pages, loaded anew and left alone.
  for (const page of ['home', 'settle']) {
    await h.go(`#/${page}`); await h.reload(); await h.sees(step(1))
    const before = asked().length
    await h.reload(); await sleep(10_000)
    const lines = asked().slice(before)
    console.log(`  ${kind}, ${page}: ${lines.length} requests in 10 s`)
    check(lines.length > 0, 'the log has no requests, so nothing was counted')
    if (lines.length > HANDFUL) fail(kind, `${page} asks ${lines.length} times in 10 s`)
  }
  for (const page of ['tree', 'people', 'review', 'members', 'photos']) { await h.go(`#/${page}`); await h.sees(step(1)) }
  const useless = asked().filter(l => /\/api\/(review|member\/tree|home|tree|draft)\b/.test(l))
  if (useless.length) fail(kind, `asked without a tree: ${useless[0]}`)

  await h.go('#/settle'); await h.see('settle'); await h.tap({ text: 'Kódot kérek' }); await h.sees('input[name=app-code]'); await h.sees(step(2)); await h.see('code')
  const code = await h.run(`document.querySelector('input[name=app-code]').value`)

  const d = await visit(sample.app, '/', false, `${kind} app`)
  const shot = async name => { await d.page.idle(200); if (out) writeFileSync(join(out, `${kind}-app-${name}.png`), await d.page.shot()) }
  await d.tap({ text: 'Családi hub' }); await d.type('input[name=hub-code]', code); await d.tap({ text: 'Kapcsolódom' })
  await d.sees({ text: kind === 'empty' ? 'Kapcsolódva ide: „Családfa”' : 'Kapcsolódva ide: „Oak family”' }); await d.sees({ text: 'A családfám küldése' }); await shot('connected')
  check(!await d.run(`[...document.querySelectorAll('button')].some(b => /^(Küldés a hubra|Hazahozás)$/.test(b.getAttribute('aria-label') ?? ''))`), 'the app offers more than the next step')
  await h.sees(step(3)); await h.gone('input[name=app-code]'); await h.see('connected')
  await d.tap({ text: 'A családfám küldése' }); await d.tap({ text: 'Mindenkit' }); await d.sees({ text: 'A hub még üres' })
  await d.until('it cannot be sent', `[...document.querySelectorAll('main button')].some(b => b.textContent === 'Küldés' && !b.disabled)`)
  await d.tap({ in: 'main', text: 'Küldés' }); await d.sees({ text: 'Elküldve. Mostantól' }); await shot('sent')

  // Nobody has touched the page of the hub: it leads to the tree by itself.
  await h.until('the tree does not appear', `location.hash === '#/home' && !document.querySelector('[data-step]') && !!document.querySelector('a[href="#/tree"]')`, 300); await h.see('arrived')
  check(!await h.run(`fetch('/api/persons').then(r => r.text()).then(s => s.includes(${JSON.stringify(sample.secret)}))`), 'something private is on the hub')
  await h.go('#/settle'); await h.sees('[data-key]'); await h.see('with-key')
  await h.tap({ text: 'Visszavonom' }); await h.sees({ text: 'Kódot kérek' }); await h.see('no-key')
  await h.tap({ text: 'Kódot kérek' }); await h.sees('input[name=app-code]'); await h.see('new-code')
  await d.tap({ text: 'Vissza: Családi hub' }); await d.sees({ text: 'Küldés a hubra' })
  for (const u of [...d.page.asked]) if (/^https:\/\/fonts\.(googleapis|gstatic)\.com\//.test(u)) d.page.asked.delete(u)
}

try {
  await ready
  const done = await Promise.allSettled([journey('empty', false), journey('empty-branch', true)])
  done.forEach((r, i) => { if (r.status === 'rejected') fail(['empty', 'empty-branch'][i], r.reason.message) })
  checkPages()
} finally { await stop() }
console.log(failures.length ? `${failures.length} failures` : 'All is well.')
process.exit(failures.length ? 1 : 0)
