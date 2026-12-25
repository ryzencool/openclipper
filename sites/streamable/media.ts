// Streamable: one video a link, by the site's own API.
import { obj, str } from '../../lib/json.ts'
import { pick, type MediaSite } from '../../lib/media.ts'

const LINK = /^https:\/\/(?:www\.)?streamable\.com\/(?:[eos]\/)?([a-z0-9]{3,12})\/?(?:[?#]|$)/i
/** Some addresses have it twice, others only `//`. */
const https = (url: unknown): string => str(url).replace(/^(?:https?:)*\/\//, 'https://')

export default {
  async find({ url, kind, fetch }) {
    const code = LINK.exec(url)?.[1]
    if (!code) return { reason: 'none' }
    const response = await fetch(`https://api.streamable.com/videos/${code}`)
    if (!response.ok) return { reason: response.status === 404 ? 'gone' : 'blocked' }
    const video = obj(await response.json())
    const files = Object.values(obj(video.files)).map(obj).filter((file) => /\.mp4\?/.test(str(file.url)))
    const file = pick(files.map((file) => ({ urls: [https(file.url)], height: Math.min(Number(file.width), Number(file.height)), size: Number(file.height) })), kind)
    if (!file) return { reason: 'unreadable' }
    return [{ title: str(video.title) || 'Streamable', urls: file.urls, cover: https(video.thumbnail_url) || undefined }]
  },
} satisfies MediaSite
