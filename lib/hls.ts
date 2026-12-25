import { pick, type MediaContext, type MediaKind, type Part, type Pieces } from './media.ts'

type Options = {
  headers?: Record<string, string>
  /** What every address of the stream is asked with, when it is signed: `Policy=…&Signature=…`. */
  query?: string
  /** Whether to take one of what is offered, by its line (`#EXT-X-STREAM-INF:…`). */
  only?: (line: string) => boolean
}

/**
 * The pieces of a stream (HLS) for `kind`, from its playlist `url`. Null when it
 * can't be read: protected against copying, or still on air.
 */
export async function stream(fetch: MediaContext['fetch'], url: string, kind: MediaKind, { headers = {}, query = '', only = () => true }: Options = {}): Promise<Pieces | null> {
  /** `link` of the playlist `from`. */
  const full = (link: string, from: string): string => {
    const { href } = new URL(link, from)
    return query && !href.includes('?') ? `${href}?${query}` : href
  }
  const lines = async (from: string): Promise<string[]> => {
    const response = await fetch(from, { headers })
    return response.ok ? (await response.text()).split(/\r?\n/).filter(Boolean) : []
  }
  const parts = async (from: string): Promise<Part[] | null> => partsOf(await lines(from), (link) => full(link, from))

  const first = await lines(url)
  const offered = first.flatMap((line, i) => (line.startsWith('#EXT-X-STREAM-INF:') && first[i + 1] && only(line) ? [{ line, link: first[i + 1] }] : []))
  if (!offered.length) {
    const whole = partsOf(first, (link) => full(link, url))
    return whole && { video: whole, audio: whole }
  }
  const chosen = pick(
    offered.map(({ line, link }) => {
      const codecs = value(line, 'CODECS')
      return {
        urls: [link],
        height: Math.min(...(value(line, 'RESOLUTION') ?? '0x0').split('x').map(Number)),
        size: Number(value(line, 'BANDWIDTH')),
        // Small ones come with the kind of AAC made for little room.
        sound: /mp4a\.40\.(?:5|29)\b/.test(codecs ?? '') ? 0 : 1,
        other: Boolean(codecs) && !/avc[13]/.test(codecs!),
        line,
      }
    }),
    kind,
  )!
  const group = value(chosen.line, 'AUDIO')
  const sounds = first.filter((line) => line.startsWith('#EXT-X-MEDIA:') && value(line, 'TYPE') === 'AUDIO' && value(line, 'GROUP-ID') === group && value(line, 'URI'))
  const sound = group && (sounds.find((line) => value(line, 'DEFAULT') === 'YES') ?? sounds[0])
  if (!sound) {
    const whole = await parts(full(chosen.urls[0], url))
    return whole && { video: whole, audio: whole }
  }
  const audio = await parts(full(value(sound, 'URI')!, url))
  if (!audio || kind !== 'video') return audio && { audio }
  const video = await parts(full(chosen.urls[0], url))
  return video && { video, audio }
}

/** `NAME=value` or `NAME="value"` of a playlist's line. */
const value = (line: string, name: string): string | undefined => line.match(new RegExp(`[:,]${name}=("[^"]*"|[^,]*)`))?.[1].replaceAll('"', '')

/** What a playlist of pieces lists, in order. */
function partsOf(lines: string[], full: (link: string) => string): Part[] | null {
  if (!lines[0]?.startsWith('#EXTM3U') || !lines.some((line) => line === '#EXT-X-ENDLIST' || line === '#EXT-X-PLAYLIST-TYPE:VOD')) return null
  const parts: Part[] = []
  let key: { url: string; iv?: string } | undefined
  let range: Part['range']
  let number = 0
  let end = 0
  /** `length@from`; without `from` it goes on after the last. */
  const bytes = (text: string): [number, number] => {
    const [length, from = end] = text.split('@').map(Number)
    return [from, (end = from + length)]
  }
  for (const line of lines) {
    if (line.startsWith('#EXT-X-MEDIA-SEQUENCE:')) number = Number(line.slice(22))
    else if (line.startsWith('#EXT-X-BYTERANGE:')) range = bytes(line.slice(17))
    else if (line.startsWith('#EXT-X-MAP:')) {
      const some = value(line, 'BYTERANGE')
      parts.push({ url: full(value(line, 'URI')!), ...(some ? { range: bytes(some) } : {}) })
    } else if (line.startsWith('#EXT-X-KEY:')) {
      const method = value(line, 'METHOD')
      if (method !== 'NONE' && method !== 'AES-128') return null
      key = method === 'NONE' ? undefined : { url: full(value(line, 'URI')!), iv: value(line, 'IV')?.replace(/^0x/i, '') }
    } else if (!line.startsWith('#')) {
      // Without one of its own, a piece's key starts from its number.
      parts.push({ url: full(line), ...(range ? { range } : {}), ...(key ? { key: { url: key.url, iv: key.iv ?? number.toString(16).padStart(32, '0') } } : {}) })
      range = undefined
      number++
    }
  }
  return parts.length ? parts : null
}
