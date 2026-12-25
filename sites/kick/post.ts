// A clip on Kick as its page asks for it. The site answers atomd and turns Node
// away, so `site.json` has no link for check-live.
import { obj, type Json } from '../../lib/json.ts'
import type { SiteContext } from '../../lib/site.ts'

const CLIP = /^https?:\/\/(?:www\.)?kick\.com\/[^/?#]+(?:\/clips\/|\?(?:[^#]*&)?clip=)(clip_\w{10,})/i

export const idOf = (url: string): string | null => CLIP.exec(url)?.[1] ?? null

export async function load({ url, fetch }: Pick<SiteContext, 'url' | 'fetch'>): Promise<{ id: string; clip: Json } | 'none' | 'gone' | 'blocked'> {
  const id = idOf(url)
  if (!id) return 'none'
  const response = await fetch(`https://kick.com/api/v2/clips/${id}`, { headers: { Accept: 'application/json' } })
  if (response.status === 404) return 'gone'
  const { clip } = response.ok ? obj(await response.json().catch(() => null)) : {}
  return clip ? { id, clip: obj(clip) } : 'blocked'
}
