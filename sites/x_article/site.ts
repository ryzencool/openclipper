// X articles (the long-form posts written in X's article editor), read from
// FxTwitter's API: the article's own Draft.js blocks become Markdown with its
// headings, lists, code, pictures and the posts it embeds.
//
// Only links that say they are an article (`/<user>/article/<id>`) come here. A
// `/<user>/status/<id>` link may be a post or an article and its address doesn't
// tell which, so it stays with the app's generic reader, which reads both.
// `x.com/i/article/<id>` carries no post id and X shows it only to signed-in
// readers, so that isn't read here either.
import { image, settle, summary } from '../../lib/body.ts'
import type { Site, SiteContext, SiteNote } from '../../lib/site.ts'

type Range = { offset: number; length: number }
type StyleRange = Range & { style: string }
type EntityRange = Range & { key: number | string }
type Block = { type: string; text: string; inlineStyleRanges?: StyleRange[]; entityRanges?: EntityRange[] }
type Entity = { type: string; data: Record<string, any> }
type MediaEntity = { media_id?: string; media_info?: Record<string, any> }
type Article = {
  title?: string
  created_at?: string
  cover_media?: MediaEntity
  media_entities?: MediaEntity[]
  content?: { blocks?: Block[]; entityMap?: { key: string; value: Entity }[] | Record<string, Entity> }
}
type Tweet = {
  url?: string
  text?: string
  created_at?: string
  author?: { name?: string; screen_name?: string }
  article?: Article | null
  media?: { photos?: { url: string }[] }
}

const HOST = /^(?:www\.|mobile\.|m\.)?(?:x|twitter)\.com$/i
const PATH = /^\/(?!i\/)([A-Za-z0-9_]{1,32})\/article\/(\d+)/

function route(url: string): { user: string; id: string } | null {
  try {
    const u = new URL(url)
    if (!HOST.test(u.hostname)) return null
    const m = PATH.exec(u.pathname)
    return m ? { user: m[1], id: m[2] } : null
  } catch {
    return null
  }
}

async function fx(ctx: SiteContext, user: string, id: string): Promise<Tweet | null> {
  try {
    const response = await ctx.fetch(`https://api.fxtwitter.com/${user}/status/${id}`, {
      headers: { Accept: 'application/json', 'User-Agent': 'openclipper' },
    })
    if (!response.ok) return null
    const data = (await response.json()) as { code?: number; tweet?: Tweet }
    return data.code === 200 && data.tweet ? data.tweet : null
  } catch {
    return null
  }
}

function mediaUrl(media: MediaEntity | undefined): { image: string; video: string } {
  const info = media?.media_info ?? {}
  const variants: { content_type?: string; url?: string; bit_rate?: number }[] = info.variants ?? info.video_info?.variants ?? []
  const mp4 = variants.filter((v) => v.content_type === 'video/mp4' && v.url).sort((a, b) => (b.bit_rate ?? 0) - (a.bit_rate ?? 0))[0]
  const picture = info.original_img_url ?? info.preview_image?.original_img_url ?? info.preview_image_url ?? ''
  return { image: picture, video: mp4?.url ?? '' }
}

/** The text of a block with its bold, italic and links, as Markdown. */
function inline(block: Block, entities: Map<string, Entity>): string {
  const chars = [...block.text]
  const open: string[][] = chars.map(() => [])
  const close: string[][] = chars.map(() => [])
  const mark = (r: Range, before: string, after: string) => {
    // Code points, not UTF-16 units: Draft.js counts the former.
    const start = r.offset
    const end = Math.min(chars.length, r.offset + r.length) - 1
    if (start < 0 || end < start) return
    // Marks hug the text: spaces at their ends stay outside.
    let s = start
    let e = end
    while (s <= e && /\s/.test(chars[s])) s++
    while (e >= s && /\s/.test(chars[e])) e--
    if (e < s) return
    open[s].push(before)
    close[e].unshift(after)
  }
  for (const r of block.inlineStyleRanges ?? []) {
    if (r.style === 'Bold' || r.style === 'BOLD') mark(r, '**', '**')
    else if (r.style === 'Italic' || r.style === 'ITALIC') mark(r, '*', '*')
    else if (/strike/i.test(r.style)) mark(r, '~~', '~~')
    else if (/code/i.test(r.style)) mark(r, '`', '`')
  }
  for (const r of block.entityRanges ?? []) {
    const entity = entities.get(String(r.key))
    const href = entity?.type === 'LINK' ? entity.data?.url : ''
    if (href) mark(r, '[', `](${href})`)
  }
  return chars.map((c, i) => open[i].join('') + c + close[i].join('')).join('').trim()
}

async function embedded(ctx: SiteContext, ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  await Promise.all(
    ids.slice(0, 12).map(async (id) => {
      const t = await fx(ctx, 'i', id)
      if (!t) return
      const who = t.author?.screen_name ? `**${t.author.name ?? ''}** @${t.author.screen_name}` : ''
      const lines = [who, ...(t.text ?? '').split('\n'), ...(t.media?.photos ?? []).map((p) => image(p.url))]
      if (t.url) lines.push(`[${t.url}](${t.url})`)
      out.set(id, lines.filter((l, i) => l || i > 0).map((l) => (l ? `> ${l}` : '>')).join('\n'))
    }),
  )
  return out
}

async function markdownOf(ctx: SiteContext, article: Article): Promise<string> {
  const blocks = article.content?.blocks ?? []
  const map = article.content?.entityMap ?? []
  const entities = new Map<string, Entity>()
  if (Array.isArray(map)) for (const e of map) entities.set(String(e.key), e.value)
  else for (const [k, v] of Object.entries(map)) entities.set(k, v)
  const media = new Map<string, MediaEntity>()
  for (const m of article.media_entities ?? []) if (m.media_id) media.set(m.media_id, m)

  const tweetIds = [...entities.values()].filter((e) => e.type === 'TWEET' && e.data?.tweetId).map((e) => String(e.data.tweetId))
  const tweets = await embedded(ctx, tweetIds)

  const parts: string[] = []
  const cover = mediaUrl(article.cover_media).image
  if (cover) parts.push(image(cover))
  let list: string[] = []
  let ordered = 0
  const flush = () => {
    if (list.length) parts.push(list.join('\n'))
    list = []
    ordered = 0
  }
  for (const block of blocks) {
    const text = inline(block, entities)
    switch (block.type) {
      case 'unordered-list-item':
        list.push(`- ${text}`)
        continue
      case 'ordered-list-item':
        list.push(`${++ordered}. ${text}`)
        continue
    }
    flush()
    switch (block.type) {
      case 'header-one':
        if (text) parts.push(`## ${text}`)
        break
      case 'header-two':
        if (text) parts.push(`### ${text}`)
        break
      case 'header-three':
        if (text) parts.push(`#### ${text}`)
        break
      case 'blockquote':
        if (text) parts.push(text.split('\n').map((l) => `> ${l}`).join('\n'))
        break
      case 'code-block':
        parts.push('```\n' + block.text + '\n```')
        break
      case 'atomic': {
        for (const r of block.entityRanges ?? []) {
          const entity = entities.get(String(r.key))
          if (!entity) continue
          if (entity.type === 'MARKDOWN' && entity.data?.markdown) parts.push(String(entity.data.markdown).trim())
          else if (entity.type === 'TWEET') {
            const id = String(entity.data?.tweetId ?? '')
            parts.push(tweets.get(id) ?? `> [https://x.com/i/status/${id}](https://x.com/i/status/${id})`)
          } else if (entity.type === 'MEDIA') {
            for (const item of entity.data?.mediaItems ?? []) {
              const m = mediaUrl(media.get(String(item.mediaId)))
              if (m.video) parts.push(`${image(m.image)}\n\n[▶ Video](${m.video})`.trim())
              else if (m.image) parts.push(image(m.image))
            }
          } else if (entity.type === 'DIVIDER') parts.push('---')
          else if (entity.type === 'LINK' && entity.data?.url) parts.push(`[${entity.data.url}](${entity.data.url})`)
        }
        break
      }
      default:
        if (text) parts.push(text)
    }
  }
  flush()
  return parts.join('\n\n')
}

function iso(date: string): string {
  const d = new Date(date)
  return Number.isNaN(d.getTime()) ? date : d.toISOString()
}

export default {
  matches: (url) => route(url) !== null,
  async read(ctx): Promise<SiteNote | null> {
    const r = route(ctx.url)
    if (!r) return null
    const tweet = await fx(ctx, r.user, r.id)
    const article = tweet?.article
    if (!tweet || !article?.content?.blocks?.length) return null
    const markdown = settle(await markdownOf(ctx, article))
    const handle = tweet.author?.screen_name ?? ''
    return {
      title: article.title || (tweet.text ?? '').slice(0, 60),
      author: tweet.author?.name || (handle ? `@${handle}` : ''),
      published: iso(article.created_at || tweet.created_at || ''),
      description: summary(markdown.replace(/^!\[[^\]]*\]\([^)]*\)\s*/, '')),
      site: 'X',
      url: handle ? `https://x.com/${handle}/article/${r.id}` : tweet.url,
      markdown,
    }
  },
} satisfies Site
