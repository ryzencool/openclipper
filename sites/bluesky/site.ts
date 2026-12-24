// Bluesky posts from the public AppView (public.api.bsky.app), no web view:
// the post with its links spelled out, full-size pictures with their alt
// text, link cards, video, the post it quotes, and the author's own replies
// that continue it (a thread).
import { image, settle, shortTitle, summary } from '../../lib/body.ts'
import type { Site, SiteContext, SiteNote } from '../../lib/site.ts'

const API = 'https://public.api.bsky.app/xrpc'
const PATH = /^\/profile\/([^/]+)\/post\/([A-Za-z0-9]+)/

type Author = { did: string; handle: string; displayName?: string }
type Facet = { index: { byteStart: number; byteEnd: number }; features: { $type: string; uri?: string; did?: string; tag?: string }[] }
type Record = { text?: string; createdAt?: string; facets?: Facet[] }
type Post = { uri: string; author: Author; record: Record; embed?: any; indexedAt?: string }
type ThreadNode = { post?: Post; replies?: ThreadNode[] }

function route(url: string): { actor: string; rkey: string } | null {
  try {
    const u = new URL(url)
    if (!/(^|\.)bsky\.app$/i.test(u.hostname)) return null
    const m = PATH.exec(u.pathname)
    return m ? { actor: decodeURIComponent(m[1]), rkey: m[2] } : null
  } catch {
    return null
  }
}

/** The post's text with its links and mentions as Markdown links (facets count UTF-8 bytes). */
function richText(record: Record): string {
  const text = record.text ?? ''
  const facets = (record.facets ?? []).slice().sort((a, b) => a.index.byteStart - b.index.byteStart)
  if (!facets.length) return text
  const bytes = new TextEncoder().encode(text)
  const decode = (from: number, to: number) => new TextDecoder().decode(bytes.slice(from, to))
  let out = ''
  let at = 0
  for (const facet of facets) {
    const { byteStart, byteEnd } = facet.index
    if (byteStart < at || byteEnd > bytes.length) continue
    out += decode(at, byteStart)
    const label = decode(byteStart, byteEnd)
    const link = facet.features.find((f) => f.$type === 'app.bsky.richtext.facet#link')?.uri
    const mention = facet.features.find((f) => f.$type === 'app.bsky.richtext.facet#mention')?.did
    if (link) out += `[${label}](${link})`
    else if (mention) out += `[${label}](https://bsky.app/profile/${mention})`
    else out += label
    at = byteEnd
  }
  return out + decode(at, bytes.length)
}

function postUrl(uri: string, handle: string): string {
  const rkey = uri.split('/').pop() ?? ''
  return `https://bsky.app/profile/${handle}/post/${rkey}`
}

/** An embed's view as Markdown: pictures, video, a link card or a quoted post. */
function embedOf(embed: any, depth = 0): string {
  if (!embed) return ''
  switch (embed.$type) {
    case 'app.bsky.embed.images#view':
      return (embed.images ?? []).map((i: any) => image(i.fullsize ?? i.thumb, (i.alt ?? '').replace(/[\[\]\n]/g, ' ').trim())).join('\n\n')
    case 'app.bsky.embed.video#view':
      return [image(embed.thumbnail ?? ''), embed.playlist ? `[▶ Video](${embed.playlist})` : ''].filter(Boolean).join('\n\n')
    case 'app.bsky.embed.external#view': {
      const e = embed.external ?? {}
      if (!e.uri) return ''
      const lines = [`**[${e.title || e.uri}](${e.uri})**`]
      if (e.description) lines.push(e.description)
      return lines.map((l) => `> ${l}`).join('\n')
    }
    case 'app.bsky.embed.record#view': {
      const r = embed.record ?? {}
      if (r.$type !== 'app.bsky.embed.record#viewRecord' || depth > 0) {
        return r.uri && r.author ? `> [${postUrl(r.uri, r.author.handle)}](${postUrl(r.uri, r.author.handle)})` : ''
      }
      const body = [
        `**${r.author.displayName || r.author.handle}** [@${r.author.handle}](${postUrl(r.uri, r.author.handle)})`,
        richText(r.value ?? {}),
        ...(r.embeds ?? []).map((e: any) => embedOf(e, depth + 1)),
      ]
        .filter(Boolean)
        .join('\n\n')
      return body
        .split('\n')
        .map((l) => (l ? `> ${l}` : '>'))
        .join('\n')
    }
    case 'app.bsky.embed.recordWithMedia#view':
      return [embedOf(embed.media, depth), embedOf(embed.record, depth)].filter(Boolean).join('\n\n')
    default:
      return ''
  }
}

function postMarkdown(post: Post): string {
  return [richText(post.record), embedOf(post.embed)].filter(Boolean).join('\n\n')
}

async function thread(ctx: SiteContext, actor: string, rkey: string): Promise<ThreadNode | null> {
  const uri = `at://${actor}/app.bsky.feed.post/${rkey}`
  const response = await ctx.fetch(`${API}/app.bsky.feed.getPostThread?uri=${encodeURIComponent(uri)}&depth=40&parentHeight=0`, {
    headers: { Accept: 'application/json' },
  })
  if (!response.ok) return null
  const data = (await response.json()) as { thread?: ThreadNode }
  return data.thread?.post ? data.thread : null
}

export default {
  matches: (url) => route(url) !== null,
  async read(ctx): Promise<SiteNote | null> {
    const r = route(ctx.url)
    if (!r) return null
    const root = await thread(ctx, r.actor, r.rkey)
    if (!root?.post) return null
    const author = root.post.author
    // The author's own replies that carry the post on: the first such reply at each level.
    const posts: Post[] = [root.post]
    let node: ThreadNode | undefined = root
    while (node && posts.length < 50) {
      node = (node.replies ?? [])
        .filter((n) => n.post?.author?.did === author.did)
        .sort((a, b) => (a.post!.record.createdAt ?? '').localeCompare(b.post!.record.createdAt ?? ''))[0]
      if (node?.post) posts.push(node.post)
    }
    const markdown = settle(posts.map(postMarkdown).filter(Boolean).join('\n\n---\n\n'))
    const text = (root.post.record.text ?? '').trim()
    return {
      title: shortTitle(text.replace(/https?:\/\/\S+/g, '').trim()) || `Post by @${author.handle}`,
      author: author.displayName || `@${author.handle}`,
      published: root.post.record.createdAt ?? root.post.indexedAt ?? '',
      description: summary(text),
      site: 'Bluesky',
      url: postUrl(root.post.uri, author.handle),
      markdown,
    }
  },
} satisfies Site
