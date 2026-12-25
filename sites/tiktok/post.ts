// A post of TikTok as its page for computers carries it
// (`__UNIVERSAL_DATA_FOR_REHYDRATION__`). Who asks often gets a page that says
// "Please wait..." while its script looks at the browser; drawn, it goes on to
// the post by itself.
import { jsonAfter, obj, str, type Json } from '../../lib/json.ts'
import { follow } from '../../lib/short.ts'
import type { SiteContext } from '../../lib/site.ts'

export const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'
const POST = /^https?:\/\/(?:[^/?#]+\.)?tiktok\.com\/(?:@[^/?#]*\/(?:video|photo)|v|embed(?:\/v2)?|player\/v1)\/(\d{8,})/i
const SHORT = /^https?:\/\/(?:v[mt]\.tiktok\.com\/[^/?#]+|(?:www\.|m\.)?tiktok\.com\/t\/[^/?#]+)/i

export const isPost = (url: string): boolean => POST.test(url) || SHORT.test(url)

/** A post, and the cookie its files are given for: '' when the page had to be drawn. */
export type Post = { id: string; item: Json; cookie: string }

/** The post behind the link; `none` when a short link leads elsewhere. */
export async function load({ url, fetch, render }: Pick<SiteContext, 'url' | 'fetch' | 'render'>): Promise<Post | 'none' | 'gone' | 'login' | 'blocked' | 'unreadable'> {
  const headers = { 'User-Agent': UA, 'Accept-Language': 'en' }
  const id = POST.exec((await follow(url, POST, fetch, headers)) ?? '')?.[1]
  if (!id) return 'none'
  // A picture post's own page comes without its data, this one doesn't. Whose
  // it is, the site fills in itself.
  const page = `https://www.tiktok.com/@/video/${id}`
  const response = await fetch(page, { headers })
  if (!response.ok) return 'blocked'
  const cookie = response.headers.getSetCookie().find((one) => one.startsWith('tt_chain_token='))?.split(';')[0] ?? ''
  let data = dataOf(await response.text())
  if (!data) {
    const drawn = await render(page, { userAgent: 'desktop', waitFor: "document.getElementById('__UNIVERSAL_DATA_FOR_REHYDRATION__')", timeout: 15_000 })
    data = drawn && dataOf(drawn.html)
  }
  if (!data) return 'blocked'
  const detail = obj(obj(data.__DEFAULT_SCOPE__)['webapp.video-detail'])
  const item = obj(obj(detail.itemInfo).itemStruct)
  if (str(item.id)) return { id, item, cookie }
  const status = Number(detail.statusCode)
  // 10216: a private post, 10222: a private account.
  return status === 10204 ? 'gone' : status === 10216 || status === 10222 ? 'login' : status ? 'blocked' : 'unreadable'
}

const dataOf = (html: string): Json | null => jsonAfter(html, /<script[^>]*\sid="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>/)
