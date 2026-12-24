import TurndownService from 'turndown'
import { gfm } from 'turndown-plugin-gfm'

import { escapeMarkdownDestination, escapeMarkdownLinkText } from '../markdownImageRefs.ts'
import { formatBeijingDateTime } from '../clipFooter.ts'

import { BilibiliToMarkdownError } from './errors.ts'

/** A Bilibili 图文 / 动态 / 专栏 ready for Markdown. Images stay remote (original quality) until rehosted. */
export type BilibiliPost = {
  author: string
  bodyMarkdown: string
  kind: 'article' | 'dynamic'
  publishTime: string
  sourceUrl: string
  title: string
}

type BilibiliDynamicResolution =
  | { post: BilibiliPost; type: 'post' }
  | { articleId: string; type: 'article' }
  | { type: 'video' }

type Json = Record<string, unknown>

const TITLE_MAX_CHARS = 80
const FALLBACK_TITLE = 'Bilibili 动态'
// Dynamic types whose content is a video.
const VIDEO_DYNAMIC_TYPES = new Set(['DYNAMIC_TYPE_AV', 'DYNAMIC_TYPE_PGC', 'DYNAMIC_TYPE_UGC_SEASON'])

/** Highest-quality original: https, no `@…` resize/format suffix. */
function normalizeBilibiliImageUrl(raw: string): string {
  let url = String(raw ?? '').trim()
  if (!url) return ''
  if (url.startsWith('//')) url = `https:${url}`
  url = url.replace(/^http:\/\//i, 'https://')
  return url.replace(/(\.(?:jpe?g|png|gif|webp|avif|bmp))@[^/?#]*$/i, '$1')
}

// ---------------------------------------------------------------- dynamics

/** Decide what a dynamic-detail item is and, for 图文 / 文字 / 转发, render it. */
export function interpretBilibiliDynamic(item: Json): BilibiliDynamicResolution {
  const type = str(item.type)
  if (VIDEO_DYNAMIC_TYPES.has(type)) return { type: 'video' }
  if (type === 'DYNAMIC_TYPE_ARTICLE') {
    const articleId = str(obj(item.basic).rid_str) || articleIdFromUrl(str(obj(majorOf(item).opus).jump_url))
    if (articleId) return { articleId, type: 'article' }
  }

  const id = str(item.id_str)
  const author = obj(obj(item.modules).module_author)
  const isForward = type === 'DYNAMIC_TYPE_FORWARD' && item.orig && typeof item.orig === 'object'
  const own = renderDynamicContent(item)
  const blocks = [own.markdown]
  if (isForward) blocks.push(renderQuotedOriginal(item.orig as Json))

  const opusTitle = str(obj(majorOf(item).opus).title).trim()
  const fallbackText = isForward ? renderDynamicContent(item.orig as Json).plainText : ''
  return {
    post: {
      author: str(author.name),
      bodyMarkdown: blocks.filter(Boolean).join('\n\n'),
      kind: 'dynamic',
      publishTime: formatTimestamp(author.pub_ts),
      sourceUrl: `https://www.bilibili.com/opus/${id}`,
      title: opusTitle || titleFromText(own.plainText) || titleFromText(fallbackText) || FALLBACK_TITLE,
    },
    type: 'post',
  }
}

type RenderedContent = { markdown: string; plainText: string }

function renderDynamicContent(item: Json): RenderedContent {
  const dynamic = obj(obj(item.modules).module_dynamic)
  const major = obj(dynamic.major)
  const opus = obj(major.opus)
  const images: string[] = []

  const nodes = arr(obj(opus.summary).rich_text_nodes).length > 0
    ? arr(obj(opus.summary).rich_text_nodes)
    : arr(obj(dynamic.desc).rich_text_nodes)
  const text = renderRichNodes(nodes, images)
  const plainText = nodes
    .map((node) => (str(obj(node).type) === 'RICH_TEXT_NODE_TYPE_EMOJI' ? '' : str(obj(node).text)))
    .join('')

  for (const pic of arr(opus.pics)) images.push(str(obj(pic).url))
  // Legacy draw major (without the opus style).
  for (const pic of arr(obj(major.draw).items)) images.push(str(obj(pic).src))

  const blocks = [cleanText(text)]
  if (str(major.type) === 'MAJOR_TYPE_NONE') blocks.push(cleanText(str(obj(major.none).tips)))
  // A non-opus major (video / live / music …) inside a forwarded original: title link.
  if (!major.opus && str(major.type) !== 'MAJOR_TYPE_NONE') blocks.push(renderMajorLink(major))
  blocks.push(...uniqueImages(images).map(imageLine))
  blocks.push(renderAdditional(obj(dynamic.additional)))
  return { markdown: blocks.filter(Boolean).join('\n\n'), plainText }
}

function renderQuotedOriginal(orig: Json): string {
  const author = obj(obj(orig.modules).module_author)
  const name = str(author.name)
  const mid = str(author.mid)
  const origType = str(orig.type)
  const link = originalLink(orig)

  let content: string
  if (origType === 'DYNAMIC_TYPE_NONE') {
    content = cleanText(str(obj(obj(obj(obj(orig.modules).module_dynamic).major).none).tips)) || '原动态已失效'
  } else {
    content = renderDynamicContent(orig).markdown
  }
  const head = name ? (mid ? `[@${escapeMarkdownLinkText(name)}](https://space.bilibili.com/${mid})` : `@${name}`) : ''
  const blocks = [head, content, link ? `[原动态](${escapeMarkdownDestination(link)})` : ''].filter(Boolean)
  return blocks
    .join('\n\n')
    .split('\n')
    .map((line) => (line ? `> ${line}` : '>'))
    .join('\n')
}

function originalLink(orig: Json): string {
  const id = str(orig.id_str)
  if (str(orig.type) === 'DYNAMIC_TYPE_NONE' || !id) return ''
  return `https://www.bilibili.com/opus/${id}`
}

function renderMajorLink(major: Json): string {
  for (const value of Object.values(major)) {
    const card = obj(value)
    const title = str(card.title).trim()
    const url = absoluteUrl(str(card.jump_url))
    if (title && url) return `[${escapeMarkdownLinkText(title)}](${escapeMarkdownDestination(url)})`
    if (title) return title
  }
  return ''
}

function renderAdditional(additional: Json): string {
  if (!additional.type) return ''
  for (const value of Object.values(additional)) {
    const card = obj(value)
    const title = str(card.title).trim()
    const url = absoluteUrl(str(card.jump_url) || str(obj(card.button).jump_url))
    if (title && url) return `[${escapeMarkdownLinkText(title)}](${escapeMarkdownDestination(url)})`
  }
  return ''
}

/**
 * Rich-text nodes → Markdown text. Emoji keep their `[名称]` text, @ mentions
 * link to the user's space, topics stay plain `#话题#`, links keep their target.
 * "查看图片" nodes contribute their pictures to `images` instead of text.
 */
function renderRichNodes(nodes: unknown[], images: string[]): string {
  let out = ''
  for (const raw of nodes) {
    const node = obj(raw)
    const type = str(node.type)
    const text = str(node.text) || str(node.orig_text)
    switch (type) {
      case 'RICH_TEXT_NODE_TYPE_AT': {
        const mid = str(node.rid)
        out += mid ? `[${escapeMarkdownLinkText(text)}](https://space.bilibili.com/${mid})` : text
        break
      }
      case 'RICH_TEXT_NODE_TYPE_VIEW_PICTURE':
        for (const pic of arr(node.pics)) images.push(str(obj(pic).src) || str(obj(pic).url))
        break
      case 'RICH_TEXT_NODE_TYPE_WEB':
      case 'RICH_TEXT_NODE_TYPE_BV':
      case 'RICH_TEXT_NODE_TYPE_AV':
      case 'RICH_TEXT_NODE_TYPE_CV':
      case 'RICH_TEXT_NODE_TYPE_OGV_SEASON':
      case 'RICH_TEXT_NODE_TYPE_OGV_EP': {
        const url = absoluteUrl(str(node.jump_url))
        out += url && text ? `[${escapeMarkdownLinkText(text)}](${escapeMarkdownDestination(url)})` : text
        break
      }
      default:
        // TEXT, EMOJI ([名称]), TOPIC (#话题#), LOTTERY, VOTE, GOODS, MAIL …
        out += text
    }
  }
  return out
}

// ---------------------------------------------------------------- columns (专栏)

/** Column view API `data` → post (full body: opus paragraphs, or legacy HTML). */
export function parseBilibiliArticle(data: Json, articleId: string): BilibiliPost {
  const opus = obj(data.opus)
  const paragraphs = arr(obj(opus.content).paragraphs)
  let body = ''
  if (paragraphs.length > 0) body = renderOpusParagraphs(paragraphs)
  else {
    const html = str(data.content).trim()
    if (html.startsWith('<')) body = convertArticleHtml(html)
  }
  if (!body.trim()) throw new BilibiliToMarkdownError('CONTENT_NOT_FOUND', 'column body is empty', { articleId })

  const title = str(data.title).trim() || str(opus.title).trim()
  return {
    author: str(obj(data.author).name),
    bodyMarkdown: body,
    kind: 'article',
    publishTime: formatTimestamp(data.publish_time ?? obj(opus.pub_info).pub_time),
    sourceUrl: `https://www.bilibili.com/read/cv${articleId}`,
    title: title || titleFromText(body) || FALLBACK_TITLE,
  }
}

function renderOpusParagraphs(paragraphs: unknown[]): string {
  const blocks: string[] = []
  for (const raw of paragraphs) {
    const para = obj(raw)
    switch (Number(para.para_type)) {
      case 1:
        blocks.push(renderTextParagraph(arr(obj(para.text).nodes)))
        break
      case 2:
        blocks.push(...arr(obj(para.pic).pics).map((pic) => imageLine(str(obj(pic).url))))
        break
      case 3:
        // Decorative divider image → thematic break.
        blocks.push('---')
        break
      case 4: {
        const quoted = cleanText(renderWordNodes(arr(obj(para.text).nodes)))
        if (quoted) blocks.push(quoted.split('\n').map((line) => (line ? `> ${line}` : '>')).join('\n'))
        break
      }
      case 5:
        blocks.push(renderList(obj(para.list)))
        break
      case 6:
        blocks.push(renderLinkCard(obj(obj(para.link_card).card)))
        break
      case 8: {
        // Opus editor heading block: { heading: { level, nodes } }.
        const heading = obj(para.heading)
        const text = cleanText(renderWordNodes(arr(heading.nodes))).replace(/\n+/g, ' ')
        const level = Math.min(Math.max(Number(heading.level) || 2, 1), 4)
        if (text) blocks.push(`${'#'.repeat(level)} ${text.replace(/^\*\*(.*)\*\*$/, '$1')}`)
        break
      }
      case 7: {
        const code = obj(para.code)
        const lang = str(code.lang).replace(/^language-/, '')
        const content = str(code.content).replace(/\n+$/, '')
        if (content) blocks.push(['```' + lang, content, '```'].join('\n'))
        break
      }
      default:
        break
    }
  }
  // Dividers: no leading / trailing / back-to-back rules.
  const kept: string[] = []
  for (const block of blocks.filter(Boolean)) {
    if (block === '---' && (kept.length === 0 || kept[kept.length - 1] === '---')) continue
    kept.push(block)
  }
  while (kept[kept.length - 1] === '---') kept.pop()
  return kept.join('\n\n')
}

// A paragraph whose words are all larger than body text (17) is a heading.
// Sizes follow the opus editor (标题 ≥ 22, 小标题 ≥ 19).
function headingPrefix(nodes: unknown[]): string {
  const sizes = nodes
    .map((node) => obj(obj(node).word))
    .filter((word) => str(word.words).trim())
    .map((word) => Number(word.font_size) || 17)
  if (sizes.length === 0) return ''
  const min = Math.min(...sizes)
  if (min >= 26) return '# '
  if (min >= 22) return '## '
  if (min >= 19) return '### '
  return ''
}

function renderTextParagraph(nodes: unknown[]): string {
  const text = cleanText(renderWordNodes(nodes))
  if (!text) return ''
  const heading = headingPrefix(nodes)
  if (heading && !text.includes('\n')) return heading + text.replace(/^\*\*(.*)\*\*$/, '$1')
  return text
}

function renderWordNodes(nodes: unknown[]): string {
  let out = ''
  for (const raw of nodes) {
    const node = obj(raw)
    const type = str(node.type) || (node.word ? 'TEXT_NODE_TYPE_WORD' : '')
    if (type === 'TEXT_NODE_TYPE_WORD' || node.node_type === 1) {
      const word = obj(node.word)
      out += styleText(str(word.words), obj(word.style))
    } else if (type === 'TEXT_NODE_TYPE_RICH' || node.rich) {
      out += renderRichNodes([node.rich], [])
    } else if (type === 'TEXT_NODE_TYPE_FORMULA' || node.formula) {
      const latex = str(obj(node.formula).latex_content).trim()
      if (latex) out += `$${latex}$`
    }
  }
  return out
}

// Bold / italic / strikethrough per line so a newline never splits a marker pair.
function styleText(text: string, style: Json): string {
  const open = `${style.bold ? '**' : ''}${style.italic ? '*' : ''}${style.strikethrough ? '~~' : ''}`
  if (!open) return text
  const close = open.split('').reverse().join('')
  return text
    .split('\n')
    .map((line) => {
      const core = line.trim()
      if (!core) return line
      const lead = line.slice(0, line.indexOf(core))
      const trail = line.slice(line.indexOf(core) + core.length)
      return `${lead}${open}${core}${close}${trail}`
    })
    .join('\n')
}

function renderList(list: Json): string {
  const ordered = Number(list.style) === 1
  return arr(list.items)
    .map((raw) => {
      const item = obj(raw)
      const level = Math.max(1, Number(item.level) || 1)
      const marker = ordered ? `${Number(item.order) || 1}.` : '-'
      const text = cleanText(renderWordNodes(arr(item.nodes))).replace(/\n+/g, ' ')
      return text ? `${'   '.repeat(level - 1)}${marker} ${text}` : ''
    })
    .filter(Boolean)
    .join('\n')
}

function renderLinkCard(card: Json): string {
  const key = str(card.type).replace(/^LINK_CARD_TYPE_/, '').toLowerCase()
  // Shopping / affiliate cards ("UP主的推荐") are page chrome, not article content.
  if (key === 'goods') return ''
  const detail = obj(card[key])
  // Newer cards (eva3_video / eva3_opus) nest their fields under `info`.
  const info = obj(detail.info)
  const title = str(detail.title).trim() || str(info.title).trim() || str(detail.head_text).trim()
  const url = cleanCardUrl(absoluteUrl(str(detail.jump_url) || str(info.jump_url)))
  // Embedded videos stay a link only — never downloaded for an opus.
  const label = /video|archive|ugc/.test(key) && title && !title.startsWith('视频') ? `视频：${title}` : title
  if (label && url) return `[${escapeMarkdownLinkText(label)}](${escapeMarkdownDestination(url)})`
  return ''
}

/** Bilibili video / opus card links without tracking (`cid`, `p=1`, share params). */
function cleanCardUrl(url: string): string {
  try {
    const parsed = new URL(url)
    if (!/(^|\.)bilibili\.com$/i.test(parsed.hostname)) return url
    const p = parsed.searchParams.get('p')
    return `${parsed.origin}${parsed.pathname}${p && p !== '1' ? `?p=${p}` : ''}`
  } catch {
    return url
  }
}

// ---------------------------------------------------------------- opus web page

/**
 * Opus web page (`window.__INITIAL_STATE__.detail`) → post, or null when the
 * page carries no readable opus content (shell / other layout). Same paragraph
 * renderer as the column API; the header album picture leads the body.
 */
export function parseBilibiliOpusPage(html: string, opusId: string): BilibiliPost | null {
  const state = extractInitialState(html)
  const detail = obj(state?.detail)
  const modules = arr(detail.modules).map(obj)
  const find = (type: string) => modules.find((module) => str(module.module_type) === type) ?? {}
  const paragraphs = arr(obj(find('MODULE_TYPE_CONTENT').module_content).paragraphs)
  if (paragraphs.length === 0) return null
  const body = renderOpusParagraphs(paragraphs)
  if (!body.trim()) return null

  const cover = arr(obj(obj(obj(find('MODULE_TYPE_TOP').module_top).display).album).pics)
    .map((pic) => imageLine(str(obj(pic).url)))
    .filter(Boolean)
  const author = obj(find('MODULE_TYPE_AUTHOR').module_author)
  const title =
    str(obj(find('MODULE_TYPE_TITLE').module_title).text).trim() ||
    str(obj(detail.basic).title).replace(/\s*-\s*哔哩哔哩\s*$/, '').trim()
  const bodyMarkdown = [...cover, body].join('\n\n')
  return {
    author: str(author.name),
    bodyMarkdown,
    kind: 'article',
    publishTime: formatTimestamp(author.pub_ts),
    sourceUrl: `https://www.bilibili.com/opus/${str(detail.id_str) || opusId}`,
    title: title || titleFromText(body) || FALLBACK_TITLE,
  }
}

/** The JSON object assigned to `window.__INITIAL_STATE__`, scanned brace-by-brace. */
function extractInitialState(html: string): Json | null {
  const marker = /window\.__INITIAL_STATE__\s*=\s*/.exec(html)
  if (!marker) return null
  const start = marker.index + marker[0].length
  if (html[start] !== '{') return null
  let depth = 0
  let inString = false
  let escaped = false
  for (let i = start; i < html.length; i += 1) {
    const ch = html[i]
    if (inString) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') inString = true
    else if (ch === '{') depth += 1
    else if (ch === '}') {
      depth -= 1
      if (depth === 0) {
        try {
          return obj(JSON.parse(html.slice(start, i + 1)))
        } catch {
          return null
        }
      }
    }
  }
  return null
}

function convertArticleHtml(html: string): string {
  const service = new TurndownService({
    bulletListMarker: '-',
    codeBlockStyle: 'fenced',
    emDelimiter: '*',
    headingStyle: 'atx',
  })
  service.use(gfm)
  service.addRule('bilibiliImage', {
    filter: 'img',
    replacement: (_content, node) => {
      const element = node as unknown as { getAttribute(name: string): string | null }
      const src = element.getAttribute('data-src') || element.getAttribute('src') || ''
      return src ? `\n\n${imageLine(src)}\n\n` : ''
    },
  })
  return service
    .turndown(html)
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

// ---------------------------------------------------------------- helpers

function imageLine(url: string): string {
  const normalized = normalizeBilibiliImageUrl(url)
  return normalized ? `![](${escapeMarkdownDestination(normalized)})` : ''
}

function uniqueImages(urls: string[]): string[] {
  const seen = new Set<string>()
  return urls.filter((url) => {
    const key = normalizeBilibiliImageUrl(url)
    if (!key || seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function cleanText(value: string): string {
  return value
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function titleFromText(text: string): string {
  const firstLine = cleanText(text).split('\n').find((line) => line.trim()) ?? ''
  const plain = firstLine.replace(/\s+/g, ' ').trim()
  return plain.length > TITLE_MAX_CHARS ? `${plain.slice(0, TITLE_MAX_CHARS)}…` : plain
}

function formatTimestamp(value: unknown): string {
  const seconds = Number(value)
  if (!Number.isFinite(seconds) || seconds <= 0) return ''
  return formatBeijingDateTime(new Date(seconds * 1000))
}

function absoluteUrl(value: string): string {
  const url = value.trim()
  if (!url) return ''
  if (url.startsWith('//')) return `https:${url}`
  return /^https?:\/\//i.test(url) ? url : ''
}

function articleIdFromUrl(url: string): string {
  return /\/read\/cv(\d+)/.exec(url)?.[1] ?? ''
}

function majorOf(item: Json): Json {
  return obj(obj(obj(item.modules).module_dynamic).major)
}

function obj(value: unknown): Json {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {}
}

function arr(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function str(value: unknown): string {
  if (typeof value === 'string') return value
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return ''
}
