// Instagram posts and reels from the post's embed page
// (`/p/<code>/embed/captioned/`), which Instagram serves without signing in
// and which carries the post's data (contextJSON): the whole caption, every
// picture of a carousel at full size with its alt text, a reel's video and
// cover. The post's time comes from its id.
import { image, settle, shortTitle, summary } from '../../lib/body.ts'
import type { Site, SiteContext, SiteNote } from '../../lib/site.ts'

const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1'

type Node = {
  id?: string
  __typename?: string
  is_video?: boolean
  display_url?: string
  video_url?: string
  accessibility_caption?: string | null
}
type Media = Node & {
  shortcode?: string
  owner?: { username?: string; full_name?: string }
  edge_media_to_caption?: { edges?: { node?: { text?: string } }[] }
  edge_sidecar_to_children?: { edges?: { node: Node }[] }
}

function code(url: string): string | null {
  try {
    const u = new URL(url)
    if (!/(^|\.)instagram\.com$/i.test(u.hostname)) return null
    return /^\/(?:[A-Za-z0-9._]+\/)?(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/.exec(u.pathname)?.[1] ?? null
  } catch {
    return null
  }
}

/** When the post was made: Instagram ids start with milliseconds since 2011-08-24. */
function takenAt(id: string | undefined): string {
  if (!id || !/^\d{15,}$/.test(id)) return ''
  try {
    const ms = Number(BigInt(id) >> 23n) + 1314220021721
    const date = new Date(ms)
    return date.getFullYear() >= 2011 && ms < Date.now() + 86_400_000 ? date.toISOString() : ''
  } catch {
    return ''
  }
}

function contextOf(html: string): Media | null {
  const m = /"contextJSON":("(?:[^"\\]|\\.)*")/.exec(html)
  if (!m) return null
  try {
    const context = JSON.parse(JSON.parse(m[1])) as { gql_data?: { shortcode_media?: Media } }
    return context.gql_data?.shortcode_media ?? null
  } catch {
    return null
  }
}

function nodeMarkdown(node: Node): string {
  const alt = (node.accessibility_caption ?? '').replace(/[\[\]\n]/g, ' ').trim()
  if (node.is_video && node.video_url) return [image(node.display_url ?? ''), `[▶ Video](${node.video_url})`].filter(Boolean).join('\n\n')
  return image(node.display_url ?? '', alt)
}

/** The embed page without its data: the caption and the first picture from its markup. */
function fromMarkup(html: string): { user: string; caption: string; picture: string } | null {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const caption = doc.querySelector('.Caption')
  if (!caption) return null
  const user = caption.querySelector('.CaptionUsername')?.textContent?.trim() ?? ''
  caption.querySelector('.CaptionUsername')?.remove()
  caption.querySelector('.CaptionComments')?.remove()
  caption.querySelectorAll('br').forEach((br) => br.replaceWith('\n'))
  return {
    user,
    caption: (caption.textContent ?? '').trim(),
    picture: doc.querySelector('.EmbeddedMediaImage')?.getAttribute('src') ?? '',
  }
}

/** @someone in a caption, linked to their profile. */
function linkMentions(text: string): string {
  return text.replace(/(^|[^\w.@/])@([A-Za-z0-9._]{1,30}[A-Za-z0-9_])/g, (_, before: string, user: string) => `${before}[@${user}](https://www.instagram.com/${user}/)`)
}

async function embed(ctx: SiteContext, shortcode: string): Promise<string> {
  const response = await ctx.fetch(`https://www.instagram.com/p/${shortcode}/embed/captioned/`, {
    headers: { 'User-Agent': UA, Accept: 'text/html' },
  })
  return response.ok ? await response.text() : ''
}

export default {
  matches: (url) => code(url) !== null,
  async read(ctx): Promise<SiteNote | null> {
    const shortcode = code(ctx.url)
    if (!shortcode) return null
    const html = await embed(ctx, shortcode)
    if (!html) return null
    const media = contextOf(html)
    let user = media?.owner?.username ?? ''
    let caption = media?.edge_media_to_caption?.edges?.[0]?.node?.text ?? ''
    const pictures: string[] = []
    if (media) {
      const children = media.edge_sidecar_to_children?.edges?.map((e) => e.node) ?? []
      for (const node of children.length ? children : [media]) pictures.push(nodeMarkdown(node))
    } else {
      const markup = fromMarkup(html)
      if (!markup) return null
      user = markup.user
      caption = markup.caption
      if (markup.picture) pictures.push(image(markup.picture))
    }
    if (!caption && !pictures.some(Boolean)) return null
    const tags = [...caption.matchAll(/#([\p{L}\p{N}_]+)/gu)].map((m) => m[1])
    const reel = media?.is_video || /\/(reel|reels|tv)\//.test(ctx.url)
    return {
      title: shortTitle(caption.split('\n')[0] ?? '') || `${reel ? 'Reel' : 'Post'} by @${user}`,
      author: media?.owner?.full_name || (user ? `@${user}` : ''),
      published: takenAt(media?.id),
      description: summary(caption),
      site: 'Instagram',
      url: `https://www.instagram.com/${reel ? 'reel' : 'p'}/${shortcode}/`,
      tags: [...new Set(tags)].slice(0, 10),
      markdown: settle([linkMentions(caption.trim()), ...pictures].filter(Boolean).join('\n\n')),
    }
  },
} satisfies Site
