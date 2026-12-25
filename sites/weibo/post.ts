// What a 微博 post and its videos share: where a link leads, the visitor's
// cookie, a post's own data and a video's.
import { extractWeiboArticleId, extractWeiboId, extractWeiboVideoFid } from '../../lib/engine/weiboToMarkdown/url.ts'
import { obj, str, type Json } from '../../lib/json.ts'
import { MOBILE_UA, type SiteContext } from '../../lib/site.ts'

const WEIBO_HOST = /(^|\.)weibo\.(com|cn)$/i
export const SHORT_HOST = /^(t\.cn|mapp\.api\.weibo\.cn|share\.api\.weibo\.cn)$/i

// ---------------------------------------------------------------- links

export type Target = { kind: 'status'; id: string } | { kind: 'article'; id: string } | { kind: 'video'; fid: string }

export function targetOf(url: string): Target | null {
  const video = extractWeiboVideoFid(url)
  if (video) return { kind: 'video', fid: video }
  const article = extractWeiboArticleId(url) ?? articleFromHash(url)
  if (article) return { kind: 'article', id: article }
  const id = extractWeiboId(url)
  return id ? { kind: 'status', id } : null
}

// The article's SPA links (`/ttarticle/x/m/show#/id=230940…`) keep the id in the hash.
function articleFromHash(url: string): string | null {
  try {
    const parsed = new URL(url)
    if (!WEIBO_HOST.test(parsed.hostname) || !/ttarticle|article\/m\/show/i.test(parsed.pathname)) return null
    return /(?:^|[#/&?])id=(\d{10,})/.exec(parsed.hash)?.[1] ?? null
  } catch {
    return null
  }
}

/** The link behind the visitor gate (`visitor.passport.weibo.cn/…?url=<the post>`), else the link itself. */
export function unwrap(url: string): string {
  try {
    const parsed = new URL(url)
    if (/^(visitor\.)?passport\.weibo\.(cn|com)$/i.test(parsed.hostname)) {
      const inner = parsed.searchParams.get('url') || parsed.searchParams.get('r')
      if (inner) return unwrap(inner)
    }
    if (/^weibo\.cn$/i.test(parsed.hostname) && parsed.pathname === '/sinaurl') {
      const inner = parsed.searchParams.get('u')
      if (inner) return unwrap(inner)
    }
  } catch {
    // As given.
  }
  return url
}

/** A short link (t.cn, the app's share pages) followed by hand to a Weibo link. */
export async function resolve(ctx: Pick<SiteContext, 'fetch'>, url: string): Promise<Target | null> {
  let current = unwrap(url)
  for (let hop = 0; hop < 5; hop++) {
    const found = targetOf(current)
    if (found) return found
    let host = ''
    try {
      host = new URL(current).hostname
    } catch {
      return null
    }
    if (!SHORT_HOST.test(host)) return null
    let response: Response
    try {
      response = await ctx.fetch(current, { headers: { 'User-Agent': MOBILE_UA }, redirect: 'manual' })
    } catch {
      return null
    }
    const next = response.headers.get('location')
    if (next) {
      await response.body?.cancel().catch(() => undefined)
      current = unwrap(new URL(next, current).toString())
      continue
    }
    // A share page that names its post in its HTML.
    const html = await response.text().catch(() => '')
    const named = /m\.weibo\.cn\/(?:detail|status)\/([A-Za-z0-9]{9,})/.exec(html)?.[1] ?? /["']?mid["']?\s*[:=]\s*["']?(\d{16})/.exec(html)?.[1]
    return named ? { kind: 'status', id: named } : null
  }
  return null
}

// ---------------------------------------------------------------- visitor cookie

let visitor: Promise<string> | null = null

/** `SUB=…; SUBP=…` for a visitor, as the gate's script gets it; empty when Weibo won't give one. */
export function visitorCookie(ctx: Pick<SiteContext, 'fetch'>): Promise<string> {
  visitor ??= (async () => {
    try {
      const response = await ctx.fetch('https://visitor.passport.weibo.cn/visitor/genvisitor2', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': MOBILE_UA, Referer: 'https://visitor.passport.weibo.cn/' },
        body: 'cb=visitor_gray_callback&tid=&from=weibo',
      })
      const text = await response.text()
      const data = obj(obj(JSON.parse(/\((\{[\s\S]*\})\)/.exec(text)?.[1] ?? '{}')).data)
      const sub = str(data.sub)
      const subp = str(data.subp)
      return sub ? `SUB=${sub}; SUBP=${subp}` : ''
    } catch {
      return ''
    }
  })()
  return visitor.then((cookie) => {
    if (!cookie) visitor = null
    return cookie
  })
}

export function headers(cookie: string, referer: string): Record<string, string> {
  return {
    Accept: 'text/html,application/json,*/*;q=0.8',
    'Accept-Language': 'zh-CN,zh;q=0.9',
    'User-Agent': MOBILE_UA,
    Referer: referer,
    ...(cookie ? { Cookie: cookie } : {}),
  }
}

// ---------------------------------------------------------------- data

function renderData(html: string): Json | null {
  const match = /\$render_data\s*=\s*(\[[\s\S]*?\])\[0\]\s*\|\|\s*\{\}/.exec(html) ?? /\$render_data\s*=\s*(\[[\s\S]*?\])\[0\]/.exec(html)
  if (!match) return null
  try {
    const status = obj(obj((JSON.parse(match[1]) as unknown[])[0]).status)
    return Object.keys(status).length ? status : null
  } catch {
    return null
  }
}

/** The post; `gone` when Weibo says there is none, null when it can't be had. */
export async function loadStatus(ctx: Pick<SiteContext, 'fetch' | 'render'>, id: string): Promise<Json | 'gone' | null> {
  const url = `https://m.weibo.cn/detail/${id}`
  for (let attempt = 0; attempt < 2; attempt++) {
    const cookie = await visitorCookie(ctx)
    try {
      const response = await ctx.fetch(url, { headers: headers(cookie, 'https://m.weibo.cn/'), redirect: 'manual' })
      if (response.status === 200) {
        const html = await response.text()
        const status = renderData(html)
        if (status) return status
        if (html.includes('微博不存在')) return 'gone'
      } else {
        await response.body?.cancel().catch(() => undefined)
      }
    } catch {
      // Drawn below.
    }
    visitor = null
  }
  // The page drawn in a web view, which passes the visitor gate itself.
  const page = await ctx.render(url, { userAgent: 'mobile', waitFor: '!!window.$render_data', timeout: 15_000 })
  return page ? renderData(page.html) : null
}

/** A video as its page's own component API gives it, with the post it belongs to (`mid`); null when it can't be had. */
export async function loadVideo(ctx: Pick<SiteContext, 'fetch'>, fid: string): Promise<Json | null> {
  try {
    const cookie = await visitorCookie(ctx)
    const page = `/show/${fid}`
    const response = await ctx.fetch(`https://h5.video.weibo.com/api/component?page=${encodeURIComponent(page)}`, {
      method: 'POST',
      headers: { ...headers(cookie, `https://h5.video.weibo.com${page}`), 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `data=${encodeURIComponent(JSON.stringify({ Component_Play_Playinfo: { oid: fid } }))}`,
    })
    const info = obj(obj(obj(await response.json()).data).Component_Play_Playinfo)
    return Object.keys(info).length ? info : null
  } catch {
    return null
  }
}
