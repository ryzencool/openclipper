# openclipper

[简体中文](README.zh-CN.md)

Site readers for the web clipper of [atomd](https://atomd.dinoai.fun). Share a link to
the app, and the reader for that website turns the page into a clean Markdown
note: title, author, date, tags, text and pictures.

Each website is one small folder in [`sites/`](sites). Add a folder and the app
can read one more website, without waiting for an app release.

## Add a website

You need [Node.js](https://nodejs.org) 22.18 or later, and Chrome or Chromium.

```sh
git clone https://github.com/ryzencool/openclipper
cd openclipper
npm ci
npm run new -- "https://blog.example.com/posts/42"
```

`new` saves the page, guesses which part of it is the article, and starts a
folder with a test:

```text
sites/example/
  site.json              names, hosts, link patterns, a real link, rules
  tests/article/
    case.json            the link, and what the network answers
    page.html            a small made-up page with the site's structure
    expected.md          the note that must come out
```

Then correct the guess until the note is right:

```sh
npm run try -- "https://blog.example.com/posts/42"   # the real page, as a note
npm run snapshot -- example                          # writes expected.md
npm test
```

Open a pull request when `try` gives a good note.

**With an AI coding tool**, open this folder and ask: *"Add support for
https://blog.example.com/posts/42"*. [AGENTS.md](AGENTS.md) tells it how to go
about it. Read the note it makes before you send it.

## Rules or a script

**Rules** are CSS selectors in `site.json`, and are enough for most articles and
blogs:

```json
{
  "name": { "en": "Example Blog", "zh-CN": "示例博客", "zh-TW": "範例部落格" },
  "hosts": ["blog.example.com"],
  "patterns": ["/posts/*"],
  "links": ["https://blog.example.com/posts/42"],
  "rules": {
    "content": ".post-body",
    "author": ".byline",
    "published": "time",
    "remove": [".share", ".related"]
  }
}
```

**A script**, `site.ts` beside a `site.json` without `rules`, is for sites whose
text comes from an API or from data inside the page, or whose page needs more
than selecting. See [`sites/juejin`](sites/juejin) for a short one.

## Videos

On a link to YouTube, Bilibili, Douyin, Kuaishou, Weibo, Xiaohongshu, X, TikTok,
Instagram, Threads, Bluesky, Facebook, Reddit, Tumblr, Pinterest, Imgur, TED, Loom,
Streamable, Rumble, Odysee, PeerTube, the Internet Archive, or a clip on Twitch or Kick,
in a note or just copied, atomd offers **Save video** and **Save audio**: the file is
downloaded and put into the note, with the site's picture as its cover. A post with
several videos gives all of them. **Save text** puts in what is said: the site's
subtitles when it gives them to any visitor, else the sound is sent to the speech to
text service set up in atomd's Settings → Voice. Videos that need an account or a
payment are left alone. A site gets this with a `media.ts`; see
[AGENTS.md](AGENTS.md#mediats).

## Commands

| Command | |
|---|---|
| `npm run new -- <url>` | Starts a site from a link. `--script` for a script, `--id` to name it |
| `npm run try -- <url> [site]` | Reads a real link and prints the note |
| `npm run snapshot -- <site>` | Writes the notes of a site's tests |
| `npm test` | Every offline test. `SITE=example npm test` runs one site's |
| `npm run validate` | Checks every declaration |
| `npm run typecheck` | Checks the types |
| `npm run check-live [-- <site>]` | Reads the sites' real links, and finds their videos |
| `npm run build` | Writes the plugin to `dist/` |

## How readers reach the app

openclipper is an ordinary atomd plugin. A pull request is tested and reviewed,
and a release puts every site in one update of the plugin. The app also carries
a copy, so clipping works before anything is installed; the newer of the two
reads.

## What leaves the device

A reader asks only the site of the link you shared or whose video you save, with one exception: X shows
articles only to its own app, so an X article's link is sent to a third party,
`api.fxtwitter.com`, which gives its text.

## License

[MIT](LICENSE). The built scripts include the libraries in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). This project has no connection
with the websites it reads; their names are their owners'.
