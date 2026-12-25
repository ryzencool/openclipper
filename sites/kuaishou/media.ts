// The file of a 快手 video, as its page for phones plays it: whole MP4s.
import { HASHTAG, shortTitle } from '../../lib/body.ts'
import { arr, obj, str } from '../../lib/json.ts'
import { pick, type File, type MediaSite } from '../../lib/media.ts'
import { load, urlsOf } from './post.ts'

export default {
  async find({ url, kind, fetch }) {
    const post = await load({ url, fetch })
    if (typeof post === 'string') return { reason: post }
    const { photo } = post
    if (photo.photoType !== 'VIDEO') return { reason: 'none' }
    const offered = arr(obj(photo.manifest).adaptationSet).flatMap((set) => arr(obj(set).representation)).map(obj)
    const files = offered.map(({ url, backupUrl, width, height, avgBitrate, videoCodec }): File => ({
      urls: [url, ...arr(backupUrl)].map((one) => str(one).replace(/^http:/, 'https:')).filter(Boolean),
      height: Math.min(Number(width), Number(height)),
      size: Number(avgBitrate),
      other: videoCodec !== 'avc',
    }))
    // Some posts are offered as playlists (HLS), and whole only as `mainMvUrls`.
    const urls = pick(files.filter(({ urls }) => urls.length && !urls[0].includes('.m3u8')), kind)?.urls ?? urlsOf(photo.mainMvUrls)
    if (!urls.length) return { reason: 'unreadable' }
    const caption = str(photo.caption)
    return [{
      title: shortTitle(caption.replace(HASHTAG, '').trim().split('\n')[0]) || shortTitle(caption) || '快手视频',
      urls,
      cover: urlsOf(photo.coverUrls)[0],
      mute: offered.length > 0 && offered.every(({ mute }) => mute === true),
    }]
  },
} satisfies MediaSite
