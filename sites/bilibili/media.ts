// The address of a 哔哩哔哩 video as its page's own player gets it for a visitor
// who isn't signed in. The video is one whole MP4 (`platform=html5`, 720p at
// most); the sound alone is a track of its own, a small part of the size.
import { normalizeBilibiliUrl } from '../../lib/engine/bilibiliToMarkdown/url.ts'
import type { Line, Media, MediaContext, MediaSite, NoMedia } from '../../lib/media.ts'

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  // The servers with the files answer 403 without it.
  Referer: 'https://www.bilibili.com/',
}

type View = {
  bvid: string
  title: string
  pic?: string
  pages?: { cid: number; part?: string }[]
  /** Where the video really is, when it is an episode (番剧, 电影, 课程). */
  redirect_url?: string
  rights?: { pay?: number; ugc_pay?: number; arc_pay?: number }
  is_upower_exclusive?: boolean
}

type Play = {
  durl?: { url: string; backup_url?: string[] | null }[]
  dash?: { audio?: { baseUrl: string; backupUrl?: string[] | null; bandwidth: number; codecs: string }[] | null }
}

type Player = { subtitle?: { subtitles?: { subtitle_url: string }[] | null } }

type Answer<T> = { code: number; data?: T }

export default {
  async find({ url, kind, fetch }) {
    const video = await videoOf(url, fetch)
    if (!video) return { reason: 'none' }
    const view = await ask<View>(fetch, `https://api.bilibili.com/x/web-interface/view?${video.id}`)
    if (typeof view === 'string') return { reason: view }
    if (view.redirect_url || view.rights?.pay || view.rights?.ugc_pay || view.rights?.arc_pay || view.is_upower_exclusive) return { reason: 'paid' }
    const pages = view.pages ?? []
    const page = pages[video.part - 1] ?? pages[0]
    if (!page) return { reason: 'unreadable' }

    const play = (query: string) => ask<Play>(fetch, `https://api.bilibili.com/x/player/playurl?bvid=${view.bvid}&cid=${page.cid}&${query}`)
    const found = (urls: string[]): Media => ({ title: titleOf(view, page.part, pages.indexOf(page) + 1), urls, headers: HEADERS })
    if (kind === 'speech') {
      const subtitles = await subtitlesOf(fetch, view.bvid, page.cid)
      if (subtitles.length) return [{ ...found([]), subtitles }]
    }
    if (kind !== 'video') {
      const sound = await play('fnval=16')
      const tracks = typeof sound === 'string' ? [] : (sound.dash?.audio ?? []).filter(({ codecs }) => codecs.startsWith('mp4a'))
      tracks.sort((a, b) => b.bandwidth - a.bandwidth)
      const track = kind === 'speech' ? tracks.at(-1) : tracks[0]
      if (track) return [found([track.baseUrl, ...(track.backupUrl ?? [])])]
    }
    const whole = await play('platform=html5&high_quality=1&qn=80')
    if (typeof whole === 'string') return { reason: whole }
    // More than one piece: an old upload cut into parts. None seen so far.
    if (whole.durl?.length !== 1) return { reason: 'unreadable' }
    const [file] = whole.durl
    return [{ ...found([file.url, ...(file.backup_url ?? [])]), cover: coverOf(view) }]
  },
} satisfies MediaSite

/** The API's words for the video a link leads to, and which of its parts. */
async function videoOf(link: string, fetch: MediaContext['fetch']): Promise<{ id: string; part: number } | null> {
  let url = normalizeBilibiliUrl(link)
  if (/^https:\/\/([^/]+\.)?b23\.tv\//i.test(url)) {
    const location = (await fetch(url, { headers: HEADERS, redirect: 'manual' })).headers.get('location')
    if (!location) return null
    url = normalizeBilibiliUrl(new URL(location, url).href)
  }
  const { pathname, searchParams } = new URL(url)
  const id = /^\/video\/(BV[0-9A-Za-z]+|av\d+)/i.exec(pathname)?.[1]
  if (!id) return null
  return { id: /^av/i.test(id) ? `aid=${id.slice(2)}` : `bvid=${id}`, part: Math.max(1, Number(searchParams.get('p')) || 1) }
}

/** The subtitles, none for the many videos whose subtitles are only for who signed in. */
async function subtitlesOf(fetch: MediaContext['fetch'], bvid: string, cid: number): Promise<Line[]> {
  const player = await ask<Player>(fetch, `https://api.bilibili.com/x/player/v2?bvid=${bvid}&cid=${cid}`)
  const url = typeof player === 'string' ? '' : player.subtitle?.subtitles?.[0]?.subtitle_url
  if (!url) return []
  const { body } = (await (await fetch(new URL(url, 'https://api.bilibili.com').href, { headers: HEADERS })).json()) as { body?: { from: number; to: number; content: string }[] }
  return (body ?? []).map(({ from, to, content }) => ({ from, to, text: content }))
}

/** The picture, no larger than a screen is wide (the servers resize what has `@…` after it). */
function coverOf({ pic }: View): string | undefined {
  return pic ? `${pic.replace(/^http:/, 'https:')}@1280w.jpg` : undefined
}

function titleOf(view: View, part: string | undefined, number: number): string {
  if ((view.pages?.length ?? 0) < 2) return view.title
  return [view.title, `P${number}`, part].filter(Boolean).join(' ')
}

/** The answer's data, or why there is none. */
async function ask<T>(fetch: MediaContext['fetch'], url: string): Promise<T | NoMedia> {
  const response = await fetch(url, { headers: HEADERS })
  // 412: the site takes the visitor for a machine.
  if (response.status === 412) return 'blocked'
  const { code, data } = (await response.json()) as Answer<T>
  if (code === 0 && data) return data
  if (code === -352 || code === -412 || code === -509 || code === -799) return 'blocked'
  if (code === -101 || code === -403) return 'login'
  if (code === -404 || code === 62002 || code === 62004) return 'gone'
  return 'unreadable'
}
