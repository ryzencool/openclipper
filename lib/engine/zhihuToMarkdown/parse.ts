import { load, type Query, type Selection } from '../../dom.ts'

import { cleanSourceUrl } from '../clipSourceUrl.ts'
import { isDecorativeEmojiImage } from '../contentImagePolicy.ts'
import { ZhihuToMarkdownError } from './errors.ts'
import { tryParseZhihuPin } from './parsePin.ts'
import { cleanZhihuPublishTime } from './publishTime.ts'
import type { ZhihuMetadata, ZhihuParseResult } from './types.ts'

type ParseZhihuHtmlOptions = {
  sourceUrl?: string
}

const CONTENT_SELECTORS = [
  '.PinItem .RichContent-inner .RichText',
  '.PinItem-content .RichText',
  '.PinItem-content',
  '.Post-RichText',
  '.AnswerCard .RichContent-inner .RichText',
  '.AnswerCard .RichText',
  '.AnswerItem .RichContent .RichText',
  '.RichContent-inner .RichText',
  '.RichText',
] as const

// data-original is the full-size `_r` file; data-actualsrc/src are `_720w`/`_b`
// display thumbnails.
const IMAGE_SOURCE_ATTRS = ['data-original', 'data-actualsrc', 'data-src', 'src'] as const
const NOISE_SELECTORS = [
  'script',
  'style',
  'noscript',
  '.RichText-MCNLinkCardContainer',
  '.RichText-ADLinkCardContainer',
  '.GifPlayer-icon',
  '.ztext-gif-cover',
].join(',')

export function parseZhihuHtml(html: string, options: ParseZhihuHtmlOptions = {}): ZhihuParseResult {
  const pin = tryParseZhihuPin(html, options.sourceUrl ?? '')
  if (pin) return pin

  const $ = load(html)
  const container = selectContent($)
  const metadata = extractMetadata($, options.sourceUrl ?? '', container)
  if (!metadata.title) {
    throw new ZhihuToMarkdownError('TITLE_NOT_FOUND', 'could not extract Zhihu title', { url: options.sourceUrl })
  }

  if (!container) {
    if (isLoginWall(html)) {
      throw new ZhihuToMarkdownError('LOGIN_WALL', 'Zhihu content requires login', { url: options.sourceUrl })
    }
    throw new ZhihuToMarkdownError('CONTENT_NOT_FOUND', 'could not locate Zhihu content', { url: options.sourceUrl })
  }

  const imageUrls = normalizeContentImages($, container)
  container.find(NOISE_SELECTORS).remove()

  const contentHtml = (container.html() ?? '').trim()
  if (!contentHtml) {
    throw new ZhihuToMarkdownError('CONTENT_NOT_FOUND', 'extracted empty Zhihu content', { url: options.sourceUrl })
  }

  return { contentHtml, imageUrls, metadata }
}

function selectContent($: Query): Selection | null {
  for (const selector of CONTENT_SELECTORS) {
    const element = $(selector).first()
    if (element.length && element.text().trim()) return element
  }
  return null
}

function normalizeContentImages($: Query, container: Selection): string[] {
  const urls: string[] = []
  container.find('img').each((_, element) => {
    const $img = $(element)
    // Formula images are rendered back to TeX by the converter.
    if ($img.is('[eeimg]') || $img.closest('.ztext-math').length) return
    let resolved = ''
    for (const attr of IMAGE_SOURCE_ATTRS) {
      const value = ($img.attr(attr) ?? '').trim()
      if (value && !value.startsWith('data:')) {
        resolved = toHttps(value)
        break
      }
    }
    // A relative src (e.g. `../attachments/x.png` pasted from a note app) cannot be
    // fetched; it is dropped rather than failing the whole clip.
    if (resolved && !/^https:\/\//i.test(resolved)) resolved = ''
    if (!resolved || isDecorativeEmojiImage({ alt: $img.attr('alt'), className: $img.attr('class'), src: resolved })) {
      $img.remove()
      return
    }
    for (const attr of Object.keys($img.attr() ?? {})) {
      if (attr.startsWith('data-')) $img.removeAttr(attr)
    }
    $img.attr('src', resolved)
    urls.push(resolved)
  })
  return unique(urls)
}

function extractMetadata($: Query, sourceUrl: string, container: Selection | null): ZhihuMetadata {
  // Answer pages also carry the question's schema.org dates and other answers'
  // author blocks; read the item that owns the extracted content first.
  const item = container?.closest('.ContentItem, .Post-Main, article').first()
  const scope = item?.length ? item : null
  const title =
    normalizeText(readMeta($, 'og:title')) ||
    normalizeText($('h1.Post-Title').first().text()) ||
    normalizeText($('h1.QuestionHeader-title').first().text()) ||
    normalizeTitle($('title').first().text())
  const author =
    (scope ? normalizeText(scope.find('.AuthorInfo-name .UserLink-link').first().text()) : '') ||
    (scope ? normalizeText(scope.find('[itemprop="author"] meta[itemprop="name"]').first().attr('content')) : '') ||
    normalizeText($('.AuthorInfo-name .UserLink-link').first().text()) ||
    normalizeText($('.AuthorInfo-name').first().text()) ||
    normalizeText(readMeta($, 'og:author'))
  const publishTime =
    (scope ? normalizeText(scope.find('.ContentItem-time').first().text()) : '') ||
    (scope ? formatSchemaDate(scope.find('meta[itemprop="dateCreated"], meta[itemprop="datePublished"]').first().attr('content')) : '') ||
    normalizeText($('[data-tooltip][class*="ContentItem-time"]').first().text()) ||
    normalizeText($('.ContentItem-time span').first().text()) ||
    normalizeText($('.ContentItem-time').first().text()) ||
    // Answer pages without the visible time element still carry schema.org
    // metadata on the answer item.
    formatSchemaDate($('[itemprop="datePublished"]').first().attr('content')) ||
    formatSchemaDate($('[itemprop="dateCreated"]').first().attr('content'))

  return {
    author,
    publishTime: cleanZhihuPublishTime(publishTime),
    sourceUrl: sourceUrl ? cleanSourceUrl(sourceUrl) : sourceUrl,
    title,
  }
}

// "2025-11-20T03:12:44.000Z" -> "2025-11-20 11:12" (Asia/Shanghai, matching
// the "发布于 2025-11-20 11:12" text Zhihu shows).
function formatSchemaDate(value: string | undefined): string {
  const raw = value?.trim()
  if (!raw) return ''
  const date = new Date(raw)
  if (Number.isNaN(date.getTime())) return ''
  const shifted = new Date(date.getTime() + 8 * 60 * 60 * 1000)
  return shifted.toISOString().slice(0, 16).replace('T', ' ')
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

function toHttps(value: string): string {
  if (value.startsWith('//')) return `https:${value}`
  return value.replace(/^http:\/\//i, 'https://')
}

function normalizeTitle(value: string): string {
  return normalizeText(value).replace(/\s*-\s*知乎\s*$/u, '')
}

function normalizeText(value: string | null | undefined): string {
  return String(value ?? '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim()
}

function unique(values: string[]): string[] {
  return Array.from(new Set(values))
}

