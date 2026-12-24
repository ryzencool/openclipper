import { isElement, isText, load, type Query, type Selection } from '../../dom.ts'

import { isDecorativeEmojiImage } from '../contentImagePolicy.ts'
import { WechatArticleToMarkdownError } from './errors.ts'
import { flattenWechatEditorLayout } from './layout.ts'
import { extractWechatPublishTime } from './time.ts'
import type { WechatArticleMetadata, WechatArticleParseResult, WechatCodeBlock } from './types.ts'

type WechatImageShareData = {
  author: string
  description: string
  itemShowType: string
  pictures: Array<{
    height?: number
    src: string
    width?: number
  }>
  publishTime: string
  realItemShowType: string
  title: string
}

type WechatPageKind = 'article' | 'image_share' | 'legacy_image_swiper' | 'unknown'

type ParseWechatArticleHtmlOptions = {
  sourceUrl?: string
}

const ENCODED_ANCHOR_RE = /&lt;a\b[\s\S]*?&gt;[\s\S]*?&lt;\/a&gt;/gi
const IMAGE_SOURCE_ATTRS = ['data-src', 'data-original', 'data-lazy-src', 'data-url', 'data-backsrc', 'src'] as const
const EXPIRED_PATTERNS = [
  '此内容因违规无法查看',
  '该内容已被发布者删除',
  '链接已过期',
  '该公众号已注销',
  '此内容被投诉且经审核涉嫌侵权',
  '此帐号已被屏蔽',
  '该内容已被限制访问',
  '此内容发送失败无法查看',
] as const

export function parseWechatArticleHtml(
  html: string,
  options: ParseWechatArticleHtmlOptions = {},
): WechatArticleParseResult {
  if (isWechatContentExpired(html)) {
    throw new WechatArticleToMarkdownError('CONTENT_EXPIRED', 'WeChat article is expired or unavailable', {
      url: options.sourceUrl,
    })
  }

  const $ = load(html)
  const metaTitle = normalizeTitle(readMeta($, 'og:title') || $('title').first().text())
  const imageShare = extractWechatImageShareData(html, metaTitle)
  const content = extractWechatContent($, html, imageShare)
  const metadata = extractMetadata($, html, {
    imageShare,
    metaTitle,
    sourceUrl: options.sourceUrl ?? '',
  })

  if (!metadata.title) {
    throw new WechatArticleToMarkdownError('TITLE_NOT_FOUND', 'could not extract WeChat article title')
  }
  if (!content.html.trim()) {
    throw new WechatArticleToMarkdownError('CONTENT_NOT_FOUND', 'could not extract WeChat article content')
  }

  return {
    codeBlocks: content.codeBlocks,
    contentHtml: content.html,
    imageUrls: collectImageUrls(content.html),
    metadata,
  }
}

function extractWechatContent(
  $: Query,
  html: string,
  imageShare: WechatImageShareData,
): {
  codeBlocks: WechatCodeBlock[]
  html: string
  pageKind: WechatPageKind
} {
  const hasArticleNode = selectMainContent($).length > 0
  const hasLegacySwiperNode = $('.swiper_item_img').length > 0
  const pageKind = detectPageKind({
    hasArticleNode,
    hasImageSharePictures: imageShare.pictures.length > 0,
    hasImageShareType: isWechatImageShareType(imageShare),
    hasLegacySwiperNode,
  })

  if (pageKind === 'image_share') {
    return {
      codeBlocks: [],
      html: sanitizeEncodedAnchors(buildWechatImageShareHtml(imageShare)),
      pageKind,
    }
  }

  if (pageKind === 'legacy_image_swiper') {
    return {
      codeBlocks: [],
      html: extractLegacySwiperHtml($, html),
      pageKind,
    }
  }

  const content = selectMainContent($)
  if (!content.length) {
    return {
      codeBlocks: [],
      html: '',
      pageKind,
    }
  }

  content.find('script, style').remove()
  transformChannelsVideos($, content)
  normalizeImages($, content)
  const codeBlocks = extractCodeBlocks($, content)
  sanitizeAnchors($, content)
  removeNoise(content)
  flattenWechatEditorLayout($, content)
  transformInlineBreaks($, content)

  return {
    codeBlocks,
    html: sanitizeEncodedAnchors(content.html() ?? '').trim(),
    pageKind,
  }
}

function detectPageKind(input: {
  hasArticleNode: boolean
  hasImageSharePictures: boolean
  hasImageShareType: boolean
  hasLegacySwiperNode: boolean
}): WechatPageKind {
  // Picture posts (item_show_type=8) share the article shell and may still have
  // #js_content once drawn. Prefer the image-share payload or those
  // photos are dropped and only the caption survives.
  if (input.hasImageShareType) return 'image_share'
  if (input.hasArticleNode) return 'article'
  if (input.hasImageSharePictures) return 'image_share'
  if (input.hasLegacySwiperNode) return 'legacy_image_swiper'
  return 'unknown'
}

function selectMainContent($: Query): Selection {
  const primary = $('#js_content').first()
  if (primary.length) return primary
  return $('.rich_media_content').first()
}

function extractMetadata(
  $: Query,
  html: string,
  input: {
    imageShare: WechatImageShareData
    metaTitle: string
    sourceUrl: string
  },
): WechatArticleMetadata {
  const sourceUrl = input.sourceUrl || normalizeWechatUrl(readMeta($, 'og:url')) || ''
  return {
    author:
      normalizeText($('#js_name').first().text()) ||
      input.imageShare.author ||
      extractWechatJsString(html, 'nick_name') ||
      extractWechatJsString(html, 'nickname') ||
      normalizeText($('meta[name="author"]').first().attr('content') ?? ''),
    publishTime:
      extractWechatPublishTime(html) ||
      input.imageShare.publishTime ||
      formatWechatTimestamp(extractWechatJsNumber(html, 'ori_create_time') ?? extractWechatJsNumber(html, 'ct')),
    sourceUrl,
    title:
      normalizeTitle($('#activity-name').first().text()) ||
      input.imageShare.title ||
      input.metaTitle ||
      normalizeTitle(extractWechatJsString(html, 'msg_title') || extractWechatJsString(html, 'title')),
  }
}

// WeChat Channels (视频号) videos embed as <mp-common-videosnap>, whose stream URL is
// only signed by the WeChat client at playback time — it never plays inline on desktop
// web and has no address a note could link to. Rather than silently drop
// the node, surface the video as an attribution block (account + caption) so the reader
// knows a video exists and where to find it.
const CHANNELS_VIDEO_SELECTOR = 'mp-common-videosnap, .videosnap_video_iframe'
const CHANNELS_VIDEO_NOTE = '（视频号视频，暂不支持自动下载，请在微信中查看）'

function transformChannelsVideos($: Query, content: Selection): void {
  content.find(CHANNELS_VIDEO_SELECTOR).each((_, element) => {
    const node = $(element)
    const nickname = normalizeText(node.attr('data-nickname') ?? '')
    const descLines = decodeHtmlEntities(node.attr('data-desc') ?? '')
      .replace(/\r/g, '')
      .split(/\n+/)
      .map((line) => line.trim())
      .filter(Boolean)

    const heading = nickname ? `🎬 视频号视频：${nickname}` : '🎬 视频号视频'
    const parts = [`<p>${escapeHtmlText(heading)}</p>`]
    if (descLines.length) parts.push(`<p>${descLines.map(escapeHtmlText).join('<br>')}</p>`)
    parts.push(`<p>${escapeHtmlText(CHANNELS_VIDEO_NOTE)}</p>`)

    node.replaceWith(`<blockquote>${parts.join('')}</blockquote>`)
  })
}

function normalizeImages($: Query, content: Selection): void {
  content.find('img').each((_, element) => {
    const image = $(element)
    const src = normalizeWechatImageUrl(readPreferredImageSource(image))
    if (!src) {
      image.remove()
      return
    }
    const size = readImageSize(image)
    if (
      isDecorativeEmojiImage({
        alt: image.attr('alt'),
        className: image.attr('class'),
        height: size.height,
        role: image.attr('role'),
        src,
        title: image.attr('title'),
        width: size.width,
      })
    ) {
      image.remove()
      return
    }

    image.attr('src', src)
    for (const key of Object.keys(image.attr() ?? {})) {
      if (key.startsWith('data-') && key !== 'data-src') image.removeAttr(key)
    }
  })
}

function readPreferredImageSource(image: Selection): string {
  for (const attr of IMAGE_SOURCE_ATTRS) {
    const value = image.attr(attr)?.trim()
    if (value && !isPlaceholderImageSrc(value)) return value
  }
  return ''
}

function readImageSize(image: Selection): { height?: number; width?: number } {
  const style = image.attr('style') ?? ''
  const width =
    readPositiveNumber(image.attr('width')) ??
    readPositiveNumber(image.attr('data-w')) ??
    readStyleDimension(style, 'width')
  const height =
    readPositiveNumber(image.attr('height')) ??
    readStyleDimension(style, 'height') ??
    deriveHeightFromRatio(width, readPositiveNumber(image.attr('data-ratio')))
  return {
    ...(height ? { height } : {}),
    ...(width ? { width } : {}),
  }
}

function readStyleDimension(style: string, name: 'height' | 'width'): number | undefined {
  const escaped = escapeRegExp(name)
  return readPositiveNumber(style.match(new RegExp(`(?:^|;)\\s*${escaped}\\s*:\\s*([^;]+)`, 'i'))?.[1])
}

function deriveHeightFromRatio(width: number | undefined, ratio: number | undefined): number | undefined {
  if (!width || !ratio) return undefined
  return Math.round(width * ratio)
}

function isPlaceholderImageSrc(value: string): boolean {
  const normalized = value.trim().toLowerCase()
  return (
    !normalized ||
    normalized === 'about:blank' ||
    normalized.startsWith('data:') ||
    normalized.startsWith('blob:') ||
    normalized.startsWith('javascript:')
  )
}

function sanitizeAnchors($: Query, content: Selection): void {
  content.find('a').each((_, element) => {
    const anchor = $(element)
    const label = normalizeText(anchor.text())
    const href = normalizeWechatHref(anchor.attr('href'))
    if (!href) {
      anchor.replaceWith(escapeHtmlText(label))
      return
    }

    for (const key of Object.keys(anchor.attr() ?? {})) {
      anchor.removeAttr(key)
    }
    anchor.attr('href', href)
    anchor.text(label || href)
  })
}

function sanitizeEncodedAnchors(html: string): string {
  if (!html || !html.includes('&lt;a')) return html

  return html.replace(ENCODED_ANCHOR_RE, (encodedAnchor) => {
    const decoded = decodeHtmlEntities(encodedAnchor)
    const $ = load(decoded)
    const anchor = $('a').first()
    if (!anchor.length) return encodedAnchor

    const label = normalizeText(anchor.text())
    const href = normalizeWechatHref(anchor.attr('href'))
    if (!href) return escapeHtmlText(label)
    return `<a href="${escapeHtmlAttribute(href)}">${escapeHtmlText(label || href)}</a>`
  })
}

function removeNoise(content: Selection): void {
  content
    .find(
      [
        '.qr_code_pc',
        '.reward_area',
        '.rich_media_tool',
        '.rich_media_meta_list',
        '#js_pc_qr_code',
        'mp-common-profile',
        'script',
        'style',
      ].join(','),
    )
    .remove()
}

function extractCodeBlocks($: Query, content: Selection): WechatCodeBlock[] {
  const codeBlocks: WechatCodeBlock[] = []

  content.find('.code-snippet__fix').each((_, element) => {
    const snippet = $(element)
    snippet.find('.code-snippet__line-index').remove()

    const pre = snippet.find('pre').first()
    const lang = readCodeLanguage(pre) || readCodeLanguage(snippet)
    const lines = snippet
      .find('code')
      .toArray()
      .map((code) => readCodeNodeText($, $(code)))
      .filter((line) => line && !/^[ce]?ounter\(line/.test(line.trim()))

    pushCodeBlock(snippet, codeBlocks, {
      code: lines.length ? lines.join('\n') : readCodeNodeText($, snippet),
      lang,
    })
  })

  // Third-party WeChat editors emit styled <pre><code> and keep line breaks as
  // <br> / <span leaf> — `.text()` concatenates those into one line.
  content.find('pre').each((_, element) => {
    const pre = $(element)
    if (pre.closest('.code-snippet__fix').length) return

    // 135 editor: one <code style="display:block"> per line inside the <pre>.
    const lineCodes = pre.children('code').toArray()
    const code =
      lineCodes.length > 1
        ? lineCodes
            .map((line) => readCodeNodeText($, $(line)))
            .filter(Boolean)
            .join('\n')
        : readCodeNodeText($, pre)
    pushCodeBlock(pre, codeBlocks, {
      code,
      lang: readCodeLanguage(pre) || readCodeLanguage(pre.find('code').first()),
    })
  })

  // Bare multi-line <code> (often inside a styled <section>, no <pre>): Turndown
  // fences these but only unwraps one HTML-entity level, so `&amp;amp;lt;` in
  // the source becomes a visible `&amp;lt;` in Markdown. Route them through
  // readCodeNodeText so entities decode the same way as real <pre> blocks.
  content.find('code').each((_, element) => {
    const code = $(element)
    if (code.closest('pre, .code-snippet__fix').length) return
    if (!code.find('br').length) return
    const parent = code.parent()
    if (parent.children().length !== 1) return
    const parentTag = parent.tagName()
    const target = parentTag === 'section' || parentTag === 'div' || parentTag === 'p' ? parent : code
    pushCodeBlock(target, codeBlocks, {
      code: readCodeNodeText($, code),
      lang: readCodeLanguage(code),
    })
  })

  return codeBlocks
}

function pushCodeBlock(node: Selection, codeBlocks: WechatCodeBlock[], block: WechatCodeBlock): void {
  const code = block.code.replace(/\n{3,}/g, '\n\n').trimEnd()
  if (!code) {
    node.remove()
    return
  }

  const placeholder = `CODEBLOCK-PLACEHOLDER-${codeBlocks.length}`
  codeBlocks.push({ code, lang: block.lang })
  node.replaceWith(`<p>${placeholder}</p>`)
}

function readCodeLanguage(node: Selection): string {
  if (!node.length) return ''
  const dataLang = normalizeCodeLanguage(node.attr('data-lang') ?? '')
  if (dataLang) return dataLang
  const className = node.attr('class') ?? ''
  return normalizeCodeLanguage(className.match(/(?:^|\s)(?:language|lang)-([a-zA-Z0-9#+.-]+)/)?.[1] ?? '')
}

function readCodeNodeText($: Query, node: Selection): string {
  // WeChat editors often double-escape quotes/amps in code (`&amp;quot;` → visible
  // `&amp;quot;` in markdown). The HTML parser only unwraps one level; decode the rest so
  // Python/JS samples keep real quotes instead of entity text.
  return decodeHtmlEntities(restoreNbspFlattenedCodeLines(collectCodeNodeText($, node)))
    .replace(/\u00a0/g, ' ')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .trimEnd()
}

// Some WeChat editors paste code into <pre> as one text node and replace each
// newline+indent with "&nbsp;" runs (no <br>, no real \n). One nbsp marks a
// bare line break; two or more mark indent at 2 spaces per nbsp.
function restoreNbspFlattenedCodeLines(text: string): string {
  if (!text || text.includes('\n') || !text.includes('\u00a0')) return text
  // A single "&nbsp;" is often just a space ("#&nbsp;----" in 135-editor lines).
  // Only rewrite when several nbsp runs remain — the flattened multi-line case.
  const runs = text.match(/ ?(?:\u00a0 ?)+/g) ?? []
  if (runs.length < 2) return text
  // Primary: each "&nbsp;" run is a lost newline (+ indent at 2 spaces per nbsp).
  let restored = text.replace(/ ?(?:\u00a0 ?)+/g, (match) => {
    const nbspCount = [...match].filter((char) => char === '\u00a0').length
    const indent = nbspCount <= 1 ? 0 : nbspCount * 2
    return `\n${' '.repeat(indent)}`
  })
  // The editor often keeps ", ) {" / "; }" / "} }" without a leading nbsp, so
  // those closers stay glued after the nbsp pass; split the common cases.
  restored = restored
    .replace(/,[ \t]+(\)[ \t]*\{)/g, ',\n$1')
    .replace(/([;}])[ \t]+(?=\})/g, '$1\n')
  return restored
}

function collectCodeNodeText($: Query, node: Selection): string {
  let output = ''
  const children = node.contents().toArray()
  const hasElementChildren = children.some(isElement)

  for (const child of children) {
    if (isText(child)) {
      const text = child.data
      // Whitespace-only text among elements is usually HTML indentation, but a
      // bare space or tab between two highlighted tokens (`1</span> <span>#`) is code.
      if (hasElementChildren && !text.trim() && !isInlineTokenGap(child, text)) continue
      output += text
      continue
    }
    if (!isElement(child)) continue

    if (child.localName === 'br') {
      output += '\n'
      continue
    }
    output += collectCodeNodeText($, $(child))
  }

  return output
}

function extractLegacySwiperHtml($: Query, html: string): string {
  const container = $('#js_image_content').first()
  const parts: string[] = []
  const title = container.find('.rich_media_title').first()
  const description = container.find('#js_image_desc').first()

  if (title.length) {
    transformInlineBreaks($, title)
    parts.push($.html(title))
  }
  if (description.length) {
    transformInlineBreaks($, description)
    parts.push($.html(description))
  }

  const existing = parts.join('\n')
  const additionalImages = collectLegacySwiperImages(html)
    .filter((url) => !existing.includes(url))
    // One paragraph per photo: bare <img> siblings are inline and collapse onto one line.
    .map((url) => `<p><img src="${escapeHtmlAttribute(url)}"></p>`)
  return [...parts, ...additionalImages].join('\n\n').trim()
}

function collectLegacySwiperImages(html: string): string[] {
  const $ = load(html)
  const seen = new Set<string>()
  const urls: string[] = []
  $('.swiper_item_img img').each((_, element) => {
    const url = toWechatOriginalImageUrl(normalizeWechatImageUrl(readPreferredImageSource($(element))))
    if (!url || seen.has(url)) return
    seen.add(url)
    urls.push(url)
  })
  return urls
}

function buildWechatImageShareHtml(data: WechatImageShareData): string {
  const imagesHtml = data.pictures
    .map((picture) => {
      const width = picture.width ? ` width="${picture.width}"` : ''
      const height = picture.height ? ` height="${picture.height}"` : ''
      // One paragraph per photo: bare <img> siblings are inline and collapse onto one line.
      return `<p><img src="${escapeHtmlAttribute(picture.src)}"${width}${height}></p>`
    })
    .join('\n\n')
  const textHtml = buildParagraphHtml(data.description)
  return [imagesHtml, textHtml].filter(Boolean).join('\n\n')
}

function buildParagraphHtml(text: string): string {
  return text
    .replace(/\r/g, '')
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .map((paragraph) => `<p>${escapeHtmlText(paragraph).replace(/\n/g, '<br>')}</p>`)
    .join('\n')
}

function extractWechatImageShareData(html: string, metaTitle: string): WechatImageShareData {
  const publishTime = formatWechatTimestamp(
    extractWechatJsNumber(html, 'ori_create_time') ?? extractWechatJsNumber(html, 'ct'),
  )
  return {
    author: extractWechatJsString(html, 'nick_name') || extractWechatJsString(html, 'nickname'),
    description: extractWechatJsString(html, 'content_noencode') || extractWechatJsString(html, 'desc'),
    itemShowType: extractWechatJsString(html, 'item_show_type'),
    pictures: extractWechatPicturePageItems(html),
    publishTime,
    realItemShowType: extractWechatJsString(html, 'real_item_show_type'),
    title: metaTitle || extractWechatJsString(html, 'msg_title') || extractWechatJsString(html, 'title'),
  }
}

function isWechatImageShareType(data: WechatImageShareData): boolean {
  return data.itemShowType === '8' || data.realItemShowType === '8'
}

function extractWechatPicturePageItems(html: string): WechatImageShareData['pictures'] {
  const arrayBody = extractAssignedArrayBody(html, 'picture_page_info_list')
  if (!arrayBody) return []

  const seen = new Set<string>()
  const pictures: WechatImageShareData['pictures'] = []
  for (const objectSource of splitTopLevelObjects(arrayBody)) {
    const src = toWechatOriginalImageUrl(normalizeWechatImageUrl(extractTopLevelStringField(objectSource, 'cdn_url')))
    const width = parseWechatNumericField(extractTopLevelStringField(objectSource, 'width'))
    const height = parseWechatNumericField(extractTopLevelStringField(objectSource, 'height'))
    if (!src || seen.has(src)) continue
    if (isDecorativeEmojiImage({ height, src, width })) continue

    seen.add(src)
    const picture: WechatImageShareData['pictures'][number] = { src }
    if (width) picture.width = width
    if (height) picture.height = height
    pictures.push(picture)
  }
  return pictures
}

function extractAssignedArrayBody(html: string, variableName: string): string {
  const field = escapeRegExp(variableName)
  const patterns = [
    new RegExp(`\\b${field}\\s*:\\s*\\[`, 'g'),
    new RegExp(`window\\.${field}\\s*=`, 'g'),
  ]

  for (const pattern of patterns) {
    let match: RegExpExecArray | null
    while ((match = pattern.exec(html)) !== null) {
      const fromEquals = match[0].endsWith('[') ? match.index + match[0].length - 1 : match.index + match[0].length
      let searchFrom = fromEquals
      while (searchFrom < html.length) {
        const arrayStart = html.indexOf('[', searchFrom)
        if (arrayStart < 0) break
        const body = extractArrayLiteralBody(html, arrayStart)
        if (body.trim()) return body
        searchFrom = arrayStart + 1
      }
    }
  }
  return ''
}

function extractArrayLiteralBody(html: string, arrayStart: number): string {
  let depth = 0
  let quote = ''
  let escaped = false
  for (let index = arrayStart; index < html.length; index += 1) {
    const char = html[index]

    if (quote) {
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === quote) quote = ''
      continue
    }

    if (char === '"' || char === "'") {
      quote = char
      continue
    }
    if (char === '[') depth += 1
    if (char === ']') {
      depth -= 1
      if (depth === 0) return html.slice(arrayStart + 1, index)
    }
  }
  return ''
}

function splitTopLevelObjects(arrayBody: string): string[] {
  const objects: string[] = []
  let depth = 0
  let start = -1
  let quote = ''
  let escaped = false

  for (let index = 0; index < arrayBody.length; index += 1) {
    const char = arrayBody[index]

    if (quote) {
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === quote) quote = ''
      continue
    }

    if (char === '"' || char === "'") {
      quote = char
      continue
    }
    if (char === '{') {
      if (depth === 0) start = index
      depth += 1
      continue
    }
    if (char === '}') {
      depth -= 1
      if (depth === 0 && start >= 0) {
        objects.push(arrayBody.slice(start, index + 1))
        start = -1
      }
    }
  }
  return objects
}

function extractTopLevelStringField(objectSource: string, fieldName: string): string {
  const fieldPattern = new RegExp(`\\b${escapeRegExp(fieldName)}\\b\\s*:\\s*(['"])`, 'g')
  let match: RegExpExecArray | null
  while ((match = fieldPattern.exec(objectSource)) !== null) {
    if (objectDepthAt(objectSource, match.index) !== 1) continue
    const quoted = extractQuotedValue(objectSource, fieldPattern.lastIndex - 1)
    if (!quoted) continue
    const decoded = decodeWechatJsString(quoted)
    if (decoded) return decoded
  }
  return ''
}

function objectDepthAt(source: string, targetIndex: number): number {
  let depth = 0
  let quote = ''
  let escaped = false

  for (let index = 0; index < targetIndex; index += 1) {
    const char = source[index]
    if (quote) {
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === quote) quote = ''
      continue
    }
    if (char === '"' || char === "'") quote = char
    else if (char === '{') depth += 1
    else if (char === '}') depth -= 1
  }
  return depth
}

function extractWechatJsString(html: string, fieldName: string): string {
  const field = escapeRegExp(fieldName)
  const patterns = [
    new RegExp(`\\b${field}\\s*:\\s*(['"])`, 'g'),
    new RegExp(`window\\.${field}\\s*=\\s*(?:window\\.[A-Za-z_$][\\w$]*\\s*=\\s*)?(['"])`, 'g'),
    new RegExp(`var\\s+${field}\\s*=\\s*(['"])`, 'g'),
  ]

  for (const pattern of patterns) {
    const match = pattern.exec(html)
    if (!match) continue
    const quoted = extractQuotedValue(html, pattern.lastIndex - 1)
    if (!quoted) continue
    const decoded = decodeWechatJsString(quoted)
    if (decoded) return decoded
  }
  return ''
}

function extractQuotedValue(source: string, quoteIndex: number): string {
  const quote = source[quoteIndex]
  if (quote !== "'" && quote !== '"') return ''

  let value = ''
  let escaped = false
  for (let index = quoteIndex + 1; index < source.length; index += 1) {
    const char = source[index]
    if (escaped) {
      value += `\\${char}`
      escaped = false
      continue
    }
    if (char === '\\') {
      escaped = true
      continue
    }
    if (char === quote) return value
    value += char
  }
  return ''
}

function decodeWechatJsString(value: string): string {
  return decodeHtmlEntities(
    value
      .replace(/\\x([0-9a-fA-F]{2})/g, (match, hex: string) => decodeCodePoint(match, Number.parseInt(hex, 16)))
      .replace(/\\u\{([0-9a-fA-F]+)\}/g, (match, hex: string) => decodeCodePoint(match, Number.parseInt(hex, 16)))
      .replace(/\\u([0-9a-fA-F]{4})/g, (match, hex: string) => decodeCodePoint(match, Number.parseInt(hex, 16)))
      .replace(/\\\//g, '/')
      .replace(/\\n/g, '\n')
      .replace(/\\r/g, '\r')
      .replace(/\\t/g, '\t')
      .replace(/\\b/g, '\b')
      .replace(/\\f/g, '\f')
      .replace(/\\'/g, "'")
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, '\\'),
  )
    .replace(/&nbsp;/g, ' ')
    .trim()
}

function decodeCodePoint(fallback: string, value: number): string {
  return Number.isFinite(value) ? String.fromCodePoint(value) : fallback
}

function extractWechatJsNumber(html: string, fieldName: string): number | null {
  const text = extractWechatJsString(html, fieldName)
  const value = Number(text)
  return text && Number.isFinite(value) ? value : null
}

function parseWechatNumericField(value: string): number | undefined {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined
}

function readPositiveNumber(value: string | undefined): number | undefined {
  const matched = String(value ?? '').match(/(\d+(?:\.\d+)?)/)?.[1]
  const parsed = Number(matched)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined
}

function formatWechatTimestamp(value: number | null): string {
  if (!value || !Number.isFinite(value) || value <= 0) return ''
  const seconds = value > 10_000_000_000 ? Math.floor(value / 1000) : value
  const date = new Date((seconds + 8 * 60 * 60) * 1000)
  return date.toISOString().slice(0, 19).replace('T', ' ')
}

function transformInlineBreaks($: Query, node: Selection): void {
  const tag = node.tagName()
  if (tag === 'code' || tag === 'pre') return

  const elementChildren = node.children().toArray()
  if (elementChildren.length === 0) {
    const rawText = node.text().replace(/\r/g, '')
    if (rawText.includes('\n')) {
      const lines = rawText
        .split(/\n+/)
        .map((line) => line.trim())
        .filter(Boolean)
      node.html(lines.map(escapeHtmlText).join('<br>'))
    }
    return
  }

  for (const child of elementChildren) {
    transformInlineBreaks($, $(child))
  }
}

function collectImageUrls(html: string): string[] {
  const $ = load(html)
  const seen = new Set<string>()
  const urls: string[] = []
  $('img[src]').each((_, element) => {
    const src = normalizeWechatImageUrl($(element).attr('src') ?? '')
    if (!src || seen.has(src)) return
    seen.add(src)
    urls.push(src)
  })
  return urls
}

function readMeta($: Query, key: string): string {
  return normalizeText($(`meta[property="${key}"], meta[name="${key}"]`).first().attr('content') ?? '')
}

function normalizeWechatHref(value: string | undefined): string {
  const href = decodeHtmlEntities(value ?? '').trim()
  return normalizeWechatUrl(href)
}

function normalizeWechatImageUrl(value: string | undefined | null): string {
  const url = normalizeWechatUrl(value)
  if (!url) return ''
  // WeChat's rendered page appends #imgIndex=N for the in-page gallery; it is not
  // part of the CDN object and breaks exact URL rewrites if left in Markdown.
  return url.replace(/#imgIndex=\d+$/i, '').replace(/#$/, '')
}

function normalizeWechatUrl(value: string | undefined | null): string {
  const trimmed = decodeWechatJsString(String(value ?? '')).trim()
  if (!trimmed || isPlaceholderImageSrc(trimmed)) return ''
  if (/^https?:\/\//i.test(trimmed)) return trimmed.replace(/^http:\/\//i, 'https://')
  if (trimmed.startsWith('//')) return `https:${trimmed}`
  return ''
}

// Picture posts keep the original image under `/0`.
function toWechatOriginalImageUrl(url: string): string {
  if (!/^https:\/\/[^/]*qpic\.cn\//i.test(url)) return url
  return url.replace(/\/\d{2,4}(?=\?|$)/, '/0')
}

function normalizeTitle(value: string): string {
  return normalizeText(value)
    .replace(/\s*[-_]\s*微信公众平台\s*$/i, '')
    .replace(/\s*[-_]\s*微信公众号\s*$/i, '')
    .trim()
}

function normalizeCodeLanguage(value: string): string {
  return value.trim().replace(/[^\w#+.-]/g, '')
}

function normalizeText(value: string): string {
  return decodeHtmlEntities(value).replace(/\s+/g, ' ').trim()
}

function decodeHtmlEntities(value: string): string {
  // Editors sometimes triple-escape (`&amp;amp;lt;`); keep unwrapping until stable.
  let previous = ''
  let current = value
  while (previous !== current) {
    previous = current
    current = current
      .replace(/&amp;/gi, '&')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;/gi, "'")
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number.parseInt(code, 10)))
      .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(Number.parseInt(code, 16)))
  }
  return current
}

function escapeHtmlText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function escapeHtmlAttribute(value: string): string {
  return escapeHtmlText(value).replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function isWechatContentExpired(html: string): boolean {
  if (!html || (!html.includes('weui-msg') && !html.includes('weui_msg'))) return false
  return EXPIRED_PATTERNS.some((pattern) => html.includes(pattern))
}

function isInlineTokenGap(node: Node, text: string): boolean {
  if (/[\r\n]/.test(text)) return false
  return isCodeToken(node.previousSibling) && isCodeToken(node.nextSibling)
}

// A highlighted token element with text; `<br>` and `<span leaf><br></span>`
// line-break wrappers are not tokens.
function isCodeToken(node: Node | null): boolean {
  if (!node || !isElement(node) || node.localName === 'br') return false
  return hasCodeText(node)
}

function hasCodeText(node: Node): boolean {
  if (isText(node)) return Boolean(node.data.trim())
  return Array.from(node.childNodes).some(hasCodeText)
}
