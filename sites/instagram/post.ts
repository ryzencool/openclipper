// A post of Instagram as its embed page carries it.
import type { SiteContext } from '../../lib/site.ts'

const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1'

export type Node = {
  id?: string
  __typename?: string
  is_video?: boolean
  display_url?: string
  video_url?: string
  accessibility_caption?: string | null
}
export type Post = Node & {
  shortcode?: string
  owner?: { username?: string; full_name?: string }
  edge_media_to_caption?: { edges?: { node?: { text?: string } }[] }
  edge_sidecar_to_children?: { edges?: { node: Node }[] }
}

export function code(url: string): string | null {
  try {
    const u = new URL(url)
    if (!/(^|\.)instagram\.com$/i.test(u.hostname)) return null
    return /^\/(?:[A-Za-z0-9._]+\/)?(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/.exec(u.pathname)?.[1] ?? null
  } catch {
    return null
  }
}

export function contextOf(html: string): Post | null {
  const m = /"contextJSON":("(?:[^"\\]|\\.)*")/.exec(html)
  if (!m) return null
  try {
    const context = JSON.parse(JSON.parse(m[1])) as { gql_data?: { shortcode_media?: Post } }
    return context.gql_data?.shortcode_media ?? null
  } catch {
    return null
  }
}

/** Its pictures and videos, one by one. */
export function nodesOf(post: Post): Node[] {
  const children = post.edge_sidecar_to_children?.edges?.map(({ node }) => node) ?? []
  return children.length ? children : [post]
}

/** The embed page's source; empty when Instagram refuses. */
export async function embed(ctx: Pick<SiteContext, 'fetch'>, shortcode: string): Promise<string> {
  const response = await ctx.fetch(`https://www.instagram.com/p/${shortcode}/embed/captioned/`, {
    headers: { 'User-Agent': UA, Accept: 'text/html' },
  })
  return response.ok ? await response.text() : ''
}
