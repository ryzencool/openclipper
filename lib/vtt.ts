import type { Line } from './media.ts'

/** The lines of subtitles as WebVTT has them. */
export function linesOf(vtt: string): Line[] {
  const seconds = (time: string) => time.split(':').reduce((sum, part) => sum * 60 + Number(part), 0)
  return vtt.split(/\r?\n\r?\n/).flatMap((block): Line[] => {
    const lines = block.trim().split(/\r?\n/)
    const at = lines.findIndex((line) => line.includes(' --> '))
    if (at < 0) return []
    const [from, to] = lines[at].split(' --> ')
    // `<v Someone>` and `<c>` are how it looks.
    const text = lines.slice(at + 1).join(' ').replace(/<[^>]+>/g, '')
    return [{ from: seconds(from), to: seconds(to.trim().split(' ')[0]), text }]
  })
}
