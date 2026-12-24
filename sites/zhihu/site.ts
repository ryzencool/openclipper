// 知乎 answers, questions, 专栏 articles and pins (想法). Every page and API of
// Zhihu answers an unsigned request with a challenge (403 + `zh-zse-ck`, or
// 10003/40362 from the API), so the page is drawn in a web view as a computer's
// browser; the drawn page keeps the server's `js-initialData`, whose entities
// hold the whole content as HTML. The drawn DOM is the
// fallback.
import { formatBeijingDateTime } from '../../lib/engine/clipFooter.ts'
import { convertZhihuContentHtmlToMarkdown } from '../../lib/engine/zhihuToMarkdown/markdown.ts'
import { parseZhihuHtml } from '../../lib/engine/zhihuToMarkdown/parse.ts'
import { unlinkZhihuEntitySearchLinks } from '../../lib/engine/zhihuEntitySearchLinks.ts'
import { dropTitle, image, settle, shortTitle, summary, tag } from '../../lib/body.ts'
import type { Site, SiteContext, SiteNote } from '../../lib/site.ts'

const DESKTOP_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

type Kind = 'answer' | 'article' | 'pin' | 'question'
type Target = { kind: Kind; id: string; question?: string; url: string }

const HOST = /(^|\.)zhihu\.com$/i

// The page a link stands for, with its canonical address.
function target(raw: string): Target | null {
  let url: URL
  try {
    url = new URL(raw.trim())
  } catch {
    return null
  }
  if (!HOST.test(url.hostname)) return null
  const path = url.pathname.replace(/\/{2,}/g, '/')
  let m =
    (/^zhuanlan\./i.test(url.hostname) ? /^\/p\/(\d+)/.exec(path) : null) ??
    /^\/appview\/p\/(\d+)/.exec(path) ??
    /^\/tardis\/[a-z]+\/art\/(\d+)/i.exec(path)
  if (m) return { kind: 'article', id: m[1], url: `https://zhuanlan.zhihu.com/p/${m[1]}` }
  m = /^\/question\/(\d+)\/answers?\/(\d+)/.exec(path)
  if (m) return { kind: 'answer', id: m[2], question: m[1], url: `https://www.zhihu.com/question/${m[1]}/answer/${m[2]}` }
  m = /^\/(?:appview\/)?answer\/(\d+)/.exec(path) ?? /^\/tardis\/[a-z]+\/ans\/(\d+)/i.exec(path)
  if (m) return { kind: 'answer', id: m[1], url: `https://www.zhihu.com/answer/${m[1]}` }
  m = /^\/(?:appview\/)?pin\/(\d+)/.exec(path)
  if (m) return { kind: 'pin', id: m[1], url: `https://www.zhihu.com/pin/${m[1]}` }
  m = /^\/question\/(\d+)\/?$/.exec(path)
  if (m) return { kind: 'question', id: m[1], question: m[1], url: `https://www.zhihu.com/question/${m[1]}` }
  return null
}

// Drawn: the content is there, or Zhihu sent the page to its check / sign-in.
const DRAWN =
  "!!document.querySelector('.Post-RichText, .AnswerItem .RichText, .QuestionHeader-title, .PinItem .RichText, .PinItem-content') || /\\/(account\\/unhuman|signin)/.test(location.pathname)"

type State = { entities?: Record<string, Record<string, any>>; question?: any }

function state(html: string): State | null {
  const m = /<script[^>]*id="js-initialData"[^>]*>([\s\S]*?)<\/script>/.exec(html)
  if (!m) return null
  try {
    return JSON.parse(m[1]).initialState ?? null
  } catch {
    return null
  }
}

function holds(s: State | null, t: Target): boolean {
  const e = s?.entities
  if (!e) return false
  const bucket = { answer: 'answers', article: 'articles', pin: 'pins', question: 'questions' }[t.kind]
  return Boolean(e[bucket]?.[t.id] ?? (t.kind === 'answer' && Object.keys(e.answers ?? {}).length))
}

async function load(ctx: SiteContext, t: Target): Promise<{ html: string; url: string } | null> {
  // A device that has passed Zhihu's check before may get the page directly.
  try {
    const response = await ctx.fetch(t.url, {
      headers: { 'User-Agent': DESKTOP_UA, Accept: 'text/html,*/*;q=0.8', 'Accept-Language': 'zh-CN,zh;q=0.9' },
    })
    if (response.ok) {
      const html = await response.text()
      if (holds(state(html), t)) return { html, url: response.url || t.url }
    }
  } catch {
    // The web view then.
  }
  return ctx.render(t.url, { userAgent: 'desktop', waitFor: DRAWN, timeout: 18_000 })
}

// Content HTML as Markdown: full-size originals without stickers,
// footnotes and formulas, search links undone.
function markdown(html: string): string {
  if (!html?.trim()) return ''
  let content = html
  try {
    const page = `<html><head><meta property="og:title" content="-"></head><body><div class="RichText">${html}</div></body></html>`
    content = parseZhihuHtml(page).contentHtml
  } catch {
    // An image-only body: convert it as it is.
  }
  return settle(unlinkZhihuEntitySearchLinks(convertZhihuContentHtmlToMarkdown(content)))
    .replace(/^(\s*[-*+]\s+)[•·▪●]\s*/gm, '$1')
    .replace(/^(\s*[-*+]\s+.*)\n\n(?=\s*[-*+]\s)/gm, '$1\n')
}

// A pin's topics (`#知乎`) become the note's tags.
const PIN_TOPIC = /\[#[^\]\n]+\]\(https:\/\/www\.zhihu\.com\/topic\/\d+[^)]*\)[ \t]*\n?/g

function time(seconds: unknown): string {
  const n = Number(seconds)
  return n > 0 ? formatBeijingDateTime(new Date(n * 1000)) : ''
}

function name(author: any, users: Record<string, any> | undefined): string {
  if (!author) return ''
  if (typeof author === 'string') return users?.[author]?.name ?? ''
  return author.name ?? ''
}

function topics(list: unknown): string[] {
  if (!Array.isArray(list)) return []
  return [...new Set(list.map((t: any) => tag(String(t?.name ?? ''))).filter(Boolean))]
}

function note(base: Omit<SiteNote, 'description'>): SiteNote | null {
  const body = dropTitle(base.markdown, base.title).trim()
  if (!body) return null
  return { ...base, markdown: body, description: summary(body), site: '知乎' }
}

function answerUrl(answer: any, question: string | undefined): string {
  const q = question ?? answer?.question?.id
  return q ? `https://www.zhihu.com/question/${q}/answer/${answer.id}` : `https://www.zhihu.com/answer/${answer.id}`
}

function fromState(s: State, t: Target, html: string, url: string): SiteNote | null {
  const e = s.entities ?? {}
  const users = e.users
  if (t.kind === 'answer') {
    const answer = e.answers?.[t.id] ?? Object.values(e.answers ?? {})[0]
    if (!answer?.content) return null
    const qid = t.question ?? answer.question?.id
    const question = (qid && e.questions?.[qid]) || answer.question || {}
    return note({
      title: question.title ?? '',
      author: name(answer.author, users),
      published: time(answer.createdTime ?? answer.created_time),
      tags: topics(question.topics),
      url: answerUrl(answer, qid),
      markdown: markdown(answer.content),
    })
  }
  if (t.kind === 'article') {
    const article = e.articles?.[t.id]
    if (!article?.content) return null
    const cover = article.titleImage || article.imageUrl
    return note({
      title: article.title ?? '',
      author: name(article.author, users),
      published: time(article.created),
      tags: topics(article.topics),
      url: t.url,
      markdown: [cover ? image(String(cover)) : '', markdown(article.content)].filter(Boolean).join('\n\n'),
    })
  }
  if (t.kind === 'question') {
    const question = e.questions?.[t.id]
    if (!question?.title) return null
    const order: string[] = (s.question?.answers?.[t.id]?.ids ?? [])
      .map((item: any) => String(item?.target ?? ''))
      .filter((id: string) => e.answers?.[id])
    const ids = order.length ? order : Object.keys(e.answers ?? {})
    const parts = [markdown(question.detail ?? '')]
    for (const id of ids) {
      const answer = e.answers?.[id]
      if (!answer?.content) continue
      const who = name(answer.author, users) || '知乎用户'
      const votes = answer.voteupCount ? ` · ${answer.voteupCount} 赞同` : ''
      parts.push(`## [${who} 的回答](${answerUrl(answer, t.id)})${votes}\n\n${markdown(answer.content)}`)
    }
    const author = name(question.author, users)
    return note({
      title: question.title,
      author: author && !/^(知乎用户|匿名用户)$/.test(author) ? author : '',
      published: time(question.created),
      tags: topics(question.topics),
      url: t.url,
      markdown: parts.filter(Boolean).join('\n\n'),
    })
  }
  // A pin: the pin parser reads the same state (reposts, galleries, video).
  const pin = e.pins?.[t.id]
  try {
    const parsed = parseZhihuHtml(html, { sourceUrl: url.includes('/pin/') ? url : t.url })
    const body = markdown(parsed.contentHtml).replace(PIN_TOPIC, '').trim()
    return note({
      title: shortTitle(summary(body.split('\n').find((line) => summary(line)) ?? '') || parsed.metadata.title),
      author: name(pin?.author, users) || parsed.metadata.author,
      published: time(pin?.created) || parsed.metadata.publishTime,
      tags: topics(pin?.topics),
      url: t.url,
      markdown: body,
    })
  } catch {
    return null
  }
}

// No state (a page drawn without it): the DOM.
function fromDom(html: string, t: Target): SiteNote | null {
  try {
    const parsed = parseZhihuHtml(html, { sourceUrl: t.url })
    return note({
      title: shortTitle(parsed.metadata.title),
      author: parsed.metadata.author,
      published: parsed.metadata.publishTime,
      url: t.url,
      markdown: markdown(parsed.contentHtml),
    })
  } catch {
    return null
  }
}

export default {
  matches: (url) => target(url) !== null,
  async read(ctx) {
    const t = target(ctx.url)
    if (!t) return null
    const page = await load(ctx, t)
    if (!page?.html) return null
    if (/\/(account\/unhuman|signin)/.test(page.url) || /<title>\s*安全验证/.test(page.html)) return null
    const s = state(page.html)
    return (s && holds(s, t) ? fromState(s, t, page.html, page.url) : null) ?? (t.kind === 'question' ? null : fromDom(page.html, t))
  },
} satisfies Site
