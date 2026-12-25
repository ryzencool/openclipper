// 快手: a video's cover and caption, or the pictures of an image post. They are
// JSON in the page's source (`post.ts`).
import { HASHTAG, image, settle, shortTitle, summary, tag } from '../../lib/body.ts'
import { formatBeijingDateTime } from '../../lib/engine/clipFooter.ts'
import { arr, obj, str } from '../../lib/json.ts'
import type { Site } from '../../lib/site.ts'
import { idOf, load, urlsOf } from './post.ts'

export default {
  matches: (url) => idOf(url) !== null,
  async read(ctx) {
    const post = await load(ctx)
    if (post === 'none') return null
    if (typeof post === 'string') return { reason: post }
    const { id, photo } = post
    const caption = str(photo.caption).replace(/\u00a0/g, ' ')
    const text = caption.replace(HASHTAG, '').replace(/[ \t]+$/gm, '').trim()
    const video = photo.photoType === 'VIDEO'
    const atlas = obj(obj(photo.ext_params).atlas)
    const cdn = str(arr(atlas.cdn)[0])
    const slides = cdn ? arr(atlas.list).map((path) => `https://${cdn}${str(path)}`) : []
    const pictures = slides.length ? slides : urlsOf(photo.coverUrls).slice(0, 1)
    const created = Number(photo.timestamp)
    return {
      title: shortTitle(text.split('\n')[0]) || shortTitle(caption) || (video ? '快手视频' : '快手图文'),
      author: str(photo.userName),
      published: created > 0 ? formatBeijingDateTime(new Date(created)) : '',
      description: summary(text),
      tags: [...new Set([...caption.matchAll(HASHTAG)].map((match) => tag(match[1])))].filter(Boolean),
      site: '快手',
      url: `https://www.kuaishou.com/short-video/${id}`,
      markdown: settle([...pictures.map((url) => image(url)), text].filter(Boolean).join('\n\n')),
    }
  },
} satisfies Site
