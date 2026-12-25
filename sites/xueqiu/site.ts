// 雪球 posts and long articles: the computer page's `window.SNOWMAN_STATUS`
// (its text as HTML, pictures, author, date). Xueqiu answers a plain fetch
// with Aliyun's script check, so the page is drawn in a web view when needed.
import { image, settle, shortTitle, summary } from '../../lib/body.ts'
import type { Site } from '../../lib/site.ts'
import { beijing, getPage, onHost, toMarkdown } from '../../lib/article.ts'
import { jsonAfter } from '../../lib/json.ts'

const POST = /^\/(\d+)\/(\d+)/

type Status = {
  id?: number
  title?: string
  text?: string
  description?: string
  pic?: string
  created_at?: number
  user?: { screen_name?: string }
  retweeted_status?: Status | null
}

const DRAWN = '!!window.SNOWMAN_STATUS'

function statusOf(html: string): Status | null {
  const status = jsonAfter(html, /SNOWMAN_STATUS\s*=/) as Status | null
  return status && (status.text || status.description) ? status : null
}

function body(status: Status, base: string): string {
  // Emoji pictures become their names (`[笑]`).
  const html = (status.text || status.description || '').replace(/<img[^>]*src="[^"]*\/face\/[^"]*"[^>]*>/g, (tag) => /alt="([^"]*)"/.exec(tag)?.[1] ?? '')
  const text = toMarkdown(html, base)
  // Pictures the text doesn't already show.
  const pictures = (status.pic ?? '')
    .split(',')
    .map((p) => p.trim().replace(/!thumb\.jpg$/, ''))
    .filter((p) => p && !text.includes(p.replace(/^https?:/, '')))
    .map((p) => image(p.startsWith('//') ? `https:${p}` : p))
  return [text, ...pictures].filter(Boolean).join('\n\n')
}

export default {
  matches: (url) => onHost(url, 'xueqiu.com') && POST.test(new URL(url).pathname),
  async read(ctx) {
    const match = POST.exec(new URL(ctx.url).pathname)
    if (!match) return null
    const url = `https://xueqiu.com/${match[1]}/${match[2]}`
    const page = await getPage(ctx, url, { desktop: true, headers: { Referer: 'https://xueqiu.com/' } })
    let status = page ? statusOf(page.html) : null
    if (!status) {
      const drawn = await ctx.render(url, { userAgent: 'desktop', waitFor: DRAWN, timeout: 15_000 })
      status = drawn ? statusOf(drawn.html) : null
    }
    if (!status) return null
    let markdown = body(status, url)
    const quoted = status.retweeted_status
    if (quoted && (quoted.text || quoted.description)) {
      const who = quoted.user?.screen_name ? `@${quoted.user.screen_name}：` : ''
      const inner = body(quoted, url)
        .split('\n')
        .map((line) => (line ? `> ${line}` : '>'))
        .join('\n')
      markdown += `\n\n> ${who}\n${inner}`
    }
    markdown = settle(markdown)
    if (!markdown) return null
    // A repost's chain (`//@someone:`, `回复@someone:`) doesn't name it.
    const plain = summary(markdown).replace(/(?:\/\/)?(?:回复)?@[^:：\s]+[:：]\s*/g, '').trim()
    const title = status.title?.trim() || shortTitle(plain || summary(markdown))
    return {
      title,
      author: status.user?.screen_name ?? '',
      published: beijing(status.created_at ?? ''),
      description: summary(markdown),
      site: '雪球',
      url,
      markdown,
    }
  },
} satisfies Site
