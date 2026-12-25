/**
 * What `sites/<id>/media.ts` exports: where the video or the sound behind a
 * link is. The app offers "Save video", "Save audio" and "Save text" on
 * the links `media` in `site.json` lists, and asks only once the user pressed
 * one; the downloading, writing down what is said and the note are `app/`'s part.
 */

import type { RenderOptions } from './site.ts'

export type MediaSite = {
  /** What is behind the link, in its order: a post may hold several videos. */
  find: (ctx: MediaContext) => Promise<Media[] | { reason: NoMedia }>
}

export type MediaContext = {
  /** The link pressed, always https. */
  url: string
  kind: MediaKind
  /** No CORS, `redirect: 'manual'` works. Rejects when the network fails: let it. */
  fetch: (input: string, init?: RequestInit) => Promise<Response>
  /**
   * Draws a page where no one sees it, as `ctx.render` of a site.ts does, for
   * what only the page's own scripts can ask for. There is no `DOMParser` to
   * read it with: let `waitFor` leave the answer in the page as JSON. Null when
   * the page couldn't be drawn. `show` is an expression true while the page
   * needs a person (a check that they are one): the user, who pressed for this,
   * then sees the page until it no longer is, or they close it.
   */
  render: (url: string, options?: RenderOptions & { show?: string }) => Promise<{ html: string; url: string } | null>
}

/** `speech`: the sound to write down what is said, so the smallest there is. */
export type MediaKind = 'video' | 'audio' | 'speech'

export type Media = {
  /** The file's name, without its extension. */
  title: string
  /**
   * One MP4 file, whole or in fragments, and the same file elsewhere, tried in
   * turn. For `audio` and `speech` it may hold a video too: only its sound is
   * used.
   */
  urls: string[]
  /** Instead of `urls`, when it is sent in many pieces: what `stream` of lib/hls.ts gives. */
  pieces?: Pieces
  /** What the server wants to be asked with (`Referer`, `User-Agent`). */
  headers?: Record<string, string>
  /** Its picture, a JPEG or a PNG: a video's file gets it as its cover. Asked for with `headers` too. */
  cover?: string
  /** The site says that it has no sound. */
  mute?: boolean
  /** For `speech`: the subtitles, when the site gives them to any visitor. Then nothing is downloaded. */
  subtitles?: Line[]
}

/** A piece of a file: some bytes of `url` (the end not included), or all; `key` when it is encrypted with AES-128. */
export type Part = { url: string; range?: [number, number]; key?: { url: string; iv: string } }

/** The pieces in order, MP4 or TS. The very same list twice when they hold both; no `video` when only the sound was asked for. */
export type Pieces = { video?: Part[]; audio: Part[] }

/** What is said from one second to another. */
export type Line = { from: number; to: number; text: string }

/**
 * `none`: the link leads to no video. `paid`: only who paid may watch it.
 * `closed`: its author turned off downloads.
 * `login`: only who signed in may. `gone`: taken down. `blocked`: the site
 * refused. `human`: it wants a person to pass a check first. `expired`: the
 * link opens for a while only.
 */
export type NoMedia = 'none' | 'paid' | 'closed' | 'login' | 'gone' | 'blocked' | 'human' | 'expired' | 'unreadable'

/** One of the files a site offers of the same video. */
export type File = {
  /** The file, and the same one elsewhere. */
  urls: string[]
  /** Of its shorter side: 1080 for 1080p. */
  height: number
  /** In bytes, or its bit rate: only compared with the others'. */
  size: number
  /** Its sound's bit rate, when it isn't the same in all of them. */
  sound?: number
  /** Its picture isn't H.264, the only one every player plays. */
  other?: boolean
}

/** Of the same video's files the one to download for `kind`. */
export function pick<F extends File>(files: F[], kind: MediaKind): F | undefined {
  const small = files.toSorted((a, b) => a.size - b.size)
  if (kind === 'speech') return small[0]
  if (kind === 'audio') return small.toSorted((a, b) => (b.sound ?? 0) - (a.sound ?? 0))[0]
  const plain = small.filter(({ other, height }) => !other && height <= 1080)
  return plain.toSorted((a, b) => b.height - a.height || b.size - a.size)[0] ?? small.at(-1)
}
