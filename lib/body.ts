import { stripClipBoilerplate } from './engine/clipBoilerplate.ts'
import { normalizeClipMarkdownBody } from './engine/clipMarkdownNormalize.ts'

/** A platform's body as a note keeps it: Markdown that reads the same everywhere, self-promotion at its ends gone. */
export function settle(markdown: string): string {
  const settled = normalizeClipMarkdownBody(stripClipBoilerplate((markdown ?? '').trim(), 'generic').markdown)
  return stripClipBoilerplate(settled, 'generic').markdown.trim()
}

export function paragraphs(text: string): string {
  return (text ?? '')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .join('\n\n')
}

export function image(url: string, alt = ''): string {
  return url ? `![${alt}](${url.replace(/\s/g, '%20').replace(/\)/g, '%29')})` : ''
}

/** The body without a first heading that only repeats the title: the note's name says it. */
export function dropTitle(markdown: string, title: string): string {
  const match = /^#{1,2}\s+(.+)\n+/.exec(markdown)
  const squash = (s: string) => s.replace(/[\s#*_`]/g, '')
  if (match && title && squash(match[1]) === squash(title)) return markdown.slice(match[0].length)
  return markdown
}

/**
 * A name for a note that has none of its own (a post whose title is its
 * text): its first sentence, at most 40 characters.
 */
export function shortTitle(title: string): string {
  const text = title.replace(/\s+/g, ' ').trim()
  if ([...text].length <= 40) return text
  const end = /[。！？!?\n]/.exec(text)
  if (end && end.index >= 6 && end.index <= 40) return text.slice(0, end.index + 1).trim()
  const comma = /[，,；;]/.exec(text.slice(8))
  if (comma && comma.index + 8 <= 40) return text.slice(0, comma.index + 8).trim()
  return `${[...text].slice(0, 40).join('').trim()}…`
}

/** A summary for the note's properties: its text without pictures, links or marks, at most 160 characters. */
export function summary(markdown: string): string {
  const text = markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    // An escaped mark (`\\[笑\\]`) is text, any other is Markdown's.
    .replace(/\\([\\`*_{}[\]()#+.!|<>~-])|[#>*_`]/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
  const chars = [...text]
  return chars.length <= 160 ? text : `${chars.slice(0, 160).join('').trim()}…`
}

/** A tag atomd and Obsidian accept: no spaces or marks, not only digits. */
export function tag(name: string): string {
  const cleaned = name.trim().replace(/\s+/g, '_').replace(/[#,，、;；:：!！?？"'“”‘’()（）[\]【】{}<>《》|/\\]/g, '')
  return /^\d+$/.test(cleaned) ? '' : cleaned
}

/** A topic as 抖音 and 快手 write it, often run together: `#旅行#海边`. */
export const HASHTAG = /#([^\s#]{1,30})/g

/** A topic as 微博 and 哔哩哔哩 write it. */
export const TOPIC = /#([^#\n]{1,40}?)#/g

/** The `#话题#`s of a post, as tags. */
export function topics(markdown: string): string[] {
  return [...new Set([...markdown.matchAll(TOPIC)].map((match) => tag(match[1].replace(/\[超话\]$/, ''))).filter(Boolean))]
}

/**
 * A post whose `#话题#`s are its tags now: in a sentence they stay as their
 * words (`【#A##B#】` becomes `【A B】`), a line of nothing but topics goes.
 */
export function untopic(markdown: string): string {
  return markdown
    .split('\n')
    .filter((line) => !line.trim() || line.replace(TOPIC, '').trim() !== '')
    .map((line) => (/^#{1,6} /.test(line) ? line : line.replace(/##/g, '# #').replace(TOPIC, '$1')))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
}
