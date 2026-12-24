import { load } from '../../dom.ts'
import TurndownService from 'turndown'
import { gfm } from 'turndown-plugin-gfm'

import { extractHtmlTablesToMarkdown, restoreTablePlaceholders } from '../markdownTables.ts'

// Placeholders survive turndown untouched (no markdown-special characters) and are
// swapped for footnote / math syntax afterwards.
const TOKEN_PREFIX = 'ZHMDTOKEN'
const TOKEN_RE = new RegExp(`${TOKEN_PREFIX}(\\d+)X`, 'g')

type Prepared = { html: string; footnotes: string[]; tokens: string[] }

// Zhihu-specific nodes turndown cannot render on its own:
// - reference marks `<sup data-draft-type="reference" data-text data-url data-numero>`
//   (the reference list itself is built client-side, so it is rebuilt here);
// - formulas `<span class="ztext-math" data-tex>` / `<img eeimg alt="tex">`;
// - protocol-relative / site-relative links (`//www.zhihu.com/people/…`).
function prepareZhihuHtml(contentHtml: string): Prepared {
  const $ = load(contentHtml, { fragment: true })
  const tokens: string[] = []
  const footnotes: string[] = []
  const token = (value: string) => {
    tokens.push(value)
    return `${TOKEN_PREFIX}${tokens.length - 1}X`
  }

  const seen = new Map<string, string>()
  $('sup[data-draft-type="reference"], sup[data-numero]').each((_, element) => {
    const $sup = $(element)
    const numero = ($sup.attr('data-numero') ?? '').trim() || String(seen.size + 1)
    if (!seen.has(numero)) {
      const text = normalizeInline($sup.attr('data-text') ?? '')
      const url = toAbsoluteHref(($sup.attr('data-url') ?? '').trim())
      const parts = [text, url && url !== text ? url : ''].filter(Boolean)
      seen.set(numero, parts.join(' ') || `[${numero}]`)
      footnotes.push(`[^${numero}]: ${seen.get(numero)}`)
    }
    $sup.replaceWith(token(`[^${numero}]`))
  })

  // The page also renders its own "参考" list with in-page back links (#ref_1_0);
  // the footnote definitions above replace it.
  if (footnotes.length) {
    $('ol.ReferenceList').each((_, element) => {
      const $list = $(element)
      const $heading = $list.prev('h1, h2, h3, h4')
      if (/^\s*参考(?:文献|资料)?\s*$/.test($heading.text())) $heading.remove()
      $list.remove()
    })
  }

  $('.ztext-math[data-tex], img[eeimg]').each((_, element) => {
    const $el = $(element)
    const raw = ($el.attr('data-tex') ?? $el.attr('alt') ?? '').trim()
    if (!raw) return
    // Zhihu marks display equations with a trailing `\\`.
    const display = /\\\\\s*$/.test(raw)
    const tex = raw.replace(/\\\\\s*$/, '').trim()
    if (!tex) return
    $el.replaceWith(token(display ? `\n\n$$\n${tex}\n$$\n\n` : `$${tex}$`))
  })

  $('a[href]').each((_, element) => {
    const $a = $(element)
    const href = toAbsoluteHref(($a.attr('href') ?? '').trim())
    if (href) $a.attr('href', href)
  })

  return { footnotes, html: $.html(), tokens }
}

function toAbsoluteHref(href: string): string {
  if (!href) return ''
  if (href.startsWith('//')) return `https:${href}`
  if (/^\/(?!\/)/.test(href)) return `https://www.zhihu.com${href}`
  return href
}

function normalizeInline(value: string): string {
  return value.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim()
}

export function convertZhihuContentHtmlToMarkdown(contentHtml: string): string {
  const prepared = prepareZhihuHtml(contentHtml)
  const service = new TurndownService({
    bulletListMarker: '-',
    codeBlockStyle: 'fenced',
    emDelimiter: '*',
    headingStyle: 'atx',
  })
  service.use(gfm)
  service.remove('video')

  const { html, tables } = extractHtmlTablesToMarkdown(prepared.html, service)

  let markdown = restoreTablePlaceholders(service.turndown(html), tables)
    .replace(TOKEN_RE, (match, index: string) => prepared.tokens[Number(index)] ?? match)
    .replace(/\u00a0/g, ' ')
  // A closing divider right before the clip footer only duplicates its `---`.
  markdown = markdown.replace(/(?:\n+(?:\* \* \*|---|\*\*\*|___)[ \t]*)+\s*$/, '')
  if (prepared.footnotes.length) markdown = `${markdown.trimEnd()}\n\n${prepared.footnotes.join('\n')}`
  return markdown
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{4,}/g, '\n\n\n')
    .trim()
}
