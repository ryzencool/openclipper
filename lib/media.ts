/**
 * What `sites/<id>/media.ts` exports: where the video or the sound behind a
 * link is. The app offers "Save video", "Save audio" and "Save text" on
 * the links `media` in `site.json` lists, and asks only once the user pressed
 * one; the downloading, writing down what is said and the note are `app/`'s part.
 */

import type { RenderOptions } from './site.ts'

export type MediaSite = {
  find: (ctx: MediaContext) => Promise<Media | { reason: NoMedia }>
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
  /** What the server wants to be asked with (`Referer`, `User-Agent`). */
  headers?: Record<string, string>
  /** Its picture, a JPEG or a PNG: a video's file gets it as its cover. Asked for with `headers` too. */
  cover?: string
  /** For `speech`: the subtitles, when the site gives them to any visitor. Then nothing is downloaded. */
  subtitles?: Line[]
}

/** What is said from one second to another. */
export type Line = { from: number; to: number; text: string }

/**
 * `none`: the link leads to no video. `paid`: only who paid may watch it.
 * `closed`: its author turned off downloads.
 * `login`: only who signed in may. `gone`: taken down. `blocked`: the site
 * refused. `human`: it wants a person to pass a check first.
 */
export type NoMedia = 'none' | 'paid' | 'closed' | 'login' | 'gone' | 'blocked' | 'human' | 'unreadable'
