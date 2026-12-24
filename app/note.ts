// Where in a note the saved file goes.

/**
 * `text` with `embed` (`![](…)`) as a paragraph of its own: after the paragraph
 * with `url`, else first in the note, under its properties.
 */
export function place(text: string, url: string, embed: string): string {
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const lines = text.split(/\r?\n/)
  const body = bodyStart(lines)
  let at = lines.findIndex((line, i) => i >= body && line.includes(url))
  if (at < 0) {
    const before = lines.slice(0, body)
    const after = lines.slice(body)
    while (after[0]?.trim() === '') after.shift()
    return [...before, ...(before.length ? [''] : []), embed, '', ...after].join(eol)
  }
  while (at + 1 < lines.length && lines[at + 1].trim() !== '') at++
  const after = lines.slice(at + 1)
  return [...lines.slice(0, at + 1), '', embed, ...(after.length ? after : [''])].join(eol)
}

/** The first line after the front matter. */
function bodyStart(lines: string[]): number {
  if (lines[0]?.trimEnd() !== '---') return 0
  const end = lines.findIndex((line, i) => i > 0 && line.trimEnd() === '---')
  return end < 0 ? 0 : end + 1
}

/** `title` as a file's name every system takes. */
export function fileName(title: string): string {
  const name = title
    .replace(/[\p{Cc}\\/:*?"<>|#^[\]]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+|[. ]+$/g, '')
  return [...name].slice(0, 80).join('').trim() || 'video'
}
