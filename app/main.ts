// "Save video" and "Save audio only" on a link: finds the file (the site's
// media.ts), downloads it, attaches it to the note and shows it there.
import { readdir, unlink } from 'fs/promises'
import { host } from 'nsh'
import { onMedia } from '../lib/links.ts'
import type { Media, MediaKind, MediaSite } from '../lib/media.ts'
import { fileName, place } from './note.ts'
import { say, type Word } from './words.ts'

/** A site with a media.ts, and the links it takes (`media` of its site.json). */
export type Source = MediaSite & { media: string[] }

type Job = { kind: MediaKind; url: string; path: string }

const KINDS: Record<string, MediaKind> = { 'save-video': 'video', 'save-audio': 'audio' }

export function start(sources: Source[]) {
  let locale = host.params.locale ?? 'en'
  host.on<{ locale: string }>('atomd.app.changed', (app) => {
    locale = app.locale
  })
  const t = (word: Word, values?: Record<string, string | number>) => say(locale, word, values)
  const toast = (message: string) => host.post('atomd.toast.show', { message })

  // ---- One after another --------------------------------------------------------

  const waiting: Job[] = []
  let running: AbortController | null = null

  host.on<{ id: string; context?: { path?: string; link?: { url: string } } }>('atomd.commands.invoked', ({ id, context }) => {
    const kind = KINDS[id]
    if (!kind || !context?.link || !context.path) return
    waiting.push({ kind, url: context.link.url, path: context.path })
    if (running) draw()
    else void work()
  })
  host.on('atomd.statusBar.pressed', () => void askToStop())

  async function work() {
    for (let job = waiting.shift(); job; job = waiting.shift()) {
      const { signal } = (running = new AbortController())
      try {
        shown = t('finding')
        draw()
        toast(t('saved', { title: await save(job, signal) }))
      } catch (error) {
        if (!signal.aborted) toast(error instanceof Refused ? error.message : t('failed', { why: messageOf(error) }))
      }
    }
    running = null
    drawn = ''
    host.post('atomd.statusBar.set', { text: null })
  }

  async function askToStop() {
    const asked = running
    if (!asked || !(await host.call<boolean>('atomd.dialog.confirm', { title: `${t('stop')}?`, confirmLabel: t('stop'), danger: true }, { timeout: 0 }))) return
    if (asked === running) asked.abort()
  }

  let shown = ''
  let drawn = ''
  function draw() {
    const text = waiting.length ? t('more', { progress: shown, count: waiting.length }) : shown
    if (text === drawn) return
    drawn = text
    host.post('atomd.statusBar.set', { text, tooltip: t('stop'), icon: 'download' })
  }

  // ---- A link's file into its note ------------------------------------------------

  /** Its title. */
  async function save({ kind, url: written, path }: Job, signal: AbortSignal): Promise<string> {
    const url = written.replace(/^http:/i, 'https:')
    const source = sources.find(({ media }) => onMedia(media, url))
    if (!source) throw new Refused(t('none'))
    const found = await source.find({ url, kind, fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]) }) })
    if ('reason' in found) throw new Refused(t(found.reason))
    signal.throwIfAborted()

    const work = `${Date.now()}.mp4`
    const sound = work.replace('.mp4', '.m4a')
    try {
      await download(found, work, signal)
      if (kind === 'audio') await host.call('atomd.media.write', { to: sound, tracks: [{ from: work, kind }] }, { timeout: 0 })
      signal.throwIfAborted()
      const from = kind === 'audio' ? sound : work
      const { link } = await host.call<{ link: string }>('atomd.vault.attach', { to: path, name: fileName(found.title) + from.slice(-4), from }, { timeout: 0 })
      await write(path, written, `![](${link})`)
    } finally {
      await Promise.all([work, sound].map((file) => unlink(file).catch(() => {})))
    }
    return found.title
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
  async function write(path: string, url: string, embed: string) {
    for (let tries = 3; ; tries--) {
      const { text, hash } = await host.call<{ text: string; hash: string }>('atomd.vault.read', { path })
      try {
        // As an edit, an open note changes only where the file goes in.
        await host.call('atomd.vault.edit', { path, edits: [{ find: text, replace: place(text, url, embed) }], ifHash: hash })
        return
      } catch (error) {
        if (!tries || !messageOf(error).includes('ERR_CONFLICT')) throw error
      }
    }
  }

  // What a download left when atomd was closed on it.
  void readdir('.')
    .then((names) => Promise.all(names.filter((name) => /^\d+\.(mp4|m4a)(\.part)?$/.test(name)).map((name) => unlink(name))))
    .catch(() => {})
}

/** Why there is nothing to save, as the user reads it. */
class Refused extends Error {}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
