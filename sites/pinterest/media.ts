// Pinterest: a pin's videos, by the API of the site's own pages.
import { arr, obj, str, type Json } from '../../lib/json.ts'
import { stream } from '../../lib/hls.ts'
import type { Media, MediaSite } from '../../lib/media.ts'
import { follow } from '../../lib/short.ts'

const LINK = /^https:\/\/(?:[^/?#]+\.)?pinterest\.[a-z.]+\/pin\/(?:[^/?#]*--)?(\d+)/i

export default {
  async find({ url, kind, fetch }) {
    const id = LINK.exec((await follow(url, LINK, fetch, {})) ?? '')?.[1]
    if (!id) return { reason: 'none' }
    const data = JSON.stringify({ options: { id, field_set_key: 'unauth_react_main_pin' } })
    const response = await fetch(`https://www.pinterest.com/resource/PinResource/get/?data=${encodeURIComponent(data)}`, {
      headers: { 'X-Pinterest-PWS-Handler': 'www/[username].js' },
    })
    if (!response.ok) return { reason: response.status === 404 ? 'gone' : 'blocked' }
    const pin = obj(obj(obj(await response.json()).resource_response).data)
    // One, or one on each page of a story.
    const pages = arr(obj(pin.story_pin_data).pages).flatMap((page) => arr(obj(page).blocks))
    const lists = [pin.videos, ...pages.map((block) => obj(block).video)].map((video) => obj(obj(video).video_list)).filter((list) => Object.keys(list).length)
    const title = (str(pin.title) || str(pin.grid_title)).trim() || 'Pinterest'
    const found: Media[] = []
    for (const list of lists) {
      const files = Object.values(list).map(obj)
      const cover = str(files[0].thumbnail) || undefined
      const file = best(files, /\.mp4(?:\?|$)/)
      const playlist = best(files, /\.m3u8(?:\?|$)/)
      const pieces = !file && playlist && (await stream(fetch, playlist, kind))
      if (file) found.push({ title, urls: [file], cover })
      else if (pieces) found.push({ title, urls: [], pieces, cover })
      else return { reason: 'unreadable' }
    }
    return found.length ? found : { reason: 'none' }
  },
} satisfies MediaSite

const best = (files: Json[], kind: RegExp): string | undefined =>
  files.map((file) => ({ url: str(file.url), height: Number(file.height) })).filter(({ url }) => kind.test(url)).toSorted((a, b) => b.height - a.height)[0]?.url
