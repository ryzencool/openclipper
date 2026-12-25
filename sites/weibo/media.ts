// The video of a 微博 post, or of the post it passes on, as the video's own
// page plays it: whole MP4s, up to 1080p for a visitor.
import { shortTitle, TOPIC } from '../../lib/body.ts'
import { obj, str, type Json } from '../../lib/json.ts'
import { pick, type File, type MediaSite } from '../../lib/media.ts'
import { loadStatus, loadVideo, resolve } from './post.ts'

export default {
  async find({ url, kind, fetch, render }) {
    const target = await resolve({ fetch }, url)
    if (!target || target.kind === 'article') return { reason: 'none' }
    let fid = target.kind === 'video' ? target.fid : ''
    if (target.kind === 'status') {
      const status = await loadStatus({ fetch, render }, target.id)
      if (!status) return { reason: 'blocked' }
      if (status === 'gone') return { reason: 'gone' }
      fid = videoOf(status) || videoOf(obj(status.retweeted_status))
      if (!fid) return { reason: 'none' }
    }
    const video = await loadVideo({ fetch }, fid)
    if (!video) return { reason: target.kind === 'video' ? 'gone' : 'unreadable' }
    if (video.live) return { reason: 'none' }
    if (video.is_paid) return { reason: 'paid' }
    const file = pick(filesOf(obj(video.urls)), kind)
    if (!file) return { reason: 'unreadable' }
    const cover = str(video.cover_image)
    return [{ title: titleOf(video), urls: file.urls, cover: cover && new URL(cover, 'https://weibo.com').href.replace(/^http:/, 'https:') }]
  },
} satisfies MediaSite

function videoOf(status: Json): string {
  const page = obj(status.page_info)
  return page.type === 'video' ? str(page.object_id) : ''
}

/** From `{"高清 1080P": "//f.video…"}`. */
function filesOf(urls: Json): File[] {
  return Object.entries(urls).flatMap(([name, value]): File[] => {
    const url = str(value)
    const height = Number(/(\d{3,4})P/i.exec(name)?.[1]) || (/2K/i.test(name) ? 1440 : /4K/i.test(name) ? 2160 : 0)
    // The larger ones have the better sound (128k against 48k).
    return url ? [{ urls: [new URL(url, 'https://weibo.com').href.replace(/^http:/, 'https:')], height, size: height, sound: height >= 720 ? 128 : 48 }] : []
  })
}

/** What its author called it, else what the post says. */
function titleOf(video: Json): string {
  const title = str(video.title).trim()
  if (title && !/的微博视频$/.test(title)) return title
  const text = str(video.text).replace(/<br\b[^>]*>/gi, '\n').replace(/<[^>]+>/g, '')
  return shortTitle(text.replace(TOPIC, ' ').trim()) || title || '微博视频'
}
