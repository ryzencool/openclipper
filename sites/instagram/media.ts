// The videos of an Instagram post or reel, from its embed page as the note is:
// one MP4 each.
import { shortTitle } from '../../lib/body.ts'
import type { MediaSite } from '../../lib/media.ts'
import { code, contextOf, embed, nodesOf } from './post.ts'

export default {
  async find({ url, fetch }) {
    const shortcode = code(url)
    if (!shortcode) return { reason: 'none' }
    const html = await embed({ fetch }, shortcode)
    if (!html) return { reason: 'blocked' }
    const post = contextOf(html)
    // Without its data, but with its caption: the post is there.
    if (!post) return { reason: html.includes('class="Caption"') ? 'unreadable' : 'gone' }
    const videos = nodesOf(post).filter((node) => node.is_video)
    if (!videos.length) return { reason: 'none' }
    const caption = post.edge_media_to_caption?.edges?.[0]?.node?.text ?? ''
    const title = shortTitle(caption.split('\n')[0]) || `Video by @${post.owner?.username}`
    const found = videos.flatMap(({ video_url, display_url }) => (video_url ? [{ title, urls: [video_url], cover: display_url }] : []))
    return found.length ? found : { reason: 'unreadable' }
  },
} satisfies MediaSite
