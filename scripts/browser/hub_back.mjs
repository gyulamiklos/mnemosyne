// What somebody has begun to write is still there after Back and Forward, against a real hub with the
// invented family: the forms of the phone, and every kind of editor on a computer. And Back is held
// only for that: with nothing written, and once the editor is closed, it leads back as always.
//
//   cd frontend && npm run build:hub && cd .. && node scripts/browser/hub_back.mjs [picture.png]
import { writeFileSync } from 'node:fs'
import { sleep } from './chrome.mjs'
import { ask, check, roles } from './hub_desk_hands.mjs'
import { hands } from './hub_hands.mjs'

const failures = []
const fail = (where, what) => { failures.push(`${where}: ${what}`); console.log(`  ✗ ${where}: ${what}`) }
const { hub, visit, stop, checkPages, ready } = hands({ fail })
const { enter } = roles({ visit })
const step = {}

const has = (h, field, words) => h.run(`[...document.querySelectorAll(${JSON.stringify(field)})].some(e => e.value === ${JSON.stringify(words)})`)
const at = (h, hash) => h.until(`not at ${hash}`, `location.hash === ${JSON.stringify(hash)}`)
/** The button at the side of a mouse, as the browser hears it. */
const side = async (h, button) => { for (const type of ['mousePressed', 'mouseReleased']) await h.send('Input.dispatchMouseEvent', { type, x: 700, y: 450, button, clickCount: 1 }); await sleep(400) }

async function computer(sample) {
  const h = await enter(sample, 'editor'); h.expect('/api/')
  const [one, other] = (await ask(h, '/persons')).filter(p => p.first_name && !p.is_placeholder)
  /** From the list to somebody else and on to the page where something is written. */
  const come = async to => { await h.go('#/people'); await h.go(`#/person/${other.id}`); await h.sees('aside button'); await h.go(to) }
  async function kept(what, to, field, words) {
    step.computer = what
    await h.type(field, words)
    for (const [way, does] of [['Back', () => h.run('history.back()')], ['Back twice', () => h.run('history.go(-2)')], ['the mouse', () => side(h, 'back')], ['Forward', () => h.run('history.forward()')], ['the mouse forward', () => side(h, 'forward')]]) {
      await does(); await sleep(400)
      check(await has(h, field, words), `${way} loses the words`)
      await at(h, to)
    }
  }
  /** Once it is closed the way back is free, and leads one step. */
  const free = async () => { await sleep(200); await h.back(); await at(h, `#/person/${other.id}`) }
  if (process.argv[2]) h.shoot = async () => writeFileSync(process.argv[2], await h.page.shot())
  const discard = async () => { await h.tap({ in: '[role=dialog]', text: 'Mégse' }); await h.tap({ in: '[role=dialog]', text: 'Elvetem' }); await h.gone('[role=dialog]') }

  const person = `#/person/${one.id}`
  step.computer = 'nothing is written'
  await come(person); await h.tap({ in: 'aside', text: 'Szerkesztés' }); await h.sees('[role=dialog]'); await h.back(); await at(h, `#/person/${other.id}`); await h.gone('[role=dialog]')

  await come(person); await h.tap({ in: 'aside', text: 'Szerkesztés' }); await h.sees('[role=dialog]')
  await kept('the details of a person', person, '[role=dialog] input[placeholder]', 'Malmos'); await h.shoot?.(); await discard(); await free()

  await come(person); await h.tap({ in: 'aside', text: 'Megjegyzések' }); await h.tap({ in: 'aside', text: '+ Hozzáad' })
  await kept('a note', person, 'aside textarea', 'Hosszú történet a malomról.')
  await h.tap({ in: 'aside', text: 'Mentés' }); await h.gone('aside textarea'); await free()

  await come('#/documents'); await h.sees('main tbody tr'); await h.tap({ in: '.desk', text: 'Új' }); await h.tap({ in: '[role=dialog]', text: 'Új szöveges dokumentum' })
  await kept('a text', '#/documents', '.desk .fixed textarea', 'Hosszú történet a malomról.')
  await h.tap({ in: '.desk .fixed:has(textarea)', text: 'Mégse' }); await h.gone('.desk .fixed textarea'); await free()

  step.computer = 'the story of an event'
  const [event] = await ask(h, '/events')
  await come(`#/event/${event.id}`); await h.tap({ in: '.desk', text: '+ Hozzáadás' }); await h.sees('textarea')
  await kept('the story of an event', `#/event/${event.id}`, 'textarea', 'Esett az eső.')
}

async function phone(sample) {
  const h = await visit(sample.address, '/', { width: 390, height: 844 }, 'phone'); h.expect('/api/session')
  await h.signIn(sample.editor, sample.password); await h.sees({ text: 'Szia, ' })
  const [one] = (await ask(h, '/persons')).filter(p => p.first_name && !p.is_placeholder)
  step.phone = 'the form of a person'
  await h.go(`#/person/${one.id}`); await h.tap({ text: 'Szerkesztés' }); await h.type('input[name=nickname]', 'Malmos')
  await h.back(); await h.gone('#edit-person'); await h.run('history.forward()'); await h.sees('#edit-person')
  check(await has(h, 'input[name=nickname]', 'Malmos'), 'what was typed is gone')
  await h.tap({ in: '.sheet', text: 'Mégse' }); await h.gone('#edit-person')
  step.phone = 'the words to the administrator'
  await h.go('#/draft'); await h.tap({ text: 'Beküldöm' }); await h.type('textarea[name=message]', 'A malomról írtam.')
  await h.back(); await h.gone('textarea[name=message]'); await h.run('history.forward()'); await h.sees('textarea[name=message]')
  check(await has(h, 'textarea[name=message]', 'A malomról írtam.'), 'what was typed is gone')
}

let late
try {
  await ready
  const [first, second] = await Promise.all([hub('computer'), hub('phone')])
  late = setTimeout(async () => { console.log(`  ✗ hangs at: ${JSON.stringify(step)}`); await stop(); process.exit(1) }, 120_000)
  await Promise.all([['computer', computer, first], ['phone', phone, second]].map(([name, does, sample]) => does(sample).catch(e => fail(`${name}, ${step[name]}`, e.message))))
  checkPages()
} finally { clearTimeout(late); await stop() }
console.log(failures.length ? `${failures.length} problems` : 'Nothing is lost by going back.')
process.exit(failures.length ? 1 : 0)
