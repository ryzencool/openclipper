// CSDN blog posts: the article is in the page's source (`#content_views`); the
// author and the post's tags come from its JSON-LD and script variables.
import { summary, tag } from '../../lib/body.ts'
import type { Site } from '../../lib/site.ts'
import { beijing, getPage, ldJson, meta, onHost, parse, text, toMarkdown } from '../../lib/article.ts'

const ARTICLE = /\/article\/details\/\d+/

function scriptVar(html: string, name: string): string {
  const match = new RegExp(`var\\s+${name}\\s*=\\s*"((?:[^"\\\\]|\\\\.)*)"`).exec(html)
  if (!match) return ''
  try {
    return JSON.parse(`"${match[1]}"`)
  } catch {
    return match[1]
  }
}

export default {
  matches: (url) => onHost(url, 'csdn.net') && ARTICLE.test(url),
  async read(ctx) {
    const link = ctx.url.split('#')[0]
    // CSDN sometimes answers with a script challenge (HTTP 521) instead of the
    // page: ask again as a computer, then let a web view pass it.
    let page = await getPage(ctx, link)
    if (!page?.html.includes('content_views')) page = await getPage(ctx, link, { desktop: true })
    if (!page?.html.includes('content_views')) {
      const drawn = await ctx.render(link, { userAgent: 'mobile', waitFor: "!!document.querySelector('#content_views')", timeout: 15_000 })
      page = drawn ? { ...drawn, status: 200 } : null
    }
    if (!page?.html.includes('content_views')) return null
    const { html, url } = page
    const doc = parse(html)
    const content = doc.querySelector('#content_views') ?? doc.querySelector('#article .article_content')
    if (!content) return null
    const markdown = toMarkdown(content, url, [
      'link',
      '.pre-numbering',
      '.hljs-button',
      '.code-highlight-cover',
      '.hide-preCode-box',
      '.signin',
      'svg',
    ])
    if (!markdown) return null
    const ld = ldJson(doc).find((item) => item['@type'] === 'Article') ?? {}
    const title =
      scriptVar(html, 'articleTitle') ||
      text(doc.querySelector('#articleContentId, .title-article, h1')) ||
      meta(doc, 'og:title').replace(/-CSDN博客$/, '')
    const author = scriptVar(html, 'nickName') || (Array.isArray(ld.author) ? ld.author[0]?.name : ld.author?.name) || ''
    const tags = String(ld.keywords ?? '')
      .split(/[,，]/)
      .map(tag)
      .filter(Boolean)
    return {
      title,
      author,
      published: beijing(meta(doc, 'article:published_time') || ld.datePublished || ''),
      description: summary(markdown),
      site: 'CSDN',
      url: meta(doc, 'og:url') || url,
      tags,
      markdown,
    }
  },
} satisfies Site
