// TED: a talk's stream, else the one MP4 beside it, and its transcript. They
// are JSON in the page's source (`__NEXT_DATA__`).
import { stream } from '../../lib/hls.ts'
import { arr, jsonAfter, obj, str, type Json } from '../../lib/json.ts'
import type { Line, MediaSite } from '../../lib/media.ts'

const LINK = /^https:\/\/(?:www\.)?ted\.com\/talks\/([\w-]+)/i

export default {
  async find({ url, kind, fetch }) {
    const slug = LINK.exec(url)?.[1]
    if (!slug) return { reason: 'none' }
    const response = await fetch(`https://www.ted.com/talks/${slug}`)
    if (!response.ok) return { reason: response.status === 404 ? 'gone' : 'blocked' }
    const page = obj(obj(obj(jsonAfter(await response.text(), /id="__NEXT_DATA__"[^>]*>/)).props).pageProps)
    const talk = obj(page.videoData)
    const player = typeof talk.videoPlayerData === 'string' ? obj(JSON.parse(talk.videoPlayerData)) : obj(talk.videoPlayerData)
    const { hls, h264 } = obj(player.resources)
    const title = [str(talk.title), str(talk.presenterDisplayName)].filter(Boolean).join(' - ')
    if (!title) return { reason: 'unreadable' }
    if (kind === 'speech') {
      const words = obj(obj(page.transcriptData).translation)
      const subtitles = str(obj(words.language).internalLanguageCode) === str(talk.audioInternalLanguageCode) ? linesOf(words) : []
      if (subtitles.length) return [{ title, urls: [], subtitles }]
    }
    const cover = str(player.thumb) || undefined
    const playlist = str(obj(hls).stream)
    const pieces = playlist && (await stream(fetch, playlist, kind))
    if (pieces) return [{ title, urls: [], pieces, cover }]
    const urls = arr(h264).map((file) => str(obj(file).file)).filter(Boolean)
    // A talk shown by another site's player has neither.
    return urls.length ? [{ title, urls: [urls[0]], cover }] : { reason: 'none' }
  },
} satisfies MediaSite

function linesOf(words: Json): Line[] {
  const cues = arr(words.paragraphs).flatMap((one) => arr(obj(one).cues)).map(obj)
  const at = (i: number) => Number(cues[i].time) / 1000
  return cues.map((cue, i) => ({ from: at(i), to: i + 1 < cues.length ? at(i + 1) : at(i), text: str(cue.text).replace(/\s+/g, ' ') }))
}
