// The pictures of the desktop app for the relatives' guide (docs/utmutato/), on the invented family.
//
//   MNEMOSYNE_TRY_DIR=/tmp/mnemosyne-minta scripts/try-looks.sh        in another terminal; a new folder, so
//                                                                      that nothing tried earlier is on it
//   node scripts/browser/relatives_guide_app.mjs --url <its address> [--only fa,iratok] [--out docs/utmutato/kepek]
import { join } from 'node:path'
import { sleep } from './chrome.mjs'
import { shooter, together } from './guide_shots.mjs'
import { hands } from './hub_hands.mjs'

const opt = name => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? undefined : process.argv[i + 1] }
const url = opt('url'), out = opt('out') ?? join(import.meta.dirname, '../../docs/utmutato/kepek')
if (!url) { console.error('usage: node scripts/browser/relatives_guide_app.mjs --url <address>'); process.exit(2) }
const failures = [], fail = (where, what) => { failures.push(`${where}: ${what}`) }
const { visit, stop, ready } = hands({ fail }), { shot, desk, save } = shooter(out, fail)
const inside = text => ({ in: '.fixed', text }), main = text => ({ in: 'main', text })

async function start(tab) {
  const h = await visit(url, '/', false, tab); await desk(h)
  await h.until('the app does not open', `!!document.querySelector('[data-tab]')`, 600)
  await h.run(`localStorage.setItem('mnemosyne_mode', 'light'); localStorage.setItem('mnemosyne_look', 'base'); localStorage.setItem('mnemosyne_autoCheckUpdates', 'false')`)
  await h.reload(); await h.until('the app does not open again', `!!document.querySelector('[data-tab]')`, 600)
  await h.tap(`[data-tab="${tab}"]`); await settled(h)
  return h
}
const settled = async h => { await h.page.idle(500); await h.until('the pictures do not come', `[...document.images].every(m => m.complete || m.loading === 'lazy')`, 200).catch(() => {}); await sleep(400) }
/** What has no button: a card or a picture. */
const press = async (h, selector) => { await h.until(`not there: ${selector}`, `!!document.querySelector(${JSON.stringify(selector)})`); await h.run(`document.querySelector(${JSON.stringify(selector)}).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))`); await settled(h) }
const tree = async () => { const h = await start('genealogy'); await h.tap(main('Visszaállítás')); await settled(h); return h }

const journeys = {
  async beolvasas() { const h = await start('scan'); await shot(h, 'app-beolvasas', ['main input', main('Beolvasás indítása'), '[data-tab=clusters]']) },
  async arcok() {
    const h = await start('clusters'); await shot(h, 'app-arcok', [main('Áttekintés'), main('Névtelen'), 'main .grid img'])
    await h.tap(main('Névtelen')); await settled(h); await press(h, 'main .grid img'); await shot(h, 'app-arc', [inside('Személy hozzárendelése'), inside('Összevon')])
  },
  async kepek() { const h = await start('images'); await shot(h, 'app-kepek', [main('Személy szerinti szűrés')]) },
  async esemeny() { const h = await start('events'); await h.tap({ text: 'Új esemény' }); await settled(h); await shot(h, 'app-esemeny', [inside('Mentés')]) },
  async fa() { const h = await tree(); await shot(h, 'app-fa', [{ text: 'Új személy' }, 'main [data-node]', main('Exportálás')])
    await press(h, 'main [data-node]'); await shot(h, 'app-szemely', [{ in: 'main', text: 'Szerkesztés' }])
    await h.tap({ in: 'main', text: 'Kapcsolati útvonal keresése' }).catch(() => press(h, '[title^="Kapcsolati útvonal"]')); await settled(h)
    await h.type('.fixed input', 'Flóra'); await settled(h); await press(h, '.fixed .overflow-y-auto button'); await shot(h, 'app-utvonal', [inside('PNG exportálása')]) },
  async tovabbi() { const h = await tree(); await h.tap({ text: 'Továbbiak' }); await settled(h); await shot(h, 'app-tovabbi') },
  async statisztika() { const h = await start('genealogy'); await h.tap(main('Statisztika')); await settled(h); await shot(h, 'app-statisztika') },
  async megosztas() { const h = await tree(); await h.tap({ text: 'Megosztás…' }); await settled(h); await h.tap({ text: 'Új profil' }); await settled(h)
    await h.tap(inside('Válassz személyt')); await settled(h); await h.send('Input.insertText', { text: 'Géza' }); await settled(h)
    await h.run(`[...document.querySelectorAll('button, [role=option], li')].filter(e => e.getClientRects().length && e.textContent.includes('Példaházy Géza')).pop().click()`); await settled(h); await sleep(1500); await shot(h, 'app-megosztas', [inside('Átnézem')]) },
  async iratok() { const h = await start('documents'); await shot(h, 'app-iratok', [{ text: 'Új' }, { text: 'Iratok kiolvasása' }]); await press(h, 'main tbody tr:nth-child(2)'); await shot(h, 'app-irat', [inside('Szerkesztés')]) },
  async kapcsolatok() { const h = await start('connections'); await sleep(1500); await shot(h, 'app-kapcsolatok') },
  async gyujtemeny() { const h = await start('images'); await h.tap({ text: 'Példaházy' }); await settled(h); await shot(h, 'app-gyujtemeny') },
  async beallitasok() { const h = await start('scan'); await h.tap({ text: 'Beállítások' }); await settled(h); await shot(h, 'app-beallitasok') },
  async hub() { const h = await start('scan'); await h.tap({ text: 'Családi hub' }); await settled(h); await shot(h, 'app-hub') },
  async asszisztens() { const h = await start('documents'); await h.run(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', ctrlKey: true }))`); await settled(h); await shot(h, 'app-asszisztens') },
}
try { await ready; await together(journeys, opt('only')?.split(','), fail) } finally { await stop() }
console.log([`${save()} pictures in ${out}`, ...failures].join('\n')); process.exitCode = failures.length ? 1 : 0
