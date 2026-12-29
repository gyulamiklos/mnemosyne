// What the scripts for the hub's page on a computer share (hub_desk.mjs, hub_desk_rest.mjs): the roles
// come in, and every call of a page has to stand in docs/hub-access.md with a yes for its role.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const check = (ok, what) => { if (!ok) throw new Error(what) }

// ── What each role may ask for ──────────────────────────────────────────────────────────────
const page = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../docs/hub-access.md'), 'utf8')
const COLUMN = { administrator: 0, editor: 1, viewer: 2 }
const allowed = [...page.matchAll(/^\| ([A-Z]+) \| `([^`]+)` \|([^\n]*)/gm)].map(([, method, path, rest]) => ({
  method, roles: rest.split('|').slice(0, 3).map(c => c.trim() === 'yes'),
  like: new RegExp(`^${path.split('?')[0].replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{[^}]*:path\}/g, '.+').replace(/\{[^}]*\}/g, '[^/]+')}$`),
}))
export function checkCalls(h, role, fail) {
  let n = 0
  for (const call of h.page.called) {
    const [method, url] = call.split(' '), path = url.startsWith(h.address) && decodeURIComponent(new URL(url).pathname)
    if (!path || !path.startsWith('/api')) continue
    n++
    if (!allowed.some(a => a.method === method && a.like.test(path) && a.roles[COLUMN[role]])) fail(role, `not on the list: ${method} ${path}`)
  }
  check(n > 15, `only ${n} calls were seen`)
  return n
}

export const ask = (h, path) => h.run(`fetch('/api${path}').then(r => r.json())`)
export const strip = (h, says) => h.until(`the bar does not say “${says}”: ${says}`, `document.querySelector('[data-strip]')?.textContent.includes(${JSON.stringify(says)})`)

/** `look` and `mode` are for all of them. */
export function roles({ visit, look, mode }) {
async function enter(sample, role) {
  const h = await visit(sample.address, role === 'viewer' ? sample.viewerLink.replace(sample.address, '') : '/', null, role); h.expect('/api/session')
  if (role === 'viewer') await h.tap('button'); else await h.signIn(sample[role === 'editor' ? 'editor' : 'admin'], sample.password)
  await h.sees({ text: 'Szia, ' })
  if (look || mode) { await h.run(`${look ? `localStorage.setItem('mnemosyne_look', '${look}');` : ''}${mode ? `localStorage.setItem('mnemosyne_mode', '${mode}')` : ''}`); await h.reload(); await h.sees({ text: 'Szia, ' }) }
  return h
}
/** An editor who has never changed anything: the one of the sample has a draft already. Reviewed, as that one. */
async function newEditor(sample) {
  const a = await enter(sample, 'administrator')
  const { link } = await a.run(`fetch('/api/admin/invitations', { method: 'POST', body: JSON.stringify({ name: 'Klára', role: 'editor', person_id: null }), headers: { 'Content-Type': 'application/json' } }).then(r => r.json())`)
  const h = await enter(sample, 'editor')
  await h.go('#/people'); await strip(h, 'A vázlatodban 2 változás van'); await h.page.idle()      // what still loads would come back refused
  check(await h.run(`fetch('/api/invitations/accept', { method: 'POST', body: JSON.stringify({ token: ${JSON.stringify(link)}.split('#')[1], name: 'Klára', password: 'egy hosszú jelszó' }), headers: { 'Content-Type': 'application/json' } }).then(r => r.ok)`), 'the invitation does not work')
  const off = await a.run(`(async () => { const { accounts } = await fetch('/api/admin/members').then(r => r.json()); return (await fetch('/api/admin/members/' + accounts.find(m => m.name === 'Klára').id + '/publishes', { method: 'PUT', body: '{"publishes": false}', headers: { 'Content-Type': 'application/json' } })).status })()`)
  check(off === 204, `whether they are reviewed cannot be said: ${off}`)
  await h.reload(); await h.sees('#rail')
  return h
}
return { enter, newEditor }
}

/** Buttons and fields that change something, on whatever is drawn now. “+ 1 további fotó” only shows more. */
const CONTROLS = /^(Szerkesztés|Név szerkesztése|Személy törlése|Összevonás.*|Új személy.*|\+ (?!\d+ további fotó$).*|Privát|Priváttá.*|Forrás hivatkozása|Visszavon.*|Leválaszt.*|Megosztás.*|GEDCOM.*|Mentés|✎|✕)$/
export const controls = h => h.run(`[...document.querySelectorAll('.desk :is(button, a)')].filter(e => e.getClientRects().length && !e.closest('[inert]')).flatMap(e => [e.getAttribute('aria-label') ?? e.textContent.trim(), e.title]).filter(Boolean)`).then(all => [...new Set(all.filter(w => CONTROLS.test(w)))])
