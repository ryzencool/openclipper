// A first guess at a page's rules, to be corrected by who knows the page.
import { DOMParser } from './dom.mjs'

const NOT_TEXT = 'script, style, noscript, template, nav, header, footer, aside, form, button, svg, iframe'

/** Where a page's text, title, author and date are; null when it holds no text. */
export function guess(html, url) {
  const doc = new DOMParser().parseFromString(html)
  const content = (name) => doc.querySelector(`meta[property="${name}"], meta[name="${name}"]`)?.getAttribute('content')?.trim() ?? ''
  const found = { site: content('og:site_name').slice(0, 40) || '', title: selectorFor(doc, doc.querySelector('h1')) }
  for (const element of Array.from(doc.querySelectorAll(NOT_TEXT))) element.remove()

  // The element whose own paragraphs hold the most.
  const held = new Map()
  for (const element of doc.querySelectorAll('p, h2, h3, li, pre, blockquote, section > span')) {
    const length = element.textContent.trim().length
    // A paragraph tells of its parent, and, less, of what holds that.
    for (let [up, share] = [element.parentElement, 1]; up && share > 0.2 && !['body', 'html'].includes(up.localName); up = up.parentElement, share *= 0.7) {
      held.set(up, (held.get(up) ?? 0) + length * share)
    }
  }
  const [best] = [...held].sort(([, a], [, b]) => b - a)
  if (!best || best[1] < 80) return null
  const rules = { content: selectorFor(doc, best[0]) }
  if (found.title) rules.title = found.title
  const author = pick(doc, ['[rel=author]', '[itemprop=author]', '.author-name', '.author', '.byline'])
  if (author && !content('author')) rules.author = author
  if (!content('article:published_time') && doc.querySelector('time[datetime]')) rules.published = 'time@datetime'
  return { rules, length: best[0].textContent.trim().length, site: found.site, url }
}

function pick(doc, selectors) {
  return selectors.find((selector) => {
    const text = doc.querySelector(selector)?.textContent.trim() ?? ''
    return text && text.length < 40
  })
}

/** A short selector whose first match is `element`, by names that look written by a person. */
function selectorFor(doc, element) {
  if (!element) return ''
  const steady = (name) => /^[a-z][a-z-]*(_[a-z-]+)*$/i.test(name) && !/^(css|sc|jsx?)-/.test(name) && !/[a-z][A-Z].*[A-Z]/.test(name)
  const own = [
    ...['article', 'main', 'h1'].filter((name) => element.localName === name),
    ...(steady(element.id) ? [`#${element.id}`] : []),
    ...['itemprop', 'data-testid'].filter((name) => /^[\w-]+$/.test(element.getAttribute(name) ?? '')).map((name) => `[${name}=${element.getAttribute(name)}]`),
    ...Array.from(element.classList).filter(steady).map((name) => `.${name}`),
  ]
  const alone = own.find((selector) => doc.querySelectorAll(selector).length === 1) ?? own.find((selector) => doc.querySelector(selector) === element)
  if (alone) return alone
  const parent = element.parentElement && element.parentElement.localName !== 'body' ? selectorFor(doc, element.parentElement) : 'body'
  return `${parent} > ${element.localName}`
}

/** `/posts/2026/a-title-42` → `/posts/*`; a query that names the page is kept as `name=*`. */
export function patternOf(url) {
  const parts = url.pathname.split('/').filter(Boolean)
  const varies = (part, index) => index === parts.length - 1 || /\d/.test(part) || part.length > 24
  const path = parts.map((part, index) => (varies(part, index) ? '*' : decodeURIComponent(part)))
  const query = [...url.searchParams.keys()].find((name) => /^(id|p|aid|tid|sn|article_?id)$/i.test(name))
  // With the page named by its query, the path stays as it is.
  if (query) return `${url.pathname}?${query}=*`
  return `/${path.join('/').replace(/\*(\/\*)+/g, '*')}` || '/*'
}

/** A page with the structure `rules` rely on and made-up text. */
export function skeleton(rules) {
  const title = one(rules.title) || 'h1'
  return `<!doctype html>
<html>
  <head>
    <title>An example title</title>
    <meta name="description" content="What the example is about.">
    <meta property="article:published_time" content="2026-01-02T03:04:05+08:00">
    <meta name="author" content="An Author">
  </head>
  <body>
    ${element(title, 'An example title')}
    ${element(one(rules.content), '\n      <p>The first paragraph, with <a href="/other">a link</a>.</p>\n      <p><img src="/picture.png" alt=""></p>\n      <p>The last paragraph.</p>\n    ')}
  </body>
</html>
`
}

function one(selector) {
  return [selector ?? ''].flat()[0].replace(/@[\w:-]+$/, '')
}

/** The elements a simple selector (`main > .post`) names, around `inside`. */
function element(selector, inside) {
  return selector
    .split(/\s*>\s*|\s+/)
    .filter((step) => step && step !== 'body')
    .reduceRight((held, step) => {
      const [, name = '', id = '', , attribute = '', value = ''] = /^([a-z][\w-]*)?(?:#([\w-]+))?(?:\.([\w-]+))?(?:\[([\w-]+)=([\w-]+)\])?$/i.exec(step) ?? []
      const classes = [...step.matchAll(/\.([\w-]+)/g)].map((match) => match[1]).join(' ')
      const tag = name || 'div'
      return `<${tag}${id ? ` id="${id}"` : ''}${classes ? ` class="${classes}"` : ''}${attribute ? ` ${attribute}="${value}"` : ''}>${held}</${tag}>`
    }, inside)
}
