// What the article sites share: a page fetched as a phone or desktop browser,
// its meta tags and embedded JSON, and a part of it as Markdown, settled.
import { convertWebContentHtmlToMarkdown } from './engine/webToMarkdown/markdown.ts'
import { normalizeWebContentHtml } from './engine/webToMarkdown/normalizeContent.ts'
import { settle } from './body.ts'
import { MOBILE_UA, type SiteContext } from './site.ts'

const DESKTOP_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

type Page = { html: string; url: string; status: number }

/** The page's source; null when it can't be had. `desktop` asks as a computer does. */
export async function getPage(
  ctx: SiteContext,
  url: string,
  options: { desktop?: boolean; headers?: Record<string, string> } = {},
): Promise<Page | null> {
  try {
    const response = await ctx.fetch(url, {
      headers: {
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
        'User-Agent': options.desktop ? DESKTOP_UA : MOBILE_UA,
        ...(options.headers ?? {}),
      },
    })
    const html = await response.text()
    return { html, url: response.url || url, status: response.status }
  } catch {
    return null
  }
}

/** JSON from the network; null when it isn't. */
export async function getJson<T = any>(ctx: SiteContext, url: string, init: RequestInit = {}): Promise<T | null> {
  try {
    const response = await ctx.fetch(url, init)
    if (!response.ok) return null
    return (await response.json()) as T
  } catch {
    return null
  }
}

export function parse(html: string): Document {
  return new DOMParser().parseFromString(html, 'text/html')
}

/** The first `<meta name|property=…>` of `names` that has content. */
export function meta(doc: Document, ...names: string[]): string {
  for (const name of names) {
    const el = doc.querySelector(`meta[name="${name}"], meta[property="${name}"], meta[itemprop="${name}"]`)
    const content = el?.getAttribute('content')?.trim()
    if (content) return content
  }
  return ''
}

export function text(el: Element | null | undefined): string {
  return (el?.textContent ?? '').replace(/\s+/g, ' ').trim()
}

/** Every JSON-LD object of the page, `@graph`s flattened. */
export function ldJson(doc: Document): any[] {
  const out: any[] = []
  for (const script of Array.from(doc.querySelectorAll('script[type="application/ld+json"]'))) {
    try {
      const value = JSON.parse(script.textContent ?? '')
      for (const item of [value].flat()) {
        if (item && Array.isArray(item['@graph'])) out.push(...item['@graph'])
        else if (item) out.push(item)
      }
    } catch {
      // Not JSON.
    }
  }
  return out
}

/**
 * The JSON value that follows `marker` (`window.__INITIAL_STATE__=`) in the
 * page's source, by matching its brackets; null when there's none.
 */
export function jsonAfter(source: string, marker: string | RegExp): any {
  let start: number
  if (typeof marker === 'string') {
    const at = source.indexOf(marker)
    if (at < 0) return null
    start = at + marker.length
  } else {
    const match = marker.exec(source)
    if (!match) return null
    start = match.index + match[0].length
  }
  while (start < source.length && source[start] !== '{' && source[start] !== '[') {
    if (!/[\s=:(]/.test(source[start])) return null
    start++
  }
  let depth = 0
  let quote = ''
  for (let i = start; i < source.length; i++) {
    const c = source[i]
    if (quote) {
      if (c === '\\') i++
      else if (c === quote) quote = ''
      continue
    }
    if (c === '"' || c === "'") quote = c
    else if (c === '{' || c === '[') depth++
    else if (c === '}' || c === ']') {
      depth--
      if (depth === 0) {
        const raw = source.slice(start, i + 1)
        try {
          return JSON.parse(raw)
        } catch {
          try {
            // `undefined` where JSON wants a value (Vue/Nuxt states).
            return JSON.parse(raw.replace(/:\s*undefined\b/g, ':null'))
          } catch {
            return null
          }
        }
      }
    }
  }
  return null
}

const LAZY_SRC = ['data-src', 'data-original', 'data-actualsrc', 'data-original-src', 'data-lazy-src', 'data-url', 'original', 'data-ks-lazyload']

/** Pictures take their real source (lazy loaders keep it in `data-*`), links and pictures become absolute. */
function fixMedia(root: Element, base: string): void {
  for (const img of Array.from(root.querySelectorAll('img'))) {
    let src = ''
    for (const name of LAZY_SRC) {
      const value = img.getAttribute(name)
      if (value && !value.startsWith('data:')) {
        src = value
        break
      }
    }
    const current = img.getAttribute('src') ?? ''
    if (!src && current && !current.startsWith('data:')) src = current
    if (!src) {
      img.remove()
      continue
    }
    img.setAttribute('src', absolute(src, base))
    img.removeAttribute('srcset')
  }
  for (const a of Array.from(root.querySelectorAll('a[href]'))) {
    const href = a.getAttribute('href') ?? ''
    if (/^javascript:/i.test(href)) a.removeAttribute('href')
    else if (href && !href.startsWith('#')) a.setAttribute('href', absolute(href, base))
  }
}

export function absolute(url: string, base: string): string {
  const trimmed = url.trim()
  if (trimmed.startsWith('//')) return `https:${trimmed}`
  try {
    return new URL(trimmed, base).href
  } catch {
    return trimmed
  }
}

/** An element (or HTML) as the note's body: `drop` removed first, pictures fixed, settled. */
export function toMarkdown(content: Element | string, base: string, drop: string[] = []): string {
  let root: Element
  if (typeof content === 'string') {
    root = parse(`<div id="atomd-root">${content}</div>`).querySelector('#atomd-root') as Element
  } else {
    root = content.cloneNode(true) as Element
  }
  const selectors = ['script', 'style', 'noscript', 'iframe:not([src*="player"])', 'button', ...drop]
  for (const el of Array.from(root.querySelectorAll(selectors.join(',')))) el.remove()
  fixMedia(root, base)
  const html = normalizeWebContentHtml(root.innerHTML, base)
  return settle(convertWebContentHtmlToMarkdown(html))
}

/** `published` as `YYYY-MM-DD HH:mm` in Beijing time, from seconds, milliseconds or a date string. */
export function beijing(value: unknown): string {
  if (value === null || value === undefined || value === '') return ''
  let date: Date
  if (typeof value === 'number' || /^\d{9,13}$/.test(String(value))) {
    const n = Number(value)
    date = new Date(n < 1e12 ? n * 1000 : n)
  } else {
    const s = String(value).trim()
    // A local time without a zone is Beijing's already.
    const local = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?)?$/.exec(s)
    if (local) return local[2] ? `${local[1]} ${local[2]}` : local[1]
    date = new Date(s)
  }
  if (Number.isNaN(date.getTime())) return String(value)
  const shifted = new Date(date.getTime() + 8 * 3600_000)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())} ${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}`
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase()
  } catch {
    return ''
  }
}

export function onHost(url: string, ...hosts: string[]): boolean {
  const host = hostOf(url)
  return hosts.some((h) => host === h || host.endsWith(`.${h}`))
}
