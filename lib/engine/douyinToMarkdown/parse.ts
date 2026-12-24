import { DouyinToMarkdownError } from './errors.ts'
import type { DouyinImage, DouyinMetadata } from './types.ts'
import { formatBeijingDate } from '../clipFooter.ts'

type ParseDouyinHtmlOptions = {
  sourceUrl?: string
}

export function parseDouyinShareHtml(html: string, options: ParseDouyinHtmlOptions = {}): DouyinMetadata {
  const sourceUrl = options.sourceUrl ?? ''
  const item = readRouterItem(html)
  if (item && Array.isArray(item.images) && item.images.length > 0) return parseImagePost(item, sourceUrl)

  const videoUrl = extractVideoUrl(html)
  if (!videoUrl) {
    throw new DouyinToMarkdownError('VIDEO_NOT_FOUND', 'could not extract douyin video url', { url: sourceUrl })
  }

  const rawDesc = extractByPatterns(html, [/"desc"\s*:\s*"([^"]+)"/i, /<meta[^>]+name="description"[^>]+content="([^"]+)"/i])
  // The title keeps its historical one-line form; only the body gets real line
  // breaks instead of the JSON-escaped `\n` text.
  const desc = cleanDesc(rawDesc)
  const body = cleanDescBody(rawDesc)
  const author = decodeEscapedText(
    extractByPatterns(html, [/"nickname"\s*:\s*"([^"]+)"/i, /<meta[^>]+name="author"[^>]+content="([^"]+)"/i]),
  )
  const thumbnail = normalizeUrl(
    extractByPatterns(html, [
      /<meta[^>]+property="og:image"[^>]+content="([^"]+)"/i,
      /"cover"\s*:\s*\{[\s\S]{0,1500}?"url_list"\s*:\s*\[\s*"([^"]+)"/i,
    ]),
  )

  return {
    author,
    description: body,
    images: [],
    kind: 'video',
    publishTime: extractPublishTime(html),
    sourceUrl,
    ...(thumbnail ? { thumbnailUrl: thumbnail } : {}),
    title: truncate(desc, 80) || '抖音视频',
    videoUrl,
  }
}

type JsonRecord = Record<string, unknown>

// The share page's SSR state: loaderData["video_(id)/page"].videoInfoRes.item_list[0].
function readRouterItem(html: string): JsonRecord | null {
  const match = html.match(/window\._ROUTER_DATA\s*=\s*(\{[\s\S]*?\})\s*<\/script>/)
  if (!match?.[1]) return null
  let data: unknown
  try {
    data = JSON.parse(match[1])
  } catch {
    return null
  }
  const loaderData = asRecord(asRecord(data)?.loaderData)
  for (const page of Object.values(loaderData ?? {})) {
    const items = asRecord(asRecord(page)?.videoInfoRes)?.item_list
    const first = Array.isArray(items) ? asRecord(items[0]) : null
    if (first) return first
  }
  return null
}

// 图文 / 图集: the same share-page item, with `images` instead of a real video.
function parseImagePost(item: JsonRecord, sourceUrl: string): DouyinMetadata {
  const images = (item.images as unknown[]).map(asRecord).flatMap((image) => (image ? toDouyinImage(image) : []))
  if (images.length === 0) {
    throw new DouyinToMarkdownError('CONTENT_NOT_FOUND', 'douyin image post has no usable image urls', { url: sourceUrl })
  }
  const rawDesc = typeof item.desc === 'string' ? item.desc : ''
  const desc = cleanDesc(rawDesc)
  const author = decodeEscapedText(String(asRecord(item.author)?.nickname ?? ''))
  return {
    author,
    description: cleanDescBody(rawDesc),
    images,
    kind: 'images',
    publishTime: formatCreateTime(Number(item.create_time)),
    // Image posts live under /note/<id> on douyin.com.
    sourceUrl: sourceUrl.replace(/(douyin\.com)\/video\/(\d+)/, '$1/note/$2'),
    thumbnailUrl: images[0]!.url,
    title: truncate(desc, 80) || '抖音图文',
    videoUrl: '',
  }
}

function toDouyinImage(image: JsonRecord): DouyinImage[] {
  const url = pickImageUrl(image.url_list)
  if (!url) return []
  const videoUrl = pickSlideVideoUrl(asRecord(image.video))
  const width = Number(image.width)
  const height = Number(image.height)
  return [
    {
      ...(Number.isFinite(height) && height > 0 ? { height } : {}),
      url,
      ...(videoUrl ? { videoUrl } : {}),
      ...(Number.isFinite(width) && width > 0 ? { width } : {}),
    },
  ]
}

// url_list holds the same original-size image on several CDN hosts and formats.
// Prefer an un-shrunk rendition, then JPEG (widest support), keeping list order
// otherwise. download_url_list is skipped: it is the watermarked copy.
function pickImageUrl(value: unknown): string {
  const urls = (Array.isArray(value) ? value : []).map((url) => normalizeUrl(String(url ?? ''))).filter(Boolean)
  const score = (url: string) =>
    (/~tplv-[^/?]*(?:shrink|resize)/i.test(url) ? 0 : 2) + (/\.jpe?g(?:\?|$)/i.test(url) ? 1 : 0) - (/water/i.test(url) ? 10 : 0)
  let best = ''
  for (const url of urls) if (!best || score(url) > score(best)) best = url
  return best && score(best) >= 0 ? best : ''
}

// Live photo / animated slide: its own short clip (non-watermarked stream).
function pickSlideVideoUrl(video: JsonRecord | null): string {
  if (!video) return ''
  const playAddr = asRecord(video.play_addr) ?? asRecord(video.play_addr_h264) ?? asRecord(video.download_addr)
  if (!playAddr) return ''
  const list = Array.isArray(playAddr.url_list) ? playAddr.url_list.map((url) => normalizeUrl(String(url ?? ''))).filter(Boolean) : []
  if (list[0]) return list[0]
  const uri = typeof playAddr.uri === 'string' ? playAddr.uri : ''
  return uri && !/^https?:/i.test(uri) ? buildPlayableUrlFromVideoId(uri) : ''
}

function asRecord(value: unknown): JsonRecord | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonRecord) : null
}

function extractVideoUrl(html: string): string {
  const uri = extractByPatterns(html, [
    /"play_addr"\s*:\s*\{[\s\S]{0,800}?"uri"\s*:\s*"([^"]+)"/i,
    /"playAddr"\s*:\s*\{[\s\S]{0,800}?"uri"\s*:\s*"([^"]+)"/i,
  ])
  if (uri && !/^https?/i.test(uri)) return buildPlayableUrlFromVideoId(uri)

  const direct = extractByPatterns(html, [
    /"play_addr"\s*:\s*\{[\s\S]{0,1200}?"url_list"\s*:\s*\[\s*"([^"]+)"/i,
    /"playAddr"\s*:\s*\{[\s\S]{0,1200}?"urlList"\s*:\s*\[\s*"([^"]+)"/i,
    /https?:(?:\\u002[Ff]|\\?\/){2}[^"'\s>]*douyinvod\.com[^"'\s>]*/i,
    /https?:(?:\\u002[Ff]|\\?\/){2}[^"'\s>]*aweme\.snssdk\.com(?:\\u002[Ff]|\\?\/)aweme(?:\\u002[Ff]|\\?\/)v1(?:\\u002[Ff]|\\?\/)play(?:wm)?(?:\\u002[Ff]|\\?\/)[^"'\s>]*/i,
  ])
  return direct ? normalizeUrl(direct) : ''
}

function buildPlayableUrlFromVideoId(videoId: string): string {
  return `https://aweme.snssdk.com/aweme/v1/play/?video_id=${encodeURIComponent(videoId)}&ratio=720p&line=0`
}

function normalizeUrl(rawUrl: string): string {
  const decoded = decodeEscapedText(rawUrl)
  if (!decoded || decoded.startsWith('data:') || decoded.startsWith('blob:')) return ''
  let url = decoded
  if (url.startsWith('//')) url = `https:${url}`
  url = url.replace(/^http:\/\//i, 'https://')
  if (!/^https:\/\//i.test(url)) return ''
  // Prefer the non-watermarked stream.
  return url.replace(/\/aweme\/v1\/playwm\//i, '/aweme/v1/play/')
}

function extractByPatterns(source: string, patterns: RegExp[]): string {
  for (const pattern of patterns) {
    const match = source.match(pattern)
    const value = decodeEscapedText(match?.[1] ?? match?.[0] ?? '')
    if (value) return value
  }
  return ''
}

function extractPublishTime(html: string): string {
  const match = html.match(/"create_time"\s*:\s*(\d{9,13})/)
  if (!match?.[1]) return ''
  return formatCreateTime(Number(match[1]))
}

function formatCreateTime(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return ''
  const millis = value > 10_000_000_000 ? value : value * 1000
  return formatBeijingDate(new Date(millis))
}

function cleanDesc(value: string): string {
  return decodeEscapedText(value)
    .replace(/\s+/g, ' ')
    .replace(/\s*[-—–]\s*抖音\s*$/u, '')
    .trim()
}

// `"desc"` is read straight out of embedded JSON, so line breaks arrive as the
// two characters `\` + `n`. Turn those into real newlines for the body.
function cleanDescBody(value: string): string {
  return decodeEscapedText(value)
    .replace(/\\r\\n|\\n|\\r/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t\f\v\u00a0]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/\s*[-—–]\s*抖音\s*$/u, '')
    .trim()
}

function truncate(value: string, max: number): string {
  const trimmed = value.trim()
  return trimmed.length > max ? `${trimmed.slice(0, max - 1)}…` : trimmed
}

function decodeEscapedText(value: string): string {
  return value
    .replace(/\\u002[Ff]/g, '/')
    .replace(/\\u0026/gi, '&')
    .replace(/\\u003[Dd]/g, '=')
    .replace(/\\u002[Dd]/g, '-')
    .replace(/\\\//g, '/')
    .replace(/&amp;/gi, '&')
    .trim()
}
