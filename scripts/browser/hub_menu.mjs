// What stands in the hub's menu for an editor, an administrator and a viewer: sending photos first, and the page that
// connects a desktop app only in the settings. It comes back into the menu while an upload waits to be settled, and is
// there for the administrator of a hub without a tree. An editor goes from the first page to a published photo, and
// nothing says afterwards that only they see it. With fingers at 390 × 844 and with a mouse at 1440 × 900.
//
//   cd frontend && npm run build:hub && cd .. && node scripts/browser/hub_menu.mjs [--out <folder> for pictures] [--only 390,1440,empty]
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { hands, sendFrom } from './hub_hands.mjs'

const opt = name => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? undefined : process.argv[i + 1] }
const out = opt('out'), only = opt('only')?.split(',') ?? ['390', '1440', 'empty'], failures = [], steps = {}, files = mkdtempSync(join(tmpdir(), 'hub-menu-'))
if (out) mkdirSync(out, { recursive: true })
const fail = (where, what) => { failures.push(`${where}: ${what}`); console.log(`  ✗ ${where}: ${what}`) }
const { hub, visit, stop, checkPages, pages, ready } = hands({ fail, out, script: 'hub_two_apps.py' })
const check = (ok, what) => { if (!ok) throw new Error(what) }
const SECRET = 'öt kedves lámpás', CONNECT = 'Asztali app összekötése', WORK = '[aria-label="Közös munka"]', ROW = '[role=dialog] a[data-connect]'
const inside = text => ({ in: '[role=dialog]', text }), main = text => ({ in: 'main', text })
const ask = (h, path, method = 'GET', body) => h.run(`fetch(${JSON.stringify(`/api${path}`)}, ${JSON.stringify({ method, ...body && { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } } })}).then(async r => ({ status: r.status, said: await r.json().catch(() => null) }))`)

const settings = async h => { if (h.phone) await h.go('#/home'); await h.tap({ text: h.phone ? 'Továbbiak' : 'Beállítások' }); await h.sees('[role=dialog]') }
/** What is under *Working together*, on a phone in the menu behind the portrait. */
async function work(h) {
  if (h.phone) await settings(h)
  const rows = await h.run(`[...document.querySelectorAll('${h.phone ? '[role=dialog] nav' : `#rail ${WORK}`} a')].map(a => a.getAttribute('href').slice(2))`)
  const said = await h.run('document.body.innerText'); check(!/szinkron|kapcsolati kód/i.test(said), 'the menu speaks of sync or of a connection code')
  if (h.phone) { await h.see('menu'); await h.escape(); await h.gone('[role=dialog]') } else await h.see('menu')
  return rows.join(' ')
}
const has = async (h, rows, when) => { const now = await work(h); check(now === rows, `${when}: the menu has “${now}”, not “${rows}”`) }
async function throughSettings(h) {
  await settings(h); await h.run(`document.querySelector('${ROW}')?.scrollIntoView()`); await h.see('settings'); await h.tap(ROW)
  await h.until('the settings do not lead to the page', `location.hash === '#/settle'`); await h.sees({ in: 'main', text: CONNECT }); await h.sees(main('Csak annak kell')); await h.sees(main('Kódot kérek'))
  await h.see('connect')
}

async function journey(sample, size) {
  const phone = size === '390', step = what => { steps[size] = what }
  step('signing in'); const a = await visit(sample.address, '/', phone, 'administrator'); a.expect('/api/session'); await a.signIn(sample.admin, sample.password); await a.sees({ text: 'Szia, ' })
  const invite = async (name, role) => (await ask(a, '/admin/invitations', 'POST', { name, role, person_id: null })).said.path.replace(sample.address, '')
  const e = await visit(sample.address, await invite('Bori', 'editor'), phone, 'editor'); e.expect('/api/session')
  await e.type('[name=username]', 'Bori'); await e.type('[name=new-password]', SECRET); await e.type('[name=again]', SECRET); await e.tap({ text: 'Elfogadom a meghívót' }); await e.tap({ text: 'Majd később' }); await e.sees({ text: 'Szia, Bori!' })
  const v = await visit(sample.address, await invite('Vera', 'viewer'), phone, 'viewer'); v.expect('/api/session'); await v.tap('button'); await v.sees({ text: 'Szia, ' })

  step('the menus'); await has(e, 'send draft', 'editor'); await has(a, 'send review members', 'administrator'); await has(v, 'send', 'viewer')
  step('the first page'); for (const h of [e, a, v]) { await h.go('#/home'); await h.sees('main a[href="#/send"]'); await h.until('the button to send is not in sight', `(() => { const r = document.querySelector('main a[href="#/send"]').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight })()`); await h.see('home') }
  step('the connection'); await throughSettings(e); await throughSettings(a)
  await settings(v); await v.sees('[data-name]'); check(!await v.run(`!!document.querySelector('[data-connect]')`), 'a viewer is offered the connection'); await v.escape()
  await v.go('#/settle'); await v.sees({ text: 'Szia, ' }); check(!(await v.run('document.body.innerText')).includes('Kódot kérek'), 'a viewer gets to the page of the connection')

  step('a photo'); await e.go('#/home'); await e.tap('main a[href="#/send"]'); await e.sees({ text: 'Fényképek kiválasztása' }); await e.see('send')
  const picture = join(files, `${size}.jpg`)
  writeFileSync(picture, Buffer.from(await e.run(`(() => { const c = document.createElement('canvas'); c.width = 900; c.height = 600; const g = c.getContext('2d'); g.fillStyle = '#7a9'; g.fillRect(0, 0, 900, 600); g.fillStyle = '#fc6'; g.fillRect(${size === '390' ? 90 : 500}, 90, 200, 200); return c.toDataURL('image/jpeg').split(',')[1] })()`), 'base64'))
  const { root } = await e.send('DOM.getDocument'), { nodeId } = await e.send('DOM.querySelector', { nodeId: root.nodeId, selector: 'input[type=file]' })
  await e.send('DOM.setFileInputFiles', { nodeId, files: [picture] }); await e.tap({ text: 'Kép küldése' }); await e.sees(main('Még egy lépés van hátra')); await e.sees('[data-draft-bar]'); await e.see('sent')
  await e.tap({ in: '[data-draft-bar]', text: 'Közzéteszem' }); await e.tap(inside('Közzéteszem')); await e.sees({ text: 'Bekerült a fába. Mindenki látja.' }); await e.gone('[role=dialog]')
  await e.sees({ text: 'Fényképek kiválasztása' }); check(!(await e.run('document.body.innerText')).includes('Még csak te látod'), 'published, and the page still says that only they see it'); await e.see('published')

  step('an upload waits'); const { key } = (await ask(e, '/key', 'POST', {})).said; await sendFrom(sample, key); await e.reload(); await e.go('#/home'); await e.sees(main('A feltöltés rendezése'))
  await has(e, 'send draft settle', 'with an upload'); if (phone) await settings(e); await e.see('upload')
  await e.tap(`${phone ? '[role=dialog] nav' : `#rail ${WORK}`} a[href="#/settle"]`); await e.sees('[data-question]')
  await has(a, 'send review members', 'the upload of somebody else')
  step('the upload is thrown away'); if (phone) await e.go('#/settle'); await e.tap({ text: 'Eldobom ezt a feltöltést' }); await e.tap(inside('Eldobom')); await e.sees(main('Csak annak kell')); await has(e, 'send draft', 'without the upload')
}

/** The administrator needs the page there, and finds it without the settings. */
async function empty(sample) {
  for (const phone of [false, true]) {
    steps.empty = phone ? 390 : 1440
    const h = await visit(sample.address, '/', phone, 'no tree'); h.expect('/api/session'); await h.signIn(sample.admin, sample.password); await h.sees('[data-step]')
    await h.see('home'); check(!await h.run(`!!document.querySelector('main a[href="#/send"]')`), 'photos are asked for without a tree')
    await h.tap(`nav a[href="#/settle"]`); await h.sees(main(CONNECT)); await h.sees('[data-step]')
    await settings(h); check(await h.run(`document.querySelectorAll('[role=dialog] a[href="#/settle"]').length`) === 1, 'the settings do not have the page once'); await h.see('settings')
  }
}

const began = Date.now()
try {
  await ready
  await Promise.all(only.map(async size => {
    const at = Date.now()
    let sample
    try { sample = await hub(`menu${size}`, ...size === 'empty' ? ['--empty'] : []); await (size === 'empty' ? empty(sample) : journey(sample, size)); console.log(`  ✓ ${size} (${((Date.now() - at) / 1000).toFixed(0)} s)`) } catch (e) {
      fail(size, `${steps[size] ?? ''}: ${e.message}`)
      if (out) for (const { page, where } of pages.filter(p => p.address === sample?.address)) writeFileSync(join(out, `FAILED-${size}-${where.replaceAll(' ', '-')}.png`), await page.shot().catch(() => ''))
    }
  }))
  checkPages()
} catch (e) { fail('start', e.message) } finally { await stop(); rmSync(files, { recursive: true, force: true }) }
console.log(failures.length ? `FAILED: ${failures.length}` : `OK (${((Date.now() - began) / 1000).toFixed(0)} s)`)
process.exit(failures.length ? 1 : 0)
