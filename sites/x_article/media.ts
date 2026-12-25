// The videos of a post on X, from FxTwitter's API as the articles are: whole
// MP4s in a few sizes. Those of the post it quotes when it has none itself.
import { shortTitle } from '../../lib/body.ts'
import { pick, type File, type MediaSite } from '../../lib/media.ts'

type Item = { type?: string; thumbnail_url?: string; width?: number; height?: number; formats?: { url?: string; bitrate?: number; container?: string; codec?: string }[] }
type Tweet = { text?: string; author?: { name?: string; screen_name?: string }; media?: { all?: Item[] } | null; quote?: Tweet | null }

const POST = /^\/[^/]+\/status\/(\d+)(?:\/video\/(\d+))?/

export default {
  async find({ url, kind, fetch }) {
    const [, id, number] = POST.exec(new URL(url).pathname) ?? []
    if (!id) return { reason: 'none' }
    const response = await fetch(`https://api.fxtwitter.com/status/${id}`, { headers: { Accept: 'application/json', 'User-Agent': 'openclipper' } })
    if (response.status === 404) return { reason: 'gone' }
    // The post of an account only its followers may read.
    if (response.status === 401) return { reason: 'login' }
    if (!response.ok) return { reason: 'blocked' }
    const { tweet } = (await response.json()) as { tweet?: Tweet | null }
    const post = [tweet, tweet?.quote].find((one) => one?.media?.all?.some(moving))
    if (!post) return { reason: 'none' }
    const items = post.media!.all!
    // `/video/2` is the second of its pictures and videos.
    const meant = items[Number(number) - 1]
    const found = (meant && moving(meant) ? [meant] : items.filter(moving)).flatMap((item) => {
      const file = pick(filesOf(item), kind)
      return file ? [{ title: titleOf(post), urls: file.urls, cover: item.thumbnail_url, mute: item.type === 'gif' }] : []
    })
    return found.length ? found : { reason: 'unreadable' }
  },
} satisfies MediaSite

const moving = ({ type }: Item) => type === 'video' || type === 'gif'

function filesOf({ formats = [], width = 0, height = 0 }: Item): File[] {
  return formats.flatMap(({ url, bitrate = 0, container, codec }): File[] => {
    if (!url || container !== 'mp4') return []
    // Each has its size in its address (`/vid/avc1/1280x720/`).
    const [, w, h] = /\/(\d+)x(\d+)\//.exec(url) ?? [0, width, height]
    // The sound gets better in steps, 32k, 64k and 128k.
    const sound = bitrate >= 2_000_000 ? 128 : bitrate >= 800_000 ? 64 : 32
    return [{ urls: [url], height: Math.min(Number(w), Number(h)), size: bitrate, sound, other: Boolean(codec && codec !== 'h264') }]
  })
}

function titleOf({ text = '', author }: Tweet): string {
  const line = text.replace(/https?:\/\/\S+/g, '').trim().split('\n')[0]
  return shortTitle(line) || `Video by @${author?.screen_name ?? 'x'}`
}
