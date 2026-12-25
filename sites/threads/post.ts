// A post of Threads in the data its page keeps (`<script type="application/json">`).
// Asked as a browser opening it, Threads sends the data with the page; else
// the page is drawn in a web view, whose scripts ask for it.
import { MOBILE_UA, type SiteContext } from '../../lib/site.ts'

type Candidate = { url?: string; width?: number }
export type Post = {
  pk?: string
  code?: string
  taken_at?: number
  user?: { pk?: string; username?: string; full_name?: string }
  caption?: { text?: string } | null
  image_versions2?: { candidates?: Candidate[] } | null
  video_versions?: { url?: string }[] | null
  has_audio?: boolean | null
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

export function route(url: string): { user: string; code: string } | null {
  try {
    const u = new URL(url)
    if (!/(^|\.)threads\.(net|com)$/i.test(u.hostname)) return null
    const m = /^\/@([^/]+)\/post\/([A-Za-z0-9_-]+)/.exec(u.pathname)
    return m ? { user: m[1], code: m[2] } : null
  } catch {
    return null
  }
}

export function best(candidates: Candidate[] | undefined): string {
  return [...(candidates ?? [])].sort((a, b) => (b.width ?? 0) - (a.width ?? 0))[0]?.url ?? ''
}

/** Its pictures and videos, one by one. */
export function itemsOf(post: Post): Post[] {
  return post.carousel_media?.length ? post.carousel_media : [post]
}

/** Every post object (one with a code and an author) in the page's data. */
function collect(html: string, code: string): { main: Post | null; threads: Post[][] } {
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
  for (const [, source] of html.matchAll(/<script[^>]*\stype="application\/json"[^>]*>([\s\S]*?)<\/script>/g)) {
    if (!source.includes(code) && !source.includes('thread_items')) continue
    try {
      walk(JSON.parse(source))
    } catch {}
  }
  return { main, threads }
}

const OPENING = { Accept: 'text/html', 'User-Agent': MOBILE_UA, 'Sec-Fetch-Dest': 'document', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Site': 'none' }

/** The post and the threads on its page, or why they can't be had. */
export async function load(ctx: Pick<SiteContext, 'fetch' | 'render'>, { user, code }: { user: string; code: string }): Promise<{ main: Post; threads: Post[][] } | { reason: 'gone' | 'blocked' | 'unreadable' }> {
  const url = `https://www.threads.com/@${user}/post/${code}`
  const response = await ctx.fetch(url, { headers: OPENING }).catch(() => null)
  // Sent on to the front page.
  if (response?.url.includes('error=invalid_post')) return { reason: 'gone' }
  const sent = collect((await response?.text().catch(() => '')) ?? '', code)
  if (sent.main) return { ...sent, main: sent.main }
  const page = await ctx.render(url, {
    userAgent: 'mobile',
    waitFor: `Array.from(document.querySelectorAll('script[type="application/json"]')).some(s => s.textContent.includes('"code":"${code}"'))`,
    timeout: 15000,
  })
  if (!page) return { reason: 'blocked' }
  const drawn = collect(page.html, code)
  return drawn.main ? { ...drawn, main: drawn.main } : { reason: 'unreadable' }
}
