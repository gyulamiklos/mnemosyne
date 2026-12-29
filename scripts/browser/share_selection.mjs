// Does the list of a share profile keep its place? Ticks three photos, scrolls, opens a fourth and
// comes back by the button and by Escape: the ticks, the search, what was loaded, the scroll and the
// focus have to be as they were. Then ticks in the large view, selects everything, decides about it
// and takes it back. The same with documents. On the built app, with the mouse and with keys.
//
//   cd frontend && npm run build && cd .. && node scripts/browser/share_selection.mjs [--look base] [--mode dark] [--size 1440x900] [--out <folder>]
//
// It makes the invented family with every photo and document many times over, in a scratch folder
// that it removes, and starts its own backend on a free port.
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { launch, settings, sleep } from './chrome.mjs'

const args = process.argv.slice(2)
const opt = (name, fallback) => { const i = args.indexOf(`--${name}`); return i < 0 ? fallback : args[i + 1] }
const look = opt('look', 'base'), mode = opt('mode', 'dark'), out = opt('out')
const [width, height] = opt('size', '1440x900').split('x').map(Number)
if (out) mkdirSync(out, { recursive: true })
const root = join(import.meta.dirname, '../..')
const python = [join(homedir(), '.venvs/mnemosyne/bin/python'), join(root, '.venv/bin/python')].find(existsSync) ?? 'python3'
const scratch = mkdtempSync(join(tmpdir(), 'share-selection-')), app = join(scratch, 'app')
const env = { ...process.env, MNEMOSYNE_APP_DIR: app }
const MANY = `
import os, pathlib, sqlite3, sys
db = sqlite3.connect(next(pathlib.Path(sys.argv[1]).glob('projects/*/photo_organizer.db')))
db.row_factory = sqlite3.Row
def add(table, row, **more):
    row = {**row, **more}
    if 'id' in row: row.pop('id')
    return db.execute(f"INSERT INTO {table} ({', '.join(row)}) VALUES ({', '.join('?' * len(row))})", list(row.values())).lastrowid
images, documents = (db.execute(f'SELECT * FROM {t}').fetchall() for t in ('images', 'documents'))
for n in range(1, 1 + 700 // len(images)):
    for i in images:
        old = pathlib.Path(i['path']); new = old.with_name(f'{old.stem}-{n}{old.suffix}'); os.link(old, new)
        number = add('images', dict(i), stable_id=f"i{n}-{i['id']}", path=str(new), content_hash=f"h{n}-{i['id']}")
        for f in db.execute('SELECT * FROM faces WHERE image_id = ?', (i['id'],)).fetchall(): add('faces', dict(f), image_id=number)
for n in range(1, 1 + 300 // len(documents)):
    for d in documents:
        number = add('documents', dict(d), stable_id=f"d{n}-{d['id']}", title=f"{d['title'] or d['filename']} ({n})")
        for p in db.execute('SELECT * FROM document_persons WHERE document_id = ?', (d['id'],)).fetchall(): add('document_persons', dict(p), document_id=number)
db.commit()`
let server, browser, page, wrong = 0
const check = (what, is, was = true) => {
  const good = JSON.stringify(is) === JSON.stringify(was)
  if (!good) wrong++
  console.log(`${good ? 'ok   ' : 'WRONG'} ${what}${good ? '' : `: ${JSON.stringify(is)} and not ${JSON.stringify(was)}`}`)
}

try {
  execFileSync(python, ['scripts/sample_archive.py', app], { cwd: root, env, stdio: 'ignore' })
  execFileSync(python, ['-c', MANY, app], { cwd: root, env })
  const port = await new Promise(done => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => done(port)) }) })
  server = spawn(python, ['-m', 'uvicorn', 'backend.main:app', '--host', '127.0.0.1', '--port', port, '--log-level', 'error'], { cwd: root, env, stdio: 'inherit' })
  const url = `http://127.0.0.1:${port}`
  for (let i = 0; !(await fetch(`${url}/api/projects`).catch(() => null))?.ok; i++) { if (i > 150) throw new Error('the backend did not start'); await sleep(200) }
  const made = await fetch(`${url}/api/share-profiles`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Unokatestvérek', rules: { include: [{ rule: 'everyone' }], ask: null }, options: { living_policy: 'include' } }) })
  if (!made.ok) throw new Error(await made.text())

  browser = await launch()
  page = await browser.open({ url, width, height, setup: settings({ look, mode, lang: 'hu' }) })
  const { run, send } = page
  const until = async (what, expression) => {
    for (let i = 0; i < 100; i++) { const value = await run(expression).catch(() => null); if (value) return value; await sleep(100) }
    throw new Error(`did not happen: ${what}`)
  }
  const ROWS = `[...document.querySelectorAll('[data-photo], [data-row]')]`
  const LIST = `${ROWS}[0].closest('.overflow-y-auto')`
  const row = n => `${ROWS}[${n}]`
  const box = n => `${row(n)}.closest('.photo-tile, li').querySelector('input')`
  /** What can be seen and starts with this text. */
  const named = text => `[...(document.querySelector('[role=dialog]') ?? document).querySelectorAll('button, label')].filter(e => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden').find(e => (e.getAttribute('aria-label') ?? e.textContent).trim().startsWith(${JSON.stringify(text)}))`
  /** With the mouse, where the thing stands. */
  const click = async (what, target) => {
    await until(`${what} is there`, `!!${target}`); await page.idle(150)
    const where = () => run(`(() => { const e = ${target}, r = e.getBoundingClientRect(), x = r.x + Math.min(r.width / 2, 60), y = r.y + r.height / 2, top = document.elementFromPoint(x, y)
      return { x, y, free: e.contains(top) || !!top?.contains(e), top: top?.outerHTML.slice(0, 120) } })()`)
    let at = await where()
    // Pictures that arrive push it away.
    for (let i = 0; !at.free && i < 10; i++) { await run(`${target}.scrollIntoView({ block: 'nearest' })`); await page.idle(); at = await where() }
    if (!at.free) throw new Error(`covered: ${what}, by ${at.top}`)
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1 })
    await sleep(150)
  }
  const press = async (key, code) => {
    for (const type of ['rawKeyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: code })
    await sleep(150)
  }
  const see = async name => { if (out) { await page.idle(); await sleep(500); writeFileSync(join(out, `${name}.png`), await page.shot()) } }
  const number = text => `Number(${text}.replace(/\\D/g, ''))`
  const chosen = `${number(`([...document.querySelectorAll('[role=status]')].filter(e => !e.closest('[inert]')).map(e => e.textContent.match(/^(.+?) kijelölve/)?.[1]).find(Boolean) ?? '0')`)}`
  const total = number(`${named('Mind kijelölése')}.textContent`)
  const state = () => run(`(() => { const l = ${LIST}; return {
    ticks: ${ROWS}.flatMap((e, i) => e.closest('.photo-tile, li').querySelector('input').checked ? [i] : []), search: document.querySelector('[role=dialog] input[type=search]').value,
    loaded: ${ROWS}.length, scroll: Math.round(l.scrollTop) } })()`)
  const focused = `${ROWS}.indexOf(document.activeElement)`
  const inSight = `(() => { const r = ${LIST}.getBoundingClientRect(); return ${ROWS}.findIndex(e => { const b = e.getBoundingClientRect(); const middle = b.top + b.height / 2; return middle > r.top + 10 && middle < r.bottom - 10 }) })()`
  const about = e => `(${e}.querySelector('img')?.src ?? ${e}.textContent)`
  const large = `!!${named('Vissza a listához')}`

  await click('the tree', `document.querySelectorAll('[data-tab]')[4]`)
  await click('Sharing', named('Megosztás'))
  await click('the profile', named('Unokatestvérek'))
  await sleep(500)
  if (await run(`!!${named('Mi megy')}`)) await click('the other side', named('Mi megy'))      // a narrow window

  for (const [kind, tab, word] of [['photos', 'Fotók', 'jpg'], ['documents', 'Dokumentumok', '1']]) {
    console.log(`\n${kind}`)
    await click(tab, `[...document.querySelectorAll('[role=radio]')].find(e => e.textContent.trim() === '${tab}')`)
    await until('the list', `!!${row(0)}`)
    const search = async text => {
      await click('the search', `document.querySelector('[role=dialog] input[type=search]')`)
      await run(`document.querySelector('[role=dialog] input[type=search]').select()`)
      await send('Input.insertText', { text }); await sleep(600); await page.idle()
    }
    await search(word)
    const all = await run(total)
    await click('more', named('Továbbiak'))
    await until('more is loaded', `${ROWS}.length > 120`)
    await run(`${LIST}.scrollTop = 0`); await page.idle()
    for (const n of [0, 1, 2]) await click(`the box of ${n}`, box(n))
    await run(`${LIST}.scrollTop = 1500`); await page.idle(); await sleep(300)
    const fourth = await run(inSight), before = await state()
    check('three are ticked, more than a page is loaded, and it is scrolled', [before.ticks, before.loaded > 120, before.scroll > 1000, before.search], [[0, 1, 2], true, true, word])
    await see(`${kind}-list`)

    await click('the fourth', row(fourth)); await until('the large view', large)
    check('the number stands in the large view', await run(chosen), 3)
    let under = 0
    for (let i = 0; i < 8; i++) { await press('Tab', 9); under += await run(`document.activeElement.closest('[inert]') ? 1 : 0`) }
    check('Tab does not reach the list under it', under, 0)
    await click('back', named('Vissza a listához')); await page.idle()
    check('back by the button: as it was', await state(), before)
    check('and the focus is on what was open', await run(focused), fourth)

    await click('the fourth', row(fourth)); await until('the large view', large)
    await press('Escape', 27); await until('the list again', `!${large}`); await page.idle()
    check('back by Escape: as it was', await state(), before)
    check('and the focus is on what was open', await run(focused), fourth)

    await click('the fourth', row(fourth)); await until('the large view', large)
    await click('its box', named('Kijelölés'))
    check('ticked in the large view', await run(chosen), 4)
    await see(`${kind}-large`)
    await press('ArrowRight', 39); await page.idle()
    await press('Escape', 27); await until('the list again', `!${large}`); await page.idle()
    check('the fourth is ticked in the list', (await state()).ticks, [0, 1, 2, fourth])
    check('the focus is on the one looked at last', await run(focused), fourth + 1)
    await click('the box of the fourth', box(fourth))

    // The rows of photos are laid out anew when some leave, so there it may land in the row beside its own.
    const at = await run(inSight), was = await run(`[${about(row(at))}, Math.round(${row(at)}.getBoundingClientRect().top)]`)
    await click('these stay', named('Ezek maradnak')); await until('three have left', `${total} === ${all - 3}`); await page.idle()
    const now = await run(`(() => { const e = ${ROWS}.find(e => ${about('e')} === ${JSON.stringify(was[0])}); return e ? Math.round(e.getBoundingClientRect().top) : null })()`)
    check('the decided ones have left, and the place in the list stays', now === null ? 'gone' : Math.abs(now - was[1]) <= (kind === 'photos' ? 200 : 2) || now - was[1])
    check('nothing is ticked any more', (await state()).ticks, [])
    await click('undo', named('Visszavonás')); await until('they are back', `${total} === ${all}`); await page.idle()

    await click('select all', named('Mind kijelölése')); await until('all are chosen', `${chosen} === ${all}`)
    check('all are chosen, also those not loaded', [await run(chosen), all > (await state()).loaded], [all, true])
    await see(`${kind}-all`)
    await click('select all again', named('Mind kijelölése')); await until('none is chosen', `${chosen} === 0`)
    check('the same control clears it', (await state()).ticks, [])
    await click('select all', named('Mind kijelölése')); await until('all are chosen', `${chosen} === ${all}`); await page.idle()
    await click('these stay', named('Ezek maradnak'))
    await until('none of them goes any more', `!${row(0)}`)
    await click('undo', named('Visszavonás')); await until('they are back', `!!${row(0)} && ${total} === ${all}`)
    check('all of them left, and came back', await run(total), all)

    await page.idle(); await click('one box', box(0)); await until('one is chosen', `${chosen} === 1`)
    await search('zzz'); await until('nothing is found', `!${row(0)}`)
    check('another search keeps the tick and says it is not among the matches', await run(`[...document.querySelectorAll('[role=status]')].some(e => e.textContent.includes('ebből 1 nincs a találatok között'))`))
    await search(word); await until('they are found again', `!!${row(0)}`)
    check('and it is still ticked', (await state()).ticks, [0])
    // The next kind starts with nothing ticked: its first check says so.
  }
  check('no error in the console', page.problems, [])
} catch (e) {
  wrong++
  console.error(e)
  if (page && out) writeFileSync(join(out, 'stopped.png'), await page.shot())
} finally {
  await browser?.close()
  if (server) { server.kill(); await new Promise(r => server.exitCode !== null || server.signalCode ? r() : server.on('exit', r)) }
  rmSync(scratch, { recursive: true, force: true })
}
console.log(wrong ? `\n${wrong} wrong` : '\nAll as it should be.')
process.exit(wrong ? 1 : 0)
