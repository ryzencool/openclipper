// A clip on Twitch as its page asks for it: GraphQL, under the id the site's own
// pages give themselves.
import { obj, str, type Json } from '../../lib/json.ts'
import type { SiteContext } from '../../lib/site.ts'

const CLIP = /^https?:\/\/(?:clips\.twitch\.tv\/(?:embed\?(?:[^#]*&)?clip=)?|(?:(?:www|m)\.)?twitch\.tv\/(?:[^/?#]+\/)?clip\/)([\w-]{8,})/i
const QUERY = `query($slug: ID!) { clip(slug: $slug) {
  title createdAt thumbnailURL broadcaster { login displayName } game { displayName }
  videoQualities { quality sourceURL }
  playbackAccessToken(params: { platform: "web", playerBackend: "mediaplayer", playerType: "site" }) { signature value }
} }`

export const slugOf = (url: string): string | null => CLIP.exec(url)?.[1] ?? null

export async function load({ url, fetch }: Pick<SiteContext, 'url' | 'fetch'>): Promise<{ slug: string; clip: Json } | 'none' | 'gone' | 'blocked'> {
  const slug = slugOf(url)
  if (!slug) return 'none'
  const response = await fetch('https://gql.twitch.tv/gql', {
    method: 'POST',
    headers: { 'Client-ID': 'kimne78kx3ncx6brgo4mv6wki5h1ko', 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: QUERY, variables: { slug } }),
  })
  const answer = response.ok ? obj(obj(await response.json().catch(() => null)).data) : {}
  if (!('clip' in answer)) return 'blocked'
  return answer.clip ? { slug, clip: obj(answer.clip) } : 'gone'
}

/** Whose stream it is of. */
export const channelOf = (clip: Json): string => str(obj(clip.broadcaster).displayName)
