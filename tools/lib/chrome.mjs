// `ctx.render` from the terminal: a page drawn by headless Chrome, over its
// DevTools protocol, so that `waitFor` runs in the page as it does in the app.
// Some sites turn away a browser with DevTools on; `dumpDom` draws the page
// without, but knows nothing of `waitFor`.
// CHROME names the browser when it isn't where it usually is.
import { execFile, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const PLACES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
]

function chromePath() {
  return [process.env.CHROME, ...PLACES].find((path) => path && existsSync(path)) ?? null
}

function required() {
  const path = chromePath()
  if (!path) throw new Error('Chrome was not found; set CHROME to its path')
  return path
}

/** The page as `chrome --dump-dom` leaves it. */
export async function dumpDom(url, { userAgent, timeout }) {
  const profile = await mkdtemp(join(tmpdir(), 'openclipper-'))
  const flags = ['--headless=new', `--user-data-dir=${profile}`, `--user-agent=${userAgent}`, `--window-size=${/Mobile/.test(userAgent) ? '390,844' : '1280,844'}`]
  try {
    return await new Promise((resolve, reject) => {
      execFile(required(), [...flags, `--virtual-time-budget=${timeout}`, '--dump-dom', url], { maxBuffer: 64 << 20, timeout: 40_000 }, (error, html) => {
        if (error && !html) reject(error)
        else resolve(html ? { html, url } : null)
      })
    })
  } finally {
    await rm(profile, { recursive: true, force: true, maxRetries: 5 })
  }
}

/** A browser that starts with its first page; `close()` ends it. */
export function browser() {
  let running = null

  async function render(url, { userAgent, waitFor, timeout }) {
    running ??= start()
    const { send } = await running
    const { browserContextId } = await send('Target.createBrowserContext')
    try {
      const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId })
      const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
      const page = (method, params) => send(method, params, sessionId)
      const mobile = /Mobile/.test(userAgent)
      await page('Emulation.setUserAgentOverride', { userAgent, acceptLanguage: 'zh-CN,zh;q=0.9,en;q=0.6', platform: mobile ? 'iPhone' : 'MacIntel' })
      await page('Emulation.setDeviceMetricsOverride', { width: mobile ? 390 : 1280, height: 844, deviceScaleFactor: mobile ? 3 : 1, mobile })
      const until = Date.now() + timeout
      const { errorText } = await page('Page.navigate', { url })
      if (errorText) return null
      const evaluate = async (expression) => (await page('Runtime.evaluate', { expression, returnByValue: true }).catch(() => null))?.result?.value
      while (Date.now() < until && !(await evaluate(ready(waitFor)))) await new Promise((resolve) => setTimeout(resolve, 250))
      const drawn = await evaluate('({ html: document.documentElement.outerHTML, url: location.href })')
      return drawn && /^https?:/.test(drawn.url) ? drawn : null
    } finally {
      await send('Target.disposeBrowserContext', { browserContextId }).catch(() => {})
    }
  }

  async function close() {
    const started = running
    running = null
    if (started) await (await started.catch(() => null))?.close()
  }

  return { render, close }
}

/** True once `waitFor` is, or, without one, once the page's text has stopped growing. */
function ready(waitFor) {
  const settled = `(() => {
    const seen = (window.__settled ??= { length: -1, same: 0 })
    const length = document.body?.textContent.length ?? 0
    seen.same = length > 0 && length === seen.length ? seen.same + 1 : 0
    seen.length = length
    return seen.same >= 2
  })()`
  return `(() => { try { return document.readyState !== 'loading' && !!(${waitFor?.trim() || settled}\n) } catch { return false } })()`
}

async function start() {
  const profile = await mkdtemp(join(tmpdir(), 'openclipper-'))
  const chrome = spawn(required(), ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--mute-audio', 'about:blank'], {
    stdio: ['ignore', 'ignore', 'pipe'],
  })
  const exited = new Promise((resolve) => chrome.once('exit', resolve))
  const address = await new Promise((resolve, reject) => {
    let said = ''
    chrome.once('error', reject)
    chrome.once('exit', () => reject(new Error(`Chrome didn't start: ${said.trim().split('\n').at(-1)}`)))
    chrome.stderr.on('data', (chunk) => {
      said += chunk
      const found = /DevTools listening on (ws:\S+)/.exec(said)
      if (found) resolve(found[1])
    })
  })

  const socket = new WebSocket(address)
  await new Promise((resolve, reject) => {
    socket.onopen = resolve
    socket.onerror = () => reject(new Error("Chrome's DevTools didn't answer"))
  })
  const waiting = new Map()
  let last = 0
  socket.onmessage = ({ data }) => {
    const { id, result, error } = JSON.parse(data)
    const call = waiting.get(id)
    if (!call) return
    waiting.delete(id)
    if (error) call.reject(new Error(error.message))
    else call.resolve(result)
  }
  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      waiting.set(++last, { resolve, reject })
      socket.send(JSON.stringify({ id: last, method, params, sessionId }))
    })
  const close = async () => {
    socket.close()
    chrome.kill()
    await exited
    await rm(profile, { recursive: true, force: true, maxRetries: 5 })
  }
  return { send, close }
}
