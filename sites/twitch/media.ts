// The file of a Twitch clip: whole MP4s, each asked for with the token that came
// with the clip. Whole streams, hours long, are left alone.
import { arr, obj, str } from '../../lib/json.ts'
import { pick, type MediaSite } from '../../lib/media.ts'
import { channelOf, load } from './post.ts'

export default {
  async find({ url, kind, fetch }) {
    const found = await load({ url, fetch })
    if (typeof found === 'string') return { reason: found }
    const { clip } = found
    const { signature, value } = obj(clip.playbackAccessToken)
    const files = arr(clip.videoQualities).map(obj).filter(({ sourceURL }) => sourceURL).map(({ quality, sourceURL }) => ({
      urls: [`${str(sourceURL)}?sig=${str(signature)}&token=${encodeURIComponent(str(value))}`],
      height: Number(quality),
      size: Number(quality),
    }))
    const file = pick(files, kind)
    if (!file) return { reason: 'unreadable' }
    return [{ title: str(clip.title).trim() || `Clip of ${channelOf(clip)}`, urls: file.urls, cover: str(clip.thumbnailURL) }]
  },
} satisfies MediaSite
