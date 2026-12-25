// Rumble: a video's files, as the page made for embedding it carries them; its
// own page is behind a check.
import { stream } from '../../lib/hls.ts'
import { jsonAfter, obj, str } from '../../lib/json.ts'
import { pick, type MediaSite } from '../../lib/media.ts'

const EMBED = /rumble\.com\/embed\/(?:u\w+\.)?(v[a-z0-9]+)/i

export default {
  async find({ url, kind, fetch }) {
    let id = EMBED.exec(url)?.[1]
    if (!id) {
      const page = /^https:\/\/(?:www\.)?rumble\.com\/v[a-z0-9]+[^/?#]*/i.exec(url)?.[0]
      if (!page) return { reason: 'none' }
      const response = await fetch(`https://rumble.com/api/Media/oembed.json?url=${encodeURIComponent(page)}`)
      if (!response.ok) return { reason: response.status === 404 ? 'gone' : 'blocked' }
      id = EMBED.exec(str(obj(await response.json().catch(() => null)).html))?.[1]
      if (!id) return { reason: 'none' }
    }
    const response = await fetch(`https://rumble.com/embed/${id}/`)
    if (!response.ok) return { reason: response.status === 404 || response.status === 410 ? 'gone' : 'blocked' }
    const source = await response.text()
    const files = obj(jsonAfter(source, '"ua":'))
    const told = (name: string): string => {
      const text = new RegExp(`"${name}":("(?:[^"\\\\]|\\\\.)*")`).exec(source.slice(source.indexOf('"ua":')))?.[1]
      return text ? str(JSON.parse(text)) : ''
    }
    const title = told('title') || 'Rumble'
    const cover = told('i') || undefined
    const file = pick(
      Object.entries(obj(files.mp4)).map(([height, one]) => ({ urls: [str(obj(one).url)], height: Number(height), size: Number(obj(obj(one).meta).size) })),
      kind,
    )
    if (file) return [{ title, urls: file.urls, cover }]
    // Newer ones are streams only. On air it is one too, which isn't taken.
    for (const one of Object.values({ ...obj(files.tar), ...obj(files.hls) })) {
      const playlist = str(obj(one).url)
      const pieces = playlist && (await stream(fetch, playlist, kind))
      if (pieces) return [{ title, urls: [], pieces, cover }]
    }
    return { reason: 'unreadable' }
  },
} satisfies MediaSite
