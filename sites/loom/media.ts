// The file of a Loom recording, as its page plays it: a stream whose addresses
// are all signed alike, or one MP4.
import { stream } from '../../lib/hls.ts'
import { obj, str } from '../../lib/json.ts'
import type { MediaSite } from '../../lib/media.ts'
import { linesOf } from '../../lib/vtt.ts'
import { load } from './post.ts'

export default {
  async find({ url, kind, fetch }) {
    const found = await load({ url, fetch })
    if (typeof found === 'string') return { reason: found }
    const { id, video, captions } = found
    if (video.download_enabled === false || video.downloadable === false) return { reason: 'closed' }
    const title = str(video.name) || 'Loom'
    const cover = str(obj(video.defaultThumbnails).static)
    if (kind === 'speech' && captions) {
      const response = await fetch(captions)
      const subtitles = response.ok ? linesOf(await response.text()) : []
      if (subtitles.length) return [{ title, urls: [], subtitles }]
    }
    const response = await fetch(`https://www.loom.com/api/campaigns/sessions/${id}/raw-url`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ anonID: '0', deviceID: '0', force_original: false, password: null }),
    })
    if (!response.ok) return { reason: 'blocked' }
    const answer = obj(await response.json().catch(() => null))
    const address = str(answer.url)
    if (/\.mp4(\?|$)/.test(address)) return [{ title, urls: [address], cover }]
    if (!/\.m3u8(\?|$)/.test(address)) return { reason: 'unreadable' }
    const query = Object.entries(obj(answer.part_credentials)).map(([name, value]) => `${name}=${str(value)}`).join('&')
    const pieces = await stream(fetch, address, kind, { query })
    return pieces ? [{ title, urls: [], pieces, cover }] : { reason: 'unreadable' }
  },
} satisfies MediaSite
