// Facebook: a public video's files, as its page carries them for a computer's
// browser. Most of what is shared there is for friends only.
import { jsonAfter, obj, str } from '../../lib/json.ts'
import type { MediaSite } from '../../lib/media.ts'

const LINK = /^https:\/\/(?:(?:[^/?#]+\.)?facebook\.com\/(?:watch\/?\?|reel\/\d|share\/[vr]\/\w|[^?#]+\/videos\/)|fb\.watch\/\w)/i
const ID = /(?:\/reel\/|\/videos\/(?:[^/?#]+\/)?|[?&]v=)(\d+)/
const MARK = '"videoDeliveryLegacyFields":'
// Else it sends a page without the video.
const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml',
  'Sec-Fetch-Dest': 'document',
  'Sec-Fetch-Mode': 'navigate',
  'Sec-Fetch-Site': 'none',
}

export default {
  async find({ url, kind, fetch }) {
    if (!LINK.test(url)) return { reason: 'none' }
    // Phones are sent to another page.
    const response = await fetch(url.replace(/^https:\/\/(?:m|mbasic|touch|web)\.facebook/, 'https://www.facebook'), { headers: HEADERS })
    if (/^https:\/\/[^/]+\/login/.test(response.url)) return { reason: 'login' }
    if (!response.ok) return { reason: response.status === 404 ? 'gone' : 'blocked' }
    const page = await response.text()
    // A shared link leads to the video's own.
    const id = ID.exec(response.url)?.[1] ?? ID.exec(url)?.[1]
    if (!id) return { reason: 'none' }
    // A reel's page has the ones that come after it too.
    let files: Record<string, unknown> = {}
    for (let at = page.indexOf(MARK); at >= 0 && !files.id; at = page.indexOf(MARK, at + 1)) {
      const one = obj(jsonAfter(page.slice(at, at + 20_000), MARK))
      if (str(one.id) === id) files = one
    }
    const [sharp, small] = [str(files.browser_native_hd_url), str(files.browser_native_sd_url)]
    const file = kind === 'video' ? sharp || small : small || sharp
    // It says the same of one taken down and one kept from visitors.
    if (!file) return { reason: 'login' }
    const about = (pattern: RegExp) => plain(pattern.exec(page)?.[1] ?? '').trim()
    // A reel has no title, only what was written with it.
    const title = [about(/<title>([^<]*)/), about(/property="og:description" content="([^"]*)"/).split('\n')[0]].find((text) => text && text !== 'Facebook')
    const cover = about(/property="og:image" content="([^"]*)"/)
    return [{ title: title ?? 'Facebook', urls: [file], cover: /\.(?:jpe?g|png)\?/i.test(cover) ? cover : undefined }]
  },
} satisfies MediaSite

const NAMES: Record<string, string> = { quot: '"', amp: '&', lt: '<', gt: '>' }
const plain = (html: string): string =>
  html.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (all, hex, number, name) => (name ? (NAMES[name] ?? all) : String.fromCodePoint(hex ? parseInt(hex, 16) : Number(number))))
