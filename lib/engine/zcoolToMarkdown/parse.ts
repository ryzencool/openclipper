import { ZcoolToMarkdownError } from './errors.ts'
import type { ZcoolMediaRef, ZcoolMetadata, ZcoolParseResult } from './types.ts'

type JsonRecord = Record<string, unknown>
type EditorNode = {
  attrs?: JsonRecord
  content?: EditorNode[]
  marks?: Array<{ attrs?: JsonRecord; type?: string }>
  text?: string
  type?: string
}

type ParseZcoolHtmlOptions = {
  sourceUrl?: string
}

export function parseZcoolHtml(html: string, options: ParseZcoolHtmlOptions = {}): ZcoolParseResult {
  const sourceUrl = options.sourceUrl ?? ''
  const nextData = extractNextData(html)
  const pageProps = asRecord(asRecord(nextData.props).pageProps)
  const work = asRecord(pageProps.data)

  if (!work || Object.keys(work).length === 0) {
    throw new ZcoolToMarkdownError('CONTENT_NOT_FOUND', 'zcool page is missing content data', { url: sourceUrl })
  }

  if (isPasswordProtected(pageProps, work)) {
    throw new ZcoolToMarkdownError('PASSWORD_PROTECTED', 'zcool content is password protected', { url: sourceUrl })
  }

  const editor = parseEditorDoc(work.editorJson)
  const built = editor
    ? renderEditorDoc(editor)
    : renderFallbackWork(work)

  const media = uniqueMedia(built.media)
  const text = normalizeText(built.text)
  if (!text && media.length === 0) {
    throw new ZcoolToMarkdownError('CONTENT_NOT_FOUND', 'could not extract zcool content', { url: sourceUrl })
  }

  return {
    contentHtml: built.html,
    media,
    metadata: extractMetadata(work, pageProps, sourceUrl, text),
    text,
  }
}

function extractNextData(html: string): JsonRecord {
  const withId = html.match(/<script[^>]*id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i)
  const raw = withId?.[1]?.trim() || extractLooseNextData(html)
  if (!raw) {
    throw new ZcoolToMarkdownError('CONTENT_NOT_FOUND', 'zcool page is missing __NEXT_DATA__', {})
  }
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('__NEXT_DATA__ is not an object')
    }
    return parsed as JsonRecord
  } catch (error) {
    throw new ZcoolToMarkdownError(
      'CONTENT_NOT_FOUND',
      error instanceof Error ? error.message : 'failed to parse __NEXT_DATA__',
      {},
    )
  }
}

function extractLooseNextData(html: string): string {
  const match = html.match(/<script[^>]*>(\s*\{"props":\s*\{"pageProps"[\s\S]*?)\s*<\/script>/i)
  return match?.[1]?.trim() ?? ''
}

function isPasswordProtected(pageProps: JsonRecord, work: JsonRecord): boolean {
  const password = String(pageProps.password ?? work.password ?? '').trim()
  if (password) return true
  return work.locked === true || work.locked === 1 || work.locked === '1'
}

function parseEditorDoc(raw: unknown): EditorNode | null {
  if (typeof raw !== 'string' || !raw.trim()) return null
  try {
    const parsed = JSON.parse(raw) as unknown
    const root = asRecord(parsed)
    const doc = asRecord(root.doc)
    if (!Array.isArray(doc.content)) return null
    return { content: doc.content as EditorNode[], type: 'doc' }
  } catch {
    return null
  }
}

function renderEditorDoc(doc: EditorNode): { html: string; media: ZcoolMediaRef[]; text: string } {
  const media: ZcoolMediaRef[] = []
  const parts: string[] = []
  const textParts: string[] = []

  for (const node of doc.content ?? []) {
    const rendered = renderBlock(node, media)
    if (rendered.html) parts.push(rendered.html)
    if (rendered.text) textParts.push(rendered.text)
  }

  return {
    html: parts.join('\n'),
    media,
    text: textParts.join('\n'),
  }
}

function renderFallbackWork(work: JsonRecord): { html: string; media: ZcoolMediaRef[]; text: string } {
  const media: ZcoolMediaRef[] = []
  const parts: string[] = []
  const description = normalizeText(String(work.description ?? work.summary ?? work.memo ?? ''))
  if (description) {
    for (const paragraph of description.split(/\n+/)) {
      const line = normalizeText(paragraph)
      if (!line) continue
      parts.push(`<p>${escapeHtml(line)}</p>`)
    }
  }

  for (const video of collectVideoRecords(work)) {
    const url = pickVideoUrl(video)
    if (!url) continue
    media.push({ type: 'video', url })
    parts.push(`<video controls src="${escapeHtmlAttribute(url)}"></video>`)
  }

  for (const image of collectImageRecords(work)) {
    const url = pickImageUrl(image)
    if (!url) continue
    media.push({ type: 'image', url })
    const alt = normalizeText(String(image.alt ?? image.description ?? ''))
    parts.push(`<img src="${escapeHtmlAttribute(url)}" alt="${escapeHtmlAttribute(alt)}">`)
  }

  return { html: parts.join('\n'), media, text: description }
}

function renderBlock(node: EditorNode, media: ZcoolMediaRef[]): { html: string; text: string } {
  const type = node.type ?? ''

  if (type === 'video') {
    const url = pickVideoUrl(node.attrs ?? {})
    if (!url) return { html: '', text: '' }
    media.push({ type: 'video', url })
    return { html: `<video controls src="${escapeHtmlAttribute(url)}"></video>`, text: '' }
  }

  if (type === 'image' || type === 'seamlessImage') {
    const url = pickImageUrl(node.attrs ?? {})
    if (!url) return { html: '', text: '' }
    media.push({ type: 'image', url })
    const alt = normalizeText(String(node.attrs?.alt ?? node.attrs?.description ?? ''))
    return {
      html: `<p><img src="${escapeHtmlAttribute(url)}" alt="${escapeHtmlAttribute(alt)}"></p>`,
      text: '',
    }
  }

  if (type === 'imagediv' || type === 'imageGroup' || type === 'doc') {
    const parts: string[] = []
    const textParts: string[] = []
    for (const child of node.content ?? []) {
      const rendered = renderBlock(child, media)
      if (rendered.html) parts.push(rendered.html)
      if (rendered.text) textParts.push(rendered.text)
    }
    return { html: parts.join('\n'), text: textParts.join('\n') }
  }

  if (type === 'paragraph') {
    const inline = renderInline(node.content ?? [])
    if (!inline.text && !inline.html.includes('<img') && !inline.html.includes('<video')) {
      return { html: '', text: '' }
    }
    return { html: `<p>${inline.html || '<br>'}</p>`, text: inline.text }
  }

  if (type === 'heading' || type === 'header') {
    const level = clampHeadingLevel(node.attrs?.level)
    const inline = renderInline(node.content ?? [])
    if (!inline.text) return { html: '', text: '' }
    return { html: `<h${level}>${inline.html}</h${level}>`, text: inline.text }
  }

  if (type === 'blockquote' || type === 'block_quote') {
    const parts: string[] = []
    const textParts: string[] = []
    for (const child of node.content ?? []) {
      const rendered = renderBlock(child, media)
      if (rendered.html) parts.push(rendered.html)
      if (rendered.text) textParts.push(rendered.text)
    }
    if (!parts.length) return { html: '', text: '' }
    return { html: `<blockquote>${parts.join('')}</blockquote>`, text: textParts.join('\n') }
  }

  if (type === 'bulletList' || type === 'bullet_list' || type === 'orderedList' || type === 'ordered_list') {
    const tag = type === 'orderedList' || type === 'ordered_list' ? 'ol' : 'ul'
    const items: string[] = []
    const textParts: string[] = []
    for (const child of node.content ?? []) {
      const rendered = renderBlock(child, media)
      if (!rendered.html && !rendered.text) continue
      items.push(`<li>${rendered.html || escapeHtml(rendered.text)}</li>`)
      if (rendered.text) textParts.push(rendered.text)
    }
    if (!items.length) return { html: '', text: '' }
    return { html: `<${tag}>${items.join('')}</${tag}>`, text: textParts.join('\n') }
  }

  if (type === 'listItem' || type === 'list_item') {
    const parts: string[] = []
    const textParts: string[] = []
    for (const child of node.content ?? []) {
      const rendered = renderBlock(child, media)
      if (rendered.html) parts.push(rendered.html)
      if (rendered.text) textParts.push(rendered.text)
    }
    return { html: parts.join('') || escapeHtml(textParts.join(' ')), text: textParts.join('\n') }
  }

  if (type === 'hardBreak') return { html: '<br>', text: '\n' }

  // Unknown wrappers: descend so we do not drop nested images/text.
  if (node.content?.length) {
    const parts: string[] = []
    const textParts: string[] = []
    for (const child of node.content) {
      const rendered = renderBlock(child, media)
      if (rendered.html) parts.push(rendered.html)
      if (rendered.text) textParts.push(rendered.text)
    }
    return { html: parts.join('\n'), text: textParts.join('\n') }
  }

  return { html: '', text: '' }
}

function renderInline(nodes: EditorNode[]): { html: string; text: string } {
  let html = ''
  let text = ''
  for (const node of nodes) {
    const type = node.type ?? ''
    if (type === 'text') {
      const value = String(node.text ?? '')
      text += value
      html += applyMarks(escapeHtml(value), node.marks)
      continue
    }
    if (type === 'hardBreak') {
      text += '\n'
      html += '<br>'
      continue
    }
    if (type === 'link') {
      const href = String(node.attrs?.href ?? '').trim()
      const nested = renderInline(node.content ?? [])
      const label = normalizeText(String(node.attrs?.text ?? '')) || nested.text || href
      if (!href && !label) continue
      if (href) {
        html += `<a href="${escapeHtmlAttribute(href)}">${escapeHtml(label || href)}</a>`
        text += label || href
      } else {
        html += escapeHtml(label)
        text += label
      }
      continue
    }
    if (type === 'image' || type === 'seamlessImage') {
      // Rare inline image; still emit so turndown keeps it.
      const url = pickImageUrl(node.attrs ?? {})
      if (!url) continue
      const alt = normalizeText(String(node.attrs?.alt ?? ''))
      html += `<img src="${escapeHtmlAttribute(url)}" alt="${escapeHtmlAttribute(alt)}">`
      continue
    }
    if (node.content?.length) {
      const nested = renderInline(node.content)
      html += nested.html
      text += nested.text
    }
  }
  return { html, text }
}

function applyMarks(value: string, marks: EditorNode['marks']): string {
  let output = value
  for (const mark of marks ?? []) {
    const type = mark.type ?? ''
    if (type === 'bold' || type === 'strong') output = `<strong>${output}</strong>`
    else if (type === 'italic' || type === 'em') output = `<em>${output}</em>`
    else if (type === 'code') output = `<code>${output}</code>`
    else if (type === 'link') {
      const href = String(mark.attrs?.href ?? '').trim()
      if (href) output = `<a href="${escapeHtmlAttribute(href)}">${output}</a>`
    }
  }
  return output
}

function extractMetadata(
  work: JsonRecord,
  pageProps: JsonRecord,
  sourceUrl: string,
  text: string,
): ZcoolMetadata {
  const creator = asRecord(work.creatorObj)
  const jsonLdAuthor = asRecord(firstJsonLd(pageProps)).author
  const author =
    normalizeText(String(creator.username ?? '')) ||
    normalizeText(String(work.creatorName ?? '')) ||
    (typeof jsonLdAuthor === 'string'
      ? normalizeText(jsonLdAuthor)
      : normalizeText(String(asRecord(jsonLdAuthor).name ?? '')))

  const pageUrl = normalizeText(String(work.pageUrl ?? '')) || sourceUrl
  const kind = inferKind(pageUrl, sourceUrl)
  const title =
    normalizeTitle(String(work.title ?? '')) ||
    normalizeTitle(String(asRecord(pageProps.seo).title ?? '')) ||
    deriveTitleFromText(text) ||
    (kind === 'article' ? '站酷文章' : '站酷作品')

  return {
    author,
    category: pickCategory(work),
    publishTime: formatPublishTime(work.publishTime) || normalizeText(String(work.publishTimeStr ?? '')),
    sourceUrl: pageUrl,
    tags: pickTags(work),
    title,
  }
}

function collectImageRecords(work: JsonRecord): JsonRecord[] {
  const primary = asArray(work.productImages)
  const records = (primary.length ? primary : asArray(work.articleImages)).map((item) => asRecord(item))
  return records.sort((a, b) => Number(a.orderNo ?? 0) - Number(b.orderNo ?? 0))
}

function collectVideoRecords(work: JsonRecord): JsonRecord[] {
  const primary = asArray(work.productVideos)
  return (primary.length ? primary : asArray(work.articleVideos)).map((item) => asRecord(item))
}

function pickCategory(work: JsonRecord): string {
  const fromArticle = uniqueStrings([
    ...asStringList(work.articleCatesName),
    ...asStringList(work.articleSubcatesName),
  ])
  if (fromArticle.length) return fromArticle.join(' / ')
  return [normalizeText(String(work.cateName ?? '')), normalizeText(String(work.subcateName ?? ''))]
    .filter(Boolean)
    .join(' / ')
}

function pickTags(work: JsonRecord): string[] {
  return uniqueStrings(
    [...asArray(work.productTags), ...asArray(work.articleTags)]
      .map((tag) => normalizeText(String(tag ?? '')))
      .filter(Boolean),
  )
}

function inferKind(pageUrl: string, sourceUrl: string): 'article' | 'work' {
  const value = `${pageUrl} ${sourceUrl}`.toLowerCase()
  return value.includes('/article/') ? 'article' : 'work'
}

function asStringList(value: unknown): string[] {
  if (typeof value === 'string') {
    const text = normalizeText(value)
    return text ? [text] : []
  }
  return asArray(value)
    .map((item) => normalizeText(String(item ?? '')))
    .filter(Boolean)
}

function firstJsonLd(pageProps: JsonRecord): unknown {
  const seo = asRecord(pageProps.seo)
  const scripts = asArray(seo.jsonLdScripts)
  return scripts[0]
}

function pickImageUrl(attrs: JsonRecord): string {
  for (const key of ['urlBig', 'url', 'src', 'originSrc'] as const) {
    const value = normalizeMediaUrl(String(attrs[key] ?? ''))
    if (value && isLikelyImageUrl(value)) return value
  }
  return ''
}

function pickVideoUrl(attrs: JsonRecord): string {
  for (const key of ['url', 'src', 'originSrc'] as const) {
    const value = normalizeMediaUrl(String(attrs[key] ?? ''))
    if (value && isLikelyVideoUrl(value)) return value
  }
  return ''
}

function normalizeMediaUrl(raw: string): string {
  const value = raw.trim().replace(/\\u0026/gi, '&').replace(/&amp;/gi, '&')
  if (!value || value.startsWith('data:') || value.startsWith('blob:')) return ''
  try {
    const parsed = new URL(value)
    if (!(parsed.protocol === 'http:' || parsed.protocol === 'https:')) return ''
    return parsed.toString()
  } catch {
    return ''
  }
}

function isLikelyVideoUrl(url: string): boolean {
  const lower = url.toLowerCase()
  if (lower.includes('!vframe') || lower.includes('vframeoffset')) return false
  return (
    lower.includes('.mp4') ||
    lower.includes('.mov') ||
    lower.includes('.webm') ||
    lower.includes('.m3u8') ||
    lower.includes('video.zcool.cn')
  )
}

function isLikelyImageUrl(url: string): boolean {
  const lower = url.toLowerCase()
  if (isLikelyVideoUrl(url)) return false
  return (
    lower.includes('img.zcool.cn') ||
    /\.(?:png|jpe?g|gif|webp|bmp|avif)(?:[?#!]|$)/i.test(lower) ||
    lower.includes('x-oss-process=image')
  )
}

function formatPublishTime(raw: unknown): string {
  const ms = typeof raw === 'number' ? raw : Number(String(raw ?? '').trim())
  if (!Number.isFinite(ms) || ms <= 0) return ''
  const formatted = new Intl.DateTimeFormat('sv-SE', {
    day: '2-digit',
    hour: '2-digit',
    hour12: false,
    minute: '2-digit',
    month: '2-digit',
    second: '2-digit',
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
  }).format(new Date(ms))
  return formatted.replace('T', ' ')
}

function deriveTitleFromText(text: string): string {
  const line = text
    .split(/\n+/)
    .map((part) => normalizeText(part))
    .find(Boolean)
  if (!line) return ''
  return line.length > 80 ? `${line.slice(0, 80)}…` : line
}

function normalizeTitle(value: string): string {
  return normalizeText(value)
    .replace(/\s*[|_].*站酷.*$/u, '')
    .replace(/\s*-\s*站酷ZCOOL\s*$/iu, '')
    .trim()
}

function normalizeText(value: string): string {
  return String(value ?? '')
    .replace(/\u00a0/g, ' ')
    .replace(/&#10;/gi, '\n')
    .replace(/\s+/g, ' ')
    .trim()
}

function uniqueMedia(media: ZcoolMediaRef[]): ZcoolMediaRef[] {
  const seen = new Set<string>()
  const output: ZcoolMediaRef[] = []
  for (const item of media) {
    const url = item.url.trim()
    const key = `${item.type}:${url}`
    if (!url || seen.has(key)) continue
    seen.add(key)
    output.push({ type: item.type, url })
  }
  return output
}

function uniqueStrings(values: string[]): string[] {
  return Array.from(new Set(values))
}

function asRecord(value: unknown): JsonRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return value as JsonRecord
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function clampHeadingLevel(raw: unknown): number {
  const level = Number(raw ?? 2)
  if (!Number.isFinite(level)) return 2
  return Math.min(6, Math.max(1, Math.trunc(level)))
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function escapeHtmlAttribute(value: string): string {
  return escapeHtml(value).replace(/'/g, '&#39;')
}
