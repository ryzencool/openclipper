// 微信公众号 articles. The page's source has the article (`#js_content`); when
// WeChat answers with its "环境异常" check instead, the page is drawn in a web
// view, as a person's phone would. Picture posts (贴图, `picture_page_info_list`)
// come from the page's picture list; text-only posts, whose words are only in the page's
// script data (`window.cgiDataNew` … `content_noencode`), are read from there.
// The article's topics (`.wx_topic_link`, `#话题`) become the note's tags.
import { detectCaptureBlock } from '../../lib/engine/captureBlockSignals.ts'
import { convertWechatContentHtmlToMarkdown } from '../../lib/engine/wechatArticleToMarkdown/markdown.ts'
import { parseWechatArticleHtml } from '../../lib/engine/wechatArticleToMarkdown/parse.ts'
import { isWechatArticleUrl, normalizeWechatArticleUrl } from '../../lib/engine/wechatArticleToMarkdown/url.ts'
import { dropTitle, paragraphs, settle, shortTitle, summary, tag } from '../../lib/body.ts'
import { MOBILE_UA, type Site, type SiteNote } from '../../lib/site.ts'
import { beijing, toMarkdown } from '../../lib/article.ts'

const HEADERS = {
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
  Referer: 'https://mp.weixin.qq.com/',
  'User-Agent': MOBILE_UA,
}

const DRAWN = "!!(document.querySelector('#js_content') && document.querySelector('#js_content').textContent.trim().length > 0)"

/** A string field of the page's script data (`name: '…'`, `var name = "…"`), its JS escapes decoded. */
function jsString(html: string, name: string): string {
  const match = new RegExp(`(?:\\b${name}\\s*:\\s*|\\b${name}\\s*=\\s*)(['"])((?:\\\\.|(?!\\1)[^\\\\])*)\\1`).exec(html)
  if (!match) return ''
  return match[2]
    .replace(/\\x([0-9a-fA-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '')
    .replace(/\\t/g, '\t')
    .replace(/\\(.)/g, '$1')
}

/** The article's topics: its `.wx_topic_link`s, else a text post's `#话题` words. */
function topicsOf(html: string, text = ''): string[] {
  const names = new Set<string>()
  for (const match of html.matchAll(/<(\w+)[^>]*class="[^"]*\bwx_topic_link\b[^"]*"[^>]*>([\s\S]*?)<\/\1>/g)) {
    const name = match[2].replace(/<[^>]*>/g, '').trim().replace(/^#/, '').replace(/#$/, '')
    if (name) names.add(name)
  }
  for (const match of text.matchAll(/(?:^|\s)#([^\s#，。！？,!?]{1,30})(?=\s|$)/g)) names.add(match[1])
  return [...names].map(tag).filter(Boolean)
}

/** A post whose words are only in the script data (文字消息, a share without `#js_content`). */
function scriptPost(html: string, url: string): SiteNote | null {
  const content = jsString(html, 'content_noencode')
  if (!content.trim()) return null
  const markdown = /<[a-z][^>]*>/i.test(content) ? toMarkdown(content, url) : settle(paragraphs(content.replace(/\n(?!\n)/g, '\n\n')))
  if (!markdown) return null
  const title = jsString(html, 'msg_title') || jsString(html, 'title')
  const time = jsString(html, 'ori_create_time') || jsString(html, 'create_time') || /\bct\s*=\s*"(\d+)"/.exec(html)?.[1] || ''
  return {
    title: title && title !== content.trim() ? title : shortTitle(summary(markdown.split('\n').find((line) => summary(line)) ?? markdown)),
    author: jsString(html, 'nick_name') || jsString(html, 'nickname'),
    published: /^\d+$/.test(time) ? beijing(Number(time)) : time,
    description: summary(markdown),
    site: '微信公众号',
    tags: topicsOf(html, content),
    markdown,
  }
}

function note(html: string, url: string): SiteNote | null {
  if (detectCaptureBlock({ html, url }).blocked) return null
  let parsed: ReturnType<typeof parseWechatArticleHtml>
  try {
    parsed = parseWechatArticleHtml(html, { sourceUrl: url })
  } catch {
    return scriptPost(html, url)
  }
  const markdown = dropTitle(settle(convertWechatContentHtmlToMarkdown(parsed.contentHtml, parsed.codeBlocks)), parsed.metadata.title)
  if (!markdown) return scriptPost(html, url)
  const tags = topicsOf(html)
  return {
    title: parsed.metadata.title,
    author: parsed.metadata.author,
    published: parsed.metadata.publishTime,
    description: summary(markdown),
    site: '微信公众号',
    ...(tags.length ? { tags } : {}),
    markdown,
  }
}

export default {
  matches: isWechatArticleUrl,
  async read(ctx) {
    const url = normalizeWechatArticleUrl(ctx.url)
    try {
      const response = await ctx.fetch(url, { headers: HEADERS })
      if (response.ok) {
        const found = note(await response.text(), response.url || url)
        if (found) return found
      }
    } catch {
      // Drawn below.
    }
    const page = await ctx.render(url, { userAgent: 'mobile', waitFor: DRAWN, timeout: 15_000 })
    return page ? note(page.html, page.url || url) : null
  },
} satisfies Site
