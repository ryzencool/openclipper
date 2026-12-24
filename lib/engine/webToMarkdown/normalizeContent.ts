import { isElement, isText, load, type Query, type Selection } from '../../dom.ts'

// Footnote containers produced by markdown-it-footnote, Pandoc, Kramdown,
// Hugo/Goldmark, WordPress plugins and Defuddle's own standardization.
const FOOTNOTE_CONTAINER_SELECTOR = [
  '#footnotes',
  '.footnotes',
  'section.footnotes',
  '[role="doc-endnotes"]',
  '.footnote-list',
  '.footnotes-list',
  'ol.references',
].join(',')
const FOOTNOTE_ID_RE = /^(fn|footnote|note|endnote|ftn|cite_note)[-_:]?[\w.-]*$/i
const BACKREF_TEXT_RE = /^(↩︎?|↩|↑|\^|返回)$/u
const ANCHOR_ONLY_TEXT_RE = /^(#|¶|§|🔗|link)?$/iu
const REFERENCE_HEADING_RE = /^(参考文献|参考资料|参考链接|参考|引用|注释|脚注|尾注|references?|notes|footnotes|endnotes|bibliography|sources)[:：]?$/iu

// Make every link in the extracted article usable outside the original page:
// - footnote references point straight at the cited external URL (or become
//   plain "[n]" text when the note has no link) and the note list is kept, clean,
//   under the article's own reference heading or at the end;
// - other in-page anchors point at the original page with that fragment;
// - relative links become absolute; javascript: links are unwrapped;
// - Defuddle callouts become blockquotes with their title in bold;
// - broken title="<span style=" attributes (Coolapk and similar) are stripped
//   so leftover target/rel markup does not leak into the link text.
export function normalizeWebContentHtml(contentHtml: string, sourceUrl: string): string {
  if (!contentHtml.trim()) return contentHtml
  const $ = load(contentHtml)
  repairBrokenAnchors($)
  absolutizeLinks($, sourceUrl)
  resolveFootnotes($)
  rewriteInPageAnchors($, sourceUrl)
  convertCallouts($)
  tagMermaidCode($)
  return ($('body').html() ?? contentHtml).trim()
}

function repairBrokenAnchors($: Query): void {
  $('a').each((_, element) => {
    const link = $(element)
    const title = link.attr('title') ?? ''
    const brokenTitle = isBrokenHtmlTitle(title)
    if (brokenTitle) link.removeAttr('title')
    const text = link.text()
    const cleaned = unwrapLeakedAnchorAttributes(text, brokenTitle)
    if (cleaned !== text) link.text(cleaned)
  })
}

// CMS pages sometimes emit title="<span style="..."> with an unescaped quote.
// htmlparser then closes the attribute at `style="`, treats `>` as the end of
// the <a> tag, and leaves `" target="_blank" rel="nofollow">label` (or just
// `">label`) inside the link text. The visible label is duplicated around the
// leaked markup, so restoring the first copy is safe.
function isBrokenHtmlTitle(title: string): boolean {
  return /^\s*</.test(title) || /<span\s+style=/i.test(title)
}

function unwrapLeakedAnchorAttributes(text: string, allowBareCloser: boolean): string {
  const leaked = text.match(/^([\s\S]+)"[ \t]+target="?_blank"?[ \t]+rel="?nofollow"?>([\s\S]+)$/i)
  if (leaked?.[1] && leaked[1] === leaked[2]) return leaked[1]
  if (!allowBareCloser) return text
  const bare = text.match(/^([\s\S]+)">([\s\S]+)$/)
  if (bare?.[1] && bare[1] === bare[2]) return bare[1]
  return text
}

function absolutizeLinks($: Query, sourceUrl: string): void {
  $('a[href]').each((_, element) => {
    const link = $(element)
    const href = (link.attr('href') ?? '').trim()
    if (!href || href.startsWith('#')) return
    if (/^javascript:/i.test(href)) {
      link.replaceWith(link.contents())
      return
    }
    if (/^(mailto|tel|sms):/i.test(href)) return
    try {
      const absolute = new URL(href, sourceUrl)
      if (absolute.protocol !== 'http:' && absolute.protocol !== 'https:') return
      const page = new URL(sourceUrl)
      // A same-page "#id" link written as "page.html#id" is still in-page.
      if (absolute.hash && stripHash(absolute.toString()) === stripHash(page.toString())) {
        link.attr('href', absolute.hash)
        return
      }
      link.attr('href', absolute.toString())
    } catch {
      // keep as-is
    }
  })
}

type FootnoteDefinition = { element: Element; id: string; url: string }

function resolveFootnotes($: Query): void {
  const definitions = new Map<string, FootnoteDefinition>()
  $('li[id]').each((_, element) => {
    const item = $(element)
    const id = item.attr('id') ?? ''
    if (!id) return
    const inContainer = item.closest(FOOTNOTE_CONTAINER_SELECTOR).length > 0
    if (!inContainer && !FOOTNOTE_ID_RE.test(id)) return
    if (item.parent('ol, ul').length === 0) return
    definitions.set(id, { element, id, url: '' })
  })
  if (definitions.size === 0) return

  // Defuddle renames ids (fn1 -> fn:1) but can miss repeated references
  // (markdown-it "[3:1]" -> #fn3), so also match ids ignoring punctuation.
  const looseDefinitions = new Map<string, FootnoteDefinition>()
  for (const definition of definitions.values()) looseDefinitions.set(looseKey(definition.id), definition)
  for (const definition of definitions.values()) {
    const item = $(definition.element)
    removeBackrefs($, item)
    const external = item
      .find('a[href]')
      .toArray()
      .map((anchor) => ($(anchor).attr('href') ?? '').trim())
      .find((href) => /^https?:\/\//i.test(href))
    definition.url = external ?? ''
    // Tight list: unwrap a lone paragraph and trim whitespace.
    const children = item.children()
    if (children.length === 1 && children.first().is('p')) children.first().replaceWith(children.first().contents())
  }

  let referenced = 0
  $('a[href^="#"]').each((_, element) => {
    const link = $(element)
    const id = decodeFragment((link.attr('href') ?? '').slice(1))
    const definition = definitions.get(id) ?? looseDefinitions.get(looseKey(id))
    if (!definition) return
    // A note may cite another note (Wikipedia "notes" citing "references"),
    // but never itself.
    if (link.closest('li[id]').get(0) === definition.element) return
    referenced += 1
    const label = footnoteLabel(link.text(), definition, $)
    const sup = link.parent('sup')
    const target = sup.length > 0 && sup.contents().length === 1 ? sup : link
    trimWhitespaceBefore(target.get(0))
    const replacement = definition.url ? $('<a></a>').attr('href', definition.url).text(`[${label}]`) : `[${label}]`
    target.replaceWith(replacement)
  })

  relocateFootnoteList($, definitions, referenced)
}

function removeBackrefs($: Query, item: Selection): void {
  item.find('.mw-cite-backlink').remove()
  item.find('a').each((_, element) => {
    const anchor = $(element)
    const href = (anchor.attr('href') ?? '').trim()
    const className = anchor.attr('class') ?? ''
    const isBackref =
      /backref|footnote-return|reversefootnote/i.test(className) ||
      anchor.attr('role') === 'doc-backlink' ||
      anchor.attr('rev') === 'footnote' ||
      (href.startsWith('#') && BACKREF_TEXT_RE.test(anchor.text().trim()))
    if (!isBackref) return
    const parent = anchor.parent('sup')
    trimWhitespaceBefore(anchor.get(0))
    anchor.remove()
    if (parent.length > 0 && !parent.text().trim()) parent.remove()
  })
}

function looseKey(id: string): string {
  return id.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
}

function footnoteLabel(text: string, definition: FootnoteDefinition, $: Query): string {
  // "[3:1]" is the second reference to note 3.
  const cleaned = text.replace(/[[\]\s]/g, '').split(':')[0] ?? ''
  if (cleaned) return cleaned
  const index = $(definition.element).index()
  return String(index + 1)
}

function relocateFootnoteList(
  $: Query,
  definitions: Map<string, FootnoteDefinition>,
  referenced: number,
): void {
  if (referenced === 0) return
  const first = definitions.values().next().value as FootnoteDefinition | undefined
  if (!first) return
  const list = $(first.element).parent('ol, ul')
  if (list.length === 0) return
  const container = list.closest(FOOTNOTE_CONTAINER_SELECTOR)
  const block = container.length > 0 ? container.last() : list
  // Drop footnote ids/attributes: the notes are a plain reference list now.
  list.find('li[id]').each((_, element) => {
    $(element).removeAttr('id')
  })
  const heading = findReferenceHeading($, block.get(0))
  if (heading) {
    const next = $(heading).nextAll().first()
    if (next.is('hr')) next.remove()
    const detached = list.clone()
    block.remove()
    $(heading).after(detached)
    return
  }
  if (block.get(0) !== list.get(0)) {
    block.replaceWith(list)
  }
  if (!list.prev().is('hr')) list.before('<hr>')
}

// The last reference-like heading before the footnote block, provided nothing
// but whitespace/hr lies between them (otherwise the heading has its own list).
function findReferenceHeading($: Query, block: Node | undefined): Element | null {
  if (!block) return null
  const headings = $('h1, h2, h3, h4, h5, h6')
    .toArray()
    .filter((heading) => REFERENCE_HEADING_RE.test($(heading).text().replace(/\s+/g, '').trim()))
  const heading = headings.at(-1)
  if (!heading) return null
  let node: Node | null = nextInDocument(heading, true)
  while (node && node !== block) {
    if (isText(node) && node.data.trim()) return null
    if (isElement(node) && ['img', 'video', 'iframe', 'table'].includes(node.localName)) return null
    node = nextInDocument(node, false)
  }
  return node === block ? heading : null
}

function nextInDocument(node: Node, skipChildren: boolean): Node | null {
  if (!skipChildren && node.firstChild) return node.firstChild
  let current: Node | null = node
  while (current) {
    if (current.nextSibling) return current.nextSibling
    current = current.parentNode
  }
  return null
}

function rewriteInPageAnchors($: Query, sourceUrl: string): void {
  const page = stripHash(sourceUrl)
  $('a[href^="#"]').each((_, element) => {
    const link = $(element)
    const fragment = (link.attr('href') ?? '').slice(1)
    if (!link.text().trim() || ANCHOR_ONLY_TEXT_RE.test(link.text().trim())) {
      if (link.find('img').length === 0) {
        link.remove()
        return
      }
    }
    if (!fragment || !page) {
      link.replaceWith(link.contents())
      return
    }
    link.attr('href', `${page}#${fragment}`)
  })
}

// Defuddle drops languages it doesn't know (mermaid among them). A code block
// without a language that starts with a Mermaid diagram header gets it back.
// Hugo/Chroma marks a fence written without a language as "fallback", and
// highlight.js uses "nohighlight"; neither is a language.
const MERMAID_HEADER_RE =
  /^\s*(?:%%[^\n]*\n\s*)*(?:flowchart|graph\b|sequenceDiagram|classDiagram|stateDiagram(?:-v2)?|erDiagram|gantt|pie\b|journey|gitGraph|mindmap|timeline|quadrantChart|requirementDiagram|C4Context|sankey-beta|xychart-beta|block-beta)/

function tagMermaidCode($: Query): void {
  $('pre > code').each((_, element) => {
    const code = $(element)
    dropPlaceholderLanguage(code)
    if (/\blanguage-/.test(code.attr('class') ?? '')) return
    if (MERMAID_HEADER_RE.test(code.text())) code.attr('class', 'language-mermaid')
  })
}

const PLACEHOLDER_LANGUAGES = new Set(['fallback', 'nohighlight', 'no-highlight'])

function dropPlaceholderLanguage(code: Selection): void {
  const classes = (code.attr('class') ?? '').split(/\s+/).filter(Boolean)
  const kept = classes.filter((name) => {
    const match = /^lang(?:uage)?-(.+)$/.exec(name)
    return !match || !PLACEHOLDER_LANGUAGES.has(match[1]!.toLowerCase())
  })
  if (kept.length !== classes.length) {
    if (kept.length > 0) code.attr('class', kept.join(' '))
    else code.removeAttr('class')
  }
  const dataLang = (code.attr('data-lang') ?? '').toLowerCase()
  if (dataLang && PLACEHOLDER_LANGUAGES.has(dataLang)) code.removeAttr('data-lang')
}

function convertCallouts($: Query): void {
  $('div.callout[data-callout]').each((_, element) => {
    const callout = $(element)
    const titleNode = callout.children('.callout-title').first()
    const title = titleNode.text().replace(/\s+/g, ' ').trim()
    titleNode.remove()
    const content = callout.children('.callout-content')
    const inner = content.length > 0 ? content.html() ?? '' : callout.html() ?? ''
    const quote = $('<blockquote></blockquote>')
    if (title) quote.append($('<p></p>').append($('<strong></strong>').text(title)))
    quote.append(inner)
    callout.replaceWith(quote)
  })
}

function trimWhitespaceBefore(node: Node | undefined): void {
  let previous: Node | null | undefined = node?.previousSibling
  while (previous && isText(previous)) {
    const trimmed = previous.data.replace(/\s+$/, '')
    if (trimmed) {
      previous.data = trimmed
      return
    }
    const before: Node | null = previous.previousSibling
    previous.parentNode?.removeChild(previous)
    previous = before
  }
}

function decodeFragment(fragment: string): string {
  try {
    return decodeURIComponent(fragment)
  } catch {
    return fragment
  }
}

function stripHash(url: string): string {
  const index = url.indexOf('#')
  return index >= 0 ? url.slice(0, index) : url
}
