import type TurndownService from 'turndown'

// Rich-text editors (WeChat's 135 editor and friends) nest the same inline
// style inside itself — <strong><span><strong>类型</strong></span>：…</strong> —
// and bold the text inside inline <code>. Turndown emits a delimiter pair per
// element, so those turn into "****类型****" or "`**name**`" (literal stars
// inside a code span). A style nested in the same style, or any emphasis
// inside inline code, adds nothing: keep only its content.
const BOLD_TAGS = new Set(['B', 'STRONG'])
const ITALIC_TAGS = new Set(['EM', 'I'])

export function useFlatInlineFormatting(service: TurndownService): void {
  // A Markdown heading is a single line, but article HTML breaks long titles
  // with <br> (or nests <p>s) inside <h1>…<h6>: "# 上线：\n说话人分离…" leaves
  // the second half as a stray paragraph and "<h1><p>a</p>…" an empty "#".
  // Join the heading's lines into one.
  service.addRule('singleLineHeading', {
    filter: ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'],
    replacement: (content, node, options) => {
      const level = Number(node.nodeName.charAt(1))
      const text = content.includes('\n') ? joinHeadingLines(content) : content
      if (options.headingStyle === 'setext' && level < 3) {
        return `\n\n${text}\n${(level === 1 ? '=' : '-').repeat(text.length)}\n\n`
      }
      return `\n\n${'#'.repeat(level)} ${text}\n\n`
    },
  })
  // A line break at the edge of a styled run (<strong>标题：<br></strong>, or an
  // X Article bold range that ends on its "\n") puts the closing "**" at the
  // start of the next line, where it can no longer close. Keep the break and
  // any edge whitespace outside the delimiters. Registered first so the
  // nested-style rule below still wins for nested runs.
  service.addRule('emphasisEdgeWhitespace', {
    filter: (node) => BOLD_TAGS.has(node.nodeName) || ITALIC_TAGS.has(node.nodeName),
    replacement: (content, node, options) => {
      if (!content.trim()) return ''
      const delimiter = BOLD_TAGS.has(node.nodeName) ? (options.strongDelimiter ?? '**') : (options.emDelimiter ?? '_')
      const [, leading = '', core = '', trailing = ''] = /^(\s*)([\s\S]*?)(\s*)$/.exec(content) ?? []
      return `${leading}${delimiter}${core}${delimiter}${trailing}`
    },
  })
  // Some editors write a code sample as a bare <code> (no <pre>) with a <br>
  // per line. Turndown renders <code> as an inline span and folds each break
  // into spaces ("`# CLI   dsh-purge --status   …`"); keep it a code block.
  service.addRule('multiLineBareCode', {
    filter: (node) => node.nodeName === 'CODE' && !hasAncestor(node, 'PRE') && isMultiLineCode(node),
    replacement: (_content, node) => {
      const code = codeText(node).replace(/^\n+|\s+$/g, '')
      const fence = '`'.repeat(Math.max(3, ...Array.from(code.matchAll(/`+/g), (match) => match[0].length + 1)))
      return `\n\n${fence}\n${code}\n${fence}\n\n`
    },
  })
  service.addRule('flatNestedInlineFormatting', {
    filter: (node) => {
      const tag = node.nodeName
      const group = BOLD_TAGS.has(tag) ? BOLD_TAGS : ITALIC_TAGS.has(tag) ? ITALIC_TAGS : null
      if (!group) return false
      for (let parent = node.parentNode; parent; parent = parent.parentNode) {
        const name = parent.nodeName
        if (group.has(name) || name === 'CODE') return true
      }
      return false
    },
    replacement: (content) => content,
  })
}

// Full-width punctuation already carries its own spacing ("上线：说话人"); any
// other break becomes a space ("凹非寺 量子位", "Part one Part two").
const FULL_WIDTH_PUNCTUATION = /[\u3000-\u303f\uff00-\uff0f\uff1a-\uff20\uff3b-\uff40\uff5b-\uff65]/

function joinHeadingLines(content: string): string {
  return content
    .replace(/(\S?)\s*\n\s*/g, (_match, before: string) => (FULL_WIDTH_PUNCTUATION.test(before) ? before : `${before} `))
    .trim()
}

function hasAncestor(node: TurndownService.Node, name: string): boolean {
  for (let parent = node.parentNode; parent; parent = parent.parentNode) {
    if (parent.nodeName === name) return true
  }
  return false
}

// At least two non-empty lines separated by <br>.
function isMultiLineCode(node: TurndownService.Node): boolean {
  if (!node.querySelector('br')) return false
  return codeText(node).split('\n').filter((line) => line.trim()).length >= 2
}

// The code's text with <br> as a line break and non-breaking spaces (editors'
// indentation) as plain spaces.
type TextNode = { childNodes: ArrayLike<TextNode>; nodeName: string; nodeType: number; nodeValue: string | null }

function codeText(node: TextNode): string {
  let text = ''
  for (const child of Array.from(node.childNodes)) {
    if (child.nodeName === 'BR') text += '\n'
    else if (child.nodeType === 3) text += (child.nodeValue ?? '').replace(/\u00a0/g, ' ')
    else text += codeText(child)
  }
  return text
}
