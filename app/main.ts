// "Save video", "Save audio" and "Save text" on a link: finds the file
// (the site's media.ts), downloads it, attaches it to the note and shows it
// there, or has what is said in it written down there.
import { readdir, unlink } from 'fs/promises'
import { host } from 'nsh'
import { onMedia } from '../lib/links.ts'
import type { Line, Media, MediaContext, MediaKind, MediaSite } from '../lib/media.ts'
import { fileName, place, placeWords } from './note.ts'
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
      host.post('atomd.toast.show', { message: error.message, path })
      return
    }
    const settings = error instanceof Refused && error.reason === 'noModel'
    const message = error instanceof Refused ? error.message : t('failed', { why: messageOf(error).replace(/^(Error: )?ERR_\w+: /, '') })
    const pressed = await host.call<boolean>('atomd.toast.show', { message, path, action: t(settings ? 'settings' : 'retry') }, { timeout: 0 })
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
    const found = await source.find({
      url,
      kind,
      fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]) }),
      render: (page, options) => orStopped(render(page, options), signal),
    })
    if ('reason' in found) throw refused(found.reason)
    signal.throwIfAborted()
    if (found.subtitles) {
      await write(path, (text) => placeWords(text, written, spoken(found.subtitles!)))
      return found.title
    }
    if (!canHear) throw refused('noModel')

    const work = `${Date.now()}.mp4`
    const sound = work.replace('.mp4', '.m4a')
    const picture = work.replace('.mp4', '.jpg')
    const whole = work.replace('.mp4', '-1.mp4')
    try {
      await download(found, work, signal)
      if (kind !== 'video') await host.call('atomd.media.write', { to: sound, tracks: [{ from: work, kind: 'audio' }] }, { timeout: 0 })
      signal.throwIfAborted()
      if (kind === 'speech') {
        shown = t('transcribing')
        draw()
        const words = spoken(await transcribe(sound, signal))
        await write(path, (text) => placeWords(text, written, words))
        return found.title
      }
      const covered = kind === 'video' && (await cover(found, work, picture, whole))
      signal.throwIfAborted()
      const from = kind === 'audio' ? sound : covered ? whole : work
      const { link } = await host.call<{ link: string }>('atomd.vault.attach', { to: path, name: fileName(found.title) + from.slice(-4), from }, { timeout: 0 })
      await write(path, (text) => place(text, written, `![](${link})`, covered))
    } finally {
      await Promise.all([work, sound, picture, whole].map((file) => unlink(file).catch(() => {})))
    }
    return found.title
  }

  /** `from` as `to`, with the site's picture as its cover; whether it could be. */
  async function cover({ cover, headers }: Media, from: string, picture: string, to: string): Promise<boolean> {
    if (!cover) return false
    try {
      await host.call('atomd.data.download', { url: cover, to: picture, headers }, { timeout: 30_000 })
      await host.call('atomd.media.write', { to, tracks: [{ from, kind: 'video' }, { from, kind: 'audio' }], cover: picture }, { timeout: 0 })
      return true
    } catch (error) {
      // Stopped meanwhile. Else the video is as good without it (or has no sound).
      if (messageOf(error).includes('ERR_CANCELLED')) throw error
      return false
    }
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

  function spoken(lines: Line[]): string {
    const words = paragraphs(lines)
    if (!words) throw refused('silent')
    return words
  }

  /** What is said in `from`, by the speech model the user set up. */
  async function transcribe(from: string, signal: AbortSignal): Promise<Line[]> {
    const heard = host.call<{ text: string; segments: { startMs?: number; endMs?: number; text: string }[] }>('atomd.voice.transcribe', { from, timestamps: true }, { timeout: 0 })
    const { text, segments } = await orStopped(heard, signal)
    if (!segments.length) return [{ from: 0, to: 0, text }]
    return segments.map(({ startMs = 0, endMs = startMs, text }) => ({ from: startMs / 1000, to: endMs / 1000, text }))
  }

  async function download({ urls, headers }: Media, to: string, signal: AbortSignal) {
    const progress = host.on<{ to: string; received: number; total: number | null }>('atomd.data.progress', ({ to: file, received, total }) => {
      if (file !== to) return
      shown = t('downloading', { progress: total ? `${Math.floor((received / total) * 100)}%` : `${(received / 1e6).toFixed(0)} MB` })
      draw()
    })
    const cancel = () => void host.call('atomd.data.cancelDownload', { to }).catch(() => {})
    signal.addEventListener('abort', cancel)
    try {
      for (const [i, url] of urls.entries()) {
        signal.throwIfAborted()
        try {
          await host.call('atomd.data.download', { url, to, headers, progress: true }, { timeout: 0 })
          return
        } catch (error) {
          if (signal.aborted || i === urls.length - 1) throw error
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
    .then((names) => Promise.all(names.filter((name) => /^\d+(-1)?\.(mp4|m4a|jpg)(\.part)?$/.test(name)).map((name) => unlink(name))))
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
