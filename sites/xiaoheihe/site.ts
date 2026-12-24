// 小黑盒 posts. Their content comes from a signed API the share page calls,
// so the page is drawn in a web view and read as drawn: the title, the
// article (`.hb-article`), the picture carousel (slide backgrounds), author
// and topics.
import { normalizeXiaoheiheUrl, isXiaoheiheUrl } from '../../lib/engine/xiaoheiheToMarkdown/url.ts'
import { image, settle, shortTitle, summary, tag } from '../../lib/body.ts'
import type { Site } from '../../lib/site.ts'
import { parse, text, toMarkdown } from '../../lib/article.ts'

const DRAWN =
  "!!(document.querySelector('.hb-article') && document.querySelector('.hb-article').textContent.trim().length > 0) || !!document.querySelector('.bbs-link-section-title-text')"

/** A picture's full size: Heybox's CDN serves the original without the `imageMogr2` query. */
function original(url: string): string {
  return url.replace(/^\/\//, 'https://').replace(/\?imageMogr2.*$/, '')
}

function backgroundUrl(el: Element): string {
  const style = el.getAttribute('style') ?? ''
  const match = /url\((?:&quot;|["'])?([^"')&]+)(?:&quot;|["'])?\)/.exec(style)
  return match ? match[1] : ''
}

export default {
  matches: isXiaoheiheUrl,
  async read(ctx) {
    const url = normalizeXiaoheiheUrl(ctx.url)
    const drawn = await ctx.render(url, { userAgent: 'mobile', waitFor: DRAWN, timeout: 15_000 })
    if (!drawn) return null
    const doc = parse(drawn.html)
    const post = doc.querySelector('.bbs-link')
    if (!post) return null

    const article = post.querySelector('.bbs-link-article-content .hb-article, .hb-article')
    let body = ''
    if (article) {
      const copy = article.cloneNode(true) as Element
      // Emoji as their names; line breaks kept (the text is drawn pre-wrapped).
      for (const emoji of Array.from(copy.querySelectorAll('[data-emoji]'))) {
        emoji.replaceWith(doc.createTextNode(`[${(emoji.getAttribute('data-emoji') ?? '').replace(/^[a-z]+_/, '')}]`))
      }
      for (const p of Array.from(copy.querySelectorAll('p.text'))) {
        p.innerHTML = p.innerHTML.replace(/\n/g, '<br>')
      }
      for (const img of Array.from(copy.querySelectorAll('img'))) {
        const src = img.getAttribute('data-src') || img.getAttribute('src') || ''
        if (src) img.setAttribute('src', original(src))
        img.removeAttribute('data-src')
      }
      body = toMarkdown(copy, drawn.url || url)
    }
    const pictures = Array.from(post.querySelectorAll('.bbs-link-img-slider-slide'))
      .map(backgroundUrl)
      .filter(Boolean)
      .map((u) => image(original(u)))
    const markdown = settle([...pictures, body].filter(Boolean).join('\n\n'))
    if (!markdown) return null

    const titleText = text(post.querySelector('.bbs-link-section-title-text'))
    const nameEl = post.querySelector('.bbs-link-section-author-name')
    const author = (nameEl?.firstChild?.textContent ?? text(nameEl)).trim()
    const time = text(post.querySelector('.bbs-link-section-bottom-info-time'))
    const tags = Array.from(post.querySelectorAll('.bbs-link-section-tags-item-text')).map((t) => tag(text(t))).filter(Boolean)
    return {
      title: titleText || shortTitle(summary(body)),
      author,
      published: /^\d{4}-\d{2}-\d{2}/.test(time) ? time : '',
      description: summary(body || markdown),
      site: '小黑盒',
      url,
      tags: [...new Set(tags)],
      markdown,
    }
  },
} satisfies Site
