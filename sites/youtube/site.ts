// YouTube: a video's title, who made it and its cover. The page itself comes
// empty to whoever isn't signed in on a phone, so they are asked for as other
// sites do that show a video (oEmbed).
import { image } from '../../lib/body.ts'
import { obj, str } from '../../lib/json.ts'
import type { Site } from '../../lib/site.ts'
import { ID, UA, YOUTUBE } from './video.ts'

export default {
  matches: (url) => ID.test(url),
  async read({ url, fetch }) {
    const id = ID.exec(url)?.[1]
    if (!id) return null
    const page = `${YOUTUBE}/watch?v=${id}`
    const response = await fetch(`${YOUTUBE}/oembed?format=json&url=${encodeURIComponent(page)}`, { headers: { 'User-Agent': UA } })
    if (!response.ok) return { reason: response.status === 400 || response.status === 404 ? 'gone' : response.status === 401 || response.status === 403 ? 'login' : 'blocked' }
    const about = obj(await response.json())
    const title = str(about.title).trim()
    if (!title) return null
    return {
      title,
      author: str(about.author_name),
      site: 'YouTube',
      url: page,
      markdown: image(str(about.thumbnail_url) || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`),
    }
  },
} satisfies Site
