// Whether the review pages of the hub stand in the middle of a computer's screen: what is painted on the page
// has the same margin left and right at 1440 and 1920 px, the title begins where the page does and the
// buttons end where it ends. At 390 px nothing is cut off (cut_off.mjs).
//
//   cd frontend && npm run build:hub && cd .. && node scripts/hub_middle.mjs [--out <folder> for pictures] [--look album] [--mode dark]
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { measure as cutOff } from './cut_off.mjs'
import { hands } from './hub_hands.mjs'

const opt = name => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? undefined : process.argv[i + 1] }
const out = opt('out'), look = opt('look'), mode = opt('mode'), MOST = 2
if (out) mkdirSync(out, { recursive: true })
let failures = 0
const fail = (where, what) => { failures++; console.log(`  ✗ ${where}: ${what}`) }
const { hub, visit, stop, checkPages, ready } = hands({ fail })
const SIZES = [{ width: 1440, height: 900 }, { width: 1920, height: 1080 }, { width: 390, height: 844, mobile: true }]

/** From the first to the last pixel that shows something: letters, pictures, and boxes with a colour or an edge of their own. */
function edges() {
  const main = document.querySelector('main'), room = main.getBoundingClientRect(), from = room.left + main.clientLeft, to = from + main.clientWidth
  const clear = c => c === 'transparent' || /(,|\/) ?0\)$/.test(c)
  const painted = some => {
    let left = Infinity, right = -Infinity
    const add = r => { if (r.width > 1 && r.height > 1) { left = Math.min(left, r.left); right = Math.max(right, r.right) } }
    for (const e of some) {
      const style = getComputedStyle(e)
      if (style.visibility === 'hidden' || e.closest('.sr-only')) continue
      if (e.matches('img, svg, input, textarea, audio') || !clear(style.backgroundColor) || parseFloat(style.borderLeftWidth) && !clear(style.borderLeftColor)) add(e.getBoundingClientRect())
      for (const n of e.childNodes) if (n.nodeType === 3 && n.data.trim()) { const r = document.createRange(); r.selectNodeContents(n); for (const one of r.getClientRects()) add(one) }
    }
    return left < right ? { left: left - from, right: to - right } : null
  }
  // The bars of the page have its colour from edge to edge: what stands in them counts, not they.
  const bar = name => { const e = main.querySelector(name); return e && painted(e.querySelectorAll('*')) }
  return { page: painted([...main.querySelectorAll('*')].filter(e => !e.closest('header, footer'))), head: bar('header'), foot: bar('footer') }
}

async function look_at(h, hash, name, there) {
  await h.send('Emulation.setDeviceMetricsOverride', { ...SIZES[0], deviceScaleFactor: 1, mobile: false })
  await h.go('#/home'); await h.go(hash); await h.sees(there)
  for (const { mobile = false, ...size } of SIZES) {
    await h.send('Emulation.setDeviceMetricsOverride', { ...size, deviceScaleFactor: 1, mobile })
    await h.sees(there)
    await h.until(`${name}: the page goes on loading`, `!document.querySelector('main [aria-busy=true], main [role=status]')`)
    await h.page.idle(200); await h.run('document.fonts.ready.then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))')
    const where = `${name} ${size.width}`
    if (out) writeFileSync(join(out, `${name.replace(/\W+/g, '-')}-${size.width}.png`), await h.page.shot())
    if (mobile) { const { found, texts } = await h.run(`(${cutOff})('.tree-layer', '[data-excerpt]')`); if (!texts) fail(where, 'nothing is there'); for (const f of found) fail(where, f); continue }
    const { page, head, foot } = await h.run(`(${edges})()`)
    if (!page) { fail(where, 'nothing is there'); continue }
    const px = n => Math.round(n * 10) / 10
    console.log(`    ${where}: left ${px(page.left)}, right ${px(page.right)}`)
    if (Math.abs(page.left - page.right) > MOST) fail(where, `the margins differ by ${px(Math.abs(page.left - page.right))} px`)
    // What stands in the middle of an empty page is narrower than its column, so only the bars are compared with each other.
    if (Math.abs(head.left - (foot ?? head).left) > MOST) fail(where, `the title begins at ${px(head.left)}, the foot at ${px(foot.left)}`)
    if (head.left - page.left > MOST) fail(where, `the title begins at ${px(head.left)}, the page at ${px(page.left)}`)
    for (const [what, bar] of [['title', head], ['foot', foot]]) if (bar && Math.abs(bar.left - bar.right) > MOST) fail(where, `the bar of the ${what} has ${px(bar.left)} left and ${px(bar.right)} right`)
  }
}

async function enter(sample, who, name) {
  const h = await visit(sample.address, '/', false, name); h.expect('/api/session')
  await h.signIn(who, sample.password); await h.sees('#rail a[href="#/home"]')
  if (look || mode) { await h.run(`${look ? `localStorage.setItem('mnemosyne_look', '${look}');` : ''}${mode ? `localStorage.setItem('mnemosyne_mode', '${mode}')` : ''}`); await h.reload(); await h.sees('#rail a[href="#/home"]') }
  return h
}
const ask = async (h, path, method = 'GET', body = null) => {
  const { ok, status, said } = await h.run(`(async () => {
    const id = (await (await fetch('/api/member/tree')).json()).id, body = ${JSON.stringify(body && JSON.stringify(body))}
    const answer = await fetch('/api${path}?project=' + id, { method: '${method}', ...body ? { body, headers: { 'Content-Type': 'application/json' } } : {} })
    return { ok: answer.ok, status: answer.status, said: await answer.json().catch(() => null) }
  })()`)
  if (!ok) throw new Error(`${method} ${path}: ${status} ${JSON.stringify(said)}`)
  return said
}

try {
  await ready
  const sample = await hub('middle')
  // Each has a page of their own, so what does not wait for another goes on at the same time.
  const [editor, admin, second, viewer] = await Promise.all([enter(sample, sample.editor, 'editor'), enter(sample, sample.admin, 'administrator'), enter(sample, sample.admin, 'administrator again'), (async () => {
    const h = await visit(sample.address, sample.viewerLink, false, 'viewer'); h.expect('/api/session')
    await h.sees('button'); if (!await h.run(`!!document.querySelector('nav')`)) await h.tap('button'); await h.sees('nav'); return h
  })()])
  editor.expect('/api/draft/told')       // it asks once more for the draft that has just been decided
  const again = (...some) => Promise.all(some.map(async h => { await h.send('Emulation.setDeviceMetricsOverride', { ...SIZES[0], deviceScaleFactor: 1, mobile: false }); await h.go('#/home'); await h.reload(); await h.sees('#rail a[href="#/home"]') }))
  const people = await ask(admin, '/persons'), id = people.find(p => p.first_name === 'Gábor').id
  await Promise.all([
    look_at(editor, '#/draft', 'draft', '[data-change]'), look_at(admin, '#/history', 'history', '[data-entry]'), look_at(second, '#/members', 'members', 'main li'),
    ...[{ kind: 'story', text: 'Mindig volt nála egy darab lépes méz.' }, { kind: 'correction', field: 'occupation', seen: 'asztalos', value: 'kosárfonó', reason: 'Nagymama mesélte.' }]
      .map(said => ask(viewer, '/contributions', 'POST', { client_id: `middle-${said.kind}`.padEnd(16, '0'), person: id, ...said })),
  ])
  await ask(editor, `/persons/${people.find(p => p.first_name === 'Piroska').id}`, 'PATCH', { occupation: 'postamester' })
  await ask(editor, '/draft/submit', 'POST', { message: 'Gáborról és Piroskáról találtam új dolgokat a naplóban.' })
  await again(editor, admin, second)
  const waits = await ask(admin, '/review'), proposal = waits.items.find(i => i.what === 'proposal'), sent = waits.items.find(i => i.what === 'contribution')
  await Promise.all([
    look_at(editor, '#/draft', 'draft, submitted', '[data-state=submitted]'), look_at(second, `#/review/sent-${sent.id}`, 'sent', '[data-sent]'),
    (async () => { await look_at(admin, '#/review', 'review', '[data-proposal]'); await look_at(admin, `#/review/${proposal.id}`, 'proposal', '[data-change]') })(),
  ])

  const { version } = await ask(admin, `/review/${proposal.id}`)
  await ask(admin, `/review/${proposal.id}/decide`, 'POST', { version, rest: 'accept' })
  const now = await ask(admin, '/review')
  await ask(admin, '/review/contributions', 'POST', { decisions: now.items.filter(i => i.what === 'contribution').map(({ id, version }) => ({ id, version, decision: 'refuse' })) })
  await again(editor, admin, second)
  // The sample has decided something already, so a hub on which nothing ever was is told by the answers.
  await second.run(`void (window.asked = fetch, window.fetch = async (...of) => { const a = await asked(...of); return /\\/api\\/(history|review\\?state=decided)/.test(of[0]?.url ?? of[0]) ? Response.json({ ...await a.json(), items: [] }) : a })`)
  await Promise.all([
    (async () => { await look_at(admin, '#/review', 'review, all done', '[data-proposal]'); await look_at(admin, `#/review/${proposal.id}`, 'proposal, decided', '[data-change]') })(),
    (async () => { await look_at(second, '#/review', 'review, nothing ever', 'main a[href="#/history"]'); await look_at(second, '#/history', 'history, nothing ever', 'main header + *') })(),
    look_at(editor, '#/draft', 'draft, empty', '[data-decided]'),
  ])
  checkPages()
} catch (e) { fail('stopped', e.stack) } finally { await stop() }
console.log(failures ? `FAILED: ${failures}` : 'OK')
process.exit(failures ? 1 : 0)
