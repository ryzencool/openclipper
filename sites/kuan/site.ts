// 酷安 posts (`/feed/<id>`, shared with a `shareKey`): the share page's text
// (`.feed-message`), its pictures, author, date and topics (`#话题#`). Without
// the share key the page holds no post.
import { image, settle, shortTitle, summary, tag } from '../../lib/body.ts'
import type { Site } from '../../lib/site.ts'
import { absolute, getPage, onHost, parse, text, toMarkdown } from '../../lib/article.ts'

const FEED = /^\/feed\/(\d+)/

export default {
  matches: (url) => onHost(url, 'coolapk.com', 'coolapk1s.com') && FEED.test(new URL(url).pathname),
  async read(ctx) {
    const page = await getPage(ctx, ctx.url)
    if (!page || page.status >= 400) return null
    const doc = parse(page.html)
    const message = doc.querySelector('#feed-detail .feed-message, .feed-message')
    if (!message) return null
    const topics: string[] = []
    for (const a of Array.from(message.querySelectorAll('a[href*="/t/"]'))) {
      const name = text(a).replace(/^#|#$/g, '')
      if (name) topics.push(name)
    }
    const body = toMarkdown(message, page.url)
    const pictures = Array.from(doc.querySelectorAll('#feed-detail img.message-image, img.message-image'))
      .map((img) => img.getAttribute('src') ?? '')
      .filter(Boolean)
      // `.m.jpg` / `.s.jpg` are the page's thumbnails.
      .map((src) => image(absolute(src, page.url).replace(/\.(?:m|s|xs)\.jpg$/, '')))
    const markdown = settle([body, ...pictures].filter(Boolean).join('\n\n'))
    if (!markdown) return null
    const user = doc.querySelector('.username-item')
    const lines = Array.from(user?.querySelectorAll('p') ?? []).map((p) => text(p))
    // The page's title is the post's first words, "… 来自 <author> - 酷安".
    const pageTitle = text(doc.querySelector('title')).replace(/\s*-\s*酷安$/, '')
    // Named by its first line.
    const first = summary(body.split('\n').find((line) => summary(line)) ?? '')
    return {
      title: shortTitle(first || pageTitle.replace(/\.{3}\s*来自\s+\S+$/, '')),
      author: lines[0] || /来自\s+(\S+)$/.exec(pageTitle)?.[1] || '',
      published: /\d{4}-\d{2}-\d{2}/.exec(lines[1] ?? '')?.[0] ?? '',
      description: summary(markdown),
      site: '酷安',
      url: `https://www.coolapk.com/feed/${FEED.exec(new URL(ctx.url).pathname)?.[1]}`,
      tags: [...new Set(topics.map(tag).filter(Boolean))],
      markdown,
    }
  },
} satisfies Site
