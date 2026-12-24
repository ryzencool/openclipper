// Lemmy posts from the instance's API (`/api/v3/post?id=`), no web view: the
// post's Markdown body, its link or picture, the community and the author.
// Anyone can run an instance and a link doesn't say what runs behind it, so
// `site.json` names the known ones; add yours there.
import { image, settle, summary } from '../../lib/body.ts'
import type { Site, SiteContext, SiteNote } from '../../lib/site.ts'

const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1'

type PostView = {
  post: {
    id: number
    name: string
    url?: string | null
    body?: string | null
    published?: string
    thumbnail_url?: string | null
    url_content_type?: string | null
    embed_title?: string | null
    embed_description?: string | null
    ap_id?: string
    nsfw?: boolean
  }
  creator: { name: string; display_name?: string | null; actor_id?: string; ap_id?: string }
  community: { name: string; title?: string; actor_id?: string; ap_id?: string }
}

function route(url: string): { origin: string; id: string } | null {
  try {
    const u = new URL(url)
    const m = /^\/post\/(\d+)\/?$/.exec(u.pathname)
    return m ? { origin: u.origin, id: m[1] } : null
  } catch {
    return null
  }
}

async function load(ctx: SiteContext, origin: string, id: string): Promise<PostView | null> {
  for (const version of ['v3', 'v4']) {
    try {
      const response = await ctx.fetch(`${origin}/api/${version}/post?id=${id}`, { headers: { Accept: 'application/json', 'User-Agent': UA } })
      if (!response.ok || !/json/.test(response.headers.get('content-type') ?? '')) continue
      const data = (await response.json()) as { post_view?: PostView }
      if (data.post_view?.post?.name) return data.post_view
    } catch {}
  }
  return null
}

function host(actor: string | undefined): string {
  try {
    return actor ? new URL(actor).host : ''
  } catch {
    return ''
  }
}

export default {
  matches: (url) => route(url) !== null,
  async read(ctx): Promise<SiteNote | null> {
    const r = route(ctx.url)
    if (!r) return null
    const view = await load(ctx, r.origin, r.id)
    if (!view) return null
    const { post, creator, community } = view
    const parts: string[] = []
    if (post.url) {
      const picture = /^image\//.test(post.url_content_type ?? '') || /\.(jpe?g|png|gif|webp|avif)(\?|$)/i.test(post.url)
      if (picture) parts.push(image(post.url))
      else {
        if (post.thumbnail_url) parts.push(image(post.thumbnail_url))
        parts.push(
          [`> **[${post.embed_title || post.url}](${post.url})**`, post.embed_description ? `> ${post.embed_description.replace(/\n+/g, ' ')}` : '']
            .filter(Boolean)
            .join('\n'),
        )
      }
    }
    if (post.body) parts.push(post.body.trim())
    const markdown = settle(parts.join('\n\n'))
    const creatorHost = host(creator.actor_id ?? creator.ap_id)
    return {
      title: post.name,
      author: creator.display_name || `@${creator.name}${creatorHost ? `@${creatorHost}` : ''}`,
      published: post.published ?? '',
      description: summary(post.body || post.embed_description || ''),
      site: 'Lemmy',
      tags: [community.name],
      url: `${r.origin}/post/${post.id}`,
      markdown: markdown || `[${post.name}](${r.origin}/post/${post.id})`,
    }
  },
} satisfies Site
