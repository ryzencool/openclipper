// The video of a 小红书 note as its page's own player gets it: whole MP4s, named
// in the data the page keeps (`__INITIAL_STATE__`).
import { shortTitle } from '../../lib/body.ts'
import { fetchXiaohongshuPageHtml, resolveXiaohongshuCaptureUrl } from '../../lib/engine/xiaohongshuToMarkdown/resolve.ts'
import { assertXiaohongshuUrl, isXiaohongshuNoteUrl, toXiaohongshuExploreUrl } from '../../lib/engine/xiaohongshuToMarkdown/url.ts'
import { arr, jsonAfter, obj, str, type Json } from '../../lib/json.ts'
import { pick, type File, type MediaSite } from '../../lib/media.ts'

export default {
  async find({ url, kind, fetch }) {
    const asking = { fetcher: fetch, timeoutMs: 15_000 }
    const { url: link, cookies } = await resolveXiaohongshuCaptureUrl(toXiaohongshuExploreUrl(assertXiaohongshuUrl(url)), asking)
    if (!isXiaohongshuNoteUrl(link)) return { reason: 'none' }
    const page = await fetchXiaohongshuPageHtml(toXiaohongshuExploreUrl(link), { ...asking, cookies })
    if (!page) return { reason: 'blocked' }
    const note = noteOf(page.html)
    if (!note) {
      const { pathname } = new URL(page.finalUrl)
      // The token in the link is wrong or too old; a note taken down answers the same.
      return { reason: pathname.startsWith('/404') ? 'expired' : pathname.startsWith('/website-login') ? 'blocked' : 'unreadable' }
    }
    if (note.type !== 'video') return { reason: 'none' }
    const media = obj(obj(note.video).media)
    const file = pick(filesOf(obj(media.stream)), kind)
    // None in the clear when it is protected.
    if (!file) return { reason: 'unreadable' }
    const words = str(note.title) || str(note.desc).replace(/#[^#\n]+\[话题\]#/g, '').trim()
    return [{ title: shortTitle(words) || '小红书视频', urls: file.urls, cover: safe(str(obj(arr(note.imageList)[0]).url)) }]
  },
} satisfies MediaSite

/** The note in the page's data: the phone's page keeps it in one place, the computer's in another. */
function noteOf(html: string): Json | null {
  const state = obj(jsonAfter(html, 'window.__INITIAL_STATE__'))
  const phone = obj(obj(obj(state.noteData).data).noteData)
  if (phone.type) return phone
  const { noteDetailMap, firstNoteId, currentNoteId } = obj(state.note)
  const computer = obj(obj(obj(noteDetailMap)[str(currentNoteId) || str(firstNoteId)]).note)
  return computer.type ? computer : null
}

/** From `{h264: [{…}], h265: [{…}], av1: []}`. */
function filesOf(stream: Json): File[] {
  return Object.entries(stream).flatMap(([codec, files]) =>
    arr(files).map(obj).map(({ masterUrl, backupUrls, width, height, size, audioBitrate }): File => ({
      urls: [masterUrl, ...arr(backupUrls)].map(str).filter(Boolean).map(safe),
      height: Math.min(Number(width), Number(height)),
      size: Number(size),
      sound: Number(audioBitrate),
      other: codec !== 'h264',
    })).filter(({ urls }) => urls.length > 0))
}

/** The servers with the files have https too, and phones take nothing else. */
const safe = (url: string) => url.replace(/^http:/, 'https:')
