// 哔哩哔哩: 图文, 动态 and 专栏 through the site's public APIs; a
// video as its cover, description and the parts it is made of (the video
// itself: media.ts, when the user asks for it).
import { parseBilibiliOpusPage, type BilibiliPost } from '../../lib/engine/bilibiliToMarkdown/post.ts'
import { loadBilibiliPost, resolveBilibiliTarget } from '../../lib/engine/bilibiliToMarkdown/resolve.ts'
import { cleanBilibiliVideoDescription } from '../../lib/engine/bilibiliToMarkdown/description.ts'
import { isBilibiliUrl, normalizeBilibiliUrl } from '../../lib/engine/bilibiliToMarkdown/url.ts'
import { formatBeijingDateTime } from '../../lib/engine/clipFooter.ts'
import { image, paragraphs, settle, summary, tag, TOPIC, topics, untopic } from '../../lib/body.ts'
import type { Site, SiteContext, SiteNote } from '../../lib/site.ts'

const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'

type View = {
  bvid?: string
  title?: string
  desc?: string
  pic?: string
  pubdate?: number
  owner?: { name?: string }
  pages?: { part?: string }[]
}

type Detail = { View?: View; Tags?: { tag_name?: string; tag_type?: string }[] }

// The video and its tags (`view/detail`), else the video alone (`view`).
async function load(ctx: SiteContext, query: string): Promise<{ view: View; tags: string[] } | null> {
  const headers = { 'User-Agent': UA, Referer: 'https://www.bilibili.com/' }
  try {
    const response = await ctx.fetch(`https://api.bilibili.com/x/web-interface/view/detail?${query}`, { headers })
    const envelope = (await response.json()) as { code?: number; data?: Detail }
    const view = envelope.data?.View
    if (envelope.code === 0 && view?.title) {
      const tags = (envelope.data?.Tags ?? []).map((t) => tag(t.tag_name ?? '')).filter(Boolean)
      return { view, tags: [...new Set(tags)] }
    }
  } catch {
    // The plain view below.
  }
  const response = await ctx.fetch(`https://api.bilibili.com/x/web-interface/view?${query}`, { headers })
  const envelope = (await response.json()) as { code?: number; data?: View }
  return envelope.code === 0 && envelope.data?.title ? { view: envelope.data, tags: [] } : null
}

async function video(ctx: SiteContext, url: string): Promise<SiteNote | null> {
  const id = /\/video\/(BV[0-9A-Za-z]+|av\d+)/i.exec(new URL(url).pathname)?.[1]
  if (!id) return null
  const query = id.toLowerCase().startsWith('av') ? `aid=${id.slice(2)}` : `bvid=${id}`
  const loaded = await load(ctx, query)
  if (!loaded) return null
  const data = loaded.view
  const parts = (data.pages ?? []).map((p) => p.part ?? '').filter(Boolean)
  const markdown = settle(
    [
      image((data.pic ?? '').replace(/^http:/, 'https:')),
      paragraphs(cleanBilibiliVideoDescription(data.desc)),
      parts.length > 1 ? parts.map((part, i) => `${i + 1}. ${part}`).join('\n') : '',
    ]
      .filter(Boolean)
      .join('\n\n'),
  )
  return {
    title: data.title ?? '',
    author: data.owner?.name ?? '',
    published: data.pubdate ? formatBeijingDateTime(new Date(data.pubdate * 1000)) : '',
    description: summary(cleanBilibiliVideoDescription(data.desc)),
    tags: loaded.tags,
    site: '哔哩哔哩',
    url: `https://www.bilibili.com/video/${data.bvid ?? id}`,
    markdown: markdown || image(data.pic ?? ''),
  }
}

/** A 图文 / 专栏 as its drawn page holds it (`__INITIAL_STATE__`). */
async function drawn(ctx: SiteContext, url: string, id: string): Promise<BilibiliPost | null> {
  const page = await ctx.render(url, { userAgent: 'desktop', waitFor: '!!(window.__INITIAL_STATE__ && window.__INITIAL_STATE__.detail)', timeout: 15_000 })
  return page ? parseBilibiliOpusPage(page.html, id) : null
}

/** The video a video dynamic (`t.bilibili.com/<id>` of a 投稿) is about. */
async function videoOfDynamic(ctx: SiteContext, id: string): Promise<string | null> {
  try {
    const response = await ctx.fetch(`https://api.bilibili.com/x/polymer/web-dynamic/v1/detail?id=${id}&features=itemOpusStyle`, {
      headers: { 'User-Agent': UA, Referer: 'https://www.bilibili.com/' },
    })
    const text = await response.text()
    const bvid = /"bvid"\s*:\s*"(BV[0-9A-Za-z]+)"/.exec(text)?.[1]
    return bvid ? `https://www.bilibili.com/video/${bvid}` : null
  } catch {
    return null
  }
}

export default {
  matches: isBilibiliUrl,
  async read(ctx) {
    const target = await resolveBilibiliTarget(normalizeBilibiliUrl(ctx.url), { fetcher: ctx.fetch })
    if (target.kind === 'video') return await video(ctx, target.url)
    let post: BilibiliPost | null
    try {
      post = await loadBilibiliPost(target.ref, { fetcher: ctx.fetch, timeoutMs: 12_000 })
    } catch {
      // Risk control (-352, a captcha page): the post's page drawn in a web view.
      post = await drawn(ctx, target.ref.kind === 'article' ? `https://www.bilibili.com/read/cv${target.ref.id}` : `https://www.bilibili.com/opus/${target.ref.id}`, target.ref.id)
      if (!post) return null
    }
    // A dynamic that is really a video: the video's own note.
    if (!post) {
      const linked = await videoOfDynamic(ctx, target.ref.id)
      return linked ? await video(ctx, linked) : null
    }
    const markdown = settle(untopic(post.bodyMarkdown))
    return {
      title: post.title.replace(TOPIC, '$1').trim(),
      author: post.author,
      published: post.publishTime,
      description: summary(markdown),
      tags: topics(post.bodyMarkdown),
      site: '哔哩哔哩',
      url: post.sourceUrl,
      markdown,
    }
  },
} satisfies Site
