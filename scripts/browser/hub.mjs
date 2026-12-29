// Tries the shared hub as its members would, against a real hub with the invented family
// (scripts/hub_sample.py): signing in as every role, an invitation from the first tap to the last,
// home, search, members, the styles, no network and a hub without a tree. With fingers at 390 px and
// with a mouse at 1440 px. Fails on an error in the console, a request to another host, a page that
// scrolls sideways, something too low for a finger, or a text with too little contrast as it is drawn.
//
//   cd frontend && npm run build:hub && cd .. && node scripts/browser/hub.mjs [--out <folder> for pictures] [--only home,members]
//
// It relies on the Hungarian names of the buttons. Its hubs take free ports and are stopped at the end.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { sleep } from './chrome.mjs'
import { hands } from './hub_hands.mjs'

const opt = name => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? undefined : process.argv[i + 1] }
const out = opt('out'), only = opt('only')?.split(',')
if (out) mkdirSync(out, { recursive: true })
const failures = []
const fail = (where, what) => { failures.push(`${where}: ${what}`); console.log(`  ✗ ${where}: ${what}`) }

const { hub, visit, stop, checkPages, pages, ready } = hands({ fail, out })

// ── What is tried ───────────────────────────────────────────────────────────────────────────
const NOT_IN = '/api/session'
const HOME = { text: 'Szia, ' }
const nav = async (h, places) => {
  for (const [hash, title] of places) {
    if (['#/tree', '#/people', '#/photos', '#/events'].includes(hash) || !h.phone) await h.tap(`nav a[href="${hash}"]`); else await h.go(hash)
    await h.sees({ text: title }); await h.see(hash.slice(2), { shot: hash === '#/tree' })
  }
  await h.tap('nav a[href="#/home"]'); await h.sees(HOME)
}
const FOR_ALL = [['#/tree', 'Családfa'], ['#/people', 'Emberek'], ['#/photos', 'Fotók'], ['#/events', 'Események'], ['#/send', 'Fotót küldök']]

const TRIES = {
  async door(hub, phone) {
    const h = await visit(hub.address, '/', phone, 'door')
    h.expect(NOT_IN)
    await h.sees({ text: 'Belépek' }); await h.see('empty')
    const start = await h.run(`document.documentElement.dataset.look + ' ' + document.documentElement.dataset.mode + ' ' + getComputedStyle(document.querySelector('h1')).fontFamily.includes('Hanken') + ' ' + [...document.fonts].some(f => f.status === 'loaded' && f.family.includes('Hanken'))`)
    if (start !== 'base light true true') fail(h.where, `starts as: ${start}`)
    await h.tap({ text: 'Belépek' }); await h.sees({ text: 'Írd be a felhasználóneved.' }); await h.sees({ text: 'Írd be a jelszavad.' })
    await h.signIn(hub.admin, 'ez nem az a jelszó'); await h.sees({ text: 'A felhasználónév vagy a jelszó nem jó' }); await h.see('wrong')
    await h.signIn(hub.admin, hub.password); await h.sees(HOME)
    await h.reload(); await h.sees(HOME)
    if (!phone) { await h.tap({ text: 'Kilépés' }); await h.sees({ text: 'A felhasználóneveddel és a jelszavaddal' }); await h.see('leave'); await h.tap({ text: 'Kilépek' }) }
    else { await h.tap({ text: 'Továbbiak' }); await h.see('menu'); await h.tap({ text: 'Kilépés' }); await h.tap({ text: 'Kilépek' }) }
    await h.sees({ text: 'Belépek' })
    if (await h.run(`document.body.innerText.includes('Kiléptél')`)) fail(h.where, 'somebody who signed out themselves is told that they were signed out')
    // Links that open nothing, and the pages the hub draws without a script.
    const dead = await visit(hub.address, '/join#nothing', phone, 'dead')
    dead.expect('/api/invitations/look')
    await dead.sees({ text: 'Ez a meghívó már nem érvényes' }); await dead.see('invitation')
    await dead.tap({ text: 'Tovább a belépéshez' }); await dead.sees({ text: 'Belépek' }); dead.expect(NOT_IN)
    const wrong = await visit(hub.address, '/i/nothing', phone, 'wrong')
    wrong.expect('/i/nothing'); await wrong.sees({ text: 'Ez a link nem' }); await wrong.see('link')
    const said = () => wrong.run('document.body.innerText')
    if ((await said()).includes('This link')) fail(wrong.where, 'the page of a link speaks two languages')
    await wrong.run(`localStorage.setItem('mnemosyne_lang', 'en')`); await wrong.reload(); await wrong.sees({ text: 'This link is not' }); await wrong.see('link-english')
    if ((await said()).includes('Ez a link')) fail(wrong.where, 'the English page of a link has Hungarian in it')
  },

  async administrator(hub, phone) {
    const h = await visit(hub.address, '/', phone, 'administrator'); h.expect(NOT_IN)
    await h.signIn(hub.admin, hub.password); await h.sees({ text: 'Szia, Eszter!' })
    await h.sees({ text: 'Egy javaslat vár rád' }); await h.sees({ text: 'A régi ház felújítása' }); await h.sees({ text: 'Mintavölgyi Péter 3 fotót tett fel' }); await h.sees({ text: 'Közelgő napok' })
    await h.until('a picture of the home page is broken', `[...document.images].every(i => i.complete && i.naturalWidth || i.loading === 'lazy' && i.getBoundingClientRect().top > innerHeight)`)
    await h.see('home')
    await h.run(`document.querySelector('main').scrollTop = 1e5`); await h.see('home-end')
    await nav(h, [...FOR_ALL, ['#/review', 'Átnézés'], ['#/members', 'Tagok']])
  },

  async styles(hub, phone) {
    const h = await visit(hub.address, '/', phone, 'styles'); h.expect(NOT_IN)
    await h.signIn(hub.admin, hub.password); await h.sees({ text: 'Szia, Eszter!' }); await h.sees({ text: 'Újdonságok' })
    // Every style, dark and light: the arrangement stays, the texts can be read.
    if (phone) await h.tap({ text: 'Továbbiak' }); else await h.tap({ text: 'Megjelenés és nyelv' })
    for (const look of ['Album', 'Ágak', 'Alap']) for (const mode of ['Sötét', 'Világos']) {
      await h.tap({ text: look }); await h.tap({ text: mode }); await h.see(`settings-${look}-${mode}`, { shot: look === 'Alap' })
      await h.escape(); await h.gone('[role=dialog]'); await h.see(`home-${look}-${mode}`, { shot: mode === 'Sötét' })
      if (phone) await h.tap({ text: 'Továbbiak' }); else await h.tap({ text: 'Megjelenés és nyelv' })
    }
    await h.tap({ text: 'English' }); await h.sees({ text: 'Style' }); await h.see('english'); await h.escape(); await h.sees({ text: 'Hello Eszter!' })
    if (!phone) {
      await h.tap('[data-fold]'); await h.until('the rail does not fold', `document.getElementById('rail').offsetWidth < 70`); await h.see('folded')
      await h.reload(); await h.sees({ text: 'Hello Eszter!' }); await h.until('the rail forgets that it was folded', `document.getElementById('rail').offsetWidth < 70`)
    }
  },

  async editor(hub, phone) {
    const h = await visit(hub.address, '/', phone, 'editor'); h.expect(NOT_IN)
    await h.signIn(hub.editor, hub.password); await h.sees({ text: '2 változásodat még csak te látod.' }); await h.see('home')
    await nav(h, [...FOR_ALL, ['#/draft', 'A vázlatod']])
    await h.go('#/members'); await h.sees(HOME)
    // Search: a namesake is told apart by years and relatives; back returns to the list.
    await h.tap({ text: 'Keresés' }); await h.sees({ text: 'Kit vagy mit keresel?' })
    await h.run(`document.querySelector('[type=search]').focus()`); await h.send('Input.insertText', { text: 'peldahazy' }); await h.sees('[data-person]'); await h.see('search')
    if (await h.run(`[...document.querySelectorAll('[data-person]')].some(e => !/\\d{4}|♥|↑|↓|~/.test(e.textContent))`)) fail(h.where, 'a bare name in the search')
    await h.tap('[data-person]'); await h.gone('[role=dialog]'); await h.run('history.back()'); await h.sees('[data-person]')
    await h.type('[type=search]', 'xyzzy'); await h.sees({ text: 'Nincs találat' }); await h.see('nothing'); await h.escape(); await h.escape(); await h.gone('[role=dialog]')
    // Without a network: what was there stays, and what was not says so.
    const net = offline => h.send('Network.emulateNetworkConditions', { offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1 })
    h.expect('ERR_INTERNET_DISCONNECTED')
    await net(true); await h.sees({ text: 'Nincs internetkapcsolat' }); await h.sees(HOME); await h.see('offline')
    await h.tap({ text: 'Keresés' }); await h.run(`document.querySelector('[type=search]').focus()`); await h.send('Input.insertText', { text: 'dorka' }); await h.sees({ text: 'Nincs kapcsolat' })
    await net(false); await h.tap({ text: 'Újra' }); await h.sees('[data-person]')
  },

  async viewer(hub, phone) {
    const h = await visit(hub.address, hub.viewerLink.replace(hub.address, ''), phone, 'viewer'); h.expect(NOT_IN)
    await h.see('link')
    await h.tap('button'); await h.sees({ text: 'Szia, Dorka!' }); await h.see('home')
    await nav(h, FOR_ALL)
    await h.go('#/review'); await h.sees(HOME)
    if (await h.run(`document.body.innerText.includes('Tagok')`)) fail(h.where, 'a viewer sees the members')
  },

  async members(hub, phone) {
    const size = phone ? 'telefon' : 'gép'
    const h = await visit(hub.address, '/', phone, 'members'); h.expect(NOT_IN)
    await h.signIn(hub.admin, hub.password); await h.sees(HOME)
    await h.go('#/members'); await h.sees({ text: 'Adminisztrátorok és szerkesztők' }); await h.sees({ text: hub.editor }); await h.see('list')
    const invite = async (name, role) => {
      await h.tap({ text: 'Meghívok valakit' }); await h.sees('input[name=invited]')
      if (role === 'Néző') { await h.tap({ text: 'Elkészítem a linket' }); await h.sees({ text: 'Írd be, kit hívsz meg.' }) }
      await h.type('input[name=invited]', name); await h.tap({ text: role })
      if (role === 'Néző') { await h.type('[role=dialog] [type=search]', 'luca'); await h.tap('[role=dialog] [data-person]'); await h.sees({ text: 'Nem ő' }) }
      await h.see(`invite-${role}`); await h.tap({ text: 'Elkészítem a linket' }); await h.sees('input[name=link]')
      await h.until('the QR code is not drawn', `[...document.querySelectorAll('[role=dialog] img')].some(i => i.src.startsWith('blob:') && i.naturalWidth > 0)`)
      const link = await h.run(`document.querySelector('input[name=link]').value`)
      await h.see(`link-${role}`); await h.tap({ text: 'Kész' }); await h.gone('[role=dialog]')
      if (!link.startsWith(hub.address)) fail(h.where, `the link leads elsewhere: ${link}`)
      return link.replace(hub.address, '')
    }
    // A viewer: the link opens the hub, until they are removed.
    const nora = `Nóra ${size}`, link = await invite(nora, 'Néző')
    const viewer = await visit(hub.address, link, phone, 'invited viewer'); viewer.expect(NOT_IN)
    await viewer.tap('button'); await viewer.sees({ text: 'Szia, Luca!' })
    await h.tap({ text: nora }); await h.sees({ text: 'Üveghegyi Luca' }); await h.see('member')
    await h.tap({ text: 'Eltávolítom' }); await h.sees({ text: 'Eltávolítod őt' }); await h.see('remove'); await h.tap({ text: 'Eltávolítom' }); await h.gone('[role=dialog]'); await h.gone(`[data-member] :not(*)`)
    await h.until('the removed member is still in the list', `![...document.querySelectorAll('[data-member]')].some(e => e.textContent.includes(${JSON.stringify(nora)}))`)
    viewer.expect('/api/'); await viewer.tap({ text: 'Keresés' }); await viewer.run(`document.querySelector('[type=search]').focus()`); await viewer.send('Input.insertText', { text: 'anna' })
    await viewer.sees({ text: 'Kiléptél' }); await viewer.sees({ text: 'Ha személyes linkkel jöttél, nyisd meg újra azt' }); await viewer.see('signed-out')
    const again = await visit(hub.address, link, phone, 'dead viewer link'); again.expect('/i/'); await again.sees({ text: 'Ez a link nem' })
    // An editor: every mistake is said beside its field, then they are in.
    const bela = `Béla ${size}`, join = await invite(bela, 'Szerkesztő')
    const editor = await visit(hub.address, join, phone, 'invitation'); editor.expect('/api/invitations/accept')
    await editor.sees({ text: `Szia, ${bela}!` }); await editor.see('empty')
    const passwords = async (first, second) => { await editor.type('input[name=new-password]', first); await editor.type('input[name=again]', second); await editor.tap({ text: 'Elfogadom a meghívót' }) }
    await editor.tap({ text: 'Elfogadom a meghívót' }); await editor.sees({ text: 'Válassz egy jelszót.' })
    await passwords('rövid', 'rövid'); await editor.sees({ text: 'Még 3 karakter kell.' })
    await passwords('három kis malac', 'három kis farkas'); await editor.sees({ text: 'A két jelszó nem egyezik.' }); await editor.see('differs')
    await passwords('jelszojelszo', 'jelszojelszo'); await editor.sees({ text: 'Ezt túl könnyű kitalálni' })
    await editor.type('input[name=username]', hub.admin); await passwords('három kis malac', 'három kis malac'); await editor.sees({ text: 'Ez a név nem használható' })
    await editor.type('input[name=username]', bela); await editor.tap({ text: 'Elfogadom a meghívót' }); await editor.tap({ text: 'Majd később' }); await editor.sees({ text: `Szia, ${bela}!` }); await editor.sees({ text: 'Újdonságok' })
    if (await editor.run('location.pathname + location.hash') !== '/') fail(editor.where, 'the invitation stays in the address')
    const used = await visit(hub.address, join, phone, 'used invitation'); used.expect('/api/invitations/look'); await used.sees({ text: 'Ez a meghívó már nem érvényes' })
    // A role counts at once; signing out everywhere too.
    await h.reload(); await h.tap({ text: bela }); await h.tap({ in: '[role=dialog]', text: 'Adminisztrátor' }); await h.sees({ text: 'A szerepe megváltozott' })
    await h.until('the new role is not shown', `document.querySelector('[role=dialog] [role=radio][aria-checked=true]').textContent === 'Adminisztrátor'`)
    await editor.send('Page.reload'); await editor.sees(HOME); await editor.go('#/members'); await editor.sees({ text: 'Adminisztrátorok és szerkesztők' })
    editor.expect('/api/'); await h.tap({ text: 'Kiléptetem mindenhonnan' }); await h.sees({ text: `${bela} mindenhonnan` })
    await editor.tap({ text: hub.editor }); await editor.tap({ text: 'Kiléptetem mindenhonnan' }); await editor.sees({ text: 'Kiléptél' }); await editor.see('signed-out')
  },

  async guest(hub, phone) {
    const h = await visit(hub.address, hub.eventLink.replace(hub.address, ''), phone, 'guest')
    await h.tap('button'); await h.sees('input[name=guest]'); await h.see('page')
  },

  async empty(_, phone) {
    const hub = await emptyHub
    const h = await visit(hub.address, '/', phone, 'empty'); h.expect(NOT_IN, '/api/home', '/api/review')
    await h.signIn(hub.admin, hub.password); await h.sees({ text: 'Itt még nincs semmi' }); await h.see('home')
    await h.go('#/members'); await h.sees({ text: 'Rajtad kívül még senki' }); await h.see('members')
    await h.tap({ text: 'Meghívok valakit' }); await h.type('input[name=invited]', 'Valaki'); h.expect('/api/admin/invitations'); await h.tap({ text: 'Elkészítem a linket' }); await h.sees({ text: 'A hubon még nincs családfa' })
  },
}

const began = Date.now()
let emptyHub
try {
  const full = hub('full'); emptyHub = hub('empty', '--empty')
  const [sample] = await Promise.all([full, emptyHub, ready])
  const jobs = Object.keys(TRIES).filter(n => !only || only.includes(n)).flatMap(n => [[n, true], [n, false]])
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let job; (job = jobs.shift());) {
      const [name, phone] = job, at = Date.now(), before = pages.length
      try { await TRIES[name](sample, phone); console.log(`  ✓ ${name} ${phone ? 390 : 1440} (${((Date.now() - at) / 1000).toFixed(0)} s)`) }
      catch (e) {
        fail(`${name} ${phone ? 390 : 1440}`, e.message)
        if (out) for (const { page, where } of pages.slice(before)) writeFileSync(join(out, `FAILED-${where.replaceAll(' ', '-')}.png`), await page.shot().catch(() => ''))
      }
    }
  }))
  checkPages()
} catch (e) { fail('start', e.message) } finally {
  await stop()
}
console.log(failures.length ? `FAILED: ${failures.length}` : `OK (${((Date.now() - began) / 1000).toFixed(0)} s)`)
process.exit(failures.length ? 1 : 0)
