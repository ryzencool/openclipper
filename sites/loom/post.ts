// A recording on Loom as its page carries it (`window.__APOLLO_STATE__`).
import { jsonAfter, obj, str, type Json } from '../../lib/json.ts'
import type { SiteContext } from '../../lib/site.ts'

const ID = /^https?:\/\/(?:[^/?#]+\.)?loom\.com\/(?:share|embed)\/(?:[^/?#]*-)?([0-9a-f]{32})/i

export const idOf = (url: string): string | null => ID.exec(url)?.[1] ?? null

export type Recording = { id: string; video: Json; author: string; captions: string }

export async function load({ url, fetch }: Pick<SiteContext, 'url' | 'fetch'>): Promise<Recording | 'none' | 'gone' | 'login' | 'blocked' | 'unreadable'> {
  const id = idOf(url)
  if (!id) return 'none'
  const response = await fetch(`https://www.loom.com/share/${id}`)
  if (response.status === 404) return 'gone'
  if (!response.ok) return 'blocked'
  const state = obj(jsonAfter(await response.text(), 'window.__APOLLO_STATE__'))
  const entries = Object.entries(state).map(([key, value]) => ({ key, value: obj(value) }))
  const video = entries.find(({ key, value }) => key.endsWith(`Video:${id}`) && value.name !== undefined)?.value
  if (!video) {
    // What is kept from a visitor has an answer of another kind.
    const asked = Object.entries(obj(state.ROOT_QUERY)).find(([key]) => key.startsWith('getVideo('))
    return !asked ? 'unreadable' : asked[1] === null ? 'gone' : 'login'
  }
  if (video.needs_password) return 'login'
  const words = entries.find(({ key }) => key.startsWith('VideoTranscriptDetails:'))?.value
  return { id, video, author: str(obj(state[str(obj(video.owner).__ref)]).display_name), captions: str(words?.captions_source_url) }
}
