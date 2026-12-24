// 简书 posts: the computer page's `__NEXT_DATA__` holds the post (its HTML,
// author and dates); the phone page is drawn by script.
import { summary } from '../../lib/body.ts'
import type { Site } from '../../lib/site.ts'
import { beijing, getPage, meta, onHost, parse, text, toMarkdown } from '../../lib/article.ts'

const POST = /^\/p\/([0-9a-z]+)/i

type Note = {
  public_title?: string
  free_content?: string
  content?: string
  first_shared_at?: number
  last_updated_at?: number
  description?: string
  user?: { nickname?: string }
  slug?: string
}

function slugOf(url: string): string {
  try {
    return POST.exec(new URL(url).pathname)?.[1] ?? ''
  } catch {
    return ''
  }
}

export default {
  matches: (url) => onHost(url, 'jianshu.com') && Boolean(slugOf(url)),
  async read(ctx) {
    const slug = slugOf(ctx.url)
    if (!slug) return null
    const url = `https://www.jianshu.com/p/${slug}`
    const page = await getPage(ctx, url, { desktop: true })
    if (!page || page.status >= 400) return null
    const doc = parse(page.html)
    let note: Note | undefined
    try {
      note = JSON.parse(doc.querySelector('#__NEXT_DATA__')?.textContent ?? '')?.props?.initialState?.note?.data
    } catch {
      note = undefined
    }
    const html = note?.free_content || note?.content || doc.querySelector('article')?.innerHTML || ''
    const markdown = html ? toMarkdown(html, url, ['.image-caption:empty', '.image-view-maintain']) : ''
    if (!markdown) return null
    return {
      title: note?.public_title || text(doc.querySelector('h1')) || meta(doc, 'og:title'),
      author: note?.user?.nickname || meta(doc, 'author'),
      published: beijing(note?.first_shared_at ?? ''),
      description: summary(markdown),
      site: '简书',
      url,
      markdown,
    }
  },
} satisfies Site
