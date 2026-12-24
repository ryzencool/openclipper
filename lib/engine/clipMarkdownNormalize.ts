// Channel-independent clean-ups for clipped Markdown bodies. Every converter
// (Turndown, API text, WeChat editor HTML) produces the same handful of
// CommonMark pitfalls; fixing them here keeps all channels consistent.
// Rules are line-local and idempotent (running twice changes nothing). Most
// skip fenced / inline code; residual double HTML entities (`&amp;lt;` etc.)
// are decoded even inside fences because they never belong in clip text.

import { isInlineFormulaImageAlt, markdownImageAlt } from './clipFormulaImage.ts'
import { unwrapRedirectLinksInLine } from './clipRedirectUnwrap.ts'

const FULLWIDTH_CLOSING = '，。：；！？、）》」』】'
const FULLWIDTH_OPENING = '，。：；！？、（《「『【'
const MARKUP_CLOSE_BEFORE_PUNCT = new RegExp(String.raw`([*_\x60)\]]) +([${FULLWIDTH_CLOSING}])`, 'gu')
const PUNCT_BEFORE_MARKUP_OPEN = new RegExp(String.raw`([${FULLWIDTH_OPENING}]) +([*_\x60\[!])`, 'gu')
const PUNCT_RE = /[\p{P}\p{S}]/u
const SPACE_RE = /\s/u
const IMAGE_UNIT_RE = String.raw`!\[(?:\\.|[^\]\\])*\]\([^)\s]+(?:\s+"[^"]*")?\)(?:\s*<!--[\s\S]*?-->)?`
const ALLOWED_INLINE_HTML = new Set(['video', 'audio', 'source', 'br', 'iframe', 'img', 'sup', 'sub', 'u', 'kbd', 'details', 'summary', 'mark'])

const LINKED_IMAGE_UNIT_RE = String.raw`(?:\[${IMAGE_UNIT_RE}\]\([^)\s]+(?:\s+"[^"]*")?\)|${IMAGE_UNIT_RE})`
const STANDALONE_IMAGE_LINE_RE = new RegExp(String.raw`^${LINKED_IMAGE_UNIT_RE}(?:[ \t]+${LINKED_IMAGE_UNIT_RE})*[ \t]*$`)

// A non-blank, unindented line of paragraph text (not an image line, quote,
// table row, heading, or fence) that an image line right below would join.
function isTextLine(line: string | undefined): boolean {
  if (!line?.trim() || /^\s/.test(line)) return false
  if (/^(?:>|\||#{1,6}\s|`{3,}|~{3,})/.test(line)) return false
  return !STANDALONE_IMAGE_LINE_RE.test(line)
}

// Soft-indented WeChat section titles ("  三、…" / "    五、…") after a block
// image still glue into the image paragraph (and 4 spaces become a code block
// once a blank line is inserted). Treat them as paragraph text after an image.
function isParagraphAfterImage(line: string | undefined): boolean {
  if (!line?.trim()) return false
  if (STANDALONE_IMAGE_LINE_RE.test(line)) return false
  const trimmed = line.trimStart()
  if (/^(?:>|\||#{1,6}\s|`{3,}|~{3,}|[-*+] |\d+\. )/.test(trimmed)) return false
  return true
}

function deindentSoftParagraph(line: string): string {
  if (/^\s*([-*+] |\d+\. )/.test(line)) return line
  if (/^\s+/.test(line) && isParagraphAfterImage(line)) return line.trimStart()
  return line
}

const THEMATIC_BREAK_RE = /^\s{0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/

// The previous standalone rule, if the last non-blank line is one. A `---`
// right under text is a setext heading underline, not a rule, so it doesn't count.
function lastNonBlank(lines: string[]): string {
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    if (!lines[index]?.trim()) continue
    return index === 0 || !lines[index - 1]?.trim() ? lines[index]! : ''
  }
  return ''
}

const HEADING_IMAGE_RE = new RegExp(LINKED_IMAGE_UNIT_RE, 'g')
// "来源：xx，本文仅供交流学习，侵删。" is a reprint disclaimer, not a section title.
const DISCLAIMER_HEADING_RE = /^(?:(?:来源|转自|转载自?|文章来源)[:：].*(?:侵删|侵权|仅供)|本文.*(?:仅供|仅作为).*(?:交流|参考|学习))/u

// Editors (WeChat <h1>/<h2> with an <img> inside, promoted bold lines) leave
// "# 标题![图](url) <!-- meta -->" on one ATX line. Heading nodes only take
// inline text, and a block image inside one breaks editors. Move every image (with its media comment) onto its own
// paragraph after the heading; drop the heading markup if no text is left.
// Skips fenced code.
function splitHeadingImages(lines: string[]): string[] {
  const out: string[] = []
  let fence: string | null = null
  for (const line of lines) {
    const marker = line.match(/^\s{0,3}(`{3,}|~{3,})/)?.[1]
    if (fence) {
      if (marker && marker[0] === fence[0] && marker.length >= fence.length) fence = null
      out.push(line)
      continue
    }
    if (marker) {
      fence = marker
      out.push(line)
      continue
    }
    const heading = line.match(/^(\s{0,3}#{1,6})[ \t]+(.*)$/)
    if (!heading) {
      out.push(line)
      continue
    }
    // Images inside inline code are literal text, not image nodes.
    const codeSpans: string[] = []
    const masked = heading[2]!.replace(/(`+)[\s\S]*?\1/g, (span) => `\uE000${codeSpans.push(span) - 1}\uE000`)
    const images = masked.match(HEADING_IMAGE_RE)
    const text = masked
      .replace(HEADING_IMAGE_RE, ' ')
      .replace(/\uE000(\d+)\uE000/g, (_, index: string) => codeSpans[Number(index)]!)
      .replace(/[ \t]+#+[ \t]*$/, '')
      .replace(/(^|\s)(\*{1,3}|_{1,3})\s+/g, '$1$2')
      .replace(/\s+(\*{1,3}|_{1,3})(?=\s|$)/g, '$1')
      .replace(/(^|\s)(\*{1,3}|_{1,3})\s*\2(?=\s|$)/g, '$1')
      .replace(/[ \t]{2,}/g, ' ')
      .trim()
    const disclaimer = DISCLAIMER_HEADING_RE.test(text.replace(/\*+/g, ''))
    if (!images && !disclaimer) {
      out.push(line)
      continue
    }
    if (out.length && out[out.length - 1]!.trim()) out.push('')
    if (text) {
      out.push(disclaimer ? text : `${heading[1]} ${text}`)
      if (images) out.push('')
    }
    if (images) out.push(...images.map((image) => image.trim()))
  }
  return out
}

const LIST_ITEM_RE = /^(\s*)([-*+]|\d{1,3}[.)])([ \t]+)(\S.*)$/
// Closing marks that cannot start a sentence: a continuation paragraph opening
// with one belongs to the text before it.
const LIST_CONTINUATION_PUNCT_RE = new RegExp(`^[${FULLWIDTH_CLOSING}:;,]`, 'u')

// WeChat list items wrap the bold label and its explanation in separate
// <section>s ("<li><section><strong>标签</strong></section><section>：说明</section></li>"),
// so the item renders as "-   **标签**\n\n    ：说明": the label sits alone and
// the explanation starts a new paragraph with a dangling colon. Join an
// indented continuation paragraph that starts with a closing mark back onto
// the item's first line. Skips fenced code.
function joinListPunctuationContinuations(lines: string[]): string[] {
  const out: string[] = []
  let fence: string | null = null
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!
    const marker = line.match(/^\s{0,3}(`{3,}|~{3,})/)?.[1]
    if (fence) {
      if (marker && marker[0] === fence[0] && marker.length >= fence.length) fence = null
      out.push(line)
      continue
    }
    if (marker) {
      fence = marker
      out.push(line)
      continue
    }
    const item = line.match(LIST_ITEM_RE)
    if (!item || /-->\s*$|^\s*!\[/.test(item[4]!)) {
      out.push(line)
      continue
    }
    const contentIndent = item[1]!.length + item[2]!.length + item[3]!.length
    let next = index + 1
    while (next < lines.length && next - index <= 3 && !lines[next]!.trim()) next += 1
    const continuation = lines[next]
    const indent = continuation?.match(/^[ \t]*/)?.[0].length ?? 0
    if (
      next > index + 1 &&
      continuation !== undefined &&
      indent >= contentIndent &&
      indent < contentIndent + 4 &&
      LIST_CONTINUATION_PUNCT_RE.test(continuation.trim())
    ) {
      out.push(`${line.trimEnd()}${continuation.trim()}`)
      index = next
      continue
    }
    out.push(line)
  }
  return out
}

// WeChat / editor HTML often reaches Markdown still double-escaped (`&amp;lt;`
// from an original `&amp;amp;lt;` that Turndown only unwrapped once). A single
// `&lt;` in an HTML tutorial is left alone; only the `&amp;…;` form is unwrapped.
const DOUBLE_HTML_ENTITY_RE = /&amp;(nbsp|amp|lt|gt|quot|apos|#(?:\d+|x[0-9a-f]+));/gi
const NAMED_HTML_ENTITIES: Record<string, string> = {
  amp: '&',
  apos: "'",
  gt: '>',
  lt: '<',
  nbsp: '\u00a0',
  quot: '"',
}

function decodeResidualDoubleHtmlEntities(text: string): string {
  if (!DOUBLE_HTML_ENTITY_RE.test(text)) return text
  DOUBLE_HTML_ENTITY_RE.lastIndex = 0
  let previous = ''
  let current = text
  while (previous !== current) {
    previous = current
    current = current.replace(DOUBLE_HTML_ENTITY_RE, (match, name: string) => {
      const key = name.toLowerCase()
      if (key in NAMED_HTML_ENTITIES) return NAMED_HTML_ENTITIES[key]!
      if (key.startsWith('#x')) return String.fromCodePoint(Number.parseInt(key.slice(2), 16))
      if (key.startsWith('#')) return String.fromCodePoint(Number.parseInt(key.slice(1), 10))
      return match
    })
  }
  return current
}

export function normalizeClipMarkdownBody(markdown: string): string {
  const lines = fixCjkLabelLayout(splitHeadingImages(dropStrandedParagraphClosers(liftBoldOffAtxHeadings(closeOrphanStandaloneBold(closeBoldBrokenByBlockImages(splitOrCloseParagraphSpanningItalic(splitParagraphSpanningBold(unwrapSpanningLinkListBold(joinListPunctuationContinuations(joinStrandedEmphasis(unwrapDiscourseLightboxMarkdown(markdown).split('\n'))))))))))))
  const out: string[] = []
  let fence: string | null = null
  let dropBlank = false
  for (let line of lines) {
    if (dropBlank) {
      dropBlank = false
      if (!line.trim()) continue
    }
    const marker = line.match(/^\s{0,3}(`{3,}|~{3,})/)?.[1]
    line = decodeResidualDoubleHtmlEntities(line)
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
    // Empty ATX heading ("##" alone) renders as an empty <h2>.
    if (/^\s{0,3}#{1,6}\s*$/.test(line)) {
      dropBlank = out.length === 0 || !out[out.length - 1]?.trim()
      continue
    }
    // A line of only "**" (an empty bold left by WeChat) renders as literal asterisks.
    if (/^\s*\*\*\s*$/.test(line)) {
      dropBlank = out.length === 0 || !out[out.length - 1]?.trim()
      continue
    }
    // A lone escaped "*" is a WeChat visual separator, not emphasis or a list marker.
    if (/^\s*\\\*\s*$/.test(line)) {
      dropBlank = out.length === 0 || !out[out.length - 1]?.trim()
      continue
    }
    // "> text\n> ![](img)" glues the image onto the quoted paragraph; give it its own.
    if (/^\s*>\s*!\[/.test(line) && /^\s*>\s*(?!!\[)\S/.test(out[out.length - 1] ?? '')) {
      out.push(line.match(/^\s*>/)![0])
    }
    // "text\n![](img)" (or a linked "[![](img)](url)") is one paragraph, so the
    // image renders inline with the text above it; give the image line its own
    // paragraph. Consecutive image lines (galleries) stay together.
    if (STANDALONE_IMAGE_LINE_RE.test(line) && isTextLine(out[out.length - 1])) out.push('')
    // Whitespace-only lines (GitHub READMEs leave "      ") are blank lines.
    if (!line.trim()) {
      out.push('')
      continue
    }
    // "![](img)\n  三、标题" (WeChat section art + soft-indented heading) is one
    // paragraph too; separate and drop the accidental indent so 4 spaces do not
    // become an indented code block after the blank line.
    if (STANDALONE_IMAGE_LINE_RE.test(out[out.length - 1] ?? '') && isParagraphAfterImage(line)) {
      out.push('')
      line = deindentSoftParagraph(line)
    }
    // Two rules with only blank lines between them render as a double divider.
    if (THEMATIC_BREAK_RE.test(line) && THEMATIC_BREAK_RE.test(lastNonBlank(out))) {
      while (out.length && !out[out.length - 1]?.trim()) out.pop()
      dropBlank = false
      continue
    }
    out.push(normalizeLine(line))
  }
  return out.join('\n').replace(/\n{4,}/g, '\n\n\n')
}

// A <br> at the edge of a bold span leaves its delimiter on a line of its own
// ("**研究软件\n**", "**\n作者｜张勇毅**"), and neither half renders as bold.
// Join the stranded "**" / "***" back onto its neighbour when that neighbour
// holds the matching opener / closer and no other asterisks.
// WeChat leaves empty bold pairs ("靖宇****", "--> ****") and bold wrapped around
// a lone bracket ("（装法见第八节**）**"); both break the pairing of the line.

function dropEmptyAndPunctuationBold(line: string): string {
  const runs = [...line.matchAll(/\*+/g)]
  if (runs.some((run) => run[0].length === 3 || run[0].length > 4)) return line
  let text = line
  // A trailing "****" with only clean "**" pairs before it is an empty bold.
  if (/[^*\s]\*{4}\s*$/.test(text) && runs.filter((run) => run[0].length === 4).length === 1) {
    text = text.replace(/\*{4}\s*$/, '')
    if (countRuns(text, 2) % 2 === 1) return line
  }
  if (/\*{4}/.test(text)) return text
  // Drop paired bold that holds only punctuation / whitespace ("提升**。**扎实",
  // "（装法见第八节**）**"). Keep pairs that already flank correctly ("](url)**)**").
  const pairs = [...text.matchAll(/\*\*/g)].map((run) => run.index)
  if (pairs.length % 2 !== 0) return text
  for (let index = pairs.length - 2; index >= 0; index -= 2) {
    const open = pairs[index]!
    const close = pairs[index + 1]!
    const inner = text.slice(open + 2, close)
    // Punctuation/whitespace only — never drop a pair that still holds real text.
    if (!inner || !/^[\s\p{P}\p{S}]+$/u.test(inner)) continue
    // A pair that already flanks correctly (e.g. link-wrapping bold) can stay.
    if (
      isLeftFlanking(text.slice(open - 1, open), inner.slice(0, 1)) &&
      isRightFlanking(inner.slice(-1), text.slice(close + 2, close + 3))
    ) {
      continue
    }
    text = text.slice(0, open) + inner + text.slice(close + 2)
  }
  return text
}

function countRuns(line: string, size: number): number {
  return (line.match(/\*+/g) ?? []).filter((run) => run.length === size).length
}

// "****标题****" / "****标题" + a lone "****" line: an empty bold glued to a real one.
function collapseEmptyBoldPrefix(line: string): string {
  if (/^\*{4}\s*$/.test(line)) return line.replace('****', '**')
  const match = line.match(/^\*{4}([^*\s][^*]*?)(\*{4})?(\s*)$/)
  if (!match) return line
  return `**${match[1]}${match[2] ? '**' : ''}${match[3]}`
}

function joinStrandedEmphasis(lines: string[]): string[] {
  const out: string[] = []
  let fence: string | null = null
  for (let index = 0; index < lines.length; index += 1) {
    const line = collapseEmptyBoldPrefix(lines[index]!)
    const marker = line.match(/^\s{0,3}(`{3,}|~{3,})/)?.[1]
    if (fence) {
      if (marker && marker[0] === fence[0] && marker.length >= fence.length) fence = null
      out.push(line)
      continue
    }
    if (marker) {
      fence = marker
      out.push(line)
      continue
    }
    const run = line.match(/^(\*{2,3})\s*$/)?.[1]
    if (run) {
      const prev = out[out.length - 1]
      if (prev !== undefined && strandedOpenerLine(prev, run)) {
        out[out.length - 1] = prev.replace(/\s+$/, '') + run
        continue
      }
      const next = lines[index + 1]
      if (next !== undefined && strandedCloserLine(next, run)) {
        out.push(run + next.replace(/^\s+/, ''))
        index += 1
        continue
      }
    }
    out.push(line)
  }
  return out
}

function strandedOpenerLine(line: string, run: string): boolean {
  if (!line.startsWith(run) || line.length <= run.length || line[run.length] === '*') return false
  return !line.slice(run.length).includes('*')
}

function strandedCloserLine(line: string, run: string): boolean {
  if (!line.endsWith(run) || line.length <= run.length || line[line.length - run.length - 1] === '*') return false
  const body = line.slice(0, -run.length)
  return !!body.trim() && !body.includes('*')
}

// WeChat "相关文章" lists wrap several related links in one bold span:
// "**[A](u)\n\n[B](u)\n\n[C](u)**". Marked cannot close that, so the asterisks
// show up literally. Unwrap the outer bold when both ends are link-only lines
// and every line between is blank or another bare markdown link.
// Items may carry a leading bullet glyph ("·[标题](url)"), as WeChat
// "往期推荐" lists often do.
const LINK_ITEM_RE = String.raw`(?:[·•●▪][ \t]*)?\[[^\]]*\]\([^)\s]+(?:\s+"[^"]*")?\)`
const LINK_ONLY_LINE_RE = new RegExp(String.raw`^\s*${LINK_ITEM_RE}\s*$`)
const BOLD_OPEN_LINK_RE = new RegExp(String.raw`^\s*\*\*(${LINK_ITEM_RE})\s*$`)
const BOLD_CLOSE_LINK_RE = new RegExp(String.raw`^\s*(${LINK_ITEM_RE})\*\*\s*$`)

function unwrapSpanningLinkListBold(lines: string[]): string[] {
  const out: string[] = []
  let fence: string | null = null
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!
    const marker = line.match(/^\s{0,3}(`{3,}|~{3,})/)?.[1]
    if (fence) {
      if (marker && marker[0] === fence[0] && marker.length >= fence.length) fence = null
      out.push(line)
      continue
    }
    if (marker) {
      fence = marker
      out.push(line)
      continue
    }
    const open = BOLD_OPEN_LINK_RE.exec(line)
    if (open) {
      let end = -1
      for (let look = index + 1; look < lines.length; look += 1) {
        const candidate = lines[look]!
        if (!candidate.trim()) continue
        if (BOLD_CLOSE_LINK_RE.test(candidate)) {
          end = look
          break
        }
        if (!LINK_ONLY_LINE_RE.test(candidate)) break
      }
      if (end >= 0) {
        out.push(open[1]!)
        for (let look = index + 1; look < end; look += 1) out.push(lines[look]!)
        out.push(BOLD_CLOSE_LINK_RE.exec(lines[end]!)![1]!)
        index = end
        continue
      }
    }
    out.push(line)
  }
  return out
}

// WeChat bolds several paragraphs with one <strong> holding <br><br>:
// "**第一段\n\n第二段\n\n第三段**". Bold cannot cross a blank line, so both
// delimiters render literally. Close and reopen the run on every text line.
// Only plain text lines (no "*", no block markup) take part; image lines and
// the WeChat video note inside the run stay as they are, and a closer left on a
// line of its own ("**", e.g. after a stripped video player) is dropped.
const SPAN_TEXT_RE = /^(?![ \t]*(?:[#>|`~<]|[-+][ \t]|\d+[.)][ \t]|!\[|\[!\[))[ \t]*[^\s*][^*]*$/
const SPAN_OPEN_RE = /^([ \t]*)\*\*(?![\s*])([^*]*?)\s*$/
const SPAN_CLOSE_RE = /^([ \t]*)((?:[^*\s][^*]*?)?[^*\s])\*\*\s*$|^[ \t]*\*\*[ \t]*$/
const SPAN_PASS_RE = /^[ \t]*> 🎬 视频/
const SPAN_MAX_LINES = 12

function splitParagraphSpanningBold(lines: string[]): string[] {
  const out: string[] = []
  let fence: string | null = null
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!
    const marker = line.match(/^\s{0,3}(`{3,}|~{3,})/)?.[1]
    if (fence) {
      if (marker && marker[0] === fence[0] && marker.length >= fence.length) fence = null
      out.push(line)
      continue
    }
    if (marker) {
      fence = marker
      out.push(line)
      continue
    }
    const open = SPAN_OPEN_RE.exec(line)
    const end = open && SPAN_TEXT_RE.test(open[2]!) ? findSpanningBoldEnd(lines, index) : -1
    if (end < 0) {
      out.push(line)
      continue
    }
    out.push(`${open![1]}**${open![2]!.trimEnd()}**`)
    const openAt = out.length - 1
    for (let look = index + 1; look < end; look += 1) {
      const inner = lines[look]!
      out.push(inner.trim() && SPAN_TEXT_RE.test(inner) ? `${/^[ \t]*/.exec(inner)![0]}**${inner.trim()}**` : inner)
    }
    const endLine = lines[end]!
    const mid = spanningMidClose(endLine)
    if (mid) {
      // Close the opener above; wrap only the short label before the mid closer.
      const before = mid[2]!
      const after = mid[3] ?? ''
      if (/^[\s\p{P}\p{S}]+$/u.test(before)) {
        out[openAt] = out[openAt]!.replace(/\*\*\s*$/, `${before.trim()}**`)
        out.push(`${mid[1]}${after}`.replace(/\s+$/, ''))
      } else {
        out.push(`${mid[1]}**${before}**${after}`)
      }
      if (!out[out.length - 1]!.trim()) out.pop()
    } else {
      const close = SPAN_CLOSE_RE.exec(endLine)!
      // A block image never sits inside bold: the closer glued to it is dropped.
      if (close[2] && STANDALONE_IMAGE_LINE_RE.test(close[2].trim())) out.push(`${close[1]}${close[2]}`)
      else if (close[2] && /^[\s\p{P}\p{S}]+$/u.test(close[2])) {
        // "…谅解\n\n![](a)\n\n。**" — period belonged to the bold sentence; fold it in.
        out[openAt] = out[openAt]!.replace(/\*\*\s*$/, `${close[2]}**`)
        while (out.length && !out[out.length - 1]!.trim()) out.pop()
      } else if (close[2]) out.push(`${close[1]}**${close[2]}**`)
      else while (out.length && !out[out.length - 1]!.trim()) out.pop()
    }
    index = end
  }
  return out
}

function findSpanningBoldEnd(lines: string[], start: number): number {
  let blank = false
  let count = 0
  let sawImage = false
  for (let look = start + 1; look < lines.length && count < SPAN_MAX_LINES; look += 1) {
    const candidate = lines[look]!
    if (!candidate.trim()) {
      blank = true
      continue
    }
    count += 1
    const close = SPAN_CLOSE_RE.exec(candidate)
    if (close && (!close[2] || SPAN_TEXT_RE.test(close[2]))) return blank ? look : -1
    // "**生成效果：\n\n![](a)**" (<strong>label<br><br><img></strong>): the run
    // closes right after a block image a paragraph below; bold only the label.
    if (close?.[2] && blank && STANDALONE_IMAGE_LINE_RE.test(close[2].trim())) return look
    // "**label\n\nshort**：rest" — closer glued before trailing prose on the
    // next paragraph (X long-posts / WeChat). Bold cannot cross the blank line.
    // Image-interrupted runs stay for closeBoldBrokenByBlockImages.
    if (blank && !sawImage && spanningMidClose(candidate)) return look
    if (STANDALONE_IMAGE_LINE_RE.test(candidate.trim())) {
      sawImage = true
      continue
    }
    if (SPAN_TEXT_RE.test(candidate) || SPAN_PASS_RE.test(candidate)) continue
    return -1
  }
  return -1
}

// A mid-line "**" that closes a blank-line-spanning run: exactly one delimiter
// run, non-empty text before it, and no other asterisks.
function spanningMidClose(line: string): RegExpExecArray | null {
  if ((line.match(/\*\*/g) ?? []).length !== 1) return null
  // Require non-empty trailing prose so end-of-line closers ("。**") stay on
  // the SPAN_CLOSE_RE path (including punctuation-fold + blank cleanup).
  const match = /^([ \t]*)([^*]*?[^\s*])\*\*(.+)$/.exec(line)
  if (!match?.[2] || !SPAN_TEXT_RE.test(match[2])) return null
  return match
}

// WeChat often wraps a section number, a heading, or several paragraphs in one
// <em>. Italic cannot cross a blank line, so Turndown leaves a literal opener
// ("*我们先看…原文是：") and a far closer ("…信息关联。*"), or glues the italic
// opener onto a closed bold heading ("**能干什么？***"). Short spans are closed
// on each paragraph; a far closer is dropped after the opener is closed so
// middle paragraphs stay upright. Decorative "*\- 1 -" markers with no closer
// are closed in place.
const ITALIC_SECTION_MARK_RE = /^([ \t]*)\*([ \t]*\\?- \d+ -[ \t]*)$/
const ITALIC_SPAN_FIND_MAX = 40

function unglueTrailingBoldItalicOpen(line: string): string {
  const match = /^([ \t]*)(\*\*(?!\*)(?:[^*]|\*(?!\*))+?\*\*)\*[ \t]*$/.exec(line)
  if (!match) return line
  const bold = match[2] ?? ''
  const runs = bold.match(/\*+/g) ?? []
  if (runs.some((run) => run.length !== 2) || runs.length % 2 === 1) return line
  return `${match[1]}${bold}`
}

function italicSpanOpen(line: string): RegExpExecArray | null {
  if (/^[ \t]*\*[ \t]+/.test(line)) return null
  const match = /^([ \t]*)\*(?!\*)(.*)$/.exec(line)
  if (!match?.[2]?.trim() || match[2].includes('*')) return null
  return match
}

function italicSpanClose(line: string): RegExpExecArray | null {
  if ((line.match(/(?<!\\)\*/g) ?? []).length !== 1) return null
  const match = /^([ \t]*)(.*[^\s*])\*[ \t]*$/.exec(line)
  if (!match?.[2] || match[2].includes('*')) return null
  return match
}

function isItalicSpanImageLine(line: string): boolean {
  return STANDALONE_IMAGE_LINE_RE.test(line.trim())
}

function findSpanningItalicEnd(lines: string[], start: number, maxNonBlank: number): number {
  let blank = false
  let count = 0
  for (let look = start + 1; look < lines.length; look += 1) {
    const candidate = lines[look]!
    if (!candidate.trim()) {
      blank = true
      continue
    }
    count += 1
    if (count > maxNonBlank) return -1
    if (italicSpanClose(candidate) && blank) return look
    if (isItalicSpanImageLine(candidate)) continue
    if (italicSpanOpen(candidate) || candidate.includes('*') || /^(?!\s*$)\s{0,3}(#{1,6}\s|[>|`~]|[-+][ \t]|\d+[.)][ \t])/.test(candidate)) {
      return -1
    }
  }
  return -1
}

function splitOrCloseParagraphSpanningItalic(lines: string[]): string[] {
  const src = lines.map((line) => unglueTrailingBoldItalicOpen(line))
  const out: string[] = []
  let fence: string | null = null
  for (let index = 0; index < src.length; index += 1) {
    const line = src[index]!
    const marker = line.match(/^\s{0,3}(`{3,}|~{3,})/)?.[1]
    if (fence) {
      if (marker && marker[0] === fence[0] && marker.length >= fence.length) fence = null
      out.push(line)
      continue
    }
    if (marker) {
      fence = marker
      out.push(line)
      continue
    }
    const open = italicSpanOpen(line)
    const end = open ? findSpanningItalicEnd(src, index, ITALIC_SPAN_FIND_MAX) : -1
    if (open && end >= 0) {
      const nonBlank = src.slice(index, end + 1).filter((entry) => entry.trim()).length
      out.push(`${open[1]}*${open[2]!.trimEnd()}*`)
      if (nonBlank <= SPAN_MAX_LINES + 1) {
        for (let look = index + 1; look < end; look += 1) {
          const inner = src[look]!
          out.push(inner.trim() && !isItalicSpanImageLine(inner) && !italicSpanOpen(inner) ? `${/^[ \t]*/.exec(inner)![0]}*${inner.trim()}*` : inner)
        }
        const close = italicSpanClose(src[end]!)
        if (close?.[2]?.trim()) out.push(`${close[1]}*${close[2]}*`)
      } else {
        for (let look = index + 1; look < end; look += 1) out.push(src[look]!)
        const close = italicSpanClose(src[end]!)
        out.push(close ? `${close[1]}${close[2]}` : src[end]!)
      }
      index = end
      continue
    }
    if (open && ITALIC_SECTION_MARK_RE.test(line)) {
      out.push(`${open[1]}*${open[2]!.trimEnd()}*`)
      continue
    }
    out.push(line)
  }
  return out
}

// WeChat often wraps a paragraph + following <img> in one <strong>, so Turndown
// leaves "**text\n\n![](a)\n\n…closer**rest". Bold cannot cross the blank line,
// and the image must not sit inside emphasis: close the opener before the
// images and drop the stranded mid-line closer ("渔**：[link]" / "。**").
const BOLD_BROKEN_BY_IMAGE_OPEN_RE = /^([ \t]*)\*\*(?![\s*])([^*]+?)\s*$/
const BOLD_BROKEN_BY_IMAGE_CLOSE_RE = /^([ \t]*)([^*]*?[^*\s])\*\*(.*)$/

// WeChat section labels sometimes keep only the closer ("标题：**") after a
// blank line. Soft-break / spanning closers ("结尾**", "**第一行\n第二行**") stay.
// Credit/attribution labels that keep a stranded closer when the opener was lost
// ("审核：杨杰**" after neighbouring "**编辑：李洋**" lines).
const CREDIT_ORPHAN_CLOSE_RE =
  /^(?:来源|文章来源|资料来源|内容来源|图片(?:来源)?|题图|配图|封面|作者|文|编辑|责编|责任编辑|校对|审核|审校|排版|美编|制作|主播|编辑排版|监制|出品|策划|撰文|撰稿|校稿|摄影|翻译|编译|整理|参考(?:资料|链接|文献)?|原文)\s*[|｜:：/／][^\n*]+\*\*\s*$/i

function dropStrandedParagraphClosers(lines: string[]): string[] {
  const out = [...lines]
  let fence: string | null = null
  for (let index = 0; index < out.length; index += 1) {
    const line = out[index]!
    const marker = line.match(/^\s{0,3}(`{3,}|~{3,})/)?.[1]
    if (fence) {
      if (marker && marker[0] === fence[0] && marker.length >= fence.length) fence = null
      continue
    }
    if (marker) {
      fence = marker
      continue
    }
    if ((line.match(/\*\*/g) ?? []).length !== 1) continue
    // "审核：杨杰**" — credit line kept the closer after a lost opener.
    if (CREDIT_ORPHAN_CLOSE_RE.test(line)) {
      out[index] = line.replace(/\*\*(\s*)$/, '$1')
      continue
    }
    // "尝鲜反馈区（最终反馈情况）：**" — a section label whose <strong> closer was
    // left on the label line. Do not strip ordinary paragraph closers ("结尾**").
    if (!/^[^\n*]*[：:]\*\*\s*$/.test(line)) continue
    if (out[index - 1]?.trim()) continue
    out[index] = line.replace(/\*\*\s*$/, '')
  }
  return out
}

function closeBoldBrokenByBlockImages(lines: string[]): string[] {
  const out = [...lines]
  let fence: string | null = null
  for (let index = 0; index < out.length; index += 1) {
    const line = out[index]!
    const marker = line.match(/^\s{0,3}(`{3,}|~{3,})/)?.[1]
    if (fence) {
      if (marker && marker[0] === fence[0] && marker.length >= fence.length) fence = null
      continue
    }
    if (marker) {
      fence = marker
      continue
    }
    const open = BOLD_BROKEN_BY_IMAGE_OPEN_RE.exec(line)
    if (!open || !SPAN_TEXT_RE.test(open[2]!)) continue
    let blank = false
    let images = 0
    let end = -1
    for (let look = index + 1; look < out.length && look - index <= SPAN_MAX_LINES + 4; look += 1) {
      const candidate = out[look]!
      if (!candidate.trim()) {
        blank = true
        continue
      }
      if (STANDALONE_IMAGE_LINE_RE.test(candidate.trim())) {
        if (!blank) break
        images += 1
        continue
      }
      if (!blank || images === 0) break
      const close = BOLD_BROKEN_BY_IMAGE_CLOSE_RE.exec(candidate)
      // Exactly one "**" on the closer line; skip openers ("**label") and paired runs.
      if (!close || (candidate.match(/\*\*/g) ?? []).length !== 1) break
      end = look
      break
    }
    if (end < 0) continue
    const close = BOLD_BROKEN_BY_IMAGE_CLOSE_RE.exec(out[end]!)!
    const before = close[2]!
    const after = close[3] ?? ''
    if (/^[\s\p{P}\p{S}]+$/u.test(before)) {
      out[index] = `${open[1]}**${open[2]!.trimEnd()}${before.trim()}**`
      out[end] = `${close[1]}${after}`.replace(/\s+$/, '')
    } else {
      out[index] = `${open[1]}**${open[2]!.trimEnd()}**`
      out[end] = `${close[1]}${before}${after}`.replace(/\s+$/, '')
    }
    if (!out[end]!.trim()) out[end] = ''
  }
  return out
}

// WeChat often wraps an ATX heading (and the section under it) in one
// <strong>: "**### 常见PID调整组合\n\n…\n见图3**". Headings cannot sit
// inside bold, so both the opener and the far closer render literally.
// Lift the heading and drop the unpaired trailing section closer.
const BOLD_ATX_HEADING_OPEN_RE = /^([ \t]*)\*\*(#{1,6}[ \t]+\S.*?)(?:\*\*)?\s*$/
const BOLD_ATX_HEADING_CLOSE_MAX = 80

function liftBoldOffAtxHeadings(lines: string[]): string[] {
  const out = [...lines]
  let fence: string | null = null
  for (let index = 0; index < out.length; index += 1) {
    const line = out[index]!
    const marker = line.match(/^\s{0,3}(`{3,}|~{3,})/)?.[1]
    if (fence) {
      if (marker && marker[0] === fence[0] && marker.length >= fence.length) fence = null
      continue
    }
    if (marker) {
      fence = marker
      continue
    }
    const open = BOLD_ATX_HEADING_OPEN_RE.exec(line)
    if (!open) continue
    const stars = line.match(/\*\*/g) ?? []
    if (stars.length > 2) continue
    // Same-line "**### 标题**" or an unclosed "**### 标题": keep the heading,
    // drop the wrapping bold. A far closer is only dropped for the unclosed case.
    out[index] = `${open[1]}${open[2]!.replace(/\s+$/, '')}`
    if (stars.length !== 1) continue
    for (let look = index + 1; look < out.length && look - index <= BOLD_ATX_HEADING_CLOSE_MAX; look += 1) {
      const later = out[look]!
      const laterMarker = later.match(/^\s{0,3}(`{3,}|~{3,})/)?.[1]
      if (laterMarker) break
      if ((later.match(/\*\*/g) ?? []).length % 2 !== 1) continue
      const close = /^(.*[^*\s])\*\*\s*$/.exec(later) ?? /^([ \t]*)\*\*[ \t]*$/.exec(later)
      if (!close) break
      out[look] = close[1]!.replace(/\s+$/, '')
      break
    }
  }
  return out
}

// WeChat sometimes wraps a whole section in one <strong> that starts on a short
// standalone label ("**往期文章精选") and closes dozens of paragraphs later
// ("…264万字**"). Bold cannot cross blank lines, so both delimiters render as
// literal asterisks. When the label is its own paragraph, holds no other "*",
// and the next unpaired "**" closes a line far below, bold only the label and
// drop the far closer.
const ORPHAN_STANDALONE_BOLD_RE = /^([ \t]*)\*\*(?![\s*])([^*]+?)\s*$/
const ORPHAN_STANDALONE_BOLD_MAX = 40

function closeOrphanStandaloneBold(lines: string[]): string[] {
  const out = [...lines]
  let fence: string | null = null
  for (let index = 0; index < out.length; index += 1) {
    const line = out[index]!
    const marker = line.match(/^\s{0,3}(`{3,}|~{3,})/)?.[1]
    if (fence) {
      if (marker && marker[0] === fence[0] && marker.length >= fence.length) fence = null
      continue
    }
    if (marker) {
      fence = marker
      continue
    }
    const open = ORPHAN_STANDALONE_BOLD_RE.exec(line)
    if (!open || [...open[2]!].length > ORPHAN_STANDALONE_BOLD_MAX || !SPAN_TEXT_RE.test(open[2]!)) continue
    if (out[index - 1]?.trim() || out[index + 1]?.trim()) continue
    const closer = out.findIndex((later, at) => at > index && (later.match(/\*\*/g) ?? []).length % 2 === 1)
    // A closer this far away means one <strong> wrapped a whole section;
    // bold only the label and drop the far closer. Anything else is left alone.
    if (closer < 0) continue
    const close = /^(.*[^*\s])\*\*\s*$/.exec(out[closer]!)
    if (!close || closer - index <= SPAN_MAX_LINES * 2) continue
    out[closer] = close[1]!
    out[index] = `${open[1]}**${open[2]}**`
  }
  return out
}

// Turndown sometimes opens bold inside a link label and closes it after the
// href: "[**label](url)**". Closing inside the label ("[**label**](url)") is the
// form that survives CJK text before the link; wrapping the whole link
// ("**[label](url)**") fails CommonMark left-flanking after letters.
// WeChat also glues the closer into the href ("[**label](url#wechat_redirect**)").
const BOLD_STRADDLE_LINK_RE =
  /\[(\*\*|__)([^\]*\n]+)\]\(([^)\s]+)((?:\s+"[^"]*")?)\)\1/g
const BOLD_CLOSE_INSIDE_HREF_RE =
  /\[(\*\*|__)([^\]*\n]+)\]\(([^)\s]*?)\1((?:\s+"[^"]*")?)\)/g

function fixBoldStraddlingLinks(line: string): string {
  if (!line.includes('[**') && !line.includes('[__')) return line
  return line
    .replace(BOLD_CLOSE_INSIDE_HREF_RE, '[$1$2$1]($3)$4')
    .replace(BOLD_STRADDLE_LINK_RE, '[$1$2$1]($3)$4')
}

// WeChat / Turndown turns footnote markers into "\**[1-2\]**" or leaves
// "\[5\]" inside an otherwise fine bold span. Digits-only citations never
// need bold or escapes; strip the noise so the markers read as "[1-2]".
function unwrapEscapedCitationMarkers(line: string): string {
  return (
    line
      // "\**[1-2\]**" / "\**[6\]"：Turndown escaped a bold citation marker.
      .replace(/\\\*\*\[(\d+(?:\s*[-–—,，]\s*\d+)*)\\?\](?:\*\*)?/g, '[$1]')
      // "\[5\]" left inside an otherwise normal bold span.
      .replace(/\\\[(\d+(?:\s*[-–—,，]\s*\d+)*)\\\]/g, '[$1]')
  )
}

// WeChat credit lines such as "**来源|观察者网" often lose the closing "**" when
// a thematic break (`* * *`) follows: Turndown opens <strong> and never closes
// it. Close the run when the body matches a credit/provenance label and holds
// no other asterisks (attribution is kept; only the orphan delimiter is fixed).
const ORPHAN_CREDIT_BOLD_RE =
  /^\*\*((?:来源|文章来源|资料来源|内容来源|图片(?:来源)?|题图|配图|封面|作者|文|编辑|责编|责任编辑|校对|审核|审校|排版|美编|制作|主播|编辑排版|监制|出品|策划|撰文|摄影|翻译|编译|整理|参考(?:资料|链接|文献)?|原文)\s*[|｜:：/／].+)$/i

function closeOrphanCreditBold(line: string): string {
  const trimmedEnd = line.replace(/\s+$/, '')
  const trailing = line.slice(trimmedEnd.length)
  const match = ORPHAN_CREDIT_BOLD_RE.exec(trimmedEnd)
  if (!match) return line
  const body = match[1]!
  if (body.includes('*')) return line
  return `**${body}**${trailing}`
}

// GFM autolink can swallow fullwidth punctuation / emphasis after a bare URL
// ("https://example.com/path，**bold**" → one giant link). Wrap the URL in
// angle brackets so the boundary is unambiguous. Only stop before CJK
// punctuation or "*", never before CJK letters (paths like "/密码/" stay intact).
// Runs after the HTML-escape pass, so "<https://…>" is not turned into a tag escape.
// mapOutsideCode may hand us a link label without its "](url)"; angle brackets
// stay valid there, unlike rewriting into a nested [url](url).
function terminateBareUrlsBeforeCjkOrEmphasis(text: string): string {
  return text.replace(
    /(?<!<)(https?:\/\/[A-Za-z0-9][-A-Za-z0-9._~:/?#@!$&'()+,;=%[\]]*[A-Za-z0-9_~/#&=%])(?=[\u3000-\u303f\uff00-\uffef*])/g,
    '<$1>',
  )
}

// A footnote plus a parenthetical ("主题[5](见图5)") is not a markdown
// link: the href has no scheme, path, or anchor. Escape the opening paren so
// CommonMark keeps the citation and "见图" text literal. Real URLs, mailto,
// anchors, relative paths (including Xiaohongshu /search_result topic links)
// and protocol-relative hrefs are left alone.
const NAVIGABLE_HREF_RE = /^(?:[a-zA-Z][a-zA-Z0-9+.-]*:|\/\/|[/#.]|(?:www\.)?[A-Za-z0-9][A-Za-z0-9.-]*\.[A-Za-z]{2,}(?:[/?#]|$))/

function isNavigableHref(href: string): boolean {
  return NAVIGABLE_HREF_RE.test(href.trim())
}

function unwrapNonUrlMarkdownLinks(line: string): string {
  if (!line.includes('](')) return line
  return line.replace(
    /(`+[^`]*?`+)|(?<![!\\])\[((?:\\.|[^\]])+)\]\(([^)\s]+)((?:\s+"[^"]*")?)\)/g,
    (match, code: string | undefined, text: string | undefined, href: string | undefined, title: string | undefined) => {
      if (code || !href || isNavigableHref(href)) return match
      return `[${text}]\\(${href}${title ?? ''})`
    },
  )
}

function normalizeLine(input: string): string {
  if (!input.trim()) return input
  const line = dropEmptyAndPunctuationBold(detachBoldFromImages(unwrapEscapedCitationMarkers(closeOrphanCreditBold(input))))
  const isTableRow = /^\s*\|/.test(line)
  // Empty-text links ([](url), or "[ ](url)" left by badge images GitHub
  // READMEs wrap in links) are invisible; keep a title as the label or drop them.
  const withoutEmptyLinks = /\[[ \t\u00a0]*\]\(/.test(line)
    ? line.replace(/(?<![!\]\\])\[[ \t\u00a0]*\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g, (_match, url: string, title: string | undefined) =>
        title?.trim() ? `[${title.trim()}](${url})` : '',
      )
    : line
  let result = mapOutsideCode(unwrapNonUrlMarkdownLinks(unwrapRedirectLinksInLine(withoutEmptyLinks)), (text) =>
    text
      // Intraword "_" can never open emphasis; "\_" is noise.
      .replace(/(?<=[\p{L}\p{N}])\\_(?=[\p{L}\p{N}])/gu, '_')
      // Text that merely looks like a tag (<role>, <OOV>) would be swallowed as HTML.
      // An even run of backslashes before it ("C:\\Users\\<you>") is escaped
      // backslashes, not an escaped "<", so the tag still needs escaping.
      .replace(/(?<=(?:^|[^\\])(?:\\\\)*)<(\/?)([A-Za-z][\w-]*)(?=[\s/>])([^<>]*)>/g, (match, _slash: string, name: string) =>
        ALLOWED_INLINE_HTML.has(name.toLowerCase()) ? match : `\\${match}`,
      ),
  )
  // After HTML escaping: terminate bare URLs that sit flush against CJK / "*".
  result = mapOutsideCode(result, terminateBareUrlsBeforeCjkOrEmphasis)
  // "1\." only needs escaping where it would start an ordered list.
  result = result.replace(/^(\s{0,3}#{1,6}\s+|\s*(?:>\s*)*(?:\*\*|\*|__)\s*)(\d+)\\\./, '$1$2.')
  // A text bullet ("•**22\\. …" / "⭐️**1\\. …") is not a list marker, so the number after it cannot start a list.
  result = result.replace(
    /^(\s*(?:>\s*)*(?:[•·▪◦●○■□►▶➤★☆⭐→]|\p{Extended_Pictographic})(?:\p{Emoji_Modifier}|\uFE0F|\u20E3)*\s*(?:\*\*|\*|__)?\s*)(\d+)\\\./u,
    '$1$2.',
  )
  // Mid-line bold numbers ("… 与 **7\\. 5V 指示灯**") never start a list either.
  result = mapOutsideCode(result, (text) => text.replace(/(\S\s+(?:\*\*|__))(\d+)\\\.(?=\s)/g, '$1$2.'))
  // Turndown escapes "0. " at the start of every text node, so a number glued to
  // the text before it ("发生率为0\\. 2％") gets escaped mid-line too.
  result = mapOutsideCode(result, (text) => text.replace(/(?<=[^\s\d*_>\\])(\d+)\\\./gu, '$1.'))
  // Mid-line " … 1\\. foo" after whitespace also cannot start a CommonMark list (only
  // line-start can). Keep line-start / quote-start escapes; strip only inside the
  // remainder after an optional blockquote / list / heading prefix. Table rows use
  // the dedicated cell rule below (so an escaped "\\|" does not false-trigger).
  if (!isTableRow)
    result = result.replace(
      /^(\s*(?:>\s*)*(?:(?:[-*+]|\d+[.)])\s+)?(?:#{1,6}\s+)?)([\s\S]*)$/,
      (_m, prefix: string, rest: string) =>
        prefix + mapOutsideCode(rest, (text) => text.replace(/(?<=\S\s+)(\d+)\\\./g, '$1.')),
    )
  // A table cell can never start a list, so "| 1\\. 分子与上样表征 |" needs no escape.
  if (isTableRow) result = mapOutsideCode(result, (text) => text.replace(/((?:^|[^\\])\|[ \t]*(?:\*\*|__)?[ \t]*)(\d+)\\\./g, '$1$2.'))
  // A "*" with whitespace on both sides can neither open nor close emphasis, so
  // "\\*" mid-line ("f(t) \\* r") is noise. Keep it at the start of a line, a
  // quote, or a list item, where "* " would start a list. Mid-line "\\*" in
  // an indented block is also unescaped: a backslash there is literal, so
  // leaving it would show "\\*" in a code snippet (WeChat pastes often indent
  // with nbsp).
  result = result.replace(/^(\s*(?:>\s*)*(?:(?:[-*+]|\d+[.)])\s+)?(?:\\\*\s+)?)([\s\S]*)$/, (_m, prefix: string, rest: string) =>
    prefix + mapOutsideCode(rest, (text) => text.replace(/(?<=\s|^)\\\*(?=\s|$)/g, (match, offset: number) => (offset === 0 && !prefix ? match : '*'))),
  )
  result = fixEmphasisFlanking(result)
  // Repair after flanking: flanking can leave "[**label](url)**" (open inside
  // the label, close after the href). Close the bold inside the label.
  result = fixBoldStraddlingLinks(result)
  // Defuddle / editors pad inline markup (incl. code spans and links) before full-width punctuation.
  result = result.replace(MARKUP_CLOSE_BEFORE_PUNCT, '$1$2').replace(PUNCT_BEFORE_MARKUP_OPEN, '$1$2')
  // The edge-image split ran on the raw line; the rules since (empty-bold drop,
  // flanking fixes) can still leave "**text![](a) <!-- … -->**" behind, which a
  // second normalize pass would split. Split it now so the pass is idempotent.
  if (!isTableRow) result = closeBoldBeforeEdgeImagesOnce(result)
  if (!isTableRow && !/^\s*(?:[-*+]|\d+[.)]|>|#{1,6})\s/.test(result)) result = separateImages(result)
  // A line made only of dropped empty links ("[](badge) [](badge)") is blank.
  return result.trim() ? result : ''
}

// WeChat wraps images in their own, often empty, <strong> runs, so a bold
// delimiter run ends up touching the image ("**点亮支持一下**![](a)********",
// "**点亮支持一下****![](a)**"). Merging those runs pulls the image into the
// bold span or leaves "****" behind the image. A block image is never part of
// a bold span: drop every run that touches an image and re-close each text
// piece on its own. Lines with only images, code spans, escaped or odd-length
// runs, or bold that really spans an image are left to the other rules.
const IMAGE_SPLIT_RE = new RegExp(`(${IMAGE_UNIT_RE})`, 'g')

function detachBoldFromImages(line: string): string {
  if (!canCloseBoldBeforeEdgeImages(line)) return line
  const edge = closeBoldBeforeEdgeImages(line)
  if (edge !== line) return edge
  const parts = line.split(IMAGE_SPLIT_RE)
  if (parts.length < 3) return line
  const last = parts.length - 1
  let touched = false
  let hasText = false
  const out = [...parts]
  for (let index = 0; index <= last; index += 2) {
    let text = parts[index] ?? ''
    const lead = index > 0 ? /^\*+/.exec(text)?.[0] ?? '' : ''
    const trail = index < last ? /\*+$/.exec(text.slice(lead.length))?.[0] ?? '' : ''
    if (lead.length % 2 === 1 || trail.length % 2 === 1) return line
    if (lead || trail) touched = true
    text = text.slice(lead.length, text.length - trail.length)
    // Whatever is left between images is only empty bold ("** **").
    if (/^[\s*]*$/.test(text)) {
      out[index] = text.replace(/\*/g, '')
      continue
    }
    const runs = text.match(/\*+/g) ?? []
    if (runs.some((run) => run.length !== 2 && run.length !== 4)) return line
    const open = runs.reduce((sum, run) => sum + run.length / 2, 0) % 2 === 1
    // A run of n "**" counts as one delimiter when n is odd ("**", "******"),
    // as empty bold otherwise ("****").
    const leadOpens = (lead.length / 2) % 2 === 1
    const trailCloses = (trail.length / 2) % 2 === 1
    if (open) {
      // Re-close on the side that faced the image; a piece whose pairing
      // only works across the image is real bold around an inline icon.
      if (trail && (!lead || (trailCloses && !leadOpens))) text = text.replace(/(\s*)$/, '**$1')
      else if (lead && (!trail || (leadOpens && !trailCloses))) text = text.replace(/^(\s*)/, '$1**')
      else return line
    } else if (leadOpens && trailCloses) {
      // Bold that sat between two images ("![](a)**在看**![](b)") keeps its pair.
      text = text.replace(/^(\s*)([\s\S]*?)(\s*)$/, '$1**$2**$3')
    }
    if (text.trim()) hasText = true
    out[index] = text
  }
  return touched && hasText ? out.join('') : line
}

const HSPACE = String.raw`[^\S\r\n]`

// One <strong> that holds both the text and a block image at its edge
// ("**点亮支持一下![](a) <!-- … -->**", "**![](a)关注我们**") puts the image in
// the bold run, glued to the text. Close the bold around the text alone so the
// image can stand as its own block. Inline formula images stay in the run.
// WeChat pads the run with no-break spaces ("…-->\u00a0**") and empty bold
// pairs ("…-->******", "******![](a)…"), so any horizontal whitespace and
// "****" next to the outer delimiters count as padding.
const EMPTY_BOLD = String.raw`(?:\*{4}${HSPACE}*)*`
const BOLD_TEXT_THEN_IMAGES_RE = new RegExp(
  String.raw`^(\s*)${EMPTY_BOLD}\*\*([^*]*?[^\s*[(][^*]*?)${HSPACE}*((?:${IMAGE_UNIT_RE}${HSPACE}*)+)\*\*${HSPACE}*${EMPTY_BOLD}$`,
)
const BOLD_IMAGES_THEN_TEXT_RE = new RegExp(
  // The text may not start with "<!--": that is the image's own resource
  // comment ("**![](a) <!-- … -->**"), not text after the image.
  String.raw`^(\s*)${EMPTY_BOLD}\*\*${HSPACE}*((?:${IMAGE_UNIT_RE}${HSPACE}*)+?)${HSPACE}*((?!<!--)[^*\s\])][^*]*?)\*\*${HSPACE}*${EMPTY_BOLD}$`,
)

// A leading bold-wrapped block image with more text on the same line, when the
// strict images-then-text run does not match: either the bold closes right
// after the image ("**![](a) <!-- ... -->** **section**-*note*"), or the opener
// also covers a title that then merges with an italic
// ("**![](a) <!-- ... -->title-***note*").
const BOLD_IMAGES_CLOSED_THEN_REST_RE = new RegExp(
  String.raw`^(\s*)${EMPTY_BOLD}\*\*${HSPACE}*((?:${IMAGE_UNIT_RE}${HSPACE}*)+?)${HSPACE}*\*\*${HSPACE}*(\S[\s\S]*)$`,
)
const BOLD_IMAGES_THEN_REST_RE = new RegExp(
  String.raw`^(\s*)${EMPTY_BOLD}\*\*${HSPACE}*((?:${IMAGE_UNIT_RE}${HSPACE}*)+?)${HSPACE}*((?!<!--)[^*\s\])][\s\S]*)$`,
)

function canCloseBoldBeforeEdgeImages(line: string): boolean {
  return line.includes('![') && line.includes('**') && !line.includes('`') && !line.includes('\\*')
}

function closeBoldBeforeEdgeImagesOnce(line: string): string {
  return canCloseBoldBeforeEdgeImages(line) ? closeBoldBeforeEdgeImages(line) : line
}

function closeBoldBeforeEdgeImages(line: string): string {
  const isBlockImages = (images: string) =>
    (images.match(new RegExp(IMAGE_UNIT_RE, 'g')) ?? []).every((image) => !isInlineFormulaImageAlt(markdownImageAlt(image), EDGE_FORMULA))
  const textFirst = BOLD_TEXT_THEN_IMAGES_RE.exec(line)
  if (textFirst && isBlockImages(textFirst[3] ?? '')) {
    return `${textFirst[1]}**${(textFirst[2] ?? '').trimEnd()}** ${(textFirst[3] ?? '').trim()}`
  }
  const imagesFirst = BOLD_IMAGES_THEN_TEXT_RE.exec(line)
  if (imagesFirst && isBlockImages(imagesFirst[2] ?? '')) {
    return `${imagesFirst[1]}${(imagesFirst[2] ?? '').trim()} **${(imagesFirst[3] ?? '').trimEnd()}**`
  }
  // WeChat section intros: a block image in its own <strong> sits on
  // the same line as the following title, or the <strong> also covers the title
  // and merges with a following italic. Unwrap the images and leave the title
  // for separateImages to split into its own paragraph.
  const restHasText = (value: string) => value.replace(new RegExp(IMAGE_UNIT_RE, 'g'), '').replace(/[\s*_]/g, '').length > 0
  const closedThenRest = BOLD_IMAGES_CLOSED_THEN_REST_RE.exec(line)
  if (closedThenRest && isBlockImages(closedThenRest[2] ?? '') && restHasText(closedThenRest[3] ?? '')) {
    const rest = (closedThenRest[3] ?? '').trim()
    if (rest) return `${closedThenRest[1]}${(closedThenRest[2] ?? '').trim()} ${rest}`
  }
  const imagesThenRest = BOLD_IMAGES_THEN_REST_RE.exec(line)
  if (imagesThenRest && isBlockImages(imagesThenRest[2] ?? '') && restHasText(imagesThenRest[3] ?? '')) {
    const rest = (imagesThenRest[3] ?? '').trim()
    if (rest) {
      const text = /^\*\*|^__/.test(rest) ? rest : `**${rest}`
      return `${imagesThenRest[1]}${(imagesThenRest[2] ?? '').trim()} ${text}`
    }
  }
  return line
}

// Apply fn to the parts of a line outside inline code spans and link targets.
function mapOutsideCode(line: string, fn: (text: string) => string): string {
  return line
    .split(/(`+[^`]*?`+|\]\([^)]*\)|<!--[\s\S]*?-->)/)
    .map((part, index) => (index % 2 === 1 ? part : fn(part)))
    .join('')
}

// An image glued to text on the same line becomes its own paragraph, so the
// image renders as a block and the caption/text stays readable. Images that sit
// mid-sentence between text on both sides are left alone (likely inline icons).
const LEADING_IMAGE_RE = new RegExp(`^(${IMAGE_UNIT_RE})[ \\t]*(?=\\S)(?!<!--)`)
const TRAILING_IMAGE_RE = new RegExp(`(\\S)[ \\t]*((?:${IMAGE_UNIT_RE}[ \\t]*)+)$`)
const EDGE_FORMULA = { singleLetter: false }

function separateImages(line: string, depth = 0): string {
  const indent = /^\s*/.exec(line)?.[0] ?? ''
  let rest = line.slice(indent.length)
  const leading: string[] = []
  let match: RegExpExecArray | null
  while ((match = LEADING_IMAGE_RE.exec(rest))) {
    if (isInlineFormulaImageAlt(markdownImageAlt(match[1] ?? ''), EDGE_FORMULA)) break
    leading.push(match[1] ?? '')
    rest = rest.slice(match[0].length)
  }
  // A row of images with no text stays one line (galleries).
  if (leading.length && !rest.replace(new RegExp(IMAGE_UNIT_RE, 'g'), '').trim()) return line
  let tail = ''
  const trailing = TRAILING_IMAGE_RE.exec(rest)
  const trailingImages = trailing ? (trailing[2] ?? '').match(new RegExp(IMAGE_UNIT_RE, 'g')) ?? [] : []
  if (trailing && !trailingImages.every((image) => isInlineFormulaImageAlt(markdownImageAlt(image), EDGE_FORMULA))) {
    tail = (trailing[2] ?? '').trim()
    rest = rest.slice(0, trailing.index + 1)
  }
  if (!leading.length && !tail) return line
  const parts = [leading.join(' '), rest.trim(), tail].filter(Boolean).map((part) => indent + part)
  const result = parts.join('\n\n')
  const split = depth < 4 ? result.split('\n\n').map((part) => separateImages(part, depth + 1)).join('\n\n') : result
  if (depth > 0) return split
  // Bold that only wrapped images ("**![](a)**") leaves bare "**" pieces once split.
  return split
    .split('\n\n')
    .filter((part) => !/^\s*\*{1,4}\s*$/.test(part))
    .join('\n\n')
}

const BRACKET_PAIRS: Record<string, string> = { '）': '（', '》': '《', '」': '「', '』': '『', '】': '【', '”': '“', '’': '‘', ')': '(' }

type Run = { start: number; length: number }

// CommonMark only closes "**" when it is right-flanking: "**切换。**有时" fails
// because the closer sits between punctuation and a letter, and the asterisks
// show up literally. Move boundary punctuation/whitespace outside the pair so
// both delimiters flank correctly. Only lines whose runs pair up cleanly are
// touched.
function fixEmphasisFlanking(line: string): string {
  let text = line
  // "**2.****在…**" — an adjacent close+open of bold is one bold span.
  text = text.replace(/(?<=\S)\*\*\*\*(?=\S)/g, '')
  text = mergeBoldNestedInBoldItalic(text)
  text = splitGluedBoldItalic(text)
  text = splitEmptyBoldBetweenItalics(text)
  text = closeDanglingBoldItalicLabel(text)
  text = joinAdjacentItalics(text)
  for (const size of [2, 1]) text = fixRunsOfSize(text, size)
  return text
}

// "***01**.***" — WeChat wraps a numbered heading as
// <strong><em><strong>01</strong>.</em></strong>; the inner bold closes early and
// the final "***" can only close the italic, leaving a literal "**". The whole
// run is bold+italic already, so drop the redundant inner bold: "***01.***".
// The same happens with several inner toggles of one kind, e.g. a letter-spaced
// "END" sign <em><strong>E</strong>N<strong>D</strong></em> ("***E**N**D***")
// or <strong><em>E</em>N<em>D</em></strong> ("***E*N*D***"): drop them all.
const BOLD_IN_BOLD_ITALIC_RE =
  /(?<![^\s\p{P}]|\*)\*\*\*(?=[^\s*])((?:[^*\n]*?[^\s*\\]\*{1,2}(?!\*))+[^*\n]*?[^\s*\\])\*\*\*(?![*\p{L}\p{N}])/gu

function mergeBoldNestedInBoldItalic(line: string): string {
  if (!line.includes('***')) return line
  const masked = maskProtected(line)
  let out = ''
  let cursor = 0
  for (const match of masked.matchAll(BOLD_IN_BOLD_ITALIC_RE)) {
    const start = match.index
    if (line.slice(start, start + match[0].length) !== match[0]) continue
    const inner = match[1] ?? ''
    const runs = new Set(inner.match(/\*+/g)?.map((run) => run.length))
    if (runs.size !== 1) continue
    out += `${line.slice(cursor, start)}***${inner.replace(/\*+/g, '')}***`
    cursor = start + match[0].length
  }
  return cursor ? out + line.slice(cursor) : line
}

// "**Basic local alignment search tool.***Journal of Molecular Biology.* 1990."
// — a reference list (<strong>title.</strong><em>journal.</em>) glues the bold
// close to the italic open. A "***" after punctuation and before a letter can
// only open, so the bold never closes and the line renders raw. Move the
// punctuation out of the bold: "**…tool**.*Journal…*".
const GLUED_BOLD_ITALIC_RE =
  /(?<![^\s\p{P}])\*\*(?=[^\s*])([^*\n]*?[^\s*\p{P}])(\p{P}+)\*\*\*(?=[\p{L}\p{N}])([^*\n]*?[^\s*\\])\*(?![*\p{L}\p{N}])/gu

function splitGluedBoldItalic(line: string): string {
  if (!line.includes('***')) return line
  const masked = maskProtected(line)
  let out = ''
  let cursor = 0
  for (const match of masked.matchAll(GLUED_BOLD_ITALIC_RE)) {
    const start = match.index
    if (line.slice(start, start + match[0].length) !== match[0]) continue
    const [, bold = '', punct = '', italic = ''] = match
    out += `${line.slice(cursor, start)}**${bold}**${punct}*${italic}*`
    cursor = start + match[0].length
  }
  return cursor ? out + line.slice(cursor) : line
}

// "***Learning*: What..." — WeChat <strong><em>Learning</em>:</strong> closes
// the italic and drops the bold closer, leaving an unclosed "**" before the
// colon. Finish the bold-italic run and keep the colon outside: "***Learning***:".
const DANGLING_BOLD_ITALIC_LABEL_RE =
  /(?<![\\*])\*\*\*(?!\*)([^\s*][^*\n]*?[^\s*]|[^\s*\n])\*(?!\*)([:：])/g

function closeDanglingBoldItalicLabel(line: string): string {
  if (!line.includes('***')) return line
  const masked = maskProtected(line)
  let out = ''
  let cursor = 0
  for (const match of masked.matchAll(DANGLING_BOLD_ITALIC_LABEL_RE)) {
    const start = match.index
    if (start === undefined || line.slice(start, start + match[0].length) !== match[0]) continue
    const [, label = '', colon = ':'] = match
    out += `${line.slice(cursor, start)}***${label}***${colon}`
    cursor = start + match[0].length
  }
  return cursor ? out + line.slice(cursor) : line
}

// "*本篇结论：…。*** *2026-01-02…*" — an empty <strong> between two <em> runs
// glues the italic closer to "**", leaving a "***" that never closes. Drop the empty bold and keep both italics: "*…。* *2026…*".
// Require a real italic open/close on both sides so "***bold italic*** *next*"
// stays untouched.
const EMPTY_BOLD_BETWEEN_ITALICS_RE =
  /(?<![*\\])\*(?=[^\s*])([^*]+?[^\s*\\])\*{3}(\s+)\*(?=[^\s*])([^*]+?[^\s*\\])\*(?![*])/g

function splitEmptyBoldBetweenItalics(line: string): string {
  if (!line.includes('***')) return line
  const masked = maskProtected(line)
  let out = ''
  let cursor = 0
  for (const match of masked.matchAll(EMPTY_BOLD_BETWEEN_ITALICS_RE)) {
    const start = match.index
    if (line.slice(start, start + match[0].length) !== match[0]) continue
    const [, left = '', gap = ' ', right = ''] = match
    out += `${line.slice(cursor, start)}*${left}*${gap}*${right}*`
    cursor = start + match[0].length
  }
  return cursor ? out + line.slice(cursor) : line
}

// "*Generative AI**and Jobs*" — two italic spans back to back. Turndown drops
// an inline <em> that only holds a space, so the gap between two italic runs
// vanishes and the "**" in between is read as a bold delimiter. Join them into
// one span, restoring the word gap when both sides are Latin text.
const ADJACENT_ITALICS_RE = /(?<![*\\A-Za-z0-9])\*(?=[^\s*])([^*]*?[^\s*\\])\*\*(?=[^\s*])([^*]*?[^\s*\\])\*(?![*A-Za-z0-9])/g

function joinAdjacentItalics(line: string): string {
  let text = line
  for (let pass = 0; pass < 5; pass += 1) {
    const masked = maskProtected(text)
    let changed = false
    let out = ''
    let cursor = 0
    for (const match of masked.matchAll(ADJACENT_ITALICS_RE)) {
      const start = match.index
      const original = text.slice(start, start + match[0].length)
      // Skip matches that only exist because protected parts were blanked out.
      if (original !== match[0]) continue
      const [, left = '', right = ''] = match
      const gap = /[A-Za-z0-9,.;:!?)]$/.test(left) && /^[A-Za-z0-9(]/.test(right) ? ' ' : ''
      out += `${text.slice(cursor, start)}*${left}${gap}${right}*`
      cursor = start + match[0].length
      changed = true
    }
    if (!changed) break
    text = out + text.slice(cursor)
  }
  return text
}

function fixRunsOfSize(line: string, size: number): string {
  const masked = maskProtected(line)
  const runs: Run[] = []
  const re = /\*+/g
  let match: RegExpExecArray | null
  while ((match = re.exec(masked))) {
    if (match[0].length !== size) {
      // Skip *** (and longer) runs instead of abandoning the line. A keyword
      // line like "**标签：**Foo、***Bar***" still has well-paired ** that
      // need rebalancing; aborting would leave the colon-flanking ** literal.
      continue
    }
    if (match.index > 0 && masked[match.index - 1] === '\\') continue
    runs.push({ length: size, start: match.index })
  }
  if (runs.length < 2 || runs.length % 2 !== 0) return line

  let result = ''
  let cursor = 0
  for (let index = 0; index < runs.length; index += 2) {
    const open = runs[index]!
    const close = runs[index + 1]!
    const inner = line.slice(open.start + size, close.start)
    const before = line.slice(cursor, open.start)
    const delimiter = '*'.repeat(size)
    const fixed = rebalance(before, inner, line.slice(close.start + size, runs[index + 2]?.start ?? line.length), delimiter)
    result += fixed.before + fixed.span
    cursor = close.start + size
  }
  return result + line.slice(cursor)
}

function rebalance(before: string, inner: string, after: string, delimiter: string): { before: string; span: string } {
  const prev = before.slice(-1)
  const next = after.slice(0, 1)
  let lead = ''
  let body = inner
  let trail = ''
  const openerOk = () => isLeftFlanking(lead ? lead.slice(-1) : prev, body.slice(0, 1))
  const closerOk = () => isRightFlanking(body.slice(-1), trail ? trail.slice(0, 1) : next)
  // A backslash escape ("\[2\]") moves as one unit: splitting it would leave
  // "\**[2\]**", escaping the delimiter instead of the bracket.
  while (body && !openerOk() && (SPACE_RE.test(body[0]!) || PUNCT_RE.test(body[0]!))) {
    const size = leadingEscapeLength(body)
    lead += body.slice(0, size)
    body = body.slice(size)
  }
  while (body && !closerOk() && (SPACE_RE.test(body.slice(-1)) || PUNCT_RE.test(body.slice(-1)))) {
    const size = trailingEscapeLength(body)
    trail = body.slice(-size) + trail
    body = body.slice(0, -size)
  }
  // "**《老人与海》**问世" -> "《**老人与海**》问世": keep paired brackets together.
  const opener = BRACKET_PAIRS[trail[0] ?? '']
  if (opener && body.startsWith(opener) && body.length > 1) {
    lead += opener
    body = body.slice(1)
  }
  // "**[2]**。" -> "[**2**]。": when the opening bracket had to leave the pair,
  // its closing bracket goes along so the mark reads "[2]", not "[" + "2]".
  const closer = closingBracketFor(lead)
  if (!trail && closer && body.endsWith(closer) && body.length > closer.length && trailingEscapeLength(body) === closer.length) {
    trail = closer
    body = body.slice(0, -closer.length)
  }
  if (body === inner) return { before, span: `${delimiter}${inner}${delimiter}` }
  if (!body.trim() || !openerOk() || !closerOk()) return { before, span: `${delimiter}${inner}${delimiter}` }
  return { before, span: `${lead}${delimiter}${body}${delimiter}${trail}` }
}

const ESCAPABLE_RE = /[!-/:-@[-`{-~]/

const CLOSING_BRACKETS: Record<string, string> = {
  ...Object.fromEntries(Object.entries(BRACKET_PAIRS).map(([close, open]) => [open, close])),
  '[': ']',
}

// The closing bracket matching the opening bracket at the end of lead ("\[" pairs with "\]").
function closingBracketFor(lead: string): string | null {
  const close = CLOSING_BRACKETS[lead.slice(-1)]
  if (!close) return null
  const escaped = lead.length >= 2 && lead.slice(-2, -1) === '\\' && trailingEscapeLength(lead) === 2
  return escaped ? `\\${close}` : close
}

function leadingEscapeLength(body: string): number {
  return body[0] === '\\' && ESCAPABLE_RE.test(body[1] ?? '') ? 2 : 1
}

// "…\]" ends in an escaped "]" when an odd number of backslashes precede it.
function trailingEscapeLength(body: string): number {
  if (!ESCAPABLE_RE.test(body.slice(-1))) return 1
  let slashes = 0
  for (let index = body.length - 2; index >= 0 && body[index] === '\\'; index -= 1) slashes += 1
  return slashes % 2 === 1 ? 2 : 1
}

function isLeftFlanking(prev: string, next: string): boolean {
  if (!next || SPACE_RE.test(next)) return false
  if (!PUNCT_RE.test(next)) return true
  return !prev || SPACE_RE.test(prev) || PUNCT_RE.test(prev)
}

function isRightFlanking(prev: string, next: string): boolean {
  if (!prev || SPACE_RE.test(prev)) return false
  if (!PUNCT_RE.test(prev)) return true
  return !next || SPACE_RE.test(next) || PUNCT_RE.test(next)
}

// Replace code spans, link targets, comments and a leading list marker with
// same-length filler so their asterisks are ignored.
function maskProtected(line: string): string {
  return line
    .replace(/`+[^`]*?`+|\]\([^)]*\)|<!--[\s\S]*?-->/g, (part) => ' '.repeat(part.length))
    .replace(/^(\s*)[-*+](?=\s)/, (part) => ' '.repeat(part.length))
}

// Chinese layout left by WeChat spans: "规定 ：" / "规定 》" (a space before a
// closing full-width mark), letter-spaced section labels ("案  情：") and a
// standalone label line ("法院裁判：") whose bold/colour was lost; an ordered
// list whose first marker got escaped ("1\\. …" then "2. …").
const CJK_CHAR = '\\u3400-\\u9fff'
const SPACE_BEFORE_CLOSING_RE = new RegExp(`([${CJK_CHAR}》」』”）】])[ \\t\\u3000]+(?=[：；，。、》」』）】！？])`, 'g')
const SPACED_LABEL_RE = new RegExp(`^[${CJK_CHAR}](?:[ \\t\\u3000]+[${CJK_CHAR}])+[ \\t]*[：:]$`)
const LABEL_LINE_RE =
  /^(?:[“"「][^”"」]{1,8}[”"」])?(?:基本案情|案情|案情简介|法院裁判|裁判要旨|裁判理由|裁判结果|相关法条|争议焦点|编者后记|编者按|关键词|典型意义)[：:]$/
const LEGAL_LEAD_RE = /^(裁判要旨|基本案情|裁判理由|裁判结果|相关法条|争议焦点|关键词)([：:])(?=\S)/

function fixCjkLabelLayout(lines: string[]): string[] {
  const out = [...lines]
  let fence: string | null = null
  const orderedStarts: Array<{ index: number; n: number; escaped: boolean }> = []
  for (let index = 0; index < out.length; index += 1) {
    const line = out[index]!
    const marker = line.match(/^\s{0,3}(`{3,}|~{3,})/)?.[1]
    if (fence) {
      if (marker && marker[0] === fence[0] && marker.length >= fence.length) fence = null
      continue
    }
    if (marker) {
      fence = marker
      continue
    }
    if (/^\s{4,}|^\s*(?:[>|]|<!--)/.test(line)) continue
    let text = line.replace(SPACE_BEFORE_CLOSING_RE, '$1')
    const prevBlank = !out[index - 1]?.trim()
    const nextBlank = !out[index + 1]?.trim()
    let label = false
    if (prevBlank && nextBlank && SPACED_LABEL_RE.test(text.trim())) {
      text = text.replace(/[ \t\u3000]+/g, '').trim()
      label = true
    }
    if (prevBlank && nextBlank && (label || LABEL_LINE_RE.test(text.trim()))) text = `**${text.trim()}**`
    else if (prevBlank) text = text.replace(LEGAL_LEAD_RE, '**$1$2**')
    const ordered = prevBlank ? text.match(/^(\d{1,3})(\\?)\.\s/) : null
    if (ordered) orderedStarts.push({ escaped: ordered[2] === '\\', index, n: Number(ordered[1]) })
    out[index] = text
  }
  for (let k = 0; k + 1 < orderedStarts.length; k += 1) {
    const current = orderedStarts[k]!
    const next = orderedStarts[k + 1]!
    if (current.escaped && next.n === current.n + 1 && !next.escaped)
      out[current.index] = out[current.index]!.replace(/^(\d{1,3})\\\./, '$1.')
  }
  return out
}

// Discourse image lightbox rendered as a multi-line link (fallback when the HTML
// pass did not catch it):
//   [\n\n![alt](img) <!-- meta -->\n\nname1883×750 87.8 KB\n\n](https://.../original/x.png "name")
// -> ![alt](img) <!-- meta -->   (the inner image is the one already stored).
const DISCOURSE_LIGHTBOX_MD_RE =
  /^\[[ \t]*\n\s*\n(!\[[^\]\n]*\]\([^)\n]+\)(?:[ \t]*<!--[^\n]*?-->)?)[ \t]*\n\s*\n(?:[^\n]*?\d+\s*[×x]\s*\d+(?:\s+[\d.]+\s*[KMG]?B)?[ \t]*\n\s*\n)?\]\((?:https?:)?\/\/[^)\s]+(?:\s+"[^"\n]*")?\)[ \t]*$/gm

function unwrapDiscourseLightboxMarkdown(markdown: string): string {
  if (!markdown.includes('](')) return markdown
  return markdown.replace(DISCOURSE_LIGHTBOX_MD_RE, '$1')
}
