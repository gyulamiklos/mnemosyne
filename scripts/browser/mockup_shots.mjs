// Pictures of the mock-up of the shared hub, and the contrast of its texts as they are drawn.
//
//   node scripts/browser/mockup_shots.mjs --url http://127.0.0.1:5173 --out <folder> [--look base] [--mode dark]
//        [--size 390] [--only tree,person] [--audit]
//
// --size is the width: below 700 a phone with a finger, otherwise a window with a mouse. A page
// longer than the window is measured from top to bottom; its picture shows the beginning.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { launch, sleep } from './chrome.mjs'
import { measure } from './drawn_contrast.mjs'

const args = process.argv.slice(2)
const opt = (name, fallback) => { const i = args.indexOf(`--${name}`); return i < 0 ? fallback : args[i + 1] }
const url = opt('url'), out = opt('out'), look = opt('look', 'base'), mode = opt('mode', 'dark'), width = Number(opt('size', 390)), only = opt('only')?.split(',')
const audit = args.includes('--audit'), phone = width < 700, height = phone ? 844 : 900
if (!url || !out) { console.error('usage: node scripts/browser/mockup_shots.mjs --url <address> --out <folder> [--look <name>] [--mode dark|light] [--size 390] [--audit]'); process.exit(2) }

// Address, role, and what is clicked there.
const VIEWS = {
  signin: ['#/signin'], invite: ['#/invite'], home: ['#/home'], 'home-draft': ['#/home', 'editor'], menu: ['#/home?menu=1', 'editor'],
  tree: ['#/tree'], 'tree-sheet': ['#/tree?sheet=11'], 'tree-grandfather': ['#/tree?sheet=26'], 'tree-oldest': ['#/tree/1?sheet=1'],
  people: ['#/people'], person: ['#/person/40'], edit: ['#/person/40?edit=person:40'],
  photos: ['#/photos'], photo: ['#/photos?photo=8'], 'photo-names': ['#/photos?photo=8', 'admin', 'Nevek a képen'],
  events: ['#/events'], event: ['#/event/25'], search: ['#/home?search=1'],
  draft: ['#/draft', 'editor'], review: ['#/review'], 'review-one': ['#/review/p1'], settle: ['#/settle', 'editor'], send: ['#/send', 'viewer', 'Kipróbálom mintaképekkel'],
}
mkdirSync(out, { recursive: true })
const browser = await launch()
let bad = 0
async function shoot(name, [hash, role = 'admin', press]) {
  const page = await browser.open({ url: 'about:blank', width, height })
  let report = `${look}-${mode}-${width}/${name}`
  try {
    if (phone) { await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: true }); await page.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 2 }) }
    await page.send('Page.navigate', { url: `${url}/mockup.html?look=${look}&mode=${mode}&role=${role}${hash}` })
    for (let i = 0; i < 150 && !await page.run(`!!document.querySelector('.mock-frame *')`).catch(() => false); i++) await sleep(100)
    await page.idle(400); await page.run('document.fonts.ready.then(() => 0)')
    if (press) { await page.run(`[...document.querySelectorAll('.mock-frame button')].find(b => b.textContent.trim() === ${JSON.stringify(press)}).click()`); await page.idle(300) }
    await sleep(500)
    writeFileSync(join(out, `${look}-${mode}-${width}-${name}.png`), await page.shot())
    if (audit) {
      const found = new Set(); let texts = 0, unmeasured = 0
      const scroller = `([...document.querySelectorAll('.sheet-body, main')].filter(e => !e.closest('[inert]') && e.scrollHeight > e.clientHeight + 4 && getComputedStyle(e).overflowY !== 'clip')[0])`
      for (let at = 0, i = 0; i < 25; i++) {
        const m = await page.run(`(${measure})()`)
        texts += m.texts; unmeasured += m.unmeasured; m.found.forEach(f => found.add(f))
        const next = await page.run(`(() => { const e = ${scroller}; if (!e) return -1; e.scrollTop += e.clientHeight * 0.75; return Math.round(e.scrollTop) })()`)
        if (next <= at) break
        at = next; await page.idle(150)
      }
      bad += found.size
      report += `: ${texts} texts, ${unmeasured} on a picture or gradient, ${found.size} kinds below AA`
      for (const f of found) report += '\n   ' + f
    }
    for (const p of page.problems) { bad++; report += '\n   console: ' + p.slice(0, 300) }
  } catch (e) { bad++; report += `: FAILED ${e.message.split('\n')[0]}` }
  if (audit || /FAILED|console/.test(report)) console.log(report)
  await page.close()
}
try {
  const queue = Object.entries(VIEWS).filter(([name]) => !only || only.includes(name))
  await Promise.all(Array.from({ length: 4 }, async () => { while (queue.length) await shoot(...queue.shift()) }))
} finally { await browser.close() }
console.log(bad ? `FAILED: ${bad}` : `OK (${look}, ${mode}, ${width})`)
process.exit(bad ? 1 : 0)
