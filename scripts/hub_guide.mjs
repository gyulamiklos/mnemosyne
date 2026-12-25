// The steps of docs/hub-local.md as the user does them, by clicking only: scripts/hub-local.sh --wifi
// from an empty folder, the real desktop app with the invented family in one browser, the hub's page on
// a phone and a computer in others, all at the address of the home network. The code of the hub's page
// connects the app, which sends the tree and later brings home what was changed on the phone. A browser
// gives a page without HTTPS less than it gives 127.0.0.1 (no clipboard, no randomUUID), so this is not
// the same as scripts/hub.mjs.
//
//   cd frontend && npm run build && cd .. && node scripts/hub_guide.mjs [--out <folder> for pictures]
//
// Needs a home network. Everything it makes is in a scratch folder and is removed at the end.
import { execFileSync, spawn } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { launch, settings, sleep } from './chrome.mjs'

const root = join(import.meta.dirname, '..'), at = process.argv.indexOf('--out'), out = at < 0 ? null : process.argv[at + 1]
if (out) mkdirSync(out, { recursive: true })
const python = [join(homedir(), '.venvs/mnemosyne/bin/python'), join(root, '.venv/bin/python')].find(existsSync) ?? 'python3'
const scratch = mkdtempSync(join(tmpdir(), 'hub-guide-')), app = join(scratch, 'app')
const freePort = () => new Promise(done => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => done(port)) }) })
const NAME = 'Példaházy Eszter', PASSWORD = 'mesefalvi-ház'

// The invented family: the one scripts/try-looks.sh keeps, or drawn now.
const kept = join(homedir(), '.cache/mnemosyne-try/sample')
if (existsSync(join(kept, 'projects/minta_csalad/photo_organizer.db'))) cpSync(join(kept, 'projects'), join(app, 'projects'), { recursive: true })
else execFileSync(python, ['scripts/sample_archive.py', app], { cwd: root, env: { ...process.env, MNEMOSYNE_APP_DIR: app } })

const [hubPort, appPort] = [await freePort(), await freePort()]
const hub = spawn('bash', [join(root, 'scripts/hub-local.sh'), '--wifi'], { env: { ...process.env, MNEMOSYNE_HUB_DIR: join(scratch, 'hub'), HUB_PORT: hubPort } })
const desktop = spawn(python, ['-m', 'uvicorn', 'backend.main:app', '--host', '127.0.0.1', '--port', appPort, '--log-level', 'error'], { cwd: root, env: { ...process.env, MNEMOSYNE_APP_DIR: app }, stdio: 'inherit' })
const chrome = await launch(), pages = []

async function visit(url, { phone = false, setup = '' } = {}) {
  const page = await chrome.open({ url: 'about:blank', width: phone ? 390 : 1440, height: phone ? 844 : 900, setup })
  if (phone) await page.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
  await page.send('Page.navigate', { url })
  pages.push(page)
  const find = target => `(() => { const seen = e => e.getClientRects().length > 0 && !e.disabled
    const t = ${JSON.stringify(target)}; if (t.startsWith('css:')) return [...document.querySelectorAll(t.slice(4))].find(seen)
    const says = e => (e.getAttribute('aria-label') ?? e.textContent).trim()
    const all = [...document.querySelectorAll('button, a, label, summary, h1, h2, h3, h4, p, span')].filter(seen), acts = all.filter(e => e.matches('button, a'))
    if (t.startsWith('last:')) return acts.filter(e => says(e) === t.slice(5)).at(-1)
    return acts.find(e => says(e) === t) ?? acts.find(e => says(e).includes(t)) ?? all.find(e => says(e).includes(t)) })()`
  const until = async (what, expression, seconds = 20) => {
    for (let i = 0; i < seconds * 10; i++) { if (await page.run(expression).catch(() => false)) return; await sleep(100) }
    if (out) writeFileSync(join(out, 'failed.png'), await page.shot())
    throw new Error(`${url}: ${what}`)
  }
  const h = {
    page, run: page.run,
    sees: (t, seconds) => until(`not there: ${t}`, `!!${find(t)}`, seconds),
    async tap(t) {
      await h.sees(t); await page.idle(200)
      const box = await page.run(`(() => { const e = ${find(t)}; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
      for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, ...box, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1 })
      await sleep(80)
    },
    async type(t, text) { await h.tap(t); await page.run(`${find(t)}.select()`); await page.send('Input.insertText', { text }) },
    async shot(name) { await page.idle(200); if (out) writeFileSync(join(out, `${name}.png`), await page.shot()) },
  }
  return h
}

async function clean() {
  await chrome.close()
  await Promise.all([hub, desktop].map(c => c.exitCode !== null || c.signalCode ? null : new Promise(r => { c.on('exit', r); c.kill('SIGTERM') })))
  rmSync(scratch, { recursive: true, force: true })
}
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => clean().then(() => process.exit(1)))

try {
  const hungarian = `if (location.protocol === 'http:') localStorage.setItem('mnemosyne_lang', 'hu')`
  // Start, first administrator.
  let said = ''
  hub.stdout.on('data', d => { said += d }); hub.stderr.on('data', d => { said += d })
  hub.stdin.end(`Példa család\n${NAME}\n${PASSWORD}\n`)
  for (let i = 0; !said.includes('Ctrl+C stops the hub'); i++) { if (i > 600 || hub.exitCode !== null) throw new Error(`the hub did not start: ${said}`); await sleep(100) }
  if (out) writeFileSync(join(out, 'terminal.txt'), said)
  const address = said.match(/Open +(\S+)/)[1]
  if (address.includes('127.0.0.1')) throw new Error('not the address of the network')

  // What the page copies is what the app gets.
  const listen = h => h.run(`void document.addEventListener('copy', () => { const e = document.activeElement; window.copied = e.value?.slice(e.selectionStart, e.selectionEnd) })`)
  const signIn = async h => { await h.type('css:input[name=username]', NAME); await h.type('css:input[name=password]', PASSWORD); await h.tap('Belépek'); await h.sees('Szia, ') }

  // The administrator, at the address of the network, gets a connection code.
  const a = await visit(address, { setup: hungarian })
  await signIn(a)
  if (await a.run('isSecureContext')) throw new Error('this is not what a phone at home gets')
  await a.shot('hub-empty')
  await a.tap('Kapcsolati kódot kérek'); await a.tap('Kódot kérek'); await a.sees('css:input[name=app-code]')
  await listen(a); await a.tap('Másolom a kódot'); await a.sees('Lemásolva'); await a.shot('hub-code')
  const code = await a.run('window.copied')
  if (!code.startsWith('mnemosyne1-') || code !== await a.run(`document.querySelector('input[name=app-code]').value`)) throw new Error('something else was copied')

  // The app connects with it, once it is said that nothing is encrypted, and sends everybody.
  const local = `http://127.0.0.1:${appPort}`
  for (let i = 0; !(await fetch(`${local}/api/projects`).catch(() => null))?.ok; i++) { if (i > 150) throw new Error('the backend did not start'); await sleep(200) }
  const d = await visit(local, { setup: `if (location.protocol === 'http:') ${settings({ lang: 'hu', mode: 'light' })}` })
  await d.tap('Családi hub'); await d.shot('app-connect')
  await d.type('css:input[name=hub-code]', address); await d.tap('Kapcsolódom'); await d.sees('Ez csak a cím.'); await d.shot('app-only-address')
  await d.type('css:input[name=hub-code]', code.slice(0, -4)); await d.tap('Kapcsolódom'); await d.sees('A kódból hiányzik valami.')
  await d.type('css:input[name=hub-code]', code); await d.tap('Kapcsolódom')
  await d.sees('Ez a kapcsolat nincs titkosítva'); await d.sees(address); await d.shot('app-not-encrypted')
  await d.tap('Megbízom ebben a hálózatban'); await d.sees('Kapcsolódva ide: „Példa család”'); await d.shot('app-connected')
  if (await d.run(`document.documentElement.outerHTML.includes(${JSON.stringify(code)}) || location.href.includes('mnemosyne1')`)) throw new Error('the code is still on the page')
  await d.tap('Küldés a hubra'); await d.shot('app-send'); await d.tap('Mindenkit')
  await d.sees('A hub még üres', 40); await d.shot('app-review')
  await d.tap('last:Küldés'); await d.sees('Mostantól ez a családfa van a hubon', 40); await d.shot('app-sent')
  // An empty hub has nothing to answer with, and the app has turned back the two wrong codes and asked its question.
  const settled = (h, only) => { const other = h.page.problems.filter(p => !only.test(p)); if (other.length) throw new Error(`errors in the console:\n${other.join('\n')}`); h.page.problems.length = 0 }
  settled(a, /status of 40[14] .*\/api\/(session|review|home)/); settled(d, /status of 502 .*\/api\/hub\/connect$/)

  // Somebody is changed on the hub, on a phone, and the app brings it home.
  const m = await visit(address, { phone: true, setup: hungarian })
  await signIn(m)
  await m.tap('Név, esemény, évszám'); await m.type('css:input[type=search]', 'Példaházy'); await m.tap('css:[role=dialog] [data-person], [role=dialog] a[href^="#/person/"]')
  await m.tap('Szerkesztés'); await m.type('css:input[name=nickname]', 'Hubról Jött'); await m.shot('phone-edit'); await m.tap('Mentés'); await m.sees('Bekerült a fába')
  await d.tap('Vissza: Családi hub'); await d.sees('Utoljára elküldve'); await d.shot('app-home')
  await d.tap('Hazahozás'); await d.tap('Összehasonlítom'); await d.sees('A hubon más', 40); await d.sees('Hubról Jött'); await d.shot('app-differs')
  await d.tap('Mehet'); await d.sees('Átvéve', 40); await d.shot('app-brought-home')
  const people = await (await fetch(`${local}/api/persons`)).json()
  if (people.filter(p => p.nickname === 'Hubról Jött').length !== 1) throw new Error('the change has not come home')

  // They invite somebody and copy the link.
  await a.run(`location.hash = '#/members'`); await a.tap('Meghívok valakit'); await a.type('css:input[name=invited]', 'Dorka'); await a.tap('Elkészítem a linket')
  await a.sees('css:input[name=link]')
  const link = await a.run(`document.querySelector('input[name=link]').value`)
  if (!link.startsWith(address)) throw new Error(`the link leads elsewhere: ${link}`)
  await a.tap('Másolom a linket'); await a.sees('Lemásolva'); await a.shot('hub-invitation')
  if (await a.run('window.copied') !== link) throw new Error('something else was copied')

  // The phone.
  const v = await visit(link, { phone: true, setup: hungarian })
  await v.tap('css:button'); await v.sees('Szia, Dorka!'); await v.shot('phone-home')

  // A guest with the link for a gathering sends a photo.
  await a.run(`location.hash = '#/members'; void location.reload()`); await a.tap('Link egy összejövetelhez')
  await a.type('css:input[name=gathering]', 'Kerti ünnep'); await a.tap('Elkészítem a linket'); await a.sees('css:input[name=link]')
  const event = { link: await a.run(`document.querySelector('input[name=link]').value`) }
  const g = await visit(event.link, { phone: true, setup: hungarian })
  await g.tap('css:button'); await g.type('css:input[name=guest]', 'Vendég Vera')
  const photo = join(scratch, 'photo.png'); writeFileSync(photo, await g.page.shot())
  const { root: { nodeId } } = await g.page.send('DOM.getDocument'), input = await g.page.send('DOM.querySelector', { nodeId, selector: 'input[type=file]' })
  await g.page.send('DOM.setFileInputFiles', { nodeId: input.nodeId, files: [photo] })
  await g.tap('Kép küldése')
  await g.sees('Köszönjük, Vendég Vera!', 40); await g.shot('phone-guest')
  await a.run(`location.hash = '#/home'; void location.reload()`); await a.sees('Egy javaslat vár rád')

  const wrong = pages.flatMap(p => p.problems).filter(p => !p.includes('/api/session'))      // the 401 before signing in
  if (wrong.length) throw new Error(`errors in the console:\n${wrong.join('\n')}`)
  console.log(`OK, at ${address}`)
} catch (error) {
  console.error(error.message); process.exitCode = 1
} finally {
  await clean()
}
