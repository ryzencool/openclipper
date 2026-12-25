// Odysee: a video's stream, else the file as it was sent up, by the API of the
// site's own pages.
import { stream } from '../../lib/hls.ts'
import { arr, obj, str, type Json } from '../../lib/json.ts'
import type { MediaSite } from '../../lib/media.ts'

/** `@Channel:8/some-title:e`, or the title alone; `$/…` are pages of its own. */
const LINK = /^https:\/\/(?:www\.)?odysee\.com\/(?:\$\/embed\/)?((?:@[^/?#$]+\/)?[^/?#$@]+)\/?(?:[?#]|$)/

export default {
  async find({ url, kind, fetch }) {
    const path = LINK.exec(url)?.[1]
    if (!path) return { reason: 'none' }
    const uri = `lbry://${decodeURIComponent(path).replace(/:(?=[0-9a-f]+(?:\/|$))/g, '#')}`
    const ask = async (method: string, params: object): Promise<Json | null> => {
      const response = await fetch(`https://api.na-backend.odysee.com/api/v1/proxy?m=${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', method, params, id: 1 }),
      })
      return response.ok ? obj(await response.json()) : null
    }
    const answer = await ask('resolve', { urls: [uri] })
    if (!answer) return { reason: 'blocked' }
    const claim = obj(obj(answer.result)[uri])
    if (claim.error) return { reason: 'gone' }
    const about = obj(claim.value)
    if (about.stream_type !== 'video' && about.stream_type !== 'audio') return { reason: 'none' }
    if (about.fee || arr(about.tags).some((tag) => /^c:(?:members-only|purchase|rental)/.test(str(tag)))) return { reason: 'paid' }
    const got = await ask('get', { uri })
    if (!got) return { reason: 'blocked' }
    const file = str(obj(got.result).streaming_url)
    if (!file) return { reason: 'login' }
    const title = str(about.title) || str(claim.name)
    const still = str(obj(about.thumbnail).url)
    const cover = /\.(?:jpe?g|png)$/i.test(still) ? still : undefined
    // The file may be of any size and kind; the site makes a stream of most.
    const pieces = await stream(fetch, `${file.replace(/\/[^/]*$/, '')}/${str(obj(about.source).sd_hash)}/master.m3u8`, kind)
    if (pieces) return [{ title, urls: [], pieces, cover }]
    return /^(?:video|audio)\/mp4$/.test(str(obj(about.source).media_type)) ? [{ title, urls: [file], cover }] : { reason: 'unreadable' }
  },
} satisfies MediaSite
