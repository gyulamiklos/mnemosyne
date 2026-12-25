// Point 2 of the end-to-end check in docs/specs/2026-12-24-shared-hub.md, with two real desktop backends
// (scripts/hub_two_apps.py): A has filled the hub, B uploads a tree that overlaps, settles what is in
// question and submits it. With fingers at 390 × 844; at 1440 × 900 with the keyboard, and there B also
// uses the page of their own app, with a mouse.
//
//   cd frontend && npm run build && cd .. && node scripts/hub_upload.mjs [--out <folder> for pictures] [--look album] [--mode dark]
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { sleep } from './chrome.mjs'
import { hands, sendFrom } from './hub_hands.mjs'

const opt = name => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? undefined : process.argv[i + 1] }
const out = opt('out'), look = opt('look'), mode = opt('mode')
if (out) mkdirSync(out, { recursive: true })
const failures = [], steps = {}
const fail = (where, what) => { failures.push(`${where}: ${what}`); console.log(`  ✗ ${where}: ${what}`) }
const { hub, visit, stop, checkPages, pages, ready } = hands({ fail, out, script: 'hub_two_apps.py' })
const check = (ok, what) => { if (!ok) throw new Error(what) }
const inside = text => ({ in: '[role=dialog]', text })

/** B's app in the browser: the code, what to send, the review, and off it goes. */
async function clickThroughApp(sample, code) {
  const d = await visit(sample.app, '/', false, 'app')
  const shot = async name => { await d.page.idle(200); if (out) writeFileSync(join(out, `app-${name}.png`), await d.page.shot()) }
  await d.tap({ text: 'Családi hub' })
  // With the key of whoever sent before them the app is connected already.
  if (await d.run(`fetch('/api/hub/status').then(r => r.json()).then(s => s.configured)`)) await d.tap({ text: 'Kapcsolat' })
  await d.type('input[name=hub-code]', code); await d.tap({ text: 'Kapcsolódom' }); await d.sees({ text: 'Kapcsolódva ide' })
  await d.tap({ text: 'Haladó' }); await d.sees({ text: 'Megnyitom: Ág átvétele' })
  await d.until('the links and the inbox of a publisher can be opened', `['Megnyitom: Közzétett ág linkjei', 'Megnyitom: Beérkezett'].every(name => document.querySelector(\`button[aria-label="\${name}"]\`)?.disabled)`); await shot('main')
  await d.tap({ text: 'Küldés a hubra' }); await d.tap({ text: 'Csak egy részt' })
  await d.run(`(() => { const s = [...document.querySelectorAll('main select')].find(s => [...s.options].some(o => o.value === 'everyone')); s.value = 'everyone'; s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
  await d.until('nobody is counted', `[...document.querySelectorAll('main button')].some(b => b.textContent === 'Átnézem' && !b.disabled)`)
  await d.tap({ text: 'Átnézem' }); await d.sees({ text: 'Ez a saját feltöltésed lesz a hubon' }); await shot('review')
  await d.tap({ in: 'main', text: 'Küldés' }); await d.sees({ text: 'Elküldve. A hubon' }); await shot('sent')
  // The desktop app may ask for its fonts, the hub's page for nothing at all.
  for (const u of [...d.page.asked]) if (/^https:\/\/fonts\.(googleapis|gstatic)\.com\//.test(u)) d.page.asked.delete(u)
  check(await d.run(`document.querySelector('main a[target=_blank]').href`) === `${sample.address}/#/settle`, 'the link leads elsewhere')
}

async function journey(sample, size, inTurn) {
  const phone = size === '390', step = what => { steps[size] = what }
  const act = (h, t) => phone ? h.tap(t) : h.enter(t), write = (h, t, words) => phone ? h.type(t, words) : h.write(t, words)
  async function enter(who, name) {
    const h = await visit(sample.address, '/', phone, name); h.expect('/api/session')
    await write(h, 'input[name=username]', who); await write(h, 'input[name=password]', sample.password); await act(h, { text: 'Belépek' }); await h.sees({ text: 'Szia, ' })
    if (look || mode) { await h.run(`${look ? `localStorage.setItem('mnemosyne_look', '${look}');` : ''}${mode ? `localStorage.setItem('mnemosyne_mode', '${mode}')` : ''}`); await h.reload(); await h.sees({ text: 'Szia, ' }) }
    return h
  }
  const ask = (h, path, method = 'GET', body = null) => h.run(`(async () => { const a = await fetch('/api${path}', { method: '${method}', ...${body ? `{ body: ${JSON.stringify(JSON.stringify(body))}, headers: { 'Content-Type': 'application/json' } }` : '{}'} }); return { status: a.status, said: a.status === 204 ? null : await a.json().catch(() => null) } })()`)
  const people = async h => (await ask(h, '/persons')).said, called = (all, first) => all.filter(p => p.first_name === first)
  const b = await enter(sample.editors[size], 'editor'), before = await people(b)

  step('a code for the app')
  await b.go('#/settle'); await b.sees({ text: 'Nincs rendezésre váró feltöltés' }); await b.see('nothing')
  await act(b, { text: 'Kódot kérek' }); await b.sees('input[name=app-code]'); await b.see('code')
  const code = await b.run(`document.querySelector('input[name=app-code]').value`), key = await b.run(`document.querySelector('input[name=app-key]').value`)
  await b.reload(); await b.sees({ text: 'Új kódot kérek' }); check(!await b.run(`[${JSON.stringify(code)}, ${JSON.stringify(key)}].some(s => document.body.innerHTML.includes(s))`), 'the code is shown again')

  step('the app sends')
  await inTurn(() => phone ? sendFrom(sample, key) : clickThroughApp(sample, code))
  await b.sees('[data-question]')      // the page finds it by itself
  await b.go('#/home'); await b.sees({ in: 'main', text: 'A feltöltés rendezése' }); await b.see('home')
  await act(b, 'main a[href="#/settle"]'); await b.sees('[data-question]'); await b.see('questions')
  check(!(await b.run('document.body.innerHTML')).includes(sample.secret), 'something private has arrived')

  step('unsettled cannot be submitted')
  check(await b.run(`[...document.querySelectorAll('button')].find(e => e.textContent === 'Beküldöm átnézésre').disabled`), 'it can be sent on with open questions')
  b.expect('/api/upload/take'); check((await ask(b, '/upload/take', 'POST', { submit: true })).status === 409, 'the hub takes it with open questions')
  check((await people(b)).length === before.length, 'the tree has changed already')

  step('the questions')
  const question = async (kind, words = '') => {
    const found = `[...document.querySelectorAll('[data-question][data-kind=${kind}]:not([data-answered])')].find(e => e.textContent.includes(${JSON.stringify(words)}))`
    await b.until(`no question ${kind} ${words}`, `!!${found}`)
    return `[data-question="${await b.run(`${found}.dataset.question`)}"]`
  }
  const answered = at => b.sees(`${at}[data-answered]`)
  const picture = async (at, name) => { await b.run(`document.querySelector('${at}').scrollIntoView({ block: 'center' })`); await b.see(name) }
  // The same man, written with an accent: only suggested, and one because B says so.
  const otto = await question('same', 'Ottó'); await picture(otto, 'same')
  await act(b, `${otto} [data-answer=two]`); await answered(otto); await act(b, `${otto} button`); await b.gone(`${otto}[data-answered]`)
  await act(b, `${otto} [data-answer=same]`); await answered(otto)
  const jonas = await question('same', 'Jónás'); await act(b, `${jonas} [data-answer=two]`); await answered(jonas)
  check(!await b.run(`[...document.querySelectorAll('[data-kind=same]')].some(e => e.getAttribute('aria-label').includes('Emil'))`), 'a namesake born thirty years later is suggested')
  const clara = await question('differs', '1911'); await picture(clara, 'differs'); await act(b, `${clara} [data-answer=upload]`); await answered(clara)
  const loop = await question('loop'); await picture(loop, 'loop'); await act(b, { in: loop, text: 'Round Peter a szülő' }); await answered(loop)
  const nora = await question('alone', 'Nora'); await picture(nora, 'alone')
  await write(b, `${nora} input`, 'Clara'); await b.sees(`${nora} [data-person]`)
  check(/19\d\d/.test(await b.run(`document.querySelector('${nora} [data-person]').textContent`)), 'a name alone in the list'); await picture(nora, 'alone-picking')
  await act(b, `${nora} [data-person]`); await answered(nora); await b.sees({ in: nora, text: 'Sample Clara gyermeke' })
  const victor = await question('impossible', 'Victor'); await picture(victor, 'impossible')
  await write(b, `${victor} input[name=date]`, '1932 tavasza'); await act(b, { in: victor, text: 'Kijavítom' }); await b.sees({ in: victor, text: 'Így írd: 1911' })
  await write(b, `${victor} input[name=date]`, '1982. 3. 4.'); await act(b, { in: victor, text: 'Kijavítom' }); await answered(victor)
  // Whatever else is asked follows from the answers.
  for (let i = 0; await b.run(`!!document.querySelector('[data-question]:not([data-answered])')`); i++) {
    check(i < 12, 'the questions do not end')
    const { id, kind } = await b.run(`(({ question: id, kind }) => ({ id, kind }))(document.querySelector('[data-question]:not([data-answered])').dataset)`), at = `[data-question="${id}"]`
    await act(b, `${at} [data-answer${{ differs: '=here', alone: '=skip', impossible: '=empty', same: '=two' }[kind] ?? ''}]`); await answered(at)
  }
  await b.sees({ text: 'Minden kérdésre válaszoltál.' }); await b.see('settled')
  await b.reload(); await b.sees({ text: 'Minden kérdésre válaszoltál.' })      // the hub keeps the answers

  step('submitted')
  await act(b, { in: 'footer', text: 'Beküldöm átnézésre' }); await write(b, '[role=dialog] textarea', 'Az én ágam, a méhészekkel.'); await b.see('submit'); await act(b, inside('Beküldöm átnézésre'))
  await b.sees('[data-state=submitted]'); await b.see('submitted')
  const now = await people(b)
  check(called(now, 'Emil').length === called(before, 'Emil').length + 1, 'two people of one name have become one')
  check(called(now, 'Otto').length + called(now, 'Ottó').length === 1, 'the same man is there twice')
  check(called(now, 'Jónás').length === 1 && called(now, 'Jonas').length === called(before, 'Jonas').length, 'two people have become one')
  check(before.every(p => now.some(q => q.id === p.id)), 'somebody of the tree is gone')

  step('the administrator gets it')
  const a = await enter(sample.admin, 'administrator')
  check((await people(a)).length === before.length, 'it is live without a review')
  await a.go('#/review'); const proposal = `[...document.querySelectorAll('[data-proposal]')].find(e => e.textContent.includes(${JSON.stringify(sample.editors[size])}))`
  await a.until('no proposal of theirs', `!!${proposal}`); await act(a, `[data-proposal="${await a.run(`${proposal}.dataset.proposal`)}"]`)
  await a.sees('[data-change]'); await a.until('the message has not arrived', `document.querySelector('main').textContent.includes('Az én ágam, a méhészekkel.')`); await a.see('review')
}

const began = Date.now()
try {
  await ready
  const sample = await hub('two')
  // There is one app: it signs in with one key after the other.
  let turn = Promise.resolve()
  const inTurn = work => { const mine = turn.then(work); turn = mine.catch(() => {}); return mine }
  await Promise.all(['390', '1440'].map(async size => {
    try { await journey(sample, size, inTurn); console.log(`  ✓ ${size}`) } catch (e) {
      fail(size, `${steps[size] ?? ''}: ${e.message}`)
      if (out) for (const { page, where } of pages.filter(p => p.where.endsWith(size))) writeFileSync(join(out, `FAILED-${where.replaceAll(' ', '-')}.png`), await page.shot().catch(() => ''))
    }
  }))
  await sleep(100); checkPages()
} catch (e) { fail('start', e.message) } finally { await stop() }
console.log(failures.length ? `FAILED: ${failures.length}` : `OK (${((Date.now() - began) / 1000).toFixed(0)} s)`)
process.exit(failures.length ? 1 : 0)
