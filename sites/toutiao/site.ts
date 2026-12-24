// 今日头条: articles and 微头条 posts through the phone site's info API
// (`m.toutiao.com/i<id>/info/v2/`); the web pages answer a fetch with a
// script check. Short links (`m.toutiao.com/is/…`) are followed first.
import { image, paragraphs, settle, shortTitle, summary } from '../../lib/body.ts'
import { MOBILE_UA, type Site, type SiteContext } from '../../lib/site.ts'
import { beijing, getJson, onHost, toMarkdown } from '../../lib/article.ts'

const ID = /\/(?:article|group|a|i|w|item|thread)\/?(\d{8,})|\/i(\d{8,})\b|\/w\/(\d{8,})/

type Picture = { url?: string; url_list?: { url?: string }[] }
type Info = {
  title?: string
  content?: string
  biz_tag?: string
  publish_time?: string | number
  source?: string
  detail_source?: string
  media_user?: { screen_name?: string }
  thread?: {
    thread_base?: {
      content?: string
      rich_content?: string
      create_time?: string | number
      share_url?: string
      large_image_list?: Picture[]
      user?: { info?: { name?: string } }
    }
  }
}

function idOf(url: string): string {
  try {
    const match = ID.exec(new URL(url).pathname)
    return match?.[1] ?? match?.[2] ?? match?.[3] ?? ''
  } catch {
    return ''
  }
}

/** Where a short link leads. */
async function follow(ctx: SiteContext, url: string): Promise<string> {
  try {
    const response = await ctx.fetch(url, { redirect: 'manual', headers: { 'User-Agent': MOBILE_UA } })
    const location = response.headers.get('location')
    if (location) return new URL(location, url).href
    return response.url || url
  } catch {
    return url
  }
}

function pictureUrl(p: Picture): string {
  return p.url || p.url_list?.[0]?.url || ''
}

export default {
  matches: (url) => onHost(url, 'toutiao.com', 'toutiao.cn', 'toutiaocdn.com'),
  async read(ctx) {
    let link = ctx.url
    if (!idOf(link) && /\/is\//.test(link)) link = await follow(ctx, link)
    if (!idOf(link) && /\/is\//.test(link)) link = await follow(ctx, link)
    const id = idOf(link)
    if (!id) return null
    const envelope = await getJson<{ data?: Info }>(ctx, `https://m.toutiao.com/i${id}/info/v2/`, {
      headers: { 'User-Agent': MOBILE_UA, Referer: 'https://m.toutiao.com/', Accept: 'application/json' },
    })
    const info = envelope?.data
    if (!info) return null

    const post = info.thread?.thread_base
    if (post && (post.content || post.rich_content)) {
      // 微头条: its text, then its pictures.
      const text = post.rich_content
        ? toMarkdown(post.rich_content, `https://www.toutiao.com/w/${id}/`)
        : paragraphs(post.content ?? '')
      const pictures = (post.large_image_list ?? []).map(pictureUrl).filter(Boolean).map((u) => image(u))
      const markdown = settle([text, ...pictures].filter(Boolean).join('\n\n'))
      const plain = (post.content ?? '').trim()
      return {
        // A post that opens with a 【heading】 is named by it.
        title: /^【([^】]{2,40})】/.exec(plain)?.[1] ?? shortTitle(plain || summary(text)),
        author: post.user?.info?.name ?? '',
        published: beijing(post.create_time ?? ''),
        description: summary(markdown),
        site: '今日头条',
        url: `https://www.toutiao.com/w/${id}/`,
        markdown,
      }
    }

    if (!info.content || !info.title) return null
    const url = `https://www.toutiao.com/article/${id}/`
    const markdown = toMarkdown(info.content, url, ['.pgc-img-caption:empty', 'tt-image-caption:empty'])
    if (!markdown) return null
    return {
      title: info.title,
      author: info.media_user?.screen_name || info.source || info.detail_source || '',
      published: beijing(info.publish_time ?? ''),
      description: summary(markdown),
      site: '今日头条',
      url,
      markdown,
    }
  },
} satisfies Site
