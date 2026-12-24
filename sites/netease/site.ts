// 网易 (163.com) articles: the computer page (`.post_body`); a phone or app
// link (m.163.com, c.m.163.com/news/a/…) is read through it, the article's id
// being the same.
import { summary } from '../../lib/body.ts'
import type { Site } from '../../lib/site.ts'
import { beijing, getPage, meta, onHost, parse, text, toMarkdown } from '../../lib/article.ts'

const ID = /\/(?:article|a)\/([0-9A-Z]{16})(?:\.html)?/

function idOf(url: string): string {
  try {
    return ID.exec(new URL(url).pathname)?.[1] ?? ''
  } catch {
    return ''
  }
}

/** The computer page: the link itself when it is one, else `/dy/article/<id>.html` (redirected to its channel). */
function desktopUrl(url: string, id: string): string {
  try {
    const parsed = new URL(url)
    if (parsed.hostname === 'www.163.com' && /\/article\//.test(parsed.pathname)) return `https://www.163.com${parsed.pathname}`
  } catch {
    // Below.
  }
  return `https://www.163.com/dy/article/${id}.html`
}

export default {
  matches: (url) => onHost(url, '163.com') && Boolean(idOf(url)),
  async read(ctx) {
    const id = idOf(ctx.url)
    if (!id) return null
    const page = await getPage(ctx, desktopUrl(ctx.url, id), { desktop: true })
    if (!page || page.status >= 400) return null
    const doc = parse(page.html)
    const body = doc.querySelector('.post_body')
    if (!body) return null
    const markdown = toMarkdown(body, page.url, ['.post_statement', '.otitle', '.ep-source', '[class*="post_ad"]', '.ne-ad', '.bjh-p:empty'])
    if (!markdown) return null
    const info = doc.querySelector('.post_info')
    const source =
      text(info?.querySelector('a[href*="/dy/media/"]')) ||
      /来源[:：]\s*([^\s　]+)/.exec(text(info))?.[1] ||
      text(doc.querySelector('.post_wemedia_name'))
    const published = meta(doc, 'article:published_time') || /\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?/.exec(text(info))?.[0] || ''
    return {
      title: text(doc.querySelector('.post_title, h1')) || meta(doc, 'og:title'),
      author: source || meta(doc, 'article:author', 'author'),
      published: beijing(published),
      description: summary(markdown),
      site: '网易',
      url: meta(doc, 'og:url') || page.url,
      markdown,
    }
  },
} satisfies Site
