// Imgur: the videos of a post or an album, by the API of the site's own pages,
// under the id they give themselves.
import { arr, obj, str } from '../../lib/json.ts'
import type { MediaSite } from '../../lib/media.ts'

/** The id ends the address: `/a/ExAmPlE`, `/gallery/some-words-ExAmPlE`, `/ExAmPlE.mp4`. */
const LINK = /^https:\/\/(?:[^/?#]+\.)?imgur\.com\/(?:(a|gallery|t\/[^/?#]+)\/)?(?:[^/?#]*-)?([A-Za-z0-9]{5,8})(?:\.\w+)?\/?(?:[?#]|$)/
const API = 'https://api.imgur.com/post/v1'

export default {
  async find({ url, fetch }) {
    const [, album, id] = LINK.exec(url) ?? []
    if (!id) return { reason: 'none' }
    // What is in the gallery may be either.
    const kinds = album === 'a' ? ['albums'] : album ? ['albums', 'media'] : ['media', 'albums']
    for (const kind of kinds) {
      const response = await fetch(`${API}/${kind}/${id}?client_id=546c25a59c58ad7&include=media`)
      if (response.status === 404) continue
      if (!response.ok) return { reason: 'blocked' }
      const post = obj(await response.json())
      const videos = arr(post.media).map(obj).filter((one) => one.type === 'video' || one.ext === 'gif')
      if (!videos.length) return { reason: 'none' }
      return videos.map((video) => {
        const about = obj(video.metadata)
        return {
          title: str(about.title) || str(post.title) || 'Imgur',
          // It keeps a GIF as a video too.
          urls: [`https://i.imgur.com/${str(video.id)}.mp4`],
          cover: `https://i.imgur.com/${str(video.id)}h.jpg`,
          mute: about.has_sound !== true,
        }
      })
    }
    return { reason: 'gone' }
  },
} satisfies MediaSite
