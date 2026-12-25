// Headless Chrome over the DevTools protocol, for shots.mjs and flows.mjs. No dependency:
// Node has WebSocket built in. Every page has its own browser context, so its own localStorage.
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const sleep = ms => new Promise(r => setTimeout(r, ms))

export async function launch() {
  const profile = mkdtempSync(join(tmpdir(), 'shots-'))
  const chrome = spawn('google-chrome', ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--no-first-run', '--hide-scrollbars', '--force-device-scale-factor=1', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] })
  const address = await new Promise((resolve, reject) => {
    let log = ''
    chrome.stderr.on('data', d => { log += d; const m = log.match(/ws:\/\/\S+/); if (m) resolve(m[0]) })
    chrome.on('exit', () => reject(new Error('Chrome stopped: ' + log)))
  })
  const ws = new WebSocket(address)
  await new Promise(r => { ws.onopen = r })
  let nextId = 0
  const waiting = new Map(), problems = [], pages = new Map(), loading = new Map(), addresses = new Map(), calls = new Map()
  ws.onmessage = e => {
    const m = JSON.parse(e.data)
    if (m.id) { const w = waiting.get(m.id); waiting.delete(m.id); m.error ? w.reject(new Error(m.error.message)) : w.resolve(m.result) }
    // An address that holds its own content asks nobody, and Chrome's own icons never report their end.
    else if (m.method === 'Network.requestWillBeSent' && m.params.request.url.startsWith('data:')) return
    else if (m.method === 'Network.requestWillBeSent') { loading.get(m.sessionId)?.add(m.params.requestId); addresses.get(m.sessionId)?.add(m.params.request.url); calls.get(m.sessionId)?.add(`${m.params.request.method} ${m.params.request.url}`) }
    // What the page before was still loading never finishes.
    else if (m.method === 'Page.frameNavigated' && !m.params.frame.parentId) loading.get(m.sessionId)?.clear()
    else if (m.method === 'Network.loadingFinished' || m.method === 'Network.loadingFailed') loading.get(m.sessionId)?.delete(m.params.requestId)
    else {
      const problem = m.method === 'Runtime.exceptionThrown' ? m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text
        : m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error' ? m.params.args.map(a => a.value ?? a.description).join(' ')
        : m.method === 'Log.entryAdded' && m.params.entry.level === 'error' ? `${m.params.entry.text} ${m.params.entry.url ?? ''}` : null
      if (problem !== null) { problems.push(problem); pages.get(m.sessionId)?.push(problem) }
    }
  }
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = ++nextId; waiting.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params, sessionId }))
  })

  /** A new page that runs `setup` before the app does. */
  async function open({ url, width, height, setup }) {
    const { browserContextId } = await send('Target.createBrowserContext')
    const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId, width, height })
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
    const page = (method, params) => send(method, params, sessionId)
    const mine = []; pages.set(sessionId, mine)
    const requests = new Set(), asked = new Set(), called = new Set(); loading.set(sessionId, requests); addresses.set(sessionId, asked); calls.set(sessionId, called)
    await page('Page.enable'); await page('Runtime.enable'); await page('Log.enable'); await page('Network.enable')
    await page('Emulation.setFocusEmulationEnabled', { enabled: true })
    await page('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
    await page('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
    if (setup) await page('Page.addScriptToEvaluateOnNewDocument', { source: setup })
    await page('Page.navigate', { url })
    return {
      send: page,
      /** The errors of this page alone; `problems` holds those of every page. */
      problems: mine,
      /** Every address this page has asked for anything. */
      asked,
      /** The same with the method before it. */
      called,
      /** Nothing has been loading for `quiet` ms. Gives up after 15 s: something may poll. */
      async idle(quiet = 300) {
        for (let still = 0, t = 0; still < quiet && t < 15000; t += 50) { await sleep(50); still = requests.size ? 0 : still + 50 }
      },
      run: async expression => {
        const r = await page('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
        if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
        return r.result.value
      },
      shot: async () => Buffer.from((await page('Page.captureScreenshot', { format: 'png' })).data, 'base64'),
      close: () => send('Target.disposeBrowserContext', { browserContextId }),
    }
  }

  async function close() {
    ws.close(); chrome.kill()
    await new Promise(r => chrome.exitCode !== null || chrome.signalCode ? r() : chrome.on('exit', r))
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
  return { open, close, problems }
}

/** The settings of the app before its first start, so that no run depends on another. */
export const settings = ({ look = 'base', mode = 'dark', lang }) => `if (!localStorage.getItem('mnemosyne_look')) {
  localStorage.setItem('mnemosyne_lang', ${JSON.stringify(lang)}); localStorage.setItem('mnemosyne_nameOrder', ${JSON.stringify(lang)})
  localStorage.setItem('mnemosyne_autoCheckUpdates', 'false'); localStorage.setItem('mnemosyne_look', ${JSON.stringify(look)}); localStorage.setItem('mnemosyne_mode', ${JSON.stringify(mode)}) }`
