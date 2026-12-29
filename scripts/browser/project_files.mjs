// After a change of project, does the page still show a file of the one before? Two invented
// projects with the same ids, one red and one blue (tests/two_projects.py), on the built app in
// headless Chrome. Reads the colour of the document, its second file, the photo and the face, and
// the words of the text document, after switching there and back, a switch from another window, an
// import and a delete.
//
//   cd frontend && npm run build && cd .. && node scripts/browser/project_files.mjs
//
// It starts its own backend on a free port, on a scratch folder that it removes.
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { launch, settings, sleep } from './chrome.mjs'

const root = join(import.meta.dirname, '../..')
const python = [join(homedir(), '.venvs/mnemosyne/bin/python'), join(root, '.venv/bin/python')].find(existsSync) ?? 'python3'
const scratch = mkdtempSync(join(tmpdir(), 'project-files-')), app = join(scratch, 'app')
const env = { ...process.env, MNEMOSYNE_APP_DIR: app }
execFileSync(python, ['tests/two_projects.py', app], { cwd: root, env })
const port = await new Promise(done => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => done(port)) }) })
const server = spawn(python, ['-m', 'uvicorn', 'backend.main:app', '--host', '127.0.0.1', '--port', port, '--log-level', 'error'], { cwd: root, env, stdio: 'inherit' })
const url = `http://127.0.0.1:${port}`
let browser
let wrong = 0

const colour = selector => `(() => {
  const image = [...document.querySelectorAll(${JSON.stringify(selector)})].at(-1)
  if (!image?.complete || !image.naturalWidth) return null
  const g = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d')
  g.drawImage(image, 0, 0, 1, 1)
  const [r, , b] = g.getImageData(0, 0, 1, 1).data
  return r > b ? 'red' : 'blue' })()`

try {
  for (let i = 0; !(await fetch(`${url}/api/projects`).catch(() => null))?.ok; i++) { if (i > 150) throw new Error('the backend did not start'); await sleep(200) }
  browser = await launch()
  const page = await browser.open({ url, width: 1440, height: 900, setup: `${settings({ lang: 'en' })}
    window.confirm = () => true
    window.texts = new Set()
    new MutationObserver(() => { for (const m of document.body?.innerText.matchAll(/The (\\w+) text/g) ?? []) window.texts.add(m[1]) })
      .observe(document, { childList: true, subtree: true, characterData: true })` })
  const { run } = page
  const until = async (what, expression) => {
    for (let i = 0; i < 100; i++) { const value = await run(expression); if (value) return value; await sleep(100) }
    throw new Error(`did not happen: ${what}`)
  }
  const press = key => run(`window.dispatchEvent(new KeyboardEvent('keydown', { key: '${key}', bubbles: true }))`)
  const tab = async id => { await run(`document.querySelector('[data-tab="${id}"]').click()`); await page.idle() }
  const row = title => `[...document.querySelectorAll('main tbody tr')].find(r => r.textContent.includes('${title}'))`
  const active = `fetch('/api/projects').then(r => r.json()).then(l => l.find(p => p.is_active)?.name)`
  const menu = async () => {
    await until('maintenance is over', `fetch('/api/maintenance/status').then(r => r.json()).then(s => !s.running)`)
    if (!await run(`!!document.querySelector('.project-menu .group')`)) await run(`[...document.querySelectorAll('.rail-project')].find(b => /^(red|blue)$/.test(b.textContent.trim())).click()`)
    await until('the menu is open', `!!document.querySelector('.project-menu .group')`)
  }
  const entry = name => `[...document.querySelectorAll('.project-menu .group')].find(e => e.textContent.trim().startsWith('${name}'))`
  const arrived = async name => { await until(`${name} is open`, `${active}.then(n => n === '${name}')`); await sleep(300); await page.idle() }
  const switchTo = async name => { await menu(); await run(`${entry(name)}.querySelector('button').click()`); await arrived(name) }

  const PLACES = { documents: ['document', 'main tbody img'], images: ['photo', 'main img'], clusters: ['face', 'main .grid img'] }
  const check = (when, what, got, expected) => {
    if (got !== expected) wrong++
    console.log(`${got === expected ? 'ok   ' : 'WRONG'} ${when}: ${what} is ${got}, the project is ${expected}`)
  }
  const look = async (when, id, expected) => check(when, PLACES[id][0], await run(colour(PLACES[id][1])), expected)
  const lookAtAll = async (when, expected) => {
    for (const id of ['images', 'clusters', 'documents']) { await tab(id); await look(when, id, expected) }
    await run(`${row('Scan')}.click()`)
    await until('the document opens', `!!document.querySelector('.fixed img')`); await page.idle()
    await run(`document.querySelector('.fixed img').click()`); await sleep(200); await press('ArrowRight'); await sleep(200); await page.idle()
    check(when, 'second file', await run(colour('.fixed img[src*="/files/"]')), expected)
    await tab('images'); await tab('documents')   // closes the document
    await run('window.texts.clear()')
    await run(`${row('Text')}.click()`); await until('the text opens', 'window.texts.size > 0'); await sleep(300)
    check(when, 'text', (await run('[...window.texts]')).join(' then '), expected)
    await tab('images')
  }

  await until('the app is open', `!!document.querySelector('.rail-project')`); await page.idle()
  if (await run(active) !== 'red') await switchTo('red')
  await lookAtAll('at the start', 'red')
  // From every tab, so that the pictures are already on the page when the project changes.
  for (const id of Object.keys(PLACES)) {
    await tab(id)
    for (const name of ['blue', 'red']) { await switchTo(name); await look(`${id} stays open`, id, name) }
  }
  await switchTo('blue'); await lookAtAll('there', 'blue')
  const zip = join(scratch, 'blue.zip')
  writeFileSync(zip, Buffer.from(await (await fetch(`${url}/api/projects/export`)).arrayBuffer()))
  await switchTo('red'); await lookAtAll('and back', 'red')

  // As if from a second window: this one notices when it is used again, once its list is 10 s old.
  await tab('documents')
  await run(`fetch('/api/projects/blue_1/activate', { method: 'POST' })`); await sleep(9000)
  await until('this window follows', `(document.dispatchEvent(new Event('visibilitychange', { bubbles: true })), [...document.querySelectorAll('.rail-project')].some(b => b.textContent.trim() === 'blue'))`)
  await page.idle(); await look('another window switched', 'documents', 'blue')
  await switchTo('red')

  await tab('documents'); await menu()
  const { root: dom } = await page.send('DOM.getDocument')
  const { nodeId } = await page.send('DOM.querySelector', { nodeId: dom.nodeId, selector: '.project-menu input[type=file]' })
  await page.send('DOM.setFileInputFiles', { nodeId, files: [zip] })
  await arrived('blue'); await look('documents stays open', 'documents', 'blue'); await lookAtAll('after an import', 'blue')

  // Both blue ones go; what is left is red.
  for (let i = 0; i < 2; i++) {
    await menu(); await run(`${entry('blue')}.querySelector('[title^="Delete"]').click()`)
    await sleep(500); await page.idle()
  }
  await arrived('red'); await lookAtAll('after deleting', 'red')

  const errors = [...new Set(page.problems)]
  if (errors.length) { wrong++; console.log(`errors in the console:\n  ${errors.join('\n  ')}`) }
} finally {
  await browser?.close(); server.kill()
  await new Promise(done => server.exitCode !== null || server.signalCode ? done() : server.on('exit', done))
  rmSync(scratch, { recursive: true, force: true })
}
console.log(wrong ? `${wrong} wrong` : 'every file belongs to its project')
process.exit(wrong ? 1 : 0)
