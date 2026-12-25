// Bluesky posts from the public AppView (public.api.bsky.app), no web view:
// the post with its links spelled out, full-size pictures with their alt
// text, link cards, video, the post it quotes, and the author's own replies
// that continue it (a thread).
import { image, settle, shortTitle, summary } from '../../lib/body.ts'
import type { Site } from '../../lib/site.ts'
import { load, route, type Post, type Record } from './post.ts'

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

export default {
  matches: (url) => route(url) !== null,
  async read(ctx) {
    const posts = await load(ctx)
    if (typeof posts === 'string') return posts === 'none' ? null : { reason: posts }
    const [root] = posts
    const { author } = root
    const markdown = settle(posts.map(postMarkdown).filter(Boolean).join('\n\n---\n\n'))
    const text = (root.record.text ?? '').trim()
    return {
      title: shortTitle(text.replace(/https?:\/\/\S+/g, '').trim()) || `Post by @${author.handle}`,
      author: author.displayName || `@${author.handle}`,
      published: root.record.createdAt ?? root.indexedAt ?? '',
      description: summary(text),
      site: 'Bluesky',
      url: postUrl(root.uri, author.handle),
      markdown,
    }
  },
} satisfies Site
