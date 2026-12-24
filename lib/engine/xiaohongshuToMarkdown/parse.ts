import { load, type Query, type Selection } from '../../dom.ts'

import { isDecorativeEmojiImage } from '../contentImagePolicy.ts'
import { XiaohongshuToMarkdownError } from './errors.ts'
import { xiaohongshuNonNotePageKind } from './url.ts'
import type { XiaohongshuMediaRef, XiaohongshuMetadata, XiaohongshuParseResult } from './types.ts'

type JsonRecord = Record<string, unknown>

type StateAudioRef = {
  durationSeconds?: number
  url: string
}

type StateNoteData = {
  audios: StateAudioRef[]
  author: string
  description: string
  images: string[]
  publishTime: string
  title: string
  videoCandidates: string[]
  videos: string[]
}

type ParseXiaohongshuHtmlOptions = {
  sourceUrl?: string
}

const NOISE_SELECTORS = [
  'script',
  'style',
  '#detail-title',
  '#comments',
  '.comments-el',
  '.interactions',
  '.engage-bar',
  '.engage-bar-container',
  '.author',
  '.author-container',
  '.tips-el',
  '.comment-item',
  '.reply-container',
  '.show-more',
].join(',')

export function parseXiaohongshuHtml(
  html: string,
  options: ParseXiaohongshuHtmlOptions = {},
): XiaohongshuParseResult {
  if (isLoginWall(html, options.sourceUrl ?? '')) {
    throw new XiaohongshuToMarkdownError('LOGIN_WALL', 'Xiaohongshu redirected to login wall', {
      url: options.sourceUrl,
    })
  }

  const nonNote = xiaohongshuNonNotePageKind(options.sourceUrl ?? '')
  if (nonNote) {
    throw new XiaohongshuToMarkdownError('UNSUPPORTED_CONTENT_TYPE', `xiaohongshu link opens a ${nonNote}, not a single note`, {
      url: options.sourceUrl,
    })
  }

  const $ = load(html)
  const stateNote = extractStateNoteData(html)
  const content = selectContent($)
  const domHasBody = content.length > 0
  const contentHtml = domHasBody ? cleanContentHtml($, content) : buildParagraphHtml(stateNote.description)
  const text = domHasBody ? extractContentText($, content) : stateNote.description
  const normalizedText = normalizeText(text)

  const metadata = extractMetadata($, {
    sourceUrl: options.sourceUrl ?? '',
    stateNote,
    text: normalizedText,
  })
  const media = extractMedia($, html, stateNote)

  // A valid note needs *some* content — body text OR media. Image-only 图集
  // notes (title + pictures, empty desc) are common on Xiaohongshu and must not
  // be rejected; their title is preserved via metadata and pictures via media.
  if (!normalizedText && media.length === 0) {
    throw new XiaohongshuToMarkdownError('CONTENT_NOT_FOUND', 'could not extract Xiaohongshu note content', {
      url: options.sourceUrl,
    })
  }

  return {
    contentHtml,
    media,
    metadata,
    text: normalizedText,
  }
}

/** True when SSR/DOM HTML has extractable note text or media (not a WAF shell). */
export function hasParseableXiaohongshuNote(html: string, sourceUrl = ''): boolean {
  try {
    const parsed = parseXiaohongshuHtml(html, { sourceUrl })
    return Boolean(parsed.text || parsed.media.length > 0)
  } catch {
    return false
  }
}

function selectContent($: Query): Selection {
  const primary = $('#detail-desc').first()
  if (primary.length) return primary
  return $('.note-content').first()
}

function cleanContentHtml($: Query, content: Selection): string {
  const clone = content.clone()
  clone.find(NOISE_SELECTORS).remove()
  clone.find('img').each((_, element) => {
    if (isDecorativeHtmlImage($, element)) $(element).remove()
  })
  clone.find('br').replaceWith('<br>')
  return $.html(clone).trim()
}

function extractContentText($: Query, content: Selection): string {
  const noteTextParts = content
    .find('.note-text')
    .toArray()
    .map((node) => $(node).text().trim())
    .filter(Boolean)
  if (noteTextParts.length) return noteTextParts.join('\n')
  return content.text()
}

function extractMetadata(
  $: Query,
  input: {
    sourceUrl: string
    stateNote: StateNoteData
    text: string
  },
): XiaohongshuMetadata {
  const domTitle = normalizeTitle($('#detail-title').first().text())
  const stateTitle = normalizeTitle(input.stateNote.title)
  const textTitle = deriveTitleFromText(input.text)
  const ogTitle = normalizeTitle($('meta[property="og:title"], meta[name="og:title"]').first().attr('content') ?? '')
  const docTitle = normalizeTitle($('title').first().text())
  const author =
    normalizeText(input.stateNote.author) ||
    normalizeText($('.author .name, .user-name, .nickname').first().text()) ||
    normalizeText($('meta[name="author"]').first().attr('content') ?? '')

  return {
    author,
    publishTime: input.stateNote.publishTime || normalizeText($('.date').first().text()),
    sourceUrl: input.sourceUrl,
    title: domTitle || stateTitle || textTitle || ogTitle || docTitle || '小红书笔记',
  }
}

function extractMedia($: Query, html: string, stateNote: StateNoteData): XiaohongshuMediaRef[] {
  const imageUrls = normalizeMediaUrls([
    ...extractDomImages($),
    ...extractMetaValues($, 'og:image'),
    ...stateNote.images,
    ...extractRawImageUrls(html),
  ])
  const videoUrls = normalizeMediaUrls([
    ...extractDomVideos($),
    ...extractMetaValues($, 'og:video'),
    ...stateNote.videos,
  ])
  const audios = uniqueAudioRefs([
    ...stateNote.audios,
    ...extractDomAudios($),
    ...extractMetaValues($, 'og:audio').map((url) => ({ url })),
  ])

  return [
    ...imageUrls.map((url) => ({ type: 'image' as const, url })),
    ...videoUrls.map((url) => ({ type: 'video' as const, url })),
    ...audios.map((audio) => ({
      type: 'audio' as const,
      url: audio.url,
      ...(audio.durationSeconds ? { durationSeconds: audio.durationSeconds } : {}),
    })),
  ]
}

function extractDomImages($: Query): string[] {
  const urls: string[] = []
  $('.media-container img, [class*="media"] img').each((_, element) => {
    if (isDecorativeHtmlImage($, element)) return
    const src = $(element).attr('src') || $(element).attr('data-src')
    if (src) urls.push(src)
  })
  $('[style*="background-image"]').each((_, element) => {
    const style = $(element).attr('style') ?? ''
    for (const match of style.matchAll(/background-image\s*:\s*url\(([^)]+)\)/gi)) {
      if (match[1]) urls.push(match[1].replace(/^['"]|['"]$/g, ''))
    }
  })
  return urls
}

function isDecorativeHtmlImage($: Query, element: Parameters<Query>[0]): boolean {
  const image = $(element)
  const size = readImageSize(image)
  return isDecorativeEmojiImage({
    alt: image.attr('alt'),
    className: image.attr('class'),
    height: size.height,
    role: image.attr('role'),
    src: image.attr('src') || image.attr('data-src'),
    title: image.attr('title'),
    width: size.width,
  })
}

function extractDomVideos($: Query): string[] {
  const urls: string[] = []
  $('.media-container video, .media-container source, video, source').each((_, element) => {
    const src = $(element).attr('src')
    if (src) urls.push(src)
  })
  return urls
}

function extractDomAudios($: Query): StateAudioRef[] {
  const urls: string[] = []
  $('audio, audio source').each((_, element) => {
    const src = $(element).attr('src')
    if (src) urls.push(src)
  })
  return uniqueAudioRefs(urls.map((url) => ({ url })))
}

function extractMetaValues($: Query, key: string): string[] {
  return $(`meta[property="${key}"], meta[name="${key}"]`)
    .toArray()
    .flatMap((element) => {
      const value = $(element).attr('content')?.trim()
      return value ? [value] : []
    })
}

function extractRawImageUrls(html: string): string[] {
  return [
    ...Array.from(html.matchAll(/"urlDefault"\s*:\s*"([^"]+)"/gi), (match) => decodeEscapedUrl(match[1] ?? '')),
    ...Array.from(html.matchAll(/"urlPre"\s*:\s*"([^"]+)"/gi), (match) => decodeEscapedUrl(match[1] ?? '')),
  ]
}

function extractStateNoteData(html: string): StateNoteData {
  const stateRoot = extractStateRoot(html)
  const note = extractPrimaryNoteFromState(stateRoot)
  return {
    audios: uniqueAudioRefs(collectStateAudios(note)),
    author: readStateAuthor(note),
    description: normalizeText(getString(note?.desc) || getString(note?.description)),
    images: collectStateImages(note),
    publishTime: readStatePublishTime(note),
    title: normalizeTitle(getString(note?.title) || getString(note?.displayTitle)),
    videoCandidates: collectStateVideoCandidates(note),
    videos: collectStateVideos(note),
  }
}

function extractStateRoot(html: string): JsonRecord | null {
  for (const globalName of ['window.__INITIAL_STATE__', '__INITIAL_STATE__']) {
    const assignmentIndex = html.indexOf(globalName)
    if (assignmentIndex < 0) continue
    const jsonStart = html.indexOf('{', assignmentIndex)
    if (jsonStart < 0) continue
    const jsonText = sliceBalancedJson(html, jsonStart)
    if (!jsonText) continue
    try {
      const parsed: unknown = JSON.parse(sanitizeStateJson(jsonText))
      if (isRecord(parsed)) return parsed
    } catch {
      // Ignore malformed embedded state and fall back to DOM parsing.
    }
  }
  return null
}

// Xiaohongshu's SSR `window.__INITIAL_STATE__` is a JS object literal, not
// strict JSON: it embeds bare `undefined` (and occasionally NaN / Infinity) as
// values, which `JSON.parse` rejects — dropping the whole note's state. Replace
// those non-JSON literals with null, but only in value position (immediately
// after ':' '[' or ',' and before a closing delimiter) so quoted strings that
// merely contain the word are never touched.
function sanitizeStateJson(jsonText: string): string {
  return jsonText.replace(
    /([:,[])(\s*)(?:-?Infinity|NaN|undefined)(?=\s*[,\]}])/g,
    '$1$2null',
  )
}

function sliceBalancedJson(text: string, startIndex: number): string | null {
  let depth = 0
  let quote: '"' | "'" | '' = ''
  let escaped = false

  for (let index = startIndex; index < text.length; index += 1) {
    const char = text[index]
    if (quote) {
      if (escaped) {
        escaped = false
      } else if (char === '\\') {
        escaped = true
      } else if (char === quote) {
        quote = ''
      }
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      continue
    }
    if (char === '{') depth += 1
    if (char === '}') {
      depth -= 1
      if (depth === 0) return text.slice(startIndex, index + 1)
    }
  }
  return null
}

function extractPrimaryNoteFromState(stateRoot: JsonRecord | null): JsonRecord | null {
  const fromLegacyStore = extractNoteFromLegacyStore(getNestedRecord(stateRoot, ['note']))
  if (fromLegacyStore) return fromLegacyStore

  const fromNoteData = getNestedRecord(stateRoot, ['noteData', 'data', 'noteData'])
  if (fromNoteData && isUsableNoteRecord(fromNoteData)) return fromNoteData

  const preload = getNestedRecord(stateRoot, ['noteData', 'normalNotePreloadData'])
  if (preload && isUsableNoteRecord(preload)) return preload
  return null
}

function extractNoteFromLegacyStore(noteStore: JsonRecord | null): JsonRecord | null {
  if (!noteStore) return null

  const currentNoteId = getString(noteStore.currentNoteId) || getString(noteStore.firstNoteId)
  const detailMap = getNestedRecord(noteStore, ['noteDetailMap'])
  if (detailMap && currentNoteId) {
    const note = getNestedRecord(getNestedRecord(detailMap, [currentNoteId]), ['note'])
    if (note) return note
  }
  if (detailMap) {
    for (const entry of Object.values(detailMap)) {
      const note = getNestedRecord(isRecord(entry) ? entry : null, ['note'])
      if (note) return note
    }
  }
  return getNestedRecord(noteStore, ['note'])
}

function isUsableNoteRecord(note: JsonRecord): boolean {
  return Boolean(
    getString(note.title) ||
      getString(note.displayTitle) ||
      getString(note.desc) ||
      getString(note.description) ||
      (Array.isArray(note.imageList) && note.imageList.length > 0) ||
      (Array.isArray(note.imagesList) && note.imagesList.length > 0) ||
      isRecord(note.audioInfo) ||
      isRecord(note.video) ||
      /^(?:audio|podcast)$/i.test(getString(note.type)),
  )
}

function collectStateImages(note: JsonRecord | null): string[] {
  const imageList = Array.isArray(note?.imageList)
    ? note.imageList
    : Array.isArray(note?.imagesList)
      ? note.imagesList
      : []
  const urls: string[] = []
  for (const image of imageList) {
    if (!isRecord(image)) continue
    const picked = pickBestStateImage(image)
    if (isDecorativeEmojiImage({ ...readStateImageSize(image), src: picked })) continue
    if (picked) urls.push(picked)
  }
  return normalizeMediaUrls(urls)
}

function pickBestStateImage(image: JsonRecord): string {
  const webUrls: string[] = []
  const infoList = Array.isArray(image.infoList) ? image.infoList : []
  for (const info of infoList) {
    if (!isRecord(info)) continue
    if (/dft|h5_dtl/i.test(getString(info.imageScene))) {
      webUrls.push(decodeEscapedUrl(getString(info.url)))
    }
  }
  webUrls.push(decodeEscapedUrl(getString(image.urlDefault)))
  webUrls.push(decodeEscapedUrl(getString(image.url)))
  webUrls.push(decodeEscapedUrl(getString(image.urlPre)))

  const fileId =
    getString(image.fileId).trim() ||
    getString(image.traceId).trim() ||
    webUrls.map(extractXiaohongshuFileId).find(Boolean) ||
    ''
  const originalUrl = buildXiaohongshuOriginalImageUrl(fileId)
  return normalizeMediaUrls(originalUrl ? [originalUrl, ...webUrls] : webUrls)[0] ?? ''
}

function extractXiaohongshuFileId(rawUrl: string): string {
  try {
    const parsed = new URL(toHttps(decodeEscapedUrl(rawUrl)))
    const path = decodeURIComponent(parsed.pathname)
    const prefixed = path.match(/((?:oss-ae\/notes|notes_uhdr)\/[^/!]+)/i)?.[1]
    if (prefixed) return prefixed
    const last = path.split('/').filter(Boolean).at(-1)?.split('!')[0] ?? ''
    if (/^1040g[a-z0-9]+$/i.test(last)) return last
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(last)) return last
    return ''
  } catch {
    return ''
  }
}

function buildXiaohongshuOriginalImageUrl(fileId: string): string {
  const id = fileId.replace(/^\/+/, '').trim()
  if (!id) return ''
  return `https://ci.xiaohongshu.com/${id}?imageView2/2/format/jpg`
}

function collectStateVideos(note: JsonRecord | null): string[] {
  const stream = getNestedRecord(note, ['video', 'media', 'stream'])
  if (!stream) return []

  const urls: string[] = []
  for (const codecStreams of Object.values(stream)) {
    if (!Array.isArray(codecStreams)) continue
    for (const streamItem of codecStreams) {
      if (!isRecord(streamItem)) continue
      urls.push(decodeEscapedUrl(getString(streamItem.masterUrl)))
      const backupUrls = Array.isArray(streamItem.backupUrls) ? streamItem.backupUrls : []
      for (const backupUrl of backupUrls) {
        if (typeof backupUrl === 'string') urls.push(decodeEscapedUrl(backupUrl))
      }
    }
  }
  return normalizeMediaUrls(urls).slice(0, 1)
}

// Every playable source for the note video, without the cross-host dedupe that
// normalizeMediaUrls applies (backupUrls share the master's file name, so they
// would collapse into one entry). Order: the first stream's master + backups (the
// same file the primary URL points at), then the other streams smallest first.
function collectStateVideoCandidates(note: JsonRecord | null): string[] {
  const stream = getNestedRecord(note, ['video', 'media', 'stream'])
  if (!stream) return []

  const streams: Array<{ size: number; urls: string[] }> = []
  for (const codecStreams of Object.values(stream)) {
    if (!Array.isArray(codecStreams)) continue
    for (const streamItem of codecStreams) {
      if (!isRecord(streamItem)) continue
      const backupUrls = Array.isArray(streamItem.backupUrls) ? streamItem.backupUrls : []
      const urls = [getString(streamItem.masterUrl), ...backupUrls.filter((value): value is string => typeof value === 'string')]
      const size = typeof streamItem.size === 'number' && streamItem.size > 0 ? streamItem.size : Number.POSITIVE_INFINITY
      streams.push({ size, urls })
    }
  }
  const [first, ...rest] = streams
  rest.sort((a, b) => a.size - b.size)
  return uniqueExactUrls([...(first?.urls ?? []), ...rest.flatMap((item) => item.urls)])
}

function uniqueExactUrls(urls: string[]): string[] {
  const seen = new Set<string>()
  const output: string[] = []
  for (const raw of urls) {
    const url = toHttps(decodeEscapedUrl(raw.trim()))
    if (!/^https:\/\//i.test(url) || seen.has(url)) continue
    seen.add(url)
    output.push(url)
  }
  return output
}

function collectStateAudios(note: JsonRecord | null): StateAudioRef[] {
  if (!note) return []
  return uniqueAudioRefs([
    ...collectAudioFromInfo(note.audioInfo),
    ...collectAudioFromInfo(note.audio),
  ])
}

function collectAudioFromInfo(value: unknown): StateAudioRef[] {
  if (typeof value === 'string') {
    const url = normalizeAudioUrl(value)
    return url ? [{ url }] : []
  }
  if (!isRecord(value)) return []

  const playInfo = getNestedRecord(value, ['playInfo']) ?? getNestedRecord(value, ['play_info'])
  const durationSeconds =
    readDurationSeconds(value) ?? (playInfo ? readDurationSeconds(playInfo) : undefined)
  const urls = [
    getString(playInfo?.url),
    getString(playInfo?.masterUrl),
    getString(value.url),
    getString(value.audioUrl),
    getString(value.masterUrl),
    ...(Array.isArray(playInfo?.backupUrls) ? playInfo.backupUrls : []),
    ...(Array.isArray(value.backupUrls) ? value.backupUrls : []),
  ]

  return uniqueAudioRefs(
    urls.flatMap((raw) => {
      const url = normalizeAudioUrl(typeof raw === 'string' ? raw : '')
      return url ? [{ url, ...(durationSeconds ? { durationSeconds } : {}) }] : []
    }),
  )
}

function uniqueAudioRefs(audios: StateAudioRef[]): StateAudioRef[] {
  const urls = normalizeMediaUrls(audios.map((item) => item.url))
  const durationByUrl = new Map<string, number>()
  for (const audio of audios) {
    const url = normalizeMediaUrls([audio.url])[0]
    if (!url || !audio.durationSeconds) continue
    durationByUrl.set(url, audio.durationSeconds)
  }
  return urls.slice(0, 1).map((url) => {
    const durationSeconds = durationByUrl.get(url)
    return durationSeconds ? { durationSeconds, url } : { url }
  })
}

function normalizeAudioUrl(rawUrl: string): string {
  const url = toHttps(decodeEscapedUrl(rawUrl.trim()))
  if (!url || url.startsWith('data:') || url.startsWith('blob:')) return ''
  return url
}

function readDurationSeconds(record: JsonRecord): number | undefined {
  const raw = Number(
    getString(record.durationSeconds) || getString(record.duration) || getString(record.durationMs),
  )
  if (!Number.isFinite(raw) || raw <= 0) return undefined
  return raw >= 1000 ? Math.floor(raw / 1000) : Math.floor(raw)
}

function readStateAuthor(note: JsonRecord | null): string {
  const user = getNestedRecord(note, ['user'])
  return normalizeText(
    getString(user?.nickname) ||
      getString(user?.nickName) ||
      getString(note?.nickname) ||
      getString(note?.nickName),
  )
}

function readStatePublishTime(note: JsonRecord | null): string {
  const timestamp = Number(getString(note?.time) || getString(note?.lastUpdateTime))
  if (!Number.isFinite(timestamp) || timestamp <= 0) return ''
  const millis = timestamp > 10_000_000_000 ? timestamp : timestamp * 1000
  return new Date(millis + 8 * 60 * 60 * 1000).toISOString().slice(0, 19).replace('T', ' ')
}

function readImageSize(image: Selection): { height?: number; width?: number } {
  const style = image.attr('style') ?? ''
  const width = readPositiveNumber(image.attr('width')) ?? readStyleDimension(style, 'width')
  const height = readPositiveNumber(image.attr('height')) ?? readStyleDimension(style, 'height')
  return {
    ...(height ? { height } : {}),
    ...(width ? { width } : {}),
  }
}

function readStateImageSize(image: JsonRecord): { height?: number; width?: number } {
  const width =
    readPositiveNumber(getString(image.width)) ??
    readPositiveNumber(getString(image.originalWidth)) ??
    readPositiveNumber(getString(image.imageWidth))
  const height =
    readPositiveNumber(getString(image.height)) ??
    readPositiveNumber(getString(image.originalHeight)) ??
    readPositiveNumber(getString(image.imageHeight))
  return {
    ...(height ? { height } : {}),
    ...(width ? { width } : {}),
  }
}

function readStyleDimension(style: string, name: 'height' | 'width'): number | undefined {
  return readPositiveNumber(style.match(new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;]+)`, 'i'))?.[1])
}

function readPositiveNumber(value: string | undefined): number | undefined {
  const matched = String(value ?? '').match(/(\d+(?:\.\d+)?)/)?.[1]
  const parsed = Number(matched)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined
}

// Xiaohongshu's share page injects a branded "小红书" cover card served from its
// front-end platform static bucket (picasso-static.../fe-platform/…). It is UI
// chrome, never note content, so drop it before it reaches the media list.
function isXiaohongshuBrandingImage(url: string): boolean {
  try {
    const parsed = new URL(url)
    return (
      parsed.hostname === 'picasso-static.xiaohongshu.com' &&
      parsed.pathname.startsWith('/fe-platform/')
    )
  } catch {
    return false
  }
}

// Some share pages carry a placeholder like
// `https://ci.xiaohongshu.com/?imageMogr2/.../crop/450x300/...` with no image
// key in the path. It never resolves to an image, so downloading it always
// fails and the clip kept a broken remote link.
function isXiaohongshuKeylessImage(url: string): boolean {
  try {
    const parsed = new URL(url)
    return /(^|\.)(xiaohongshu\.com|xhscdn\.com)$/i.test(parsed.hostname) && /^\/*$/.test(parsed.pathname)
  } catch {
    return false
  }
}

function normalizeMediaUrls(urls: Array<string | null | undefined>): string[] {
  const bestByKey = new Map<string, string>()
  for (const rawUrl of urls) {
    const url = toHttps(unwrapXiaohongshuCiUrl(decodeEscapedUrl(String(rawUrl ?? '').trim())))
    if (!url || url.startsWith('data:') || url.startsWith('blob:')) continue
    if (isDecorativeEmojiImage({ src: url })) continue
    if (isXiaohongshuBrandingImage(url)) continue
    if (isXiaohongshuKeylessImage(url)) continue
    const key = getMediaDedupKey(url)
    const existing = bestByKey.get(key)
    if (!existing || rankMediaVariant(url) > rankMediaVariant(existing)) bestByKey.set(key, url)
  }
  return Array.from(bestByKey.values())
}

function unwrapXiaohongshuCiUrl(value: string): string {
  try {
    const parsed = new URL(value)
    if (parsed.hostname !== 'ci.xiaohongshu.com') return value

    const embeddedUrl = parsed.pathname.slice(1)
    if (/^https?:\/\//i.test(embeddedUrl)) return embeddedUrl

    const decodedUrl = decodeURIComponent(embeddedUrl)
    return /^https?:\/\//i.test(decodedUrl) ? decodedUrl : value
  } catch {
    return value
  }
}

function getMediaDedupKey(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl)
    const lastSegment = parsed.pathname.split('/').filter(Boolean).at(-1) ?? ''
    const stableId = lastSegment.split('!')[0]
    if (
      stableId &&
      (/(^|\.)xhscdn\.com$/i.test(parsed.hostname) || /^ci\.xiaohongshu\.com$/i.test(parsed.hostname))
    ) {
      return `xhs:${stableId}`
    }
    return `${parsed.origin}${parsed.pathname}`
  } catch {
    return rawUrl.split('?')[0]?.split('#')[0]?.split('!')[0] ?? rawUrl
  }
}

function rankMediaVariant(url: string): number {
  if (isXiaohongshuOriginalImageUrl(url)) return 200
  if (/!nd_dft(?:_|\b)/i.test(url)) return 100
  if (/[?&](?:sign|t)=/i.test(url)) return 80
  if (!/![^/?#]*$/.test(url)) return 60
  if (/!h5_1080/i.test(url)) return 15
  if (/!nd_prv(?:_|\b)/i.test(url)) return 10
  return 30
}

function isXiaohongshuOriginalImageUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    if (parsed.hostname !== 'ci.xiaohongshu.com') return false
    if (parsed.pathname.startsWith('/http')) return false
    return /(?:^|[?&])imageView2\/2\/format\/jpg(?:&|$)/i.test(parsed.search.replace(/^\?/, ''))
  } catch {
    return false
  }
}

function isLoginWall(html: string, url: string): boolean {
  if (/\/login(?:\b|\/|\?)/i.test(url)) return true
  return /\/login\?redirectPath=/i.test(html) || /<title>\s*登录\s*-\s*小红书\s*<\/title>/i.test(html)
}

function buildParagraphHtml(text: string): string {
  const body = normalizeText(text)
  if (!body) return ''
  return `<p>${escapeHtml(body).replace(/\n+/g, '<br>')}</p>`
}

function deriveTitleFromText(text: string): string {
  const firstLine = text.split(/\n+/).map((line) => line.trim()).find(Boolean) ?? ''
  return truncateTitle(firstLine)
}

function normalizeTitle(value: string): string {
  const cleaned = normalizeText(value).replace(/\s*-\s*小红书\s*$/u, '')
  return truncateTitle(cleaned)
}

function truncateTitle(value: string): string {
  const normalized = value.trim()
  return normalized.length > 80 ? `${normalized.slice(0, 77)}...` : normalized
}

function normalizeText(value: string | null | undefined): string {
  return String(value ?? '').replace(/\u00a0/g, ' ').replace(/[ \t]+\n/g, '\n').replace(/[ \t]{2,}/g, ' ').trim()
}

function toHttps(value: string): string {
  if (value.startsWith('//')) return `https:${value}`
  return value.replace(/^http:\/\//i, 'https://')
}

function decodeEscapedUrl(rawUrl: string): string {
  return rawUrl.replace(/\\\//g, '/').replace(/\\u([0-9a-fA-F]{4})/g, (_match, hex: string) => {
    try {
      return String.fromCodePoint(Number.parseInt(hex, 16))
    } catch {
      return _match
    }
  })
}

function getNestedRecord(root: JsonRecord | null | undefined, path: string[]): JsonRecord | null {
  let current: unknown = root
  for (const key of path) {
    if (!isRecord(current)) return null
    current = current[key]
  }
  return isRecord(current) ? current : null
}

function getString(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value) : ''
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}
