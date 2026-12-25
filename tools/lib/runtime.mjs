// The app's clip runtime (`atomdSites`, version 2) for tests and the terminal:
// what docs give a site's script or rules, over whatever network it is handed.
// It reads the built plugin, so what is tested is what ships.
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import v8 from 'node:v8'
import vm from 'node:vm'
import { DOMParser, emptyPage } from './dom.mjs'
import { reads } from './sites.mjs'

// Node 24.16 now and then crashes (SIGSEGV) when a garbage collection lands in
// the first call of a function its baseline compiler just compiled, which a
// new context per clip makes likely. The tools don't need that compiler.
v8.setFlagsFromString('--no-sparkplug')

/** Markdown comes from Defuddle in the app too. */
const DEFUDDLE = new vm.Script(readFileSync(createRequire(import.meta.url).resolve('defuddle/full'), 'utf8'))

export const DESKTOP_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15'
export const MOBILE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1'
export const REASONS = ['login', 'gone', 'blocked', 'timeout', 'network', 'unreadable']

/** All a clip may take. */
const LIMIT = 25_000

/**
 * A reader over `files`, the built plugin.
 *
 * `network.fetch(url, init)` is a `fetch` without CORS; `network.render(url,
 * { userAgent, waitFor, timeout })` gives `{ html, url }` or null, `userAgent`
 * whole and `waitFor` a script expression.
 */
export function runtime(files, network) {
  const { script, sites } = JSON.parse(files.get('manifest.json')).contributes.webClip

  /** The first site that reads `link` and what it made of it; null when none does. */
  async function clip(link, { language = 'zh-CN', limit = LIMIT } = {}) {
    const url = new URL(link.replace(/^http:/i, 'https:')).href
    for (const site of sites) {
      if (!reads({ hosts: site.hosts, patterns: site.patterns ?? [] }, new URL(url))) continue
      const context = contextOf(url, language, network)
      const reader = site.rules ? { read: () => readRules(site.rules, context) } : register(files.get(script), site.id, context)
      if (reader.matches && !reader.matches(url)) continue
      const work = Promise.resolve()
        .then(() => reader.read(context.site))
        .catch((error) => ({ reason: REASONS.includes(error?.reason) ? error.reason : 'unreadable', error }))
      return { extractor: site.id, ...finish(await within(limit, work), url) }
    }
    return null
  }

  return { clip }
}

async function within(limit, work) {
  let timer
  const late = new Promise((resolve) => {
    timer = setTimeout(() => resolve({ reason: 'timeout' }), limit)
  })
  try {
    return await Promise.race([work, late])
  } finally {
    clearTimeout(timer)
  }
}

function finish(note, url) {
  if (!text(note?.markdown)) return { reason: REASONS.includes(note?.reason) ? note.reason : 'unreadable', ...(note?.error ? { error: note.error } : {}) }
  const markdown = String(note.markdown).trim()
  return {
    title: text(note.title),
    author: text(note.author),
    published: dateOf(note.published),
    description: text(note.description),
    site: text(note.site),
    url: text(note.url) || url,
    tags: tagsOf(note.tags),
    // The body's first picture, else the note's own.
    image: /!\[[^\]]*\]\((https?:\/\/[^\s)]+)/.exec(markdown)?.[1] ?? text(note.image),
    markdown,
  }
}

// ---- What a script runs in -------------------------------------------------------

/** A web view's page: the DOM and the basics, nothing of Node, no `fetch` of its own. */
function contextOf(url, language, network) {
  const page = {
    ...emptyPage(),
    DOMParser,
    ...{ URL, URLSearchParams, Headers, Response, DOMException, AbortController, TextDecoder, TextEncoder, atob, btoa, setTimeout, clearTimeout },
    console,
    location: new URL('https://share.atomd.invalid/'),
  }
  page.window = page.self = page
  vm.createContext(page)
  DEFUDDLE.runInContext(page)
  const PageTypeError = vm.runInContext('TypeError', page)

  /** Where each parsed page's links start from. */
  const bases = new WeakMap()
  const parse = (html, at = url) => {
    const doc = new DOMParser().parseFromString(html)
    bases.set(doc, resolved(doc.querySelector('base[href]')?.getAttribute('href') ?? '', at) || at)
    return doc
  }
  const markdown = (source, options) => toMarkdown(source, options ?? {}, { url, bases, parse, convert: page.Defuddle.createMarkdownContent })
  const fetch = async (input, init = {}) => {
    const headers = new Headers(init.headers ?? {})
    if (!headers.has('user-agent')) headers.set('user-agent', DESKTOP_UA)
    if (!headers.has('accept-language')) headers.set('accept-language', acceptLanguage(language))
    try {
      return await network.fetch(new URL(input).href.replace(/^http:/, 'https:'), { ...init, headers })
    } catch (error) {
      throw Object.assign(new PageTypeError(error?.message ?? String(error)), { reason: error?.name === 'AbortError' ? 'timeout' : (error?.reason ?? 'network') })
    }
  }
  const render = rendererOf(network)
  const meta = (doc) => metaOf(doc, bases.get(doc) ?? url)
  return { page, site: { url, language, fetch, render, parse, markdown, meta, jsonLd, summary, tags: tagsOf } }
}

function register(script, id, { page }) {
  let found
  page.atomdSites = {
    version: 2,
    register(site) {
      if (site.id === id) found = site
    },
    registerFormat() {},
  }
  vm.runInContext(script, page)
  if (typeof found?.read !== 'function') throw new Error(`the script registers no site \`${id}\``)
  return found
}

function acceptLanguage(language) {
  const base = language.split('-')[0]
  return [...new Set([language, `${base};q=0.9`, 'en;q=0.6'])].filter((one) => one !== `${language};q=0.9`).join(',')
}

// ---- Rules --------------------------------------------------------------------------

async function readRules(rules, { site: ctx }) {
  const userAgent = rules.userAgent ?? 'desktop'
  let reason = ''
  if (!rules.render) {
    const response = await ctx.fetch(ctx.url, { headers: { Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8', 'User-Agent': userAgent === 'mobile' ? MOBILE_UA : DESKTOP_UA } })
    reason = reasonOf(response.status)
    if (reason === 'gone') return { reason }
    const at = response.url || ctx.url
    const note = reason ? null : ruled(rules, ctx.parse(await response.text(), at), at, ctx)
    if (note) return note
  }
  const waitFor = [rules.waitFor ?? rules.content].flat().map((selector) => `document.querySelector(${JSON.stringify(selector)})`).join(' || ')
  const drawn = await ctx.render(ctx.url, { userAgent, waitFor })
  return (drawn && ruled(rules, ctx.parse(drawn.html, drawn.url), drawn.url, ctx)) || { reason: reason || 'unreadable' }
}

function reasonOf(status) {
  if (status < 400) return ''
  if (status === 401) return 'login'
  if (status === 404 || status === 410) return 'gone'
  return [403, 429, 451, 503].includes(status) ? 'blocked' : 'unreadable'
}

/** The page by `rules`, what they leave out from the page's own description of itself. */
function ruled(rules, doc, url, ctx) {
  const page = ctx.meta(doc)
  const note = {
    title: values(doc, rules.title)[0] || page.title,
    author: values(doc, rules.author).join(', ') || page.author,
    published: values(doc, rules.published)[0] || page.published,
    description: values(doc, rules.description)[0] || page.description,
    site: rules.site || page.site,
    tags: rules.tags ? values(doc, rules.tags) : page.tags,
    image: page.image,
    url,
  }
  for (const selector of rules.remove ?? []) for (const element of doc.querySelectorAll(selector)) element.remove()
  for (const selector of [rules.content].flat()) {
    const found = Array.from(doc.querySelectorAll(selector))
    const outermost = found.filter((element) => !found.some((other) => other !== element && other.contains(element)))
    const markdown = withoutTitle(ctx.markdown(outermost, { lazyImage: rules.lazyImage }), note.title)
    if (markdown) return { ...note, markdown }
  }
  return null
}

/** What the first selector that finds something finds. */
function values(doc, selectors) {
  for (const given of [selectors ?? []].flat()) {
    const [, selector, attribute] = /^(.*?)(?:@([\w:-]+))?$/s.exec(given)
    const found = Array.from(doc.querySelectorAll(selector), (element) => {
      if (attribute) return text(element.getAttribute(attribute))
      if (element.localName === 'meta') return text(element.getAttribute('content'))
      return text((element.localName === 'time' && element.getAttribute('datetime')) || element.textContent)
    }).filter(Boolean)
    if (found.length) return [...new Set(found)]
  }
  return []
}

function withoutTitle(markdown, title) {
  const bare = (value) => value.replace(/[\s#*_`\\]/g, '')
  const heading = /^#{1,2}\s+(.+)\n*/.exec(markdown)
  return heading && bare(heading[1]) === bare(title) ? markdown.slice(heading[0].length) : markdown
}

// ---- The helpers --------------------------------------------------------------------

const LAZY = ['data-src', 'data-original', 'data-lazy-src', 'data-original-src', 'data-actualsrc']

function toMarkdown(source, { remove = [], lazyImage }, tools) {
  if (Array.isArray(source)) return source.map((one) => toMarkdown(one, { remove, lazyImage }, tools)).filter(Boolean).join('\n\n')
  if (!source) return ''
  const root = typeof source === 'string' ? tools.parse(source).body : (source.body ?? source).cloneNode(true)
  const base = tools.bases.get(source.ownerDocument ?? source) ?? tools.url
  for (const element of root.querySelectorAll(['script', 'style', 'noscript', 'template', ...remove].join(','))) element.remove()
  for (const image of root.localName === 'img' ? [root] : root.querySelectorAll('img')) {
    const src = resolved(imageSource(image, lazyImage), base)
    if (/^(https?|data):/.test(src)) image.setAttribute('src', src)
    else image.remove()
    image.removeAttribute('srcset')
  }
  for (const link of root.querySelectorAll('a[href]')) {
    const href = resolved(link.getAttribute('href'), base)
    if (/^(https?|mailto|tel):/.test(href)) link.setAttribute('href', href)
    else link.removeAttribute('href')
  }
  return withoutAltLines(tools.convert(root.outerHTML, base)).trim()
}

function imageSource(image, lazyImage) {
  for (const name of [lazyImage, ...LAZY]) {
    const value = name ? text(image.getAttribute(name)) : ''
    if (/^(?!data:)[^\s{[]*[/.]\S*$/.test(value)) return value
  }
  const src = text(image.getAttribute('src'))
  // A short `data:` picture only holds the place of one loaded later.
  if (src && !(src.startsWith('data:') && src.length < 4096)) return src
  const largest = text(image.getAttribute('srcset') || image.getAttribute('data-srcset')).split(/,\s+/).pop()
  return largest.split(' ')[0]
}

/** Without the line under a picture that only repeats its alt text. */
function withoutAltLines(markdown) {
  let alt = null
  const kept = markdown.split('\n').filter((line) => {
    const words = line.trim()
    if (!words) return true
    const repeats = words === alt
    alt = repeats ? null : (/^!\[([^\]]*)\]\([^)]*\)$/.exec(words)?.[1].trim() ?? null)
    return !repeats
  })
  return kept.join('\n').replace(/\n{3,}/g, '\n\n')
}

function jsonLd(doc) {
  const found = []
  const add = (value) => {
    if (Array.isArray(value)) return value.forEach(add)
    if (!value || typeof value !== 'object') return
    found.push(value)
    if (value['@graph']) add(value['@graph'])
  }
  for (const script of doc.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      add(JSON.parse(script.textContent))
    } catch {
      // Broken ones are common.
    }
  }
  return found
}

function metaOf(doc, url) {
  const content = (...names) => {
    for (const name of names) {
      for (const element of doc.querySelectorAll(`meta[property="${name}"], meta[name="${name}"], meta[itemprop="${name}"]`)) {
        const value = text(element.getAttribute('content'))
        if (value) return value
      }
    }
    return ''
  }
  const all = (value) => (Array.isArray(value) ? value : value ? [value] : [])
  const names = (value) => all(value).map((one) => text(one?.name ?? one)).filter((name) => name && !/^https?:/.test(name))
  const article = jsonLd(doc).find((one) => all(one['@type']).some((type) => /(Article|Posting|Report)$/.test(type))) ?? {}
  const image = content('og:image', 'twitter:image') || text(all(article.image).map((one) => one?.url ?? one)[0])
  const tagged = Array.from(doc.querySelectorAll('meta[property="article:tag"]'), (element) => element.getAttribute('content'))
  const byline = content('author', 'article:author')
  const site = beforeSeparator(content('og:site_name')) || names(article.publisher)[0] || ''
  return {
    title: withoutSite(content('og:title', 'twitter:title') || text(article.headline) || text(doc.querySelector('title')?.textContent), site, url, doc),
    author: names(article.author).join(', ') || (/^https?:/.test(byline) ? '' : byline),
    published: dateOf(article.datePublished || content('article:published_time', 'datePublished', 'pubdate', 'publishdate', 'publish_date', 'date') || doc.querySelector('time[datetime]')?.getAttribute('datetime')),
    description: content('og:description', 'description', 'twitter:description') || text(article.description),
    site,
    url: resolved(doc.querySelector('link[rel="canonical"]')?.getAttribute('href') || content('og:url'), url),
    image: image && resolved(image, url),
    tags: tagsOf(tagged.length ? tagged : typeof article.keywords === 'string' ? article.keywords.split(/[,，]/) : all(article.keywords)),
  }
}

const SEPARATORS = [' - ', ' | ', ' — ', ' – ', ' · ', ' :: ', '_']

function beforeSeparator(value) {
  return SEPARATORS.reduce((name, separator) => (name.indexOf(separator) > 0 ? name.slice(0, name.indexOf(separator)).trim() : name), value)
}

/** "Article - Site" → "Article". */
function withoutSite(title, site, url, doc) {
  const host = new URL(url).hostname.replace(/^www\./, '').toLowerCase()
  const said = Array.from(doc.querySelectorAll('meta[property="og:site_name"], meta[name="application-name"], meta[name="apple-mobile-web-app-title"]'), (element) => text(element.getAttribute('content')))
  const names = new Set([host, host.split('.').at(-2), ...[site, ...said].flatMap((name) => [name, ...SEPARATORS.filter((separator) => name.indexOf(separator) > 0).map((separator) => name.split(separator)[0].trim())])].filter(Boolean).map((name) => name.toLowerCase()))
  for (const separator of SEPARATORS) {
    const at = title.lastIndexOf(separator)
    const head = title.slice(0, at).trim()
    const tail = title.slice(at + separator.length).trim().toLowerCase()
    if (at > 0 && head.length >= 4 && tail.length <= 40 && names.has(tail)) return head
  }
  return title
}

function summary(markdown, length = 160) {
  const words = text(
    String(markdown ?? '')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/[#>*_`|]/g, ''),
  )
  const characters = Array.from(words)
  return characters.length <= length ? words : `${characters.slice(0, length).join('').trim()}…`
}

function tagsOf(given) {
  const tags = (Array.isArray(given) ? given : []).map((tag) => text(tag).replace(/^#+/, '').replace(/\s+/g, '_'))
  return [...new Set(tags)].filter((tag) => tag && tag !== 'clippings')
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

/** A date as notes keep it, `YYYY-MM-DD…`; what isn't one stays as it is. */
function dateOf(given) {
  const value = text(given)
  if (/^\d{4}-\d{2}-\d{2}/.test(value)) return value
  const day = (year, month, date) => [year, String(month).padStart(2, '0'), String(date).padStart(2, '0')].join('-')
  const month = (name) => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1
  const numbers = /(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})/.exec(value)
  if (numbers) return day(numbers[1], numbers[2], numbers[3])
  const american = /\b([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})/i.exec(value)
  if (american && month(american[1])) return day(american[3], month(american[1]), american[2])
  const british = /\b(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]{3,9})\.?,?\s+(\d{4})/i.exec(value)
  if (british && month(british[2])) return day(british[3], month(british[2]), british[1])
  return value
}

function text(value) {
  return value == null ? '' : String(value).replace(/\s+/g, ' ').trim()
}

function resolved(value, base) {
  return value && URL.canParse(value, base) ? new URL(value, base).href : ''
}

/** `render` as a site's scripts have it, over `network.render`. */
export function rendererOf(network) {
  return async (input, options = {}) => {
    const agent = options.userAgent || 'mobile'
    const drawn = await network.render(new URL(input).href, {
      userAgent: agent === 'mobile' ? MOBILE_UA : agent === 'desktop' ? DESKTOP_UA : agent,
      waitFor: options.waitFor ?? '',
      timeout: Math.max(1000, Math.min(Number(options.timeout) || 9000, 20_000)),
    })
    return drawn?.html ? { html: drawn.html, url: drawn.url || input } : null
  }
}
