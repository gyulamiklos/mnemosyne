// A proposal from both sides, against a real hub with the invented family: points 3 to 5 and 7 of the
// end-to-end check in docs/specs/2026-12-24-shared-hub.md. With fingers at 390 × 844, and with the
// keyboard alone at 1440 × 900: there nothing is clicked, and what has the focus must be in sight.
//
//   cd frontend && npm run build:hub && cd .. && node scripts/browser/hub_review.mjs [--out <folder> for pictures] [--only 390,1440] [--look album] [--mode dark]
//
// A new event, a new person and deleting somebody are asked of the hub by the signed-in page itself; every
// such step stands in `behind`. The page on a computer that does most of it is tried by hub_desk.mjs.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { sleep } from './chrome.mjs'
import { hands } from './hub_hands.mjs'

const opt = name => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? undefined : process.argv[i + 1] }
const out = opt('out'), only = opt('only')?.split(',') ?? ['390', '1440'], look = opt('look'), mode = opt('mode')
if (out) mkdirSync(out, { recursive: true })
const failures = [], steps = {}
const fail = (where, what) => { failures.push(`${where}: ${what}`); console.log(`  ✗ ${where}: ${what}`) }
const { hub, visit, stop, checkPages, pages, ready } = hands({ fail, out })
const check = (ok, what) => { if (!ok) throw new Error(what) }

async function journey(sample, size) {
  const phone = size === '390', step = what => { steps[size] = what }
  /** The same for both: a finger, or Tab and Enter. */
  const act = (h, t) => phone ? h.tap(t) : h.enter(t), write = (h, t, words) => phone ? h.type(t, words) : h.write(t, words)
  const inside = text => ({ in: '[role=dialog]', text })
  async function enter(who, name) {
    const h = await visit(sample.address, '/', phone, name); h.expect('/api/session')
    await write(h, 'input[name=username]', who); await write(h, 'input[name=password]', sample.password); await act(h, { text: 'Belépek' }); await h.sees({ text: 'Szia, ' })
    if (look || mode) { await h.run(`${look ? `localStorage.setItem('mnemosyne_look', '${look}');` : ''}${mode ? `localStorage.setItem('mnemosyne_mode', '${mode}')` : ''}`); await h.reload(); await h.sees({ text: 'Szia, ' }) }
    return h
  }
  const behind = (h, path, method = 'GET', body = null, tree = true) => h.run(`(async () => {
    const id = ${tree} ? (await (await fetch('/api/member/tree')).json()).id : null
    const answer = await fetch('/api${path}' + (id ? '?project=' + id : ''), { method: '${method}', ...${body ? `{ body: ${JSON.stringify(JSON.stringify(body))}, headers: { 'Content-Type': 'application/json' } }` : '{}'} })
    return { status: answer.status, said: answer.status === 204 ? null : await answer.json().catch(() => null) }
  })()`)
  const place = (h, to) => phone ? h.go(`#/${to}`) : h.enter(`#rail a[href="#/${to}"]`)
  const occupation = async h => (await behind(h, '/persons', 'GET', null, false)).said.find(p => p.id === gabor)?.occupation ?? null

  const c = await enter(sample.editor, 'editor'), a = await enter(sample.admin, 'administrator')
  const people = (await behind(a, '/persons', 'GET', null, false)).said, gabor = people.find(p => p.first_name === 'Gábor').id
  const before = await occupation(a)

  step('3: a person, a photo and an event, in the browser')
  if (phone) { await c.go(`#/person/${gabor}`); await c.tap({ text: 'Szerkesztés' }) } else { await place(c, 'draft'); await c.enter({ in: `[data-group]`, text: 'Szerkesztés' }) }
  await write(c, 'input[name=occupation]', 'méhész'); await act(c, inside('A vázlatomba')); await c.gone('[role=dialog]')
  await place(c, 'send')
  await c.until('nothing to choose photos with', `!!document.querySelector('input[type=file]')`)
  await c.run(`(async () => { const x = document.createElement('canvas'); x.width = 1200; x.height = 800; const d = x.getContext('2d'); d.fillStyle = '#7a8f6a'; d.fillRect(0, 0, 1200, 800); d.fillStyle = '#d9c9a0'; d.fillRect(200, 300, 300, 260); d.fillRect(620, 260, 340, 300); const b = await new Promise(r => x.toBlob(r, 'image/jpeg')), f = new DataTransfer(); f.items.add(new File([b], 'kaptarak.jpg', { type: 'image/jpeg' })); const i = document.querySelector('input[type=file]'); i.files = f.files; i.dispatchEvent(new Event('change', { bubbles: true })) })()`)
  await act(c, { text: 'Kép küldése' }); await c.sees({ text: 'Még egy lépés van hátra' })
  const photo = (await behind(c, '/photos', 'GET', null, false)).said.photos.reduce((most, p) => Math.max(most, p.id), 0)
  const event = (await behind(c, '/events', 'POST', { title: 'Az első méz', date: '1931-07', place: 'Mesefalva', person_id: gabor })).said.id
  check((await behind(c, `/events/${event}/images`, 'POST', { image_id: photo })).status < 300, 'the photo does not come to the event')
  const hanna = (await behind(c, '/persons', 'POST', { last_name: 'Példaházy', first_name: 'Hajna', birth_year: 1938 })).said.id
  check((await behind(c, '/relations', 'POST', { type: 'parent', person_a_id: gabor, person_b_id: hanna })).status < 300, 'no relation')
  check((await behind(c, `/persons/${gabor}`, 'PATCH', { education: 'téves' })).status < 300, 'no second field')
  let gone = null
  for (const p of people.filter(p => p.first_name && p.id !== gabor)) if ((await behind(c, `/persons/${p.id}`, 'DELETE')).status < 300) { gone = p; break }
  check(gone, 'nobody can be deleted'); c.expect('/api/persons/')

  step('3: undone and submitted')
  await c.reload(); await place(c, 'draft'); await c.sees({ text: 'Az első méz' })
  const row = await c.run(`[...document.querySelectorAll('[data-change]')].find(e => e.textContent.includes('téves')).dataset.change`)
  await act(c, `[data-change="${row}"] [data-undo]:enabled`); await c.gone(`[data-change="${row}"]`)
  // A new person cannot be undone without what hangs on them: it is asked first.
  const nora = await c.run(`[...document.querySelectorAll('[data-change]')].find(e => e.querySelector('h3').textContent.startsWith('Személy') && e.textContent.includes('Hajna')).dataset.change`)
  await act(c, `[data-change="${nora}"] [data-undo]:enabled`); await c.sees({ text: 'Többet is visszavonsz?' }); await c.escape(); await c.gone('[role=dialog]')
  await c.see('draft', { shot: false })
  await act(c, { in: 'main', text: 'Beküldöm átnézésre' }); await write(c, '[role=dialog] textarea', 'Gáborról találtam új dolgokat a naplóban.'); await act(c, inside('Beküldöm átnézésre'))
  await c.sees('[data-state=submitted]'); await c.gone('[data-undo]')

  step('4: sent back with a message')
  await place(a, 'review')
  await a.sees({ text: 'Átnézésre vár' }); await a.see('list')
  const first = await a.run(`[...document.querySelectorAll('[data-proposal]')].find(e => e.textContent.includes('Mintavölgyi')).dataset.proposal`)
  await act(a, `[data-proposal="${first}"]`); await a.sees({ text: 'Az első méz' })
  const along = await a.run(`[...document.querySelectorAll('[data-change]')].find(e => e.textContent.includes('törlés'))?.textContent ?? ''`)
  check(/Vele együtt törlődik még \d+/.test(along), `the deletion does not say what goes along: ${along}`)
  check(await a.run(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Lezárom').disabled`), 'it can be finished undecided')
  await a.see('proposal')
  // Cancel gives up the words and the choice; the next time the sheet begins with returning.
  await act(a, { text: 'Nem így kérem' }); if (phone) await a.tap(inside('Elutasítom az egészet')); else { await a.reach('[role=dialog] input[type=radio]:checked'); await a.press('ArrowDown') }
  await write(a, '[role=dialog] textarea', 'Mégsem kell'); await a.sees(inside('Mindet elutasítom')); await act(a, inside('Mégse')); await a.gone('[role=dialog]')
  await act(a, { text: 'Nem így kérem' }); await a.sees(inside('Visszaküldés')); if (await a.run(`document.querySelector('[role=dialog] textarea').value`)) throw new Error('the words are there after Cancel'); await act(a, inside('Mégse')); await a.gone('[role=dialog]')
  await act(a, { text: 'Nem így kérem' }); await act(a, inside('Visszaküldés')); await a.sees({ text: 'Írd meg, mit kell javítani.' })
  await write(a, '[role=dialog] textarea', 'Mióta volt méhész?'); await act(a, inside('Visszaküldés')); await a.sees({ text: 'Visszaküldve' })

  step('4: the editor reads it and corrects it')
  await c.reload(); await c.until('the message is not there', `document.querySelector('[data-state=returned]')?.textContent.includes('Mióta volt méhész?')`); await c.sees('[data-undo]'); await c.see('returned')
  await act(c, { in: '[data-group]', text: 'Szerkesztés' }); await write(c, 'input[name=occupation]', 'méhész 1930-tól'); await act(c, inside('A vázlatomba')); await c.gone('[role=dialog]')

  step('5: meanwhile the administrator changes the same field')
  await a.go(`#/${phone ? `person/${gabor}` : 'home'}?edit=${gabor}`); await write(a, 'input[name=occupation]', 'tanító'); await act(a, inside('Mentés')); await a.gone('[role=dialog]')
  check(await occupation(a) === 'tanító', 'the administrator does not change the tree')
  await c.reload(); await c.sees({ text: 'Ezek közül egyet közben más is módosított' }); await act(c, { in: 'main', text: 'Újra beküldöm' }); await act(c, inside('Beküldöm átnézésre')); await c.sees('[data-state=submitted]')

  step('5: the conflict')
  await a.go('#/home'); await place(a, 'review'); await act(a, `[data-proposal="${first}"]`)
  await a.sees({ text: 'Ezt közben más is módosította' })
  const conflict = await a.run(`[...document.querySelectorAll('[data-change]')].find(e => e.textContent.includes('Ezt közben más is')).dataset.change`), at = `[data-change="${conflict}"]`
  const told = await a.run(`document.querySelector('${at}').textContent`)
  for (const what of [before ?? 'üres', 'tanító', 'méhész 1930-tól', `${sample.admin} írta`, `${sample.editor} írta`]) check(told.includes(what), `the conflict does not say “${what}”: ${told}`)
  const item = words => a.run(`[...document.querySelectorAll('[data-change]')].find(e => e.querySelector('h3').textContent.startsWith(${JSON.stringify(words)}) && e.closest('[data-group]').textContent.includes('Hajna')).dataset.change`)
  const person = await item('Személy')
  await act(a, `[data-change="${person}"] [data-no]`); await a.sees('[data-blocked]')
  check(await a.run(`document.querySelector('[data-blocked]').textContent.includes('Hajna') && !document.querySelector('[data-blocked] [data-yes]')`), 'what depends on a refused one is not marked')
  await act(a, { text: 'A többit elfogadom' }); await a.sees(inside('Ez törlődik')); check(await a.run(`document.querySelector('[role=dialog]').textContent.includes(${JSON.stringify(gone.first_name)})`), 'it does not say who is deleted')
  await act(a, inside('Elfogadom')); await a.sees({ text: 'Még 1 döntés' })
  check(await a.run(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Lezárom').disabled`), 'a conflict is decided silently')
  await a.run(`document.querySelector('${at}').scrollIntoView({ block: 'center' })`); await a.see('conflict')

  step('5: an old page decides nothing, and keeps what was clicked')
  await behind(a, `/persons/${gabor}`, 'PATCH', { nationality: 'mesefalvi' })
  await act(a, `${at} button:nth-of-type(3)`); await write(a, `${at} input`, 'tanító, 1930-tól méhész'); await act(a, { text: 'Lezárom' })
  a.expect('/decide'); await act(a, inside('Beviszem a fába')); await a.gone('[role=dialog]'); await a.sees({ text: 'Közben megváltozott valami' })
  await a.until('the focus is not at what is open again', `!!document.activeElement.closest('[data-open]')`)
  await a.sees({ text: 'Még 1 döntés' })
  const second = await a.run(`[...document.querySelectorAll('[data-change]')].find(e => e.textContent.includes('mesefalvi')).dataset.change`)
  await act(a, `[data-change="${second}"] [data-no]`); await a.sees({ text: 'Minden eldőlt' })
  await act(a, { text: 'Lezárom' }); await a.sees(inside('Ez törlődik')); await write(a, '[role=dialog] textarea', 'Köszönöm! Hajnát külön nézzük meg.'); await a.see('finish'); await act(a, inside('Beviszem a fába'))
  await a.sees({ text: 'Lezárva' }); await a.sees({ text: 'Részben elfogadva' })
  const live = (await behind(a, '/persons', 'GET', null, false)).said
  check(await occupation(a) === 'tanító, 1930-tól méhész', `the tree says ${await occupation(a)}`)
  check(!live.some(p => p.first_name === 'Hajna') && !live.some(p => p.id === gone.id), 'what was refused or deleted is there')

  step('the editor learns what became of it')
  await c.reload(); await c.sees({ text: 'A vázlatod üres.' }); await c.sees({ text: 'Részben elfogadva' }); check(await c.run(`document.body.textContent.includes('Hajnát külön nézzük meg')`), 'the message has not arrived')
  await act(c, { in: '[data-decided]', text: 'Mi volt benne' }); await c.sees({ text: 'Így került be: tanító, 1930-tól méhész' }); await c.see('decided', { shot: false })

  step('7: back to the state before')
  a.expect('/thumbnail')       // one still asked for with the tree that is gone after going back: that id means nobody any more
  await act(a, 'a[href="#/history"]'); await act(a, { in: '[data-entry]', text: 'Mi volt benne' }); await a.sees({ in: '[data-entry] ul', text: 'Foglalkozás' })
  await act(a, '[data-entry] [data-back]'); await a.sees(inside('Visszaállsz egy korábbi')); await a.see('restore'); await a.escape(); await a.gone('[role=dialog]')
  check(await occupation(a) === 'tanító, 1930-tól méhész', 'a question alone has changed the tree')
  await act(a, '[data-entry] [data-back]'); await act(a, inside('Visszaállok')); await a.sees({ text: 'A fa újra olyan' })
  check(await occupation(a) === 'tanító', `after going back the tree says ${await occupation(a)}`)
  check((await behind(a, '/persons', 'GET', null, false)).said.some(p => p.first_name === gone.first_name), 'whoever was deleted is not back')
  await a.sees({ text: 'Visszaállás ez elé: ' }); await a.see('history')
  await act(a, '[data-entry] [data-back]'); await act(a, inside('Visszaállok')); await a.until('going back cannot be undone', `document.querySelectorAll('[data-entry]').length > 5`)
  check(await occupation(a) === 'tanító, 1930-tól méhész', 'going back cannot be undone')

  step('what a viewer has sent')
  const v = await visit(sample.address, sample.viewerLink, phone, 'viewer'); v.expect('/api/session')
  await v.until('the personal link opens nothing', `!!document.querySelector('button')`); if (!await v.run(`!!document.querySelector('nav')`)) await act(v, 'button'); await v.sees({ text: 'Szia, ' })
  const say = async body => check((await behind(v, '/contributions', 'POST', { client_id: Math.random().toString(16).slice(2).padEnd(16, '0'), ...body })).status === 201, `not taken: ${JSON.stringify(body)}`)
  await say({ kind: 'story', person: gabor, text: 'Mindig volt nála egy darab lépes méz.' })
  await say({ kind: 'correction', person: gabor, field: 'occupation', seen: 'asztalos', value: 'kosárfonó', reason: 'Nagymama mesélte.' })
  let face = null
  for (const p of (await behind(v, '/photos', 'GET', null, false)).said.photos) { const one = (await behind(v, `/photos/${p.id}`, 'GET', null, false)).said; face = one.faces.find(f => !f.person); if (face) { await say({ kind: 'identify', photo: p.id, box: face.box, name: 'Piroska néni' }); break } }
  await a.go('#/home'); await place(a, 'review'); await a.sees({ text: 'Dorka' })
  await act(a, await a.run(`'[data-proposal="' + [...document.querySelectorAll('[data-proposal]')].find(e => e.textContent.includes('Dorka')).dataset.proposal + '"]'`))
  await a.sees({ text: 'Ez megváltozott, amióta látta' }); await act(a, { text: 'A többit elfogadom' })
  // Her photo is much like those that are in the tree: it goes nowhere without being chosen itself.
  await a.sees('[data-alike]'); check(!await a.run(`!!document.querySelector('[data-alike] [data-chosen]')`), 'a photo like one in the tree is accepted with the rest'); await act(a, '[data-alike] [data-yes]')
  const of = words => a.run(`'[data-sent="' + [...document.querySelectorAll('[data-sent]')].find(e => e.textContent.includes(${JSON.stringify(words)})).dataset.sent + '"]'`)
  if (face) {
    const who = await of('Piroska néni'); check(await a.run(`document.querySelector('${who} [data-yes]').disabled`), 'a name nobody has is accepted without choosing who it is')
    await write(a, `${who} input`, 'Piroska'); await act(a, `${who} [data-person]`); await act(a, `${who} [data-yes]`)
  } else fail(a.where, 'no face without a name in the sample')
  await a.run(`document.querySelector('main').scrollTop = 0`); await a.see('sent')
  await act(a, `${await of('kosárfonó')} [data-no]`); await a.sees({ text: 'Minden eldőlt' }); await act(a, { text: 'Beviszem a fába' }); await a.sees({ text: `${face ? 3 : 2} bekerült a fába.` })
  check(await occupation(a) === 'tanító, 1930-tól méhész', 'a refused correction is in the tree'); check(await a.run(`location.hash`) === '#/review', 'it does not lead back to the list')
  await a.sees({ text: 'Mindent átnéztél.' })

  step('a refused one is looked at once more')
  await act(a, await a.run(`'[data-proposal="' + [...document.querySelectorAll('[data-proposal]')].find(e => e.textContent.includes('Dorka') && e.textContent.includes('Elutasítva')).dataset.proposal + '"]'`))
  await act(a, { text: 'Mégis átnézem' }); await a.sees({ text: 'Újra átnézésre vár' }); await a.until('it does not wait again', `location.hash === '#/review' && [...document.querySelectorAll('[data-proposal]')].some(e => e.textContent.includes('Dorka') && !e.querySelector('.border'))`)

  step('refused as a whole, about somebody deleted in the meantime')
  await c.reload(); await c.until('the draft page is not there', `!!document.querySelector('main h1')`)
  let lone = null
  for (const p of people.filter(p => p.first_name && p.id !== gabor && p.id !== gone.id)) { const old = p.occupation; if ((await behind(c, `/persons/${p.id}`, 'PATCH', { occupation: 'molnár' })).status < 300) { if ((await behind(a, `/persons/${p.id}`, 'DELETE')).status < 300) { lone = p; break } await behind(c, `/persons/${p.id}`, 'PATCH', { occupation: old }) } }
  check(lone, 'nobody to delete'); a.expect('/api/persons/')
  await c.reload(); await place(c, 'draft'); await act(c, { in: 'main', text: 'Beküldöm átnézésre' }); await act(c, inside('Beküldöm átnézésre')); await c.sees('[data-state=submitted]')
  await a.go('#/home'); await place(a, 'review'); await act(a, await a.run(`(async () => { for (;;) { const e = [...document.querySelectorAll('[data-proposal]')].find(e => e.textContent.includes('Mintavölgyi') && e.textContent.includes('ütközés')); if (e) return '[data-proposal="' + e.dataset.proposal + '"]'; await new Promise(r => setTimeout(r, 50)) } })()`))
  await a.sees({ text: 'Ezt közben törölték a fából.' }); await a.sees({ text: 'Ezt közben törölték a fából. Törölte: ' + sample.admin }); await a.sees({ text: 'Maradjon törölve' })
  await act(a, { text: 'Nem így kérem' }); if (phone) await a.tap(inside('Elutasítom az egészet')); else { await a.reach('[role=dialog] input[type=radio]:checked'); await a.press('ArrowDown') }
  await act(a, inside('Mindet elutasítom')); await a.sees({ text: 'Lezárva, semmi nem került a fába.' })
  check(!(await behind(a, '/persons', 'GET', null, false)).said.some(p => p.id === lone.id), 'a refused one is in the tree')
  await c.reload(); await c.sees({ text: 'A vázlatod üres.' }); await c.sees({ in: '[data-decided]', text: 'Elutasítva' })
  // Neither of the others has a way in here.
  await c.reload(); await c.go('#/review'); await c.sees({ text: 'Szia, ' }); await c.go('#/history'); await c.sees({ text: 'Szia, ' })
}

const began = Date.now()
try {
  await ready
  await Promise.all(only.map(async size => {
    const at = Date.now(), sample = await hub(`review${size}`)
    try { await journey(sample, size); console.log(`  ✓ ${size} (${((Date.now() - at) / 1000).toFixed(0)} s)`) } catch (e) {
      fail(size, `${steps[size] ?? ''}: ${e.message}`)
      if (out) for (const { page, where } of pages.filter(p => p.where.endsWith(size))) writeFileSync(join(out, `FAILED-${where.replaceAll(' ', '-')}.png`), await page.shot().catch(() => ''))
    }
  }))
  await sleep(100); checkPages()
} catch (e) { fail('start', e.message) } finally { await stop() }
console.log(failures.length ? `FAILED: ${failures.length}` : `OK (${((Date.now() - began) / 1000).toFixed(0)} s)`)
process.exit(failures.length ? 1 : 0)
