// 掘金 posts through the article API: the author's own Markdown
// (`mark_content`), else the post's HTML; its tags and category become the
// note's tags.
import { settle, summary, tag } from '../../lib/body.ts'
import type { Site } from '../../lib/site.ts'
import { beijing, getJson, onHost, toMarkdown } from '../../lib/article.ts'

const POST = /^\/(?:post|spost)\/(\d+)/

type Detail = {
  err_no?: number
  data?: {
    article_info?: {
      title?: string
      mark_content?: string
      content?: string
      web_html_content?: string
      brief_content?: string
      ctime?: string
      cover_image?: string
    }
    author_user_info?: { user_name?: string }
    category?: { category_name?: string }
    tags?: { tag_name?: string }[]
  }
}

function postId(url: string): string {
  try {
    return POST.exec(new URL(url).pathname)?.[1] ?? ''
  } catch {
    return ''
  }
}

/** The author's Markdown without the editor's front matter (`theme: …`). */
function ownMarkdown(source: string): string {
  return source.replace(/^\s*---\n[\s\S]*?\n---\s*\n/, '').trim()
}

export default {
  matches: (url) => onHost(url, 'juejin.cn', 'juejin.im') && Boolean(postId(url)),
  async read(ctx) {
    const id = postId(ctx.url)
    if (!id) return null
    const detail = await getJson<Detail>(ctx, 'https://api.juejin.cn/content_api/v1/article/detail?aid=2608&uuid=1', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Referer: 'https://juejin.cn/', Origin: 'https://juejin.cn' },
      body: JSON.stringify({ article_id: id, client_type: 2608 }),
    })
    const info = detail?.data?.article_info
    if (detail?.err_no !== 0 || !info?.title) return null
    const url = `https://juejin.cn/post/${id}`
    const html = info.web_html_content || info.content || ''
    const markdown = info.mark_content?.trim()
      ? settle(ownMarkdown(info.mark_content))
      : html
        ? toMarkdown(html, url, ['style'])
        : ''
    if (!markdown) return null
    const tags = [...(detail.data?.tags ?? []).map((t) => t.tag_name ?? '')].map(tag).filter(Boolean)
    return {
      title: info.title,
      author: detail.data?.author_user_info?.user_name ?? '',
      published: beijing(Number(info.ctime) || ''),
      description: info.brief_content?.trim() || summary(markdown),
      site: '掘金',
      url,
      tags,
      markdown,
    }
  },
} satisfies Site
