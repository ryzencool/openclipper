// PeerTube, on the servers `site.json` names: whole files, by the API every
// server has.
import { arr, obj, str } from '../../lib/json.ts'
import { pick, type MediaSite } from '../../lib/media.ts'
import { linesOf } from '../../lib/vtt.ts'

const LINK = /^(https:\/\/[^/?#]+)\/(?:w|videos\/watch)\/([\w-]{8,})\/?(?:[?#;]|$)/

export default {
  async find({ url, kind, fetch }) {
    const [, server, id] = LINK.exec(url) ?? []
    if (!id) return { reason: 'none' }
    const api = `${server}/api/v1/videos/${id}`
    const response = await fetch(api)
    if (!response.ok) return { reason: response.status === 404 || response.status === 400 ? 'gone' : response.status === 401 || response.status === 403 ? 'login' : 'blocked' }
    const video = obj(await response.json())
    if (video.downloadEnabled === false) return { reason: 'closed' }
    const title = str(video.name) || 'PeerTube'
    if (kind === 'speech') {
      const spoken = str(obj(video.language).id)
      const captions = arr(obj(await fetch(`${api}/captions`).then((answer) => (answer.ok ? answer.json() : null))).data).map(obj)
      const own = captions.find(({ language }) => spoken && obj(language).id === spoken)
      const words = own && (await fetch(new URL(str(own.fileUrl) || str(own.captionPath), server).href))
      const subtitles = words?.ok ? linesOf(await words.text()) : []
      if (subtitles.length) return [{ title, urls: [], subtitles }]
    }
    const files = [...arr(video.files), ...arr(video.streamingPlaylists).flatMap((list) => arr(obj(list).files))].map(obj).flatMap((file) => {
      const address = str(file.fileUrl)
      return address ? [{ urls: [address], height: Number(obj(file.resolution).id), size: Number(file.size), picture: file.hasVideo !== false, sound: file.hasAudio === false ? 0 : 1 }] : []
    })
    const heard = files.filter(({ sound }) => sound)
    const file = kind === 'video' ? pick(files.filter(({ picture }) => picture), kind) : pick(heard.length ? heard : files, kind)
    // On air, or not ready yet.
    if (!file) return { reason: 'unreadable' }
    const still = str(video.previewPath)
    const cover = still && new URL(still, server).href
    // Newer servers keep the sound in a file of its own.
    const alone = file.sound ? undefined : pick(heard, 'audio')
    if (alone) return [{ title, urls: [], pieces: { video: [{ url: file.urls[0] }], audio: [{ url: alone.urls[0] }] }, cover }]
    return [{ title, urls: file.urls, cover, mute: !file.sound }]
  },
} satisfies MediaSite
