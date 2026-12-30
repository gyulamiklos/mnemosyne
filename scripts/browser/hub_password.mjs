// Another password from the settings of the hub: an editor is refused with a wrong present one, with two that differ and
// with one that is too easy, changes it, stays in here and is out elsewhere, signs out and comes in with the new one only.
// Whoever has a connected desktop app is told that it needs a new code. A viewer with a personal link is not offered it.
// With fingers at 390 × 844 and with a mouse at 1440 × 900.
//
//   cd frontend && npm run build:hub && cd .. && node scripts/browser/hub_password.mjs [--out <folder> for pictures] [--only 390,1440]
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { hands } from './hub_hands.mjs'

const opt = name => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? undefined : process.argv[i + 1] }
const out = opt('out'), only = opt('only')?.split(',') ?? ['390', '1440'], failures = [], steps = {}
if (out) mkdirSync(out, { recursive: true })
const fail = (where, what) => { failures.push(`${where}: ${what}`); console.log(`  ✗ ${where}: ${what}`) }
const { hub, visit, stop, checkPages, pages, ready } = hands({ fail, out })
const check = (ok, what) => { if (!ok) throw new Error(what) }
const OLD = 'öt kedves lámpás', NEW = 'hat vidám csónak', NAME = 'Bori', ROW = '[role=dialog] [data-password]', GO = { in: '[role=dialog]', text: 'Módosítom' }
const ask = (h, path, method = 'GET', body) => h.run(`fetch(${JSON.stringify(`/api${path}`)}, ${JSON.stringify({ method, ...body && { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } } })}).then(async r => ({ status: r.status, said: await r.json().catch(() => null) }))`)
const settings = async h => { await h.tap({ text: h.phone ? 'Továbbiak' : 'Beállítások' }); await h.sees('[role=dialog] [data-name]') }
const fill = async (h, present, next, again = next) => { await h.type('[name=password]', present); await h.type('[name=new-password]', next); await h.type('[name=again]', again); await h.tap(GO) }
/** What the page says is wrong, and that the cursor is in that field. */
async function refused(h, field, words) {
  await h.sees({ in: '[role=dialog]', text: words })
  await h.until(`the cursor is not in ${field}`, `document.activeElement?.name === ${JSON.stringify(field)}`)
}

async function journey(sample, size) {
  const phone = size === '390', step = what => { steps[size] = what }
  step('coming in'); const a = await visit(sample.address, '/', false, 'administrator'); a.expect('/api/session'); await a.signIn(sample.admin, sample.password); await a.sees({ text: 'Szia, ' })
  const invite = async (name, role) => (await ask(a, '/admin/invitations', 'POST', { name, role, person_id: null })).said.path.replace(sample.address, '')
  const e = await visit(sample.address, await invite(NAME, 'editor'), phone, 'editor'); e.expect('/api/session')
  await e.type('[name=username]', NAME); await e.type('[name=new-password]', OLD); await e.type('[name=again]', OLD); await e.tap({ text: 'Elfogadom a meghívót' }); await e.tap({ text: 'Majd később' }); await e.sees({ text: `Szia, ${NAME}!` })

  // A session without a page, so that nothing but the change of the password can end it.
  step('another device'); const signedIn = await fetch(`${sample.address}/api/session`, { method: 'POST', body: JSON.stringify({ name: NAME, password: OLD }), headers: { 'Content-Type': 'application/json', Origin: sample.address } })
  const cookie = signedIn.headers.getSetCookie().map(c => c.split(';')[0]).join('; '), elsewhere = async () => (await fetch(`${sample.address}/api/session`, { headers: { cookie } })).status
  check(await elsewhere() === 200, 'the other device is not in')

  step('the settings'); await settings(e); await e.see('settings'); await e.tap(ROW); await e.sees('[name=password]'); await e.see('sheet')
  await e.sees({ in: '[role=dialog]', text: 'A többi készülékeden újra be kell majd lépned.' })
  step('refused'); await e.tap(GO); await refused(e, 'password', 'Írd be a jelszavad.')
  await fill(e, OLD, NEW, 'egészen más szavak'); await refused(e, 'again', 'A két jelszó nem egyezik.')
  await fill(e, 'nem ez a jelszó', NEW); await refused(e, 'password', 'Nem ez a mostani jelszavad.'); await e.see('refused')
  await fill(e, OLD, 'aaaaaaaaaa'); await refused(e, 'new-password', 'Ezt túl könnyű kitalálni.')
  check(await elsewhere() === 200, 'a refused change ended the other session')

  step('changed'); await fill(e, OLD, NEW); await e.until('nothing says that it is done', `document.body.innerText.includes('Kész, az új jelszavad él.')`)
  await e.gone('[name=password]'); await e.see('changed')
  check((await ask(e, '/session')).said?.name === NAME, 'this browser is out'); check(await elsewhere() === 401, 'the other device is still in')

  step('with a desktop app'); check((await ask(e, '/key', 'POST', { title: 'Próba' })).status < 300, 'no key');
  await e.tap(ROW); await e.sees({ in: '[role=dialog]', text: 'A többi készülékeden újra be kell majd lépned, és az asztali appodhoz új kód kell.' }); await e.see('app')
  await fill(e, NEW, OLD); await e.until('nothing is said of the code', `document.body.innerText.includes('kérj új kódot az asztali appodhoz')`)
  check((await ask(e, '/key')).said.created_at === null, 'the key of the desktop app still works')
  await e.gone('[name=password]'); await e.tap(ROW); await e.sees({ in: '[role=dialog]', text: 'A többi készülékeden újra be kell majd lépned.' }); await fill(e, OLD, NEW); await e.gone('[name=password]')

  step('out and in'); if (phone) await e.tap({ in: '[role=dialog]', text: 'Kilépés' }); else { await e.escape(); await e.gone('[role=dialog]'); await e.tap({ text: 'Kilépés' }) }
  await e.tap({ in: '[role=dialog]', text: 'Kilépek' }); await e.sees('input[name=username]')
  await e.signIn(NAME, OLD); await e.sees({ text: 'A felhasználónév vagy a jelszó nem jó.' }); await e.signIn(NAME, NEW); await e.sees({ text: `Szia, ${NAME}!` })

  step('a personal link'); const v = await visit(sample.address, await invite('Vera', 'viewer'), phone, 'viewer'); v.expect('/api/session'); await v.tap('button'); await v.sees({ text: 'Szia, ' })
  await settings(v); check(!await v.run(`!!document.querySelector('[data-password]')`), 'a viewer without a password is offered the change')
}

const began = Date.now()
try {
  await ready
  await Promise.all(only.map(async size => {
    const at = Date.now()
    let sample
    try { sample = await hub(`password${size}`); await journey(sample, size); console.log(`  ✓ ${size} (${((Date.now() - at) / 1000).toFixed(0)} s)`) } catch (e) {
      fail(size, `${steps[size] ?? ''}: ${e.message}`)
      if (out) for (const { page, where } of pages.filter(p => p.address === sample?.address)) writeFileSync(join(out, `FAILED-${size}-${where.replaceAll(' ', '-')}.png`), await page.shot().catch(() => ''))
    }
  }))
  checkPages()
} catch (e) { fail('start', e.message) } finally { await stop() }
console.log(failures.length ? `FAILED: ${failures.length}` : `OK (${((Date.now() - began) / 1000).toFixed(0)} s)`)
process.exit(failures.length ? 1 : 0)
