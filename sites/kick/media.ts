// The stream of a Kick clip. Whole streams, hours long, are left alone.
import { stream } from '../../lib/hls.ts'
import { obj, str } from '../../lib/json.ts'
import type { MediaSite } from '../../lib/media.ts'
import { load } from './post.ts'

export default {
  async find({ url, kind, fetch }) {
    const found = await load({ url, fetch })
    if (typeof found === 'string') return { reason: found }
    const { clip } = found
    const playlist = str(clip.video_url) || str(clip.clip_url)
    const pieces = playlist && (await stream(fetch, playlist, kind))
    if (!pieces) return { reason: 'unreadable' }
    return [{ title: str(clip.title).trim() || `Clip of ${str(obj(clip.channel).username)}`, urls: [], pieces, cover: str(clip.thumbnail_url) }]
  },
} satisfies MediaSite
