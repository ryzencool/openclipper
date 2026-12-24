// The real network, as a phone's app has it.
import { browser, dumpDom } from './chrome.mjs'
import { plugin } from './plugin.mjs'
import { runtime } from './runtime.mjs'

/**
 * Reads links with `sites` over the network; call `close()` when done.
 * `plain`: pages are drawn by `chrome --dump-dom`.
 */
export async function live(sites, { onRequest = () => {}, plain = false } = {}) {
  const chrome = browser()
  const network = {
    async fetch(url, init) {
      const timeout = AbortSignal.timeout(15_000)
      const started = Date.now()
      const response = await fetch(url, { ...init, signal: init.signal ? AbortSignal.any([init.signal, timeout]) : timeout })
      onRequest({ kind: 'fetch', url, status: response.status, ms: Date.now() - started })
      return response
    },
    async render(url, options) {
      const started = Date.now()
      const drawn = await (plain ? dumpDom : chrome.render)(url, options)
      onRequest({ kind: 'render', url: drawn?.url ?? url, status: drawn ? `${drawn.html.length} chars` : 'nothing', ms: Date.now() - started })
      return drawn
    },
  }
  return { ...runtime(await plugin(sites), network), network, close: chrome.close }
}
