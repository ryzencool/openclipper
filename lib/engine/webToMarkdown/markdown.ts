import TurndownService from 'turndown'
import { gfm } from 'turndown-plugin-gfm'

import { extractHtmlTablesToMarkdown, restoreTablePlaceholders } from '../markdownTables.ts'
import { useFlatInlineFormatting } from '../turndownInlineFormatting.ts'

export function convertWebContentHtmlToMarkdown(contentHtml: string): string {
  const service = new TurndownService({
    bulletListMarker: '-',
    codeBlockStyle: 'fenced',
    emDelimiter: '*',
    headingStyle: 'atx',
  })
  service.use(gfm)
  useFlatInlineFormatting(service)
  // Card-style links (<a> wrapping <p>/<div>/headings) would otherwise render as
  // "[\n\ntext\n\n](href)", which is not valid markdown. Collapse the block
  // content to one line of link text; multiple blocks are joined with " · ".
  // (Docs pagers rely on that separator; see stripTrailingDocsPager.)
  service.addRule('blockLink', {
    filter: (node) =>
      node.nodeName === 'A' &&
      Boolean(node.getAttribute('href')) &&
      Boolean(node.querySelector('p,div,h1,h2,h3,h4,h5,h6,li,section,article,header,footer,ul,ol,blockquote')) &&
      // Image cards / lightboxes keep the default rendering for now.
      !node.querySelector('img,picture,video,svg'),
    replacement: (content, node) => {
      const href = (node as { getAttribute(name: string): string | null }).getAttribute('href') ?? ''
      const parts = content
        .split(/\n+/)
        .map((line) => line.replace(/^\s*(?:#{1,6}\s+|[-*+]\s+|\d+\.\s+|>\s*)/, '').trim())
        .filter(Boolean)
      if (parts.length === 0) return ''
      const text = parts.join(' · ')
      const title = (node as { getAttribute(name: string): string | null }).getAttribute('title')
      const titlePart = title ? ` "${title.replace(/"/g, '\\"')}"` : ''
      return `\n\n[${text}](${href.replace(/ /g, '%20').replace(/\(/g, '%28').replace(/\)/g, '%29')}${titlePart})\n\n`
    },
  })
  service.addRule('inlineVideo', {
    filter: 'video',
    replacement: (_content, node) => {
      const src = readVideoSrc(node)
      if (!src) return ''
      return `\n\n<video src="${escapeHtmlAttribute(src)}"></video>\n\n`
    },
  })

  const { html, tables } = extractHtmlTablesToMarkdown(contentHtml, service)

  return polishWebMarkdown(restoreTablePlaceholders(service.turndown(html), tables))
    .replace(/\u00a0/g, ' ')
    .replace(/\n{4,}/g, '\n\n\n')
    .replace(/[ \t]+$/gm, '')
    .trim()
}

const FULLWIDTH_CLOSING = '，。：；！？、）》」』】'
const FULLWIDTH_OPENING = '，。：；！？、（《「『【'
const MARKUP_CLOSE_BEFORE_PUNCT = new RegExp(String.raw`([*_\x60)\]]) +([${FULLWIDTH_CLOSING}])`, 'gu')
const PUNCT_BEFORE_MARKUP_OPEN = new RegExp(String.raw`([${FULLWIDTH_OPENING}]) +([*_\x60\[!])`, 'gu')

// Clean-ups on the Turndown output, outside fenced code and inline code:
// - an image followed by caption text on the same line gets its own paragraph;
// - "\_" between letters/digits is unescaped (intraword "_" can't be emphasis);
// - "## 2\. Title" keeps a plain "2." (headings are not list items);
// - Defuddle pads inline elements with spaces; drop the pad between inline
//   markup and full-width CJK punctuation (e.g. "**粗体** ：" -> "**粗体**：").
function polishWebMarkdown(markdown: string): string {
  const lines = markdown.split('\n')
  let fence: string | null = null
  const out: string[] = []
  for (const line of lines) {
    const marker = line.match(/^\s{0,3}(`{3,}|~{3,})/)?.[1]
    if (fence) {
      if (marker && marker[0] === fence[0] && marker.length >= fence.length && !line.trim().slice(marker.length).trim()) fence = null
      out.push(line)
      continue
    }
    if (marker) {
      fence = marker
      out.push(line)
      continue
    }
    out.push(polishLine(line))
  }
  return out.join('\n')
}

function polishLine(line: string): string {
  const separated = line.replace(
    /^(\s*!\[(?:\\.|[^\]\\])*\]\([^)\s]+(?:\s+"[^"]*")?\))[ \t]+(?=\S)/,
    '$1\n\n',
  )
  return separated
    .split(/(`+[^`]*?`+)/)
    .map((part, index) => (index % 2 === 1 ? part : part.replace(/(?<=[\p{L}\p{N}])\\_(?=[\p{L}\p{N}])/gu, '_')))
    .join('')
    .replace(/^(#{1,6} +\d+)\\\./, '$1.')
    .replace(MARKUP_CLOSE_BEFORE_PUNCT, '$1$2')
    .replace(PUNCT_BEFORE_MARKUP_OPEN, '$1$2')
}

function readVideoSrc(node: unknown): string {
  const element = node as {
    childNodes?: Array<{ getAttribute?: (name: string) => string | null; nodeName?: string }>
    getAttribute?: (name: string) => string | null
  }
  const own = element.getAttribute?.('src')?.trim()
  if (own) return own
  for (const child of element.childNodes ?? []) {
    if (child.nodeName?.toLowerCase() !== 'source') continue
    const src = child.getAttribute?.('src')?.trim()
    if (src) return src
  }
  return ''
}

function escapeHtmlAttribute(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}
