// Every occupation of a person in the form of a phone, 390 × 844, with an invented person of three: the second is changed,
// a fourth added, the first removed, and the draft holds exactly that. Before it: one word changed loses nothing of the
// others, what another device of the same editor adds meanwhile is not overwritten, a wrong year and an entry without a
// name are refused, and nothing but the list is sent. Then a school, one plain occupation, and a viewer, who is offered nothing.
//
//   cd frontend && npm run build:hub && cd .. && node scripts/browser/hub_positions.mjs [--out <folder> for pictures]
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { hands } from './hub_hands.mjs'

const opt = name => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? undefined : process.argv[i + 1] }
const out = opt('out'), failures = []
if (out) mkdirSync(out, { recursive: true })
const fail = (where, what) => { failures.push(`${where}: ${what}`); console.log(`  ✗ ${where}: ${what}`) }
const { hub, visit, stop, checkPages, pages, ready } = hands({ fail, out })
const same = (is, want, what) => { if (JSON.stringify(is) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(is)} instead of ${JSON.stringify(want)}`) }
const ask = (h, path, method = 'GET', body) => h.run(`fetch('/api/member/tree').then(r => r.json()).then(t => fetch(${JSON.stringify(`/api${path}`)} + ${JSON.stringify(path.includes('?') ? '&' : '?')} + 'project=' + t.id, ${JSON.stringify({ method, ...body && { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } } })})).then(async r => ({ status: r.status, said: await r.json().catch(() => null) }))`)
const part = (kind, n, name) => `#edit-person [data-positions=${kind}] li:nth-child(${n}) input[name=${name}]`
const work = (n, name = 'occupation') => part('occupation', n, name)
const SAVE = { in: '[role=dialog]', text: 'A vázlatomba' }, MORE = { in: '[data-positions=occupation]', text: 'Még egy foglalkozás' }
const JOBS = [{ what: 'kádár', place: 'régi pince', date_from: '1900', date_to: '1910' }, { what: 'révész', place: 'déli part', date_from: '1911', date_to: '1920-05' }, { what: 'méhész', place: 'Mesefalva', date_from: '1921' }]
let step = 'start'

async function journey() {
  const sample = await hub('positions')
  step = 'an invented person with three'; const a = await visit(sample.address, '/', false, 'administrator'); a.expect('/api/session'); await a.signIn(sample.admin, sample.password); await a.sees({ text: 'Szia, ' })
  const made = await ask(a, '/persons', 'POST', { last_name: 'Próba', first_name: 'Soklaki', occupations: JOBS, educations: [{ what: 'hajóslevél', place: 'folyami iskola' }], religion: 'unitárius' })
  if (made.status >= 300) throw new Error(`no person: ${JSON.stringify(made)}`)
  const id = made.said.id, plain = (await ask(a, '/persons', 'POST', { last_name: 'Próba', first_name: 'Egyszerű', occupation: 'pék' })).said.id
  const life = async (h, of = id) => (await ask(h, '/persons')).said.find(p => p.id === of), jobs = async h => (await life(h)).occupations
  // The sample editor has a draft already; it goes before a page shows it.
  const json = { 'Content-Type': 'application/json', Origin: sample.address }, entered = await fetch(`${sample.address}/api/session`, { method: 'POST', body: JSON.stringify({ name: sample.editor, password: sample.password }), headers: json })
  const gone = await fetch(`${sample.address}/api/draft`, { method: 'DELETE', headers: { ...json, cookie: entered.headers.getSetCookie().map(c => c.split(';')[0]).join('; ') } }); if (!gone.ok) throw new Error(`the old draft stays: ${gone.status}`)
  const e = await visit(sample.address, '/', true, 'editor'); e.expect('/api/session'); await e.signIn(sample.editor, sample.password); await e.sees({ text: 'Szia, ' })
  const open = async (of = id) => { await e.go(`#/person/${of}?edit=${of}`); await e.sees('#edit-person') }
  // Suggestions lie over the fields under them until something else is touched.
  const aside = () => e.tap('[role=dialog] h2'), write = async (at, text) => { await e.type(at, text); await aside() }
  const saved = async () => { await aside(); await e.tap(SAVE); await e.gone('#edit-person') }
  // What the page sends, word for word.
  const listen = () => e.run(`(() => { const old = window.fetch; window.sent = []; window.fetch = (url, how) => { if (how?.method === 'PATCH') window.sent.push(how.body); return old(url, how) } })()`)
  await listen()
  const sent = () => e.run(`JSON.stringify(window.sent.splice(0))`).then(s => JSON.parse(s).map(b => JSON.parse(b)))

  step = 'one word, and nothing else is lost'; await open(); await e.see('three')
  await write(work(2), 'halász'); await saved()
  const second = [JOBS[0], { ...JOBS[1], what: 'halász' }, JOBS[2]]
  same(await sent(), [{ occupations: second }], 'sent'); same(await jobs(e), second, 'the draft'); same((await life(a)).occupations, JOBS, 'the live tree')
  same((await life(e)).educations, [{ what: 'hajóslevél', place: 'folyami iskola' }], 'the school')

  step = 'nothing changed'; await open(); await saved(); same(await sent(), [], 'sent')

  step = 'another device meanwhile'; await open(); await write(work(2), 'révész')
  await ask(e, `/persons/${id}`, 'PATCH', { occupations: [...second, { what: 'harangozó' }] }); await sent()
  await aside(); await e.tap(SAVE); await e.sees({ text: 'Közben megváltozott a fa.' }); same(await sent(), [], 'sent before it was looked at')
  same(await e.run(`document.querySelector(${JSON.stringify(work(4))}).value`), 'harangozó', 'the entry from elsewhere')
  await saved(); same(await jobs(e), [...JOBS, { what: 'harangozó' }], 'both changes')
  await ask(e, `/persons/${id}`, 'PATCH', { occupations: JOBS }); await e.reload(); await e.sees('main')
  await listen()

  step = 'refused'; await open(); await write(work(1, 'occupation_date_to'), 'tavaly'); await e.tap(MORE); await e.sees(work(4)); await aside(); await write(work(4, 'occupation_date_from'), '1930')
  await e.tap(SAVE); await e.sees({ in: '[role=dialog]', text: 'Így írd: 1911' }); await e.sees({ in: '[role=dialog]', text: 'Írd be, mi volt az, vagy hol.' }); await e.see('refused')
  same(await sent(), [], 'sent'); await e.tap({ in: '[role=dialog]', text: 'Mégse' }); await e.gone('#edit-person')

  step = 'the second changed, a fourth added, the first removed'; await open()
  await write(work(2), 'hajóács'); await write(work(2, 'occupation_place'), 'új műhely'); await write(work(2, 'occupation_date_to'), '1922. 6.')
  await e.tap(MORE); await write(work(4), 'molnár'); await write(work(4, 'occupation_date_from'), '1935')
  await e.tap(`#edit-person [data-positions=occupation] li:nth-child(1) button[aria-label^="Eltávolítás"]`); await e.gone(work(4)); await e.see('changed')
  const want = [{ what: 'hajóács', place: 'új műhely', date_from: '1911', date_to: '1922-06' }, JOBS[2], { what: 'molnár', date_from: '1935' }]
  await e.tap(SAVE); await e.gone('#edit-person'); same(await sent(), [{ occupations: want }], 'sent')
  const now = await life(e); same([now.occupations, now.occupation, now.religion, now.educations], [want, 'hajóács', 'unitárius', [{ what: 'hajóslevél', place: 'folyami iskola' }]], 'the draft')
  const changes = (await ask(e, '/draft/changes')).said.filter(c => c.kind === 'persons'); same(changes.map(c => [c.number, c.field, c.before, c.after]), [[id, 'occupation', JOBS, want]], 'the changes of the draft')
  same(await jobs(a), JOBS, 'the live tree')
  await e.until('the page does not show them', `['hajóács', 'méhész', 'molnár'].every(w => document.querySelector('main dl')?.innerText.includes(w)) && !document.querySelector('main dl').innerText.includes('kádár')`); await e.see('page')

  step = 'a school'; await open(); await write(part('education', 1, 'education_date_to'), '1899'); await saved(); same(await sent(), [{ educations: [{ what: 'hajóslevél', place: 'folyami iskola', date_to: '1899' }] }], 'sent'); same(await jobs(e), want, 'the occupations')

  step = 'one plain occupation'; await open(plain); await e.gone(part('education', 1, 'education_place')); await e.tap(part('education', 1, 'education')); await e.sees(part('education', 1, 'education_place')); await aside()
  await write(work(1, 'occupation_date_from'), '1950'); await saved(); same(await sent(), [{ occupations: [{ what: 'pék', date_from: '1950' }] }], 'sent')
  await open(plain); await e.tap(`#edit-person [data-positions=occupation] li:nth-child(1) button[aria-label^="Eltávolítás"]`); await e.tap(SAVE); await e.gone('#edit-person'); same([(await life(e, plain)).occupation, (await life(e, plain)).occupations], [null, []], 'none is left')

  step = 'in every style'
  for (const [look, mode] of [['base', 'dark'], ['album', 'light'], ['album', 'dark'], ['branches', 'light'], ['branches', 'dark']]) {
    await e.run(`localStorage.setItem('mnemosyne_look', '${look}'); localStorage.setItem('mnemosyne_mode', '${mode}')`); await e.reload(); await open(); await e.sees(work(3))
    await e.run(`document.querySelector('[data-positions=occupation]').scrollIntoView({ block: 'start' })`); await e.see(`${look}-${mode}`)
  }

  step = 'a viewer'; const v = await visit(sample.address, sample.viewerLink, true, 'viewer'); v.expect('/api/session')
  await v.until('the personal link opens nothing', `!!document.querySelector('button')`); if (!await v.run(`!!document.querySelector('nav')`)) await v.tap('button')
  await v.sees({ text: 'Szia, ' }); await v.go(`#/person/${id}?edit=${id}`); await v.sees({ text: 'Élete' }); await v.gone('#edit-person'); await v.gone('[data-positions]')
}

const began = Date.now()
try { await ready; await journey(); checkPages() } catch (e) {
  fail(step, e.message)
  if (out) for (const { page, where } of pages) writeFileSync(join(out, `FAILED-${where}.png`), await page.shot().catch(() => ''))
} finally { await stop() }
console.log(failures.length ? `FAILED: ${failures.length}` : `OK (${((Date.now() - began) / 1000).toFixed(0)} s)`)
process.exit(failures.length ? 1 : 0)
