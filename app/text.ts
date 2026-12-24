// What was said, as a note's paragraphs.
import type { Line } from '../lib/media.ts'

/** A paragraph this long ends with its sentence, */
const LONG = 200
/** and one this long ends anyway: subtitles often have no full stops. */
const LONGEST = 400
/** Seconds of silence that end one of some length. */
const PAUSE = 2

const SENTENCE_END = /[。！？!?…][”’」』"')）]*$|\.["')]*$/

/** `lines` as Markdown. */
export function paragraphs(lines: Line[]): string {
  const all: string[] = []
  let now = ''
  let end = 0
  const close = () => {
    if (now) all.push(escape(now))
    now = ''
  }
  for (const { from, to, text } of lines) {
    // A model without times gives all of it at once.
    for (const sentence of text.replace(/\s+/g, ' ').match(/.+?(?:[。！？!?…]+[”’」』"')）]*|\.["')]*(?= )|$)/g) ?? []) {
      const said = sentence.trim()
      if (!said) continue
      if (now.length >= LONGEST || (now.length >= LONG && SENTENCE_END.test(now)) || (now.length >= LONG / 2 && from - end >= PAUSE)) close()
      now += (now && !/[，。！？；：、…」』”）]$/.test(now) ? ' ' : '') + said
      end = Math.max(end, from)
    }
    end = Math.max(end, to)
  }
  close()
  return all.join('\n\n')
}

/** Read as written, not as Markdown. */
function escape(text: string): string {
  return text.replace(/[\\`*_[\]<>~$]/g, '\\$&').replace(/^([#+-]+|\d+[.)])(?=\s|$)/, (mark) => `${mark.slice(0, -1)}\\${mark.slice(-1)}`)
}
