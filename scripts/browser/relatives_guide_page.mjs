// Puts the relatives' guide together: the texts and the style of docs/utmutato/, the pictures and marks of
// relatives_guide.mjs and relatives_guide_app.mjs and the hub's own font become files that open anywhere
// without asking another host: the first steps on a phone alone, for those who need no more, and the whole guide, which shows a computer; and a
// PDF of each for paper. A <shot name="…" alt="…"> of a text becomes a phone or a screen with the numbered
// marks; `plain` leaves the marks out and `only="1,3"` keeps some of them.
//
//   node scripts/browser/relatives_guide_page.mjs [--out dist/utmutato] [--look]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { launch } from './chrome.mjs'

const root = join(import.meta.dirname, '../..'), guide = join(root, 'docs/utmutato'), at = process.argv.indexOf('--out')
const out = resolve(at < 0 ? join(root, 'dist/utmutato') : process.argv[at + 1])
mkdirSync(out, { recursive: true })
const base64 = (...path) => readFileSync(join(...path)).toString('base64'), shots = JSON.parse(readFileSync(join(guide, 'kepek/shots.json'), 'utf8'))
const font = (file, range) => `@font-face{font-family:'Hanken Grotesk';font-weight:400 700;src:url(data:font/woff2;base64,${base64(root, 'frontend/hub-public/fonts', file)}) format('woff2');unicode-range:${range}}`
const fonts = font('hanken-grotesk-v12-latin-ext.woff2', 'U+0100-02BA,U+1E00-1EFF') + font('hanken-grotesk-v12-latin.woff2', 'U+0000-00FF,U+2000-206F,U+2212')
const style = readFileSync(join(guide, 'stilus.css'), 'utf8')

const part = file => readFileSync(join(guide, `${file}.html`), 'utf8').replace(/<shot ([^>]*)>/g, (_, said) => {
  const of = key => said.match(new RegExp(`${key}="([^"]*)"`))?.[1], name = of('name'), only = of('only')?.split(',').map(Number), shot = shots[name]
  if (!shot) throw new Error(`no picture called ${name}`)
  const marks = / plain\b/.test(said) ? [] : shot.marks.map((m, i) => ({ ...m, n: i + 1 })).filter(m => !only || only.includes(m.n)), phone = shot.width < shot.height
  const down = m => m.w > 0.25 || !phone ? m.y + m.h / 2 : m.y
  return `<figure class="${phone ? 'phone' : 'screen'}"><img data-shot="${name}" width="${shot.width}" height="${shot.height}" alt="${of('alt')}">${marks.map(m => `<b aria-hidden="true" style="left:${(Math.min(m.x + m.w, 0.99) * 100).toFixed(1)}%;top:${(down(m) * 100).toFixed(1)}%">${m.n}</b>`).join('')}</figure>`
})
const PARTS = '<nav class="band parts" aria-label="Az útmutató részei"><a href="#kezdes"><strong>Első lépések</strong><span>Belépés, nézelődés, javítás, fotó</span></a><a href="#hogyan-mukodik"><strong>Hogyan működik?</strong><span>Hub és asztali app, ábrával</span></a><a href="#hogyan-tudom"><strong>Hogyan tudom…?</strong><span>Rövid válaszok, képekkel</span></a><a href="#haladoknak"><strong>Haladóknak</strong><span>Az asztali app a saját gépeden</span></a></nav>'
const FOOT = '<footer class="band alt"><p>A képeken látható család kitalált, a képek rajzok.</p></footer>'
const ABOUT = 'Képes útmutató rokonoknak a közös családfához: belépés, nézelődés, keresés, adatok javítása és fénykép küldése. Lila címrészek, alattuk számozott képernyőképek számítógépről és telefonról, egy kitalált családdal. Használati útmutató, súgó, kezdő lépések.'

/** Each picture is in the file once, however often it is shown. */
function write(file, title, names, before = '') {
  const body = before + names.map(part).join('\n') + FOOT, used = [...body.matchAll(/data-shot="([^"]+)"/g)].map(m => m[1])
  const src = n => `data:image/webp;base64,${base64(guide, 'kepek', `${n}.webp`)}`, twice = [...new Set(used.filter((n, i) => used.indexOf(n) !== i))]
  writeFileSync(join(out, `${file}.html`), `<!DOCTYPE html>
<html lang="hu">
<head>
<meta charset="utf-8">
<title>${title}</title>
<meta name="claude:search" content="${ABOUT}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
${fonts}
${style}</style>
</head>
<body>
${body.replace(/data-shot="([^"]+)"/g, (whole, n) => twice.includes(n) ? whole : `src="${src(n)}"`)}
<script>{ const all = ${JSON.stringify(Object.fromEntries(twice.map(n => [n, src(n)])))}; for (const i of document.querySelectorAll('img[data-shot]')) i.src = all[i.dataset.shot] }</script>
</body>
</html>
`)
}
write('elso-lepesek', 'Első lépések a családfán', ['elso-lepesek', 'belepes', 'telefonon', 'elakadtam'])
write('utmutato', 'A családfa útmutatója', ['kezdes', 'belepes', 'gepen', 'elakadtam', 'hogyan-mukodik', 'hogyan-tudom', 'haladoknak'], PARTS)

const { open, close } = await launch()
try {
  const look = async (name, width) => {
    const p = await open({ url: pathToFileURL(join(out, `${name}.html`)).href, width, height: 900 }); await p.idle(300); await p.run('document.fonts.ready.then(() => 1)')
    const wrong = await p.run(`[...document.querySelectorAll('nav a')].filter(a => a.hash && !document.querySelector(a.hash)).map(a => 'a link to nothing: ' + a.hash).concat([...document.images].filter(i => !i.naturalWidth).map(i => 'no picture: ' + i.alt), document.documentElement.scrollWidth > innerWidth ? ['scrolls sideways: ' + [...document.querySelectorAll('body *')].filter(e => e.getBoundingClientRect().right > innerWidth + 1 && !e.closest('nav, .pan')).slice(0, 3).map(e => e.outerHTML.slice(0, 80)).join(' | ')] : [])`)
    if (wrong.length) { console.log(`${name}, ${width} px: ${wrong.join('; ')}`); process.exitCode = 1 }
    return p
  }
  await Promise.all(['elso-lepesek', 'utmutato'].map(async name => {
    await Promise.all([360, 720, 900].map(width => look(name, width)))
    const p = await look(name, 1280)
    // Chrome puts a JPEG into the PDF as it is and any other picture unpacked, which makes it five times as large.
    await p.run(`Promise.all([...document.images].map(async i => { const c = document.createElement('canvas'); c.width = i.naturalWidth; c.height = i.naturalHeight; const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(i, 0, 0); i.src = c.toDataURL('image/jpeg', 0.85); await i.decode() })).then(() => 1)`)
    writeFileSync(join(out, `${name}.pdf`), Buffer.from((await p.send('Page.printToPDF', { preferCSSPageSize: true, printBackground: true })).data, 'base64'))
  }))
  // --look keeps a picture of the whole page at three widths, one of them dark.
  if (process.argv.includes('--look')) for (const [width, theme] of [[390, 'light'], [720, 'dark'], [1280, 'light']]) {
    const q = await look('utmutato', width); await q.run(`document.documentElement.dataset.theme = '${theme}'`)
    writeFileSync(join(out, `${width}.png`), Buffer.from((await q.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width, height: await q.run('document.documentElement.scrollHeight'), scale: 0.6 } })).data, 'base64'))
  }
} finally { await close() }
console.log(`elso-lepesek and utmutato, .html and .pdf, in ${out}`)
