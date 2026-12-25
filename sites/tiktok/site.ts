// TikTok: a video's cover and caption, or the pictures of a photo post. They
// are JSON in the page's source (`post.ts`).
import { image, settle, shortTitle, summary, tag } from '../../lib/body.ts'
import { arr, obj, str } from '../../lib/json.ts'
import type { Site } from '../../lib/site.ts'
import { isPost, load } from './post.ts'

/** @someone in a caption, linked to their profile. */
const linkMentions = (text: string): string => text.replace(/(^|[^\w.@/])@([\w.]{1,23}\w)/g, '$1[@$2](https://www.tiktok.com/@$2)')

export default {
  matches: isPost,
  async read(ctx) {
    const post = await load(ctx)
    if (post === 'none') return null
    if (typeof post === 'string') return { reason: post }
    const { id, item } = post
    const author = obj(item.author)
    const user = str(author.uniqueId)
    const caption = str(item.desc).trim()
    const slides = arr(obj(item.imagePost).images).map((slide) => str(arr(obj(obj(slide).imageURL).urlList)[0])).filter(Boolean)
    const video = obj(item.video)
    const pictures = slides.length ? slides : [str(video.originCover) || str(video.cover)]
    const created = Number(item.createTime)
    return {
      title: shortTitle(caption.split('\n')[0]) || `${slides.length ? 'Photos' : 'Video'} by @${user}`,
      author: str(author.nickname) || `@${user}`,
      published: created > 0 ? new Date(created * 1000).toISOString() : '',
      description: summary(caption),
      tags: [...new Set([...caption.matchAll(/#([\p{L}\p{N}_]+)/gu)].map((match) => tag(match[1])))].filter(Boolean),
      site: 'TikTok',
      url: `https://www.tiktok.com/@${user}/${slides.length ? 'photo' : 'video'}/${id}`,
      markdown: settle([...pictures.map((url) => image(url)), linkMentions(caption)].filter(Boolean).join('\n\n')),
    }
  },
} satisfies Site
