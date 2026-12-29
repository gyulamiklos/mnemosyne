// An editor whose work goes live without a review, from the switch of the administrator to the history: they publish
// from the bar, say themselves what stays where the administrator has written too, and both are in the history and can
// be gone back from. Against a real hub with the invented family.
//
//   cd frontend && npm run build:hub && cd .. && node scripts/browser/hub_publish.mjs [--out <folder> for pictures] [--only phone,computer]
import { mkdirSync } from 'node:fs'
import { hands } from './hub_hands.mjs'

const opt = name => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? undefined : process.argv[i + 1] }
const out = opt('out'), only = opt('only')?.split(',') ?? ['phone', 'computer']
if (out) mkdirSync(out, { recursive: true })
const failures = [], fail = (where, what) => { failures.push(what); console.log(`  ✗ ${where}: ${what}`) }
const { hub, visit, stop, checkPages, ready } = hands({ fail, out })
const BAR = '[data-draft-bar]', DIALOG = '[role=dialog]', GO = { in: DIALOG, text: 'Közzéteszem' }
const check = (ok, what) => { if (!ok) throw new Error(what) }

async function whole(name, phone) {
  const sample = await hub(name)
  const enter = async (who, as) => { const h = await visit(sample.address, '/', phone, `${name}-${as}`); h.expect('401', '/api/draft/submit', '/api/draft/told');       // the draft that has just gone live is asked for once more
    await h.signIn(who, sample.password); await h.sees({ text: 'Szia, ' }); return h }
  const h = await enter(sample.editor, 'editor'), boss = await enter(sample.admin, 'administrator')
  const ask = (who, path, method = 'GET', body = null) => who.run(`(async () => { const a = await fetch('/api${path}', { method: '${method}', ...${body ? `{ body: ${JSON.stringify(JSON.stringify(body))}, headers: { 'Content-Type': 'application/json' } }` : '{}'} }); return a.status === 204 ? a.status : a.json() })()`)
  const people = await ask(boss, '/persons'), gabor = people.find(p => p.first_name === 'Gábor').id
  const occupation = async who => (await ask(who, '/persons')).find(p => p.id === gabor).occupation
  const write = async (who, value) => ask(who, `/persons/${gabor}?project=${(await ask(who, '/member/tree')).id}`, 'PATCH', { occupation: value })

  // The switch of a member.
  const id = (await ask(boss, '/admin/members')).accounts.find(a => a.name === sample.editor).id
  await boss.go(`#/members?member=${id}`)
  await boss.sees({ in: DIALOG, text: 'Amit beküld, azt előbb átnézi' }); await boss.see('switch-off')
  await boss.tap(`${DIALOG} [data-publishes]`)
  await boss.sees({ in: DIALOG, text: 'Amit közzétesz, azonnal bekerül a fába.' }); await boss.see('switch-on')

  // Both write the same field, the editor says what stays.
  await write(h, 'órásmester'); await write(boss, 'kőműves')
  await h.reload(); await h.go('#/home'); await h.sees({ in: BAR, text: 'Közzéteszem' }); await h.see('bar')
  await h.tap({ in: BAR, text: 'Közzéteszem' }); await h.sees({ in: DIALOG, text: 'Az enyém kerül be' }); await h.see('choice')
  check(await h.run(`[...document.querySelectorAll('${DIALOG} button')].find(b => b.textContent.trim() === 'Közzéteszem').disabled`), 'it can be published undecided')
  await h.tap({ in: DIALOG, text: 'Az enyém kerül be' }); await h.see('chosen'); await h.tap(GO)
  await h.sees({ text: 'Bekerült a fába.' }); await h.gone(BAR); await h.gone(DIALOG)
  check(await occupation(boss) === 'órásmester', 'it is not live')
  await h.go('#/draft'); await h.sees({ text: 'Korábbi változásaid' }); await h.see('draft')
  await write(h, 'ezermester'); await h.reload(); await h.tap({ in: 'main', text: 'Közzéteszem' }); await h.tap(GO); await h.sees({ text: 'A vázlatod üres.' })     // from the draft itself, with nothing to choose
  check(await occupation(boss) === 'ezermester', 'the second is not live')

  // The history has both by name, and the way back.
  await boss.go('#/history'); await boss.sees({ in: 'main', text: `Közzétette: ${sample.editor}` }); await boss.sees({ in: 'main', text: `Szerkesztette: ${sample.admin}` }); await boss.see('history')
  await boss.tap('[data-entry] [data-back]'); await boss.until('it does not say what goes', `document.querySelector('${DIALOG}')?.textContent.includes(${JSON.stringify(`Közzétette: ${sample.editor}`)})`); await boss.see('restore')
  await boss.tap({ in: DIALOG, text: 'Visszaállok' }); await boss.gone(DIALOG)
  check(await occupation(boss) === 'órásmester', 'the way back does not lead there')
}

let done = 0
await ready
await Promise.all(only.map(name => whole(name, name === 'phone').then(() => { done++ }, error => fail(name, error.message))))
checkPages()
await stop()
console.log(failures.length || done !== only.length ? `FAILED (${failures.length})` : 'OK')
process.exit(failures.length || done !== only.length ? 1 : 0)
