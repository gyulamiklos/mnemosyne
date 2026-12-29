// Whether every page and sheet of the hub fits a phone: each role opens all it has, at 390 and 360 px
// and in both languages, and nothing may reach beyond the screen or be cut off (cut_off.mjs), nor have
// another size or weight than the few a phone has (text_scale.mjs).
//
//   cd frontend && npm run build:hub && cd .. && node scripts/browser/hub_fits.mjs [--out <folder> for pictures] [--only door,viewer,guest,newcomer,editor,administrator,upload]
//
// A screen or a sheet that is in frontend/src/hub/route.ts and that nobody has opened here is a fault too.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { sleep } from './chrome.mjs'
import { measure } from './cut_off.mjs'
import { hands, sendFrom } from './hub_hands.mjs'
import { measure as scale } from './text_scale.mjs'

const opt = name => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? undefined : process.argv[i + 1] }
const PARTS = ['door', 'viewer', 'guest', 'newcomer', 'editor', 'administrator', 'upload'], out = opt('out'), only = opt('only')?.split(',') ?? PARTS
if (out) mkdirSync(out, { recursive: true })
const failures = new Set(), steps = new Map(), opened = new Set(), files = mkdtempSync(join(tmpdir(), 'hub-fits-'))
const fail = (where, what) => { const line = `${where}: ${what}`; if (!failures.has(line)) { failures.add(line); console.log(`  ✗ ${line}`) } }
const family = hands({ fail, out }), apps = only.includes('upload') ? hands({ fail, out, script: 'hub_two_apps.py' }) : null
const check = (ok, what) => { if (!ok) throw new Error(what) }
const WIDTHS = [{ width: 390, height: 844 }, { width: 360, height: 740 }], LANGS = ['hu', 'en']
const SUBMIT = 'button[type=submit]', LAST = '[role=dialog] footer button:last-child'

/** What goes on beyond its edge on purpose. Nothing else is let off. */
const PANS = [
  '.tree-layer',      // the tree: it is moved with a finger
  '.photo-track',     // the photos beside the one that is seen
  '.strip',           // the film under a photo, and the faces on it: a finger pulls them along
]

/** What ends below on purpose. Under its first buttons a half open sheet goes on under the edge: a finger pulls it up, and then it is
 *  looked at whole. `data-excerpt` is the beginning of a text of which the rest is one tap away. At the side both have to fit. */
const PULLS = '.sheet:not([data-full]) article > :first-child ~ *, [data-excerpt]'

let looks = 0
/** Both widths of what is on the screen now. */
async function look(h, name) {
  await h.until(`${name}: the page goes on loading`, `!document.querySelector('[aria-busy=true]') && ![...document.querySelectorAll('[role=status][aria-label]')].some(e => e.closest('[inert]') == null && e.getClientRects().length)`, 300)
  await h.page.idle(100)
  for (const size of WIDTHS) {
    await h.send('Emulation.setDeviceMetricsOverride', { ...size, deviceScaleFactor: 1, mobile: true })
    await h.run('document.fonts.ready.then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))')
    const { found, texts } = await h.run(`(${measure})(${JSON.stringify(PANS.join())}, ${JSON.stringify(PULLS)})`)
    looks++
    const where = `${h.role} ${size.width} ${h.lang}, ${name}`
    if (!texts) fail(where, 'nothing is there')
    for (const f of [...found, ...await h.run(`(${scale})()`)]) fail(where, f)
    if (out) writeFileSync(join(out, `${h.role}-${h.lang}-${size.width}-${name.replace(/[^\w-]+/g, '-')}.png`), await h.page.shot())
  }
}
/** An address of the hub: that very page and sheet has to be there, and not another one in its place. */
async function open(h, hash, name = hash) {
  steps.set(`${h.role} ${h.lang}`, name)
  await h.go(hash)
  const [path, query] = hash.slice(2).split('?'), screen = path.split('/')[0], over = [...new URLSearchParams(query).keys()].filter(k => k !== 'list')
  await h.until(`${name} does not open`, `${screen === 'home' ? '' : `document.title.includes(' – ') && `}${over.length ? `!!document.querySelector('[role=dialog]')` : `!document.querySelector('[role=dialog]')`}`)
  opened.add(screen); over.forEach(o => opened.add(o))
}
async function see(h, hash, name) { await open(h, hash, name); await look(h, name ?? hash.slice(2)) }

const api = (h, path, method = 'GET', body = null, tree = false) => h.run(`(async () => {
  const id = ${tree} ? (await (await fetch('/api/member/tree')).json()).id : null
  const answer = await fetch('/api${path}' + (id ? '?project=' + id : ''), { method: '${method}', ...${body ? `{ body: ${JSON.stringify(JSON.stringify(body))}, headers: { 'Content-Type': 'application/json' } }` : '{}'} })
  if (!answer.ok) throw new Error('${method} ${path}: ' + answer.status + ' ' + await answer.text())
  return answer.status === 204 ? null : answer.json() })()`)

/** Somebody at two phones, one in each language. What is done on `h.hu` is done once for both. */
async function enter({ visit }, address, role, how, name = role) {
  const [hu, en] = await Promise.all(LANGS.map(async lang => {
    const h = await visit(address, how.link ?? how.path ?? '/', WIDTHS[0], `${name} ${lang}`, lang)
    Object.assign(h, { role: name, lang }); h.expect('/api/session')
    if (how.link) { await look(h, 'link'); await h.tap('button') } else if (how.name) { await h.type('input[name=username]', how.name); await h.type('input[name=password]', how.password); await h.tap(SUBMIT) }
    await h.sees(how.first ?? 'nav a[href="#/home"]')
    return h
  }))
  return { hu, en }
}
const inBoth = (both, does) => Promise.all([both.hu, both.en].map(does))
const again = both => inBoth(both, async h => { await h.go('#/home'); await h.reload(); await h.sees('nav a') })

async function drawn(h, name, hue) {
  const base64 = await h.run(`(() => { const c = document.createElement('canvas'); c.width = 1200; c.height = 800; const g = c.getContext('2d'); g.fillStyle = 'hsl(${hue} 40% 60%)'; g.fillRect(0, 0, 1200, 800); g.fillStyle = 'hsl(${hue + 120} 40% 35%)'; g.beginPath(); g.arc(${300 + hue * 2}, 500, 260, 0, 7); g.fill(); return c.toDataURL('image/jpeg', 0.9).split(',')[1] })()`)
  const path = join(files, `${name}.jpg`); writeFileSync(path, Buffer.from(base64, 'base64')); return path
}
let hue = 0
/** Everything between choosing photos and the thanks, one of them no photo, with a connection that is cut. */
async function sending(h) {
  const n = h.lang, made = [await drawn(h, `${h.role}-${n}-1`, hue += 23), await drawn(h, `${h.role}-${n}-a-photograph-with-a-rather-long-name-2`, hue += 23)], bad = join(files, `${h.role}-${n}-text.jpg`)
  writeFileSync(bad, `this is no photo, ${h.role} ${n}`)
  const { root } = await h.send('DOM.getDocument'), { nodeId } = await h.send('DOM.querySelector', { nodeId: root.nodeId, selector: 'input[type=file]' })
  // Photos the phone does not hand over: alone, then beside others in three narrow columns.
  await h.run('void (window.reads = Blob.prototype.stream, Blob.prototype.stream = () => new ReadableStream({ start: c => c.error(new DOMException("", "NotReadableError")) }))')
  await h.send('DOM.setFileInputFiles', { nodeId, files: [bad] }); await h.sees('[data-sending=failed]'); await look(h, 'send, unread')
  await h.send('DOM.setFileInputFiles', { nodeId, files: Array.from({ length: 5 }, (_, i) => { const path = join(files, `${h.role}-${n}-unread-${i}.jpg`); writeFileSync(path, 'x'.repeat(i + 1)); return path }) })
  await h.run('void (Blob.prototype.stream = window.reads)'); await h.send('DOM.setFileInputFiles', { nodeId, files: [made[0]] })
  await h.until('not all seven are there', `document.querySelectorAll('[data-sending]').length === 7 && !!document.querySelector('[data-sending=chosen] img')`); await look(h, 'send, some unread')
  for (let left = 7; left; left--) await h.run(`document.querySelector('[data-sending] button').click()`)
  await h.gone('[data-sending]')
  await h.send('DOM.setFileInputFiles', { nodeId, files: [...made, bad] }); await h.until('the chosen photos have no pictures', `document.querySelectorAll('[data-sending] img').length === 2`)
  await look(h, 'send, chosen')
  const net = offline => h.send('Network.emulateNetworkConditions', { offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1 })
  h.expect('ERR_INTERNET_DISCONNECTED', 'ERR_NETWORK_CHANGED', 'status of 415')
  await net(true); await h.tap('main footer button'); await h.sees('[data-sending=retrying]'); await look(h, 'send, cut'); await net(false)
  // “Again” in the foot: at once, and not when the page tries by itself.
  if (await h.run(`!!document.querySelector('[data-sending=retrying]')`)) await h.tap('main footer button').catch(() => {})
  await h.until('it is not sent', `document.querySelectorAll('[data-sending=sent]').length === 2 && !!document.querySelector('[data-sending=failed]')`, 600)
  await look(h, 'send, one failed')
  await h.tap('[data-sending=failed] button'); await h.until('no thanks', `document.querySelectorAll('[data-sending]').length === 2 && !!document.querySelector('main h1')`); await look(h, 'send, done')
  await h.tap('main footer button:last-child'); await h.gone('[data-sending]')
}

/** A face on a photo that nobody has a name for. */
async function stranger(h) {
  for (const { id } of (await api(h, '/photos')).photos) { const face = (await api(h, `/photos/${id}`)).faces.find(f => !f.person); if (face) return { photo: id, face: face.id, box: face.box } }
  throw new Error('the sample has no unknown face')
}

// ── What every member has ───────────────────────────────────────────────────────────────────
/** On two pairs of phones at once: one looks at the pages, the other at what lies over them. */
async function everywhere(both, more, me) {
  const h = both.hu, { people } = await api(h, '/tree'), { photos } = await api(h, '/photos'), { events } = await api(h, '/timeline')
  const named = people.filter(p => !p.is_placeholder), called = first => named.find(p => p.first_name === first).id
  const longest = [...named].sort((a, b) => `${b.last_name} ${b.first_name}`.length - `${a.last_name} ${a.first_name}`.length)[0].id
  const some = [...new Set([me, called('Gábor'), called('Piroska'), longest, ...people.filter(p => p.is_placeholder).slice(0, 1).map(p => p.id)])]
  const unknown = await stranger(h); let text = null, many = null
  for (const id of some) { const { documents = [] } = await api(h, `/people/${id}`); text ??= documents.find(d => d.type === 'text') }
  for (const { id } of photos.slice(0, 40)) { const { faces } = await api(h, `/photos/${id}`); if (!many || faces.length > many.faces) many = { id, faces: faces.length } }
  check(text, 'the sample has no text')
  both.at = { me, people: named, events, unknown, photo: many.id }
  const pages = async h => {
    for (const place of ['home', 'tree', 'people', 'photos', 'events', 'documents', 'connections']) await see(h, `#/${place}`)
    for (const id of some) await see(h, `#/person/${id}`)
    for (const { id } of [...events].sort((a, b) => (b.title ?? '').length - (a.title ?? '').length).slice(0, 5)) await see(h, `#/event/${id}`)
    h.expect('/api/people/999999', '/api/timeline/999999', '/api/photos/999999')
    await see(h, '#/person/999999'); await see(h, '#/event/999999')
    await see(h, '#/send'); await sending(h)
    // Without a connection: the bar, and a page that could not be loaded.
    h.expect('ERR_INTERNET_DISCONNECTED')
    await open(h, '#/home'); await h.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }); await sleep(200); await look(h, 'home, offline')
    await open(h, `#/person/${named.find(p => !some.includes(p.id)).id}`); await h.sees('main [role=alert], main button'); await look(h, 'person, offline')
    await h.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 })
  }
  const over = async h => {
    await open(h, `#/tree/${longest}`); await h.sees('.print[data-root]'); await look(h, 'tree, of another one')
    await h.tap('.tree-tools > div:nth-child(2) > button'); await sleep(300); await look(h, 'tree, all of it')
    for (const id of [me, longest]) {
      await open(h, '#/tree')
      await open(h, `#/tree?sheet=${id}`); await h.sees('.person-head'); await look(h, `tree, sheet ${id}`)
      await h.tap('.sheet-pull button[aria-expanded=false]'); await h.sees('.sheet[data-full]'); await look(h, `tree, sheet ${id} pulled up`)
    }
    for (const place of ['home', 'tree']) {
      await see(h, `#/${place}?search=1`); await h.type('.sheet input[type=search]', 'peldahazy'); await h.sees('.sheet [data-person]'); await sleep(400); await look(h, `${place}, search found`)
      await h.type('.sheet input[type=search]', 'nobodyofthisname'); await h.gone('.sheet [data-person]'); await sleep(400); await look(h, `${place}, search found nobody`)
    }
    await open(h, '#/people'); await h.type('main input[type=search]', 'nobodyofthisname'); await h.gone('main [data-person]'); await look(h, 'people, nobody')
    await see(h, `#/photos?photo=${many.id}`)
    const names = '[role=dialog] button[aria-pressed]'
    await h.tap(names); await look(h, 'photo, names')
    await see(h, `#/photos?photo=${photos[0].id}`); await see(h, `#/photos?photo=${photos.at(-1).id}`)
    await see(h, `#/person/${me}?text=${text.id}:${encodeURIComponent(text.title)}`, 'person, text')
    await see(h, `#/photos?photo=${unknown.photo}&who=${unknown.face}`, 'who'); await h.type('.sheet input[type=search]', 'peldahazy'); await h.sees('.sheet [data-person]'); await look(h, 'who, found')
    await h.tap('.sheet button[data-person]'); await h.gone('.sheet input[type=search]'); await look(h, 'who, sure')
    for (const sheet of ['menu', 'settings', 'leave']) await see(h, `#/home?${sheet}=1`)
  }
  await Promise.all([inBoth(both, pages), inBoth(more, over)])
  await again(both)
}

async function viewer(sample, told) {
  const [both, more] = await Promise.all([0, 1].map(() => enter(family, sample.address, 'viewer', { link: sample.viewerLink }))), h = both.hu, me = (await api(h, '/session')).person_id
  const unknown = await stranger(h)
  // Something of every kind for the review.
  const say = said => api(h, '/contributions', 'POST', { client_id: Math.random().toString(16).slice(2).padEnd(16, '0'), ...said }, true)
  await say({ kind: 'story', person: me, text: 'Nagyapa minden vasárnap harmonikázott a tornácon, és az egész utca hallgatta. '.repeat(4) })
  await say({ kind: 'correction', person: me, field: 'occupation', value: 'állomásfőnök-helyettes', seen: 'más', reason: 'Megvan a kinevezése.' })
  await say({ kind: 'relative', person: me, relation: 'child', last_name: 'Példaházy', first_name: 'Koppány', birth_date: '2019-05-06', note: 'Tavasszal született.' })
  await say({ kind: 'identify', photo: unknown.photo, box: unknown.box, name: 'Kovács néni a szomszédból' })
  told()
  await everywhere(both, more, me)
  await inBoth(both, async h => {
    for (const about of [`person:${me}`, `photo:${both.at.photo}`]) {
      await see(h, `#/home?give=${about}`, `give, ${about}`)
      await h.tap(LAST); await h.sees('.sheet [aria-invalid=true]'); await look(h, `give, ${about}, nothing written`)
      await h.tap('.sheet [role=radio]:last-child'); await look(h, `give, ${about}, correction`)
      for (const field of await h.run(`[...document.querySelector('.sheet select').options].map(o => o.value).filter(Boolean)`)) {
        await h.run(`(() => { const s = document.querySelector('.sheet select'); s.value = '${field}'; s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
        await h.tap(LAST); await h.sees('.sheet [aria-invalid=true]'); await look(h, `give, ${about}, ${field}`)
      }
    }
  })
}

async function guest(sample) {
  const both = await enter(family, sample.address, 'guest', { link: sample.eventLink, first: 'input[name=guest]' })
  await inBoth(both, async h => {
    await h.type('input[name=guest]', ' '); await look(h, 'before'); await h.tap('main footer button'); await h.sees('[aria-invalid=true]'); await look(h, 'no name')
    await h.type('input[name=guest]', 'Szomszéd Kázmérné Piroska'); await sending(h)
    h.expect('/api/event', 'status of 401'); await h.send('Network.clearBrowserCookies'); await h.reload(); await h.sees('body p'); await look(h, 'link over')
  })
}

/** With a code for the whole family: in at once, before the door until somebody says yes, and with no more than the tree. */
const SECRET = 'öt kedves lámpás'
async function newcomer(sample, admin) {
  const code = async (entry, sight) => `/family${new URL((await api(admin, '/admin/codes', 'POST', { name: `Unokatestvérek ${entry}`, entry, sight })).link).hash}`
  const [atOnce, waits] = [await code('at once', 'tree'), await code('after approval', 'photos')]
  const join = async (link, name) => {
    const both = await enter(family, sample.address, name, { first: 'input[name=again]', path: link })
    await inBoth(both, async h => {
      h.expect('/api/family/look', '/api/session'); await look(h, 'code'); await h.tap(SUBMIT); await h.sees('[aria-invalid=true]'); await look(h, 'code, nothing filled in')
      h.expect('/api/family/join', 'status of 409'); await h.type('input[name=new-password]', SECRET); await h.type('input[name=again]', SECRET)
      await h.type('input[name=username]', sample.admin); await h.tap(SUBMIT); await h.until('the name is not taken', `!!document.querySelector('[name=username][aria-invalid=true]')`); await look(h, 'code, name taken')
      h.called = `Szomszédvölgyi Kázmérné Piroska ${name} ${h.lang}`; await h.type('input[name=username]', h.called); await h.tap(SUBMIT); await h.gone('input[name=again]')
    })
    return both
  }
  const [inside, outside] = await Promise.all([join(atOnce, 'newcomer'), join(waits, 'newcomer waiting')])
  await inBoth(outside, async h => { await h.sees('main [role=status]'); await look(h, 'waiting') })
  // One of them forgets their password.
  await inBoth(outside, async h => {
    const { id } = (await api(admin, '/admin/members')).newcomers.find(m => m.name === h.called), { link } = await api(admin, `/admin/members/${id}/password`, 'DELETE')
    await h.go('about:blank').catch(() => {}); await h.send('Page.navigate', { url: link }); await h.sees('button'); await h.tap('button'); await h.sees('input[name=again]'); await look(h, 'another password')
    await h.tap(SUBMIT); await h.sees('[aria-invalid=true]'); await look(h, 'another password, nothing filled in')
  })
  await inBoth(inside, async h => {
    await h.sees('input[type=search]'); await look(h, 'who am I'); await h.type('input[type=search]', 'nobodyofthisname'); await sleep(400); await look(h, 'who am I, nobody')
    await h.type('input[type=search]', 'peldahazy'); await h.sees('button[data-person]'); await look(h, 'who am I, found'); await h.tap('button[data-person]'); await h.gone('input[type=search]'); await look(h, 'who am I, sure'); await h.tap('main .buttons button:last-child'); await h.sees('nav a')
    const { people } = await api(h, '/tree')
    for (const place of ['home', 'tree', 'people']) await see(h, `#/${place}`)
    await see(h, `#/person/${people.find(p => p.first_name === 'Gábor').id}`); await see(h, '#/home?menu=1', 'menu'); await see(h, '#/home?search=1', 'search'); await see(h, '#/home?leave=1', 'leave')
    await see(h, '#/home?myself=1', 'myself'); await h.type('.sheet input[type=search]', 'peldahazy'); await h.tap('.sheet button[data-person]'); await h.gone('.sheet input[type=search]'); await look(h, 'myself, sure')
    await see(h, '#/home?name=1', 'name')
  })
}

// ── Before the door ─────────────────────────────────────────────────────────────────────────
async function door(sample, invitation) {
  await inBoth(await enter(family, sample.address, 'door', { first: 'input[name=username]' }), async h => {
    h.expect('/api/session', '/api/invitations', '/api/family/look', 'status of 401', 'status of 404', 'status of 422')
    await look(h, 'sign in'); await h.tap(SUBMIT); await h.sees('[aria-invalid=true]'); await look(h, 'sign in, nothing written')
    await h.type('input[name=username]', 'Nobody'); await h.type('input[name=password]', 'a wrong password'); await h.tap(SUBMIT); await h.sees('[role=alert]'); await look(h, 'sign in, wrong')
    const visit = async (path, first) => { await h.send('Page.navigate', { url: 'about:blank' }); await h.send('Page.navigate', { url: sample.address + path }); await h.sees(first) }
    await visit('/join#nothing', 'main a'); await look(h, 'invitation, dead')
    await visit(invitation, 'input[name=again]'); await look(h, 'invitation'); await h.type('input[name=new-password]', 'short'); await h.tap(SUBMIT); await h.sees('[role=alert]'); await look(h, 'invitation, too short')
    await visit('/family#nothing', 'main h1'); await h.until('it is not dead', `document.querySelectorAll('main p').length > 0 && !document.querySelector('main [role=status]')`); await look(h, 'code, dead')
    await visit('/e/none', 'body p, body button'); await look(h, 'a dead link')
  })
}

// ── Who changes the tree ────────────────────────────────────────────────────────────────────
async function mark(h, at) {
  await open(h, `#/photos?photo=${at.unknown.photo}`, 'photo, marking')
  await h.tap('[role=dialog] button[aria-pressed=false]:not(:has(+ button[aria-pressed]))'); await h.sees('[data-mark]'); await look(h, 'photo, marking')
  await h.run(`document.querySelector('[data-mark]').click()`); await h.sees('[data-mark] .photo-face'); await look(h, 'photo, marked')
  await see(h, `#/photos?photo=${at.unknown.photo}&who=100,100,300,300`, 'who, marked')
}
async function editing(h, at) {
  await see(h, `#/person/${at.me}?edit=${at.me}`, 'edit'); await h.type('input[name=birth_date]', '1874. 13. 2.'); await h.tap(LAST); await h.sees('.sheet [aria-invalid=true]'); await look(h, 'edit, wrong day')
  await h.type('.sheet input[name=birth_place]', 'M'); await sleep(200); await look(h, 'edit, suggestions')
}

async function editor(sample, admin) {
  const [both, more] = await Promise.all([0, 1].map(() => enter(family, sample.address, 'editor', { name: sample.editor, password: sample.password }))), h = both.hu, me = (await api(h, '/session')).person_id
  await everywhere(both, more, me)
  await inBoth(both, async h => { await mark(h, both.at); await editing(h, both.at); await see(h, '#/settle') })
  // A new person with a photo: to take that back is asked about first.
  const child = await api(h, '/persons', 'POST', { first_name: 'Koppány', last_name: 'Példaházy' }, true)
  await api(h, '/relations', 'POST', { type: 'parent', person_a_id: me, person_b_id: child.id }, true); await again(both)
  const undo = (await api(h, '/draft/told')).items.find(i => i.undone_with?.length)
  const states = async (h, name) => { await see(h, '#/home', `home, ${name}`); await see(h, '#/draft', `draft, ${name}`); await see(h, '#/draft?message=submit', `submit, ${name}`); await see(h, `#/person/${me}`, `person, ${name}`) }
  await inBoth(both, async h => { await states(h, 'draft'); if (undo) await see(h, `#/draft?undo=${encodeURIComponent(undo.id)}`, 'undo') })
  check(undo, 'nothing is undone with something else')
  await api(h, '/draft/submit', 'POST', { message: 'A legkisebb is felkerült, és pár javítás a régi papírok alapján.' }); await again(both)
  await inBoth(both, async h => { await states(h, 'submitted'); await see(h, '#/send', 'send, submitted') })
  const { author, id } = (await api(admin, '/review')).items.find(i => i.what === 'proposal' && i.author.name === sample.editor), { version } = await api(admin, `/review/${id}`)
  check(author, 'no proposal'); await api(admin, `/review/${id}/return`, 'POST', { version, message: 'Biztosan jó a dátum? Nézd meg még egyszer az anyakönyvben, kérlek.' }); await again(both)
  await inBoth(both, async h => {
    await states(h, 'returned')
    await h.go('#/draft'); if (await h.run(`!!document.querySelector('[data-decided] button')`)) { await h.tap('[data-decided] button'); await look(h, 'draft, an earlier one') }
  })
  await api(h, '/key', 'POST', {}); await inBoth(both, async h => { await see(h, '#/settle', 'settle, with a key'); await see(h, '#/home?name=1', 'name'); await h.type('.sheet input[name=called]', 'Mintavölgyi Péter Pál'); await h.tap(`.sheet ${SUBMIT}`); await h.sees('.sheet [aria-invalid=true]'); await look(h, 'name, no password'); await see(h, '#/home?password=1', 'password'); await h.tap(`.sheet ${SUBMIT}`); await h.sees('.sheet [aria-invalid=true]'); await look(h, 'password, nothing filled in') })
}

/** An editor with changes of every kind, and something that would be deleted. */
async function proposed(sample, admin) {
  const { path } = await api(admin, '/admin/invitations', 'POST', { name: 'Klára', role: 'editor', person_id: null })
  const h = await family.visit(sample.address, '/', WIDTHS[0], 'proposing'); h.expect('/api/session'); await h.sees('input[name=username]')
  await api(h, '/invitations/accept', 'POST', { token: path.split('#')[1], name: 'Klára', password: 'egy hosszú jelszó' })
  await api(admin, `/admin/members/${(await api(admin, '/admin/members')).accounts.find(a => a.name === 'Klára').id}/publishes`, 'PUT', { publishes: false })      // it is their proposal that is looked at
  const people = await api(h, '/persons'), gabor = people.find(p => p.first_name === 'Gábor').id
  const { id } = await api(h, '/persons', 'POST', { first_name: 'Hanna', last_name: 'Példaházy', birth_date: '2021-03-04' }, true)
  await api(h, '/relations', 'POST', { type: 'parent', person_a_id: gabor, person_b_id: id }, true)
  await api(h, `/persons/${gabor}`, 'PATCH', { occupation: 'nyugalmazott vasúti fővizsgáló', birth_place: 'Mesefalva' }, true); await api(h, `/persons/${gabor}/notes`, 'POST', { title: 'A nagy hó', content: 'Három napig nem járt a vonat, és mindenki gyalog ment. '.repeat(8) }, true)
  for (const p of people.filter(p => p.first_name && p.id !== gabor)) if (await api(h, `/persons/${p.id}`, 'DELETE', null, true).then(() => true, () => false)) break
  h.expect('/api/persons/')
  await api(h, '/draft/submit', 'POST', { message: 'Hanna is felkerült, és Gábor foglalkozása.' })
  }

async function administrator(both, me, busy) {
  const h = both.hu, { events } = await api(h, '/timeline'), { photos } = await api(h, '/photos'), unknown = await stranger(h)
  both.at = { me, events, unknown, photo: photos[0].id }
  const waiting = async h => {
    // The editor's own comes and goes meanwhile.
    const items = (await api(h, '/review')).items.filter(i => i.author?.name !== busy); check(items.length > (only.includes('viewer') && only.includes('guest') ? 5 : 0), `only ${items.length} to review`)
    await see(h, '#/review', `review`)
    for (const i of items) {
      const at = `#/review/${i.what === 'proposal' ? '' : 'sent-'}${encodeURIComponent(i.id)}`, said = i.what === 'proposal' ? 'proposal' : `sent ${i.kind}${i.gathering ? ' by a guest' : ''}`
      await see(h, at, `${said}`)
      if (i.what === 'proposal') { for (const what of ['back', 'rest', 'finish']) await see(h, `${at}?message=${what}`, `proposal, ${what}`) }
      else if (i.kind === 'photo') await see(h, `${at}?look=${i.id}`, `look${i.gathering ? ' of a guest' : ''}`)
    }
  }
  await inBoth(both, async h => {
    await mark(h, both.at); await editing(h, both.at); await see(h, '#/settle'); await waiting(h)
    await see(h, '#/members')
    const all = await api(h, '/admin/members'), { gatherings } = await api(h, '/admin/gatherings')
    for (const m of [...all.accounts, ...all.viewers, ...all.newcomers, ...all.invitations]) {
      await see(h, `#/members?member=${encodeURIComponent(m.id)}`, `member ${m.name}`)
      if (await h.run(`!!document.querySelector('.sheet .border-t button')`)) { await h.tap('.sheet .border-t button:last-child'); await look(h, `member ${m.name}, sure`) }
    }
    const viewer = all.viewers[0]
    await open(h, `#/members?member=${encodeURIComponent(viewer.id)}`); await h.tap('.sheet .buttons button'); await h.type('.sheet input[type=search]', 'peldahazy'); await h.sees('.sheet button[data-person]'); await look(h, 'member, who is it')
    await see(h, '#/members?invite=1', 'invite'); await h.tap(`.sheet ${SUBMIT}`); await h.sees('.sheet [role=alert]'); await look(h, 'invite, no name')
    await h.type('.sheet input[type=search]', 'peldahazy'); await h.tap('.sheet button[data-person]'); await h.gone('.sheet input[type=search]'); await look(h, 'invite, somebody')
    await h.type('.sheet input[name=invited]', `Nagynéni ${h.lang}`); await h.tap(`.sheet ${SUBMIT}`); await h.sees('.sheet input[name=link]'); await look(h, 'invite, the link')
    for (const c of await api(h, '/admin/codes')) { await see(h, `#/members?code=${encodeURIComponent(c.id)}`, `code ${c.name}`); await h.tap('.sheet .border-t button'); await look(h, `code ${c.name}, sure`) }
    await see(h, '#/members?code=new', 'code, new'); await h.type('.sheet input[name=code]', ''); await h.tap(`.sheet ${SUBMIT}`); await h.sees('.sheet [role=alert]'); await look(h, 'code, no name')
    await h.tap('.sheet [role=radio]:last-child'); await look(h, 'code, after approval'); await h.type('.sheet input[name=code]', `Nyári csoport ${h.lang}`); await h.tap(`.sheet ${SUBMIT}`); await h.sees('.sheet input[name=link]'); await look(h, 'code, the link')
    const alive = (await api(h, '/tree')).people.find(p => p.birth_year > 1990 && !p.death_year && ![...all.people].some(o => o.id === p.id)); await see(h, `#/person/${alive.id}`, 'person, to invite'); await see(h, `#/person/${alive.id}?invite=person:${alive.id}`, 'invite, a person'); await see(h, `#/tree?sheet=${alive.id}`, 'tree, sheet to invite')
    for (const g of gatherings) { await see(h, `#/members?gathering=${encodeURIComponent(g.id)}`, 'gathering'); await h.tap('.sheet .border-t button'); await look(h, 'gathering, sure') }
    await see(h, `#/event/${both.at.events[0].id}?gathering=new:${both.at.events[0].id}`, 'gathering, for an event')
    await see(h, '#/members?gathering=new', 'gathering, new'); await h.tap(`.sheet ${SUBMIT}`); await h.sees('.sheet [role=alert]'); await look(h, 'gathering, no name')
    await h.type('.sheet input[name=gathering]', `Kerti ünnep ${h.lang}`); await h.tap(`.sheet ${SUBMIT}`); await h.sees('.sheet input[name=link]'); await look(h, 'gathering, the link')
    await see(h, '#/history'); await h.tap('[data-entry] button[aria-expanded]'); await look(h, 'history, one opened')
    const { items } = await api(h, '/history'), back = items.find(e => e.can_go_back); check(back, 'nothing to go back to')
    await see(h, `#/history?restore=${encodeURIComponent(back.id)}`, 'restore')
  })
  // Decided on the page, but not carried out: the feet say something else then.
  const proposal = (await api(h, '/review')).items.find(i => i.what === 'proposal' && i.author.name === 'Klára'), at = `#/review/${encodeURIComponent(proposal.id)}`
  await inBoth(both, async h => {
    await open(h, at, 'proposal, decided'); await h.sees('[data-change]')
    for (let i = 0; await h.run(`!!document.querySelector('[data-open] button')`); i++) { check(i < 60, 'the changes do not end'); await h.tap(`[data-open] ${i ? '[data-yes]' : '[data-no]'}`) }
    await look(h, 'proposal, decided'); await h.tap('main footer button:last-child'); await h.sees('[role=dialog] textarea'); await look(h, 'proposal, finish, decided')
  })
  const { version } = await api(h, `/review/${proposal.id}`); await api(h, `/review/${proposal.id}/decide`, 'POST', { version, rest: 'accept' }); await again(both)
  await inBoth(both, async h => { await see(h, '#/review', 'review, something decided'); await see(h, at, 'proposal, over') })
}

/** Out of the desktop app: the questions, and what is left to say when they are settled. */
async function upload(sample) {
  const settle = async (name, who) => {
    const both = await enter(apps, sample.address, name, { name: who, password: sample.password }), h = both.hu, { key } = await api(h, '/key', 'POST', {})
    h.expect('/api/key'); steps.set(name, 'the app sends'); await sendFrom(sample, key); await again(both)
    if (name === 'uploading editor') await inBoth(both, async h => {
      await open(h, '#/settle'); await h.sees('[data-question]'); await look(h, 'settle, questions'); await see(h, '#/settle?settling=drop', 'settle, drop'); await see(h, '#/home', 'home, upload'); await see(h, '#/draft?message=submit', 'submit, upload'); await see(h, '#/home?menu=1', 'menu, upload')
      await open(h, '#/settle'); await h.tap('[data-kind=impossible] form button'); await h.sees('[data-kind=impossible] [role=alert]'); await h.type('[data-kind=alone] input[type=search]', 'Clara'); await h.sees('[data-kind=alone] [data-person]'); await look(h, 'settle, answering')
    })
    await open(h, '#/settle'); await h.sees('[data-question]')
    const seen = new Set()
    for (let i = 0; await h.run(`!!document.querySelector('[data-question]:not([data-answered])')`); i++) {
      check(i < 40, 'the questions do not end')
      const { question, kind } = await h.run(`({ ...document.querySelector('[data-question]:not([data-answered])').dataset })`), at = `[data-question="${question}"]`
      if (!seen.has(kind)) { seen.add(kind); await inBoth(both, async h => { await h.reload(); await open(h, '#/settle'); await h.sees('[data-question]'); await look(h, `settle, ${kind}`) }) }
      await h.tap(`${at} [data-answer${{ differs: '=upload', alone: '=keep', impossible: '=empty', same: '=two' }[kind] ?? ''}]`); await h.sees(`${at}[data-answered]`)
    }
    await inBoth(both, async h => { await h.reload(); await open(h, '#/settle'); await h.sees('[data-question]'); await look(h, 'settle, all answered'); await see(h, '#/settle?settling=send', 'settle, send') })
  }
  await settle('uploading editor', sample.editors['390']); await settle('uploading administrator', sample.admin)
}

// ── All of it ───────────────────────────────────────────────────────────────────────────────
const began = Date.now(), attempt = async (name, work) => {
  if (!only.includes(name)) return
  const at = Date.now()
  try { await work(); console.log(`  · ${name} is through (${((Date.now() - at) / 1000).toFixed(0)} s)`) } catch (e) {
    fail(name, `${[...steps].filter(([who]) => who.includes(name) || name === 'upload' && who.startsWith('uploading')).map(([who, what]) => `${who}, ${what}`).join('; ')}: ${e.message}`)
    if (out) for (const { page, where } of [...family.pages, ...apps?.pages ?? []].filter(p => p.where.includes(name.slice(0, 6)))) writeFileSync(join(out, `FAILED-${where.replaceAll(' ', '-')}.png`), await page.shot().catch(() => ''))
  }
}
try {
  const [sample, two] = await Promise.all([family.hub('family'), apps?.hub('two'), family.ready, apps?.ready])
  const [both, more, reviewing] = await Promise.all([0, 1, 2].map(() => enter(family, sample.address, 'administrator', { name: sample.admin, password: sample.password }))), admin = both.hu
  const { path } = await api(admin, '/admin/invitations', 'POST', { name: 'Réka', role: 'editor', person_id: null })
  // The review needs what the viewer and the guests have sent.
  let told; const toReview = [new Promise(r => { told = r })]
  toReview.push(attempt('newcomer', () => newcomer(sample, admin)))
  toReview.push(attempt('guest', () => guest(sample)))
  await Promise.all([
    ...toReview.slice(1), attempt('door', () => door(sample, path)), attempt('upload', () => upload(two)), attempt('editor', () => editor(sample, admin)),
    attempt('viewer', () => viewer(sample, told)).then(told),
    attempt('administrator', async () => {
      const me = (await api(admin, '/session')).person_id
      await Promise.all([everywhere(both, more, me), Promise.all([proposed(sample, admin), ...toReview]).then(async () => { await again(reviewing); await administrator(reviewing, me, sample.editor) })])
    }),
  ])
  family.checkPages(); apps?.checkPages()
  if (only.length === PARTS.length) {
    const route = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../frontend/src/hub/route.ts'), 'utf8')
    const names = line => [...route.match(line)[1].matchAll(/'(\w+)'/g)].map(m => m[1])
    // Two words of the list have no page behind them (App.tsx).
    for (const name of [...names(/SCREENS: Screen\[\] = (.*)/).filter(s => !['signin', 'invite'].includes(s)), ...names(/type Overlay = (.*)/)]) if (!opened.has(name)) fail('route.ts', `nobody has opened “${name}”`)
  }
} catch (e) { fail('start', e.message) } finally { await Promise.all([family.stop(), apps?.stop()]); rmSync(files, { recursive: true, force: true }) }
console.log(failures.size ? `FAILED: ${failures.size}` : `OK, ${looks} looked at (${((Date.now() - began) / 1000).toFixed(0)} s)`)
process.exit(failures.size ? 1 : 0)
