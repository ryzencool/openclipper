// Tumblr: a post's videos, by the API every blog answers.
import { shortTitle } from '../../lib/body.ts'
import { arr, jsonAfter, obj, str } from '../../lib/json.ts'
import type { MediaSite } from '../../lib/media.ts'

const OWN = /^https:\/\/([\w-]+)\.tumblr\.com\/(?:post|video\/[\w-]+)\/(\d+)/i
const SHARED = /^https:\/\/(?:www\.)?tumblr\.com\/(?:blog\/view\/|@)?([\w-]+)\/(\d+)/i

export default {
  async find({ url, fetch }) {
    const [, blog, id] = SHARED.exec(url) ?? OWN.exec(url) ?? []
    if (!id) return { reason: 'none' }
    const response = await fetch(`https://${blog}.tumblr.com/api/read/json?id=${id}`)
    if (!response.ok) return { reason: response.status === 404 ? 'gone' : 'blocked' }
    const post = obj(arr(obj(jsonAfter(await response.text(), 'tumblr_api_read')).posts)[0])
    if (!post.id) return { reason: 'gone' }
    // The same one is there in a few sizes: `…_480.mp4`, `…_720.mp4`.
    const words = [post['regular-body'], post['video-caption'], post['video-player'], post['video-player-500'], post['video-source']].map(str).join('\n').replaceAll('\\/', '/')
    const sizes = new Map<string, { url: string; height: number }>()
    for (const [file, name, height] of words.matchAll(/https:\/\/v[\w.]*\.media\.tumblr\.com\/([\w/-]+?)(?:_(\d+))?\.mp4/g)) {
      if (!(Number(height ?? 0) < (sizes.get(name)?.height ?? 0))) sizes.set(name, { url: file, height: Number(height ?? 0) })
    }
    if (!sizes.size) return { reason: 'none' }
    const title = shortTitle(str(post['regular-title']) || str(post['video-caption']).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim() || str(post.slug).replaceAll('-', ' ')) || 'Tumblr'
    return [...sizes.values()].map(({ url }) => ({ title, urls: [url] }))
  },
} satisfies MediaSite
