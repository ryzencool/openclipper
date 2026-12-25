// The videos of a post on Threads, one MP4 each. Those of the post it quotes
// when it has none itself.
import { shortTitle } from '../../lib/body.ts'
import type { MediaSite } from '../../lib/media.ts'
import { best, itemsOf, load, route, type Post } from './post.ts'

export default {
  async find({ url, fetch, render }) {
    const link = route(url)
    if (!link) return { reason: 'none' }
    const found = await load({ fetch, render }, link)
    if ('reason' in found) return found
    const { main } = found
    const post = [main, main.text_post_app_info?.share_info?.quoted_post].find((one) => one && itemsOf(one).some(filmed))
    if (!post) return { reason: 'none' }
    const title = shortTitle((post.caption?.text ?? '').split('\n')[0].replace(/https?:\/\/\S+/g, '').trim()) || `Video by @${post.user?.username}`
    return itemsOf(post).filter(filmed).map(({ video_versions, image_versions2, has_audio }) => ({
      title,
      urls: [...new Set(video_versions!.flatMap(({ url }) => url ?? []))],
      cover: best(image_versions2?.candidates),
      mute: has_audio === false,
    }))
  },
} satisfies MediaSite

const filmed = ({ video_versions }: Post) => Boolean(video_versions?.some(({ url }) => url))
