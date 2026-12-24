// The tools' stand-in for the app's runtime: what docs promise a script and rules.
import assert from 'node:assert/strict'
import { it } from 'node:test'
import { DESKTOP_UA, MOBILE_UA, runtime } from '../tools/lib/runtime.mjs'

const PAGE = `<html><head>
<title>From the title - Example</title>
<meta property="og:title" content="A page | Example"><meta property="og:site_name" content="Example">
<script type="application/ld+json">{"@type":"NewsArticle","author":{"name":"An Author"},"datePublished":"2026-01-02","keywords":["one","two words"]}</script>
</head><body><article><h1>A page</h1><p>Text with <a href="/more">more</a>.</p><p class="ad">Buy</p>
<img src="data:image/gif;base64,R0" data-photo="//img.example.com/a.jpg" alt=""></article></body></html>`

function reader({ rules, script, pages = {}, drawn = {} }) {
  const site = { id: 'example', hosts: ['example.com'], ...(rules ? { rules } : {}) }
  const webClip = { ...(script ? { script: 'example.js' } : {}), sites: [site] }
  const asked = []
  const network = {
    async fetch(url, init) {
      asked.push(['fetch', url, init.headers.get('user-agent')])
      if (!(url in pages)) throw new TypeError('Load failed')
      const { body = pages[url], status = 200 } = typeof pages[url] === 'object' ? pages[url] : {}
      return Object.defineProperty(new Response(body, { status }), 'url', { value: url })
    },
    async render(url, options) {
      asked.push(['render', url, options.userAgent, options.waitFor])
      return drawn[url] ? { html: drawn[url], url } : null
    },
  }
  const files = new Map([['manifest.json', JSON.stringify({ contributes: { webClip } })], ['example.js', script ? `atomdSites.register({ id: 'example', ${script} })` : '']])
  return { asked, clip: (url = 'https://example.com/1', options) => runtime(files, network).clip(url, options) }
}

it('rules read the page, and what they leave out comes from its metadata', async () => {
  const { clip, asked } = reader({ rules: { content: 'article', remove: ['.ad'], lazyImage: 'data-photo' }, pages: { 'https://example.com/1': PAGE } })
  const note = await clip()
  assert.equal(note.title, 'A page')
  assert.equal(note.author, 'An Author')
  assert.equal(note.published, '2026-01-02')
  assert.equal(note.site, 'Example')
  assert.equal(note.markdown, 'Text with [more](https://example.com/more).\n\n![](https://img.example.com/a.jpg)')
  assert.deepEqual(asked, [['fetch', 'https://example.com/1', DESKTOP_UA]])
})

it('rules draw a page whose source lacks the text', async () => {
  const { clip, asked } = reader({ rules: { content: ['.post', 'article'], userAgent: 'mobile' }, pages: { 'https://example.com/1': '<div id="app"></div>' }, drawn: { 'https://example.com/1': PAGE } })
  assert.equal((await clip()).title, 'A page')
  assert.deepEqual(asked[1], ['render', 'https://example.com/1', MOBILE_UA, `document.querySelector(".post") || document.querySelector("article")`])
})

it('rules say why a page cannot be read', async () => {
  const at = (status) => reader({ rules: { content: 'article' }, pages: { 'https://example.com/1': { status, body: '' } } }).clip()
  assert.equal((await at(404)).reason, 'gone')
  assert.equal((await at(401)).reason, 'login')
  assert.equal((await at(429)).reason, 'blocked')
  assert.equal((await reader({ rules: { content: 'article' } }).clip()).reason, 'network')
})

it('a script gets the helpers, and none of Node', async () => {
  const { clip } = reader({
    script: `async read({ url, language, fetch, parse, markdown, meta, summary }) {
      const doc = parse(await (await fetch(url)).text())
      const body = markdown(doc.querySelector('article'), { remove: ['h1', '.ad'], lazyImage: 'data-photo' })
      return { ...meta(doc), site: [language, typeof process, typeof require].join(' '), description: summary(body), markdown: body, tags: ['a b', '#c'] }
    }`,
    pages: { 'https://example.com/1': PAGE },
  })
  const note = await clip(undefined, { language: 'en' })
  assert.equal(note.site, 'en undefined undefined')
  assert.equal(note.description, 'Text with more.')
})

it('a script passes, gives up, breaks or takes too long', async () => {
  const run = (script, options) => reader({ script }).clip(undefined, options)
  assert.equal(await run('matches: () => false, read() {}'), null)
  assert.equal((await run('read: () => null')).reason, 'unreadable')
  assert.equal((await run("read: () => ({ reason: 'gone' })")).reason, 'gone')
  assert.equal((await run("read: () => ({ reason: 'sold out' })")).reason, 'unreadable')
  assert.equal((await run("read() { throw new Error('no') }")).error.message, 'no')
  assert.equal((await run('read: ({ url, fetch }) => fetch(url)')).reason, 'network')
  assert.equal((await run('read: () => new Promise(() => {})', { limit: 20 })).reason, 'timeout')
})

it('an http link is read over https, a link of another host by nobody', async () => {
  const { clip } = reader({ rules: { content: 'article' }, pages: { 'https://example.com/1': PAGE } })
  assert.equal((await clip('http://example.com/1')).title, 'A page')
  assert.equal(await clip('https://example.org/1'), null)
})
