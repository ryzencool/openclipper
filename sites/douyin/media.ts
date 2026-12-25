// The files of a 抖音 video, as its page's own player gets them for a visitor
// who isn't signed in: whole MP4s in many sizes, all with the same sound.
import { shortTitle } from '../../lib/body.ts'
import { arr, obj, str } from '../../lib/json.ts'
import { pick, type File, type MediaSite } from '../../lib/media.ts'
import { answered, checking, draw, locate, UA } from './post.ts'

export default {
  async find({ url, kind, fetch, render }) {
    const post = await locate({ url, fetch })
    if (!post || post.images) return { reason: 'none' }
    const page = await draw(render, post, true)
    const aweme = page && answered(page.html)
    if (!aweme) return { reason: !page ? 'blocked' : checking(page.html) ? 'human' : 'unreadable' }
    // Pictures with music are a post of their own kind.
    if (arr(aweme.images).length > 0) return { reason: 'none' }
    // An episode of a paid series: a visitor's file is only its beginning.
    if (Number(obj(aweme.series_paid_info).item_price) > 0 || Number(obj(aweme.entertainment_video_paid_way).paid_type) > 0) return { reason: 'paid' }
    // The author's own choice; the site's other limits (its length, say) say
    // nothing of what the author wants.
    if (obj(obj(obj(aweme.video_control).download_info).fail_info).reason === 'only_self') return { reason: 'closed' }
    const video = obj(aweme.video)
    // `dash` holds the picture alone, its sound elsewhere.
    const files = arr(video.bit_rate).map(obj).filter(({ format }) => format !== 'dash').map(({ play_addr, is_h265 }): File => {
      const { url_list, data_size, width, height } = obj(play_addr)
      return { urls: arr(url_list).map(str).filter(Boolean), size: Number(data_size), height: Math.min(Number(width), Number(height)), other: Boolean(is_h265) }
    }).filter(({ urls }) => urls.length > 0)
    const file = pick(files, kind)
    if (!file) return { reason: 'unreadable' }
    const title = str(aweme.item_title) || str(aweme.desc)
    return [{
      title: shortTitle(title.replace(/#[^\s#]+/g, '').trim() || title) || '抖音视频',
      urls: file.urls,
      // Some of the servers with the files answer 403 without it.
      headers: { 'User-Agent': UA, Referer: 'https://www.douyin.com/' },
      cover: arr(obj(video.origin_cover).url_list).map(str).find((picture) => /\.jpe?g/i.test(picture)),
    }]
  },
} satisfies MediaSite
