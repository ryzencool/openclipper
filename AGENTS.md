# Adding or fixing a site

Instructions for AI coding tools, and the reference for people. The goal: given a
link, the note holds the title, author, date, tags and the whole text with its
pictures, and nothing of the page around it.

## Steps

1. **Snapshot.** `npm run new -- "<url>"` saves the page to `.cache/<site>/` as a
   computer gets it (`desktop.html`), as a phone does (`mobile.html`) and as a
   browser draws it (`drawn.html`), and starts `sites/<site>/`. Study those files;
   don't ask the site again and again. If a site already reads the link, fix that
   one.
2. **Rules first.** Correct `site.json` until this prints a good note:
   `npm run try -- "<url>" <site>`
3. **A script only if rules can't do it** (see "When rules don't do"):
   delete `rules`, add `site.ts`.
4. **Test.** Give the fixture the structure your rules or script rely on, with
   made-up text. `npm run snapshot -- <site>`, read `expected.md` line by line,
   then `npm run validate && npm run typecheck && npm test`.
5. **Try** one or two other links of the same kind, by other authors. A page with
   code, a table, a picture post, a long title: whatever the site is known for.

Report honestly: which links you tried, what the notes lacked, and whether the site
refused. If it asks for a login or a captcha, stop there and say so.

## Don't

- Don't get around logins, paywalls or captchas, and don't add cookies or keys.
- Don't ask any server but the site's own.
- Don't put real people's words, names, pictures or ids in fixtures. `.cache/` is
  ignored by git; leave it there and never copy from it.
- Don't edit `expected.md` by hand, or accept a snapshot you haven't read.
- Don't change `lib/` for one site. Code goes there when two sites use it.
- Don't add dependencies, commit `dist/`, or write minified code.

## site.json

| Field | |
|---|---|
| `name` | The site's name in `en`, `zh-CN` and `zh-TW`, all three |
| `hosts` | Lowercase host names. Each covers its subdomains |
| `patterns` | The links to read; every link of the hosts when left out |
| `media` | The links with a video or sound to save (see `media.ts`). Left out by most sites |
| `links` | At most two real public links for the daily check, without sharing parameters. With a `media.ts`, one of them has a video. `[]` when there is none to publish |
| `rules` | How to read the page. Left out when there is a `site.ts` |

The folder's name is the site's id: lowercase letters, digits, `-` and `_`.

**Patterns** start with `/` and must match the whole path. `*` is one or more of any
character, `/` too. `/item?id=*` also asks for a parameter; others may be there.
Take only the pages you can read: a link a site takes and can't read is not passed on
to the app's generic reader. Leave home, search and profile pages out.

## Rules

Only `content` is required.

| Field | |
|---|---|
| `content` | The text. Everything it matches, in order |
| `title`, `published`, `description` | The first match |
| `author`, `tags` | Every match |
| `site` | The site's name as the note says it: text, not a selector |
| `remove` | A list of selectors to take out of the text |
| `lazyImage` | The attribute with a late picture's address, when it isn't a usual one such as `data-src` |
| `userAgent` | `"desktop"` (default) or `"mobile"` |
| `render` | `true` when the source never holds the text: draws the page at once |
| `waitFor` | When drawing, what must be there first; `content` when left out |

- A selector field takes one selector, or a list of up to 16 of which the first that
  finds something counts.
- The value is the element's text; of `<meta>` its `content`, of `<time>` its
  `datetime`. `img.avatar@alt` takes an attribute.
- What isn't given or found comes from the page's JSON-LD and `<meta>`. So leave a
  field out when they already have it right.
- The source is read first. When `content` isn't in it, the page is drawn and read
  once more.
- A heading that repeats the title, scripts and styles go by themselves, and
  addresses become absolute.
- Choose names that mean something (`.article-body`, `[itemprop=author]`). Names a
  build tool made up (`._1a2b3`) change with the site's next release.

### When rules don't do

- The text comes from an API, or is JSON inside the page.
- The page for this link is at another address (a phone's or an app's link).
- Part of the note must be computed: a title from the first line, a picture's full
  size, a time in another time zone.
- One link leads to several kinds of posts, each with a structure of its own.
- The text needs repair that removing elements can't do.

## site.ts

Begin with a comment: where the text comes from, and why rules don't do.

```ts
import type { Site } from '../../lib/site.ts'

export default {
  async read({ url, fetch, parse, markdown, meta, summary }) {
    const response = await fetch(url)
    if (response.status === 404) return { reason: 'gone' }
    const doc = parse(await response.text(), response.url)
    const body = markdown(doc.querySelector('.post-body'), { remove: ['.share'] })
    if (!body) return null
    return { ...meta(doc), site: 'Example Blog', description: summary(body), markdown: body }
  },
} satisfies Site
```

[`lib/site.ts`](lib/site.ts) has every type. What matters:

- `fetch` is the device's: no CORS, `redirect: 'manual'` works and `getSetCookie()`
  is readable. The global `fetch` is not there. It throws when the network fails; let
  it, and the app says why.
- `render(url, { userAgent, waitFor, timeout })` draws the page in a hidden web view
  and gives `{ html, url }`, or `null`. It is slow: only when the source lacks the
  text.
- `matches(url)`, optional, turns down a link that `patterns` can't tell apart. That
  is the only way to leave it to the generic reader: once `read` has begun, the site
  answers for the link.
- When it can't be read, return `{ reason }`: `login`, `gone`, `blocked`, `timeout`,
  `network` or `unreadable`. `null` means `unreadable`. Never return a sign-in page
  or an error as a note.
- A clip has 25 seconds in all.
- The code runs in a web view: the DOM is there; Node, and packages that need it,
  are not.

Helpers, all optional:

| | |
|---|---|
| `lib/article.ts` | `getPage`, `getJson`, `jsonAfter` (JSON after a marker in the source), `ldJson`, `toMarkdown` (cleans more than `ctx.markdown`), `beijing` (a time as Beijing's), `onHost` |
| `lib/body.ts` | `settle` (tidies a body), `summary`, `shortTitle` (a title for a post without one), `dropTitle`, `image`, `tag`, `topics` |
| `lib/dom.ts` | `load(html)`: a small jQuery-like layer over the DOM, for the parsers in `lib/engine`. New sites use the DOM itself |
| `lib/engine/` | Parsers and Markdown clean-up of the larger platforms |

Examples: [`juejin`](sites/juejin) (an API), [`lemmy`](sites/lemmy) (many hosts, one
API), [`jianshu`](sites/jianshu) (JSON inside the page).

## media.ts

For a site with videos or sound worth keeping. It says where the file behind a link
is; `app/` offers the commands, downloads the file and puts it into the note. In
`site.json`, `media` lists the links it is offered on, a host and a path each:
`["example.com/video/*"]`. A folder may hold only this: its pages are then clipped as
any page is, which is right for a site whose posts are mostly not videos
([`reddit`](sites/reddit)). The type is in [`lib/media.ts`](lib/media.ts), an example
in [`bilibili`](sites/bilibili/media.ts).

- It runs only when the user pressed a command, in atomd itself, where there is no DOM.
- `render` draws a page out of sight, for what only the page's own scripts can ask for:
  `waitFor` asks and leaves the answer in the page as JSON ([`douyin`](sites/douyin/media.ts)).
- A file given only with a cookie the page set: pass it on in `headers`
  ([`tiktok`](sites/tiktok/media.ts)). `lib/short.ts` follows a short link.
- It returns the videos of the link in their order, mostly one. A post with none, or with
  pictures only: `{ reason: 'none' }`. `pick` chooses among the files of one video.
- When `site.ts` needs the same data, both take it from a `post.ts` ([`weibo`](sites/weibo/post.ts)).
- Give what the site's own player gives a visitor without an account. Paid, private
  or protected (DRM) videos, and those whose author turned off downloads: return the
  reason.
- One MP4 file, whole or in fragments (`urls`), or a stream of pieces (HLS, `.m3u8`):
  `stream` in `lib/hls.ts` reads the playlist into `pieces`
  ([`bluesky`](sites/bluesky/media.ts)). It gives nothing for one on air or protected.
- `cover` is the video's picture, a JPEG or a PNG, no larger than a screen needs. It
  goes into the file, and takes the place of the picture the clipped page starts with.
- For `audio`, the smallest file with the best sound: often a track of its own. `mute`
  when the site says there is none.
- For `speech`, the smallest file with any sound, as it is only written down; with
  `subtitles` nothing is downloaded (`linesOf` in `lib/vtt.ts` reads a WebVTT file).
  Only subtitles a visitor without an account gets.
- Let `fetch` reject: a reason given after the network failed is shown as that failure.
- `npm run check-live -- <site>` finds the videos of the real `links`. Offline tests
  are in `test/app.test.mjs`.

## Tests

`sites/<site>/tests/<case>/` is one link. `case.json`:

```json
{
  "url": "https://blog.example.com/posts/1",
  "language": "en",
  "fetch": {
    "https://blog.example.com/posts/1": "page.html",
    "POST https://blog.example.com/api": { "file": "post.json", "status": 200, "headers": {}, "cookies": [], "url": "https://…" },
    "https://blog.example.com/gone": null
  },
  "render": { "https://blog.example.com/posts/1": "drawn.html" }
}
```

- Only `url` is always needed; `language` is `zh-CN` when left out. `null`: the
  network fails.
- A request the case doesn't list fails the test, and so does a listed one that is
  never made. This is how a test shows what a site asks for.
- One case for each kind of link, and one for each branch worth keeping: a refusal
  that leads to drawing the page, a post of pictures only.
- Fixtures are as small as the parser allows: a heading, a few paragraphs, a list, a
  picture at `https://img.example.com/…`, the clutter that must go, made-up names and
  ids like `1000000001`.
- `SITE=<site> npm test` runs one site's cases, against the script as it is built.

## When something is off

| | |
|---|---|
| `try` says no site takes the link | `hosts` or `patterns` |
| `reason: blocked` | The site refused. Try once more with `--dump-dom`, which draws the page with a plainer browser; if that fails too, leave it |
| The text is empty, though the page shows it | Look for it in `.cache/<site>/*.html`: in a `<script>`? only in `drawn.html`? |
| Pictures are missing or tiny | Look at their attributes; `lazyImage`, or a script that takes the full size |
| Text of other posts, or buttons | A closer `content`, or `remove` |
