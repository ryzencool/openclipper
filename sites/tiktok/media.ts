// The file of a TikTok video, as its page plays it: whole MP4s, all with the
// same sound. They are given only with the cookie that came with the page.
import { shortTitle } from '../../lib/body.ts'
import { arr, obj, str } from '../../lib/json.ts'
import { pick, type File, type Line, type MediaSite } from '../../lib/media.ts'
import { load, UA } from './post.ts'

export default {
  async find({ url, kind, fetch, render }) {
    const post = await load({ url, fetch, render })
    if (typeof post === 'string') return { reason: post }
    const { item, cookie } = post
    if (item.imagePost) return { reason: 'none' }
    const author = obj(item.author)
    if (author.downloadSetting === 3) return { reason: 'closed' }
    const video = obj(item.video)
    const files = arr(video.bitrateInfo).map(obj).map(({ PlayAddr, CodecType }): File => {
      const { UrlList, DataSize, Width, Height } = obj(PlayAddr)
      return { urls: arr(UrlList).map(str).filter(Boolean), size: Number(DataSize), height: Math.min(Number(Width), Number(Height)), other: CodecType !== 'h264' }
    }).filter(({ urls }) => urls.length > 0)
    const urls = pick(files, kind)?.urls ?? [str(video.playAddr)].filter(Boolean)
    if (!urls.length) return { reason: 'unreadable' }
    const subtitles = kind === 'speech' ? await subtitlesOf(video, fetch) : []
    if (!cookie && !subtitles.length) return { reason: 'blocked' }
    return [{
      title: shortTitle(str(item.desc).trim().split('\n')[0]) || `Video by @${str(author.uniqueId)}`,
      urls,
      headers: { 'User-Agent': UA, Referer: 'https://www.tiktok.com/', Cookie: cookie },
      cover: str(video.originCover) || str(video.cover),
      ...(subtitles.length ? { subtitles } : {}),
    }]
  },
} satisfies MediaSite

/** What is said, in the words it is said in: the others are translated. */
async function subtitlesOf(video: Record<string, unknown>, fetch: (input: string, init?: RequestInit) => Promise<Response>): Promise<Line[]> {
  const own = arr(obj(video.claInfo).captionInfos).map(obj).find(({ isOriginalCaption, captionFormat }) => isOriginalCaption && captionFormat === 'webvtt')
  if (!own) return []
  const response = await fetch(str(own.url), { headers: { 'User-Agent': UA } })
  return response.ok ? linesOf(await response.text()) : []
}

/** The lines of a WebVTT file. */
function linesOf(text: string): Line[] {
  const seconds = (time: string) => time.split(':').reduce((sum, part) => sum * 60 + Number(part), 0)
  return text.split(/\r?\n\r?\n/).flatMap((block): Line[] => {
    const lines = block.trim().split(/\r?\n/)
    const at = lines.findIndex((line) => line.includes(' --> '))
    if (at < 0) return []
    const [from, to] = lines[at].split(' --> ')
    return [{ from: seconds(from), to: seconds(to.split(' ')[0]), text: lines.slice(at + 1).join(' ') }]
  })
}
