import { isElement, isText, load, type Query, type Selection } from '../../dom.ts'

import { isDecorativeEmojiImage } from '../contentImagePolicy.ts'
import { ZhihuToMarkdownError } from './errors.ts'
import { cleanZhihuPublishTime } from './publishTime.ts'
import type { ZhihuMetadata, ZhihuParseResult, ZhihuVideo } from './types.ts'
import { extractZhihuPinId } from './url.ts'

type JsonRecord = Record<string, unknown>

const PIN_CONTENT_SELECTORS = [
  '.PinItem .RichContent-inner .RichText',
  '.PinItem .RichContent-inner',
  '.PinItem-content .RichContent-inner',
  '.PinItem-content .RichText',
  '.PinItem .RichText',
  '.PinItem-content',
] as const

const PIN_NOISE_SELECTORS = [
  'script',
  'style',
  'noscript',
  '.PinItem-comments',
  '.Comments',
  '.Comments-container',
  '.ContentItem-actions',
  '.ContentItem-extraInfo',
  '.Reward',
  '.RichText-MCNLinkCardContainer',
  '.RichText-ADLinkCardContainer',
  '.GifPlayer-icon',
  '.ztext-gif-cover',
].join(',')

const IMAGE_SOURCE_ATTRS = ['data-actualsrc', 'data-original', 'data-rawsrc', 'data-src', 'src'] as const

export function tryParseZhihuPin(html: string, sourceUrl: string): ZhihuParseResult | null {
  const $ = load(html)
  if (!isZhihuPinPage($, html, sourceUrl)) return null

  const fromState = parsePinFromInitialState(html, $, sourceUrl)
  if (fromState && hasPinContent(fromState)) return fromState

  const fromDom = parsePinFromDom($, sourceUrl)
  if (fromDom && hasPinContent(fromDom)) return fromDom

  if (isLoginWall(html)) {
    throw new ZhihuToMarkdownError('LOGIN_WALL', 'Zhihu content requires login', { url: sourceUrl })
  }
  throw new ZhihuToMarkdownError('CONTENT_NOT_FOUND', 'could not locate Zhihu pin content', { url: sourceUrl })
}

function isZhihuPinPage($: Query, html: string, sourceUrl: string): boolean {
  return Boolean(extractZhihuPinId(sourceUrl) || $('.PinItem').length || findPinRecord(readInitialState(html), extractZhihuPinId(sourceUrl)))
}

function parsePinFromInitialState(html: string, $: Query, sourceUrl: string): ZhihuParseResult | null {
  const state = readInitialState(html)
  const pin = findPinRecord(state, extractZhihuPinId(sourceUrl))
  if (!pin) return null

  const users = asRecord(asRecord(asRecord(state)?.entities)?.users)
  const built = buildPinBody(pin, users)
  const metadata = buildPinMetadata($, pin, users, sourceUrl, built.titleHint)
  return toParseResult(built, metadata)
}

function parsePinFromDom($: Query, sourceUrl: string): ZhihuParseResult | null {
  const pinItem = $('.PinItem').first()
  const container = selectPinContent($, pinItem)
  if (!container && !pinItem.length) return null

  const root = (container ?? pinItem).clone()
  root.find(PIN_NOISE_SELECTORS).remove()
  root.find('video, source').remove()

  const imageUrls = normalizePinImages($, root)
  appendGalleryImages($, pinItem.length ? pinItem : root, imageUrls)
  const contentHtml = appendMissingImages((root.html() ?? '').trim(), imageUrls)
  const video = collectDomVideo(pinItem.length ? pinItem : root)
  const text = normalizeText(root.text()) || normalizeText(readMeta($, 'og:description'))
  const metadata = buildPinMetadata($, undefined, undefined, sourceUrl, text)

  return toParseResult(withVideo({ html: contentHtml, imageUrls, titleHint: text }, video), metadata)
}

function selectPinContent($: Query, pinItem: Selection): Selection | null {
  const innerSelectors = [
    '.RichContent-inner .RichText',
    '.RichContent-inner',
    '.PinItem-content .RichText',
    '.PinItem-content',
    '.RichText',
  ]
  if (pinItem.length) {
    for (const selector of innerSelectors) {
      const element = pinItem.find(selector).first()
      if (element.length && (element.text().trim() || element.find('img, a').length)) return element
    }
    return pinItem
  }
  for (const selector of PIN_CONTENT_SELECTORS) {
    const element = $(selector).first()
    if (element.length && (element.text().trim() || element.find('img, a').length)) return element
  }
  return null
}

function buildPinBody(pin: JsonRecord, users: JsonRecord | undefined): BuiltPin {
  const own = renderPinRecord(pin)
  const origin = asRecord(pin.origin_pin)
  const imageUrls = [...own.imageUrls]
  let video = own.video
  const parts = [own.html]

  if (origin) {
    const quoted = renderPinRecord(origin)
    const originAuthor = resolveAuthor(origin, users) || '知乎用户'
    parts.push(`<hr/><p>转发 @${escapeHtml(originAuthor)}：</p>${quoted.html}`)
    for (const url of quoted.imageUrls) if (!imageUrls.includes(url)) imageUrls.push(url)
    if (!video) video = quoted.video
  }

  return withVideo(
    {
      html: parts.filter(Boolean).join('\n').trim(),
      imageUrls,
      titleHint: own.titleHint,
    },
    video,
  )
}

function renderPinRecord(pin: JsonRecord): BuiltPin {
  const parts: string[] = []
  const imageUrls: string[] = []
  let video = collectPinVideo(pin)
  let titleHint = readString(pin.excerpt_title) ?? ''

  if (Array.isArray(pin.content)) {
    for (const item of pin.content) {
      const block = asRecord(item)
      if (!block) continue
      const rendered = renderContentBlock(block)
      if (rendered.html) parts.push(rendered.html)
      for (const url of rendered.imageUrls) if (!imageUrls.includes(url)) imageUrls.push(url)
      if (!video) video = rendered.video
      if (!titleHint) titleHint = rendered.titleHint
    }
  } else {
    const rawHtml = readString(pin.content_html) || (typeof pin.content === 'string' ? pin.content : '')
    if (rawHtml) {
      const harvested = harvestHtmlImages(rawHtml)
      parts.push(harvested.html)
      for (const url of harvested.imageUrls) if (!imageUrls.includes(url)) imageUrls.push(url)
    }
  }

  for (const url of collectPinImages(pin)) {
    if (imageUrls.includes(url)) continue
    imageUrls.push(url)
    parts.push(`<p><img src="${escapeHtmlAttribute(url)}" alt=""></p>`)
  }

  const html = parts.join('\n').trim()
  if (!titleHint) titleHint = stripHtml(html)
  return withVideo({ html, imageUrls, titleHint }, video)
}

function renderContentBlock(block: JsonRecord): BuiltPin {
  const type = (readString(block.type) ?? '').toLowerCase()
  if (type === 'image' || (!type && (block.original_url || isLikelyImageUrl(readString(block.url))))) {
    const url = upgradeZhimgUrl(readString(block.original_url) ?? readString(block.url) ?? '')
    if (!url) return emptyBuilt()
    return {
      html: `<p><img src="${escapeHtmlAttribute(url)}" alt=""></p>`,
      imageUrls: [url],
      titleHint: '',
    }
  }
  if (type === 'video' || block.playlist || block.video_info || block.play_url) {
    return withVideo(
      { html: '', imageUrls: [], titleHint: '' },
      collectPinVideo(block) ?? collectPinVideo(asRecord(block.video_info) ?? {}),
    )
  }
  if (type === 'link' || type === 'link_card') {
    const url = readString(block.url) ?? readString(block.link_url) ?? ''
    const title = readString(block.title) ?? readString(block.name) ?? url
    if (!url) return emptyBuilt()
    return {
      html: `<p><a href="${escapeHtmlAttribute(url)}">${escapeHtml(title || url)}</a></p>`,
      imageUrls: [],
      titleHint: title || '',
    }
  }

  const text =
    readString(block.own_text) ??
    readString(block.text) ??
    readString(block.title) ??
    (typeof block.content === 'string' ? block.content : '')
  if (!text) return emptyBuilt()
  return {
    html: looksLikeHtml(text) ? text : `<p>${escapeHtml(text).replace(/\n/g, '<br/>')}</p>`,
    imageUrls: [],
    titleHint: stripHtml(text),
  }
}

function collectPinImages(pin: JsonRecord): string[] {
  const urls: string[] = []
  const images = Array.isArray(pin.images) ? pin.images : []
  for (const entry of images) {
    if (typeof entry === 'string') {
      const url = upgradeZhimgUrl(entry)
      if (url && !urls.includes(url)) urls.push(url)
      continue
    }
    const image = asRecord(entry)
    const url = upgradeZhimgUrl(readString(image?.original_url) ?? readString(image?.url) ?? '')
    if (url && !urls.includes(url)) urls.push(url)
  }
  return urls
}

function collectPinVideo(record: JsonRecord | undefined): ZhihuVideo | undefined {
  if (!record) return undefined
  const playlist = asRecord(record.playlist) ?? asRecord(asRecord(record.video)?.playlist) ?? asRecord(record.play_list)
  const cover =
    upgradeZhimgUrl(readString(record.thumbnail) ?? readString(record.cover) ?? readString(asRecord(record.video)?.thumbnail) ?? '') ||
    undefined
  const url =
    readNestedPlayUrl(playlist) ??
    readString(record.play_url) ??
    readString(asRecord(record.video)?.play_url) ??
    readString(asRecord(record.video)?.url)
  return url ? { url, ...(cover ? { cover } : {}) } : undefined
}

function collectDomVideo(root: Selection): ZhihuVideo | undefined {
  const src =
    root.find('video').first().attr('src') ||
    root.find('video source').first().attr('src') ||
    root.find('[data-video-src], [data-mp4], [data-src][data-video]').first().attr('data-video-src') ||
    root.find('[data-video-src]').first().attr('data-video-src') ||
    ''
  const cover = root.find('video').first().attr('poster') || ''
  const url = toHttps(src)
  return url ? { url, ...(cover ? { cover: toHttps(cover) } : {}) } : undefined
}

function readNestedPlayUrl(playlist: JsonRecord | undefined): string | undefined {
  if (!playlist) return undefined
  for (const key of ['hd', 'HD', 'sd', 'SD', 'ld', 'LD', 'fhd', 'FHD']) {
    const url = readString(asRecord(playlist[key])?.play_url) ?? readString(asRecord(playlist[key])?.url)
    if (url) return url
  }
  return readString(playlist.play_url) ?? readString(playlist.url)
}

function buildPinMetadata(
  $: Query,
  pin: JsonRecord | undefined,
  users: JsonRecord | undefined,
  sourceUrl: string,
  titleHint: string,
): ZhihuMetadata {
  const og = parsePinOgTitle(normalizeTitle(readMeta($, 'og:title')) || normalizeTitle($('title').first().text()))
  const author =
    resolveAuthor(pin, users) ||
    normalizeText($('.PinItem .AuthorInfo-name .UserLink-link').first().text()) ||
    normalizeText($('.PinItem .AuthorInfo-name').first().text()) ||
    normalizeText($('.AuthorInfo-name .UserLink-link').first().text()) ||
    og.author ||
    normalizeText(readMeta($, 'og:author'))
  const publishTime =
    formatPinTime(pin?.created ?? pin?.created_time ?? pin?.updated) ||
    normalizeText($('.PinItem [data-tooltip][class*="ContentItem-time"]').first().attr('data-tooltip')) ||
    normalizeText($('.PinItem .ContentItem-time span').first().text()) ||
    normalizeText($('.PinItem .ContentItem-time').first().text()) ||
    normalizeText($('[data-tooltip][class*="ContentItem-time"]').first().text())
  const title =
    readString(pin?.excerpt_title) ||
    og.title ||
    firstLine(titleHint) ||
    firstLine(normalizeText(readMeta($, 'og:description'))) ||
    (author ? `${author} 的想法` : '知乎想法')

  return {
    author,
    publishTime: cleanZhihuPublishTime(publishTime),
    sourceUrl: canonicalPinUrl(sourceUrl, pin),
    title,
  }
}

function canonicalPinUrl(sourceUrl: string, pin: JsonRecord | undefined): string {
  const fromPin = readString(pin?.url)?.replace('https://api.zhihu.com/pins/', 'https://www.zhihu.com/pin/')
  const id = extractZhihuPinId(sourceUrl) ?? extractZhihuPinId(fromPin ?? '') ?? readString(pin?.id)
  if (id) return `https://www.zhihu.com/pin/${id}`
  return fromPin || sourceUrl
}

function parsePinOgTitle(value: string): { author: string; title: string } {
  const match = value.match(/^(.+?) 的想法[:：]\s*(.+)$/u)
  if (!match) return { author: '', title: value }
  const rest = match[2] ?? ''
  const hook = rest.split('|')[0]?.trim() ?? rest
  return { author: match[1] ?? '', title: hook || rest }
}

function normalizePinImages($: Query, container: Selection): string[] {
  const urls: string[] = []
  container.find('img').each((_, element) => {
    const $img = $(element)
    const resolved = resolvePinImageUrl($img)
    if (!resolved || isSkippedPinImage($img, resolved)) {
      $img.remove()
      return
    }
    for (const attr of Object.keys($img.attr() ?? {})) {
      if (attr.startsWith('data-')) $img.removeAttr(attr)
    }
    $img.attr('src', resolved)
    if (!urls.includes(resolved)) urls.push(resolved)
  })
  return urls
}

function harvestHtmlImages(html: string): { html: string; imageUrls: string[] } {
  const $ = load(`<div class="zhihu-pin-html">${html}</div>`)
  const root = $('.zhihu-pin-html')
  const imageUrls = normalizePinImages($, root)
  return { html: (root.html() ?? '').trim(), imageUrls }
}

function appendMissingImages(html: string, imageUrls: string[]): string {
  const missing = imageUrls.filter((url) => !html.includes(url))
  return [html, ...missing.map((url) => `<p><img src="${escapeHtmlAttribute(url)}" alt=""></p>`)]
    .filter(Boolean)
    .join('\n')
    .trim()
}

function appendGalleryImages($: Query, pinItem: Selection, imageUrls: string[]): void {
  pinItem.find('img').each((_, element) => {
    const resolved = resolvePinImageUrl($(element))
    if (!resolved || isSkippedPinImage($(element), resolved) || imageUrls.includes(resolved)) return
    imageUrls.push(resolved)
  })
}

function resolvePinImageUrl($img: Selection): string {
  for (const attr of IMAGE_SOURCE_ATTRS) {
    const value = ($img.attr(attr) ?? '').trim()
    if (value && !value.startsWith('data:')) return upgradeZhimgUrl(value)
  }
  return ''
}

function isSkippedPinImage($img: Selection, src: string): boolean {
  const className = $img.attr('class') ?? ''
  if (/avatar|userlink|emoji|sticker/i.test(className)) return true
  if (/\/(?:user_avatar|avatar)\//i.test(src)) return true
  return isDecorativeEmojiImage({ alt: $img.attr('alt'), className, src })
}

function findPinRecord(state: JsonRecord | undefined, pinId: string | null): JsonRecord | undefined {
  if (!state) return undefined
  const root = asRecord(state.initialState) ?? state
  const pins = asRecord(asRecord(root.entities)?.pins)
  if (pins) {
    if (pinId) {
      const direct = asRecord(pins[pinId])
      if (direct) return direct
      for (const [key, value] of Object.entries(pins)) {
        const record = asRecord(value)
        if (key === pinId || String(record?.id) === pinId) return record
      }
    }
    const values = Object.values(pins).map((value) => asRecord(value)).filter(Boolean) as JsonRecord[]
    if (values.length === 1) return values[0]
  }
  const pinState = asRecord(root.pin)
  return asRecord(pinState?.pin) ?? asRecord(pinState?.currentPin)
}

function readInitialState(html: string): JsonRecord | undefined {
  const $ = load(html)
  const fromTag = tryJson($('#js-initialData').text())
  if (fromTag) return asRecord(fromTag)
  const match = html.match(/window\.__INITIAL_STATE__\s*=\s*(\{[\s\S]*?\});?\s*<\/script>/)
  return match?.[1] ? tryJson(match[1]) : undefined
}

function tryJson(raw: string): JsonRecord | undefined {
  const value = raw.trim()
  if (!value) return undefined
  try {
    return asRecord(JSON.parse(value))
  } catch {
    return undefined
  }
}

function resolveAuthor(pin: JsonRecord | undefined, users: JsonRecord | undefined): string {
  if (!pin) return ''
  const author = pin.author
  if (typeof author === 'string') {
    return readString(asRecord(users?.[author])?.name) ?? (/^\d+$/.test(author) ? '' : author)
  }
  const record = asRecord(author)
  if (!record) return ''
  return (
    readString(record.name) ??
    readString(asRecord(users?.[String(record.id ?? record.url_token ?? '')])?.name) ??
    ''
  )
}

function formatPinTime(value: unknown): string {
  const numeric = typeof value === 'number' ? value : Number.parseInt(String(value ?? ''), 10)
  if (!Number.isFinite(numeric) || numeric <= 0) return ''
  const seconds = numeric > 1e12 ? Math.floor(numeric / 1000) : numeric
  const beijing = new Date(seconds * 1000 + 8 * 60 * 60 * 1000)
  if (Number.isNaN(beijing.getTime())) return ''
  return beijing.toISOString().slice(0, 16).replace('T', ' ')
}

function withVideo(built: BuiltPin, video: ZhihuVideo | undefined): BuiltPin {
  return video ? { ...built, video } : built
}

function toParseResult(built: BuiltPin, metadata: ZhihuMetadata): ZhihuParseResult {
  const cleaned = stripPinTitleSeparator(built.html, metadata.title)
  return {
    contentHtml: cleaned.html,
    imageUrls: unique(built.imageUrls),
    metadata: { ...metadata, title: cleaned.title },
    ...(built.video ? { video: built.video } : {}),
  }
}

// Pins with a title arrive as "标题 |" on the first line, followed by the body.
// The trailing " |" is a separator left over from Zhihu's own layout; drop it from
// that first line and from the same spot in the (unchanged) title.
const PIN_TITLE_SEPARATOR_RE = /\s+\|\s*$/

function stripPinTitleSeparator(html: string, title: string): { html: string; title: string } {
  if (!html.includes('|')) return { html, title }
  const $ = load(html, { fragment: true })
  const node = findFirstTextNode($.root().contents().toArray())
  if (!node) return { html, title }
  const raw = node.data
  const line = raw.replace(PIN_TITLE_SEPARATOR_RE, '').trim()
  // Only a separator that ends the first line: the next sibling is a line break
  // or nothing (end of the paragraph).
  const next = node.nextSibling
  const endsLine = !next || (isElement(next) && next.localName === 'br')
  if (!line || raw === raw.replace(PIN_TITLE_SEPARATOR_RE, '') || !endsLine) return { html, title }
  node.data = raw.replace(PIN_TITLE_SEPARATOR_RE, '')
  const prefix = `${line} |`
  const fixedTitle = title.startsWith(prefix) ? `${line}${title.slice(prefix.length)}` : title
  return { html: $.html(), title: fixedTitle }
}

// Depth-first, document order.
function findFirstTextNode(nodes: readonly Node[]): Text | null {
  for (const node of nodes) {
    if (isText(node) && node.data.trim()) return node
    const found = findFirstTextNode(Array.from(node.childNodes))
    if (found) return found
  }
  return null
}

function hasPinContent(result: ZhihuParseResult): boolean {
  return Boolean(result.contentHtml.trim() || result.imageUrls.length || result.video)
}

function emptyBuilt(): BuiltPin {
  return { html: '', imageUrls: [], titleHint: '' }
}

function firstLine(value: string): string {
  const line = normalizeText(value).split(/[|\n]/)[0]?.trim() ?? ''
  return line.length > 60 ? `${line.slice(0, 57)}…` : line
}

function stripHtml(value: string): string {
  return normalizeText(value.replace(/<[^>]+>/g, ' '))
}

function looksLikeHtml(value: string): boolean {
  return /<\/?[a-z][\s\S]*>/i.test(value)
}

function isLikelyImageUrl(value: string | undefined): boolean {
  return Boolean(value && /\.(?:gif|jpe?g|png|webp)(?:[?#]|$)/i.test(value))
}

function upgradeZhimgUrl(raw: string): string {
  const value = toHttps(raw.trim())
  if (!value || value.startsWith('data:')) return ''
  try {
    const parsed = new URL(value)
    if (/(^|\.)zhimg\.com$/i.test(parsed.hostname)) {
      parsed.search = ''
      parsed.hash = ''
      parsed.pathname = parsed.pathname
        .replace(/\/(?:\d{2,3})\//, '/')
        .replace(/_(?:b|l|qhd|hd|r|xs|720w|1080w)(?=\.[a-z0-9]+$)/i, '')
    }
    return parsed.toString()
  } catch {
    return value
  }
}

function toHttps(value: string): string {
  if (!value) return ''
  if (value.startsWith('//')) return `https:${value}`
  return value.replace(/^http:\/\//i, 'https://')
}

function isLoginWall(html: string): boolean {
  return /SignFlowModal|signin\?next=|"errcode"\s*:\s*40362|account\/unhuman/.test(html)
}

function readMeta($: Query, property: string): string {
  return (
    $(`meta[property="${property}"]`).attr('content') ??
    $(`meta[name="${property}"]`).attr('content') ??
    ''
  )
}

function normalizeTitle(value: string): string {
  return normalizeText(value).replace(/\s*-\s*知乎\s*$/u, '')
}

function normalizeText(value: string | null | undefined): string {
  return String(value ?? '')
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function unique(values: string[]): string[] {
  return Array.from(new Set(values.filter(Boolean)))
}

function asRecord(value: unknown): JsonRecord | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonRecord) : undefined
}

function readString(value: unknown): string | undefined {
  if (typeof value === 'string') return value.trim() || undefined
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return undefined
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function escapeHtmlAttribute(value: string): string {
  return escapeHtml(value).replace(/'/g, '&#39;')
}

type BuiltPin = {
  html: string
  imageUrls: string[]
  titleHint: string
  video?: ZhihuVideo
}

