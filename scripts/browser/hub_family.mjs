// One code for the whole family from making it to withdrawing it, against a real hub with the invented
// family: somebody joins at once, looks, cannot send, is approved and sends; somebody else waits before
// the door until they are let in; one person and then the code are withdrawn; an invitation from the page
// of a person; and one's own name, as a viewer and as an editor. Everybody with fingers at 390 × 844, and
// again with a mouse at 1440 × 900.
//
//   cd frontend && npm run build:hub && cd .. && node scripts/browser/hub_family.mjs [--out <folder> for pictures] [--only 390,1440] [--look album] [--mode dark]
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
const inside = text => ({ in: '[role=dialog]', text }), main = text => ({ in: 'main', text }), SEARCH = 'input[type=search]'

async function journey(sample, size) {
  const step = what => { steps[size] = what }, phone = size === '390' && { width: 390, height: 844 }
  const ask = (h, path, method = 'GET', body = null) => h.run(`fetch(${JSON.stringify('/api' + path)}, { method: '${method}', ${body ? `body: ${JSON.stringify(JSON.stringify(body))}, headers: { 'Content-Type': 'application/json' }` : ''} }).then(async r => ({ status: r.status, said: await r.json().catch(() => null) }))`)
  const come = async (path, name) => {
    const h = await visit(sample.address, path, phone, name)
    if (look || mode) { await h.run(`localStorage.setItem('mnemosyne_look', ${JSON.stringify(look ?? '')}); localStorage.setItem('mnemosyne_mode', ${JSON.stringify(mode ?? 'light')})`); await h.reload() }
    return h
  }
  const signIn = async (who, name) => { const h = await come('/', name); h.expect('/api/session'); await h.signIn(who, sample.password); await h.sees({ text: 'Szia, ' }); return h }
  const a = await signIn(sample.admin, 'admin'), { people } = (await ask(a, '/tree')).said
  const members = async () => (await ask(a, '/admin/members')).said, seen = async () => { const m = await members(); return new Set([...m.accounts, ...m.viewers, ...m.newcomers, ...m.invitations].flatMap(x => [x.person_id, x.claims_id])) }
  const taken = await seen(), living = people.filter(p => !p.is_placeholder && p.birth_year > 1950 && !p.death_year && !p.death_date && !taken.has(p.id)), [mine, asked] = living
  check(mine && asked, 'the sample has too few living people')
  const toMembers = async () => { await a.go('#/home'); await a.go('#/members'); await a.sees({ in: 'main', text: 'Kód a családnak' }) }
  const SECRET = 'öt kedves lámpás'
  const settings = h => h.tap(phone ? 'header button[aria-label="Továbbiak"]' : { text: 'Megjelenés és nyelv' })

  /** The two choices, the link and the sheet of paper. */
  const code = async (entry, name) => {
    await toMembers(); await a.tap(main('Új kód')); await a.sees(inside('Hogyan jönnek be'))
    check(await a.run(`document.querySelector('[role=dialog] [data-warning]')?.textContent.includes('élő rokonokat')`), 'nothing says that living relatives are seen'); await a.see(`code-new-${name}`)
    if (entry) { await a.tap(inside(entry)); await a.until('the warning stays', `!document.querySelector('[data-warning]')`) }
    await a.type('[name=code]', ''); await a.tap(inside('Elkészítem a kódot')); await a.sees(inside('Írd be, minek hívod.')); await a.type('[name=code]', name)
    await a.tap(inside('Elkészítem a kódot')); await a.sees('[name=link]'); await a.sees('[role=dialog] img'); await a.see(`code-ready-${name}`)
    const link = await a.run(`document.querySelector('[name=link]').value`); check(link.startsWith(`${sample.address}/family#`), `the link is ${link}`)
    await a.run('window.print = () => { window.printed = true }'); await a.tap(inside('Kinyomtatom')); check(await a.run('window.printed'), 'nothing is printed')
    const pdf = Buffer.from((await a.send('Page.printToPDF', { preferCSSPageSize: true, paperWidth: 8.27, paperHeight: 11.69 })).data, 'base64')
    check((pdf.toString('latin1').match(/\/Type\s*\/Page\b/g) ?? []).length === 1, 'the paper is not one page'); if (out) writeFileSync(join(out, `paper-${size}.pdf`), pdf)
    const paper = await a.run(`document.querySelector('.paper').textContent`); check([link, 'A családfánk', 'kameráját'].every(w => paper.includes(w)) && !/Our family tree|camera/.test(paper) && !paper.includes(name), `the paper says ${paper}`)
    await a.tap(inside('Kész')); await a.gone('[role=dialog]'); await a.sees(main(name))
    return link.replace(sample.address, '')
  }
  const join_ = async (path, who, button) => {
    const h = await come(path, who); h.expect('/api/session'); await h.sees('input[name=again]'); await h.see('join')
    await h.tap({ text: button }); await h.sees({ text: 'Írd be a felhasználóneved.' }); await h.sees({ text: 'Válassz egy jelszót.' }); await h.type('[name=new-password]', 'rövid'); await h.tap({ text: button }); await h.sees({ text: 'Még 3 karakter kell.' })
    h.expect('/api/family/join', 'status of 409', 'status of 422'); await h.type('[name=new-password]', 'jelszo123'); await h.type('[name=again]', 'jelszo123'); await h.type('[name=username]', who); await h.tap({ text: button }); await h.sees({ text: 'Ezt túl könnyű kitalálni' })
    await h.type('[name=new-password]', SECRET); await h.type('[name=again]', SECRET); await h.type('[name=username]', sample.editor); await h.tap({ text: button }); await h.sees({ text: 'Ez a felhasználónév már foglalt.' }); await h.see('join-taken')
    await h.type('[name=username]', who); await h.tap({ text: button }); await h.gone('[name=again]')
    return h
  }
  const tells = (h, text) => h.until(`the page does not tell ${text}`, `document.querySelector('main').innerText.includes(${JSON.stringify(text)})`)
  const nav = h => h.run(`[...document.querySelectorAll('nav a')].map(e => e.getAttribute('href')).join(' ')`)

  step('a code for at once'); const first = await code(null, 'Nyári csoport')
  step('joining at once'); const nora = await join_(first, 'Nóra', 'Belépek')
  await nora.sees({ text: 'Ki vagy a családfában?' }); await nora.see('who-am-i')
  await nora.type(SEARCH, mine.first_name); await nora.sees(`[data-person="${mine.id}"]`); await nora.see('who-found'); await nora.tap(`[data-person="${mine.id}"]`); await nora.sees({ text: 'Ez én vagyok' }); await nora.see('who-sure')
  await nora.tap({ text: 'Ez én vagyok' }); await nora.sees({ text: 'Szia, ' }); await nora.sees('[data-newcomer]'); await nora.see('home')
  check((await ask(nora, '/session')).said.claims_id === mine.id, 'who they say they are is not kept')
  step('on another device'); const tablet = await come('/', 'Nóra-elsewhere'); tablet.expect('/api/session'); await tablet.signIn('nóra', SECRET); await tablet.sees({ text: 'Szia, ' }); await tablet.sees('[data-newcomer]')
  step('looking around'); for (const place of ['tree', 'people', 'photos', 'events']) { await nora.go(`#/${place}`); await nora.until(`${place} is empty`, `document.querySelectorAll('[data-person], [data-root], main img, main a, main button').length > 0`); await nora.see(place) }
  await nora.go(`#/person/${mine.id}`); await tells(nora, mine.last_name); await nora.see('person'); const photo = (await ask(nora, '/photos')).said.photos[0].id
  await nora.go(`#/photos?photo=${photo}&list=all`); await nora.sees('[role=dialog]'); await nora.see('photo'); await nora.back()
  step('sending is refused')
  if (phone) { await nora.go('#/home'); await settings(nora); await nora.sees('[role=dialog]'); await nora.see('menu'); }
  check(!/#\/(send|settle|members|review|draft|documents)/.test(await nav(nora)), `the navigation of a newcomer has ${await nav(nora)}`); if (phone) await nora.back()
  await nora.go('#/send'); await nora.sees({ text: 'Szia, ' }); check(!await nora.run(`!!document.querySelector('input[type=file]')`), 'a newcomer can choose photos'); nora.expect('/api/contributions')
  const story = async h => ask(h, `/contributions?project=${(await ask(h, '/photos')).said.tree}`, 'POST', { client_id: Math.random().toString(16).slice(2).padEnd(16, '0'), kind: 'story', person: mine.id, text: 'Minden nyáron itt fürödtünk.' })
  check((await story(nora)).status === 403, 'the hub takes something from a newcomer')

  step('approving'); await a.reload(); await a.go('#/home'); await a.sees({ text: 'Egy új tag vár' }); await a.see('home-waiting')
  if (phone) { await settings(a); await a.sees('[role=dialog]') }
  check(await a.run(`document.querySelector('nav a[href="#/members"]')?.textContent.trim().endsWith('1')`), 'the menu does not count who waits'); if (phone) { await a.see('menu-waiting'); await a.back() }
  await toMembers(); await a.sees('[data-newcomer]'); check(await a.run(`document.querySelector('[data-newcomer]').textContent.includes(${JSON.stringify(mine.last_name)})`), 'who they say they are is not beside them')
  check(await a.run(`document.querySelector('[data-newcomer]').getBoundingClientRect().top < document.querySelector('[data-code]').getBoundingClientRect().top`), 'who waits is not at the top');
  // At once, not at the next round: the two lists stand beside each other.
  await a.until('the code does not say who came with it', `document.querySelector('[data-code]').textContent.includes('Egy tag jött vele')`, 60); await a.see('members-waiting')
  await a.tap({ in: '[data-newcomer]', text: 'Jóváhagyom' }); await a.sees({ text: 'Nóra jóvá van hagyva.' }); await a.gone('[data-newcomer]')
  { const v = (await members()).viewers.find(m => m.name === 'Nóra'); check(v?.person_id === mine.id && v.sight === 'photos', `approved as ${JSON.stringify(v)}`) }
  step('sending'); await nora.reload(); await nora.go('#/home'); await nora.sees({ text: 'Szia, ' }); await nora.gone('[data-newcomer]'); check((await story(nora)).status === 201, 'somebody approved cannot send')
  await nora.go(`#/person/${mine.id}`); await nora.tap({ text: 'Tudok valamit' }).catch(async () => { await nora.go(`#/person/${mine.id}?give=person:${mine.id}`) }); await nora.sees('[role=dialog] textarea'); await nora.type('[role=dialog] textarea', 'A tóban tanult meg úszni.'); await nora.tap('[role=dialog] footer button:last-child'); await nora.gone('[role=dialog]')
  await a.until('what was sent does not wait for the review', `fetch('/api/review').then(r => r.json()).then(r => r.items.filter(i => i.author === 'Nóra').length === 2)`)
  await nora.go('#/send'); await nora.sees({ text: 'Fényképek kiválasztása' })

  step('a code for after approval'); const second = await code('Jóváhagyás után', 'Távoli rokonok')
  const bela = await join_(second, 'Béla', 'Kérem'); await bela.sees({ text: 'Egy kis türelmet, Béla' }); await bela.see('waiting')
  bela.expect('/api/tree', '/api/photos'); check((await ask(bela, '/tree')).status === 403, 'the tree is told before the approval'); await bela.go('#/tree'); await bela.sees({ text: 'Egy kis türelmet, Béla' })
  await toMembers(); await a.sees('[data-newcomer]'); await a.tap({ in: '[data-newcomer]', text: 'Részletek' }); await a.sees(inside('Semmit sem lát')); await a.see('newcomer')
  await a.tap(inside('Beengedem')); await a.sees({ text: 'Béla jóvá van hagyva.' })
  step('it goes on by itself'); await bela.go('#/home'); await bela.sees({ text: 'Szia, ' }); await bela.see('let-in'); await bela.sees({ text: 'Ki vagy a családfában?' })
  await bela.tap({ text: 'Ki vagy a családfában?' }); await bela.type(`[role=dialog] ${SEARCH}`, asked.first_name); await bela.sees('[role=dialog] [data-person]'); await bela.see('myself'); await bela.back()

  step('what they may see'); const { id } = (await members()).viewers.find(m => m.name === 'Béla')
  await toMembers(); await a.tap(`[data-member="${id}"]`); await a.sees('[role=dialog] [data-sight]'); await a.see('member'); await a.tap({ in: '[data-sight]', text: 'Családfa' }); await a.sees({ text: 'Mostantól ennyit lát.' }); await a.back()
  await bela.reload(); await bela.go('#/home'); await bela.sees({ text: 'Szia, ' }); check(!/#\/(photos|events|documents|connections)/.test(await nav(bela)), `the navigation still has ${await nav(bela)}`)
  // Every address there is, also those somebody was sent: no page ends in an error, and nothing is asked that the hub refuses.
  for (const place of [`person/${asked.id}`, 'tree', 'people', 'photos', 'events', 'documents', 'connections', 'send', 'members', 'review', `photos?photo=${photo}`]) { await bela.go(`#/${place}`); await bela.page.idle(200); check(!await bela.run(`document.body.innerText.includes('Valami nem sikerült')`), `${place} ends in an error`) }
  await bela.go(`#/person/${asked.id}`); await tells(bela, asked.last_name); await bela.see('person-tree-only')

  step('one\'s own name, a viewer')
  await nora.go('#/home'); await settings(nora); await nora.tap('[data-name]'); await nora.sees('[name=called]'); await nora.see('name')
  await nora.type('[role=dialog] [name=password]', SECRET)
  await nora.type('[name=called]', sample.admin); await nora.tap(inside('Mentés')); nora.expect('/api/session/name'); await nora.sees(inside('Ez a név nem használható')); await nora.see('name-taken')
  await nora.type('[name=called]', 'Nóri néni'); await nora.tap(inside('Mentés')); await nora.sees({ text: 'Mostantól így lépsz be: Nóri néni' }); check((await members()).viewers.some(m => m.name === 'Nóri néni'), 'the name is not another one')
  check((await ask(nora, '/tree')).said.people.find(p => p.id === mine.id).first_name === mine.first_name, 'the name in the tree has changed')
  step('one\'s own name, an editor'); const e = await signIn(sample.editor, 'editor'), other = await signIn(sample.editor, 'editor-elsewhere')
  await settings(e); await e.tap('[data-name]'); await e.sees(inside('Ezzel a névvel lépsz be')); await e.see('name'); e.expect('/api/session/name')
  await e.type('[name=called]', 'Péter bácsi'); await e.tap(inside('Mentés')); await e.sees(inside('Írd be a jelszavad.')); await e.type('[role=dialog] [name=password]', 'nem ez az'); await e.tap(inside('Mentés')); await e.sees(inside('A jelszó nem jó')); await e.see('name-wrong')
  await e.type('[role=dialog] [name=password]', sample.password); await e.tap(inside('Mentés')); await e.sees({ text: 'Mostantól így lépsz be: Péter bácsi' })
  other.expect('/api/'); check((await ask(other, '/session')).status === 401, 'another session is still open'); check((await ask(e, '/session')).said.name === 'Péter bácsi', 'this session is over')
  await other.reload(); await other.signIn('Péter bácsi', sample.password); await other.sees({ text: 'Szia, ' })

  step('an invitation from a person'); await a.go(`#/person/${asked.id}`); await a.tap('[data-access=invite]'); await a.sees('[name=invited]')
  check(await a.run(`document.querySelector('[name=invited]').value.includes(${JSON.stringify(asked.last_name)})`), 'the invitation does not have the name'); await a.see('invite')
  await a.tap(inside('Elkészítem a linket')); await a.sees('[name=link]'); await a.tap(inside('Kész')); await a.gone('[role=dialog]'); await a.gone('[data-access=invite]'); await a.sees('[data-access]'); await a.see('person-has-access')
  check((await members()).viewers.some(m => m.person_id === asked.id), 'they are invited as nobody')
  await a.go(`#/person/${mine.id}`); await a.sees('[data-access]'); check(!await a.run(`!!document.querySelector('[data-access=invite]')`), 'somebody who has access is offered an invitation'); await a.tap('[data-access]'); await a.sees(inside('Ki ő a fában')); await a.back()
  if (phone) { await a.go(`#/tree?sheet=${mine.id}`); await a.sees('.person-head'); await a.sees('.sheet [data-access]'); await a.see('sheet') }
  const dead = people.find(p => p.death_year && !taken.has(p.id)); await a.go(`#/person/${dead.id}`); await tells(a, dead.last_name); await a.page.idle(200); check(!await a.run(`!!document.querySelector('[data-access]')`), 'the dead are invited')

  step('a forgotten password'); await toMembers(); await a.tap(`[data-member="${id}"]`); await a.tap(inside('Új jelszó')); await a.sees(inside('Béla elfelejtette a jelszavát?')); await a.see('password-sure')
  await a.tap(inside('Elkészítem a linket')); await a.sees('[role=dialog] [name=link]'); await a.see('password-link'); const anew = await a.run(`document.querySelector('[name=link]').value`); await a.back()
  bela.expect('/api/', 'status of 40'); await bela.reload(); await bela.sees('input[name=username]'); await bela.signIn('Béla', SECRET); await bela.sees({ text: 'A felhasználónév vagy a jelszó nem jó' })
  await bela.send('Page.navigate', { url: anew }); await bela.tap({ text: 'Belépés' }); await bela.sees({ text: 'Válassz egy új jelszót' }); await bela.see('another-password')
  await bela.type('[name=new-password]', 'hat meleg takaró'); await bela.type('[name=again]', 'hat meleg takaró'); await bela.tap({ text: 'Mentés és belépés' }); await bela.gone('[name=again]'); await bela.sees({ text: 'Szia, ' })
  { const again = await come(anew.replace(sample.address, ''), 'used-link'); again.expect('/i/'); await again.sees({ text: 'Ez a link nem' }) }

  step('a code for editors'); await toMembers(); await a.tap(main('Új kód')); await a.tap(inside('Szerkeszthetik')); await a.gone(inside('Hogyan jönnek be'))
  check(await a.run(`document.querySelector('[role=dialog] [data-warning]')?.textContent.includes('jóváhagyásod nélkül')`), 'nothing says that they edit without a review'); await a.see('code-new-editors')
  await a.type('[name=code]', 'Szerkesztők'); await a.tap(inside('Elkészítem a kódot')); await a.sees('[name=link]'); await a.sees(inside('Aki megnyitja, felhasználónevet és jelszót választ, és azonnal szerkesztő lesz.')); await a.see('code-ready-editors')
  const third = (await a.run(`document.querySelector('[name=link]').value`)).replace(sample.address, ''); await a.tap(inside('Kész')); await a.gone('[role=dialog]')
  const edit = await join_(third, 'Edit', 'Belépek'); await edit.sees({ text: 'Ki vagy a családfában?' }); await edit.tap({ text: 'Majd később' }); await edit.sees({ text: 'Szia, ' }); await edit.see('editor-home')
  { const me = (await ask(edit, '/session')).said; check(me.role === 'editor' && me.publishes, `came in as ${JSON.stringify(me)}`) }
  await toMembers(); await a.tap(main('Szerkesztők')); await a.sees(inside('Edit')); await a.see('code-editors'); await a.back()

  step('one of them is out'); await toMembers(); await a.tap(`[data-member="${id}"]`); await a.tap(inside('Eltávolítom')); await a.sees(inside('Eltávolítod őt')); await a.tap({ in: '[role=dialog] .border-t', text: 'Eltávolítom' }); await a.sees({ text: 'Béla el van távolítva.' })
  bela.expect('/api/', 'status of 40'); await bela.reload(); await bela.sees('input[name=username]')
  await bela.send('Page.navigate', { url: 'about:blank' }); await bela.send('Page.navigate', { url: sample.address + second }); await bela.sees({ text: 'Ez a kód nem enged be' }); await bela.see('sent-away')
  step('the code is withdrawn'); await toMembers(); await a.see('members'); await a.tap(`[data-code="${(await ask(a, '/admin/codes')).said.find(c => c.name === 'Nyári csoport').id}"]`); await a.sees(inside('Nóri néni')); await a.see('code')
  await a.tap(inside('Visszavonom a kódot')); await a.sees(inside('Küldjem el azt az egy')); await a.see('code-sure'); await a.tap(inside('Visszavonom a kódot')); await a.sees({ text: 'A link vissza van vonva.' })
  const late = await come(first, 'late'); late.expect('/api/family/look'); await late.sees({ text: 'Ez a kód már nem érvényes' }); await late.see('dead')
  check((await ask(nora, '/session')).status === 200, 'who was in is out with the code')
  step('and everybody with it'); await toMembers(); await a.tap(main('Nyári csoport')); await a.tap(inside('Mindenkit elküldök')); await a.tap(inside('Mindenkit elküldök')); await a.sees({ text: 'Mindenki kikerült' })
  nora.expect('/api/', 'status of 40'); await nora.reload(); await nora.sees('input[name=username]'); check((await ask(nora, '/session')).status === 401, 'somebody who was sent away is still in')
}

const began = Date.now()
try {
  await ready
  await Promise.all(only.map(async size => {
    const at = Date.now(), sample = await hub(`family${size}`)
    try { await journey(sample, size); console.log(`  ✓ ${size} (${((Date.now() - at) / 1000).toFixed(0)} s)`) } catch (e) {
      fail(size, `${steps[size] ?? ''}: ${e.message}`)
      if (out) for (const { page, where } of pages.filter(p => p.address === sample.address)) writeFileSync(join(out, `FAILED-${size}-${where.replaceAll(' ', '-')}.png`), await page.shot().catch(() => ''))
    }
  }))
  await sleep(100)
  // The picture inside Chrome's own field for a day is part of its address: nobody is asked for it.
  for (const { page } of pages) for (const address of page.asked) if (address.startsWith('data:image/svg+xml;')) page.asked.delete(address)
  checkPages()
} catch (e) { fail('start', e.message) } finally { await stop() }
console.log(failures.length ? `FAILED: ${failures.length}` : `OK (${((Date.now() - began) / 1000).toFixed(0)} s)`)
process.exit(failures.length ? 1 : 0)
