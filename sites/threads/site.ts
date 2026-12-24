// Threads posts: the page is drawn in a web view (Threads sends its posts
// only to its own scripts), then the post is read from the data the page
// keeps (`<script type="application/json">`), not from what it shows: the
// text with its links and mentions, every picture and video, a link card, the
// post it quotes, its topic, and the author's own replies that carry it on.
import { image, settle, shortTitle, summary, tag } from '../../lib/body.ts'
import type { Site, SiteNote } from '../../lib/site.ts'

type Candidate = { url?: string; width?: number }
type Post = {
  pk?: string
  code?: string
  taken_at?: number
  user?: { pk?: string; username?: string; full_name?: string }
  caption?: { text?: string } | null
  image_versions2?: { candidates?: Candidate[] } | null
  video_versions?: { url?: string }[] | null
  carousel_media?: Post[] | null
  accessibility_caption?: string | null
  text_post_app_info?: {
    text_fragments?: { fragments?: Fragment[] } | null
    link_preview_attachment?: { url?: string; display_url?: string; title?: string; image_url?: string } | null
    share_info?: { quoted_post?: Post | null } | null
    tag_header?: { display_name?: string } | null
  } | null
}
type Fragment = {
  fragment_type?: string
  plaintext?: string
  link_fragment?: { uri?: string; display_text?: string } | null
  mention_fragment?: { mentioned_user?: { username?: string } } | null
}

function route(url: string): { user: string; code: string } | null {
  try {
    const u = new URL(url)
    if (!/(^|\.)threads\.(net|com)$/i.test(u.hostname)) return null
    const m = /^\/@([^/]+)\/post\/([A-Za-z0-9_-]+)/.exec(u.pathname)
    return m ? { user: m[1], code: m[2] } : null
  } catch {
    return null
  }
}

function text(post: Post): string {
  const fragments = post.text_post_app_info?.text_fragments?.fragments ?? []
  if (!fragments.length) return post.caption?.text ?? ''
  return fragments
    .map((f) => {
      const plain = f.plaintext ?? ''
      const user = f.mention_fragment?.mentioned_user?.username
      if (user) return `[${plain || `@${user}`}](https://www.threads.com/@${user})`
      const link = f.link_fragment?.uri
      if (link) {
        // Threads wraps outbound links in l.threads.com/?u=…
        let target = link
        try {
          const u = new URL(link)
          if (/^l\.threads\.(com|net)$/.test(u.hostname) && u.searchParams.get('u')) target = u.searchParams.get('u')!
        } catch {}
        return `[${plain || f.link_fragment?.display_text || target}](${target})`
      }
      return plain
    })
    .join('')
}

function best(candidates: Candidate[] | undefined): string {
  return [...(candidates ?? [])].sort((a, b) => (b.width ?? 0) - (a.width ?? 0))[0]?.url ?? ''
}

function media(post: Post): string {
  const items = post.carousel_media?.length ? post.carousel_media : [post]
  return items
    .map((item) => {
      const picture = best(item.image_versions2?.candidates)
      const video = item.video_versions?.[0]?.url
      const alt = (item.accessibility_caption ?? '').replace(/[\[\]\n]/g, ' ').trim()
      if (video) return [image(picture), `[▶ Video](${video})`].filter(Boolean).join('\n\n')
      return picture ? image(picture, alt) : ''
    })
    .filter(Boolean)
    .join('\n\n')
}

function postMarkdown(post: Post, depth = 0): string {
  const info = post.text_post_app_info
  const parts = [text(post).trim(), media(post)]
  const card = info?.link_preview_attachment
  if (card?.url) parts.push(`> **[${card.title || card.display_url || card.url}](${card.url})**`)
  const quoted = info?.share_info?.quoted_post
  if (quoted?.user?.username && depth === 0) {
    const link = `https://www.threads.com/@${quoted.user.username}/post/${quoted.code}`
    const body = `**@${quoted.user.username}** [${link}](${link})\n\n${postMarkdown(quoted, 1)}`
    parts.push(
      body
        .split('\n')
        .map((l) => (l ? `> ${l}` : '>'))
        .join('\n'),
    )
  }
  return parts.filter(Boolean).join('\n\n')
}

/** Every post object (one with a code and an author) in the page's data. */
function collect(html: string, code: string): { main: Post | null; threads: Post[][] } {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  let main: Post | null = null
  const threads: Post[][] = []
  const walk = (value: unknown) => {
    if (!value || typeof value !== 'object') return
    if (Array.isArray(value)) {
      for (const v of value) walk(v)
      return
    }
    const o = value as Record<string, unknown>
    if (o.code === code && o.user && ('caption' in o || 'text_post_app_info' in o)) {
      if (!main || ('caption' in o && !('caption' in main))) main = o as Post
    }
    if (Array.isArray(o.thread_items)) {
      threads.push((o.thread_items as { post?: Post }[]).map((i) => i.post).filter((p): p is Post => !!p))
    }
    for (const v of Object.values(o)) walk(v)
  }
  for (const script of Array.from(doc.querySelectorAll('script[type="application/json"]'))) {
    const source = script.textContent ?? ''
    if (!source.includes(code) && !source.includes('thread_items')) continue
    try {
      walk(JSON.parse(source))
    } catch {}
  }
  return { main, threads }
}

export default {
  matches: (url) => route(url) !== null,
  async read(ctx): Promise<SiteNote | null> {
    const r = route(ctx.url)
    if (!r) return null
    const url = `https://www.threads.com/@${r.user}/post/${r.code}`
    const page = await ctx.render(url, {
      userAgent: 'mobile',
      waitFor: `Array.from(document.querySelectorAll('script[type="application/json"]')).some(s => s.textContent.includes('"code":"${r.code}"'))`,
      timeout: 15000,
    })
    if (!page) return null
    const { main, threads: lists } = collect(page.html, r.code)
    const post = main as Post | null
    if (!post?.user) return null
    const author = post.user
    // The author's self-thread: a reply chain under the post written only by them.
    const own = lists.find((list) => list.length && list[0].code !== r.code && list.every((p) => p.user?.pk === author.pk)) ?? []
    const markdown = settle([post, ...own].map((p) => postMarkdown(p)).filter(Boolean).join('\n\n---\n\n'))
    if (!markdown) return null
    const plain = text(post).replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').trim()
    const topic = post.text_post_app_info?.tag_header?.display_name
    return {
      title: shortTitle((plain.split('\n')[0] ?? '').replace(/https?:\/\/\S+/g, '').trim()) || `Post by @${author.username}`,
      author: author.full_name || `@${author.username}`,
      published: post.taken_at ? new Date(post.taken_at * 1000).toISOString() : '',
      description: summary(plain),
      site: 'Threads',
      url,
      tags: topic ? [tag(topic)].filter(Boolean) : [],
      markdown,
    }
  },
} satisfies Site
