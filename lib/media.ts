/**
 * What `sites/<id>/media.ts` exports: where the video or the sound behind a
 * link is. The app offers "Save video" and "Save audio only" on the links
 * `media` in `site.json` lists, and asks only once the user pressed one; the
 * downloading and the note are `app/`'s part.
 */

export type MediaSite = {
  find: (ctx: MediaContext) => Promise<Media | { reason: NoMedia }>
}

export type MediaContext = {
  /** The link pressed, always https. */
  url: string
  kind: MediaKind
  /** No CORS, `redirect: 'manual'` works. Rejects when the network fails: let it. */
  fetch: (input: string, init?: RequestInit) => Promise<Response>
}

export type MediaKind = 'video' | 'audio'

export type Media = {
  /** The file's name, without its extension. */
  title: string
  /**
   * One MP4 file, whole or in fragments, and the same file elsewhere, tried in
   * turn. For `audio` it may hold a video too: only its sound is kept.
   */
  urls: string[]
  /** What the server wants to be asked with (`Referer`, `User-Agent`). */
  headers?: Record<string, string>
}

/**
 * `none`: the link leads to no video. `paid`: only who paid may watch it.
 * `login`: only who signed in may. `gone`: taken down. `blocked`: the site
 * refused.
 */
export type NoMedia = 'none' | 'paid' | 'login' | 'gone' | 'blocked' | 'unreadable'
