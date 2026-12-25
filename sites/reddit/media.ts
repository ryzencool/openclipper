// Reddit: a post's video, as the page made for embedding it carries it; its own
// page turns away who doesn't run its scripts.
import { stream } from '../../lib/hls.ts'
import { obj, arr, str } from '../../lib/json.ts'
import { pick, type MediaSite } from '../../lib/media.ts'

const POST = /^https:\/\/(?:[^/?#]+\.)?reddit\.com(\/(?:r|user)\/[^/?#]+\/comments\/[a-z0-9]+)/i
/** `redd.it/abc`, `/comments/abc`, and what its app shares, `/r/name/s/AbC`. */
const SHORT = /^https:\/\/(?:(?:www\.)?redd\.it\/\w|(?:[^/?#]+\.)?reddit\.com\/(?:comments\/\w|r\/[^/?#]+\/s\/\w))/i
const FILE = /^https:\/\/v\.redd\.it\/([a-z0-9]+)/i

export default {
  async find({ url, kind, fetch, render }) {
    const alone = FILE.exec(url)?.[1]
    if (alone) {
      const pieces = await stream(fetch, `https://v.redd.it/${alone}/HLSPlaylist.m3u8`, kind)
      return pieces ? [{ title: 'Reddit', urls: [], pieces }] : { reason: 'gone' }
    }
    let post = POST.exec(url)?.[1]
    if (!post && SHORT.test(url)) {
      // Only the page itself says where it leads.
      post = POST.exec((await render(url, { waitFor: 'location.pathname.includes("/comments/")' }))?.url ?? '')?.[1]
      if (!post) return { reason: 'blocked' }
    }
    if (!post) return { reason: 'none' }
    const response = await fetch(`https://embed.reddit.com${post}/`)
    if (!response.ok) return { reason: response.status === 404 ? 'gone' : 'blocked' }
    const source = await response.text()
    const player = /<shreddit-player\b[^>]*>/.exec(source)?.[0]
    if (!player) return { reason: 'none' }
    const told = (name: string) => plain(new RegExp(` ${name}="([^"]*)"`).exec(player)?.[1] ?? '')
    const title = plain(/<h1[^>]*>([^<]*)</.exec(source)?.[1] ?? '').trim() || 'Reddit'
    const cover = told('poster') || undefined
    if (kind === 'video') {
      // Whole, with its sound; the older ones don't have it.
      const files = arr(obj(obj(parsed(told('packaged-media-json'))).playbackMp4s).permutations).map((one) => obj(obj(one).source))
      const file = pick(files.map((one) => ({ urls: [str(one.url)], height: Math.min(...['width', 'height'].map((side) => Number(obj(one.dimensions)[side]))), size: Number(one.bitrateBps) })), kind)
      if (file) return [{ title, urls: file.urls, cover }]
    }
    const src = told('src')
    // A GIF, kept as a video.
    if (/[?&]format=mp4(?:&|$)/.test(src)) return [{ title, urls: [src], cover, mute: true }]
    const pieces = await stream(fetch, src, kind)
    return pieces ? [{ title, urls: [], pieces, cover }] : { reason: 'unreadable' }
  },
} satisfies MediaSite

const NAMES: Record<string, string> = { quot: '"', amp: '&', lt: '<', gt: '>', '#39': "'", '#x27': "'" }
const plain = (html: string): string => html.replace(/&(#?\w+);/g, (all, name) => NAMES[name] ?? all)

function parsed(json: string): unknown {
  try {
    return JSON.parse(json)
  } catch {
    return null
  }
}
