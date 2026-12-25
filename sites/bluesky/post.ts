// Bluesky's posts from its public AppView (public.api.bsky.app).
import type { SiteContext } from '../../lib/site.ts'

const API = 'https://public.api.bsky.app/xrpc'
const PATH = /^\/profile\/([^/]+)\/post\/([A-Za-z0-9]+)/

export type Author = { did: string; handle: string; displayName?: string; labels?: { val: string }[] }
export type Facet = { index: { byteStart: number; byteEnd: number }; features: { $type: string; uri?: string; did?: string; tag?: string }[] }
export type Record = { text?: string; createdAt?: string; facets?: Facet[] }
export type Post = { uri: string; author: Author; record: Record; embed?: any; indexedAt?: string }
type ThreadNode = { post?: Post; replies?: ThreadNode[] }

export function route(url: string): { actor: string; rkey: string } | null {
  try {
    const u = new URL(url)
    if (!/(^|\.)bsky\.app$/i.test(u.hostname)) return null
    const m = PATH.exec(u.pathname)
    return m ? { actor: decodeURIComponent(m[1]), rkey: m[2] } : null
  } catch {
    return null
  }
}

/** The post, and the author's own replies that carry it on: the first such reply at each level. */
export async function load({ url, fetch }: Pick<SiteContext, 'url' | 'fetch'>): Promise<Post[] | 'none' | 'gone' | 'blocked'> {
  const at = route(url)
  if (!at) return 'none'
  const uri = `at://${at.actor}/app.bsky.feed.post/${at.rkey}`
  const response = await fetch(`${API}/app.bsky.feed.getPostThread?uri=${encodeURIComponent(uri)}&depth=40&parentHeight=0`, {
    headers: { Accept: 'application/json' },
  })
  // 400: no such post, or no such person.
  if (!response.ok) return response.status === 400 || response.status === 404 ? 'gone' : 'blocked'
  const { thread } = (await response.json()) as { thread?: ThreadNode }
  if (!thread?.post) return 'gone'
  const posts: Post[] = [thread.post]
  const { did } = thread.post.author
  let node: ThreadNode | undefined = thread
  while (node && posts.length < 50) {
    node = (node.replies ?? [])
      .filter((reply) => reply.post?.author?.did === did)
      .sort((a, b) => (a.post!.record.createdAt ?? '').localeCompare(b.post!.record.createdAt ?? ''))[0]
    if (node?.post) posts.push(node.post)
  }
  return posts
}
