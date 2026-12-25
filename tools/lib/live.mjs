// The real network, as a phone's app has it.
import { pathToFileURL } from 'node:url'
import { onMedia } from '../../lib/links.ts'
import { browser, dumpDom } from './chrome.mjs'
import { plugin } from './plugin.mjs'
import { rendererOf, runtime } from './runtime.mjs'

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

/** Why the videos or their sound behind `link` can't be had; '' when all can, or the site has none. */
export async function mediaFailure(site, link, network) {
  if (!site.media || !onMedia(site.media.links, link)) return ''
  const { default: source } = await import(pathToFileURL(site.media.script).href)
  const ask = (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(15_000) })
  for (const kind of ['video', 'audio']) {
    const found = await source.find({ url: link, kind, fetch: ask, render: rendererOf(network) })
    if (found.reason) return `${kind}: ${found.reason}`
    for (const { urls, headers } of found) {
      const response = await ask(urls[0], { headers: { ...headers, Range: 'bytes=0-15' } })
      const start = Buffer.from(await response.arrayBuffer()).toString('latin1')
      if (response.status !== 206 || !start.includes('ftyp')) return `${kind}: ${response.status}, not an MP4`
    }
  }
  return ''
}
