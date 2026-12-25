/**
 * What the app's clip runtime (`atomdSites`, version 2) gives a site's script
 * and takes back. `sites/<id>/site.ts` exports a `Site`; the build registers it
 * under its folder's name.
 */

export type Site = {
  /**
   * Whether this site reads `url`, asked after `hosts` and `patterns` of
   * `site.json` matched. `false` hands the link to the next site and at last to
   * the generic reader. Leave it out when the patterns say enough.
   */
  matches?: (url: string) => boolean
  /**
   * The note, or why there is none. Once this runs the link is this site's: a
   * `null` or a reason is what the user sees, no other reader tries.
   */
  read: (ctx: SiteContext) => Promise<SiteNote | Unread | null>
}

/** `null` says the same as `{ reason: 'unreadable' }`. */
type Unread = { reason: Reason }

type Reason = 'login' | 'gone' | 'blocked' | 'timeout' | 'network' | 'unreadable'

export type SiteNote = {
  title: string
  author?: string
  /** Best as `YYYY-MM-DD` or `YYYY-MM-DD HH:mm`. */
  published?: string
  /** A sentence or two. */
  description?: string
  /** The platform's own name (`小红书`). */
  site?: string
  /** The canonical link, when it differs from the shared one. */
  url?: string
  /** The platform's own tags or topics, without `#`. */
  tags?: string[]
  /** A picture for the preview, when the body has none. */
  image?: string
  /** The body, without a heading that repeats the title. */
  markdown: string
}

export type SiteContext = {
  /** The link the user shared, always https. */
  url: string
  /** The app's language, a BCP 47 tag. */
  language: string
  /** The device's network: no CORS, `redirect: 'manual'` works, `getSetCookie()` is readable. */
  fetch: (input: string, init?: RequestInit) => Promise<Response>
  /** Opens the page in a hidden web view and gives its HTML once drawn; null when it couldn't. */
  render: (url: string, options?: RenderOptions) => Promise<{ html: string; url: string } | null>
  /** HTML as a document; `url` (else the shared link) resolves its relative links. */
  parse: (html: string, url?: string) => Document
  markdown: (source: string | Document | Element | Element[] | null | undefined, options?: MarkdownOptions) => string
  /** What the page says about itself in JSON-LD and `<meta>`. */
  meta: (doc: Document) => PageMeta
  jsonLd: (doc: Document) => object[]
  /** The body's first words as plain text, 160 characters unless `length` says otherwise. */
  summary: (markdown: string, length?: number) => string
  /** Tags without `#`, spaces and repeats. */
  tags: (values: string[]) => string[]
}

export type RenderOptions = {
  /** `mobile` (the default), `desktop`, or a whole User-Agent string. */
  userAgent?: string
  /** A JavaScript expression; the page is taken once it is true (else when its text settles). */
  waitFor?: string
  /** Milliseconds, 1000 to 20000; 9000 when not given. */
  timeout?: number
}

type MarkdownOptions = {
  /** Selectors of what to leave out. */
  remove?: string[]
  /** The attribute late-loading pictures keep their address in, when it isn't a usual one. */
  lazyImage?: string
}

type PageMeta = {
  title: string
  author: string
  published: string
  description: string
  site: string
  url: string
  image: string
  tags: string[]
}

export const MOBILE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1'
