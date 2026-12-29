// Pictures of the hub's first page and of what stands before it, on a phone: home of a viewer (what is on
// the screen, and all of the page) in every style, dark and light; signing in, an invitation, the link
// a viewer gets and the page of a gathering in Alap.
//
//   cd frontend && npm run build:hub && cd .. && node scripts/browser/hub_home.mjs --out <folder>
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { hands } from './hub_hands.mjs'

const out = process.argv[process.argv.indexOf('--out') + 1]
if (!process.argv.includes('--out') || !out) { console.error('--out <folder>'); process.exit(2) }
mkdirSync(out, { recursive: true })
const failures = [], fail = (where, what) => { failures.push(what); console.log(`  ✗ ${where}: ${what}`) }
const { hub, visit, stop, ready } = hands({ fail }), PHONE = { width: 390, height: 844 }

async function shot(h, name) {
  await h.page.idle(200)
  await h.until('a picture is missing', `[...document.images].every(i => i.complete && i.naturalWidth || i.loading === 'lazy' && i.getBoundingClientRect().top > innerHeight)`)
  const { data } = await h.send('Page.captureScreenshot', { format: 'jpeg', quality: 82 })
  writeFileSync(join(out, `${name}.jpg`), Buffer.from(data, 'base64'))
}
const size = (h, height) => h.send('Emulation.setDeviceMetricsOverride', { width: PHONE.width, height, deviceScaleFactor: 1.5, mobile: true })
const dress = async (h, look, mode) => { await h.run(`localStorage.setItem('mnemosyne_look', '${look}'); localStorage.setItem('mnemosyne_mode', '${mode}')`); await h.reload() }

try {
  await ready
  const sample = await hub('family')
  const home = async look => {
    const v = await visit(sample.address, sample.viewerLink, PHONE, `viewer ${look}`); await size(v, PHONE.height)
    await v.sees('button'); if (look === 'base') await shot(v, 'link')
    await v.tap('button'); await v.sees({ text: 'Újdonságok' })
    for (const mode of ['light', 'dark']) {
      await dress(v, look, mode); await v.sees({ text: 'Újdonságok' }); await shot(v, `home-${look}-${mode}`)
      await size(v, await v.run(`document.querySelector('main').scrollHeight + document.querySelector('nav').offsetHeight`)); await shot(v, `home-${look}-${mode}-whole`); await size(v, PHONE.height)
    }
  }
  const before = async (name, address, there) => {
    const h = await visit(sample.address, address, PHONE, name); await size(h, PHONE.height)
    if (name === 'guest') await h.tap('button')
    for (const mode of ['light', 'dark']) { await h.sees(there); await dress(h, 'base', mode); await h.sees(there); await shot(h, `${name}-${mode}`) }
  }
  const administrator = async () => {
    const a = await visit(sample.address, '/', PHONE, 'administrator'); await size(a, PHONE.height)
    await a.signIn(sample.admin, sample.password); await a.sees({ text: 'Újdonságok' }); await shot(a, 'home-administrator')
    const path = await a.run(`fetch('/api/admin/invitations', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Réka', role: 'editor', person_id: null }) }).then(r => r.json()).then(r => r.path)`)
    await before('invitation', path, 'input[name=again]')
  }
  // Every page has a browser of its own, so they do not wait for each other.
  await Promise.all([...['base', 'album', 'branches'].map(home), administrator(), before('signin', '/', 'input[name=username]'), before('guest', sample.eventLink, 'input[name=guest]')])
} catch (e) { fail('start', e.message) } finally { await stop() }
console.log(failures.length ? `FAILED: ${failures.length}` : 'OK')
process.exit(failures.length ? 1 : 0)
