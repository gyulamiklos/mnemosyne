// The names given to the groups of the tree stay in their project. Two invented projects with the same
// ids (tests/two_projects.py) and a couple in each, on the built app in headless Chrome: a name from
// before, when all projects shared them, goes to the project that is open and to no other; a new name
// is not in the second project and is there again after switching back and after a reload.
//
//   cd frontend && npm run build && cd .. && node scripts/browser/group_names.mjs [picture.png]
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
const scratch = mkdtempSync(join(tmpdir(), 'group-names-')), app = join(scratch, 'app')
const env = { ...process.env, MNEMOSYNE_APP_DIR: app }
execFileSync(python, ['tests/two_projects.py', app], { cwd: root, env })
const port = await new Promise(done => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => done(port)) }) })
const server = spawn(python, ['-m', 'uvicorn', 'backend.main:app', '--host', '127.0.0.1', '--port', port, '--log-level', 'error'], { cwd: root, env, stdio: 'inherit' })
const url = `http://127.0.0.1:${port}`
let browser
let wrong = 0
const check = (what, got, expected) => {
  const [a, b] = [got, expected].map(x => JSON.stringify(x))
  if (a !== b) wrong++
  console.log(a === b ? `ok    ${what}` : `WRONG ${what}: ${a}, expected ${b}`)
}

try {
  for (let i = 0; !(await fetch(`${url}/api/projects`).catch(() => null))?.ok; i++) { if (i > 150) throw new Error('the backend did not start'); await sleep(200) }
  const api = async (path, body) => {
    const r = await fetch(`${url}/api/${path}`, body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    if (!r.ok) throw new Error(`${path}: ${r.status} ${await r.text()}`)
    return r.json()
  }
  const rested = async () => { while ((await api('maintenance/status')).running) await sleep(100) }
  const projects = Object.fromEntries((await api('projects')).map(p => [p.name, p.id]))
  const keys = []
  for (const name of ['blue', 'red']) {
    await rested(); await api(`projects/${projects[name]}/activate`, {})
    const a = await api('persons', { name: `Minta Ádám ${name}` }), b = await api('persons', { name: `Minta Éva ${name}` })
    await api('relations', { type: 'spouse', person_a_id: a.id, person_b_id: b.id })
    keys.push(Math.min(a.id, b.id))
  }
  check('the group has the same id in both projects', keys[0], keys[1])
  await rested()

  browser = await launch()
  // The old shape: names without a project.
  const page = await browser.open({ url, width: 1440, height: 900, setup: `${settings({ lang: 'en' })}
    if (!localStorage.getItem('mnemosyne_group_names')) localStorage.setItem('mnemosyne_group_names', '{"${keys[0]}":"Old name"}')` })
  const { run } = page
  const until = async (what, expression) => {
    for (let i = 0; i < 100; i++) { const value = await run(expression); if (value) return value; await sleep(100) }
    throw new Error(`did not happen: ${what}`)
  }
  const tree = async () => { await until('the app is open', `!!document.querySelector('[data-tab="genealogy"]')`); await run(`document.querySelector('[data-tab="genealogy"]').click()`); await until('there are groups', `!!document.querySelector('.tree-family')`); await page.idle() }
  const open = async () => { if (!await run(`!!document.querySelector('[title="Rename"]')`)) await run(`document.querySelector('.tree-family').click()`); await until('the list of groups is open', `!!document.querySelector('[title="Rename"]')`) }
  /** The names of the groups in the list. */
  const names = async () => { await open(); return run(`[...document.querySelectorAll('[title="Rename"]')].map(b => b.parentElement.querySelector('.truncate').textContent)`) }
  const stored = () => run(`JSON.parse(localStorage.getItem('mnemosyne_group_names'))`)
  const switchTo = async name => {
    await rested()
    await run(`document.querySelector('.rail-project').click()`)
    const entry = `[...document.querySelectorAll('.project-menu .group')].find(e => e.textContent.trim().startsWith('${name}'))`
    await until('the menu is open', `!!${entry}`); await run(`${entry}.querySelector('button').click()`)
    await until(`${name} is open`, `document.querySelector('.rail-project').textContent.trim() === '${name}'`); await sleep(300); await tree()
  }
  const rename = async name => {
    await open(); await run(`document.querySelector('[title="Rename"]').click()`)
    const input = `document.querySelector('.group\\\\/row input')`
    await until('the field is there', `!!${input}`)
    await run(`(() => { const e = ${input}; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, '${name}'); e.dispatchEvent(new Event('input', { bubbles: true })) })()`)
    await run(`${input}.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`)
    await until('the field is gone', `!${input}`)
  }

  await tree()
  check('the name from before is in the open project', await names(), ['Old name'])
  check('and stored with it alone', await stored(), { [projects.red]: { [keys[0]]: 'Old name' } })
  await switchTo('blue')
  const own = await names()
  check('it is not in the second project', own.length === 1 && !own.includes('Old name'), true)
  await switchTo('red'); await rename('Red family')
  check('a new name in the first', await names(), ['Red family'])
  if (process.argv[2]) writeFileSync(process.argv[2], await page.shot())
  await switchTo('blue')
  check('the second still has its own', await names(), own)
  await rename('Blue family')
  await switchTo('red')
  check('back in the first', await names(), ['Red family'])
  await run('location.reload()'); await sleep(500); await tree()
  check('after a reload', await names(), ['Red family'])
  await switchTo('blue')
  check('and in the second', await names(), ['Blue family'])
  check('errors in the console', [...new Set(page.problems)], [])
} finally {
  await browser?.close(); server.kill()
  await new Promise(done => server.exitCode !== null || server.signalCode ? done() : server.on('exit', done))
  rmSync(scratch, { recursive: true, force: true })
}
console.log(wrong ? `${wrong} wrong` : 'every name stays in its project')
process.exit(wrong ? 1 : 0)
