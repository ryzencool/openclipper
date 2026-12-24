import { load, type Selection } from '../../dom.ts'

import { isDecorativeEmojiImage } from '../contentImagePolicy.ts'
import { WeiboToMarkdownError } from './errors.ts'
import type { WeiboMetadata, WeiboParseResult, WeiboVideo } from './types.ts'

type ParseWeiboOptions = {
  sourceUrl?: string
}

export function parseWeiboStatus(status: unknown, options: ParseWeiboOptions = {}): WeiboParseResult {
  const record = asRecord(status)
  if (!record) throw new WeiboToMarkdownError('CONTENT_NOT_FOUND', 'empty weibo status', {})

  const user = asRecord(record.user)
  const bid = readString(record.bid)
  const author = readString(user?.screen_name) ?? ''
  const uid = readString(user?.id)
  // Prefer the canonical desktop permalink; fall back to the capture URL.
  const sourceUrl =
    (uid && bid ? `https://weibo.com/${uid}/${bid}` : '') ||
    options.sourceUrl ||
    (bid ? `https://m.weibo.cn/detail/${bid}` : '')

  const metadata: WeiboMetadata = {
    author,
    publishTime: formatWeiboDate(readString(record.created_at)),
    region: cleanRegion(readString(record.region_name)),
    source: stripHtml(readString(record.source)),
    sourceUrl,
    title: readString(record.status_title) || deriveTitle(readString(record.text)) || (author ? `${author}的微博` : '微博'),
  }

  const imageUrls: string[] = collectImages(record)
  let video = collectVideo(record)

  let contentHtml = bodyHtml(record)

  // A repost keeps its own caption plus the quoted original; fold the original's
  // text/media into the note so nothing is lost.
  const retweet = asRecord(record.retweeted_status)
  if (retweet) {
    const rtUser = asRecord(retweet.user)
    const rtName = readString(rtUser?.screen_name)
    const rtBody = bodyHtml(retweet)
    contentHtml += `<hr/><p>转发 @${rtName ?? '微博用户'}：</p>${rtBody}`
    for (const url of collectImages(retweet)) if (!imageUrls.includes(url)) imageUrls.push(url)
    if (!video) video = collectVideo(retweet)
  }

  return {
    contentHtml,
    imageUrls,
    metadata,
    ...(video ? { video } : {}),
  }
}

export function parseWeiboArticle(payload: unknown, options: ParseWeiboOptions = {}): WeiboParseResult {
  const record = asRecord(payload)
  if (!record) throw new WeiboToMarkdownError('CONTENT_NOT_FOUND', 'empty weibo article', {})

  const user = asRecord(record.userinfo)
  const author = readString(user?.screen_name) ?? ''
  const sourceUrl = readString(record.url) || options.sourceUrl || ''
  const metadata: WeiboMetadata = {
    author,
    publishTime: formatWeiboArticleDate(readString(record.complete_create_at) || readString(record.create_at)),
    region: '',
    source: '',
    sourceUrl,
    title: readString(record.title) || (author ? `${author}的微博头条文章` : '微博头条文章'),
  }

  const { contentHtml, imageUrls } = normalizeArticleHtml(readString(record.content) ?? '')
  if (!contentHtml && imageUrls.length === 0) {
    throw new WeiboToMarkdownError('CONTENT_NOT_FOUND', 'weibo article has no body', { url: sourceUrl })
  }

  return { contentHtml, imageUrls, metadata }
}

function normalizeArticleHtml(html: string): { contentHtml: string; imageUrls: string[] } {
  const $ = load(`<div class="weibo-article">${html}</div>`)
  const root = $('.weibo-article')
  root.find('script, style, noscript').remove()
  root.find('p').each((_, element) => {
    const paragraph = $(element)
    if (paragraph.find('img, video, iframe').length) return
    if (paragraph.text().replace(/\u00a0/g, ' ').trim()) return
    paragraph.remove()
  })

  const imageUrls: string[] = []
  root.find('img').each((_, element) => {
    const image = $(element)
    const resolved = preferredArticleImageUrl(image)
    if (
      !resolved ||
      isDecorativeEmojiImage({ alt: image.attr('alt'), className: image.attr('class'), src: resolved })
    ) {
      image.remove()
      return
    }
    image.attr('src', resolved)
    image.removeAttr('srcset')
    image.removeAttr('sizes')
    image.removeAttr('data-src')
    image.removeAttr('data-original')
    if (!imageUrls.includes(resolved)) imageUrls.push(resolved)
  })

  return { contentHtml: (root.html() ?? '').trim(), imageUrls }
}

function preferredArticleImageUrl(image: Selection): string {
  const fromSrcset = largestSrcsetUrl(image.attr('srcset'))
  const raw = fromSrcset || image.attr('src') || image.attr('data-src') || image.attr('data-original') || ''
  return upgradeWeiboImageUrl(raw)
}

function largestSrcsetUrl(srcset: string | undefined): string {
  if (!srcset) return ''
  let bestUrl = ''
  let bestWidth = -1
  for (const part of srcset.split(',')) {
    const [url, descriptor] = part.trim().split(/\s+/, 2)
    if (!url || url.startsWith('data:')) continue
    if (/\/large\//i.test(url)) return upgradeWeiboImageUrl(url)
    const width = Number.parseInt(descriptor?.replace(/w$/i, '') ?? '', 10)
    if (Number.isFinite(width) && width > bestWidth) {
      bestWidth = width
      bestUrl = url
    } else if (!bestUrl) {
      bestUrl = url
    }
  }
  return bestUrl
}

function upgradeWeiboImageUrl(raw: string): string {
  const value = String(raw ?? '').trim()
  if (!value || value.startsWith('data:') || value === 'about:blank') return ''
  try {
    const parsed = new URL(value.startsWith('//') ? `https:${value}` : value)
    parsed.protocol = 'https:'
    if (/(^|\.)sinaimg\.cn$/i.test(parsed.hostname)) {
      parsed.pathname = parsed.pathname.replace(
        /^\/(?:mw\d+|orj\d+|wap\d+|bmiddle|small|thumbnail|square)\//i,
        '/large/',
      )
    }
    return parsed.toString()
  } catch {
    return value
  }
}

function formatWeiboArticleDate(value: string | undefined): string {
  if (!value) return ''
  const trimmed = value.replace('T', ' ').trim()
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(trimmed)) return trimmed.slice(0, 16)
  return formatWeiboDate(trimmed) || trimmed
}

function bodyHtml(record: Record<string, unknown>): string {
  // isLongText posts carry the full body in longTextContent; text is truncated.
  const longText = readString(record.longTextContent)
  if (record.isLongText === true && longText) return longText
  return readString(record.text) ?? ''
}

function collectImages(record: Record<string, unknown>): string[] {
  const pics = Array.isArray(record.pics) ? record.pics : []
  const urls: string[] = []
  for (const entry of pics) {
    const pic = asRecord(entry)
    if (!pic) continue
    const large = asRecord(pic.large)
    const url = readString(large?.url) ?? readString(pic.url)
    if (url && !urls.includes(url)) urls.push(url)
  }
  if (urls.length === 0) {
    const original = readString(record.original_pic)
    if (original) urls.push(original)
  }
  return urls
}

function collectVideo(record: Record<string, unknown>): WeiboVideo | undefined {
  const page = asRecord(record.page_info)
  if (!page || page.type !== 'video') return undefined
  const urls = asRecord(page.urls)
  const media = asRecord(page.media_info)
  const url =
    readString(urls?.mp4_720p_mp4) ??
    readString(urls?.mp4_hd_mp4) ??
    readString(media?.stream_url_hd) ??
    readString(media?.stream_url) ??
    readString(urls?.mp4_ld_mp4)
  if (!url) return undefined
  const cover = readString(asRecord(page.page_pic)?.url) ?? readString(page.page_pic)
  return { url, ...(cover ? { cover } : {}) }
}

function deriveTitle(text: string | undefined): string {
  if (!text) return ''
  const plain = stripHtml(text).replace(/\s+/g, ' ').trim()
  if (!plain) return ''
  return plain.length > 40 ? `${plain.slice(0, 40)}…` : plain
}

function cleanRegion(value: string | undefined): string {
  if (!value) return ''
  return value.replace(/^发布于\s*/, '').trim()
}

function formatWeiboDate(value: string | undefined): string {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  // Render in Beijing wall-clock time regardless of the host timezone.
  return new Date(date.getTime() + 8 * 60 * 60 * 1000).toISOString().slice(0, 16).replace('T', ' ')
}

function stripHtml(value: string | undefined): string {
  if (!value) return ''
  return value
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .trim()
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined
}

function readString(value: unknown): string | undefined {
  if (typeof value === 'string') return value.trim() || undefined
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return undefined
}
