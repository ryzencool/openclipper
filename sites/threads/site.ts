// Threads posts, read from the data the page keeps, not from what it shows: the
// text with its links and mentions, every picture and video, a link card, the
// post it quotes, its topic, and the author's own replies that carry it on.
import { image, settle, shortTitle, summary, tag } from '../../lib/body.ts'
import type { Site } from '../../lib/site.ts'
import { best, itemsOf, load, route, type Post } from './post.ts'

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

function media(post: Post): string {
  return itemsOf(post)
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

export default {
  matches: (url) => route(url) !== null,
  async read(ctx): ReturnType<Site['read']> {
    const r = route(ctx.url)
    if (!r) return null
    const url = `https://www.threads.com/@${r.user}/post/${r.code}`
    const found = await load(ctx, r)
    if ('reason' in found) return found
    const { main: post, threads: lists } = found
    if (!post.user) return null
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
