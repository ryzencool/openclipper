// 36氪 articles. The site answers a fetch with a script check (its WAF), so
// the article is drawn in a web view; the page's `window.initialState` holds
// it (phone: `article.detail.data`, computer: `articleDetail.articleDetailData.data`).
import { summary, tag } from '../../lib/body.ts'
import type { Site } from '../../lib/site.ts'
import { beijing, getPage, onHost, parse, text, toMarkdown } from '../../lib/article.ts'
import { jsonAfter } from '../../lib/json.ts'

const ARTICLE = /^\/p\/(\d+)/

type Detail = {
  widgetTitle?: string
  summary?: string
  author?: string
  authorName?: string
  publishTime?: number | string
  widgetContent?: string
  widgetImage?: string
}

const DRAWN =
  "!!(window.initialState && ((window.initialState.article && window.initialState.article.detail) || window.initialState.articleDetail))"

function idOf(url: string): string {
  try {
    return ARTICLE.exec(new URL(url).pathname)?.[1] ?? ''
  } catch {
    return ''
  }
}

function detailOf(html: string): { detail: Detail; tags: string[] } | null {
  const state = jsonAfter(html, /window\.initialState\s*=/)
  const detail: Detail | undefined = state?.article?.detail?.data ?? state?.articleDetail?.articleDetailData?.data
  if (!detail?.widgetContent) return null
  const keywords = state?.articleDetail?.articleKeywords?.tagList ?? state?.article?.detail?.data?.tagList ?? []
  const tags = (Array.isArray(keywords) ? keywords : []).map((k: any) => tag(String(k?.name ?? k?.tagName ?? ''))).filter(Boolean)
  return { detail, tags }
}

export default {
  matches: (url) => onHost(url, '36kr.com') && Boolean(idOf(url)),
  async read(ctx) {
    const id = idOf(ctx.url)
    if (!id) return null
    const url = `https://m.36kr.com/p/${id}`
    let found: ReturnType<typeof detailOf> = null
    const page = await getPage(ctx, url)
    if (page && !page.html.includes('waf_verification')) found = detailOf(page.html)
    if (!found) {
      const drawn = await ctx.render(url, { userAgent: 'mobile', waitFor: DRAWN, timeout: 15_000 })
      found = drawn ? detailOf(drawn.html) : null
      if (!found && drawn) {
        // The state wasn't there: the drawn article itself.
        const doc = parse(drawn.html)
        const body = doc.querySelector('.article-content, .common-width.content, .articleDetailContent')
        const title = text(doc.querySelector('.article-title, h1'))
        if (body && title) found = { detail: { widgetTitle: title, widgetContent: body.innerHTML }, tags: [] }
      }
    }
    if (!found) return null
    const { detail, tags } = found
    const markdown = toMarkdown(detail.widgetContent ?? '', url, ['.img-desc:empty'])
    if (!markdown) return null
    return {
      title: detail.widgetTitle ?? '',
      author: detail.authorName || detail.author || '',
      published: beijing(detail.publishTime ?? ''),
      description: detail.summary?.trim() || summary(markdown),
      site: '36氪',
      url: `https://36kr.com/p/${id}`,
      tags,
      markdown,
    }
  },
} satisfies Site
