// The Internet Archive: the video its page starts with, or the one the link
// names, by the site's own API.
import { arr, obj, str } from '../../lib/json.ts'
import { pick, type MediaSite } from '../../lib/media.ts'

const LINK = /^https:\/\/(?:www\.)?archive\.org\/details\/([^/?#]+)(?:\/([^?#]+))?/i

export default {
  async find({ url, kind, fetch }) {
    const [, id, path] = LINK.exec(url) ?? []
    if (!id) return { reason: 'none' }
    const response = await fetch(`https://archive.org/metadata/${id}`)
    if (!response.ok) return { reason: 'blocked' }
    const item = obj(await response.json())
    if (!item.metadata || item.is_dark) return { reason: 'gone' }
    const about = obj(item.metadata)
    if (about['access-restricted-item']) return { reason: 'login' }
    const files = arr(item.files).map(obj).filter((file) => /\.(?:mp4|m4v)$/i.test(str(file.name)) && file.private !== 'true')
    /** What it was made from tells which files are of one video. */
    const whole = (file: (typeof files)[number]) => str(file.original) || str(file.name)
    const named = path && decodeURIComponent(path)
    const first = named ? files.find((file) => file.name === named || whole(file) === named) : files.toSorted((a, b) => whole(a).localeCompare(whole(b), 'en', { numeric: true }))[0]
    if (!first) return { reason: 'none' }
    const same = files.filter((file) => whole(file) === whole(first))
    const file = pick(
      same.map((file) => ({
        urls: [`https://archive.org/download/${id}/${str(file.name).split('/').map(encodeURIComponent).join('/')}`],
        height: Number(file.height),
        size: Number(file.size),
        // `h.264`, `h.264 IA`, `512Kb MPEG4`: made by the site. Any other may hold anything.
        other: !/h\.264|512kb/i.test(str(file.format)),
      })),
      kind,
    )!
    return [{ title: str(first.title) || str([about.title].flat()[0]) || id, urls: file.urls }]
  },
} satisfies MediaSite
