// 站酷 works and articles: the page's
// `__NEXT_DATA__` carries the editor document, its pictures and videos.
import { convertZcoolHtmlToMarkdown } from '../../lib/engine/zcoolToMarkdown/markdown.ts'
import { parseZcoolHtml } from '../../lib/engine/zcoolToMarkdown/parse.ts'
import { parseZcoolLink } from '../../lib/engine/zcoolToMarkdown/url.ts'
import { dropTitle, settle, summary, tag } from '../../lib/body.ts'
import type { Site, SiteContext } from '../../lib/site.ts'
import { beijing, getPage } from '../../lib/article.ts'

const DRAWN = "!!document.getElementById('__NEXT_DATA__')"

function parsedOf(html: string, url: string): ReturnType<typeof parseZcoolHtml> | null {
  try {
    return parseZcoolHtml(html, { sourceUrl: url })
  } catch {
    return null
  }
}

async function fetched(ctx: SiteContext, url: string): Promise<ReturnType<typeof parseZcoolHtml> | null> {
  const page = await getPage(ctx, url, { desktop: true, headers: { Referer: 'https://www.zcool.com.cn/' } })
  return page && page.status < 400 ? parsedOf(page.html, url) : null
}

export default {
  matches: (url) => parseZcoolLink(url) !== null,
  async read(ctx) {
    const link = parseZcoolLink(ctx.url)
    if (!link) return null
    let parsed = await fetched(ctx, link.canonicalUrl)
    // Aliyun's WAF answers with a script check (`acw_sc__v2`) at times: a web view passes it.
    if (!parsed) {
      const drawn = await ctx.render(link.canonicalUrl, { userAgent: 'desktop', waitFor: DRAWN, timeout: 15_000 })
      parsed = drawn ? parsedOf(drawn.html, link.canonicalUrl) : null
    }
    if (!parsed) return null
    const markdown = dropTitle(settle(convertZcoolHtmlToMarkdown(parsed.contentHtml)), parsed.metadata.title)
    if (!markdown) return null
    const tags = [...parsed.metadata.category.split(/[/|>]/), ...parsed.metadata.tags].map(tag).filter(Boolean)
    return {
      title: parsed.metadata.title,
      author: parsed.metadata.author,
      published: beijing(parsed.metadata.publishTime),
      description: summary(markdown),
      site: '站酷',
      url: link.canonicalUrl,
      tags: [...new Set(tags)],
      markdown,
    }
  },
} satisfies Site
