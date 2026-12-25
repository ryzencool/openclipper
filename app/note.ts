// Where in a note the saved file goes.

/** A line that is a picture and nothing else. */
const PICTURE = /^!\[[^\]]*\]\([^)]*\)\s*$/

/**
 * `text` with `embed` (`![](…)`) as a paragraph of its own: after the paragraph
 * with `url`, else first in the note, under its properties. A page's own note
 * starts with the video's picture, which `covered`, one with that cover, takes
 * the place of.
 */
export function place(text: string, url: string, embed: string, covered = false): string {
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const lines = text.split(/\r?\n/)
  const body = bodyStart(lines)
  const at = paragraphWith(lines, body, url)
  if (at < 0) {
    const before = lines.slice(0, body)
    const after = lines.slice(body)
    while (after[0]?.trim() === '') after.shift()
    if (covered && PICTURE.test(after[0] ?? '')) {
      after.shift()
      while (after[0]?.trim() === '') after.shift()
    }
    return [...before, ...(before.length ? [''] : []), embed, '', ...after].join(eol)
  }
  const after = lines.slice(at + 1)
  return [...lines.slice(0, at + 1), '', embed, ...(after.length ? after : [''])].join(eol)
}

/** A video as a clipped post has it: its picture, and a link to the site's own file, which soon leads nowhere. */
const LINKED = /^!\[[^\]]*\]\([^)\n]*\)[ \t]*\r?\n\r?\n\[▶ Video\]\([^)\n]*\)/gm

/** `text`, the clipped post of `url`, with `embeds` where it has its videos; null when it isn't that. */
export function placeOver(text: string, url: string, embeds: string[]): string | null {
  const lines = text.split(/\r?\n/)
  if (paragraphWith(lines, bodyStart(lines), url) >= 0 || text.match(LINKED)?.length !== embeds.length) return null
  let next = 0
  return text.replace(LINKED, () => embeds[next++])
}

/** `text` with `words`: after the paragraph with `url`, else at the end of the note. */
export function placeWords(text: string, url: string, words: string): string {
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const lines = text.split(/\r?\n/)
  if (paragraphWith(lines, bodyStart(lines), url) >= 0) return place(text, url, words.replaceAll('\n', eol))
  return [text.trimEnd(), '', ...words.split('\n'), ''].join(eol)
}

/** The last line of the paragraph with `url`, -1 when there is none. */
function paragraphWith(lines: string[], body: number, url: string): number {
  let at = lines.findIndex((line, i) => i >= body && line.includes(url))
  while (at >= 0 && at + 1 < lines.length && lines[at + 1].trim() !== '') at++
  return at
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
