// The editor of a person as somebody uses it, from the panel beside the tree. What it stored is read
// back from the server after every save. It writes into the project, so the app has to run on a copy
// of the invented family (scripts/sample_archive.py), never on a real project.
//
//   node scripts/browser/person_editor.mjs --url http://127.0.0.1:5173 [--out <folder> for pictures in every style] [--only fill,cancel]
import { api, check, drawn, runAll, same, sleep, tab, WINDOW } from './editor_hands.mjs'

const FACTS = ['birth', 'christening', 'death', 'burial'], EDIT = '.person-panel header button'
const group = name => `${WINDOW} [role=group]:has(> div > h3[data-is="${name}"])`
const HEADS = { Név: 'name', Születés: 'birth', Keresztelő: 'christening', Halál: 'death', Temetés: 'burial', Munka: 'work', Tanulás: 'school', 'Vallás és állampolgárság': 'belonging' }
const person = async id => (await api('/persons')).find(p => p.id === id)
const cited = async id => (await api(`/persons/${id}/citations`)).map(c => [c.fact, c.source_title, c.detail]).sort()
const writes = h => [...h.page.called].filter(c => !/^(GET|HEAD|OPTIONS) /.test(c)).map(c => c.replace(/ .*?\/api/, ' '))

/** Somebody of this flow and this run alone: the flows go side by side, and the people of an earlier run are still there. */
const RUN = Date.now() % 1e6
const make = fields => api('/persons', 'POST', { name: 'Próba', last_name: 'Próba', ...fields })
const show = async (h, p) => {
  await h.run(`localStorage.setItem('mnemosyne_tree_tour', '1')`)
  await h.click(tab('genealogy')); await h.click({ text: 'Személyek listája' }).catch(() => {})
  await h.type('input[type=search], input[placeholder*="Keres"]', p.first_name); await h.click(`[data-person] button, [data-person]`); await h.sees('.person-panel')
}
const opened = async h => {
  await h.run(`[...document.querySelectorAll('${EDIT}')].find(b => b.textContent.trim() === 'Szerkesztés').setAttribute('data-edit', '')`)
  await h.click('[data-edit]'); await h.sees(WINDOW)
  await h.run(`(() => { const names = ${JSON.stringify(HEADS)}; for (const e of document.querySelectorAll('${WINDOW} h3')) e.dataset.is = names[e.textContent] ?? '' })()`)
}
const begin = async (h, fields) => { const p = await make({ ...fields, first_name: `${fields.first_name} ${RUN}` }); await h.page.send('Page.reload'); await sleep(300); await show(h, p); await opened(h); h.page.called.clear(); return p }
const TEXT = { first_name: 'input[name=first_name]', last_name: 'input[name=last_name]', middle_name: 'input[name=middle_name]', nickname: 'input[name=nickname]' }
const place = fact => `${group(fact)} [autocomplete=off]`, year = fact => `${group(fact)} input[type=number]`
const vocab = start => `${WINDOW} input[placeholder^="${start}"]`
const source = async (h, fact, title, documents) => {
  await h.click(`${group(fact)} .cite button`); await h.sees(`${group(fact)} [data-cite-rows]`)
  if (documents) await h.click({ text: 'Dokumentumok' })
  await h.type(`${group(fact)} .cite input[type=search]`, title); await h.until('the source is found', `document.querySelectorAll('${group(fact)} [data-cite-rows] button').length === 1`)
  await h.click(`${group(fact)} [data-cite-rows] button`)
}

const FLOWS = {
  /** Everything that can be edited, in one go and with one request for the person. */
  async fill(h) {
    const book = await api('/sources', 'POST', { title: `Próbakönyv ${RUN}`, source_type: 'register' })
    const p = await begin(h, { first_name: 'Kitöltő' })
    const want = { title: 'Dr.', last_name: 'Teszt', middle_name: 'Ágost', nickname: 'Töltő', sex: 'M', occupation: 'révész', education: 'hajósiskola', religion: 'unitárius', nationality: 'svéd', cause_of_death: 'aggkor' }
    for (const key of ['last_name', 'middle_name', 'nickname']) await h.type(`${WINDOW} ${TEXT[key]}`, want[key])
    await h.type(vocab('pl. dr.'), want.title); await h.click({ text: 'Férfi' })
    for (const [i, fact] of FACTS.entries()) {
      Object.assign(want, { [`${fact}_date`]: `19${i}1-0${i + 2}-1${i}`, [`${fact}_place`]: `Példafalva ${i}`, [`${fact}_year`]: 1901 + 10 * i })
      await h.type(year(fact), `19${i}1`); await h.choose(`${group(fact)} select[aria-label*="hónap"]`, `0${i + 2}`); await h.choose(`${group(fact)} select[aria-label^="— nap"]`, `1${i}`)
      await h.type(place(fact), want[`${fact}_place`])
      await source(h, fact, book.title)
    }
    await h.type(vocab('pl. szívinfarktus'), want.cause_of_death); await h.type(vocab('pl. tanár'), want.occupation); await h.type(vocab('pl. egyetem'), want.education)
    await h.type(vocab('pl. katolikus'), want.religion); await h.type(vocab('pl. magyar'), want.nationality)
    await source(h, 'work', book.title); await h.type(`${group('birth')} .cite input`, '12. oldal'); await h.see('filled')
    same(writes(h), [], 'written before Save')
    await h.save()
    const now = await person(p.id); same(Object.fromEntries(Object.keys(want).map(k => [k, now[k]])), want, 'the person'); same(now.name, `Dr. Teszt Kitöltő ${RUN} Ágost`, 'the name')
    same(await cited(p.id), [...FACTS, 'occupation'].map(f => [f, book.title, f === 'birth' ? '12. oldal' : null]).sort(), 'the sources')
    same(writes(h).filter(w => w.startsWith('PATCH')).length, 1, 'requests for the person')
    await h.until('the panel shows it', `document.querySelector('.person-panel').textContent.includes('révész')`)
  },
  /** Several occupations and schools: added, put in another order, taken off, and only the list that changed is sent. */
  async lists(h) {
    const p = await begin(h, { first_name: 'Soklaki', occupation: 'kádár' }), entry = (kind, n) => `${WINDOW} li[data-position="${kind}"]:nth-child(${n})`
    const part = (kind, n, i) => `${entry(kind, n)} > div:first-child > div:nth-child(${i}) input`
    await h.type(part('occupation', 1, 2), 'régi pince'); await h.type(part('occupation', 1, 3), '1900'); await h.type(part('occupation', 1, 4), '1910')
    await h.click({ text: 'Még egy foglalkozás' }); await h.click(`${group('work')} h3`); await h.type(part('occupation', 2, 3), '1911'); await h.click({ text: 'Mentés' })
    await h.sees({ text: 'Írd be, mi volt az, vagy hol.' }); same(writes(h), [], 'years alone')
    await h.type(part('occupation', 2, 1), 'révész'); await h.click({ text: 'Még egy foglalkozás' }); await h.type(part('occupation', 3, 1), 'méhész')
    await h.type(part('education', 1, 2), 'falusi iskola'); await h.click({ text: 'Még egy iskola' }); await h.type(part('education', 2, 1), 'hajóslevél'); await h.see('several')
    await h.save(); same(writes(h), [`PATCH /persons/${p.id}`], 'one request')
    const cooper = { what: 'kádár', place: 'régi pince', date_from: '1900', date_to: '1910' }, ferry = { what: 'révész', date_from: '1911' }, bees = { what: 'méhész' }
    let now = await person(p.id); same([now.occupations, now.educations, now.occupation, now.education], [[cooper, ferry, bees], [{ place: 'falusi iskola' }, { what: 'hajóslevél' }], 'kádár', 'falusi iskola'], 'the lists')
    await h.until('the panel shows them', `(t => ['kádár', 'régi pince, 1900 – 1910', '1911 –', 'méhész', 'hajóslevél'].every(s => t.includes(s)))(document.querySelector('.person-panel').textContent)`)
    await opened(h); h.page.called.clear(); await h.save(); same(writes(h), [], 'a save without a change')
    await opened(h); await h.click(`${entry('occupation', 2)} button[aria-label="Előrébb"]`); await h.click(`${entry('occupation', 3)} button[aria-label="Eltávolítás"]`); await h.save()
    now = await person(p.id); same([now.occupations, now.occupation, now.educations.length], [[ferry, cooper], 'révész', 2], 'the order')
    await opened(h); for (const _ of [1, 2]) await h.click(`${entry('education', 1)} button[aria-label="Eltávolítás"]`).catch(() => h.type(part('education', 1, 1), ''))
    await h.save(); now = await person(p.id); same([now.educations, now.education, now.occupations.length], [[], null, 2], 'no school')
  },
  /** Save without a change sends nothing; one change sends that one, and a year alone stays a year. */
  async untouched(h) {
    const p = await begin(h, { first_name: 'Érintetlen', birth_year: 1900, death_date: '1950-02', occupation: 'kádár', religion: '' }), before = await person(p.id)
    await h.click(vocab('pl. tanár')); await h.save(); same(writes(h), [], 'a save without a change'); same(await person(p.id), before, 'the person')
    await opened(h); await h.type(vocab('pl. tanár'), 'bognár'); await h.save()
    same(writes(h), [`PATCH /persons/${p.id}`], 'one change'); same(await person(p.id), { ...before, occupation: 'bognár', occupations: [{ what: 'bognár' }] }, 'only that field')
    // Typed and typed back is not a change either.
    await opened(h); h.page.called.clear(); await h.type(vocab('pl. tanár'), 'más'); await h.type(vocab('pl. tanár'), 'bognár'); await h.save(); same(writes(h), [], 'typed back')
  },
  /** An emptied field is empty afterwards, and a year has four digits. */
  async empty(h) {
    const p = await begin(h, { first_name: 'Ürítő', nickname: 'Üres', sex: 'F', birth_date: '1900-03-04', birth_place: 'Példafalva', religion: 'unitárius' })
    await h.type(year('birth'), '19'); await h.click({ text: 'Mentés' }); await h.sees({ text: 'Az évszámot négy számjeggyel írd.' }); await h.see('wrong-year'); same(writes(h), [], 'a wrong year')
    await h.type(year('birth'), ''); await h.type(place('birth'), ''); await h.type(`${WINDOW} ${TEXT.nickname}`, ''); await h.type(vocab('pl. katolikus'), ''); await h.click({ text: 'Nem ismert' }); await h.save()
    const now = await person(p.id); same([now.birth_date, now.birth_year, now.birth_place, now.nickname, now.religion, now.sex], [null, null, null, null, null, null], 'the emptied fields')
  },
  /** Cancel, Esc and a click on the tree ask first, and what is discarded was never written. */
  async cancel(h) {
    const book = await api('/sources', 'POST', { title: `Másik próbakönyv ${RUN}` })
    const p = await begin(h, { first_name: 'Elvető', occupation: 'kádár' }); await api(`/persons/${p.id}/citations`, 'POST', { source_id: book.id, fact: 'birth' })
    await h.escape(); await h.gone(WINDOW)                                   // nothing changed, nothing asked
    await h.page.send('Page.reload'); await sleep(300); await show(h, p); await opened(h); h.page.called.clear()
    const before = await person(p.id), document = (await api('/documents')).find(d => d.title)
    await h.click(`${group('birth')} .cite button`); await h.click(`${group('birth')} button[aria-label="Hivatkozás eltávolítása"]`)
    await source(h, 'death', document.title, true); await h.type(vocab('pl. tanár'), 'pék')
    const asked = async () => { await h.sees({ text: 'Nem mentetted a módosításokat.' }); await h.see('unsaved'); await h.click({ text: 'Folytatom' }); await h.sees({ text: 'Mentés' }) }
    await h.escape(); await asked(); await h.click({ text: 'Mégse' }); await asked()
    for (const type of ['mousePressed', 'mouseReleased']) await h.page.send('Input.dispatchMouseEvent', { type, x: 300, y: 500, button: 'left', clickCount: 1 })
    await asked(); await h.press('k', 75, 2); same(await h.count(WINDOW), 1, 'the search stays shut')
    await h.click({ text: 'Mégse' }); await h.click({ text: 'Elvetem' }); await h.gone(WINDOW)
    same(writes(h), [], 'discarded'); same(await person(p.id), before, 'the person'); same((await cited(p.id)).length, 1, 'the sources')
    // The same again, and kept this time: a document becomes a source only now.
    await opened(h); await h.click(`${group('birth')} .cite button`); await h.click(`${group('birth')} button[aria-label="Hivatkozás eltávolítása"]`); await source(h, 'death', document.title, true); await h.save()
    same((await cited(p.id)).map(c => c[0]), ['death'], 'the sources afterwards')
  },
  /** The connection breaks after the person was stored: the next Save finishes, and nothing is there twice. */
  async broken(h) {
    const book = await api('/sources', 'POST', { title: `Harmadik próbakönyv ${RUN}` }), p = await begin(h, { first_name: 'Megszakadó' })
    await h.type(vocab('pl. tanár'), 'pék'); await source(h, 'birth', book.title); await source(h, 'death', book.title)
    h.meant = /citations|ERR_BLOCKED/; await h.page.send('Network.setBlockedURLs', { urls: ['*/citations'] }); await h.click({ text: 'Mentés' }); await h.sees(`${WINDOW} [role=alert]`); await h.see('failed')
    same((await person(p.id)).occupation, 'pék', 'what did arrive'); await h.page.send('Network.setBlockedURLs', { urls: [] }); h.page.called.clear(); await h.save()
    same(writes(h).filter(w => w.startsWith('PATCH')), [], 'the person is not sent again'); same((await cited(p.id)).map(c => c[0]), ['birth', 'death'], 'each source once')
  },
  /** Beside the editor, where a person is read, a source is written at once; that of a marriage is there for both. */
  async reading(h) {
    const book = await api('/sources', 'POST', { title: `Negyedik próbakönyv ${RUN}` }), other = await make({ first_name: `Házastárs ${RUN}` }), p = await make({ first_name: `Olvasott ${RUN}`, birth_year: 1900 })
    await api('/relations', 'POST', { type: 'spouse', person_a_id: p.id, person_b_id: other.id }); await h.page.send('Page.reload'); await sleep(300); await show(h, p)
    const BIRTH = '.person-panel section .cite', MARRIAGE = '.person-panel .border-l .cite', cite = async (at, page) => {
      await h.type(`${at} input[type=search]`, book.title); await h.click(`${at} [data-cite-rows] button`)
      await h.type(`${at} input`, page); await h.click(`${at} button:not([aria-label]):not([data-cited])`)
    }
    await h.click('.person-panel .cite button'); await cite(BIRTH, '3. oldal'); await h.sees({ text: 'o. 3. oldal' }); same(await cited(p.id), [['birth', book.title, '3. oldal']], 'the source of the birth')
    await h.click('.person-panel .cite button[aria-label="Hivatkozás eltávolítása"]'); await h.gone({ text: 'o. 3. oldal' }); same(await cited(p.id), [], 'taken off'); await h.click('.person-panel .cite button[aria-label="Bezárás"]')
    await h.click({ text: '+ házassági adatok' }); await h.click(`${MARRIAGE} button`); await cite(MARRIAGE, '4. oldal'); await h.sees({ text: 'o. 4. oldal' })
    same([await cited(p.id), await cited(other.id)], Array(2).fill([['marriage', book.title, '4. oldal']]), 'the source of the marriage, for both')
  },
}

const picture = name => async h => {
  const p = (await api('/persons')).find(p => p.first_name === 'Gábor' && p.last_name === 'Példaházy')
  await api(`/persons/${p.id}`, 'PATCH', { occupations: [{ what: 'asztalosmester', place: 'Példafalva, saját műhely', date_from: '1931', date_to: '1949-03' }, { what: 'gyári munkás', place: 'bútorgyár', date_from: '1949-04-01' }, { what: 'harangozó' }],
    educations: [{ what: 'elemi', place: 'falusi iskola', date_from: '1911', date_to: '1917' }, { what: 'ipariskola' }] })
  await h.page.send('Page.reload'); await sleep(300); await show(h, p); await sleep(400); await h.see(`${name}-panel`)
  await opened(h); await drawn(h); await h.see(name)
  await h.run(`document.querySelector('${group('work')}').scrollIntoView()`); await sleep(200); await drawn(h); await h.see(`${name}-work`)
}

await runAll(FLOWS, picture)
