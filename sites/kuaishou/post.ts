// A post of 快手 as its page for phones carries it (`window.INIT_STATE`). The
// page for computers is empty for who isn't signed in.
import { arr, jsonAfter, obj, str, type Json } from '../../lib/json.ts'
import type { SiteContext } from '../../lib/site.ts'

const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1'
const POST = /^\/(?:short-video|fw\/photo|u\/[^/]+)\/([0-9a-z]{10,})\/?$/i

/** The post's id, '' for a short link, null when the link is of something else. */
export function idOf(link: string): string | null {
  const { hostname, pathname } = new URL(link)
  const id = POST.exec(pathname)?.[1]
  if (id) return id
  return /^v\.kuaishou\.(com|cn)$/.test(hostname) ? (/^\/[^/]+\/?$/.test(pathname) ? '' : null) : /^\/f\/[^/]+/.test(pathname) ? '' : null
}

export type Post = { id: string; photo: Json }

/** The post behind the link; `none` when a short link leads elsewhere. */
export async function load({ url, fetch }: Pick<SiteContext, 'url' | 'fetch'>): Promise<Post | 'none' | 'gone' | 'blocked' | 'unreadable'> {
  let id = idOf(url)
  if (id === null) return 'none'
  const response = await fetch(id ? `https://m.gifshow.com/fw/photo/${id}` : url, { headers: { 'User-Agent': UA, 'Accept-Language': 'zh-CN,zh;q=0.9' } })
  if (!response.ok) return 'blocked'
  id ||= idOf(response.url)
  if (!id) return 'none'
  const state = jsonAfter(await response.text(), 'window.INIT_STATE')
  if (!state) return 'unreadable'
  // One answer for each request of the page, under a scrambled name.
  const answers = Object.values(obj(state)).map(obj)
  const photo = answers.map((answer) => obj(answer.photo)).find(({ photoType }) => photoType)
  if (photo) return { id, photo }
  const refused = answers.find(({ result }) => result !== 1)
  // 223: deleted, 20113: its author is gone. A post that never was has no answer.
  return !refused || [223, 20113].includes(Number(refused.result)) ? 'gone' : 'blocked'
}

/** Addresses of the same picture or file, as `[{cdn, url}]`. */
export const urlsOf = (list: unknown): string[] => arr(list).map((one) => str(obj(one).url).replace(/^http:/, 'https:')).filter(Boolean)
