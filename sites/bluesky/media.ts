// The videos of a Bluesky post, and of the author's replies that carry it on,
// as the note has them: streams of pieces.
import { shortTitle } from '../../lib/body.ts'
import { stream } from '../../lib/hls.ts'
import type { Media, MediaSite } from '../../lib/media.ts'
import { load } from './post.ts'

export default {
  async find({ url, kind, fetch }) {
    const posts = await load({ url, fetch })
    if (typeof posts === 'string') return { reason: posts }
    const { author, record } = posts[0]
    // The author wants it seen by those with an account: the site keeps to that, the API doesn't.
    if (author.labels?.some(({ val }) => val === '!no-unauthenticated')) return { reason: 'login' }
    const title = shortTitle((record.text ?? '').replace(/https?:\/\/\S+/g, '').trim()) || `Video by @${author.handle}`
    const found: Media[] = []
    for (const { embed } of posts) {
      const video = embed?.media ?? embed
      if (video?.$type !== 'app.bsky.embed.video#view') continue
      const pieces = await stream(fetch, video.playlist, kind)
      if (!pieces) return { reason: 'unreadable' }
      found.push({ title, urls: [], pieces, cover: video.thumbnail })
    }
    return found.length ? found : { reason: 'none' }
  },
} satisfies MediaSite
