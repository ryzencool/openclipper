// 豆瓣 reviews (书评、影评、乐评), book annotations (读书笔记), notes (日记),
// group topics (小组讨论) and subjects (books, films, music). Links of every
// form (PC, m.douban.com, the app's `doubanapp/dispatch` shares) come to one
// kind and id; the item is read from the JSON API the m.douban.com pages draw
// themselves from (Rexxar, which wants an m.douban.com Referer), its HTML's
// pictures put back from its `photos`. When the API refuses, the m.douban.com
// page is drawn in a web view and its drawn content read.
import { load } from '../../lib/dom.ts'
import { convertWebContentHtmlToMarkdown } from '../../lib/engine/webToMarkdown/markdown.ts'
import { normalizeDoubanDispatchUrl } from '../../lib/engine/doubanGroupToMarkdown/url.ts'
import { image, paragraphs, settle, summary, tag } from '../../lib/body.ts'
import { MOBILE_UA, type Site, type SiteContext, type SiteNote } from '../../lib/site.ts'

type Kind = 'review' | 'annotation' | 'note' | 'topic' | 'subject'
type Target = { kind: Kind; id: string; mobile: string; web: string }

const HOST = /(^|\.)douban\.com$/i

function target(raw: string): Target | null {
  let url: URL
  try {
    url = new URL(normalizeDoubanDispatchUrl(raw.trim()))
  } catch {
    return null
  }
  if (!HOST.test(url.hostname)) return null
  const host = url.hostname.toLowerCase().replace(/^www\./, '')
  const path = url.pathname.replace(/\/{2,}/g, '/')
  const area = /^(book|movie|music)\./.exec(host)?.[1]
  let m = /^\/(?:(book|movie|music|tv)\/)?review\/(\d+)/.exec(path)
  if (m) {
    const of = m[1] === 'tv' ? 'movie' : (m[1] ?? area ?? 'movie')
    return { kind: 'review', id: m[2], mobile: `https://m.douban.com/${of}/review/${m[2]}/`, web: `https://${of}.douban.com/review/${m[2]}/` }
  }
  m = /^\/(?:book\/)?annotation\/(\d+)/.exec(path)
  if (m) return { kind: 'annotation', id: m[1], mobile: `https://m.douban.com/book/annotation/${m[1]}/`, web: `https://book.douban.com/annotation/${m[1]}/` }
  m = /^\/note\/(\d+)/.exec(path)
  if (m) return { kind: 'note', id: m[1], mobile: `https://m.douban.com/note/${m[1]}/`, web: `https://www.douban.com/note/${m[1]}/` }
  m = /^\/group\/topic\/(\d+)/.exec(path)
  if (m) return { kind: 'topic', id: m[1], mobile: `https://m.douban.com/group/topic/${m[1]}/`, web: `https://www.douban.com/group/topic/${m[1]}/` }
  m = area ? /^\/subject\/(\d+)/.exec(path) : /^\/(book|movie|music|tv)\/(?:subject\/)?(\d+)/.exec(path)
  if (m) {
    const id = area ? m[1] : m[2]
    const kind = area ?? (m[1] === 'tv' ? 'movie' : m[1])
    return { kind: 'subject', id, mobile: `https://m.douban.com/${kind}/subject/${id}/`, web: `https://${kind}.douban.com/subject/${id}/` }
  }
  return null
}

const API: Record<Kind, string> = {
  review: 'review',
  annotation: 'annotation',
  note: 'note',
  topic: 'group/topic',
  subject: 'subject',
}

async function api(ctx: SiteContext, t: Target): Promise<any | null> {
  try {
    const response = await ctx.fetch(`https://m.douban.com/rexxar/api/v2/${API[t.kind]}/${t.id}`, {
      headers: {
        'User-Agent': MOBILE_UA,
        Referer: t.mobile,
        Accept: 'application/json, text/plain, */*',
        'Accept-Language': 'zh-CN,zh;q=0.9',
      },
    })
    if (!response.ok) return null
    const data = await response.json()
    return data && data.id && !data.code ? data : null
  } catch {
    return null
  }
}

// ── Douban's rich text as Markdown ─────────────────────────────────────────

function photoMap(photos: unknown): Map<string, { url: string; caption: string }> {
  const map = new Map<string, { url: string; caption: string }>()
  for (const p of Array.isArray(photos) ? photos : []) {
    const url = p?.image?.large?.url || p?.image?.normal?.url || p?.image?.raw?.url || ''
    if (p?.id && url) map.set(String(p.id), { url, caption: String(p.description ?? p.title ?? '') })
  }
  return map
}

function stars(value: unknown, max = 5): string {
  const n = Math.round(Number(value))
  return n > 0 && n <= max ? `${'★'.repeat(n)}${'☆'.repeat(max - n)}` : ''
}

function richText(html: string, photos: unknown): string {
  const map = photoMap(photos)
  const used = new Set<string>()
  const $ = load(html ?? '', { fragment: true })
  $('script, style, .vote-btn-group').remove()

  // Pictures: an `<img id="img_<photo>">` is filled from the item's photos.
  $('img').each((_, el) => {
    const $img = $(el)
    const id = /^img_(\d+)$/.exec($img.attr('id') ?? '')?.[1]
    const photo = id ? map.get(id) : undefined
    if (id) used.add(id)
    const src = photo?.url || $img.attr('data-original') || $img.attr('data-src') || $img.attr('src') || ''
    if (!src || src.startsWith('data:')) $img.remove()
    else $img.attr('src', src.replace(/^\/\//, 'https://').replace(/^http:/, 'https:'))
  })
  $('.image-container').each((_, el) => {
    const $box = $(el)
    const src = $box.find('img').first().attr('src')
    const caption = $box.find('.image-caption').text().trim()
    $box.replaceWith(src ? `<p><img src="${src}" alt=""></p>${caption ? `<p><em>${$('<i>').text(caption).html()}</em></p>` : ''}` : '')
  })
  // A film, book or record cited in the text.
  $('.subject-wrapper').each((_, el) => {
    const $card = $(el)
    const href = $card.find('a').first().attr('href') ?? ''
    const title = $card.find('.title-text').text().trim() + $card.find('.title-tail').text().trim()
    const score = $card.find('.rating-score').text().trim()
    const about = $card.find('.subject-summary').text().trim()
    const line = [title ? `<a href="${href}">${$('<i>').text(title).html()}</a>` : '', score ? `${score} 分` : '', $('<i>').text(about).html()]
    const $box = $card.closest('.subject-container')
    ;($box.length ? $box : $card).replaceWith(`<blockquote><p>${line.filter(Boolean).join(' · ')}</p></blockquote>`)
  })
  // A link card: its title, linked.
  $('a.link-card-container').each((_, el) => {
    const $a = $(el)
    const title = $a.find('.link-card-title').text().trim() || $a.attr('href') || ''
    $a.replaceWith(`<p><a href="${$a.attr('href') ?? ''}">${$('<i>').text(title).html()}</a></p>`)
  })
  $('.highlight-block').rename('blockquote')
  // A book annotation quotes the book in a `<figure>`, its source in the caption.
  $('figure').each((_, el) => {
    const $fig = $(el)
    if ($fig.find('img').length) return
    const caption = $fig.find('figcaption').text().trim()
    $fig.find('figcaption').remove()
    $fig.replaceWith(`<blockquote>${$fig.html() ?? ''}${caption ? `<p>—— ${$('<i>').text(caption).html()}</p>` : ''}</blockquote>`)
  })

  // Line breaks typed as text: blank lines part paragraphs, single ones break lines.
  let out = $.html()
  out = out.replace(/\r\n?/g, '\n').replace(/([^>\s])[ \t　]*\n[ \t]*\n\s*(?=[^<\s])/g, '$1<br><br>').replace(/([^>\s])[ \t]*\n[ \t]*(?=[^<\s])/g, '$1<br>')

  // Pictures the text doesn't place (a plain-text post's gallery) come after it.
  const rest = [...map.entries()].filter(([id]) => !used.has(id) && !out.includes(map.get(id)!.url))
  for (const [, photo] of rest) out += `<p><img src="${photo.url}" alt=""></p>`

  return settle(convertWebContentHtmlToMarkdown(out))
    .replace(/(!\[[^\]]*\]\([^)]+\))\n(?!\n)/g, '$1\n\n')
}

// ── The kinds ──────────────────────────────────────────────────────────────

function time(value: unknown): string {
  const m = /^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}))?/.exec(String(value ?? ''))
  return m ? (m[2] ? `${m[1]} ${m[2]}` : m[1]) : ''
}

function canonical(url: unknown, fallback: string): string {
  try {
    const parsed = new URL(String(url ?? ''))
    parsed.search = ''
    parsed.hash = ''
    return parsed.toString()
  } catch {
    return fallback
  }
}

function names(list: unknown): string[] {
  if (!Array.isArray(list)) return []
  return [...new Set(list.map((t: any) => tag(String(typeof t === 'string' ? t : (t?.name ?? '')))).filter(Boolean))]
}

function people(list: unknown): string {
  return (Array.isArray(list) ? list : [])
    .map((p: any) => (typeof p === 'string' ? p : (p?.name ?? '')))
    .filter(Boolean)
    .join(' / ')
}

// "《中国菜市场》 · 钟淑如 / 2026 / 光启书局 · ★☆☆☆☆" over a review or annotation.
function subjectLine(subject: any, rating: any): string {
  if (!subject?.title) return ''
  const link = subject.url ? `[《${subject.title}》](${canonical(subject.url, subject.url)})` : `《${subject.title}》`
  const given = rating?.value ? stars(rating.value, Number(rating.max) || 5) : ''
  return `> ${[link, subject.card_subtitle ?? '', given].filter(Boolean).join(' · ')}`
}

function finish(base: Omit<SiteNote, 'description' | 'site'>, about = ''): SiteNote | null {
  const markdown = base.markdown.trim()
  if (!markdown || !base.title) return null
  return { ...base, markdown, description: summary(about || markdown.replace(/^>.*\n+/, '')), site: '豆瓣' }
}

function fromApi(t: Target, d: any): SiteNote | null {
  const author = d.user?.name ?? d.author?.name ?? ''
  const fallback = t.web
  switch (t.kind) {
    case 'review':
    case 'annotation': {
      const head = subjectLine(d.subject, d.rating)
      const body = richText(d.content ?? '', d.photos)
      return finish({
        title: d.title ?? '',
        author,
        published: time(d.create_time),
        url: canonical(d.url, fallback),
        tags: names(d.interest_tags),
        markdown: [head, body].filter(Boolean).join('\n\n'),
      })
    }
    case 'note':
      return finish({
        title: d.title ?? '',
        author,
        published: time(d.create_time),
        url: canonical(d.url, fallback),
        tags: names(d.tags),
        markdown: richText(d.content ?? '', d.photos),
      })
    case 'topic': {
      const group = d.group?.name ? `> 小组：[${d.group.name}](${canonical(d.group.url ?? d.group.sharing_url, '')})` : ''
      return finish({
        title: d.title ?? '',
        author,
        published: time(d.create_time),
        url: canonical(d.url, fallback),
        tags: [...new Set([...names(d.topic_tags), ...names(d.interest_tags)])],
        markdown: [group.replace(/\(\)$/, ''), richText(d.content ?? '', d.photos)].filter(Boolean).join('\n\n'),
      })
    }
    case 'subject': {
      const cover = d.pic?.large || d.cover_url || ''
      const rating = d.rating?.value ? `豆瓣评分 ${d.rating.value}（${d.rating.count} 人评价）` : ''
      const facts = [
        d.original_title && d.original_title !== d.title ? `原名：${d.original_title}` : '',
        d.author?.length ? `作者：${people(d.author)}` : '',
        d.translator?.length ? `译者：${people(d.translator)}` : '',
        d.directors?.length ? `导演：${people(d.directors)}` : '',
        d.actors?.length ? `主演：${people(d.actors.slice(0, 8))}` : '',
        d.singer?.length ? `表演者：${people(d.singer)}` : '',
        d.genres?.length ? `类型：${d.genres.join(' / ')}` : '',
        d.countries?.length ? `地区：${d.countries.join(' / ')}` : '',
        d.press?.length ? `出版社：${d.press.join(' / ')}` : '',
        d.pubdate?.length ? `${d.type === 'book' ? '出版年' : '上映'}：${d.pubdate.join(' / ')}` : '',
        d.durations?.length ? `片长：${d.durations.join(' / ')}` : '',
        d.pages?.length ? `页数：${d.pages.join(' / ')}` : '',
        d.isbn ? `ISBN：${d.isbn}` : '',
        rating,
      ].filter(Boolean)
      const parts = [
        cover ? image(cover, d.title ?? '') : '',
        facts.map((line) => `- ${line}`).join('\n'),
        d.intro ? `## 简介\n\n${paragraphs(String(d.intro).replace(/\n/g, '\n\n'))}` : '',
        d.author_intro ? `## 作者简介\n\n${paragraphs(String(d.author_intro).replace(/\n/g, '\n\n'))}` : '',
      ]
      return finish({
        title: d.title ?? '',
        author: people(d.author) || people(d.directors) || people(d.singer),
        published: d.year ? String(d.year) : String(d.pubdate?.[0] ?? '').replace(/\(.*$/, ''),
        url: canonical(d.url, fallback),
        tags: names(d.tags).slice(0, 10),
        markdown: parts.filter(Boolean).join('\n\n'),
      }, String(d.intro ?? '').replace(/【[^】]*】/g, ''))
    }
  }
}

// ── The web view, when the API won't answer ────────────────────────────────

// The m.douban.com page draws a review or a note into `#app #content`; group
// topics and annotations aren't drawn there for a browser (the app is asked for).
const DRAWN =
  "!!document.querySelector('#app #content p, #app #content img, #app #content blockquote') || /sec\\.douban|accounts\\.douban|misc\\/sorry/.test(location.href)"

function fromPage(t: Target, html: string, url: string): SiteNote | null {
  if (/sec\.douban|accounts\.douban|misc\/sorry/.test(url)) return null
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const text = (selector: string) => (doc.querySelector(selector)?.textContent ?? '').replace(/\s+/g, ' ').trim()
  const body = doc.querySelector('#app #content')
  if (!body || !(body.textContent ?? '').trim()) return null
  const title =
    text('[class*="content-root-title"]') ||
    (doc.querySelector('meta[property="og:title"]')?.getAttribute('content') ?? '').trim() ||
    text('title').replace(/\s*-\s*豆瓣\s*$/, '')
  return finish({
    title,
    author: text('#app [class*="author-name"]'),
    published: time(text('#app .content-with-meta-info time')),
    url: t.web,
    markdown: richText(body.outerHTML, []),
  })
}

export default {
  matches: (url) => target(url) !== null,
  async read(ctx) {
    const t = target(ctx.url)
    if (!t) return null
    const data = await api(ctx, t)
    if (data) {
      const found = fromApi(t, data)
      if (found) return found
    }
    if (t.kind !== 'review' && t.kind !== 'note') return null
    const drawn = await ctx.render(t.mobile, { userAgent: 'mobile', waitFor: DRAWN, timeout: 15_000 })
    return drawn ? fromPage(t, drawn.html, drawn.url || t.mobile) : null
  },
} satisfies Site
