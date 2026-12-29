// The photo folders, clicked through on the built app in headless Chrome: a folder goes away and is
// found again with *Locate* (after a path that does not exist and a wrong folder), files are
// deleted, *Recheck* finds it out, *Missing* shows them and *Remove* takes them out of the project.
// After every removal the database and the disk are compared with what they were: only what was
// chosen may be gone, and no file at all. The check of the files is slowed by two seconds, as on a
// large library, so that a page that does not wait for its end is caught.
//
//   cd frontend && npm run build && cd .. && node scripts/browser/photo_folders.mjs [folder for pictures]
//
// It starts its own backend on a free port, with the invented family in a scratch folder that it removes.
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { launch, settings, sleep } from './chrome.mjs'

const root = join(import.meta.dirname, '../..')
const python = [join(homedir(), '.venvs/mnemosyne/bin/python'), join(root, '.venv/bin/python')].find(existsSync) ?? 'python3'
const scratch = mkdtempSync(join(tmpdir(), 'photo-folders-')), app = join(scratch, 'app')
const [gallery, moved, wrongFolder] = ['Gallery', 'moved/Gallery', 'other'].map(name => join(scratch, name))
const env = { ...process.env, MNEMOSYNE_APP_DIR: app }
const py = (code, ...args) => execFileSync(python, ['-c', code, ...args], { cwd: root, env, encoding: 'utf8' })

// The photos of the family's phones lie in a folder of their own, as after a scan.
py(`
import shutil, sqlite3, sys
from pathlib import Path
sys.path.insert(0, "scripts")
import sample_archive
project, gallery, wrong = sample_archive.build(Path(sys.argv[1]), 320), Path(sys.argv[2]), Path(sys.argv[3])
gallery.mkdir(); wrong.mkdir()
shutil.copy(next((project / "images/szkennelt").iterdir()), wrong / "not-ours.jpg")
with sqlite3.connect(project / "photo_organizer.db") as db:
    folder = db.execute("INSERT INTO library_roots (stable_id, name, kind, last_known_path) VALUES ('gallery', 'Gallery', 'external', ?)", (str(gallery),)).lastrowid
    for id, rel in db.execute("SELECT id, rel_path FROM images WHERE rel_path LIKE 'images/telefon/%'").fetchall():
        name = Path(rel).name
        shutil.move(project / rel, gallery / name)
        db.execute("UPDATE images SET root_id = ?, rel_path = ?, path = ?, source_path = ? WHERE id = ?", (folder, name, str(gallery / name), str(gallery / name), id))
`, app, gallery, wrongFolder)

const port = await new Promise(done => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => done(port)) }) })
const server = spawn(python, ['-c', `
import sys, time, uvicorn
from backend import maintenance
quick = maintenance.mark_missing
def slow(db, images):
    time.sleep(2)
    return quick(db, images)
maintenance.mark_missing = slow
uvicorn.run("backend.main:app", host="127.0.0.1", port=int(sys.argv[1]), log_level="error")
`, String(port)], { cwd: root, env, stdio: 'inherit' })
const url = `http://127.0.0.1:${port}`
let browser
let wrong = 0

/** Everything the project knows of its photos and people, read from the file itself. */
const database = () => JSON.parse(py(`
import json, sqlite3, sys
db = sqlite3.connect(sys.argv[1])
rows = lambda sql: [list(r) for r in db.execute(sql)]
print(json.dumps({
    "images": rows("SELECT id, stable_id, rel_path, root_id, scan_status, is_private, content_hash, missing_since IS NOT NULL FROM images ORDER BY id"),
    "faces": rows("SELECT id, image_id, cluster_id FROM faces ORDER BY id"),
    "events": rows("SELECT event_id, image_id FROM event_images ORDER BY 1, 2"),
    "people": rows("SELECT id, name FROM persons ORDER BY id"),
    "documents": rows("SELECT id FROM documents ORDER BY id"),
}))`, join(app, 'projects/minta_csalad/photo_organizer.db')))
const files = folder => readdirSync(folder, { recursive: true, withFileTypes: true }).filter(f => f.isFile()).map(f => join(f.parentPath, f.name)).sort()
/** Every photo and scan on the disk: those of the project's folder, and those outside. */
const disk = () => [join(app, 'projects/minta_csalad/images'), join(app, 'projects/minta_csalad/documents'), moved, wrongFolder].flatMap(files)

const check = (what, got, expected) => {
  const [a, b] = [got, expected].map(x => JSON.stringify(x))
  if (a !== b) wrong++
  console.log(a === b ? `ok    ${what}` : `WRONG ${what}: ${a.slice(0, 300)}, expected ${b.slice(0, 300)}`)
}

try {
  for (let i = 0; !(await fetch(`${url}/api/projects`).catch(() => null))?.ok; i++) { if (i > 150) throw new Error('the backend did not start'); await sleep(200) }
  const api = path => fetch(`${url}/api/${path}`).then(r => r.json())
  const checked = async () => { while ((await api('maintenance/status')).running) await sleep(100) }
  await checked()
  browser = await launch()

  const open = async lang => {
    const page = await browser.open({ url, width: 1440, height: 900, setup: `${settings({ lang })}
      window.asked = []; window.answer = true
      window.confirm = text => { window.asked.push(text); return window.answer }` })
    const { run } = page
    const until = async (what, expression, seconds = 10) => {
      for (let i = 0; i < seconds * 10; i++) { if (await run(expression)) { console.log(`ok    ${what}`); return true } await sleep(100) }
      wrong++; console.log(`WRONG did not happen: ${what}`); return false
    }
    const button = text => `[...document.querySelectorAll('button')].find(b => b.offsetParent && b.textContent.trim().startsWith(${JSON.stringify(text)}))`
    const press = async text => {
      for (let i = 0; i < 50 && !await run(`!!${button(text)} && !${button(text)}.disabled`); i++) await sleep(100)
      if (await run(`!!${button(text)}`)) await run(`${button(text)}.click()`)
      else { wrong++; console.log(`WRONG no button: ${text}`) }
    }
    const write = (selector, text) => run(`(() => { const e = document.querySelector(${JSON.stringify(selector)})
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, ${JSON.stringify(text)}); e.dispatchEvent(new Event('input', { bubbles: true })) })()`)
    return { ...page, until, button, press, write,
      says: text => `(document.body?.innerText ?? '').includes(${JSON.stringify(text)})`,
      tab: async id => { await run(`document.querySelector('[data-tab="${id}"]').click()`); await page.idle() },
      search: async text => { await write('main input[type=search], main input[type=text]', text); await sleep(300); await page.idle() },
      reload: async () => { await run('location.reload()'); await sleep(500); await page.idle(); await until('the app is open', `!!document.querySelector('[data-tab="images"]')`); await page.idle() },
      /** How many pictures of the gallery are really shown. */
      photos: () => run(`[...document.querySelectorAll('main img')].filter(i => /\\/images\\/\\d+/.test(i.src) && i.complete && i.naturalWidth).length`),
      shot: async name => { if (process.argv[2]) { mkdirSync(process.argv[2], { recursive: true }); writeFileSync(join(process.argv[2], `${name}.png`), await page.shot()) } } }
  }

  const names = readdirSync(gallery).sort(), all = names.length
  const before = database()
  const of = name => before.images.find(i => i[2] === name)[0]
  const [first, second, third, fourth, fifth] = names
  const GONE = 'is not available on this computer'
  check('there are photos in the folder and in the project', all > 5 && before.images.length > all, true)

  console.log('\nThe folder goes away')
  const page = await open('en')
  const { run, until, press, write, says, tab, button, search } = page
  await until('the app is open', `!!document.querySelector('[data-tab="images"]')`); await page.idle()
  await tab('images'); await search('IMG_')
  check('no banner', await run(says(GONE)), false)
  check('every picture is shown', await page.photos(), all)
  mkdirSync(join(scratch, 'moved')); renameSync(gallery, moved)
  await page.reload()
  await until('the banner says which folder', says(`Folder "Gallery" ${GONE} (${all} photos)`))
  await tab('images'); await search('IMG_')
  await until('its photos say so too', `document.body.innerText.split('Folder not available').length - 1 === ${all}`)
  await page.shot('banner')
  check('none of them is called missing', (await api('images/missing')).length, 0)

  console.log('\nLocate: a path that does not exist, a wrong folder, the right one')
  const PATH = 'input.font-mono'
  const said = `(document.querySelector('[role=status].text-red-400')?.textContent ?? '')`
  await press('Locate')
  await until('there is a field for the path', `!!document.querySelector('${PATH}')`)
  await write(PATH, join(scratch, 'nowhere')); await press('Use this folder')
  await until('something is said', `${said} !== ''`)
  check('a path that does not exist', await run(said), `There is no such folder: ${join(scratch, 'nowhere')}`)
  await write(PATH, wrongFolder); await press('Use this folder')
  await until('the wrong folder is refused', `${said}.includes('Pick the folder that contains them')`)
  await page.shot('wrong-folder')
  check('and not remembered', (await api('library-roots')).find(r => r.name === 'Gallery').reachable, false)

  // One file did not come along: the check that follows has to show it without a reload.
  rmSync(join(moved, first))
  await write(PATH, scratch)
  await run(`document.querySelector('${PATH}').parentElement.querySelector('button').click()`)
  for (const part of ['moved', 'Gallery']) {
    const entry = `[...document.querySelectorAll('.fixed button')].find(b => b.textContent.trim() === '${part}')`
    if (await until(`the folder ${part} is listed`, `!!(${entry})`)) { await run(`${entry}.click()`); await page.idle() }
  }
  await run(`[...document.querySelectorAll('.fixed button')].at(-1).click()`)
  check('the folder is chosen by clicking', await run(`document.querySelector('${PATH}')?.value`), moved)
  await press('Use this folder')
  await until('the banner goes', `!${says(GONE)}`)
  await until('the one that is gone is shown when the check is over', `!!${button('Missing')}`, 8)
  await page.idle()
  check('the pictures are back', await page.photos(), all - 1)
  await checked()
  check('the database knows the one that is gone', database().images.filter(i => i[7]).map(i => i[2]), [first])

  console.log('\nRecheck and Missing')
  const kept = Object.fromEntries([third, fourth].map(name => [name, readFileSync(join(moved, name))]))
  for (const name of [second, third, fourth]) rmSync(join(moved, name))
  await page.reload(); await tab('images')
  await press('Missing'); await page.idle()
  const removeAll = n => `Remove all missing (${n})`
  await until('one is missing', `!!${button(removeAll(1))}`)
  await press('Recheck')
  await until('four are missing after the recheck', `!!${button(removeAll(4))}`, 6)
  await page.shot('missing')
  writeFileSync(join(moved, fourth), kept[fourth])
  await press('Recheck')
  await until('one that is back is not missing any more', `!!${button(removeAll(3))}`, 6)
  await checked()

  console.log('\nRemove')
  const files1 = disk(), rows1 = database()
  /** What is left in the database and on the disk is what was there, less these photos and what hangs on them. */
  const only = (what, was, gone, there = files1) => {
    const now = database()
    check(`${what}: the photos`, now.images, was.images.filter(i => !gone.includes(i[0])))
    check(`${what}: the faces`, now.faces, was.faces.filter(f => !gone.includes(f[1])))
    check(`${what}: the events`, now.events, was.events.filter(e => !gone.includes(e[1])))
    check(`${what}: the people and documents`, [now.people, now.documents], [was.people, was.documents])
    check(`${what}: the files on the disk`, disk(), there)
    return now
  }
  await run('window.asked = []; window.answer = false'); await press(removeAll(3)); await until('it asks first', 'window.asked.length === 1')
  await sleep(300); only('after "Cancel"', rows1, [])

  await run('window.answer = true')
  await search(first.replace('.jpg', ''))
  await press(removeAll(1)); await until('it asks again', 'window.asked.length === 2'); await sleep(500); await page.idle()
  check('it asks about as many as it shows', await run(`window.asked[1].match(/\\d+/)[0]`), '1')
  const rows2 = only('the missing ones of a search', rows1, [of(first)])

  // The file of the third is back since the last check: it must not go with the others.
  await search('')
  writeFileSync(join(moved, third), kept[third]); const files2 = disk()
  await press(removeAll(2)); await until('it asks a third time', 'window.asked.length === 3')
  check('it asks about the one that is gone', await run(`window.asked[2].match(/\\d+/)[0]`), '1')
  await until('the other one is not missing any more', `!!${button(removeAll(0))}`)
  await checked()
  const back = { ...rows2, images: rows2.images.map(i => i[2] === third ? [...i.slice(0, 7), 0] : i) }
  only('all missing, one of them back', back, [of(second)], files2)

  console.log('\nOne photo chosen by hand, whose file is there')
  await press('All'); await search(fifth.replace('.jpg', ''))
  const rows3 = database()
  await run(`document.querySelector('main [role=checkbox], main input[type=checkbox]').click()`)
  await press('Delete 1'); await sleep(500); await page.idle()
  only('one that was ticked', rows3, [of(fifth)], files2)

  console.log('\nThe list of folders, and a folder that goes away before a recheck')
  await tab('scan')
  await until('the list counts what is left', says(`${all - 3} photos`))
  check('and nothing is missing', await run(says('1 missing')), false)
  await page.shot('folders')
  rmSync(join(moved, fourth))
  await fetch(`${url}/api/maintenance/run`, { method: 'POST' }); await checked()
  await page.reload(); await tab('images')
  await press('Missing'); await page.idle()
  renameSync(moved, gallery)
  await press('Recheck')
  await until('the banner comes without a reload', says(GONE), 6)
  await checked()
  check('and nothing is called missing', (await api('images/missing')).length, 0)

  console.log('\nIn Hungarian')
  const hu = await open('hu')
  await hu.until('the banner', hu.says('mappa nem érhető el ezen a gépen'))
  await hu.press('Megkeresem')
  await hu.until('there is a field for the path', `!!document.querySelector('${PATH}')`)
  await hu.write(PATH, join(scratch, 'nowhere')); await hu.press('Ez a mappa')
  await hu.until('something is said', `${said} !== ''`)
  check('a path that does not exist', await hu.run(said), `Nincs ilyen mappa: ${join(scratch, 'nowhere')}`)

  // The picture of a photo whose file has just gone is answered with 404, which Chrome writes there by itself.
  check('errors in the console', [...new Set([...page.problems, ...hu.problems])].filter(e => !/404 .*\/images\/\d+\/view/.test(e)), [])
} finally {
  await browser?.close(); server.kill()
  await new Promise(done => server.exitCode !== null || server.signalCode ? done() : server.on('exit', done))
  rmSync(scratch, { recursive: true, force: true })
}
console.log(wrong ? `\n${wrong} wrong` : '\nthe photo folders work')
process.exit(wrong ? 1 : 0)
