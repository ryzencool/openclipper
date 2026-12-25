// "Save video", "Save audio" and "Save text" on a link: finds the file
// (the site's media.ts), downloads it, attaches it to the note and shows it
// there, or has what is said in it written down there.
import { readdir, unlink } from 'fs/promises'
import { host } from 'nsh'
import { onMedia } from '../lib/links.ts'
import type { Line, Media, MediaContext, MediaKind, MediaSite, Part } from '../lib/media.ts'
import { fileName, place, placeOver, placeWords } from './note.ts'
import { paragraphs } from './text.ts'
import { say, type Word } from './words.ts'

/** A site with a media.ts, and the links it takes (`media` of its site.json). */
export type Source = MediaSite & { media: string[] }

type Job = { kind: MediaKind; url: string; path: string }

const KINDS: Record<string, MediaKind> = { 'save-video': 'video', 'save-audio': 'audio', 'save-text': 'speech' }

export function start(sources: Source[]) {
  let locale = host.params.locale ?? 'en'
  host.on<{ locale: string }>('atomd.app.changed', (app) => {
    locale = app.locale
  })
  const t = (word: Word, values?: Record<string, string | number>) => say(locale, word, values)

  const refused = (reason: Word) => new Refused(reason, t(reason))

  // ---- One after another --------------------------------------------------------

  const waiting: Job[] = []
  let running: AbortController | null = null

  host.on<{ id: string; context?: { path?: string; link?: { url: string } } }>('atomd.commands.invoked', ({ id, context }) => {
    const kind = KINDS[id]
    if (!kind || !context?.link || !context.path) return
    add({ kind, url: context.link.url, path: context.path })
  })
  host.on('atomd.statusBar.pressed', () => void askToStop())

  function add(job: Job) {
    waiting.push(job)
    if (running) draw()
    else void work()
  }

  async function work() {
    for (let job = waiting.shift(); job; job = waiting.shift()) {
      current = job.path
      const { signal } = (running = new AbortController())
      try {
        shown = t('finding')
        draw()
        host.post('atomd.toast.show', { message: t('saved', { title: await save(job, signal) }), path: job.path })
      } catch (error) {
        // Stopped here, or from atomd's own ring or the phone's notification.
        if (!signal.aborted && !messageOf(error).includes('ERR_CANCELLED')) void failed(job, error)
      }
    }
    running = null
    drawn = ''
    host.post('atomd.statusBar.set', { text: null })
  }

  /** Says why, with what can be done about it. */
  async function failed(job: Job, error: unknown) {
    const { path } = job
    if (error instanceof Refused && !['noModel', 'blocked', 'human'].includes(error.reason)) {
      host.post('atomd.toast.show', { message: error.message, path, failed: true })
      return
    }
    const settings = error instanceof Refused && error.reason === 'noModel'
    const message = error instanceof Refused ? error.message : t('failed', { why: messageOf(error).replace(/^(Error: )?ERR_\w+: /, '') })
    const pressed = await host.call<boolean>('atomd.toast.show', { message, path, action: t(settings ? 'settings' : 'retry'), failed: true }, { timeout: 0 })
    if (!pressed) return
    if (settings) await host.call('atomd.commands.run', { id: 'atomd:settings' })
    else add(job)
  }

  async function askToStop() {
    const asked = running
    if (!asked || !(await host.call<boolean>('atomd.dialog.confirm', { title: `${t('stop')}?`, confirmLabel: t('stop'), danger: true }, { timeout: 0 }))) return
    if (asked === running) asked.abort()
  }

  let current = ''
  let shown = ''
  let drawn = ''
  function draw() {
    const text = waiting.length ? t('more', { progress: shown, count: waiting.length }) : shown
    if (text + current === drawn) return
    drawn = text + current
    host.post('atomd.statusBar.set', { text, tooltip: t('stop'), icon: 'download', path: current })
  }

  // ---- A link's file into its note ------------------------------------------------

  /** Its title. */
  async function save({ kind, url: written, path }: Job, signal: AbortSignal): Promise<string> {
    const url = written.replace(/^http:/i, 'https:')
    const source = sources.find(({ media }) => onMedia(media, url))
    if (!source) throw refused('none')
    // Said before anything is downloaded.
    const canHear = kind !== 'speech' || (await host.call<{ stt: boolean }[]>('atomd.voice.listModels')).some(({ stt }) => stt)
    let offline: unknown
    const found = await source.find({
      url,
      kind,
      fetch: (input, init) =>
        fetch(input, { ...init, signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]) }).catch((error) => {
          throw (offline = error)
        }),
      render: (page, options) => orStopped(render(page, options), signal),
    })
    // A site that went on after the network failed can't know what is there.
    if ('reason' in found) throw offline ?? refused(found.reason)
    signal.throwIfAborted()
    const media = kind === 'video' ? found : found.filter(({ mute }) => !mute)
    if (!media.length) throw refused('mute')
    if (!canHear && !media.every(({ subtitles }) => subtitles)) throw refused('noModel')

    const { title } = media[0]
    const files: string[] = []
    /** A file of its own to work in, gone at the end. */
    const file = (end: string) => files[files.push(`${Date.now()}-${files.length}${end}`) - 1]
    const several = (i: number) => (media.length > 1 ? `${i + 1}/${media.length} · ` : '')
    try {
      if (kind === 'speech') {
        const words: string[] = []
        let heard = false
        for (const [i, one] of media.entries()) {
          const sound = one.subtitles ? null : await soundOf(one, file, several(i), signal)
          if (!one.subtitles && !sound) continue
          heard = true
          words.push(paragraphs(one.subtitles ?? (await transcribe(sound!, signal))))
        }
        const said = words.filter(Boolean).join('\n\n')
        if (!said) throw refused(heard ? 'silent' : 'mute')
        await write(path, (text) => placeWords(text, written, said))
        return title
      }
      const saved: { from: string; covered: boolean }[] = []
      for (const [i, one] of media.entries()) {
        const from = kind === 'audio' && (await soundOf(one, file, several(i), signal))
        if (from) saved.push({ from, covered: false })
        else if (kind === 'video') saved.push(await videoOf(one, file, several(i), signal))
      }
      if (!saved.length) throw refused('mute')
      const embeds: string[] = []
      for (const [i, { from }] of saved.entries()) {
        signal.throwIfAborted()
        const name = fileName(title) + (saved.length > 1 ? ` ${i + 1}` : '') + from.slice(-4)
        const { link } = await host.call<{ link: string }>('atomd.vault.attach', { to: path, name, from }, { timeout: 0 })
        embeds.push(`![](${link})`)
      }
      await write(path, (text) => (kind === 'video' && placeOver(text, written, embeds)) || place(text, written, embeds.join('\n\n'), saved[0].covered))
    } finally {
      await Promise.all(files.map((name) => unlink(name).catch(() => {})))
    }
    return title
  }

  /** The sound alone, null when there is none. `file` gives a name to work with, `part` says which of several it is. */
  async function soundOf(media: Media, file: (end: string) => string, part: string, signal: AbortSignal): Promise<string | null> {
    const whole = file('.mp4')
    await download(media, media.pieces?.audio, whole, part, signal)
    signal.throwIfAborted()
    const to = file('.m4a')
    try {
      await host.call('atomd.media.write', { to, tracks: [{ from: whole, kind: 'audio' }] }, { timeout: 0 })
    } catch (error) {
      if (/has no audio track/.test(messageOf(error))) return null
      throw error
    }
    await unlink(whole).catch(() => {})
    return to
  }

  /** The video, with the site's picture as its cover when it could be. */
  async function videoOf(media: Media, file: (end: string) => string, part: string, signal: AbortSignal): Promise<{ from: string; covered: boolean }> {
    const from = file('.mp4')
    const { cover, headers, mute, pieces } = media
    await download(media, pieces?.video, from, part, signal)
    signal.throwIfAborted()
    let heard = from
    if (pieces && pieces.audio !== pieces.video) await download(media, pieces.audio, (heard = file('.mp4')), part, signal)
    signal.throwIfAborted()
    const to = file('.mp4')
    /** The picture and the sound, when it has any, as one file. */
    const wrap = async (cover?: string) => {
      const write = (...tracks: { from: string; kind: string }[]) => host.call('atomd.media.write', { to, tracks, cover }, { timeout: 0 })
      const picture = { from, kind: 'video' }
      await (mute ? write(picture) : write(picture, { from: heard, kind: 'audio' }).catch((error) => (/has no audio track/.test(messageOf(error)) ? write(picture) : Promise.reject(error))))
      // Several of them would fill a phone twice over.
      await Promise.all([...new Set([from, heard])].map((name) => unlink(name).catch(() => {})))
    }
    if (cover) {
      const picture = file('.jpg')
      try {
        await host.call('atomd.data.download', { url: cover, to: picture, headers }, { timeout: 30_000 })
        await wrap(picture)
        return { from: to, covered: true }
      } catch (error) {
        // Stopped meanwhile. Else the video is as good without it.
        if (messageOf(error).includes('ERR_CANCELLED')) throw error
      }
    }
    // A file of its own is one already.
    if (!pieces) return { from, covered: false }
    await wrap()
    return { from: to, covered: false }
  }

  /** What `work` gives, unless the user stops first. */
  function orStopped<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
    const stopped = new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
    return Promise.race([work, stopped])
  }

  /** `render` of a media.ts, with the defaults a site.ts has. */
  const render: MediaContext['render'] = async (url, { userAgent = 'mobile', waitFor, show, timeout = 9000 } = {}) => {
    try {
      return await host.call<{ html: string; url: string }>('atomd.web.render', { url, userAgent, ready: waitFor, show, timeout }, { timeout: 0 })
    } catch (error) {
      // Stopped meanwhile. Else the page couldn't be drawn.
      if (messageOf(error).includes('ERR_CANCELLED')) throw error
      return null
    }
  }

  /** What is said in `from`, by the speech model the user set up. */
  async function transcribe(from: string, signal: AbortSignal): Promise<Line[]> {
    signal.throwIfAborted()
    shown = t('transcribing')
    draw()
    const heard = host.call<{ text: string; segments: { startMs?: number; endMs?: number; text: string }[] }>('atomd.voice.transcribe', { from, timestamps: true }, { timeout: 0 })
    const { text, segments } = await orStopped(heard, signal)
    if (!segments.length) return [{ from: 0, to: 0, text }]
    return segments.map(({ startMs = 0, endMs = startMs, text }) => ({ from: startMs / 1000, to: endMs / 1000, text }))
  }

  /** `parts` of it, or its file when there are none. */
  async function download({ urls, headers }: Media, parts: Part[] | undefined, to: string, part: string, signal: AbortSignal) {
    const progress = host.on<{ to: string; received: number; total: number | null }>('atomd.data.progress', ({ to: file, received, total }) => {
      if (file !== to) return
      shown = t('downloading', { progress: part + (total ? `${Math.floor((received / total) * 100)}%` : `${(received / 1e6).toFixed(0)} MB`) })
      draw()
    })
    const cancel = () => void host.call('atomd.data.cancelDownload', { to }).catch(() => {})
    signal.addEventListener('abort', cancel)
    try {
      const sources = parts ? [{ parts }] : urls.map((url) => ({ url }))
      for (const [i, source] of sources.entries()) {
        signal.throwIfAborted()
        try {
          await host.call('atomd.data.download', { ...source, to, headers, progress: true }, { timeout: 0 })
          return
        } catch (error) {
          if (signal.aborted || i === sources.length - 1) throw error
        }
      }
    } finally {
      progress()
      signal.removeEventListener('abort', cancel)
    }
  }

  /** The note as it is by now, which the user may have gone on writing. */
  async function write(path: string, change: (text: string) => string) {
    for (let tries = 3; ; tries--) {
      const { text, hash } = await host.call<{ text: string; hash: string }>('atomd.vault.read', { path })
      try {
        // As an edit, an open note changes only where the file goes in.
        await host.call('atomd.vault.edit', { path, edits: [{ find: text, replace: change(text) }], ifHash: hash })
        return
      } catch (error) {
        if (!tries || !messageOf(error).includes('ERR_CONFLICT')) throw error
      }
    }
  }

  // What a download left when atomd was closed on it.
  void readdir('.')
    .then((names) => Promise.all(names.filter((name) => /^\d+(-\d+)?\.(mp4|m4a|jpg)(\.part)?$/.test(name)).map((name) => unlink(name))))
    .catch(() => {})
}

/** Why there is nothing to save, as the user reads it. */
class Refused extends Error {
  readonly reason: Word
  constructor(reason: Word, message: string) {
    super(message)
    this.reason = reason
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
