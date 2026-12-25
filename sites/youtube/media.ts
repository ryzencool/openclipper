// YouTube: a public video as its player on other sites' pages is given it, one
// stream with picture and sound. The address holds a number (`n`) that has to be
// turned into another first; YouTube's own player does it, in a page of
// YouTube's. A video that may not be shown on other sites is asked for as its
// app on the Vision Pro does, which is given whole files, picture and sound apart.
import { stream } from '../../lib/hls.ts'
import { arr, jsonAfter, obj, str, type Json } from '../../lib/json.ts'
import { pick, type File, type Line, type Media, type MediaContext, type MediaKind, type MediaSite, type NoMedia, type Part } from '../../lib/media.ts'

const ID = /^https:\/\/(?:(?:[^/?#]+\.)?youtube\.com\/(?:watch\/?\?(?:[^#]*&)?v=|(?:shorts|live|embed)\/)|(?:www\.)?youtu\.be\/)([\w-]{11})(?![\w-])/i
const YOUTUBE = 'https://www.youtube.com'
/** The site the player is on: it wants one, and not YouTube itself. This plugin's home. */
const HOME = 'https://github.com/'
/** Only Safari is given a stream made of plain pieces. */
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15'
const VISION = { clientName: 'VISIONOS', clientVersion: '1.02', deviceMake: 'Apple', deviceModel: 'RealityDevice17,1', osName: 'visionOS', osVersion: '26.5.23O471', hl: 'en' }
/** A whole file asked for in one go comes no faster than it plays. */
const PIECE = 10_000_000

export default {
  async find({ url, kind, fetch, render }) {
    const id = ID.exec(url)?.[1]
    if (!id) return { reason: 'none' }
    const player = await playerOf(id, fetch)
    let answer = player ? await ask(fetch, { videoId: id, ...player.asking }) : {}
    let reason = refusal(answer)
    const embedded = !reason
    if (reason === 'blocked' || reason === 'unreadable') {
      answer = await ask(fetch, { videoId: id, context: { client: VISION } })
      reason = refusal(answer)
    }
    if (reason) return { reason }

    const about = obj(answer.videoDetails)
    const found: Media = {
      title: str(about.title) || 'YouTube',
      urls: [],
      headers: { 'User-Agent': UA },
      cover: arr(obj(about.thumbnail).thumbnails).map((one) => str(obj(one).url)).findLast((link) => /\.jpg(?:\?|$)/.test(link)),
    }
    if (kind === 'speech') {
      const subtitles = await subtitlesOf(answer, fetch)
      if (subtitles.length) return [{ ...found, subtitles }]
    }
    const data = obj(answer.streamingData)
    const files = embedded ? await streamed(data, player!, kind, { fetch, render }) : apart(data, kind)
    return files ? [{ ...found, ...files }] : { reason: 'unreadable' }
  },
} satisfies MediaSite

type Code = {
  url: string
  signatureTimestamp: number
  /** What in it turns an address's number. */
  turner: string
}

/** Of the players seen: it is large, a new one comes every few days, and some are about at once. */
const codes = new Map<string, Code>()

type Player = { code: Code; asking: Json }

/** The player on another site's page, and how it asks for a video. */
async function playerOf(id: string, fetch: MediaContext['fetch']): Promise<Player | null> {
  const page = await fetch(`${YOUTUBE}/embed/${id}`, { headers: { 'User-Agent': UA, Referer: HOME } })
  const source = page.ok ? await page.text() : ''
  const settings: Json = Object.assign({}, ...[...source.matchAll(/ytcfg\.set\((?=\{)/g)].map(({ index }) => obj(jsonAfter(source.slice(index), 'ytcfg.set('))))
  const shown = obj(Object.values(obj(settings.WEB_PLAYER_CONTEXT_CONFIGS))[0])
  const version = /\/s\/player\/\w+\//.exec(str(settings.PLAYER_JS_URL) || str(shown.jsUrl))?.[0]
  if (!version) return null
  // The same player, in the edition that can be read.
  const url = `${YOUTUBE}${version}player_es6.vflset/en_US/base.js`
  let code = codes.get(url)
  if (!code) {
    const text = await (await fetch(url, { headers: { 'User-Agent': UA } })).text()
    const signatureTimestamp = Number(/signatureTimestamp:(\d+)/.exec(text)?.[1])
    const turner = /new g\.([\w$]+)\(\w+,!0\)\)\.get\("n"\)/.exec(text)?.[1]
    if (!signatureTimestamp || !turner) return null
    codes.set(url, (code = { url, signatureTimestamp, turner }))
  }
  const context = obj(settings.INNERTUBE_CONTEXT)
  return {
    code,
    asking: {
      context: { ...context, client: { ...obj(context.client), hl: 'en' }, thirdParty: { embedUrl: HOME } },
      playbackContext: { contentPlaybackContext: { html5Preference: 'HTML5_PREF_WANTS', signatureTimestamp: code.signatureTimestamp, encryptedHostFlags: shown.encryptedHostFlags } },
    },
  }
}

async function ask(fetch: MediaContext['fetch'], question: Json): Promise<Json> {
  const visitor = str(obj(obj(question.context).client).visitorData)
  const response = await fetch(`${YOUTUBE}/youtubei/v1/player?prettyPrint=false`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'User-Agent': UA, Origin: YOUTUBE, ...(visitor ? { 'X-Goog-Visitor-Id': visitor } : {}) },
    body: JSON.stringify(question),
  })
  return response.ok ? obj(await response.json()) : {}
}

/** Why it can't be watched; undefined when it can. */
function refusal(answer: Json): NoMedia | undefined {
  const { status, reason } = obj(answer.playabilityStatus)
  const why = str(reason)
  if (status === 'OK') return undefined
  // It takes the visitor's network for a machine's.
  if (!status || /not a bot/i.test(why)) return 'blocked'
  if (/\b(?:members?|purchase|rent|pay|payment)\b/i.test(why)) return 'paid'
  if (status === 'LOGIN_REQUIRED' || /age-restricted/i.test(why)) return 'login'
  return status === 'ERROR' ? 'gone' : 'unreadable'
}

type Files = Pick<Media, 'urls' | 'pieces'>

/** The stream, or the small file there is of most. */
async function streamed(data: Json, player: Player, kind: MediaKind, { fetch, render }: Pick<MediaContext, 'fetch' | 'render'>): Promise<Files | null> {
  const [playlist, file] = [str(data.hlsManifestUrl), str(obj(arr(data.formats)[0]).url)]
  const [list, whole] = await turned([playlist, file], player.code, render)
  const pieces = list ? await stream(fetch, list, kind, { headers: { 'User-Agent': UA }, only: own }) : null
  if (pieces) return { urls: [], pieces }
  return whole ? { urls: [whole] } : null
}

/** Whether a stream has the video's own sound: each dubbing is a stream too, and says so in its tags. */
const own = (line: string): boolean => !/dubbed/.test(atob(/YT-EXT-XTAGS="([^"]*)"/.exec(line)?.[1].replace(/-/g, '+').replace(/_/g, '/') ?? ''))

/** `links` with their number turned by the player's own code, in a page of YouTube's with nothing else in it. */
async function turned(links: string[], { url, turner }: Code, render: MediaContext['render']): Promise<string[]> {
  const waitFor = `(() => {
    if (!window.asked) {
      window.asked = true
      const say = (answer) => { document.body.textContent = JSON.stringify({ answer }); window.answered = true }
      const script = document.createElement('script')
      script.onload = () => { try { say(${JSON.stringify(links)}.map((link) => link && new _yt_player[${JSON.stringify(turner)}](link, true).get('n'))) } catch { say([]) } }
      script.onerror = () => say([])
      script.src = ${JSON.stringify(url)}
      document.head.append(script)
    }
    return window.answered
  })()`
  const page = await render(`${YOUTUBE}/robots.txt`, { waitFor, timeout: 45_000 })
  const numbers = arr(obj(jsonAfter(page?.html ?? '', /(?=\{"answer":)/)).answer).map(str)
  return links.map((link, i) => (numbers[i] ? link.replace(/([/?&]n[/=])[^/&]+/, (_, name) => name + numbers[i]) : ''))
}

/** Picture and sound, each a file of its own. */
function apart(data: Json, kind: MediaKind): Files | null {
  const files = arr(data.adaptiveFormats).map(obj).flatMap((one): (File & { type: string; parts: Part[] })[] => {
    const [url, size, type] = [str(one.url), Number(one.contentLength), str(one.mimeType)]
    // Dubbed ones are listed beside the video's own sound.
    if (!url || !size || one.drmFamilies || one.isDrc || obj(one.audioTrack).audioIsDefault === false) return []
    const parts = Array.from({ length: Math.ceil(size / PIECE) }, (_, i): Part => ({ url, range: [i * PIECE, Math.min(size, (i + 1) * PIECE)] }))
    return [{ urls: [url], height: Math.min(Number(one.width) || 0, Number(one.height) || 0), size, sound: Number(one.bitrate), other: !/avc1/.test(type), type, parts }]
  })
  const sound = pick(files.filter(({ type }) => type.startsWith('audio/mp4')), kind === 'video' ? 'audio' : kind)
  const picture = pick(files.filter(({ type }) => type.startsWith('video/mp4')), 'video')
  if (!sound) return null
  if (kind !== 'video') return { urls: [], pieces: { audio: sound.parts } }
  return picture ? { urls: [], pieces: { video: picture.parts, audio: sound.parts } } : null
}

/** What is said, in the words it is said in: written by a person, else by YouTube. */
async function subtitlesOf(answer: Json, fetch: MediaContext['fetch']): Promise<Line[]> {
  const tracks = arr(obj(obj(answer.captions).playerCaptionsTracklistRenderer).captionTracks).map(obj)
  // Only its own listening tells the language; the others may be translations.
  const heard = tracks.find(({ kind }) => kind === 'asr')
  if (!heard) return []
  const language = (track: Json) => str(track.languageCode).split('-')[0]
  const track = tracks.find((one) => one !== heard && language(one) === language(heard)) ?? heard
  const link = new URL(str(track.baseUrl), YOUTUBE)
  link.searchParams.set('fmt', 'json3')
  const response = await fetch(link.href, { headers: { 'User-Agent': UA } })
  const text = response.ok ? await response.text() : ''
  if (!text) return []
  const lines = arr(obj(JSON.parse(text)).events).map(obj).flatMap(({ tStartMs, dDurationMs, segs }) => {
    const words = arr(segs).map((one) => str(obj(one).utf8)).join('').replace(/[\s\u200b]+/g, ' ').trim()
    const from = Number(tStartMs) / 1000
    return words ? [{ from, to: from + (Number(dDurationMs) || 0) / 1000, text: words }] : []
  })
  // Some are there twice, one behind the other, for how they look.
  return lines.filter(({ from, text }, i) => from !== lines[i - 1]?.from || text !== lines[i - 1].text)
}
