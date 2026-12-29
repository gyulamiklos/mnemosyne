// What a text somebody else wrote can bring into the page: a picture from another site is a link and is never asked for,
// buttons, fields and styles are gone, and what a note is made of (mentions, links, lists, tables) is there as before.
// Also: another site cannot show the app in a frame, and a PDF still opens in the app's own frame.
//
//   cd frontend && npm run build && cd .. && node scripts/browser/texts.mjs [--out <folder> for pictures]
//
// It starts its own backend on a scratch folder that it removes, and a small server that stands for the other site.
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer as site } from 'node:http'
import { createServer } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { launch, settings, sleep } from './chrome.mjs'

const root = join(import.meta.dirname, '../..')
const at = process.argv.indexOf('--out'), out = at < 0 ? null : process.argv[at + 1]
if (out) mkdirSync(out, { recursive: true })
const python = [join(homedir(), '.venvs/mnemosyne/bin/python'), join(root, '.venv/bin/python')].find(existsSync) ?? 'python3'
const scratch = mkdtempSync(join(tmpdir(), 'texts-')), app = join(scratch, 'app')
const env = { ...process.env, MNEMOSYNE_APP_DIR: app }
execFileSync(python, ['tests/two_projects.py', app], { cwd: root, env })
const port = await new Promise(done => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => done(port)) }) })
const url = `http://127.0.0.1:${port}`

const asked = []
const other = site((q, a) => {
  asked.push(q.url)
  if (q.url === '/frame') a.writeHead(200, { 'Content-Type': 'text/html' }).end(`<iframe src="${url}/"></iframe>`)
  else a.writeHead(200, { 'Content-Type': 'image/svg+xml' }).end('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>')
})
await new Promise(r => other.listen(0, '127.0.0.1', r))
const elsewhere = `http://127.0.0.1:${other.address().port}`

const NOTE = `Told by @[Example Anna](#pid-1), see [the photo](#img-1) and [the scan](#doc-1), or [a page](${elsewhere}/page).

- first
- second

1. one

- [ ] to do
- [x] done

| Year | Place |
|---|--:|
| 1900 | Sampletown |

> quoted **bold** *slanted* ~~gone~~ \`code\`

![Our house](${elsewhere}/markdown.png) ![](${elsewhere}/unnamed.png) [![Linked](${elsewhere}/linked.png)](${elsewhere}/page)

<img src="//${elsewhere.slice(7)}/html.png" alt="By HTML" srcset="${elsewhere}/srcset.png 2x">
<picture><source srcset="${elsewhere}/source.png"><img src="/favicon.png" alt="own"></picture>
<video src="${elsewhere}/video.mp4" poster="${elsewhere}/poster.png" autoplay></video><audio src="${elsewhere}/audio.mp3" autoplay></audio>
<table background="${elsewhere}/table.png"><tr><td background="${elsewhere}/cell.png">x</td></tr></table>
<svg width="9" height="9"><image href="${elsewhere}/svg.png" width="9" height="9"/><rect width="9" height="9" fill="url(${elsewhere}/fill.svg#a)"/></svg>
<div style="position:fixed;inset:0;background:url(${elsewhere}/style.png)" class="fixed inset-0" id="root" data-tab="genealogy">boxed</div>

![Of the project](/api/images/1/view?size=240)

<form action="/api/nothing" method="post"><button>Press me</button><input name="a" value="field"><select><option>choice</option></select><textarea>area</textarea></form>
<style>body { background: url(${elsewhere}/sheet.png) }</style>

The end.
`

const server = spawn(python, ['-m', 'uvicorn', 'backend.main:app', '--host', '127.0.0.1', '--port', port, '--log-level', 'error'], { cwd: root, env, stdio: 'inherit' })
let browser, wrong = 0
const check = (what, ok, found = '') => { if (!ok) wrong++; console.log(`  ${ok ? '✓' : '✗'} ${what}${ok || found === '' ? '' : `: ${JSON.stringify(found)}`}`) }

/** What stands in the text under `selector`. */
const inside = selector => `(() => {
  const e = document.querySelector(${JSON.stringify(selector)}), all = s => [...e.querySelectorAll(s)]
  return {
    controls: all('form, button, input, select, textarea, style, svg, video, audio, source, [style], [data-tab], [id], [class*=fixed]').map(x => x.outerHTML.slice(0, 80)),
    pictures: all('img').map(i => [new URL(i.src).pathname, i.complete && i.naturalWidth > 0]),
    links: Object.fromEntries(all('a').map(a => [a.textContent, a.getAttribute('href')])),
    refs: all('.note-person-ref, .note-image-ref, .note-document-ref').map(a => a.textContent),
    items: all('li').map(i => i.textContent.trim()), cells: all('td').map(d => [d.textContent, d.align]),
    marks: all('blockquote strong, blockquote em, blockquote del, blockquote code').length,
    nested: all('a a').length, text: e.textContent } })()`

try {
  for (let i = 0; !(await fetch(`${url}/api/projects`).catch(() => null))?.ok; i++) { if (i > 150) throw new Error('the backend did not start'); await sleep(200) }
  const post = async (path, body) => {
    const r = await fetch(url + path, { method: 'POST', ...(body instanceof FormData ? { body } : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) })
    if (!r.ok) throw new Error(`${path}: ${r.status} ${await r.text()}`)
    return r.json()
  }
  await post('/api/events', { event_type: 'custom', title: 'The feast', date: '1950', description: NOTE, person_ids: [1] })
  const file = new FormData()
  file.append('person_ids', '1')
  file.append('files', new Blob([PDF()], { type: 'application/pdf' }), 'paper.pdf')
  await post('/api/documents/upload', file)

  browser = await launch()
  const page = await browser.open({ url, width: 1280, height: 1000, setup: settings({ lang: 'en' }) })
  const until = async (what, expression) => {
    for (let i = 0; i < 100; i++) { const value = await page.run(expression); if (value) return value; await sleep(100) }
    throw new Error(`did not happen: ${what}. On the page: ${await page.run(`document.body.innerText.slice(0, 600)`)}`)
  }
  const tab = async id => { await until(id, `!!document.querySelector('[data-tab="${id}"]')`); await page.run(`document.querySelector('[data-tab="${id}"]').click()`); await page.idle() }

  await tab('events')
  await page.run(`[...document.querySelectorAll('main button')].find(b => b.textContent.trim() === 'All').click()`)
  await until('the event is listed', `[...document.querySelectorAll('main *')].some(e => !e.children.length && e.textContent === 'The feast')`)
  await page.run(`[...document.querySelectorAll('main *')].find(e => !e.children.length && e.textContent === 'The feast').click()`)
  await until('the text is shown', `document.querySelector('.note-content')?.textContent.includes('The end.')`)
  await page.idle(800)
  if (out) {
    await page.run(`document.querySelector('.note-content').scrollIntoView({ block: 'start' })`)
    writeFileSync(join(out, 'text.png'), await page.shot())
  }
  const seen = await page.run(inside('.note-content'))
  const urls = ['markdown.png', 'unnamed.png', 'linked.png', 'html.png'].map(f => `${elsewhere}/${f}`)
  check('nothing is asked of the other site', !asked.length, asked)
  check('no control, no style, nothing that plays', !seen.controls.length, seen.controls)
  check('every outside picture shows its address', urls.every(u => seen.text.includes(u)), seen.text)
  check('and is a link to it, unless it stood in a link', urls.every(u => u.includes('linked') || Object.values(seen.links).includes(u)) && !seen.nested, seen.links)
  check('the pictures of the app and the project are there', JSON.stringify(seen.pictures) === JSON.stringify([['/favicon.png', true], ['/api/images/1/view', true]]), seen.pictures)
  check('mentions and references', seen.refs.join() === 'Example Anna,the photo,the scan', seen.refs)
  check('links', seen.links['a page'] === `${elsewhere}/page`, seen.links)
  check('lists', seen.items.join('|') === 'first|second|one|☐ to do|☑ done', seen.items)
  check('a table', seen.cells.some(([t, a]) => t === 'Sampletown' && a === 'right'), seen.cells)
  check('emphasis', seen.marks === 4, seen.marks)

  // From the mention in the text to the person, and there to the document.
  await page.run(`document.querySelector('.note-content .note-person-ref').click()`)
  await until('the mention opens the person', `!!document.querySelector('.person-panel')`)
  await page.run(`[...document.querySelectorAll('.person-panel button')].find(b => b.textContent.startsWith('Docs')).click()`)
  const preview = `[...document.querySelectorAll('.person-panel button[title="Preview"]')].find(b => b.closest('.group').textContent.includes('paper.pdf'))`
  await until('the person has the PDF', `!!${preview}`)
  await page.run(`${preview}.click()`)
  await until('the PDF is framed', `!!document.querySelector('iframe')`)
  await page.idle(1500)
  check('a PDF opens in its frame', !page.problems.some(p => /frame/i.test(p)), page.problems)
  if (out) writeFileSync(join(out, 'pdf.png'), await page.shot())

  const foreign = await browser.open({ url: `${elsewhere}/frame`, width: 800, height: 600 })
  await foreign.idle(1000)
  check('another site cannot frame the app', foreign.problems.some(p => p.includes('frame-ancestors')), foreign.problems)
} finally {
  await browser?.close()
  server.kill(); other.close()
  await new Promise(r => server.exitCode !== null || server.signalCode ? r() : server.on('exit', r))
  rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
console.log(wrong ? `${wrong} wrong` : 'All as it should be')
process.exit(wrong ? 1 : 0)

/** One page with one word. */
function PDF() {
  const draw = 'BT /F1 40 Tf 40 100 Td (Invented) Tj ET'
  return `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj
4 0 obj<</Length ${draw.length}>>stream
${draw}
endstream endobj
5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj
trailer<</Root 1 0 R>>`
}
