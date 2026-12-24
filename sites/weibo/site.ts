// 微博: posts, videos and 头条文章.
//
// A post is the mobile detail page's `$render_data` (m.weibo.cn/detail/<id>).
// Without a cookie that page sends you to the visitor gate, so a visitor
// cookie is asked for first (genvisitor2), as the gate's own script does. A
// long post's whole text comes from `statuses/extend`. A video link
// (video.weibo.com/show?fid=…) names its post through the video component. A
// 头条文章 is the article card's JSON; one that answers with a login wall is
// drawn in a web view, which keeps whatever the page shows.
import { parseWeiboArticle, parseWeiboStatus } from '../../lib/engine/weiboToMarkdown/parse.ts'
import { convertWeiboArticleHtmlToMarkdown } from '../../lib/engine/weiboToMarkdown/markdown.ts'
import { extractWeiboArticleId, extractWeiboId, extractWeiboVideoFid } from '../../lib/engine/weiboToMarkdown/url.ts'
import { dropTitle, image, settle, shortTitle, summary, TOPIC, topics, untopic } from '../../lib/body.ts'
import { MOBILE_UA, type Site, type SiteContext, type SiteNote } from '../../lib/site.ts'

type Json = Record<string, unknown>
const obj = (value: unknown): Json => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {})
const arr = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
const str = (value: unknown): string => (typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '')

const SITE = '微博'
const WEIBO_HOST = /(^|\.)weibo\.(com|cn)$/i
const SHORT_HOST = /^(t\.cn|mapp\.api\.weibo\.cn|share\.api\.weibo\.cn)$/i

// ---------------------------------------------------------------- links

type Target = { kind: 'status'; id: string } | { kind: 'article'; id: string } | { kind: 'video'; fid: string }

function targetOf(url: string): Target | null {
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
function unwrap(url: string): string {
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
async function resolve(ctx: SiteContext, url: string): Promise<Target | null> {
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
function visitorCookie(ctx: SiteContext): Promise<string> {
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

function headers(cookie: string, referer: string): Record<string, string> {
  return {
    Accept: 'text/html,application/json,*/*;q=0.8',
    'Accept-Language': 'zh-CN,zh;q=0.9',
    'User-Agent': MOBILE_UA,
    Referer: referer,
    ...(cookie ? { Cookie: cookie } : {}),
  }
}

// ---------------------------------------------------------------- posts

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

async function loadStatus(ctx: SiteContext, id: string): Promise<Json | null> {
  const url = `https://m.weibo.cn/detail/${id}`
  for (let attempt = 0; attempt < 2; attempt++) {
    const cookie = await visitorCookie(ctx)
    try {
      const response = await ctx.fetch(url, { headers: headers(cookie, 'https://m.weibo.cn/'), redirect: 'manual' })
      if (response.status === 200) {
        const status = renderData(await response.text())
        if (status) return status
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

/** A long post's whole text, which the detail page cuts at 全文. */
async function longText(ctx: SiteContext, status: Json): Promise<void> {
  if (status.isLongText !== true || str(status.longTextContent)) return
  const id = str(status.id) || str(status.mid)
  if (!id) return
  try {
    const cookie = await visitorCookie(ctx)
    const response = await ctx.fetch(`https://m.weibo.cn/statuses/extend?id=${id}`, {
      headers: { ...headers(cookie, `https://m.weibo.cn/detail/${id}`), 'X-Requested-With': 'XMLHttpRequest', Accept: 'application/json' },
    })
    const text = str(obj(obj(await response.json()).data).longTextContent)
    if (text) status.longTextContent = text
  } catch {
    // The cut text stays.
  }
}

// Weibo's text is HTML: stickers (`<img alt="[笑cry]">`) become their name,
// mentions and topics plain text, a 全文 or video link goes (the whole text
// and the video's cover are in the note), a web link stays a link.
function textHtml(html: string): string {
  return html
    .replace(/<span class=["']url-icon["'][^>]*>[\s\S]*?<\/span>/gi, '')
    .replace(/<img\b[^>]*\balt=["']([^"']*)["'][^>]*>/gi, '$1')
    .replace(/<img\b[^>]*>/gi, '')
    .replace(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi, (_, attrs: string, inner: string) => {
      const href = (/\bhref=["']([^"']*)["']/i.exec(attrs)?.[1] ?? '').replace(/&amp;/g, '&')
      const text = inner.replace(/<[^>]+>/g, '').trim()
      if (/^全文$/.test(text) || /\/status\/|\/detail\//.test(href)) return text === '全文' ? '' : text
      if (/video\.weibo\.com|weibo\.com\/tv\/|的微博视频$/.test(href + ' ' + text)) return ''
      if (/^[@#]/.test(text) || !/^https?:/i.test(href) || /m\.weibo\.cn\/(search|p\/|n\/)|\/n\//.test(href)) return text
      const target = unwrap(href.trim())
      return `<a href="${target.replace(/"/g, '%22')}">${text || target}</a>`
    })
}

function largeImage(raw: string): string {
  if (!raw) return ''
  try {
    const url = new URL(raw.startsWith('//') ? `https:${raw}` : raw)
    url.protocol = 'https:'
    if (/(^|\.)sinaimg\.cn$/i.test(url.hostname)) url.pathname = url.pathname.replace(/^\/(?:mw\d+|orj\d+|wap\d+|bmiddle|small|thumbnail|square|thumb\d+)\//i, '/large/')
    return url.toString()
  } catch {
    return raw
  }
}

function pictures(status: Json): string[] {
  const urls = arr(status.pics).map((pic) => largeImage(str(obj(obj(pic).large).url) || str(obj(pic).url)))
  if (urls.length === 0 && str(status.original_pic)) urls.push(largeImage(str(status.original_pic)))
  // A video, or a page card's picture (an article, a link), as its cover.
  const page = obj(status.page_info)
  if (urls.length === 0 && str(page.type) === 'video') urls.push(largeImage(str(obj(page.page_pic).url)))
  return [...new Set(urls.filter(Boolean))]
}

function statusMarkdown(status: Json): string {
  const html = str(status.isLongText === true && str(status.longTextContent) ? status.longTextContent : status.text)
  const text = convertWeiboArticleHtmlToMarkdown(textHtml(html))
  return [text, ...pictures(status).map((url) => image(url))].filter(Boolean).join('\n\n')
}

// An article or a link the post shares, as a link under it.
// (Not when the text links it already.)
function card(status: Json, text: string): string {
  const page = obj(status.page_info)
  const type = str(page.type)
  if (!type || type === 'video' || type === 'search_topic' || type === 'topic') return ''
  const title = str(page.content1) || str(page.page_title)
  const url = str(page.page_url)
  if (!title || !/^https?:/.test(url)) return ''
  const key = /[?&]id=(\d{6,})/.exec(url)?.[1] ?? url.split('?')[0]
  if (key && text.includes(key)) return ''
  return `[${title.replace(/[[\]]/g, '')}](${url.replace(/\)/g, '%29')})`
}

// A post's name: a news post's 【headline】, else its first sentence without
// its topics. (Weibo's own `status_title` is mostly that sentence, cut with `...`.)
function titleOf(markdown: string): string {
  const headline = /^【([^】]{4,80})】/.exec(markdown.trim())?.[1]
  if (headline) return summary(untopic(headline))
  return shortTitle(summary(markdown.replace(TOPIC, ' ')))
}

async function readStatus(ctx: SiteContext, id: string): Promise<SiteNote | null> {
  const status = await loadStatus(ctx, id)
  if (!status) return null
  const retweet = obj(status.retweeted_status)
  await Promise.all([longText(ctx, status), Object.keys(retweet).length ? longText(ctx, retweet) : Promise.resolve()])
  const parsed = parseWeiboStatus(status)
  const own = statusMarkdown(status)
  const parts = [own, card(status, own)]
  if (Object.keys(retweet).length) {
    const name = str(obj(retweet.user).screen_name)
    const theirs = statusMarkdown(retweet)
    const quoted = [name ? `转发 @${name}：` : '转发：', theirs, card(retweet, theirs)].filter(Boolean).join('\n\n')
    parts.push(quoted.split('\n').map((line) => (line ? `> ${line}` : '>')).join('\n'))
  }
  const raw = parts.filter(Boolean).join('\n\n')
  const markdown = settle(untopic(raw))
  if (!markdown) return null
  const plain = summary(untopic(own) || markdown)
  const headline = str(status.status_title).trim()
  return {
    title: titleOf(own) || (headline && !/的微博$/.test(headline) ? headline : parsed.metadata.title),
    author: parsed.metadata.author,
    published: parsed.metadata.publishTime,
    description: plain,
    tags: topics(raw),
    site: SITE,
    url: parsed.metadata.sourceUrl,
    markdown,
  }
}

// ---------------------------------------------------------------- videos

/** The post a video belongs to, through the video page's own component API. */
async function videoStatusId(ctx: SiteContext, fid: string): Promise<string | null> {
  try {
    const cookie = await visitorCookie(ctx)
    const page = `/show/${fid}`
    const response = await ctx.fetch(`https://h5.video.weibo.com/api/component?page=${encodeURIComponent(page)}`, {
      method: 'POST',
      headers: { ...headers(cookie, `https://h5.video.weibo.com${page}`), 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `data=${encodeURIComponent(JSON.stringify({ Component_Play_Playinfo: { oid: fid } }))}`,
    })
    const info = obj(obj(obj(await response.json()).data).Component_Play_Playinfo)
    return str(info.mid) || null
  } catch {
    return null
  }
}

// ---------------------------------------------------------------- articles

async function articleJson(ctx: SiteContext, id: string): Promise<Json | null> {
  const endpoints = [
    [`https://card.weibo.com/article/m/aj/detail?id=${id}`, `https://card.weibo.com/article/m/show/id/${id}`],
    [`https://weibo.com/ttarticle/x/m/aj/detail?id=${id}`, `https://weibo.com/ttarticle/x/m/show/id/${id}`],
  ]
  for (const [api, referer] of endpoints) {
    try {
      const response = await ctx.fetch(api, {
        headers: { ...headers('', referer), Accept: 'application/json, text/plain, */*', 'X-Requested-With': 'XMLHttpRequest' },
      })
      const payload = obj(await response.json())
      const data = obj(payload.data)
      if (String(payload.code) === '100000' && str(data.content)) return data
      // A login wall (100098) answers the same from both.
      if (String(payload.code) === '100098') return null
    } catch {
      // The next one.
    }
  }
  return null
}

// The article page as the web view draws it: its title, author and
// `#article_container`, or the page saying it needs a login.
const ARTICLE_DRAWN =
  "!!((document.querySelector('#article_container') && document.querySelector('#article_container').textContent.trim().length > 0) || document.querySelector('.deleted_article'))"

async function articleFromPage(ctx: SiteContext, id: string): Promise<Json | null> {
  const page = await ctx.render(`https://weibo.com/ttarticle/x/m/show/id/${id}`, { userAgent: 'mobile', waitFor: ARTICLE_DRAWN, timeout: 15_000 })
  if (!page) return null
  const doc = new DOMParser().parseFromString(page.html, 'text/html')
  const body = doc.querySelector('#article_container')
  if (!body || !body.textContent?.trim()) return null
  const preface = doc.querySelector('.art-preface')?.textContent?.trim()
  return {
    title: doc.querySelector('.f-art-tit')?.textContent?.trim() ?? '',
    userinfo: { screen_name: doc.querySelector('.f-art-user-v2 .name, .m-text-cut')?.textContent?.trim() ?? '' },
    content: `${preface ? `<blockquote>${preface}</blockquote>` : ''}${body.innerHTML}`,
    url: `https://weibo.com/ttarticle/p/show?id=${id}`,
  }
}

async function readArticle(ctx: SiteContext, id: string): Promise<SiteNote | null> {
  const data = (await articleJson(ctx, id)) ?? (await articleFromPage(ctx, id))
  if (!data) return null
  let parsed: ReturnType<typeof parseWeiboArticle>
  try {
    parsed = parseWeiboArticle(data, { sourceUrl: `https://weibo.com/ttarticle/p/show?id=${id}` })
  } catch {
    return null
  }
  const markdown = dropTitle(settle(convertWeiboArticleHtmlToMarkdown(parsed.contentHtml)), parsed.metadata.title)
  if (!markdown) return null
  return {
    title: parsed.metadata.title,
    author: parsed.metadata.author,
    published: parsed.metadata.publishTime,
    description: summary(str(data.summary) || markdown),
    site: SITE,
    url: `https://weibo.com/ttarticle/p/show?id=${id}`,
    markdown,
  }
}

// ---------------------------------------------------------------- site

export default {
  matches(url) {
    try {
      const host = new URL(url).hostname
      return targetOf(unwrap(url)) !== null || SHORT_HOST.test(host)
    } catch {
      return false
    }
  },
  async read(ctx) {
    const target = await resolve(ctx, ctx.url)
    if (!target) return null
    if (target.kind === 'article') return await readArticle(ctx, target.id)
    if (target.kind === 'video') {
      const id = await videoStatusId(ctx, target.fid)
      return id ? await readStatus(ctx, id) : null
    }
    return await readStatus(ctx, target.id)
  },
} satisfies Site
