// 小红书 notes. A share link (xhslink.com) is followed by hand, keeping the
// cookies it sets, to the note; the note's server-drawn page holds it in
// `__INITIAL_STATE__`. A page that comes back without it (a check, an app
// prompt) is drawn in a web view as a phone's browser.
import { parseXiaohongshuHtml, hasParseableXiaohongshuNote } from '../../lib/engine/xiaohongshuToMarkdown/parse.ts'
import { convertXiaohongshuHtmlToMarkdown } from '../../lib/engine/xiaohongshuToMarkdown/markdown.ts'
import { fetchXiaohongshuPageHtml, resolveXiaohongshuCaptureUrl } from '../../lib/engine/xiaohongshuToMarkdown/resolve.ts'
import { assertXiaohongshuUrl, isXiaohongshuUrl, toXiaohongshuExploreUrl } from '../../lib/engine/xiaohongshuToMarkdown/url.ts'
import { dropTitle, settle, shortTitle, summary, tag } from '../../lib/body.ts'
import type { Site, SiteNote } from '../../lib/site.ts'

// The note is drawn, or the page says it never will be (gone, or a login wall).
const DRAWN =
  "!!document.querySelector('#detail-desc, #detail-title, .note-content, .note-container, #note-container') || /\"noteDetailMap\"\\s*:\\s*\\{\\s*\"[0-9a-f]{24}\"/.test(document.documentElement.innerHTML) || /页面不见了|404|登录/.test(document.title) || /\\/(404|login)/.test(location.pathname)"

// The note's link without the share's tracking: its id, and the token that
// lets it open.
function canonical(url: string): string {
  try {
    const parsed = new URL(url)
    const id = /\/(?:explore|discovery\/item|item)\/([0-9a-f]{24})/.exec(parsed.pathname)?.[1]
    if (!id) return url
    const token = parsed.searchParams.get('xsec_token')
    return `https://www.xiaohongshu.com/explore/${id}${token ? `?xsec_token=${encodeURIComponent(token)}` : ''}`
  } catch {
    return url
  }
}

// 小红书's own marks in a note's text: topics (`#软件推荐[话题]#`) leave the
// text for the note's tags, stickers (`[doge]`, `[笑哭R]`) go.
const TOPIC = /#([^#\n\\[\]]{1,30})\\?\[话题\\?\]#/g

function topics(text: string): string[] {
  const found = [...text.matchAll(TOPIC)].map((m) => tag(m[1])).filter(Boolean)
  return [...new Set(found)]
}

function plain(markdown: string): string {
  return markdown
    .replace(TOPIC, '')
    .replace(/\\?\[[\u4e00-\u9fa5A-Za-z]{1,8}R?\\?\](?!\()/g, '')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
}

function note(html: string, url: string): SiteNote | null {
  let parsed: ReturnType<typeof parseXiaohongshuHtml>
  try {
    parsed = parseXiaohongshuHtml(html, { sourceUrl: url })
  } catch {
    return null
  }
  const title = plain(parsed.metadata.title).trim()
  const body = settle(convertXiaohongshuHtmlToMarkdown(parsed.contentHtml, parsed.media))
  const markdown = plain(dropTitle(body, title)).trim()
  if (!markdown) return null
  return {
    title: shortTitle(title),
    description: summary(markdown),
    tags: topics(`${body}\n${parsed.text ?? ''}`),
    author: parsed.metadata.author,
    published: parsed.metadata.publishTime,
    site: '小红书',
    url: canonical(parsed.metadata.sourceUrl || url),
    markdown,
  }
}

export default {
  matches: isXiaohongshuUrl,
  async read(ctx) {
    const input = toXiaohongshuExploreUrl(assertXiaohongshuUrl(ctx.url))
    const resolved = await resolveXiaohongshuCaptureUrl(input, { fetcher: ctx.fetch, timeoutMs: 10_000 })
    const target = toXiaohongshuExploreUrl(resolved.url)
    const page = await fetchXiaohongshuPageHtml(target, { cookies: resolved.cookies, fetcher: ctx.fetch, timeoutMs: 10_000 })
    if (page && hasParseableXiaohongshuNote(page.html, page.finalUrl)) {
      const found = note(page.html, page.finalUrl)
      if (found) return found
    }
    const drawn = await ctx.render(target, { userAgent: 'mobile', waitFor: DRAWN, timeout: 15_000 })
    return drawn ? note(drawn.html, drawn.url || target) : null
  },
} satisfies Site
